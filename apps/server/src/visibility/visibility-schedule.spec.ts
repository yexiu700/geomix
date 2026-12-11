import { describe, expect, it, vi } from 'vitest';
import type { VisibilityEngineKey } from '@geomix/shared';
import type { BillingService } from '../billing/billing.service';
import type { BrandsService } from '../brands/brands.service';
import type { PrismaService } from '../prisma/prisma.service';
import { runInTenant } from '../tenant/tenant-context';
import type { VisibilityConfig } from './visibility.config';
import type { VisibilityEngineHealthService } from './visibility-engine-health.service';
import type { VisibilityRunLifecycleService } from './visibility-run-lifecycle.service';
import { VisibilityScheduleService } from './visibility-schedule.service';

type FakeScheduleRow = {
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
  createdAt: Date;
  updatedAt: Date;
};

function createHarness(options?: {
  schedules?: FakeScheduleRow[];
  productLines?: Array<{ id: string; brandId: string; name: string; seedPromptsJson: unknown }>;
  recentRunProductLineIds?: Array<string | null>;
  onlineEngines?: VisibilityEngineKey[];
  wallet?: { billingMode: 'SHADOW' | 'STRICT'; available: number };
  unitPrice?: number;
  tenantActive?: boolean;
  tenantExpiresAt?: Date;
  market?: 'CN' | 'GLOBAL';
  marketSeedPrompts?: string[];
}) {
  const market = options?.market ?? 'GLOBAL';
  const schedules: FakeScheduleRow[] = [...(options?.schedules ?? [])];
  const productLines = options?.productLines ?? [
    {
      id: 'pl_alpha',
      brandId: 'brand_1',
      name: 'Alpha Line',
      seedPromptsJson: { GLOBAL: ['best alpha tool', 'alpha vs beta'], CN: ['国产 Alpha 推荐'] },
    },
    {
      id: 'pl_beta',
      brandId: 'brand_1',
      name: 'Beta Line',
      seedPromptsJson: { GLOBAL: ['best beta tool'], CN: ['国产 Beta 推荐'] },
    },
  ];
  const recentSet = new Set(options?.recentRunProductLineIds ?? []);
  const onlineEngines: VisibilityEngineKey[] = options?.onlineEngines ?? ['chatgpt', 'perplexity'];
  const walletState = options?.wallet ?? { billingMode: 'STRICT' as const, available: 500 };
  const unitPrice = options?.unitPrice ?? 2;
  const tenantActive = options?.tenantActive ?? true;
  const tenantExpiresAt = options?.tenantExpiresAt ?? new Date('2028-01-01T00:00:00.000Z');

  const prisma = {
    base: {
      visibilitySchedule: {
        findMany: vi.fn(
          async ({ where }: { where: { enabled: boolean; nextRunAt: { lte: Date } } }) =>
            schedules
              .filter(
                (row) =>
                  row.enabled === where.enabled &&
                  row.nextRunAt !== null &&
                  row.nextRunAt.getTime() <= where.nextRunAt.lte.getTime(),
              )
              .map((row) => ({
                ...row,
                tenant: { isActive: tenantActive, expiresAt: tenantExpiresAt },
                brandMarket: {
                  id: row.brandMarketId,
                  market,
                  localBrandName: 'Acme Global',
                  seedPrompts: options?.marketSeedPrompts ?? [],
                },
              })),
        ),
      },
    },
    scoped: {
      visibilitySchedule: {
        findFirst: vi.fn(
          async ({ where }: { where: { brandId?: string; brandMarketId?: string } }) =>
            schedules.find(
              (row) =>
                (!where.brandId || row.brandId === where.brandId) &&
                (!where.brandMarketId || row.brandMarketId === where.brandMarketId),
            ) ?? null,
        ),
        create: vi.fn(async ({ data }: { data: Partial<FakeScheduleRow> }) => {
          const row: FakeScheduleRow = {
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
            where: { id: string; enabled?: boolean; nextRunAt?: Date };
            data: Record<string, unknown>;
          }) => {
            const matched = schedules.filter((row) => {
              if (row.id !== where.id) return false;
              if (where.enabled !== undefined && row.enabled !== where.enabled) return false;
              if (
                where.nextRunAt !== undefined &&
                row.nextRunAt?.getTime() !== where.nextRunAt.getTime()
              ) {
                return false;
              }
              return true;
            });
            for (const row of matched) {
              for (const [key, val] of Object.entries(data)) {
                if (
                  key === 'consecutiveSkips' &&
                  val &&
                  typeof val === 'object' &&
                  'increment' in val
                ) {
                  row.consecutiveSkips += Number((val as { increment: number }).increment);
                } else {
                  (row as Record<string, unknown>)[key] = val;
                }
              }
            }
            return { count: matched.length };
          },
        ),
      },
      brandProductLine: {
        findMany: vi.fn(async ({ where }: { where: { brandId: string; id?: { in: string[] } } }) =>
          productLines.filter(
            (pl) => pl.brandId === where.brandId && (!where.id?.in || where.id.in.includes(pl.id)),
          ),
        ),
      },
      visibilityRun: {
        findFirst: vi.fn(async ({ where }: { where: { productLineId: string | null } }) =>
          recentSet.has(where.productLineId) ? { id: 'recent_run_1' } : null,
        ),
      },
    },
  } as unknown as PrismaService;

  const brands = {
    resolveBrandMarket: vi.fn(async (brandId: string, requestedMarket?: 'CN' | 'GLOBAL') => {
      const m = requestedMarket ?? market;
      return {
        brand: { id: brandId, tenantId: 'tenant_1', name: 'Acme' },
        market: {
          id: m === 'GLOBAL' ? 'bm_global' : 'bm_cn',
          market: m,
          localBrandName: m === 'GLOBAL' ? 'Acme Global' : 'Acme 中国',
        },
      };
    }),
  } as unknown as BrandsService;

  const billing = {
    unitPrice: vi.fn(async () => unitPrice),
    wallet: vi.fn(async () => ({ ...walletState })),
  } as unknown as BillingService;

  const engineHealth = {
    getAvailability: vi.fn(async () => ({
      engines: onlineEngines.map((key) => ({ key, available: true })),
    })),
  } as unknown as VisibilityEngineHealthService;

  const runLifecycle = {
    createRun: vi.fn(async () => ({ id: 'vis_run_created' })),
  } as unknown as VisibilityRunLifecycleService;

  const config = { featureEnabled: true } as VisibilityConfig;

  const service = new VisibilityScheduleService(
    prisma,
    brands,
    billing,
    engineHealth,
    config,
    runLifecycle,
  );

  return { service, schedules, runLifecycle, billing, engineHealth };
}

describe('VisibilityScheduleService', () => {
  it('returns default Friday 12:00 Asia/Shanghai template when unconfigured and isolates by BrandMarket', async () => {
    const { service } = createHarness();
    const globalDefault = await runInTenant('tenant_1', () =>
      service.getSchedule('brand_1', 'GLOBAL'),
    );
    expect(globalDefault).toMatchObject({
      id: null,
      configured: false,
      market: 'GLOBAL',
      enabled: false,
      cadence: 'WEEKLY',
      dayOfWeek: 5,
      hour: 12,
      minute: 0,
      timezone: 'Asia/Shanghai',
      nextRunAt: null,
    });

    const thursday = new Date('2026-12-10T02:00:00.000Z');
    const savedGlobal = await runInTenant('tenant_1', () =>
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
          autoReportEnabled: false,
          clearFeishuWebhook: false,
          clearFeishuSecret: false,
        },
        'GLOBAL',
        thursday,
      ),
    );
    expect(savedGlobal.enabled).toBe(true);
    expect(savedGlobal.nextRunAt).toBe('2026-12-11T04:00:00.000Z');

    // CN market remains unconfigured & disabled
    const cnSchedule = await runInTenant('tenant_1', () => service.getSchedule('brand_1', 'CN'));
    expect(cnSchedule.configured).toBe(false);
    expect(cnSchedule.enabled).toBe(false);
  });

  it('triggers SCHEDULED runs per product line with latest prompts, staggered delay, and prevents duplicate triggers in the same week', async () => {
    const dueAt = new Date('2026-12-11T04:00:00.000Z'); // Fri 12:00 CST (2026-W50)
    const { service, schedules, runLifecycle } = createHarness({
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
          nextRunAt: dueAt,
          lastTriggeredAt: null,
          lastStatus: null,
          lastSkipReason: null,
          consecutiveSkips: 0,
          createdAt: new Date('2026-12-01T00:00:00.000Z'),
          updatedAt: new Date('2026-12-01T00:00:00.000Z'),
        },
      ],
    });

    const now = new Date('2026-12-11T04:01:00.000Z');
    const report1 = await service.runDueSweep(now);
    expect(report1.scanned).toBe(1);
    expect(report1.triggeredSchedules).toBe(1);
    expect(report1.triggeredRuns).toBe(2);
    expect(runLifecycle.createRun).toHaveBeenCalledTimes(2);

    // First product line: delay 0, second product line: staggered 30s
    expect(runLifecycle.createRun).toHaveBeenNthCalledWith(
      1,
      'brand_1',
      expect.objectContaining({
        market: 'GLOBAL',
        productLineId: 'pl_alpha',
        triggerType: 'SCHEDULED',
        prompts: ['best alpha tool', 'alpha vs beta'],
        engines: ['chatgpt', 'perplexity'],
        enqueueDelayMs: 0,
      }),
      'schedule:sch_1:2026-W50:pl_alpha',
      'system:visibility-schedule',
      'GLOBAL',
    );
    expect(runLifecycle.createRun).toHaveBeenNthCalledWith(
      2,
      'brand_1',
      expect.objectContaining({
        market: 'GLOBAL',
        productLineId: 'pl_beta',
        triggerType: 'SCHEDULED',
        prompts: ['best beta tool'],
        engines: ['chatgpt', 'perplexity'],
        enqueueDelayMs: 30_000,
      }),
      'schedule:sch_1:2026-W50:pl_beta',
      'system:visibility-schedule',
      'GLOBAL',
    );

    // nextRunAt advanced to next Friday 12:00 CST (2026-12-18T04:00:00.000Z)
    expect(schedules[0]!.nextRunAt?.toISOString()).toBe('2026-12-18T04:00:00.000Z');
    expect(schedules[0]!.lastStatus).toBe('TRIGGERED');

    // Second sweep in the same week -> 0 scanned, no duplicate runs
    const report2 = await service.runDueSweep(new Date('2026-12-11T04:06:00.000Z'));
    expect(report2.scanned).toBe(0);
    expect(report2.triggeredRuns).toBe(0);
    expect(runLifecycle.createRun).toHaveBeenCalledTimes(2);
  });

  it('skips product lines that already had a run within 6 hours (SKIPPED_RECENT_RUN)', async () => {
    const dueAt = new Date('2026-12-11T04:00:00.000Z');
    const { service, schedules, runLifecycle } = createHarness({
      recentRunProductLineIds: ['pl_alpha', 'pl_beta'],
      schedules: [
        {
          id: 'sch_recent',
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
          nextRunAt: dueAt,
          lastTriggeredAt: null,
          lastStatus: null,
          lastSkipReason: null,
          consecutiveSkips: 0,
          createdAt: new Date('2026-12-01T00:00:00.000Z'),
          updatedAt: new Date('2026-12-01T00:00:00.000Z'),
        },
      ],
    });

    const report = await service.runDueSweep(new Date('2026-12-11T04:02:00.000Z'));
    expect(report.skippedRecentRun).toBe(2);
    expect(report.triggeredRuns).toBe(0);
    expect(runLifecycle.createRun).not.toHaveBeenCalled();
    expect(schedules[0]!.lastStatus).toBe('SKIPPED_RECENT_RUN');
    expect(schedules[0]!.consecutiveSkips).toBe(1);
  });

  it('skips catch-up and advances to next cycle when downtime drift exceeds 6 hours', async () => {
    const dueAt = new Date('2026-12-11T04:00:00.000Z');
    const { service, schedules, runLifecycle } = createHarness({
      schedules: [
        {
          id: 'sch_drift',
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
          nextRunAt: dueAt,
          lastTriggeredAt: null,
          lastStatus: null,
          lastSkipReason: null,
          consecutiveSkips: 0,
          createdAt: new Date('2026-12-01T00:00:00.000Z'),
          updatedAt: new Date('2026-12-01T00:00:00.000Z'),
        },
      ],
    });

    // 7 hours late
    const report = await service.runDueSweep(new Date('2026-12-11T11:00:00.000Z'));
    expect(report.skippedDrift).toBe(1);
    expect(report.triggeredRuns).toBe(0);
    expect(runLifecycle.createRun).not.toHaveBeenCalled();
    expect(schedules[0]!.lastStatus).toBe('SKIPPED_DRIFT');
    expect(schedules[0]!.nextRunAt?.toISOString()).toBe('2026-12-18T04:00:00.000Z');
  });

  it('falls back to remaining online engines when some configured engines are offline', async () => {
    const dueAt = new Date('2026-12-11T04:00:00.000Z');
    const { service, runLifecycle } = createHarness({
      onlineEngines: ['perplexity'], // chatgpt offline
      schedules: [
        {
          id: 'sch_partial_engine',
          tenantId: 'tenant_1',
          brandId: 'brand_1',
          brandMarketId: 'bm_global',
          enabled: true,
          cadence: 'WEEKLY',
          dayOfWeek: 5,
          hour: 12,
          minute: 0,
          timezone: 'Asia/Shanghai',
          productLineIds: ['pl_beta'],
          engines: ['chatgpt', 'perplexity'],
          nextRunAt: dueAt,
          lastTriggeredAt: null,
          lastStatus: null,
          lastSkipReason: null,
          consecutiveSkips: 0,
          createdAt: new Date('2026-12-01T00:00:00.000Z'),
          updatedAt: new Date('2026-12-01T00:00:00.000Z'),
        },
      ],
    });

    const report = await service.runDueSweep(new Date('2026-12-11T04:02:00.000Z'));
    expect(report.triggeredRuns).toBe(1);
    expect(runLifecycle.createRun).toHaveBeenCalledWith(
      'brand_1',
      expect.objectContaining({ engines: ['perplexity'] }),
      expect.any(String),
      'system:visibility-schedule',
      'GLOBAL',
    );
  });

  it('records SKIPPED_NO_ENGINE when all engines are offline', async () => {
    const dueAt = new Date('2026-12-11T04:00:00.000Z');
    const { service, schedules, runLifecycle } = createHarness({
      onlineEngines: [],
      schedules: [
        {
          id: 'sch_no_engine',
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
          nextRunAt: dueAt,
          lastTriggeredAt: null,
          lastStatus: null,
          lastSkipReason: null,
          consecutiveSkips: 0,
          createdAt: new Date('2026-12-01T00:00:00.000Z'),
          updatedAt: new Date('2026-12-01T00:00:00.000Z'),
        },
      ],
    });

    const report = await service.runDueSweep(new Date('2026-12-11T04:02:00.000Z'));
    expect(report.skippedNoEngine).toBe(1);
    expect(runLifecycle.createRun).not.toHaveBeenCalled();
    expect(schedules[0]!.lastStatus).toBe('SKIPPED_NO_ENGINE');
    expect(schedules[0]!.consecutiveSkips).toBe(1);
  });

  it('gracefully skips with SKIPPED_INSUFFICIENT_POINTS in STRICT mode without deducting negative points', async () => {
    const dueAt = new Date('2026-12-11T04:00:00.000Z');
    const { service, schedules, runLifecycle } = createHarness({
      wallet: { billingMode: 'STRICT', available: 1 }, // needs >= 4 pts
      unitPrice: 2,
      schedules: [
        {
          id: 'sch_low_pts',
          tenantId: 'tenant_1',
          brandId: 'brand_1',
          brandMarketId: 'bm_global',
          enabled: true,
          cadence: 'WEEKLY',
          dayOfWeek: 5,
          hour: 12,
          minute: 0,
          timezone: 'Asia/Shanghai',
          productLineIds: ['pl_beta'],
          engines: [],
          nextRunAt: dueAt,
          lastTriggeredAt: null,
          lastStatus: null,
          lastSkipReason: null,
          consecutiveSkips: 1,
          createdAt: new Date('2026-12-01T00:00:00.000Z'),
          updatedAt: new Date('2026-12-01T00:00:00.000Z'),
        },
      ],
    });

    const report = await service.runDueSweep(new Date('2026-12-11T04:02:00.000Z'));
    expect(report.skippedInsufficientPoints).toBe(1);
    expect(report.triggeredRuns).toBe(0);
    expect(runLifecycle.createRun).not.toHaveBeenCalled();
    expect(schedules[0]!.lastStatus).toBe('SKIPPED_INSUFFICIENT_POINTS');
    expect(schedules[0]!.consecutiveSkips).toBe(2);
  });
});
