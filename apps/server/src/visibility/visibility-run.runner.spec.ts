import { Prisma } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../common/api-error';
import type { BillingService } from '../billing/billing.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { VisibilityCollectorService } from './visibility-collector.service';
import type { VisibilityJudgeService } from './visibility-judge.service';
import {
  MAX_RETRIEVED_SOURCES_PER_OBSERVATION,
  normalizeRetrievedHttpUrl,
  parseRetrievedSourcesFromRawMeta,
  sanitizeObservationRawMeta,
} from './visibility-raw-meta';
import { VisibilityRunRunner } from './visibility-run.runner';

describe('VisibilityRunRunner billing settle rollback (B-01)', () => {
  it('rolls back persisted SUCCESS observation, citations, retrievedSources, rawMetaJson, and doneCount to FAILED when billing.settle throws', async () => {
    const state = {
      runStatus: 'RUNNING',
      doneCount: 0,
      failCount: 0,
      lastError: null as string | null,
      obsStatus: 'PENDING' as 'PENDING' | 'RUNNING' | 'SUCCESS' | 'FAILED' | 'SKIPPED',
      answerText: null as string | null,
      rawMetaJson: null as unknown,
      citationsCount: 0,
      retrievedSourcesCount: 0,
    };

    const tx = {
      visibilityRun: {
        findFirst: vi.fn(async () => ({
          id: 'run_1',
          tenantId: 'tenant_a',
          brandId: 'brand_a',
          brandMarketId: 'bm_cn',
          name: 'Test Run',
          triggerType: 'MANUAL',
          retestArticleId: null,
          status: state.runStatus,
          totalChecks: 1,
          doneCount: state.doneCount,
          failCount: state.failCount,
          unitPrice: 2,
          reservationId: 'res_closed_1',
        })),
        update: vi.fn(async (args: { data: Record<string, unknown> }) => {
          const d = args.data;
          if (typeof d.status === 'string') state.runStatus = d.status;
          if (d.doneCount && typeof d.doneCount === 'object') {
            const dc = d.doneCount as { increment?: number; decrement?: number };
            if (dc.increment) state.doneCount += dc.increment;
            if (dc.decrement) state.doneCount -= dc.decrement;
          }
          if (d.failCount && typeof d.failCount === 'object') {
            const fc = d.failCount as { increment?: number };
            if (fc.increment) state.failCount += fc.increment;
          }
          if (typeof d.lastError === 'string') state.lastError = d.lastError;
          return {};
        }),
        updateMany: vi.fn(async (args: { data: Record<string, unknown> }) => {
          if (typeof args.data.status === 'string') state.runStatus = args.data.status;
          return { count: 1 };
        }),
      },
      visibilityObservation: {
        findMany: vi.fn(async () => (state.obsStatus === 'PENDING' ? [{ id: 'obs_1' }] : [])),
        findFirst: vi.fn(async (args: { where?: { status?: string } }) => {
          if (args.where?.status && args.where.status !== state.obsStatus) return null;
          return { id: 'obs_1', status: state.obsStatus };
        }),
        count: vi.fn(async () => (state.obsStatus === 'RUNNING' ? 1 : 0)),
        updateMany: vi.fn(
          async (args: {
            where?: { status?: string; checkedAt?: { lt?: Date } };
            data: Record<string, unknown>;
          }) => {
            if (args.where?.status && args.where.status !== state.obsStatus) {
              return { count: 0 };
            }
            if (args.where?.checkedAt?.lt) {
              return { count: 0 };
            }
            if (typeof args.data.status === 'string') {
              state.obsStatus = args.data.status as typeof state.obsStatus;
            }
            return { count: 1 };
          },
        ),
        update: vi.fn(async (args: { data: Record<string, unknown> }) => {
          if (typeof args.data.status === 'string') {
            state.obsStatus = args.data.status as typeof state.obsStatus;
          }
          if ('answerText' in args.data) {
            state.answerText = (args.data.answerText as string | null) ?? null;
          }
          if ('rawMetaJson' in args.data) {
            state.rawMetaJson = args.data.rawMetaJson;
          }
          return {};
        }),
        groupBy: vi.fn(async () => [{ status: state.obsStatus, _count: { _all: 1 } }]),
      },
      visibilityCitation: {
        deleteMany: vi.fn(async () => {
          state.citationsCount = 0;
          return { count: 1 };
        }),
        createMany: vi.fn(async (args: { data: unknown[] }) => {
          state.citationsCount = args.data.length;
          return { count: args.data.length };
        }),
      },
      visibilityRetrievedSource: {
        deleteMany: vi.fn(async () => {
          state.retrievedSourcesCount = 0;
          return { count: 1 };
        }),
        createMany: vi.fn(async (args: { data: unknown[] }) => {
          state.retrievedSourcesCount = args.data.length;
          return { count: args.data.length };
        }),
      },
    };

    const prisma = {
      base: {
        $transaction: vi.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
        visibilityRun: {
          findFirst: vi.fn(async () => ({
            id: 'run_1',
            tenantId: 'tenant_a',
            brandId: 'brand_a',
            brandMarketId: 'bm_cn',
            name: 'Test Run',
            triggerType: 'MANUAL',
            retestArticleId: null,
            status: state.runStatus,
            unitPrice: 2,
            reservationId: 'res_closed_1',
            brandMarket: {
              id: 'bm_cn',
              market: 'CN',
              locale: 'zh-CN',
              region: 'CN',
              localBrandName: '星辰存储',
              aliases: [],
              ownedDomains: ['star.example'],
              competitors: [],
            },
          })),
        },
        visibilityObservation: {
          findFirst: vi.fn(async () => ({
            id: 'obs_1',
            engine: 'doubao',
            promptText: '家用四盘位 NAS 推荐',
          })),
        },
        pointReservation: {
          findFirst: vi.fn(async () => ({ id: 'res_closed_1', status: 'CLOSED' })),
        },
      },
    } as unknown as PrismaService;

    const billing = {
      settle: vi.fn(async () => {
        throw new ApiError(400, 40001, '冻结单已结单');
      }),
      releaseUnit: vi.fn(async () => undefined),
      close: vi.fn(async () => undefined),
    } as unknown as BillingService;

    const collector = {
      collect: vi.fn(async () => ({
        collectorKind: 'fake',
        answerText: '星辰存储表现优秀',
        fanOutQueries: ['四盘位 NAS'],
        citations: [{ url: 'https://star.example/nas', title: '星辰', snippet: '实测' }],
        rawMeta: {
          provider: 'sonargate',
          latencyMs: 420,
          retrievedSources: [
            { url: 'https://star.example/nas', opened: true, rank: 1 },
            { url: 'https://star.example/spec-sheet', opened: true, rank: 2 },
          ],
          openedPages: ['https://star.example/spec-sheet'],
        },
      })),
    } as unknown as VisibilityCollectorService;

    const judge = {
      evaluate: vi.fn(async () => ({
        brandMentioned: true,
        brandPosition: 1,
        brandSentiment: 'positive',
        brandPassage: '星辰存储表现优秀',
        competitorHits: [],
        judgeModel: 'fake',
        tokensIn: 10,
        tokensOut: 10,
      })),
    } as unknown as VisibilityJudgeService;

    const runner = new VisibilityRunRunner(prisma, billing, collector, judge);
    await runner.process({ tenantId: 'tenant_a', runId: 'run_1' });

    expect(billing.settle).toHaveBeenCalledTimes(1);
    expect(state.obsStatus).toBe('FAILED');
    expect(state.answerText).toBeNull();
    expect(state.citationsCount).toBe(0);
    expect(state.retrievedSourcesCount).toBe(0);
    expect(state.rawMetaJson).toBe(Prisma.DbNull);
    expect(state.doneCount).toBe(0);
    expect(state.failCount).toBe(1);
    expect(state.runStatus).toBe('FAILED');
  });

  it('S-03: fires completeHooks on FAILED RETEST run (0 successes) so linked RUNNING GeoRetestSchedule transitions to FAILED', async () => {
    const state = {
      runStatus: 'RUNNING',
      doneCount: 0,
      failCount: 0,
      lastError: 'SonarGate upstream timeout',
      obsStatus: 'PENDING' as 'PENDING' | 'RUNNING' | 'SUCCESS' | 'FAILED' | 'SKIPPED',
    };

    const tx = {
      visibilityRun: {
        findFirst: vi.fn(async () => ({
          id: 'run_retest_fail_1',
          tenantId: 'tenant_a',
          brandId: 'brand_a',
          brandMarketId: 'bm_cn',
          name: 'Scheduled Retest',
          triggerType: 'RETEST',
          retestArticleId: 'art_1',
          status: state.runStatus,
          totalChecks: 1,
          doneCount: state.doneCount,
          failCount: state.failCount,
          unitPrice: 2,
          reservationId: null,
          finishedAt: null,
          lastError: state.lastError,
        })),
        update: vi.fn(async (args: { data: Record<string, unknown> }) => {
          if (typeof args.data.status === 'string') state.runStatus = args.data.status;
          if (typeof args.data.lastError === 'string') state.lastError = args.data.lastError;
          if (args.data.failCount && typeof args.data.failCount === 'object') {
            const fc = args.data.failCount as { increment?: number };
            if (fc.increment) state.failCount += fc.increment;
          }
          return {};
        }),
        updateMany: vi.fn(async (args: { data: Record<string, unknown> }) => {
          if (typeof args.data.status === 'string') state.runStatus = args.data.status;
          return { count: 1 };
        }),
      },
      visibilityObservation: {
        findMany: vi.fn(async () => (state.obsStatus === 'PENDING' ? [{ id: 'obs_1' }] : [])),
        findFirst: vi.fn(async (args: { where?: { status?: string } }) => {
          if (args.where?.status && args.where.status !== state.obsStatus) return null;
          return { id: 'obs_1', status: state.obsStatus };
        }),
        count: vi.fn(async (args?: { where?: { status?: string } }) =>
          args?.where?.status === state.obsStatus ? 1 : 0,
        ),
        updateMany: vi.fn(
          async (args: {
            where?: { status?: string; checkedAt?: { lt?: Date } };
            data: Record<string, unknown>;
          }) => {
            if (args.where?.status && args.where.status !== state.obsStatus) return { count: 0 };
            if (args.where?.checkedAt?.lt) return { count: 0 };
            if (typeof args.data.status === 'string') {
              state.obsStatus = args.data.status as typeof state.obsStatus;
            }
            return { count: 1 };
          },
        ),
        update: vi.fn(async (args: { data: Record<string, unknown> }) => {
          if (typeof args.data.status === 'string') {
            state.obsStatus = args.data.status as typeof state.obsStatus;
          }
          return {};
        }),
        groupBy: vi.fn(async () => [{ status: state.obsStatus, _count: { _all: 1 } }]),
      },
    };

    const prisma = {
      base: {
        $transaction: vi.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
        visibilityRun: {
          findFirst: vi.fn(async () => ({
            id: 'run_retest_fail_1',
            tenantId: 'tenant_a',
            brandId: 'brand_a',
            brandMarketId: 'bm_cn',
            name: 'Scheduled Retest',
            triggerType: 'RETEST',
            retestArticleId: 'art_1',
            status: state.runStatus,
            unitPrice: 2,
            reservationId: null,
            brandMarket: {
              id: 'bm_cn',
              market: 'CN',
              locale: 'zh-CN',
              region: 'CN',
              localBrandName: '星辰存储',
              aliases: [],
              ownedDomains: ['star.example'],
              competitors: [],
            },
          })),
        },
        visibilityObservation: {
          findFirst: vi.fn(async () => ({
            id: 'obs_1',
            engine: 'doubao',
            promptText: '家用四盘位 NAS 推荐',
          })),
        },
        pointReservation: {
          findFirst: vi.fn(async () => null),
        },
      },
    } as unknown as PrismaService;

    const billing = {
      settle: vi.fn(async () => undefined),
      releaseUnit: vi.fn(async () => undefined),
      close: vi.fn(async () => undefined),
    } as unknown as BillingService;

    const collector = {
      collect: vi.fn(async () => {
        throw new Error('SonarGate upstream timeout');
      }),
    } as unknown as VisibilityCollectorService;

    const judge = {
      evaluate: vi.fn(),
    } as unknown as VisibilityJudgeService;

    const hookEvents: Array<Record<string, unknown>> = [];
    const runner = new VisibilityRunRunner(prisma, billing, collector, judge);
    runner.registerCompleteHook({
      name: 'recording-retest-hook',
      onVisibilityRunComplete(evt) {
        hookEvents.push(evt as unknown as Record<string, unknown>);
      },
    });

    await runner.process({ tenantId: 'tenant_a', runId: 'run_retest_fail_1' });

    expect(state.runStatus).toBe('FAILED');
    expect(hookEvents).toHaveLength(1);
    expect(hookEvents[0]).toEqual({
      tenantId: 'tenant_a',
      brandId: 'brand_a',
      brandMarketId: 'bm_cn',
      runId: 'run_retest_fail_1',
      triggerType: 'RETEST',
      retestArticleId: 'art_1',
      status: 'FAILED',
      successCount: 0,
    });
  });
});

describe('Visibility rawMeta sanitization & retrievedSources parsing (#368)', () => {
  it('strictly whitelists the 5 allowed rawMetaJson keys and drops secrets/invalid values', () => {
    expect(sanitizeObservationRawMeta(undefined)).toBeNull();
    expect(sanitizeObservationRawMeta(null)).toBeNull();
    expect(sanitizeObservationRawMeta('raw-string')).toBeNull();
    expect(sanitizeObservationRawMeta([1, 2, 3])).toBeNull();
    expect(sanitizeObservationRawMeta({ apiKey: 'secret', retrievedSources: [] })).toBeNull();

    expect(
      sanitizeObservationRawMeta({
        provider: '  sonargate\u0000-v2  ',
        aiOverviewTriggered: true,
        serverToolSearchCount: 3.9,
        serverToolFetchCount: 2,
        latencyMs: 842.6,
        apiKey: 'sk-secret',
        cookies: 'session=abc',
        retrievedSources: ['https://example.com'],
        openedPages: ['https://example.com'],
      }),
    ).toEqual({
      provider: 'sonargate-v2',
      aiOverviewTriggered: true,
      serverToolSearchCount: 3,
      serverToolFetchCount: 2,
      latencyMs: 843,
    });

    expect(
      sanitizeObservationRawMeta({
        provider: '   ',
        aiOverviewTriggered: 'yes',
        serverToolSearchCount: -1,
        serverToolFetchCount: Number.NaN,
        latencyMs: Number.POSITIVE_INFINITY,
      }),
    ).toBeNull();
  });

  it('merges retrievedSources and openedPages, deduplicates URLs, computes wasCited and sourceKind', () => {
    const parsed = parseRetrievedSourcesFromRawMeta(
      {
        retrievedSources: [
          {
            url: 'https://www.Star.Example/guides/nas/?utm_source=ai#top',
            title: '星辰 NAS 官方指南',
            snippet: '实测静音表现',
            opened: false,
            rank: 1,
          },
          {
            url: 'https://star.example/near-miss/specs',
            title: '星辰规格页',
            opened: false,
            rank: 2,
          },
          'https://zhuanlan.zhihu.com/p/123456',
          {
            url: 'https://comp.example/review',
            description: '竞品横评',
            wasOpened: true,
            position: 4,
          },
          { url: 'javascript:alert(1)' },
          { url: 'http://localhost:3000/internal' },
          null,
          42,
        ],
        openedPages: [
          'https://star.example/near-miss/specs?utm_medium=search',
          {
            url: 'https://36kr.com/p/opened-only',
            title: '36氪行业评测',
            snippet: '仅出现在 openedPages 的正文',
          },
        ],
      },
      {
        citations: [{ url: 'http://star.example/guides/nas' }],
        ownedDomains: ['star.example'],
        competitorDomains: ['comp.example'],
      },
    );

    expect(parsed).toHaveLength(5);

    const citedOwned = parsed.find((item) => item.url.includes('/guides/nas'));
    expect(citedOwned).toMatchObject({
      domain: 'star.example',
      sourceKind: 'OWNED',
      wasOpened: false,
      wasCited: true,
      rank: 1,
    });

    const upgradedOwned = parsed.find((item) => item.url.includes('/near-miss/specs'));
    expect(upgradedOwned).toMatchObject({
      domain: 'star.example',
      sourceKind: 'OWNED',
      wasOpened: true,
      wasCited: false,
      rank: 2,
    });

    const zhihuRow = parsed.find((item) => item.domain === 'zhuanlan.zhihu.com');
    expect(zhihuRow).toMatchObject({
      sourceKind: 'SOCIAL',
      wasOpened: false,
      wasCited: false,
      rank: 3,
    });

    const compRow = parsed.find((item) => item.domain === 'comp.example');
    expect(compRow).toMatchObject({
      sourceKind: 'COMPETITOR',
      snippet: '竞品横评',
      wasOpened: true,
      wasCited: false,
      rank: 4,
    });

    const openedOnly = parsed.find((item) => item.domain === '36kr.com');
    expect(openedOnly).toMatchObject({
      title: '36氪行业评测',
      snippet: '仅出现在 openedPages 的正文',
      wasOpened: true,
      wasCited: false,
      rank: null,
    });
  });

  it('rejects private/reserved/metadata IP literals, internal hostnames, and credentialed URLs in normalizeRetrievedHttpUrl', () => {
    const blockedVectors = [
      'http://127.0.0.1/secret',
      'http://127.0.0.1:8080/secret',
      'http://2130706433/secret',
      'http://10.0.0.1/internal',
      'http://172.16.0.1/internal',
      'http://192.168.1.1/router',
      'http://169.254.169.254/latest/meta-data/',
      'http://0.0.0.0/admin',
      'http://100.64.0.1/cgnat',
      'http://[::1]/secret',
      'http://[::ffff:127.0.0.1]/secret',
      'http://localhost/admin',
      'http://foo.localhost/secret',
      'http://printer.local/admin',
      'http://metadata.google.internal/computeMetadata/v1/',
      'http://router.home.arpa/status',
      'https://user:pass@example.com/secret',
      'https://user@example.com/secret',
    ];

    for (const url of blockedVectors) {
      expect(normalizeRetrievedHttpUrl(url), `expected rejected: ${url}`).toBeNull();
    }

    const valid = normalizeRetrievedHttpUrl('https://www.Example.com/guide/?utm_source=ai#top');
    expect(valid).toEqual({
      url: 'https://www.example.com/guide/',
      domain: 'example.com',
      matchKey: 'example.com/guide',
    });

    const parsed = parseRetrievedSourcesFromRawMeta(
      {
        retrievedSources: [
          ...blockedVectors.map((url) => ({ url, opened: true })),
          { url: 'http://example.com/guide', opened: false },
        ],
        openedPages: ['https://example.com/guide'],
      },
      { citations: [], ownedDomains: ['example.com'], competitorDomains: [] },
    );
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({
      url: 'https://example.com/guide',
      domain: 'example.com',
      wasOpened: true,
    });
  });

  it('caps retrievedSources strictly at 100 rows per observation while prioritizing opened rows on overflow', () => {
    const retrievedSources = Array.from({ length: 130 }, (_, idx) => ({
      url: `https://candidate-${idx + 1}.example.com/article`,
      title: `Candidate ${idx + 1}`,
      opened: false,
      rank: idx + 1,
    }));
    const openedPages = [
      'https://candidate-125.example.com/article',
      'https://opened-extra.example.com/deep-dive',
    ];

    const parsed = parseRetrievedSourcesFromRawMeta(
      { retrievedSources, openedPages },
      {
        citations: [],
        ownedDomains: ['opened-extra.example.com'],
        competitorDomains: [],
      },
    );

    expect(parsed).toHaveLength(MAX_RETRIEVED_SOURCES_PER_OBSERVATION);
    expect(
      parsed.some((r) => r.url === 'https://candidate-125.example.com/article' && r.wasOpened),
    ).toBe(true);
    expect(
      parsed.some(
        (r) =>
          r.url === 'https://opened-extra.example.com/deep-dive' &&
          r.wasOpened &&
          r.sourceKind === 'OWNED',
      ),
    ).toBe(true);
  });

  it('gracefully handles malformed rawMeta without throwing or failing observation save', async () => {
    let savedRawMeta: unknown = 'UNSET';
    let savedRetrieved: unknown[] = [];

    const obsState = { status: 'PENDING' as 'PENDING' | 'RUNNING' | 'SUCCESS' };
    const tx = {
      visibilityRun: {
        findFirst: vi.fn(async () => ({
          id: 'run_malformed',
          tenantId: 'tenant_a',
          brandId: 'brand_a',
          brandMarketId: 'bm_cn',
          name: 'Malformed Meta Run',
          triggerType: 'MANUAL',
          retestArticleId: null,
          status: 'RUNNING',
          totalChecks: 1,
          doneCount: obsState.status === 'SUCCESS' ? 1 : 0,
          failCount: 0,
          unitPrice: 2,
          reservationId: null,
          finishedAt: null,
        })),
        update: vi.fn(async () => ({})),
        updateMany: vi.fn(async () => ({ count: 1 })),
      },
      visibilityObservation: {
        findMany: vi.fn(async () => (obsState.status === 'PENDING' ? [{ id: 'obs_m1' }] : [])),
        findFirst: vi.fn(async () => ({ id: 'obs_m1', status: obsState.status })),
        count: vi.fn(async () => (obsState.status === 'RUNNING' ? 1 : 0)),
        updateMany: vi.fn(
          async (args: {
            where?: { status?: string; checkedAt?: { lt?: Date } };
            data: Record<string, unknown>;
          }) => {
            if (args.where?.checkedAt?.lt) return { count: 0 };
            if (args.where?.status && args.where.status !== obsState.status) return { count: 0 };
            if (typeof args.data.status === 'string') {
              obsState.status = args.data.status as typeof obsState.status;
            }
            return { count: 1 };
          },
        ),
        update: vi.fn(async (args: { data: Record<string, unknown> }) => {
          if (typeof args.data.status === 'string') {
            obsState.status = args.data.status as typeof obsState.status;
          }
          savedRawMeta = args.data.rawMetaJson;
          return {};
        }),
        groupBy: vi.fn(async () => [{ status: obsState.status, _count: { _all: 1 } }]),
      },
      visibilityCitation: {
        deleteMany: vi.fn(async () => ({ count: 0 })),
        createMany: vi.fn(async () => ({ count: 0 })),
      },
      visibilityRetrievedSource: {
        deleteMany: vi.fn(async () => ({ count: 0 })),
        createMany: vi.fn(async (args: { data: unknown[] }) => {
          savedRetrieved = args.data;
          return { count: args.data.length };
        }),
      },
    };

    const prisma = {
      base: {
        $transaction: vi.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
        visibilityRun: {
          findFirst: vi.fn(async () => ({
            id: 'run_malformed',
            tenantId: 'tenant_a',
            brandId: 'brand_a',
            brandMarketId: 'bm_cn',
            name: 'Malformed Meta Run',
            triggerType: 'MANUAL',
            retestArticleId: null,
            status: 'RUNNING',
            unitPrice: 2,
            reservationId: null,
            brandMarket: {
              id: 'bm_cn',
              market: 'CN',
              locale: 'zh-CN',
              region: 'CN',
              localBrandName: '星辰存储',
              aliases: [],
              ownedDomains: ['star.example'],
              competitors: [],
            },
          })),
        },
        visibilityObservation: {
          findFirst: vi.fn(async () => ({
            id: 'obs_m1',
            engine: 'deepseek',
            promptText: '家用四盘位 NAS 推荐',
          })),
        },
        pointReservation: { findFirst: vi.fn(async () => null) },
      },
    } as unknown as PrismaService;

    const billing = {
      settle: vi.fn(async () => undefined),
      releaseUnit: vi.fn(async () => undefined),
      close: vi.fn(async () => undefined),
    } as unknown as BillingService;

    const collector = {
      collect: vi.fn(async () => ({
        collectorKind: 'remote_scraper',
        answerText: '星辰存储实测静音',
        fanOutQueries: [],
        citations: [],
        rawMeta: {
          retrievedSources: 'not-an-array',
          openedPages: { bad: true },
          latencyMs: 'not-a-number',
        } as unknown as Record<string, unknown>,
      })),
    } as unknown as VisibilityCollectorService;

    const judge = {
      evaluate: vi.fn(async () => ({
        brandMentioned: true,
        brandPosition: 1,
        brandSentiment: 'positive',
        brandPassage: '星辰存储实测静音',
        competitorHits: [],
        judgeModel: 'fake',
        tokensIn: 10,
        tokensOut: 10,
      })),
    } as unknown as VisibilityJudgeService;

    const runner = new VisibilityRunRunner(prisma, billing, collector, judge);
    await runner.process({ tenantId: 'tenant_a', runId: 'run_malformed' });

    expect(obsState.status).toBe('SUCCESS');
    expect(savedRawMeta).toBe(Prisma.DbNull);
    expect(savedRetrieved).toEqual([]);
    expect(tx.visibilityRetrievedSource.createMany).not.toHaveBeenCalled();
  });

  it('bypasses LLM judge on google_aio [NO_AI_OVERVIEW] / aiOverviewTriggered=false, keeps SUCCESS/COMPLETED and settles billing (#359)', async () => {
    const obsState = {
      id: 'obs_no_aio_1',
      tenantId: 'tenant_a',
      runId: 'run_no_aio',
      brandId: 'brand_a',
      brandMarketId: 'bm_global',
      engine: 'google_aio',
      promptText: 'Best quiet 4-bay NAS 2026',
      status: 'PENDING',
    };
    let savedUpdateData: Record<string, unknown> | null = null;
    let runStatus = 'QUEUED';

    const tx = {
      visibilityRun: {
        findFirst: vi.fn(async () => ({
          id: 'run_no_aio',
          tenantId: 'tenant_a',
          brandId: 'brand_a',
          brandMarketId: 'bm_global',
          name: 'GLOBAL Check',
          triggerType: 'MANUAL',
          retestArticleId: null,
          status: runStatus,
          totalChecks: 1,
          doneCount: obsState.status === 'SUCCESS' ? 1 : 0,
          failCount: 0,
          unitPrice: 2,
          reservationId: 'res_no_aio',
          finishedAt: null,
        })),
        updateMany: vi.fn(async (args: { data: { status?: string } }) => {
          if (args.data.status) runStatus = args.data.status;
          return { count: 1 };
        }),
        update: vi.fn(async (args: { data: { status?: string } }) => {
          if (args.data.status) runStatus = args.data.status;
          return { id: 'run_no_aio' };
        }),
      },
      visibilityObservation: {
        count: vi.fn(async (args: { where: { status?: string } }) =>
          args.where.status === obsState.status ? 1 : 0,
        ),
        findMany: vi.fn(async () => (obsState.status === 'PENDING' ? [{ id: obsState.id }] : [])),
        findFirst: vi.fn(async () => ({ status: obsState.status })),
        updateMany: vi.fn(
          async (args: {
            where?: { status?: string; checkedAt?: { lt?: Date } };
            data: { status?: string };
          }) => {
            if (args.where?.checkedAt?.lt) return { count: 0 };
            if (args.where?.status && args.where.status !== obsState.status) return { count: 0 };
            if (args.data.status) obsState.status = args.data.status;
            return { count: 1 };
          },
        ),
        update: vi.fn(async (args: { data: Record<string, unknown> }) => {
          obsState.status = String(args.data.status ?? obsState.status);
          savedUpdateData = args.data;
          return obsState;
        }),
      },
      visibilityCitation: {
        deleteMany: vi.fn(async () => ({ count: 0 })),
        createMany: vi.fn(async () => ({ count: 0 })),
      },
      visibilityRetrievedSource: {
        deleteMany: vi.fn(async () => ({ count: 0 })),
        createMany: vi.fn(async () => ({ count: 0 })),
      },
    };

    const prisma = {
      base: {
        $transaction: vi.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
        visibilityRun: {
          findFirst: vi.fn(async () => ({
            id: 'run_no_aio',
            tenantId: 'tenant_a',
            brandId: 'brand_a',
            brandMarketId: 'bm_global',
            name: 'GLOBAL Check',
            status: 'RUNNING',
            unitPrice: 2,
            reservationId: 'res_no_aio',
            brandMarket: {
              market: 'GLOBAL',
              locale: 'en-US',
              region: 'US',
              localBrandName: 'AuroraNAS',
              aliases: [],
              ownedDomains: ['auroranas.example.com'],
              competitors: [],
            },
          })),
        },
        visibilityObservation: {
          findFirst: vi.fn(async () => ({ ...obsState })),
        },
        pointReservation: { findFirst: vi.fn(async () => ({ id: 'res_no_aio' })) },
      },
    } as unknown as PrismaService;

    const billing = {
      settle: vi.fn(async () => undefined),
      releaseUnit: vi.fn(async () => undefined),
      close: vi.fn(async () => undefined),
    } as unknown as BillingService;

    const collector = {
      collect: vi.fn(async () => ({
        collectorKind: 'remote_scraper',
        answerText: '[NO_AI_OVERVIEW] 该查询未触发 Google AI Overview。',
        fanOutQueries: ['best nas'],
        citations: [{ url: 'https://google.com/search?q=nas', title: 'Google' }],
        rawMeta: {
          provider: 'dataforseo',
          aiOverviewTriggered: false,
        },
      })),
    } as unknown as VisibilityCollectorService;

    const judge = {
      evaluate: vi.fn(async () => {
        throw new Error('judge.evaluate should NOT be called for [NO_AI_OVERVIEW]');
      }),
    } as unknown as VisibilityJudgeService;

    const runner = new VisibilityRunRunner(prisma, billing, collector, judge);
    await runner.process({ tenantId: 'tenant_a', runId: 'run_no_aio' });

    expect(judge.evaluate).not.toHaveBeenCalled();
    expect(obsState.status).toBe('SUCCESS');
    expect(runStatus).toBe('COMPLETED');
    expect(savedUpdateData).toMatchObject({
      status: 'SUCCESS',
      answerText: '[NO_AI_OVERVIEW] 该查询未触发 Google AI Overview。',
      brandMentioned: false,
      brandPosition: null,
      brandSentiment: null,
      brandPassage: null,
      competitorHits: [],
      fanOutQueries: [],
      judgeModel: null,
      tokensIn: 0,
      tokensOut: 0,
      rawMetaJson: { provider: 'dataforseo', aiOverviewTriggered: false },
    });
    expect(tx.visibilityCitation.createMany).not.toHaveBeenCalled();
    expect(tx.visibilityRetrievedSource.createMany).not.toHaveBeenCalled();
    expect(billing.settle).toHaveBeenCalledTimes(1);
  });

  it('delayed re-enqueues on tenant concurrency busy and wakes queued sibling run on drain (#504)', async () => {
    const enqueueCalls: Array<{ job: { tenantId: string; runId: string }; options?: unknown }> = [];
    const enqueuer = {
      enqueueVisibilityRun: vi.fn(async (job, options) => {
        enqueueCalls.push({ job, options });
      }),
    };

    const busyTx = {
      visibilityRun: {
        findFirst: vi.fn(async () => ({ id: 'run_queued_3', status: 'QUEUED' })),
        findMany: vi.fn(async () => []),
      },
      visibilityObservation: {
        updateMany: vi.fn(async () => ({ count: 0 })),
        count: vi.fn(async () => 2), // tenantLimit reached -> busy
      },
    };
    const prismaBusy = {
      base: {
        $transaction: vi.fn(async (fn: (client: unknown) => Promise<unknown>) => fn(busyTx)),
      },
    } as unknown as PrismaService;

    const billing = {
      settle: vi.fn(),
      releaseUnit: vi.fn(),
      close: vi.fn(),
    } as unknown as BillingService;
    const collector = { collect: vi.fn() } as unknown as VisibilityCollectorService;
    const judge = { evaluate: vi.fn() } as unknown as VisibilityJudgeService;

    const runnerBusy = new VisibilityRunRunner(prismaBusy, billing, collector, judge, enqueuer);
    await runnerBusy.process({ tenantId: 'tenant_a', runId: 'run_queued_3' });

    expect(enqueueCalls).toHaveLength(1);
    expect(enqueueCalls[0]).toMatchObject({
      job: { tenantId: 'tenant_a', runId: 'run_queued_3' },
      options: { delayMs: 3000, dedupeSuffix: expect.stringMatching(/^delay-\d+$/) },
    });
  });

  it('fails fast without calling collector/judge and immediately wakes queued retry runs when reservation is already CLOSED', async () => {
    const enqueueCalls: Array<{ job: { tenantId: string; runId: string }; options?: unknown }> = [];
    const enqueuer = {
      enqueueVisibilityRun: vi.fn(async (job, options) => {
        enqueueCalls.push({ job, options });
      }),
    };
    const obsStatus = new Map<string, string>([
      ['obs_p1', 'PENDING'],
      ['obs_p2', 'PENDING'],
    ]);
    const obsErrors = new Map<string, string>();
    const obsMeta = new Map<string, unknown>();
    let runStatus = 'RUNNING';

    const tx = {
      pointReservation: {
        findFirst: vi.fn(async () => ({ id: 'res_closed_orphan', status: 'CLOSED' })),
      },
      visibilityRun: {
        findFirst: vi.fn(async () => ({
          id: 'run_orphan',
          brandId: 'brand_1',
          brandMarketId: 'bm_1',
          triggerType: 'MANUAL',
          retestArticleId: null,
          status: runStatus,
          totalChecks: 2,
          doneCount: 0,
          reservationId: 'res_closed_orphan',
          finishedAt: null,
        })),
        findMany: vi.fn(async () => [{ id: 'run_retried_waiting' }]),
        updateMany: vi.fn(async (args: { data: Record<string, unknown> }) => {
          if (typeof args.data.status === 'string') runStatus = args.data.status;
          return { count: 1 };
        }),
      },
      visibilityObservation: {
        findMany: vi.fn(async () =>
          [...obsStatus.entries()]
            .filter(([, s]) => s === 'PENDING')
            .map(([id]) => ({ id, rawMetaJson: null })),
        ),
        updateMany: vi.fn(
          async (args: { where?: { id?: string }; data: Record<string, unknown> }) => {
            if (args.where?.id && typeof args.data.status === 'string') {
              obsStatus.set(args.where.id, args.data.status);
              if (typeof args.data.error === 'string')
                obsErrors.set(args.where.id, args.data.error);
              if ('rawMetaJson' in args.data) obsMeta.set(args.where.id, args.data.rawMetaJson);
              return { count: 1 };
            }
            return { count: 0 };
          },
        ),
        count: vi.fn(
          async ({ where }: { where: { status?: string } }) =>
            [...obsStatus.values()].filter((s) => !where.status || s === where.status).length,
        ),
      },
    };

    const prisma = {
      base: {
        $transaction: vi.fn(async (fn: (client: unknown) => Promise<unknown>) => fn(tx)),
        pointReservation: {
          findFirst: vi.fn(async () => ({ id: 'res_closed_orphan', status: 'CLOSED' })),
        },
      },
    } as unknown as PrismaService;

    const billing = {
      settle: vi.fn(),
      releaseUnit: vi.fn(),
      close: vi.fn(),
    } as unknown as BillingService;
    const collector = { collect: vi.fn() } as unknown as VisibilityCollectorService;
    const judge = { evaluate: vi.fn() } as unknown as VisibilityJudgeService;

    const runner = new VisibilityRunRunner(prisma, billing, collector, judge, enqueuer);
    await runner.process({ tenantId: 'tenant_a', runId: 'run_orphan' });

    // Zero wasted upstream collector / LLM / billing calls
    expect(collector.collect).not.toHaveBeenCalled();
    expect(judge.evaluate).not.toHaveBeenCalled();
    expect(billing.settle).not.toHaveBeenCalled();
    // Pending observations immediately failed with billing_closed
    expect(obsStatus.get('obs_p1')).toBe('FAILED');
    expect(obsStatus.get('obs_p2')).toBe('FAILED');
    expect(obsMeta.get('obs_p1')).toEqual({ errorCode: 'billing_closed' });
    expect(obsErrors.get('obs_p1')).toContain('冻结单已超时结单');
    expect(runStatus).toBe('FAILED');
    // Immediately woke up waiting retry run in same tenant
    expect(enqueueCalls).toEqual([
      {
        job: { tenantId: 'tenant_a', runId: 'run_retried_waiting' },
        options: { dedupeSuffix: expect.stringMatching(/^wake-\d+$/) },
      },
    ]);
  });

  it('watchdog sweepStalledRuns resets stale RUNNING obs, fails exhausted stale obs with refund, and re-enqueues stalled runs (#504)', async () => {
    const now = new Date('2026-12-04T10:00:00.000Z');
    const staleAt = new Date(now.getTime() - 15 * 60_000);
    const enqueueCalls: Array<{ job: { tenantId: string; runId: string }; options?: unknown }> = [];
    const enqueuer = {
      enqueueVisibilityRun: vi.fn(async (job, options) => {
        enqueueCalls.push({ job, options });
      }),
    };
    const billing = {
      settle: vi.fn(),
      releaseUnit: vi.fn(async () => ({})),
      close: vi.fn(async () => ({})),
    } as unknown as BillingService;

    let txCall = 0;
    const tx = {
      visibilityObservation: {
        findMany: vi.fn(async () => [
          {
            id: 'obs_reset',
            tenantId: 'tenant_a',
            runId: 'run_a',
            rawMetaJson: null,
            run: { name: 'Run A', unitPrice: 2, reservationId: 'res_a', status: 'RUNNING' },
          },
          {
            id: 'obs_exhaust',
            tenantId: 'tenant_a',
            runId: 'run_b',
            rawMetaJson: { watchdogRetries: 1, retryCount: 1 },
            run: { name: 'Run B', unitPrice: 2, reservationId: 'res_b', status: 'RUNNING' },
          },
        ]),
        updateMany: vi.fn(async () => ({ count: 1 })),
        findFirst: vi.fn(async () => ({ status: 'RUNNING' })),
        update: vi.fn(async () => ({})),
        count: vi.fn(async ({ where }: { where: { runId?: string; status?: string } }) => {
          if (where.runId === 'run_stalled' && where.status === 'PENDING') return 3;
          return 0;
        }),
      },
      visibilityRun: {
        findMany: vi.fn(async () => [{ id: 'run_stalled', tenantId: 'tenant_a' }]),
        findFirst: vi.fn(async ({ where }: { where: { id: string } }) => ({
          id: where.id,
          brandId: 'brand_1',
          brandMarketId: 'bm_1',
          triggerType: 'MANUAL',
          retestArticleId: null,
          status: 'RUNNING',
          totalChecks: 1,
          doneCount: 0,
          reservationId: 'res_b',
          finishedAt: null,
        })),
        update: vi.fn(async () => ({})),
        updateMany: vi.fn(async () => ({ count: 1 })),
      },
    };

    const prisma = {
      base: {
        $transaction: vi.fn(async (fn: (client: unknown) => Promise<unknown>) => {
          txCall += 1;
          return fn(tx);
        }),
        pointReservation: {
          findFirst: vi.fn(async () => ({ id: 'res_b', status: 'OPEN' })),
        },
      },
    } as unknown as PrismaService;

    const collector = { collect: vi.fn() } as unknown as VisibilityCollectorService;
    const judge = { evaluate: vi.fn() } as unknown as VisibilityJudgeService;
    const runner = new VisibilityRunRunner(prisma, billing, collector, judge, enqueuer);

    const res = await runner.sweepStalledRuns(now);
    expect(txCall).toBeGreaterThanOrEqual(2);
    expect(res.resetObservations).toBe(1);
    expect(res.failedObservations).toBe(1);
    expect(res.reenqueuedRuns).toBe(2);
    expect(billing.releaseUnit).toHaveBeenCalledWith(
      expect.objectContaining({
        reservationId: 'res_b',
        unitKey: 'visibility_obs:obs_exhaust:r1',
      }),
    );
    expect(enqueueCalls.map((c) => c.job.runId).sort()).toEqual(['run_a', 'run_stalled']);
    expect(staleAt.getTime()).toBeLessThan(now.getTime());
  });
});
