import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  QUEUE_TENANT_LIMIT,
  classifyCitationSource,
  cleanCitationTitle,
  cleanCollectedAnswerText,
  detectNoAiOverview,
  isNoiseCitationUrl,
  normalizeCitationUrl,
  normalizeFanOutQueries,
  normalizeVisibilityDomain,
  type CitationSourceKind,
  type TaskStatusName,
  type VisibilityCompetitor,
  type VisibilityObservationErrorCode,
  type VisibilityTriggerType,
} from '@geomix/shared';
import { BillingService } from '../billing/billing.service';
import { TX_OPTIONS } from '../billing/billing.sql';
import { ApiError } from '../common/api-error';
import { PROVIDER_KIND, ProviderError } from '../infra/provider-error';
import { PrismaService } from '../prisma/prisma.service';
import { VisibilityCollectorService } from './visibility-collector.service';
import { VisibilityEngineHealthService } from './visibility-engine-health.service';
import { VisibilityJudgeService } from './visibility-judge.service';
import {
  extractShoppingCardsFromCitations,
  parseRetrievedSourcesFromRawMeta,
  sanitizeObservationRawMeta,
  type ParsedRetrievedSource,
} from './visibility-raw-meta';
import {
  collectAllMarketCompetitorDomains,
  mergeProductLineBrandAliases,
  mergeVisibilityCompetitorsForAllLines,
  resolveEffectiveVisibilityCompetitors,
  type ProductLineVisibilityContext,
} from './visibility.mapper';

export const VISIBILITY_RUN_HANDLER = Symbol('VISIBILITY_RUN_HANDLER');
export const VISIBILITY_RUN_ENQUEUER = Symbol('VISIBILITY_RUN_ENQUEUER');
export const VISIBILITY_RUN_COMPLETE_HOOKS = Symbol('VISIBILITY_RUN_COMPLETE_HOOKS');

export type VisibilityCheckJobData = {
  tenantId: string;
  runId: string;
};

export type VisibilityRunCompleteEvent = {
  tenantId: string;
  brandId: string;
  brandMarketId: string;
  runId: string;
  triggerType: VisibilityTriggerType;
  retestArticleId: string | null;
  status: 'COMPLETED' | 'PARTIAL' | 'FAILED' | 'CANCELLED';
  successCount: number;
};

export interface OnVisibilityRunCompleteHook {
  readonly name: string;
  onVisibilityRunComplete(event: VisibilityRunCompleteEvent): Promise<void> | void;
}

export interface VisibilityRunHandler {
  process(payload: VisibilityCheckJobData): Promise<void>;
}

export type VisibilityEnqueueOptions = {
  delayMs?: number;
  dedupeSuffix?: string;
};

export interface VisibilityRunEnqueuer {
  enqueueVisibilityRun(
    job: VisibilityCheckJobData,
    options?: VisibilityEnqueueOptions,
  ): Promise<void>;
}

export type VisibilityWatchdogSweepResult = {
  resetObservations: number;
  failedObservations: number;
  finalizedRuns: number;
  reenqueuedRuns: number;
};

type ClaimOutcome =
  | { kind: 'stopped' }
  | { kind: 'busy'; reason: 'tenant_limit' | 'sibling_active' }
  | { kind: 'drain' }
  | {
      kind: 'claimed';
      observationId: string;
      spawnSibling: boolean;
    };

export const STALE_OBSERVATION_MS = 10 * 60_000;
const STALLED_RUN_MS = 2 * 60_000;
const BUSY_REENQUEUE_DELAY_MS = 3_000;
const SIBLING_REENQUEUE_DELAY_MS = 2_000;
const MAX_WATCHDOG_RETRIES = 2;
export const CLOSED_RESERVATION_ERROR_MSG =
  '冻结单已超时结单并退还点数，请点击「重试失败」重新预扣并采集';

export function readObservationRetryCount(rawMetaJson: unknown): number {
  if (!rawMetaJson || typeof rawMetaJson !== 'object' || Array.isArray(rawMetaJson)) {
    return 0;
  }
  const raw = (rawMetaJson as Record<string, unknown>).retryCount;
  return typeof raw === 'number' && Number.isInteger(raw) && raw > 0 ? raw : 0;
}

function readObservationWatchdogRetries(rawMetaJson: unknown): number {
  if (!rawMetaJson || typeof rawMetaJson !== 'object' || Array.isArray(rawMetaJson)) {
    return 0;
  }
  const raw = (rawMetaJson as Record<string, unknown>).watchdogRetries;
  return typeof raw === 'number' && Number.isInteger(raw) && raw > 0 ? raw : 0;
}

export function buildObservationUnitKey(observationId: string, retryCount: number): string {
  return retryCount > 0
    ? `visibility_obs:${observationId}:r${retryCount}`
    : `visibility_obs:${observationId}`;
}

export function classifyObservationErrorCode(error: unknown): VisibilityObservationErrorCode {
  if (error instanceof ProviderError) {
    if (error.kind === PROVIDER_KIND.TIMEOUT) {
      return error.reason === 'watchdog_timeout' ? 'watchdog_timeout' : 'timeout';
    }
    if (error.kind === PROVIDER_KIND.UPSTREAM) {
      if (error.reason === 'engine_not_available') return 'engine_not_available';
      if (error.reason === 'offline_no_search') return 'offline_no_search';
      return 'upstream_5xx';
    }
    if (error.kind === PROVIDER_KIND.CONTRACT) {
      if (error.reason === 'billing_closed') return 'billing_closed';
      return error.reason === 'status' ? 'status' : 'schema';
    }
    if (error.kind === PROVIDER_KIND.RATE_LIMIT) return 'rate_limit';
    if (error.kind === PROVIDER_KIND.AUTH) return 'auth';
  }
  if (error instanceof ApiError && /冻结单已结单|冻结单不存在/.test(error.message)) {
    return 'billing_closed';
  }
  return 'unknown';
}

export function parseProfileCompetitors(raw: unknown): VisibilityCompetitor[] {
  if (!Array.isArray(raw)) return [];
  const out: VisibilityCompetitor[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const name = typeof rec.name === 'string' ? rec.name.trim() : '';
    if (!name) continue;
    const aliases = Array.isArray(rec.aliases)
      ? rec.aliases
          .filter((a): a is string => typeof a === 'string')
          .map((a) => a.trim())
          .filter(Boolean)
      : [];
    const domains = Array.isArray(rec.domains)
      ? rec.domains
          .filter((d): d is string => typeof d === 'string')
          .map((d) => normalizeVisibilityDomain(d))
          .filter(Boolean)
      : [];
    out.push({ name, aliases, domains });
  }
  return out;
}

function safeVisibilityError(error: unknown): string {
  if (error instanceof ApiError || error instanceof ProviderError) {
    return error.message
      .replace(/[\u0000-\u001f]/g, ' ')
      .trim()
      .slice(0, 200);
  }
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message
      .replace(/[\u0000-\u001f]/g, ' ')
      .trim()
      .slice(0, 200);
  }
  return '单次可见性采集或判定失败';
}

@Injectable()
export class VisibilityRunRunner implements VisibilityRunHandler {
  private readonly logger = new Logger(VisibilityRunRunner.name);
  private readonly completeHooks: OnVisibilityRunCompleteHook[];

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(BillingService) private readonly billing: BillingService,
    @Inject(VisibilityCollectorService) private readonly collector: VisibilityCollectorService,
    @Inject(VisibilityJudgeService) private readonly judge: VisibilityJudgeService,
    @Optional() @Inject(VISIBILITY_RUN_ENQUEUER) private readonly enqueuer?: VisibilityRunEnqueuer,
    @Optional()
    @Inject(VisibilityEngineHealthService)
    private readonly engineHealth?: VisibilityEngineHealthService,
    @Optional()
    @Inject(VISIBILITY_RUN_COMPLETE_HOOKS)
    initialHooks?: readonly OnVisibilityRunCompleteHook[],
  ) {
    this.completeHooks = [...(initialHooks ?? [])];
  }

  registerCompleteHook(hook: OnVisibilityRunCompleteHook): void {
    const existingIdx = this.completeHooks.findIndex((item) => item.name === hook.name);
    if (existingIdx >= 0) {
      this.completeHooks[existingIdx] = hook;
    } else {
      this.completeHooks.push(hook);
    }
  }

  async process(payload: VisibilityCheckJobData): Promise<void> {
    const { tenantId, runId } = payload;

    for (;;) {
      const claimed = await this.claimNextObservation(tenantId, runId);
      if (claimed.kind === 'stopped') {
        await this.wakeNextWaitingRun(tenantId, runId);
        return;
      }
      if (claimed.kind === 'busy') {
        if (this.enqueuer) {
          const delayMs =
            claimed.reason === 'sibling_active'
              ? SIBLING_REENQUEUE_DELAY_MS
              : BUSY_REENQUEUE_DELAY_MS;
          // Time-bucketed suffix avoids BullMQ silently deduping against the currently active delay job
          const bucket = Math.floor((Date.now() + delayMs) / delayMs);
          await this.enqueuer
            .enqueueVisibilityRun({ tenantId, runId }, { delayMs, dedupeSuffix: `delay-${bucket}` })
            .catch((err: unknown) => {
              this.logger.warn(
                `delayed visibility re-enqueue skipped: ${err instanceof Error ? err.message : 'unknown'}`,
              );
            });
        }
        return;
      }
      if (claimed.kind === 'drain') {
        await this.finalizeIfComplete(tenantId, runId);
        await this.wakeNextWaitingRun(tenantId, runId);
        return;
      }

      if (claimed.spawnSibling && this.enqueuer) {
        const siblingBucket = Math.floor(Date.now() / 1_000);
        await this.enqueuer
          .enqueueVisibilityRun({ tenantId, runId }, { dedupeSuffix: `sibling-${siblingBucket}` })
          .catch((err: unknown) => {
            this.logger.warn(
              `sibling visibility enqueue skipped: ${err instanceof Error ? err.message : 'unknown'}`,
            );
          });
      }

      await this.executeClaimedObservation({
        tenantId,
        runId,
        observationId: claimed.observationId,
      });
    }
  }

  private async wakeNextWaitingRun(tenantId: string, excludeRunId: string): Promise<void> {
    if (!this.enqueuer) return;
    const tenantLimit = QUEUE_TENANT_LIMIT['visibility-check'];
    const waitingRunIds = await this.prisma.base.$transaction(async (tx) => {
      const runningForTenant = await tx.visibilityObservation.count({
        where: { tenantId, status: 'RUNNING' },
      });
      const freeSlots = Math.max(0, tenantLimit - runningForTenant);
      if (freeSlots === 0) return [];

      const runs = await tx.visibilityRun.findMany({
        where: {
          tenantId,
          id: { not: excludeRunId },
          status: { in: ['QUEUED', 'RUNNING'] },
          observations: { some: { status: 'PENDING' } },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: freeSlots,
        select: { id: true },
      });
      return runs.map((r) => r.id);
    }, TX_OPTIONS);

    const wakeBucket = Math.floor(Date.now() / 2_000);
    for (const nextRunId of waitingRunIds) {
      await this.enqueuer
        .enqueueVisibilityRun(
          { tenantId, runId: nextRunId },
          { dedupeSuffix: `wake-${wakeBucket}` },
        )
        .catch((err: unknown) => {
          this.logger.warn(
            `wake waiting visibility run ${nextRunId} skipped: ${err instanceof Error ? err.message : 'unknown'}`,
          );
        });
    }
  }

  async sweepStalledRuns(now: Date = new Date()): Promise<VisibilityWatchdogSweepResult> {
    const staleCutoff = new Date(now.getTime() - STALE_OBSERVATION_MS);
    const stalledRunCutoff = new Date(now.getTime() - STALLED_RUN_MS);

    const plan = await this.prisma.base.$transaction(async (tx) => {
      const staleObs = await tx.visibilityObservation.findMany({
        where: {
          status: 'RUNNING',
          checkedAt: { lt: staleCutoff },
        },
        orderBy: [{ checkedAt: 'asc' }, { id: 'asc' }],
        take: 50,
        select: {
          id: true,
          tenantId: true,
          runId: true,
          rawMetaJson: true,
          run: {
            select: {
              name: true,
              unitPrice: true,
              reservationId: true,
              status: true,
            },
          },
        },
      });

      let resetObservations = 0;
      const exhaustedStale: Array<{
        tenantId: string;
        runId: string;
        runName: string;
        unitPrice: number;
        reservationId: string | null;
        observationId: string;
        retryCount: number;
      }> = [];
      const toReenqueue = new Map<string, VisibilityCheckJobData>();
      const toFinalize = new Map<string, VisibilityCheckJobData>();

      for (const obs of staleObs) {
        if (!obs.run || obs.run.status === 'CANCELLED' || obs.run.status === 'PAUSED') {
          continue;
        }
        const prevWatchdogRetries = readObservationWatchdogRetries(obs.rawMetaJson);
        const retryCount = readObservationRetryCount(obs.rawMetaJson);
        if (prevWatchdogRetries + 1 >= MAX_WATCHDOG_RETRIES) {
          exhaustedStale.push({
            tenantId: obs.tenantId,
            runId: obs.runId,
            runName: obs.run.name,
            unitPrice: obs.run.unitPrice,
            reservationId: obs.run.reservationId,
            observationId: obs.id,
            retryCount,
          });
          toFinalize.set(`${obs.tenantId}:${obs.runId}`, {
            tenantId: obs.tenantId,
            runId: obs.runId,
          });
        } else {
          const baseMeta =
            obs.rawMetaJson &&
            typeof obs.rawMetaJson === 'object' &&
            !Array.isArray(obs.rawMetaJson)
              ? { ...(obs.rawMetaJson as Record<string, unknown>) }
              : {};
          const updated = await tx.visibilityObservation.updateMany({
            where: { id: obs.id, tenantId: obs.tenantId, status: 'RUNNING' },
            data: {
              status: 'PENDING',
              checkedAt: null,
              rawMetaJson: {
                ...baseMeta,
                watchdogRetries: prevWatchdogRetries + 1,
              } as Prisma.InputJsonValue,
            },
          });
          if (updated.count === 1) {
            resetObservations += 1;
            toReenqueue.set(`${obs.tenantId}:${obs.runId}`, {
              tenantId: obs.tenantId,
              runId: obs.runId,
            });
          }
        }
      }

      const activeRuns = await tx.visibilityRun.findMany({
        where: {
          status: { in: ['QUEUED', 'RUNNING'] },
          updatedAt: { lt: stalledRunCutoff },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: 50,
        select: { id: true, tenantId: true, reservationId: true },
      });

      let closedReservationFailed = 0;
      for (const run of activeRuns) {
        const key = `${run.tenantId}:${run.id}`;
        const reservation = tx.pointReservation
          ? await tx.pointReservation.findFirst({
              where: run.reservationId
                ? { id: run.reservationId, tenantId: run.tenantId }
                : { tenantId: run.tenantId, refType: 'visibility_run', refId: run.id },
              select: { id: true, status: true },
            })
          : null;
        if (reservation && reservation.status !== 'OPEN') {
          const pendingObs = await tx.visibilityObservation.findMany({
            where: { runId: run.id, tenantId: run.tenantId, status: 'PENDING' },
            select: { id: true, rawMetaJson: true },
          });
          for (const item of pendingObs) {
            const retryCount = readObservationRetryCount(item.rawMetaJson);
            const updated = await tx.visibilityObservation.updateMany({
              where: { id: item.id, tenantId: run.tenantId, status: 'PENDING' },
              data: {
                status: 'FAILED',
                error: CLOSED_RESERVATION_ERROR_MSG,
                rawMetaJson: {
                  errorCode: 'billing_closed',
                  ...(retryCount > 0 ? { retryCount } : {}),
                } as Prisma.InputJsonValue,
                checkedAt: now,
              },
            });
            if (updated.count === 1) {
              closedReservationFailed += 1;
            }
          }
          if (pendingObs.length > 0) {
            await tx.visibilityRun.updateMany({
              where: { id: run.id, tenantId: run.tenantId },
              data: {
                failCount: { increment: pendingObs.length },
                lastError: CLOSED_RESERVATION_ERROR_MSG,
              },
            });
          }
          toReenqueue.delete(key);
          toFinalize.set(key, { tenantId: run.tenantId, runId: run.id });
          continue;
        }

        const [pending, running] = await Promise.all([
          tx.visibilityObservation.count({
            where: { runId: run.id, tenantId: run.tenantId, status: 'PENDING' },
          }),
          tx.visibilityObservation.count({
            where: { runId: run.id, tenantId: run.tenantId, status: 'RUNNING' },
          }),
        ]);
        if (pending === 0 && running === 0) {
          toFinalize.set(key, { tenantId: run.tenantId, runId: run.id });
        } else if (pending > 0 && running === 0) {
          toReenqueue.set(key, { tenantId: run.tenantId, runId: run.id });
        }
      }

      return {
        resetObservations,
        closedReservationFailed,
        exhaustedStale,
        toReenqueue: [...toReenqueue.values()],
        toFinalize: [...toFinalize.values()],
      };
    }, TX_OPTIONS);

    let failedObservations = plan.closedReservationFailed;
    for (const item of plan.exhaustedStale) {
      const reservationId = await this.resolveReservationId(
        item.tenantId,
        item.runId,
        item.reservationId,
      );
      await this.handleObservationFailure({
        tenantId: item.tenantId,
        runId: item.runId,
        runName: item.runName,
        unitPrice: item.unitPrice,
        reservationId,
        observationId: item.observationId,
        retryCount: item.retryCount,
        error: new ProviderError(
          PROVIDER_KIND.TIMEOUT,
          '监测任务长时间无响应，已自动中止并释放预扣点数',
          'watchdog_timeout',
        ),
      });
      failedObservations += 1;
    }

    let finalizedRuns = 0;
    for (const job of plan.toFinalize) {
      await this.finalizeIfComplete(job.tenantId, job.runId);
      finalizedRuns += 1;
    }

    let reenqueuedRuns = 0;
    if (this.enqueuer) {
      const watchdogBucket = Math.floor(now.getTime() / 30_000);
      for (const job of plan.toReenqueue) {
        try {
          await this.enqueuer.enqueueVisibilityRun(job, {
            dedupeSuffix: `watchdog-${watchdogBucket}`,
          });
          reenqueuedRuns += 1;
        } catch (err) {
          this.logger.warn(
            `watchdog re-enqueue for run ${job.runId} skipped: ${err instanceof Error ? err.message : 'unknown'}`,
          );
        }
      }
    }

    return {
      resetObservations: plan.resetObservations,
      failedObservations,
      finalizedRuns,
      reenqueuedRuns,
    };
  }

  private async claimNextObservation(tenantId: string, runId: string): Promise<ClaimOutcome> {
    const tenantLimit = QUEUE_TENANT_LIMIT['visibility-check'];

    return this.prisma.base.$transaction(async (tx) => {
      const run = await tx.visibilityRun.findFirst({
        where: { id: runId, tenantId },
        select: { id: true, status: true, reservationId: true },
      });
      if (!run) return { kind: 'stopped' };

      if (run.status === 'PAUSED') {
        return { kind: 'stopped' };
      }

      if (run.status === 'CANCELLED') {
        await tx.visibilityObservation.updateMany({
          where: { runId, tenantId, status: 'PENDING' },
          data: { status: 'SKIPPED', checkedAt: new Date() },
        });
        return { kind: 'drain' };
      }

      if (run.status === 'COMPLETED' || run.status === 'PARTIAL' || run.status === 'FAILED') {
        return { kind: 'drain' };
      }

      const now = new Date();
      // Fail-fast if the run's reservation was already closed (e.g. by orphan reconciliation)
      // so we never burn SonarGate/LLM calls or block sibling tenant runs waiting to execute.
      const reservation = tx.pointReservation
        ? await tx.pointReservation.findFirst({
            where: run.reservationId
              ? { id: run.reservationId, tenantId }
              : { tenantId, refType: 'visibility_run', refId: runId },
            select: { id: true, status: true },
          })
        : null;
      if (reservation && reservation.status !== 'OPEN') {
        const pendingObs = await tx.visibilityObservation.findMany({
          where: { runId, tenantId, status: 'PENDING' },
          select: { id: true, rawMetaJson: true },
        });
        for (const item of pendingObs) {
          const retryCount = readObservationRetryCount(item.rawMetaJson);
          await tx.visibilityObservation.updateMany({
            where: { id: item.id, tenantId, status: 'PENDING' },
            data: {
              status: 'FAILED',
              error: CLOSED_RESERVATION_ERROR_MSG,
              rawMetaJson: {
                errorCode: 'billing_closed',
                ...(retryCount > 0 ? { retryCount } : {}),
              } as Prisma.InputJsonValue,
              checkedAt: now,
            },
          });
        }
        if (pendingObs.length > 0) {
          await tx.visibilityRun.updateMany({
            where: { id: runId, tenantId },
            data: {
              failCount: { increment: pendingObs.length },
              lastError: CLOSED_RESERVATION_ERROR_MSG,
            },
          });
        }
        return { kind: 'drain' };
      }
      const staleCutoff = new Date(now.getTime() - STALE_OBSERVATION_MS);
      await tx.visibilityObservation.updateMany({
        where: {
          tenantId,
          status: 'RUNNING',
          checkedAt: { lt: staleCutoff },
        },
        data: { status: 'PENDING' },
      });

      const runningForTenant = await tx.visibilityObservation.count({
        where: { tenantId, status: 'RUNNING' },
      });
      if (runningForTenant >= tenantLimit) {
        return { kind: 'busy', reason: 'tenant_limit' };
      }

      const candidates = await tx.visibilityObservation.findMany({
        where: { runId, tenantId, status: 'PENDING' },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: 4,
        select: { id: true },
      });

      let claimedId: string | null = null;
      for (const candidate of candidates) {
        const updated = await tx.visibilityObservation.updateMany({
          where: { id: candidate.id, tenantId, status: 'PENDING' },
          data: { status: 'RUNNING', checkedAt: now },
        });
        if (updated.count === 1) {
          claimedId = candidate.id;
          break;
        }
      }

      if (!claimedId) {
        const runRunning = await tx.visibilityObservation.count({
          where: { runId, tenantId, status: 'RUNNING' },
        });
        return runRunning === 0 ? { kind: 'drain' } : { kind: 'busy', reason: 'sibling_active' };
      }

      if (run.status === 'QUEUED') {
        await tx.visibilityRun.updateMany({
          where: { id: runId, tenantId, status: 'QUEUED' },
          data: { status: 'RUNNING' },
        });
      }

      const remainingCandidates = candidates.filter((c) => c.id !== claimedId).length;
      const spawnSibling = remainingCandidates > 0 && runningForTenant + 1 < tenantLimit;

      return {
        kind: 'claimed',
        observationId: claimedId,
        spawnSibling,
      };
    }, TX_OPTIONS);
  }

  private async executeClaimedObservation(input: {
    tenantId: string;
    runId: string;
    observationId: string;
  }): Promise<void> {
    const { tenantId, runId, observationId } = input;

    const [run, obs] = await Promise.all([
      this.prisma.base.visibilityRun.findFirst({
        where: { id: runId, tenantId },
        include: {
          productLine: true,
          brandMarket: {
            include: {
              brand: {
                include: {
                  markets: { select: { ownedDomains: true } },
                  productLines: { select: { competitorsJson: true } },
                },
              },
            },
          },
        },
      }),
      this.prisma.base.visibilityObservation.findFirst({
        where: { id: observationId, runId, tenantId },
      }),
    ]);

    if (!run || !run.brandMarket || !obs) return;

    if (run.status === 'CANCELLED') {
      await this.prisma.base.visibilityObservation.updateMany({
        where: { id: observationId, tenantId, status: 'RUNNING' },
        data: { status: 'SKIPPED', checkedAt: new Date() },
      });
      await this.finalizeIfComplete(tenantId, runId);
      return;
    }

    const reservationId = await this.resolveReservationId(tenantId, run.id, run.reservationId);
    const retryCount = readObservationRetryCount(obs.rawMetaJson);
    const retrySuffix = retryCount > 0 ? `:r${retryCount}` : '';
    const unitKey = buildObservationUnitKey(obs.id, retryCount);
    const competitors = resolveEffectiveVisibilityCompetitors(
      run.brandMarket.competitors,
      run.productLine,
      run.brandMarket.market,
    );
    const brandAliases = mergeProductLineBrandAliases(
      run.brandMarket.aliases,
      run.productLine,
      run.brandMarket.market,
    );
    const siblingMarkets =
      (run.brandMarket as { brand?: { markets?: Array<{ ownedDomains?: string[] }> } }).brand
        ?.markets ?? [];
    const rawOwnedDomains = [
      ...run.brandMarket.ownedDomains,
      ...siblingMarkets.flatMap((m) => m.ownedDomains ?? []),
    ];
    const ownedDomains = Array.from(
      new Set(rawOwnedDomains.map((dom) => normalizeVisibilityDomain(dom)).filter(Boolean)),
    );
    const siblingProductLines =
      (
        run.brandMarket as {
          brand?: { productLines?: readonly ProductLineVisibilityContext[] };
        }
      ).brand?.productLines ?? [];
    const competitorDomains = collectAllMarketCompetitorDomains(
      run.brandMarket.competitors,
      siblingProductLines,
      run.brandMarket.market,
    );
    const allLineCompetitors = mergeVisibilityCompetitorsForAllLines(
      run.brandMarket.competitors,
      siblingProductLines,
      run.brandMarket.market,
    );

    let settleFailed = false;
    try {
      const collected = await this.collector.collect({
        tenantId,
        engine: obs.engine,
        promptText: obs.promptText,
        brandName: run.brandMarket.localBrandName,
        brandAliases,
        ownedDomains,
        competitors,
        market: run.brandMarket.market,
        locale: run.brandMarket.locale,
        region: run.brandMarket.region,
        triggerType: run.triggerType,
        idempotencyKey: `vis-col:${obs.id}${retrySuffix}`,
      });
      if (this.engineHealth) {
        await this.engineHealth.recordObservationSuccess(obs.engine);
      }

      const noAnswerReason = detectNoAiOverview({
        engine: obs.engine,
        answerText: collected.answerText,
        rawMeta: collected.rawMeta,
      });

      let persisted: 'saved' | 'cancelled';
      if (noAnswerReason === 'no_ai_overview') {
        const rawMetaJson = sanitizeObservationRawMeta({
          ...(collected.rawMeta ?? {}),
          aiOverviewTriggered: false,
          ...(retryCount > 0 ? { retryCount } : {}),
        });
        persisted = await this.persistObservationSuccess({
          tenantId,
          brandId: run.brandId,
          brandMarketId: run.brandMarketId,
          runId: run.id,
          observationId: obs.id,
          engine: obs.engine,
          collectorKind: collected.collectorKind,
          answerText: collected.answerText,
          brandMentioned: false,
          brandPosition: null,
          brandSentiment: null,
          brandPassage: null,
          competitorHits: [] as unknown as Prisma.InputJsonValue,
          fanOutQueries: [],
          rawMetaJson: rawMetaJson as Prisma.InputJsonValue | null,
          judgeModel: null,
          tokensIn: 0,
          tokensOut: 0,
          citations: [],
          retrievedSources: [],
        });
      } else {
        const fanOutQueries = normalizeFanOutQueries(collected.fanOutQueries, obs.promptText);

        const classifiedCitations: Array<{
          url: string;
          domain: string;
          title: string | null;
          snippet: string | null;
          sourceKind: CitationSourceKind;
          position: number;
        }> = [];

        const seenCitationUrls = new Set<string>();
        for (const item of collected.citations) {
          if (isNoiseCitationUrl(item.url)) continue;
          const cleanedUrl = normalizeCitationUrl(item.url);
          if (!cleanedUrl || isNoiseCitationUrl(cleanedUrl) || seenCitationUrls.has(cleanedUrl)) {
            continue;
          }
          const domain = normalizeVisibilityDomain(cleanedUrl);
          if (!domain) continue;
          seenCitationUrls.add(cleanedUrl);
          const sourceKind = classifyCitationSource(cleanedUrl, {
            ownedDomains,
            competitorDomains,
          });
          classifiedCitations.push({
            url: cleanedUrl,
            domain,
            title: cleanCitationTitle(item.title),
            snippet: item.snippet ?? null,
            sourceKind,
            position: classifiedCitations.length + 1,
          });
        }

        const cleanedAnswerText = cleanCollectedAnswerText(collected.answerText);

        const judged = await this.judge.evaluate({
          tenantId,
          promptText: obs.promptText,
          engine: obs.engine,
          answerText: cleanedAnswerText,
          citations: classifiedCitations.map((cite) => ({
            url: cite.url,
            title: cite.title,
            snippet: cite.snippet,
          })),
          profile: {
            brandName: run.brandMarket.localBrandName,
            brandAliases,
            ownedDomains,
            competitors,
            excludeDiscoveredSubjects: allLineCompetitors,
          },
          idempotencyKey: `vis-jdg:${obs.id}${retrySuffix}`,
        });

        const directShoppingCards = extractShoppingCardsFromCitations(collected.citations);
        const shoppingCards =
          directShoppingCards.length > 0
            ? [
                ...(Array.isArray(collected.rawMeta?.shoppingCards)
                  ? collected.rawMeta.shoppingCards
                  : []),
                ...directShoppingCards,
              ]
            : undefined;
        const discoveredCompetitors = judged.discoveredCompetitors ?? [];
        const rawMetaInput =
          collected.rawMeta || shoppingCards || discoveredCompetitors.length > 0 || retryCount > 0
            ? {
                ...(collected.rawMeta ?? {}),
                ...(shoppingCards ? { shoppingCards } : {}),
                ...(discoveredCompetitors.length > 0 ? { discoveredCompetitors } : {}),
                ...(retryCount > 0 ? { retryCount } : {}),
              }
            : undefined;
        const rawMetaJson = sanitizeObservationRawMeta(rawMetaInput);
        const retrievedSources = parseRetrievedSourcesFromRawMeta(collected.rawMeta, {
          citations: classifiedCitations,
          ownedDomains,
          competitorDomains,
        });

        persisted = await this.persistObservationSuccess({
          tenantId,
          brandId: run.brandId,
          brandMarketId: run.brandMarketId,
          runId: run.id,
          observationId: obs.id,
          engine: obs.engine,
          collectorKind: collected.collectorKind,
          answerText: cleanedAnswerText,
          brandMentioned: judged.brandMentioned,
          brandPosition: judged.brandPosition,
          brandSentiment: judged.brandSentiment,
          brandPassage: judged.brandPassage,
          competitorHits: judged.competitorHits as unknown as Prisma.InputJsonValue,
          fanOutQueries,
          rawMetaJson: rawMetaJson as Prisma.InputJsonValue | null,
          judgeModel: judged.judgeModel,
          tokensIn: judged.tokensIn,
          tokensOut: judged.tokensOut,
          citations: classifiedCitations,
          retrievedSources,
        });
      }

      if (persisted === 'cancelled') {
        await this.finalizeIfComplete(tenantId, run.id);
        return;
      }

      if (reservationId) {
        const settleTitle = `AI可见性监测-${run.name}`.slice(0, 80);
        try {
          await this.billing.settle({
            tenantId,
            reservationId,
            unitKey,
            action: 'visibility_check',
            amount: run.unitPrice,
            title: settleTitle,
            detail: {
              runId: run.id,
              observationId: obs.id,
              engine: obs.engine,
            },
          });
        } catch (settleErr) {
          settleFailed = true;
          throw settleErr;
        }
      }
    } catch (error) {
      if (this.engineHealth && !settleFailed) {
        await this.engineHealth.recordObservationFailure(obs.engine, error);
      }
      await this.handleObservationFailure({
        tenantId,
        runId: run.id,
        runName: run.name,
        unitPrice: run.unitPrice,
        reservationId,
        observationId: obs.id,
        retryCount,
        error,
        rollbackSuccess: settleFailed,
      });
    }
  }

  private async resolveReservationId(
    tenantId: string,
    runId: string,
    storedId: string | null,
  ): Promise<string | null> {
    if (storedId) return storedId;
    const found = await this.prisma.base.pointReservation.findFirst({
      where: {
        tenantId,
        refType: 'visibility_run',
        refId: runId,
      },
      select: { id: true },
    });
    return found?.id ?? null;
  }

  private async persistObservationSuccess(input: {
    tenantId: string;
    brandId: string;
    brandMarketId: string;
    runId: string;
    observationId: string;
    engine: string;
    collectorKind: string;
    answerText: string;
    brandMentioned: boolean;
    brandPosition: number | null;
    brandSentiment: string | null;
    brandPassage: string | null;
    competitorHits: Prisma.InputJsonValue;
    fanOutQueries: string[];
    rawMetaJson: Prisma.InputJsonValue | null;
    judgeModel: string | null;
    tokensIn: number;
    tokensOut: number;
    citations: ReadonlyArray<{
      url: string;
      domain: string;
      title: string | null;
      snippet: string | null;
      sourceKind: CitationSourceKind;
      position: number;
    }>;
    retrievedSources: ReadonlyArray<ParsedRetrievedSource>;
  }): Promise<'saved' | 'cancelled'> {
    return this.prisma.base.$transaction(async (tx) => {
      const currentRun = await tx.visibilityRun.findFirst({
        where: { id: input.runId, tenantId: input.tenantId },
        select: { status: true },
      });
      if (!currentRun || currentRun.status === 'CANCELLED') {
        await tx.visibilityObservation.updateMany({
          where: { id: input.observationId, tenantId: input.tenantId, status: 'RUNNING' },
          data: { status: 'SKIPPED', checkedAt: new Date() },
        });
        return 'cancelled';
      }

      const existing = await tx.visibilityObservation.findFirst({
        where: { id: input.observationId, tenantId: input.tenantId },
        select: { status: true },
      });
      if (existing?.status === 'SUCCESS') {
        return 'saved';
      }

      const now = new Date();
      await tx.visibilityCitation.deleteMany({
        where: { observationId: input.observationId, tenantId: input.tenantId },
      });

      if (input.citations.length > 0) {
        await tx.visibilityCitation.createMany({
          data: input.citations.map((cite) => ({
            tenantId: input.tenantId,
            observationId: input.observationId,
            url: cite.url,
            domain: cite.domain,
            title: cite.title,
            snippet: cite.snippet,
            sourceKind: cite.sourceKind,
            position: cite.position,
          })),
        });
      }

      await tx.visibilityRetrievedSource.deleteMany({
        where: { observationId: input.observationId, tenantId: input.tenantId },
      });

      if (input.retrievedSources.length > 0) {
        await tx.visibilityRetrievedSource.createMany({
          data: input.retrievedSources.map((src) => ({
            tenantId: input.tenantId,
            brandId: input.brandId,
            brandMarketId: input.brandMarketId,
            observationId: input.observationId,
            engine: input.engine,
            url: src.url,
            domain: src.domain,
            title: src.title,
            snippet: src.snippet,
            sourceKind: src.sourceKind,
            wasOpened: src.wasOpened,
            wasCited: src.wasCited,
            rank: src.rank,
          })),
        });
      }

      await tx.visibilityObservation.update({
        where: { id: input.observationId },
        data: {
          status: 'SUCCESS',
          collectorKind: input.collectorKind,
          answerText: input.answerText,
          brandMentioned: input.brandMentioned,
          brandPosition: input.brandPosition,
          brandSentiment: input.brandSentiment,
          brandPassage: input.brandPassage,
          competitorHits: input.competitorHits,
          fanOutQueries: input.fanOutQueries,
          rawMetaJson: input.rawMetaJson ?? Prisma.DbNull,
          judgeModel: input.judgeModel,
          tokensIn: input.tokensIn,
          tokensOut: input.tokensOut,
          error: null,
          checkedAt: now,
        },
      });

      await tx.visibilityRun.update({
        where: { id: input.runId },
        data: {
          doneCount: { increment: 1 },
        },
      });

      return 'saved';
    }, TX_OPTIONS);
  }

  private async handleObservationFailure(input: {
    tenantId: string;
    runId: string;
    runName: string;
    unitPrice: number;
    reservationId: string | null;
    observationId: string;
    retryCount?: number;
    error: unknown;
    rollbackSuccess?: boolean;
  }): Promise<void> {
    const errMsg = safeVisibilityError(input.error);
    const errorCode = classifyObservationErrorCode(input.error);
    const retryCount = input.retryCount ?? 0;
    const failureRawMeta: Prisma.InputJsonValue = {
      errorCode,
      ...(retryCount > 0 ? { retryCount } : {}),
    };

    if (input.reservationId) {
      const releaseTitle = `退还预扣-${input.runName}`.slice(0, 80);
      await this.billing
        .releaseUnit({
          tenantId: input.tenantId,
          reservationId: input.reservationId,
          unitKey: buildObservationUnitKey(input.observationId, retryCount),
          amount: input.unitPrice,
          title: releaseTitle,
        })
        .catch((err: unknown) => {
          this.logger.warn(
            `releaseUnit on ${input.observationId} skipped: ${err instanceof Error ? err.message : 'unknown'}`,
          );
        });
    }

    await this.prisma.base.$transaction(async (tx) => {
      const run = await tx.visibilityRun.findFirst({
        where: { id: input.runId, tenantId: input.tenantId },
        select: { status: true, doneCount: true },
      });
      if (!run) return;

      const current = await tx.visibilityObservation.findFirst({
        where: { id: input.observationId, tenantId: input.tenantId },
        select: { status: true },
      });
      if (!current || current.status === 'SKIPPED') {
        return;
      }
      if (current.status === 'SUCCESS' && !input.rollbackSuccess) {
        return;
      }

      if (current.status === 'SUCCESS' && input.rollbackSuccess) {
        await tx.visibilityCitation.deleteMany({
          where: { observationId: input.observationId, tenantId: input.tenantId },
        });
        await tx.visibilityRetrievedSource.deleteMany({
          where: { observationId: input.observationId, tenantId: input.tenantId },
        });
        await tx.visibilityObservation.update({
          where: { id: input.observationId },
          data: {
            status: 'FAILED',
            answerText: null,
            brandMentioned: false,
            brandPosition: null,
            brandSentiment: null,
            brandPassage: null,
            competitorHits: Prisma.DbNull,
            fanOutQueries: [],
            rawMetaJson: retryCount > 0 ? failureRawMeta : Prisma.DbNull,
            judgeModel: null,
            tokensIn: null,
            tokensOut: null,
            error: errMsg,
            checkedAt: new Date(),
          },
        });

        await tx.visibilityRun.update({
          where: { id: input.runId },
          data: {
            ...(run.doneCount > 0 ? { doneCount: { decrement: 1 } } : {}),
            failCount: { increment: 1 },
            ...(run.status === 'PAUSED' ? {} : { lastError: errMsg }),
          },
        });
        return;
      }

      if (current.status !== 'FAILED') {
        await tx.visibilityObservation.update({
          where: { id: input.observationId },
          data: {
            status: 'FAILED',
            rawMetaJson: failureRawMeta,
            error: errMsg,
            checkedAt: new Date(),
          },
        });

        await tx.visibilityRun.update({
          where: { id: input.runId },
          data:
            run.status === 'PAUSED'
              ? { failCount: { increment: 1 } }
              : { failCount: { increment: 1 }, lastError: errMsg },
        });
      }
    }, TX_OPTIONS);
  }

  async finalizeIfComplete(tenantId: string, runId: string): Promise<void> {
    const summary = await this.prisma.base.$transaction(async (tx) => {
      const run = await tx.visibilityRun.findFirst({
        where: { id: runId, tenantId },
        select: {
          id: true,
          brandId: true,
          brandMarketId: true,
          triggerType: true,
          retestArticleId: true,
          status: true,
          totalChecks: true,
          reservationId: true,
          finishedAt: true,
        },
      });
      if (!run) return null;
      if (run.status === 'PAUSED') return null;

      const [pending, running, success, failed, skipped] = await Promise.all([
        tx.visibilityObservation.count({ where: { runId, tenantId, status: 'PENDING' } }),
        tx.visibilityObservation.count({ where: { runId, tenantId, status: 'RUNNING' } }),
        tx.visibilityObservation.count({ where: { runId, tenantId, status: 'SUCCESS' } }),
        tx.visibilityObservation.count({ where: { runId, tenantId, status: 'FAILED' } }),
        tx.visibilityObservation.count({ where: { runId, tenantId, status: 'SKIPPED' } }),
      ]);

      if (run.status !== 'CANCELLED' && (pending > 0 || running > 0)) {
        return null;
      }

      let nextStatus: TaskStatusName = run.status;
      if (run.status !== 'CANCELLED') {
        if (failed === 0 && skipped === 0 && success >= run.totalChecks) {
          nextStatus = 'COMPLETED';
        } else if (success > 0) {
          nextStatus = 'PARTIAL';
        } else {
          nextStatus = 'FAILED';
        }
      }

      const now = new Date();
      let transitioned = false;

      if (run.status !== 'CANCELLED') {
        const updated = await tx.visibilityRun.updateMany({
          where: { id: runId, tenantId, status: { in: ['QUEUED', 'RUNNING'] } },
          data: {
            status: nextStatus,
            doneCount: success,
            failCount: failed,
            finishedAt: run.finishedAt ?? (running === 0 ? now : null),
          },
        });
        transitioned = updated.count === 1;
        if (!transitioned) {
          await tx.visibilityRun.updateMany({
            where: { id: runId, tenantId },
            data: {
              doneCount: success,
              failCount: failed,
              finishedAt: run.finishedAt ?? (running === 0 ? now : null),
            },
          });
        }
      } else {
        await tx.visibilityRun.update({
          where: { id: runId },
          data: {
            status: nextStatus,
            doneCount: success,
            failCount: failed,
            finishedAt: run.finishedAt ?? (running === 0 ? now : null),
          },
        });
      }

      return {
        closeReservation: running === 0,
        reservationId: run.reservationId,
        transitioned,
        brandId: run.brandId,
        brandMarketId: run.brandMarketId,
        triggerType: run.triggerType,
        retestArticleId: run.retestArticleId ?? null,
        status: nextStatus,
        successCount: success,
      };
    }, TX_OPTIONS);

    if (!summary) return;

    if (summary.closeReservation) {
      const reservationId = await this.resolveReservationId(tenantId, runId, summary.reservationId);
      if (reservationId) {
        const reservation = await this.prisma.base.pointReservation.findFirst({
          where: { id: reservationId, tenantId },
          select: { id: true, status: true },
        });
        if (reservation && reservation.status === 'OPEN') {
          await this.billing.close({ tenantId, reservationId: reservation.id });
        }
      }
    }

    const isTerminalTransition =
      summary.transitioned &&
      (summary.status === 'COMPLETED' ||
        summary.status === 'PARTIAL' ||
        summary.status === 'FAILED');
    const isCancelledRetestDrain =
      summary.status === 'CANCELLED' &&
      summary.closeReservation &&
      summary.triggerType === 'RETEST';

    if ((isTerminalTransition || isCancelledRetestDrain) && this.completeHooks.length > 0) {
      const event: VisibilityRunCompleteEvent = {
        tenantId,
        brandId: summary.brandId,
        brandMarketId: summary.brandMarketId,
        runId,
        triggerType: summary.triggerType,
        retestArticleId: summary.retestArticleId,
        status: summary.status as VisibilityRunCompleteEvent['status'],
        successCount: summary.successCount,
      };

      for (const hook of this.completeHooks) {
        try {
          await hook.onVisibilityRunComplete(event);
        } catch (error) {
          this.logger.error(
            `visibility run complete hook "${hook.name}" failed for run ${runId}: ${
              error instanceof Error ? error.message : 'unknown'
            }`,
          );
        }
      }
    }
  }
}
