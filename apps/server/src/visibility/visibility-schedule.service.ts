import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import {
  API_ERROR,
  AUTH_ERROR,
  DEFAULT_ROI_REPORT_SHARE_TTL_DAYS,
  VISIBILITY_ENGINE_LABELS,
  VISIBILITY_SCHEDULE_DEFAULTS,
  VISIBILITY_SCHEDULE_DRIFT_WINDOW_MS,
  VISIBILITY_SCHEDULE_RECENT_RUN_WINDOW_MS,
  VISIBILITY_SCHEDULE_REPORT_WAIT_TIMEOUT_MS,
  buildVisibilityScheduleBatchId,
  buildVisibilityScheduleIdempotencyKey,
  computeNextRunAfterExecution,
  computeNextVisibilityScheduleRunAt,
  findDisallowedMarketEngines,
  findRetiredVisibilityEngines,
  formatVisibilitySchedulePeriodKey,
  isAllowedFeishuWebhookUrl,
  maskFeishuWebhookUrl,
  readProductLineMarketSeedPrompts,
  toShanghaiDateKey,
  type GeoMarket,
  type ParsedVisibilityScheduleTestWebhookInput,
  type ParsedVisibilityScheduleUpsertInput,
  type VisibilityEngineKey,
  type VisibilityScheduleCadence,
  type VisibilityScheduleRecord,
  type VisibilityScheduleStatus,
  type VisibilityScheduleTestWebhookResponse,
} from '@geomix/shared';
import { BillingService } from '../billing/billing.service';
import { BrandsService } from '../brands/brands.service';
import { ApiError } from '../common/api-error';
import { FreeActionRateLimiter } from '../common/free-action-rate-limiter';
import { SecretBox, SecretBoxError, type EncryptedEnvelope } from '../common/secret-box';
import { PrismaService } from '../prisma/prisma.service';
import { RoiReportsService } from '../reports/roi-reports.service';
import { currentTenantId, runInTenant } from '../tenant/tenant-context';
import {
  FeishuWebhookService,
  buildFeishuTestCard,
  buildFeishuWeeklyReportCard,
  resolveFeishuCardTitlePrefix,
} from './feishu-webhook.service';
import { VISIBILITY_CONFIG, type VisibilityConfig } from './visibility.config';
import { VisibilityEngineHealthService } from './visibility-engine-health.service';
import { VisibilityRunLifecycleService } from './visibility-run-lifecycle.service';

const SWEEP_BATCH_LIMIT = 50;
const STAGGER_ENQUEUE_STEP_MS = 30_000;
const TEST_WEBHOOK_RATE_LIMIT = { max: 10, windowMs: 60_000 };
const TERMINAL_RUN_STATUSES = new Set(['COMPLETED', 'PARTIAL', 'FAILED', 'CANCELLED']);
const SUCCEEDED_RUN_STATUSES = new Set(['COMPLETED', 'PARTIAL']);
const SIX_DAYS_MS = 6 * 86_400_000;

export type VisibilityScheduleSweepReport = {
  scanned: number;
  claimed: number;
  triggeredSchedules: number;
  triggeredRuns: number;
  skippedDrift: number;
  skippedInactiveTenant: number;
  skippedNoEngine: number;
  skippedNoPrompts: number;
  skippedRecentRun: number;
  skippedInsufficientPoints: number;
  failed: number;
};

export type VisibilityScheduleReportSweepReport = {
  scanned: number;
  claimed: number;
  sent: number;
  skippedWaiting: number;
  skippedAllFailed: number;
  failed: number;
};

type ScheduleRowLike = {
  id: string;
  brandId: string;
  brandMarketId: string;
  enabled: boolean;
  cadence: VisibilityScheduleCadence;
  dayOfWeek: number;
  hour: number;
  minute: number;
  timezone: string;
  productLineIds: string[];
  engines: string[];
  nextRunAt: Date | null;
  lastTriggeredAt: Date | null;
  lastStatus: string | null;
  lastSkipReason: string | null;
  consecutiveSkips: number;
  autoReportEnabled?: boolean;
  reportTitlePrefix?: string | null;
  feishuWebhookEnc?: string | null;
  feishuSecretEnc?: string | null;
  lastReportBatchId?: string | null;
  lastReportId?: string | null;
  lastReportPushStatus?: string | null;
  lastReportPushError?: string | null;
  lastReportPushedAt?: Date | null;
  lastReportShareUrl?: string | null;
  updatedAt: Date;
};

function dedupeStringsCaseInsensitive(items: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

@Injectable()
export class VisibilityScheduleService {
  private readonly logger = new Logger(VisibilityScheduleService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(BrandsService) private readonly brands: BrandsService,
    @Inject(BillingService) private readonly billing: BillingService,
    @Inject(VisibilityEngineHealthService)
    private readonly engineHealth: VisibilityEngineHealthService,
    @Inject(VISIBILITY_CONFIG) private readonly config: VisibilityConfig,
    @Optional()
    @Inject(VisibilityRunLifecycleService)
    private readonly runLifecycle?: VisibilityRunLifecycleService,
    @Optional()
    @Inject(SecretBox)
    private readonly secretBox?: SecretBox,
    @Optional()
    @Inject(FeishuWebhookService)
    private readonly feishuWebhook?: FeishuWebhookService,
    @Optional()
    @Inject(RoiReportsService)
    private readonly roiReports?: RoiReportsService,
    @Optional()
    @Inject(FreeActionRateLimiter)
    private readonly rateLimiter?: FreeActionRateLimiter,
  ) {}

  private encryptSecretString(plaintext: string): string {
    const box = this.secretBox ?? new SecretBox();
    try {
      return JSON.stringify(box.encryptJson({ v: plaintext }));
    } catch (err) {
      if (err instanceof SecretBoxError) {
        throw new ApiError(500, 50001, err.message);
      }
      throw new ApiError(500, 50001, '凭据加密失败');
    }
  }

  private decryptSecretString(raw: string | null | undefined): string | null {
    if (!raw?.trim()) return null;
    const box = this.secretBox ?? new SecretBox();
    try {
      const envelope = JSON.parse(raw) as EncryptedEnvelope;
      const decoded = box.decryptJson<{ v?: unknown }>(envelope);
      return typeof decoded?.v === 'string' && decoded.v.trim() ? decoded.v.trim() : null;
    } catch {
      return null;
    }
  }

  private presentRecord(
    brandId: string,
    brandMarketId: string,
    market: GeoMarket,
    row: ScheduleRowLike | null,
  ): VisibilityScheduleRecord {
    if (!row) {
      return {
        id: null,
        configured: false,
        brandId,
        brandMarketId,
        market,
        enabled: VISIBILITY_SCHEDULE_DEFAULTS.enabled,
        cadence: VISIBILITY_SCHEDULE_DEFAULTS.cadence,
        dayOfWeek: VISIBILITY_SCHEDULE_DEFAULTS.dayOfWeek,
        hour: VISIBILITY_SCHEDULE_DEFAULTS.hour,
        minute: VISIBILITY_SCHEDULE_DEFAULTS.minute,
        timezone: VISIBILITY_SCHEDULE_DEFAULTS.timezone,
        productLineIds: [],
        engines: [],
        nextRunAt: null,
        lastTriggeredAt: null,
        lastStatus: null,
        lastSkipReason: null,
        consecutiveSkips: 0,
        autoReportEnabled: false,
        reportTitlePrefix: null,
        feishuWebhookConfigured: false,
        feishuWebhookMasked: null,
        feishuSecretConfigured: false,
        lastReportBatchId: null,
        lastReportId: null,
        lastReportPushStatus: null,
        lastReportPushError: null,
        lastReportPushedAt: null,
        lastReportShareUrl: null,
        updatedAt: null,
      };
    }

    const webhookConfigured = Boolean(row.feishuWebhookEnc?.trim());
    let webhookMasked: string | null = null;
    if (webhookConfigured) {
      const decrypted = this.decryptSecretString(row.feishuWebhookEnc);
      webhookMasked = decrypted
        ? maskFeishuWebhookUrl(decrypted)
        : 'https://open.feishu.cn/open-apis/bot/v2/hook/****';
    }

    return {
      id: row.id,
      configured: true,
      brandId: row.brandId,
      brandMarketId: row.brandMarketId,
      market,
      enabled: row.enabled,
      cadence: row.cadence,
      dayOfWeek: row.dayOfWeek,
      hour: row.hour,
      minute: row.minute,
      timezone: row.timezone,
      productLineIds: [...row.productLineIds],
      engines: [...row.engines] as VisibilityEngineKey[],
      nextRunAt: row.nextRunAt ? row.nextRunAt.toISOString() : null,
      lastTriggeredAt: row.lastTriggeredAt ? row.lastTriggeredAt.toISOString() : null,
      lastStatus: row.lastStatus,
      lastSkipReason: row.lastSkipReason,
      consecutiveSkips: row.consecutiveSkips,
      autoReportEnabled: Boolean(row.autoReportEnabled),
      reportTitlePrefix: row.reportTitlePrefix ?? null,
      feishuWebhookConfigured: webhookConfigured,
      feishuWebhookMasked: webhookMasked,
      feishuSecretConfigured: Boolean(row.feishuSecretEnc?.trim()),
      lastReportBatchId: row.lastReportBatchId ?? null,
      lastReportId: row.lastReportId ?? null,
      lastReportPushStatus: row.lastReportPushStatus ?? null,
      lastReportPushError: row.lastReportPushError ?? null,
      lastReportPushedAt: row.lastReportPushedAt ? row.lastReportPushedAt.toISOString() : null,
      lastReportShareUrl: row.lastReportShareUrl ?? null,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async getSchedule(brandId: string, market?: GeoMarket): Promise<VisibilityScheduleRecord> {
    const { brand, market: brandMarket } = await this.brands.resolveBrandMarket(brandId, market);
    const row = await this.prisma.scoped.visibilitySchedule.findFirst({
      where: { brandId: brand.id, brandMarketId: brandMarket.id },
    });
    return this.presentRecord(
      brand.id,
      brandMarket.id,
      brandMarket.market as GeoMarket,
      row as ScheduleRowLike | null,
    );
  }

  async upsertSchedule(
    brandId: string,
    input: ParsedVisibilityScheduleUpsertInput,
    market?: GeoMarket,
    now: Date = new Date(),
  ): Promise<VisibilityScheduleRecord> {
    const { brand, market: brandMarket } = await this.brands.resolveBrandMarket(brandId, market);
    const effectiveMarket: GeoMarket = brandMarket.market === 'GLOBAL' ? 'GLOBAL' : 'CN';

    const engines = [...new Set(input.engines)];
    if (engines.length > 0) {
      const retired = findRetiredVisibilityEngines(engines);
      if (retired.length > 0) {
        const labels = retired.map((key) => VISIBILITY_ENGINE_LABELS[key] ?? key);
        throw new ApiError(
          400,
          API_ERROR.BAD_REQUEST,
          `以下 AI 引擎已下线，无法用于定时观测：${labels.join('、')}`,
        );
      }
      const disallowed = findDisallowedMarketEngines(engines, effectiveMarket);
      if (disallowed.length > 0) {
        const labels = disallowed.map((key) => VISIBILITY_ENGINE_LABELS[key] ?? key);
        throw new ApiError(
          400,
          API_ERROR.BAD_REQUEST,
          `所选 AI 引擎不属于当前市场（${effectiveMarket}）：${labels.join('、')}`,
        );
      }
    }

    const productLineIds = [
      ...new Set(input.productLineIds.map((id) => id.trim()).filter(Boolean)),
    ];
    if (productLineIds.length > 0) {
      const matchedLines = await this.prisma.scoped.brandProductLine.findMany({
        where: { brandId: brand.id, id: { in: productLineIds } },
        select: { id: true },
      });
      if (matchedLines.length !== productLineIds.length) {
        throw new ApiError(400, API_ERROR.BAD_REQUEST, '部分所选产品线不存在或不属于当前品牌');
      }
    }

    const existing = (await this.prisma.scoped.visibilitySchedule.findFirst({
      where: { brandId: brand.id, brandMarketId: brandMarket.id },
    })) as ScheduleRowLike | null;

    let nextWebhookEnc: string | null = existing?.feishuWebhookEnc ?? null;
    if (input.clearFeishuWebhook) {
      nextWebhookEnc = null;
    } else if (input.feishuWebhookUrl && input.feishuWebhookUrl.trim()) {
      const trimmedUrl = input.feishuWebhookUrl.trim();
      if (!isAllowedFeishuWebhookUrl(trimmedUrl)) {
        throw new ApiError(
          400,
          API_ERROR.BAD_REQUEST,
          '飞书 Webhook URL 仅支持 https://open.feishu.cn/open-apis/bot/v2/hook/... 或 open.larksuite.com',
        );
      }
      nextWebhookEnc = this.encryptSecretString(trimmedUrl);
    }

    let nextSecretEnc: string | null = existing?.feishuSecretEnc ?? null;
    if (input.clearFeishuSecret) {
      nextSecretEnc = null;
    } else if (input.feishuSecret && input.feishuSecret.trim()) {
      nextSecretEnc = this.encryptSecretString(input.feishuSecret.trim());
    }

    const autoReportEnabled = Boolean(input.autoReportEnabled);
    if (autoReportEnabled && !nextWebhookEnc) {
      throw new ApiError(
        400,
        API_ERROR.BAD_REQUEST,
        '开启自动推送飞书周报前，请先配置有效的飞书 Webhook URL',
      );
    }

    const reportTitlePrefix =
      input.reportTitlePrefix === undefined
        ? (existing?.reportTitlePrefix ?? null)
        : input.reportTitlePrefix?.trim() || null;

    const nextRunAt = input.enabled
      ? computeNextVisibilityScheduleRunAt(
          {
            cadence: input.cadence,
            dayOfWeek: input.dayOfWeek,
            hour: input.hour,
            minute: input.minute,
            timezone: input.timezone,
          },
          now,
        )
      : null;

    let saved: ScheduleRowLike;
    if (existing) {
      const shouldResetSkips = !input.enabled || !existing.enabled;
      saved = (await this.prisma.scoped.visibilitySchedule.update({
        where: { id: existing.id },
        data: {
          enabled: input.enabled,
          cadence: input.cadence,
          dayOfWeek: input.dayOfWeek,
          hour: input.hour,
          minute: input.minute,
          timezone: input.timezone,
          productLineIds,
          engines,
          nextRunAt,
          autoReportEnabled,
          reportTitlePrefix,
          feishuWebhookEnc: nextWebhookEnc,
          feishuSecretEnc: nextSecretEnc,
          ...(shouldResetSkips ? { consecutiveSkips: 0 } : {}),
        },
      })) as ScheduleRowLike;
    } else {
      const tenantId = currentTenantId();
      if (!tenantId || tenantId === 'system') {
        throw new ApiError(401, AUTH_ERROR.UNAUTHORIZED, '未登录或会话已失效');
      }
      saved = (await this.prisma.scoped.visibilitySchedule.create({
        data: {
          tenantId,
          brandId: brand.id,
          brandMarketId: brandMarket.id,
          enabled: input.enabled,
          cadence: input.cadence,
          dayOfWeek: input.dayOfWeek,
          hour: input.hour,
          minute: input.minute,
          timezone: input.timezone,
          productLineIds,
          engines,
          nextRunAt,
          autoReportEnabled,
          reportTitlePrefix,
          feishuWebhookEnc: nextWebhookEnc,
          feishuSecretEnc: nextSecretEnc,
        },
      })) as ScheduleRowLike;
    }

    return this.presentRecord(brand.id, brandMarket.id, effectiveMarket, saved);
  }

  async testWebhook(
    brandId: string,
    input: ParsedVisibilityScheduleTestWebhookInput,
    market?: GeoMarket,
  ): Promise<VisibilityScheduleTestWebhookResponse> {
    const tenantId = currentTenantId();
    if (!tenantId || tenantId === 'system') {
      throw new ApiError(401, AUTH_ERROR.UNAUTHORIZED, '未登录或会话已失效');
    }
    this.rateLimiter?.assertAllowed('feishu_webhook_test', tenantId, TEST_WEBHOOK_RATE_LIMIT);

    const { brand, market: brandMarket } = await this.brands.resolveBrandMarket(brandId, market);
    const effectiveMarket: GeoMarket = brandMarket.market === 'GLOBAL' ? 'GLOBAL' : 'CN';

    const existing = (await this.prisma.scoped.visibilitySchedule.findFirst({
      where: { brandId: brand.id, brandMarketId: brandMarket.id },
    })) as ScheduleRowLike | null;

    const candidateUrl =
      input.feishuWebhookUrl?.trim() || this.decryptSecretString(existing?.feishuWebhookEnc);
    if (!candidateUrl) {
      throw new ApiError(400, API_ERROR.BAD_REQUEST, '请先输入或保存飞书 Webhook URL 再发送测试');
    }
    if (!isAllowedFeishuWebhookUrl(candidateUrl)) {
      throw new ApiError(
        400,
        API_ERROR.BAD_REQUEST,
        '飞书 Webhook URL 仅支持 https://open.feishu.cn/open-apis/bot/v2/hook/... 或 open.larksuite.com',
      );
    }

    const candidateSecret =
      input.feishuSecret?.trim() || this.decryptSecretString(existing?.feishuSecretEnc);

    const brandLabel = brandMarket.localBrandName?.trim() || brand.name;
    const titlePrefix = input.reportTitlePrefix?.trim() || existing?.reportTitlePrefix || null;
    const card = buildFeishuTestCard({
      brandName: brandLabel,
      market: effectiveMarket,
      titlePrefix,
      shareUrl: existing?.lastReportShareUrl ?? null,
    });

    const sender = this.feishuWebhook ?? new FeishuWebhookService();
    return sender.sendCard({
      webhookUrl: candidateUrl,
      secret: candidateSecret,
      card,
      maxAttempts: 1,
    });
  }

  async runDueSweep(now: Date = new Date()): Promise<VisibilityScheduleSweepReport> {
    const report: VisibilityScheduleSweepReport = {
      scanned: 0,
      claimed: 0,
      triggeredSchedules: 0,
      triggeredRuns: 0,
      skippedDrift: 0,
      skippedInactiveTenant: 0,
      skippedNoEngine: 0,
      skippedNoPrompts: 0,
      skippedRecentRun: 0,
      skippedInsufficientPoints: 0,
      failed: 0,
    };

    if (!this.config.featureEnabled) {
      return report;
    }

    const due = await this.prisma.base.visibilitySchedule.findMany({
      where: {
        enabled: true,
        nextRunAt: { lte: now },
      },
      include: {
        tenant: { select: { isActive: true, expiresAt: true } },
        brandMarket: {
          select: {
            id: true,
            market: true,
            localBrandName: true,
            seedPrompts: true,
          },
        },
      },
      orderBy: { nextRunAt: 'asc' },
      take: SWEEP_BATCH_LIMIT,
    });

    report.scanned = due.length;

    for (const schedule of due) {
      const scheduledAt = schedule.nextRunAt;
      if (!scheduledAt) continue;

      await runInTenant(schedule.tenantId, async () => {
        const timing = {
          cadence: schedule.cadence as VisibilityScheduleCadence,
          dayOfWeek: schedule.dayOfWeek,
          hour: schedule.hour,
          minute: schedule.minute,
          timezone: schedule.timezone,
        };
        const nextNextRunAt = computeNextRunAfterExecution(timing, scheduledAt, now);

        const claimed = await this.prisma.scoped.visibilitySchedule.updateMany({
          where: {
            id: schedule.id,
            enabled: true,
            nextRunAt: scheduledAt,
          },
          data: {
            nextRunAt: nextNextRunAt,
            updatedAt: now,
          },
        });
        if (claimed.count !== 1) {
          return;
        }
        report.claimed += 1;

        try {
          if (now.getTime() - scheduledAt.getTime() > VISIBILITY_SCHEDULE_DRIFT_WINDOW_MS) {
            await this.recordSkip(
              schedule.id,
              'SKIPPED_DRIFT',
              '错过预设执行窗口超过 6 小时，已顺延至下一周期',
              now,
              false,
            );
            report.skippedDrift += 1;
            return;
          }

          const tenant = schedule.tenant;
          if (!tenant || !tenant.isActive || tenant.expiresAt.getTime() <= now.getTime()) {
            const reason = !tenant || !tenant.isActive ? '租户账号已停用' : '租户账号已到期';
            await this.recordSkip(schedule.id, 'SKIPPED_INACTIVE_TENANT', reason, now, true);
            report.skippedInactiveTenant += 1;
            return;
          }

          const market: GeoMarket = schedule.brandMarket.market === 'GLOBAL' ? 'GLOBAL' : 'CN';
          const availability = await this.engineHealth.getAvailability(market);
          const onlineEngines = availability.engines
            .filter((item) => item.available)
            .map((item) => item.key);
          const onlineSet = new Set<string>(onlineEngines);

          const activeEngines: VisibilityEngineKey[] =
            schedule.engines.length > 0
              ? (schedule.engines.filter((key) => onlineSet.has(key)) as VisibilityEngineKey[])
              : onlineEngines;

          if (activeEngines.length === 0) {
            await this.recordSkip(
              schedule.id,
              'SKIPPED_NO_ENGINE',
              `当前市场（${market}）暂无可用的在线监测引擎`,
              now,
              true,
            );
            report.skippedNoEngine += 1;
            return;
          }

          const allProductLines = await this.prisma.scoped.brandProductLine.findMany({
            where: { brandId: schedule.brandId },
            orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
            select: { id: true, name: true, seedPromptsJson: true },
          });

          const selectedSet =
            schedule.productLineIds.length > 0 ? new Set(schedule.productLineIds) : null;

          const targets: Array<{
            productLineId: string | null;
            label: string;
            prompts: string[];
          }> = [];

          if (allProductLines.length > 0) {
            for (const line of allProductLines) {
              if (selectedSet && !selectedSet.has(line.id)) continue;
              const prompts = dedupeStringsCaseInsensitive(
                readProductLineMarketSeedPrompts(line.seedPromptsJson, market),
              );
              if (prompts.length > 0) {
                targets.push({ productLineId: line.id, label: line.name, prompts });
              }
            }
          } else if (!selectedSet) {
            const marketPrompts = dedupeStringsCaseInsensitive(schedule.brandMarket.seedPrompts);
            if (marketPrompts.length > 0) {
              targets.push({
                productLineId: null,
                label: schedule.brandMarket.localBrandName,
                prompts: marketPrompts,
              });
            }
          }

          if (targets.length === 0) {
            await this.recordSkip(
              schedule.id,
              'SKIPPED_NO_PROMPTS',
              '所选产品线尚未配置监控问句',
              now,
              true,
            );
            report.skippedNoPrompts += 1;
            return;
          }

          if (!this.runLifecycle) {
            throw new Error('VisibilityRunLifecycleService unavailable');
          }

          const periodKey = formatVisibilitySchedulePeriodKey(
            scheduledAt,
            timing.cadence,
            timing.timezone,
          );
          const scheduleBatchId = buildVisibilityScheduleBatchId(schedule.id, periodKey);
          const recentSince = new Date(now.getTime() - VISIBILITY_SCHEDULE_RECENT_RUN_WINDOW_MS);
          const unitPrice = await this.billing.unitPrice('visibility_check');

          let triggered = 0;
          let skippedRecent = 0;
          let skippedPoints = 0;
          let failedCount = 0;
          const skipNotes: string[] = [];

          for (const target of targets) {
            const recentRun = await this.prisma.scoped.visibilityRun.findFirst({
              where: {
                brandId: schedule.brandId,
                brandMarketId: schedule.brandMarketId,
                productLineId: target.productLineId,
                status: { in: ['QUEUED', 'RUNNING', 'COMPLETED'] },
                createdAt: { gte: recentSince },
              },
              select: { id: true },
            });
            if (recentRun) {
              skippedRecent += 1;
              report.skippedRecentRun += 1;
              skipNotes.push(`${target.label}：6 小时内已有监测任务`);
              continue;
            }

            const wallet = await this.billing.wallet(schedule.tenantId);
            const estimatedPoints = target.prompts.length * activeEngines.length * unitPrice;
            if (wallet.billingMode === 'STRICT' && wallet.available < estimatedPoints) {
              skippedPoints += 1;
              report.skippedInsufficientPoints += 1;
              skipNotes.push(
                `${target.label}：预计需 ${estimatedPoints} 点，当前可用 ${wallet.available} 点`,
              );
              continue;
            }

            const idempotencyKey = buildVisibilityScheduleIdempotencyKey(
              schedule.id,
              periodKey,
              target.productLineId,
            );
            const runName = `定时观测（${periodKey}）· ${target.label}`.slice(0, 80);
            const enqueueDelayMs = triggered * STAGGER_ENQUEUE_STEP_MS;

            try {
              await this.runLifecycle.createRun(
                schedule.brandId,
                {
                  market,
                  ...(target.productLineId ? { productLineId: target.productLineId } : {}),
                  name: runName,
                  engines: activeEngines,
                  prompts: target.prompts,
                  triggerType: 'SCHEDULED',
                  enqueueDelayMs,
                  scheduleBatchId,
                },
                idempotencyKey,
                'system:visibility-schedule',
                market,
              );
              triggered += 1;
              report.triggeredRuns += 1;
            } catch (err) {
              failedCount += 1;
              report.failed += 1;
              const msg = err instanceof Error ? err.message : '创建任务失败';
              skipNotes.push(`${target.label}：${msg}`);
              this.logger.warn(
                `visibility-schedule-sweep failed to create run for schedule=${schedule.id} target=${target.productLineId ?? 'default'}: ${msg}`,
              );
            }
          }

          if (triggered > 0) {
            report.triggeredSchedules += 1;
            const status: VisibilityScheduleStatus = skipNotes.length > 0 ? 'PARTIAL' : 'TRIGGERED';
            await this.prisma.scoped.visibilitySchedule.updateMany({
              where: { id: schedule.id },
              data: {
                lastTriggeredAt: now,
                lastStatus: status,
                lastSkipReason: skipNotes.length > 0 ? skipNotes.join('；').slice(0, 300) : null,
                consecutiveSkips: 0,
                updatedAt: now,
              },
            });
          } else {
            const status: VisibilityScheduleStatus =
              skippedPoints > 0
                ? 'SKIPPED_INSUFFICIENT_POINTS'
                : skippedRecent > 0
                  ? 'SKIPPED_RECENT_RUN'
                  : failedCount > 0
                    ? 'FAILED'
                    : 'SKIPPED_NO_PROMPTS';
            await this.recordSkip(
              schedule.id,
              status,
              skipNotes.join('；').slice(0, 300) || '未能触发监测任务',
              now,
              true,
            );
          }
        } catch (err) {
          report.failed += 1;
          const msg = err instanceof Error ? err.message : '定时观测执行异常';
          this.logger.warn(`visibility-schedule-sweep failed for schedule=${schedule.id}: ${msg}`);
          await this.recordSkip(schedule.id, 'FAILED', msg.slice(0, 300), now, true);
        }
      });
    }

    return report;
  }

  /**
   * 定时观测批次完结巡检：
   * 同一 scheduleBatchId 下所有产品线进入终态（或超过 45 分钟等待上限）后，
   * 只要 ≥ 1 条成功即自动生成近 7 天周报 + 公开分享链接并推送飞书群；全失败则跳过不发空周报。
   */
  async runReportSweep(now: Date = new Date()): Promise<VisibilityScheduleReportSweepReport> {
    const report: VisibilityScheduleReportSweepReport = {
      scanned: 0,
      claimed: 0,
      sent: 0,
      skippedWaiting: 0,
      skippedAllFailed: 0,
      failed: 0,
    };

    if (!this.config.featureEnabled || !this.roiReports) {
      return report;
    }

    const candidates = await this.prisma.base.visibilitySchedule.findMany({
      where: {
        autoReportEnabled: true,
        feishuWebhookEnc: { not: null },
      },
      include: {
        brand: { select: { name: true } },
        brandMarket: {
          select: {
            id: true,
            market: true,
            localBrandName: true,
          },
        },
      },
      take: SWEEP_BATCH_LIMIT,
    });

    report.scanned = candidates.length;

    for (const schedule of candidates) {
      await runInTenant(schedule.tenantId, async () => {
        const latestScheduledRun = await this.prisma.scoped.visibilityRun.findFirst({
          where: {
            brandId: schedule.brandId,
            brandMarketId: schedule.brandMarketId,
            triggerType: 'SCHEDULED',
            scheduleBatchId: { not: null },
          },
          orderBy: { createdAt: 'desc' },
          select: { scheduleBatchId: true },
        });

        const batchId = latestScheduledRun?.scheduleBatchId;
        if (!batchId || batchId === schedule.lastReportBatchId) {
          return;
        }

        const batchRuns = await this.prisma.scoped.visibilityRun.findMany({
          where: {
            brandId: schedule.brandId,
            brandMarketId: schedule.brandMarketId,
            scheduleBatchId: batchId,
          },
          include: {
            productLine: { select: { name: true } },
          },
          orderBy: { createdAt: 'asc' },
        });

        if (batchRuns.length === 0) {
          return;
        }

        const allTerminal = batchRuns.every((run) => TERMINAL_RUN_STATUSES.has(run.status));
        const earliestCreatedAt = batchRuns[0]!.createdAt.getTime();
        const timedOut =
          now.getTime() - earliestCreatedAt >= VISIBILITY_SCHEDULE_REPORT_WAIT_TIMEOUT_MS;

        if (!allTerminal && !timedOut) {
          report.skippedWaiting += 1;
          return;
        }

        // 原子占位：按 lastReportBatchId != batchId 保证同一批次最多出 1 份周报、推 1 次飞书
        const claimed = await this.prisma.scoped.visibilitySchedule.updateMany({
          where: {
            id: schedule.id,
            OR: [{ lastReportBatchId: null }, { lastReportBatchId: { not: batchId } }],
          },
          data: {
            lastReportBatchId: batchId,
            updatedAt: now,
          },
        });
        if (claimed.count !== 1) {
          return;
        }
        report.claimed += 1;

        const succeededRuns = batchRuns.filter((run) => SUCCEEDED_RUN_STATUSES.has(run.status));
        const failedRuns = batchRuns.filter((run) => !SUCCEEDED_RUN_STATUSES.has(run.status));

        if (succeededRuns.length === 0) {
          await this.prisma.scoped.visibilitySchedule.updateMany({
            where: { id: schedule.id },
            data: {
              lastReportPushStatus: 'SKIPPED_ALL_FAILED',
              lastReportPushError: '本批次所有产品线观测均失败或已取消，未生成空周报',
              lastReportPushedAt: now,
              updatedAt: now,
            },
          });
          report.skippedAllFailed += 1;
          return;
        }

        const webhookUrl = this.decryptSecretString(schedule.feishuWebhookEnc);
        if (!webhookUrl) {
          await this.prisma.scoped.visibilitySchedule.updateMany({
            where: { id: schedule.id },
            data: {
              lastReportPushStatus: 'SKIPPED_NO_WEBHOOK',
              lastReportPushError: '飞书 Webhook 配置缺失或解密失败',
              lastReportPushedAt: now,
              updatedAt: now,
            },
          });
          report.failed += 1;
          return;
        }
        const secret = this.decryptSecretString(schedule.feishuSecretEnc);

        try {
          const market: GeoMarket = schedule.brandMarket.market === 'GLOBAL' ? 'GLOBAL' : 'CN';
          const brandName = schedule.brandMarket.localBrandName?.trim() || schedule.brand.name;
          const periodEndDate = now;
          const periodStartDate = new Date(now.getTime() - SIX_DAYS_MS);
          const periodStart = toShanghaiDateKey(periodStartDate);
          const periodEnd = toShanghaiDateKey(periodEndDate);
          const titlePrefix = resolveFeishuCardTitlePrefix(
            brandName,
            market,
            schedule.reportTitlePrefix,
          );
          const reportTitle = `${titlePrefix}（${periodStart} ~ ${periodEnd}）`.slice(0, 120);

          const createdReport = await this.roiReports!.createReport(
            schedule.brandId,
            {
              market,
              periodStart,
              periodEnd,
              locale: 'zh-CN',
              title: reportTitle,
            },
            { tenantId: schedule.tenantId },
            market,
          );

          const share = await this.roiReports!.createShareLink(
            createdReport.id,
            { ttlDays: DEFAULT_ROI_REPORT_SHARE_TTL_DAYS },
            { tenantId: schedule.tenantId },
          );

          const failedProductLines = failedRuns.map(
            (run) => run.productLine?.name?.trim() || run.name,
          );
          const card = buildFeishuWeeklyReportCard({
            brandName,
            market,
            titlePrefix: schedule.reportTitlePrefix,
            periodStart: periodStartDate,
            periodEnd: periodEndDate,
            summary: createdReport.summary,
            shareUrl: share.shareUrl,
            failedProductLines,
          });

          const sender = this.feishuWebhook ?? new FeishuWebhookService();
          const sendRes = await sender.sendCard({
            webhookUrl,
            secret,
            card,
            maxAttempts: 3,
          });

          await this.prisma.scoped.visibilitySchedule.updateMany({
            where: { id: schedule.id },
            data: {
              lastReportId: createdReport.id,
              lastReportShareUrl: share.shareUrl,
              lastReportPushStatus: sendRes.ok ? 'SENT' : 'FAILED',
              lastReportPushError: sendRes.ok ? null : sendRes.message.slice(0, 300),
              lastReportPushedAt: now,
              updatedAt: now,
            },
          });

          if (sendRes.ok) {
            report.sent += 1;
          } else {
            report.failed += 1;
          }
        } catch (err) {
          report.failed += 1;
          const msg = err instanceof Error ? err.message : '自动周报生成或推送失败';
          this.logger.warn(
            `visibility-schedule-report-sweep failed for schedule=${schedule.id} batch=${batchId}: ${msg}`,
          );
          await this.prisma.scoped.visibilitySchedule.updateMany({
            where: { id: schedule.id },
            data: {
              lastReportPushStatus: 'FAILED',
              lastReportPushError: msg.slice(0, 300),
              lastReportPushedAt: now,
              updatedAt: now,
            },
          });
        }
      });
    }

    return report;
  }

  private async recordSkip(
    scheduleId: string,
    status: VisibilityScheduleStatus,
    reason: string,
    now: Date,
    incrementConsecutiveSkips: boolean,
  ): Promise<void> {
    await this.prisma.scoped.visibilitySchedule.updateMany({
      where: { id: scheduleId },
      data: {
        lastTriggeredAt: now,
        lastStatus: status,
        lastSkipReason: reason.slice(0, 300),
        ...(incrementConsecutiveSkips ? { consecutiveSkips: { increment: 1 } } : {}),
        updatedAt: now,
      },
    });
  }
}
