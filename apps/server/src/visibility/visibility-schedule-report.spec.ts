import { describe, expect, it, vi } from 'vitest';
import type { GeoRoiReportSummaryDto } from '@geomix/shared';
import type { BillingService } from '../billing/billing.service';
import type { BrandsService } from '../brands/brands.service';
import { FreeActionRateLimiter } from '../common/free-action-rate-limiter';
import { SecretBox } from '../common/secret-box';
import type { PrismaService } from '../prisma/prisma.service';
import type { RoiReportsService } from '../reports/roi-reports.service';
import { runInTenant } from '../tenant/tenant-context';
import type { FeishuWebhookService } from './feishu-webhook.service';
import type { VisibilityConfig } from './visibility.config';
import type { VisibilityEngineHealthService } from './visibility-engine-health.service';
import type { VisibilityRunLifecycleService } from './visibility-run-lifecycle.service';
import { VisibilityScheduleService } from './visibility-schedule.service';

const TEST_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const TEST_WEBHOOK = 'https://open.feishu.cn/open-apis/bot/v2/hook/test-hook-token-1234';
const TEST_SECRET = 'test_secret_value_xyz';

function makeSummary(): GeoRoiReportSummaryDto {
  return {
    version: 1,
    overview: {
      totalObservations: 20,
      mentionHits: 8,
      mentionRate: 0.4,
      mentionWilson: {
        hits: 8,
        trials: 20,
        rate: 0.4,
        lower: 0.2,
        upper: 0.6,
        halfWidth: 0.2,
        z: 1.96,
        confidenceLevel: 'MEDIUM',
      },
      citationHits: 4,
      citationRate: 0.2,
      ownedCitationHits: 2,
      ownedCitationRate: 0.1,
      top1Hits: 5,
      top1RatePct: 25,
      confidenceLevel: 'MEDIUM',
      did: null,
    },
    previousPeriod: {
      periodStart: '2026-11-28T00:00:00.000Z',
      periodEnd: '2026-12-04T23:59:59.999Z',
      totalObservations: 20,
      mentionHits: 7,
      mentionRate: 0.35,
      top1Hits: 4,
      top1RatePct: 20,
      top3Hits: 6,
      top3RatePct: 30,
      ownedCitationHits: 1,
      ownedCitationRate: 0.05,
      ownedCitationShare: 0.25,
      mentionRateDeltaPp: 5.0,
      top1RateDeltaPp: 5.0,
      ownedCitationRateDeltaPp: 5.0,
    },
    byProductLine: [
      {
        productLineId: 'pl_1',
        productLineName: 'Alpha',
        observations: 20,
        mentionHits: 8,
        mentionRate: 0.4,
        mentionRateDeltaPp: 5.0,
        top1Hits: 5,
        top1RatePct: 25,
        top3Hits: 7,
        top3RatePct: 35,
        ownedCitationHits: 2,
        ownedCitationRate: 0.1,
        ownedCitationRateDeltaPp: 5.0,
        topCompetitor: null,
      },
    ],
    byEngine: [],
    nearMiss: {
      totalOpportunities: 0,
      boostBriefsCreated: 0,
      convertedToCited: 0,
      tierCounts: {
        OPENED_NOT_CITED: 0,
        RETRIEVED_NOT_CITED: 0,
        CRAWLED_NOT_CITED: 0,
        MENTIONED_NOT_OWNED: 0,
      },
    },
    funnel: {
      publishedTotal: 0,
      l1Count: 0,
      l2Count: 0,
      l3Count: 0,
      crawlCheckedCount: 0,
      crawlOkCount: 0,
      crawlOkRate: null,
      indexNowAttemptedCount: 0,
      indexNowSuccessCount: 0,
      indexNowRate: null,
    },
    channelRanking: [],
    milestoneTrend: [],
  };
}

type FakeSchedule = {
  id: string;
  tenantId: string;
  brandId: string;
  brandMarketId: string;
  enabled: boolean;
  cadence: 'WEEKLY' | 'BIWEEKLY' | 'MONTHLY';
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
  autoReportEnabled: boolean;
  reportTitlePrefix: string | null;
  feishuWebhookEnc: string | null;
  feishuSecretEnc: string | null;
  lastReportBatchId: string | null;
  lastReportId: string | null;
  lastReportPushStatus: string | null;
  lastReportPushError: string | null;
  lastReportPushedAt: Date | null;
  lastReportShareUrl: string | null;
  createdAt: Date;
  updatedAt: Date;
};

type FakeBatchRun = {
  id: string;
  brandId: string;
  brandMarketId: string;
  triggerType: 'SCHEDULED' | 'MANUAL' | 'RETEST';
  scheduleBatchId: string | null;
  status: string;
  name: string;
  createdAt: Date;
  productLine: { name: string } | null;
};

function createReportHarness(options?: { schedules?: FakeSchedule[]; runs?: FakeBatchRun[] }) {
  const secretBox = new SecretBox({ key: TEST_KEY });
  const schedules: FakeSchedule[] = [...(options?.schedules ?? [])];
  const runs: FakeBatchRun[] = [...(options?.runs ?? [])];

  const prisma = {
    base: {
      visibilitySchedule: {
        findMany: vi.fn(async () =>
          schedules
            .filter((s) => s.autoReportEnabled && s.feishuWebhookEnc !== null)
            .map((s) => ({
              ...s,
              brand: { name: 'ARZOPA' },
              brandMarket: { id: s.brandMarketId, market: 'GLOBAL', localBrandName: 'ARZOPA' },
            })),
        ),
      },
    },
    scoped: {
      visibilitySchedule: {
        findFirst: vi.fn(
          async ({ where }: { where: { brandId?: string; brandMarketId?: string } }) =>
            schedules.find(
              (s) =>
                (!where.brandId || s.brandId === where.brandId) &&
                (!where.brandMarketId || s.brandMarketId === where.brandMarketId),
            ) ?? null,
        ),
        create: vi.fn(async ({ data }: { data: Partial<FakeSchedule> }) => {
          const row: FakeSchedule = {
            id: `sch_${schedules.length + 1}`,
            tenantId: data.tenantId ?? 'tenant_1',
            brandId: data.brandId ?? 'brand_1',
            brandMarketId: data.brandMarketId ?? 'bm_global',
            enabled: data.enabled ?? false,
            cadence: data.cadence ?? 'WEEKLY',
            dayOfWeek: data.dayOfWeek ?? 5,
            hour: data.hour ?? 12,
            minute: data.minute ?? 0,
            timezone: data.timezone ?? 'Asia/Shanghai',
            productLineIds: data.productLineIds ?? [],
            engines: data.engines ?? [],
            nextRunAt: data.nextRunAt ?? null,
            lastTriggeredAt: null,
            lastStatus: null,
            lastSkipReason: null,
            consecutiveSkips: 0,
            autoReportEnabled: data.autoReportEnabled ?? false,
            reportTitlePrefix: data.reportTitlePrefix ?? null,
            feishuWebhookEnc: data.feishuWebhookEnc ?? null,
            feishuSecretEnc: data.feishuSecretEnc ?? null,
            lastReportBatchId: null,
            lastReportId: null,
            lastReportPushStatus: null,
            lastReportPushError: null,
            lastReportPushedAt: null,
            lastReportShareUrl: null,
            createdAt: new Date('2026-12-10T00:00:00.000Z'),
            updatedAt: new Date('2026-12-10T00:00:00.000Z'),
          };
          schedules.push(row);
          return row;
        }),
        update: vi.fn(
          async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
            const row = schedules.find((s) => s.id === where.id);
            if (!row) throw new Error('not found');
            Object.assign(row, data, { updatedAt: new Date() });
            return row;
          },
        ),
        updateMany: vi.fn(
          async ({
            where,
            data,
          }: {
            where: { id: string; OR?: Array<{ lastReportBatchId: null | { not: string } }> };
            data: Record<string, unknown>;
          }) => {
            const matched = schedules.filter((s) => {
              if (s.id !== where.id) return false;
              if (where.OR) {
                const ok = where.OR.some((cond) =>
                  cond.lastReportBatchId === null
                    ? s.lastReportBatchId === null
                    : s.lastReportBatchId !== cond.lastReportBatchId.not,
                );
                if (!ok) return false;
              }
              return true;
            });
            for (const row of matched) {
              Object.assign(row, data);
            }
            return { count: matched.length };
          },
        ),
      },
      visibilityRun: {
        findFirst: vi.fn(
          async ({
            where,
          }: {
            where: { brandId: string; brandMarketId: string; triggerType: string };
          }) => {
            const matched = runs
              .filter(
                (r) =>
                  r.brandId === where.brandId &&
                  r.brandMarketId === where.brandMarketId &&
                  r.triggerType === where.triggerType &&
                  r.scheduleBatchId !== null,
              )
              .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
            return matched[0] ? { scheduleBatchId: matched[0].scheduleBatchId } : null;
          },
        ),
        findMany: vi.fn(async ({ where }: { where: { scheduleBatchId: string } }) =>
          runs
            .filter((r) => r.scheduleBatchId === where.scheduleBatchId)
            .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()),
        ),
      },
    },
  } as unknown as PrismaService;

  const brands = {
    resolveBrandMarket: vi.fn(async (brandId: string) => ({
      brand: { id: brandId, name: 'ARZOPA' },
      market: { id: 'bm_global', market: 'GLOBAL', localBrandName: 'ARZOPA' },
    })),
  } as unknown as BrandsService;

  const billing = {} as BillingService;
  const engineHealth = {} as VisibilityEngineHealthService;
  const runLifecycle = {} as VisibilityRunLifecycleService;
  const config = { featureEnabled: true } as VisibilityConfig;

  const feishuWebhook = {
    sendCard: vi.fn(async () => ({ ok: true, errorCode: 0, message: '飞书推送成功' })),
  } as unknown as FeishuWebhookService;

  const roiReports = {
    createReport: vi.fn(async () => ({
      id: 'rep_1',
      summary: makeSummary(),
    })),
    createShareLink: vi.fn(async () => ({
      shareUrl: 'https://app.geomix.example/share/reports/tok_weekly',
      token: 'tok_weekly',
    })),
  } as unknown as RoiReportsService;

  const rateLimiter = new FreeActionRateLimiter();

  const service = new VisibilityScheduleService(
    prisma,
    brands,
    billing,
    engineHealth,
    config,
    runLifecycle,
    secretBox,
    feishuWebhook,
    roiReports,
    rateLimiter,
  );

  return { service, schedules, secretBox, feishuWebhook, roiReports };
}

describe('VisibilityScheduleService Feishu auto-report & webhook', () => {
  it('encrypts webhook & secret at rest, masks webhook in response, and sends test card using stored secret', async () => {
    const { service, schedules, feishuWebhook } = createReportHarness();
    const saved = await runInTenant('tenant_1', () =>
      service.upsertSchedule(
        'brand_1',
        {
          enabled: true,
          cadence: 'WEEKLY',
          dayOfWeek: 5,
          hour: 12,
          minute: 0,
          timezone: 'Asia/Shanghai',
          productLineIds: [],
          engines: [],
          autoReportEnabled: true,
          reportTitlePrefix: 'ARZOPA 海外周报',
          feishuWebhookUrl: TEST_WEBHOOK,
          feishuSecret: TEST_SECRET,
          clearFeishuWebhook: false,
          clearFeishuSecret: false,
        },
        'GLOBAL',
      ),
    );

    // Zero plaintext leakage in response or DB row
    expect(saved.feishuWebhookConfigured).toBe(true);
    expect(saved.feishuWebhookMasked).toBe('https://open.feishu.cn/open-apis/bot/v2/hook/****1234');
    expect(saved.feishuSecretConfigured).toBe(true);
    expect(JSON.stringify(saved)).not.toContain('test-hook-token-1234');
    expect(JSON.stringify(saved)).not.toContain(TEST_SECRET);
    expect(schedules[0]!.feishuWebhookEnc).not.toContain('test-hook-token-1234');
    expect(schedules[0]!.feishuSecretEnc).not.toContain(TEST_SECRET);

    // Test webhook uses decrypted saved URL & secret when input is empty
    const testRes = await runInTenant('tenant_1', () =>
      service.testWebhook('brand_1', {}, 'GLOBAL'),
    );
    expect(testRes.ok).toBe(true);
    expect(feishuWebhook.sendCard).toHaveBeenCalledWith(
      expect.objectContaining({
        webhookUrl: TEST_WEBHOOK,
        secret: TEST_SECRET,
        maxAttempts: 1,
      }),
    );
  });

  it('generates report + share link and pushes Feishu card once when batch completes (idempotent on repeat sweep)', async () => {
    const box = new SecretBox({ key: TEST_KEY });
    const batchId = 'schedbatch:sch_1:2026-W50';
    const { service, schedules, feishuWebhook, roiReports } = createReportHarness({
      schedules: [
        {
          id: 'sch_1',
          tenantId: 'tenant_1',
          brandId: 'brand_1',
          brandMarketId: 'bm_global',
          enabled: true,
          cadence: 'WEEKLY',
          dayOfWeek: 5,
          hour: 12,
          minute: 0,
          timezone: 'Asia/Shanghai',
          productLineIds: [],
          engines: [],
          nextRunAt: new Date('2026-12-18T04:00:00.000Z'),
          lastTriggeredAt: new Date('2026-12-11T04:00:00.000Z'),
          lastStatus: 'TRIGGERED',
          lastSkipReason: null,
          consecutiveSkips: 0,
          autoReportEnabled: true,
          reportTitlePrefix: null,
          feishuWebhookEnc: JSON.stringify(box.encryptJson({ v: TEST_WEBHOOK })),
          feishuSecretEnc: JSON.stringify(box.encryptJson({ v: TEST_SECRET })),
          lastReportBatchId: null,
          lastReportId: null,
          lastReportPushStatus: null,
          lastReportPushError: null,
          lastReportPushedAt: null,
          lastReportShareUrl: null,
          createdAt: new Date('2026-12-01T00:00:00.000Z'),
          updatedAt: new Date('2026-12-01T00:00:00.000Z'),
        },
      ],
      runs: [
        {
          id: 'run_1',
          brandId: 'brand_1',
          brandMarketId: 'bm_global',
          triggerType: 'SCHEDULED',
          scheduleBatchId: batchId,
          status: 'COMPLETED',
          name: '定时观测 · Alpha',
          createdAt: new Date('2026-12-11T04:00:00.000Z'),
          productLine: { name: 'Alpha' },
        },
        {
          id: 'run_2',
          brandId: 'brand_1',
          brandMarketId: 'bm_global',
          triggerType: 'SCHEDULED',
          scheduleBatchId: batchId,
          status: 'FAILED',
          name: '定时观测 · Beta',
          createdAt: new Date('2026-12-11T04:00:30.000Z'),
          productLine: { name: 'Beta' },
        },
      ],
    });

    const now = new Date('2026-12-11T04:10:00.000Z');
    const r1 = await service.runReportSweep(now);
    expect(r1.sent).toBe(1);
    expect(roiReports.createReport).toHaveBeenCalledTimes(1);
    expect(roiReports.createShareLink).toHaveBeenCalledTimes(1);
    expect(feishuWebhook.sendCard).toHaveBeenCalledTimes(1);
    const sentCard = JSON.stringify(
      (feishuWebhook.sendCard as ReturnType<typeof vi.fn>).mock.calls[0]![0].card,
    );
    expect(sentCard).toContain('Beta'); // partial failure note included
    expect(sentCard).toContain('查看完整周报');
    expect(schedules[0]!.lastReportPushStatus).toBe('SENT');
    expect(schedules[0]!.lastReportBatchId).toBe(batchId);

    // Repeat sweep on the same batch -> strictly idempotent, zero duplicate reports or pushes
    const r2 = await service.runReportSweep(new Date('2026-12-11T04:13:00.000Z'));
    expect(r2.sent).toBe(0);
    expect(r2.claimed).toBe(0);
    expect(roiReports.createReport).toHaveBeenCalledTimes(1);
    expect(feishuWebhook.sendCard).toHaveBeenCalledTimes(1);
  });

  it('skips creating empty report when all runs in batch fail (SKIPPED_ALL_FAILED)', async () => {
    const box = new SecretBox({ key: TEST_KEY });
    const batchId = 'schedbatch:sch_2:2026-W50';
    const { service, schedules, feishuWebhook, roiReports } = createReportHarness({
      schedules: [
        {
          id: 'sch_2',
          tenantId: 'tenant_1',
          brandId: 'brand_1',
          brandMarketId: 'bm_global',
          enabled: true,
          cadence: 'WEEKLY',
          dayOfWeek: 5,
          hour: 12,
          minute: 0,
          timezone: 'Asia/Shanghai',
          productLineIds: [],
          engines: [],
          nextRunAt: new Date('2026-12-18T04:00:00.000Z'),
          lastTriggeredAt: new Date('2026-12-11T04:00:00.000Z'),
          lastStatus: 'TRIGGERED',
          lastSkipReason: null,
          consecutiveSkips: 0,
          autoReportEnabled: true,
          reportTitlePrefix: null,
          feishuWebhookEnc: JSON.stringify(box.encryptJson({ v: TEST_WEBHOOK })),
          feishuSecretEnc: null,
          lastReportBatchId: null,
          lastReportId: null,
          lastReportPushStatus: null,
          lastReportPushError: null,
          lastReportPushedAt: null,
          lastReportShareUrl: null,
          createdAt: new Date('2026-12-01T00:00:00.000Z'),
          updatedAt: new Date('2026-12-01T00:00:00.000Z'),
        },
      ],
      runs: [
        {
          id: 'run_fail',
          brandId: 'brand_1',
          brandMarketId: 'bm_global',
          triggerType: 'SCHEDULED',
          scheduleBatchId: batchId,
          status: 'FAILED',
          name: '定时观测 · Alpha',
          createdAt: new Date('2026-12-11T04:00:00.000Z'),
          productLine: { name: 'Alpha' },
        },
      ],
    });

    const res = await service.runReportSweep(new Date('2026-12-11T04:10:00.000Z'));
    expect(res.skippedAllFailed).toBe(1);
    expect(roiReports.createReport).not.toHaveBeenCalled();
    expect(feishuWebhook.sendCard).not.toHaveBeenCalled();
    expect(schedules[0]!.lastReportPushStatus).toBe('SKIPPED_ALL_FAILED');
  });
});
