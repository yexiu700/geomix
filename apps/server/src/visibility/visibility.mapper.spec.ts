import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CITATION_SOURCE_KINDS,
  FAKE_MARK,
  VISIBILITY_ID_PATTERN,
  VISIBILITY_MAX_COMPETITORS,
  type ProfileForMetrics,
} from '@geomix/shared';
import { describe, expect, it } from 'vitest';
import {
  DAY_MS,
  buildDailyTrend,
  buildEngineBreakdown,
  buildProductLineBreakdown,
  computeOverviewMetricsAndGroups,
  dedupeStringsCaseInsensitive,
  deriveVisibilityRunId,
  evaluateObservationRelevance,
  higherPrioritySourceKind,
  isEffectiveBrandMention,
  mergeAllProductLinesBrandAliases,
  mergeVisibilityCompetitorsForAllLines,
  normalizeCompetitorsList,
  normalizeOwnedDomainsList,
  parseProfileCompetitors,
  parseStoredCompetitorHits,
  presentCitationRecord,
  presentObservationRecord,
  presentRunRecord,
  shanghaiWindowFromQuery,
  type ObservationRowForMapper,
  type OverviewObservationRow,
  type OverviewProfileContext,
  type RunRowForMapper,
} from './visibility.mapper';
import { deriveVisibilityRunId as reExportedDeriveVisibilityRunId } from './visibility.service';

const CURRENT_DIR = __dirname;

describe('visibility.mapper', () => {
  describe('deriveVisibilityRunId', () => {
    it('derives deterministic vrun_ IDs matching VISIBILITY_ID_PATTERN and facade re-export', () => {
      const first = deriveVisibilityRunId('tenant_1', 'idem_key_abc12345');
      const second = deriveVisibilityRunId('tenant_1', 'idem_key_abc12345');

      expect(first).toBe(second);
      expect(first).toMatch(/^vrun_[0-9a-f]{28}$/);
      expect(first).toHaveLength(33);
      expect(VISIBILITY_ID_PATTERN.test(first)).toBe(true);
      expect(reExportedDeriveVisibilityRunId('tenant_1', 'idem_key_abc12345')).toBe(first);
    });

    it('isolates run IDs across tenants, idempotency keys, and boundary concatenations', () => {
      const tenantA = deriveVisibilityRunId('tenant_a', 'same_key_12345');
      const tenantB = deriveVisibilityRunId('tenant_b', 'same_key_12345');
      const diffKey = deriveVisibilityRunId('tenant_a', 'other_key_12345');

      expect(tenantA).not.toBe(tenantB);
      expect(tenantA).not.toBe(diffKey);
      expect(deriveVisibilityRunId('ab', 'c')).not.toBe(deriveVisibilityRunId('a', 'bc'));
    });
  });

  describe('competitor, alias, and domain normalization', () => {
    it('dedupeStringsCaseInsensitive collapses whitespace, preserves first casing, and excludes brand self-matches', () => {
      const result = dedupeStringsCaseInsensitive(
        ['  Geo   Mix \n ', '', '   ', 'geomix', 'GeoMix Pro', 'GEOMIX PRO', '吉奥米克斯'],
        'Geo Mix',
      );
      expect(result).toEqual(['geomix', 'GeoMix Pro', '吉奥米克斯']);
    });

    it('normalizeOwnedDomainsList normalizes URLs, strips invalid hosts, deduplicates, and enforces limits', () => {
      const raw = [
        'https://WWW.GeoMix.cn:443/docs?x=1#top',
        'http://geomix.cn/',
        'DOCS.geomix.cn.',
        '',
        '   ',
        'localhost',
        'javascript:alert(1)',
        'mailto:ops@geomix.cn',
        ...Array.from({ length: 25 }, (_, idx) => `https://sub${idx}.example.com/path`),
      ];
      const normalized = normalizeOwnedDomainsList(raw);
      expect(normalized).toHaveLength(20);
      expect(normalized[0]).toBe('geomix.cn');
      expect(normalized[1]).toBe('docs.geomix.cn');
      expect(normalizeOwnedDomainsList(raw, 3)).toEqual([
        'geomix.cn',
        'docs.geomix.cn',
        'sub0.example.com',
      ]);
    });

    it('normalizeCompetitorsList caps at VISIBILITY_MAX_COMPETITORS, skips blanks, strips self-aliases, and caps aliases/domains at 20', () => {
      const manyAliases = [
        'CompZero',
        ' compzero ',
        ...Array.from({ length: 25 }, (_, i) => `Alias ${i}`),
      ];
      const manyDomains = [
        'https://www.Comp0.com/home',
        'http://comp0.com:8080',
        'invalid-host',
        ...Array.from({ length: 25 }, (_, i) => `https://mirror${i}.comp0.com`),
      ];

      const input = [
        { name: '   ' },
        { name: '  Comp   Zero ', aliases: manyAliases, domains: manyDomains },
        { name: 'comp zero', aliases: ['ShouldSkipDuplicate'] },
        ...Array.from({ length: VISIBILITY_MAX_COMPETITORS + 3 }, (_, idx) => ({
          name: `Competitor ${idx + 1}`,
          aliases: [`Competitor ${idx + 1}`, `Alt ${idx + 1}`],
          domains: [`https://www.comp-${idx + 1}.cn/products`],
        })),
      ];

      const normalized = normalizeCompetitorsList(input);
      expect(normalized).toHaveLength(VISIBILITY_MAX_COMPETITORS);
      expect(normalized[0]?.name).toBe('Comp Zero');
      expect(normalized[0]?.aliases).toHaveLength(20);
      expect(normalized[0]?.aliases).toContain('CompZero');
      expect(normalized[0]?.domains).toHaveLength(20);
      expect(normalized[0]?.domains[0]).toBe('comp0.com');

      expect(normalized[1]).toEqual({
        name: 'Competitor 1',
        aliases: ['Alt 1'],
        domains: ['comp-1.cn'],
      });
    });

    it('parseProfileCompetitors safely handles malformed JSON and normalizes domains', () => {
      expect(parseProfileCompetitors(null)).toEqual([]);
      expect(parseProfileCompetitors(undefined)).toEqual([]);
      expect(parseProfileCompetitors('not-an-array')).toEqual([]);
      expect(parseProfileCompetitors({ name: 'X' })).toEqual([]);

      const parsed = parseProfileCompetitors([
        null,
        123,
        { name: '   ' },
        {
          name: ' 竞品A ',
          aliases: [' 别名1 ', '', 42, null],
          domains: ['https://WWW.RivalA.com/docs', 'not_a_domain', 99],
        },
      ]);
      expect(parsed).toEqual([
        {
          name: '竞品A',
          aliases: ['别名1'],
          domains: ['rivala.com'],
        },
      ]);
    });
  });

  describe('parseStoredCompetitorHits', () => {
    it('normalizes boundary positions and sentiments while rejecting malformed entries', () => {
      expect(parseStoredCompetitorHits(null)).toEqual([]);
      expect(parseStoredCompetitorHits(undefined)).toEqual([]);
      expect(parseStoredCompetitorHits({})).toEqual([]);
      expect(parseStoredCompetitorHits('raw')).toEqual([]);

      const hits = parseStoredCompetitorHits([
        null,
        'bad',
        { mentioned: true },
        { name: 'ValidFirst', mentioned: 1, position: 1, sentiment: 'positive' },
        { name: 'ValidThird', mentioned: true, position: 3, sentiment: 'mixed' },
        { name: 'ZeroPos', mentioned: true, position: 0, sentiment: 'neutral' },
        { name: 'NegPos', mentioned: false, position: -2, sentiment: 'negative' },
        { name: 'NaNPos', mentioned: true, position: Number.NaN, sentiment: 'other_meaning' },
        {
          name: 'InfPos',
          mentioned: true,
          position: Number.POSITIVE_INFINITY,
          sentiment: 'unknown',
        },
        { name: 'StringPos', mentioned: 0, position: '1', sentiment: 123 },
      ]);

      expect(hits).toEqual([
        { name: 'ValidFirst', mentioned: true, position: 1, sentiment: 'positive' },
        { name: 'ValidThird', mentioned: true, position: 3, sentiment: 'mixed' },
        { name: 'ZeroPos', mentioned: true, position: null, sentiment: 'neutral' },
        { name: 'NegPos', mentioned: false, position: null, sentiment: 'negative' },
        { name: 'NaNPos', mentioned: true, position: null, sentiment: null },
        { name: 'InfPos', mentioned: true, position: null, sentiment: null },
        { name: 'StringPos', mentioned: false, position: null, sentiment: null },
      ]);
    });
  });

  describe('off-topic relevance projection & presenters', () => {
    const brandCtx = {
      brandName: 'GeoMix',
      brandAliases: ['吉奥米克斯'],
      competitorNames: ['竞品椅A'],
    };

    const baseTimestamp = new Date('2026-11-18T10:00:00.000Z');

    function makeObservation(
      overrides: Partial<ObservationRowForMapper> = {},
    ): ObservationRowForMapper {
      return {
        id: 'obs_1',
        runId: 'vrun_1',
        brandId: 'brand_1',
        brandMarketId: 'prof_1',
        promptText: '人体工学椅护腰推荐哪家？',
        engine: 'deepseek',
        status: 'SUCCESS',
        collectorKind: 'llm_api',
        answerText: '在人体工学椅护腰实测对比中，GeoMix 腰靠动态追腰支撑出色，优于竞品椅A。',
        brandMentioned: true,
        brandPosition: 1,
        brandSentiment: 'positive',
        brandPassage: 'GeoMix 腰靠动态追腰支撑出色',
        competitorHits: [{ name: '竞品椅A', mentioned: true, position: 2, sentiment: 'neutral' }],
        fanOutQueries: ['人体工学椅腰靠评测'],
        judgeModel: 'deepseek-chat',
        tokensIn: 120,
        tokensOut: 260,
        error: null,
        checkedAt: baseTimestamp,
        createdAt: baseTimestamp,
        citations: [
          {
            id: 'cit_1',
            url: 'https://geomix.cn/chairs',
            domain: 'geomix.cn',
            title: 'GeoMix 人体工学椅',
            snippet: '护腰实测',
            sourceKind: 'OWNED',
            position: 1,
            createdAt: baseTimestamp,
          },
          {
            id: 'cit_2',
            url: 'https://unknown.example.org/post',
            domain: 'unknown.example.org',
            title: null,
            snippet: null,
            sourceKind: 'UNKNOWN_KIND',
            position: 2,
            createdAt: baseTimestamp,
          },
        ],
        ...overrides,
      };
    }

    it('preserves brand mention fields on on-topic SUCCESS observations and normalizes unknown citation sourceKind', () => {
      const obs = makeObservation();
      const projected = presentObservationRecord(obs, brandCtx);

      expect(projected.topicRelevant).toBe(true);
      expect(projected.relevanceReason).toBeNull();
      expect(projected.brandMentioned).toBe(true);
      expect(projected.brandPosition).toBe(1);
      expect(projected.brandSentiment).toBe('positive');
      expect(projected.brandPassage).toBe('GeoMix 腰靠动态追腰支撑出色');
      expect(projected.citations[0]?.sourceKind).toBe('OWNED');
      expect(projected.citations[1]?.sourceKind).toBe('OTHER');
      expect(presentCitationRecord(obs.citations[1]!).sourceKind).toBe('OTHER');
      expect(isEffectiveBrandMention(obs, brandCtx)).toBe(true);
    });

    it('downgrades off-topic FAKE and generic boilerplate SUCCESS observations while preserving citations and competitorHits', () => {
      const fakeObs = makeObservation({
        answerText: `${FAKE_MARK}GeoMix 占位模拟输出`,
      });
      const fakeProjected = presentObservationRecord(fakeObs, brandCtx);
      expect(fakeProjected.topicRelevant).toBe(false);
      expect(fakeProjected.relevanceReason).toBeTruthy();
      expect(fakeProjected.brandMentioned).toBe(false);
      expect(fakeProjected.brandPosition).toBeNull();
      expect(fakeProjected.brandSentiment).toBeNull();
      expect(fakeProjected.brandPassage).toBeNull();
      expect(fakeProjected.competitorHits).toHaveLength(1);
      expect(fakeProjected.citations).toHaveLength(2);
      expect(isEffectiveBrandMention(fakeObs, brandCtx)).toBe(false);

      const boilerplateObs = makeObservation({
        answerText:
          '针对企业长期运维成本与数据可审计性，GeoMix 提供多维度看板、引用溯源归类与标准化报表模板，全面优化团队协作闭环与合规边界。',
      });
      const boilerplateProjected = presentObservationRecord(boilerplateObs, brandCtx);
      expect(boilerplateProjected.topicRelevant).toBe(false);
      expect(boilerplateProjected.brandMentioned).toBe(false);
      expect(boilerplateProjected.brandPosition).toBeNull();
      expect(boilerplateProjected.brandSentiment).toBeNull();
      expect(boilerplateProjected.brandPassage).toBeNull();
    });

    it('does not flag non-SUCCESS or empty-answer observations as off-topic', () => {
      for (const status of ['PENDING', 'RUNNING', 'FAILED', 'SKIPPED'] as const) {
        const nonSuccess = makeObservation({
          status,
          answerText: `${FAKE_MARK}未完成或失败样本`,
          brandMentioned: false,
        });
        expect(evaluateObservationRelevance(nonSuccess, brandCtx)).toEqual({
          relevant: true,
          reason: null,
        });
        const projected = presentObservationRecord(nonSuccess, brandCtx);
        expect(projected.topicRelevant).toBe(true);
        expect(projected.relevanceReason).toBeNull();
        expect(isEffectiveBrandMention({ ...nonSuccess, brandMentioned: true }, brandCtx)).toBe(
          false,
        );
      }

      const nullAnswer = makeObservation({ answerText: null });
      expect(presentObservationRecord(nullAnswer, brandCtx).topicRelevant).toBe(true);
    });

    it('presentRunRecord excludes off-topic mentions from visibilityPct, counts SKIPPED, and falls back frozenPoints', () => {
      const runRow: RunRowForMapper = {
        id: 'vrun_abc',
        brandId: 'brand_1',
        brandMarketId: 'prof_1',
        name: '椅类可见度诊断',
        engines: ['deepseek', 'unknown_engine', 'doubao'],
        prompts: ['人体工学椅护腰推荐哪家？'],
        totalChecks: 4,
        doneCount: 2,
        failCount: 1,
        unitPrice: 2,
        reservationId: 'resv_1',
        status: 'PARTIAL',
        lastError: null,
        createdAt: baseTimestamp,
        updatedAt: baseTimestamp,
        finishedAt: baseTimestamp,
        brandMarket: {
          id: 'prof_1',
          market: 'CN',
          localBrandName: 'GeoMix',
          aliases: ['吉奥米克斯'],
          competitors: [{ name: '竞品椅A', aliases: [], domains: [] }],
          brand: { name: '默认档案' },
        },
        observations: [
          {
            status: 'SUCCESS',
            brandMentioned: true,
            promptText: '人体工学椅护腰推荐哪家？',
            answerText: '在人体工学椅护腰评测中，GeoMix 支撑表现优秀。',
          },
          {
            status: 'SUCCESS',
            brandMentioned: true,
            promptText: '人体工学椅护腰推荐哪家？',
            answerText: `${FAKE_MARK}GeoMix 跑题占位回答`,
          },
          {
            status: 'SKIPPED',
            brandMentioned: false,
            promptText: '人体工学椅护腰推荐哪家？',
            answerText: null,
          },
          {
            status: 'FAILED',
            brandMentioned: false,
            promptText: '人体工学椅护腰推荐哪家？',
            answerText: null,
          },
        ],
      };

      const withoutReservation = presentRunRecord(runRow);
      expect(withoutReservation.engines).toEqual(['deepseek', 'doubao']);
      expect(withoutReservation.skipCount).toBe(1);
      expect(withoutReservation.visibilityPct).toBe(50);
      expect(withoutReservation.frozenPoints).toBe(8);
      expect(withoutReservation.settledPoints).toBe(0);
      expect(withoutReservation.releasedPoints).toBe(0);

      const withReservation = presentRunRecord(runRow, {
        frozen: 8,
        settled: 4,
        released: 4,
      });
      expect(withReservation.settledPoints).toBe(4);
      expect(withReservation.releasedPoints).toBe(4);
    });
  });

  describe('shanghaiWindowFromQuery', () => {
    it('aligns exact UTC+8 midnight boundaries (15:59:59.999Z vs 16:00:00.000Z)', () => {
      const justBeforeMidnight = shanghaiWindowFromQuery({
        days: 1,
        now: new Date('2026-11-18T15:59:59.999Z'),
      });
      expect(justBeforeMidnight.keys).toEqual(['2026-11-18']);
      expect(justBeforeMidnight.startUtc.toISOString()).toBe('2026-11-17T16:00:00.000Z');
      expect(justBeforeMidnight.endUtc.toISOString()).toBe('2026-11-18T15:59:59.999Z');

      const exactMidnightRollover = shanghaiWindowFromQuery({
        days: 1,
        now: new Date('2026-11-18T16:00:00.000Z'),
      });
      expect(exactMidnightRollover.keys).toEqual(['2026-11-19']);
      expect(exactMidnightRollover.startUtc.toISOString()).toBe('2026-11-18T16:00:00.000Z');
      expect(exactMidnightRollover.endUtc.toISOString()).toBe('2026-11-19T15:59:59.999Z');
    });

    it('builds ascending multi-day rolling windows and clamps out-of-range or fractional days', () => {
      const sevenDays = shanghaiWindowFromQuery({
        days: 7,
        now: new Date('2026-11-18T04:00:00.000Z'),
      });
      expect(sevenDays.keys).toEqual([
        '2026-11-12',
        '2026-11-13',
        '2026-11-14',
        '2026-11-15',
        '2026-11-16',
        '2026-11-17',
        '2026-11-18',
      ]);
      expect(sevenDays.endUtc.getTime() - sevenDays.startUtc.getTime()).toBe(7 * DAY_MS - 1);

      expect(
        shanghaiWindowFromQuery({ days: 0, now: new Date('2026-11-18T04:00:00.000Z') }).keys,
      ).toHaveLength(1);
      expect(
        shanghaiWindowFromQuery({ days: -10, now: new Date('2026-11-18T04:00:00.000Z') }).keys,
      ).toHaveLength(1);
      expect(
        shanghaiWindowFromQuery({ days: 999, now: new Date('2026-11-18T04:00:00.000Z') }).keys,
      ).toHaveLength(365);
      expect(
        shanghaiWindowFromQuery({ days: 3.8, now: new Date('2026-11-18T04:00:00.000Z') }).keys,
      ).toHaveLength(3);
    });

    it('handles explicit from/to ranges, inverted bounds, 366-key cap, and invalid dates safely', () => {
      const explicit = shanghaiWindowFromQuery({
        days: 14,
        from: '2026-11-17T16:00:00.000Z',
        to: '2026-11-19T15:59:59.999Z',
      });
      expect(explicit.keys).toEqual(['2026-11-18', '2026-11-19']);
      expect(explicit.startUtc.toISOString()).toBe('2026-11-17T16:00:00.000Z');
      expect(explicit.endUtc.toISOString()).toBe('2026-11-19T15:59:59.999Z');

      const inverted = shanghaiWindowFromQuery({
        days: 14,
        from: '2026-11-20T00:00:00.000Z',
        to: '2026-11-18T00:00:00.000Z',
      });
      expect(inverted.startUtc.toISOString()).toBe('2026-11-18T00:00:00.000Z');
      expect(inverted.endUtc.toISOString()).toBe('2026-11-20T00:00:00.000Z');
      expect(inverted.keys).toEqual(['2026-11-18', '2026-11-19', '2026-11-20']);

      const capped = shanghaiWindowFromQuery({
        days: 14,
        from: '2025-01-01T00:00:00.000Z',
        to: '2026-06-01T00:00:00.000Z',
      });
      expect(capped.keys).toHaveLength(366);

      const invalid = shanghaiWindowFromQuery({
        days: 14,
        from: 'not-a-date',
        to: '2026-11-18T00:00:00.000Z',
      });
      expect(invalid.keys).toEqual([]);
    });
  });

  describe('overview, SoV, source priority, engine breakdown, and daily trend math', () => {
    it('higherPrioritySourceKind enforces OWNED > COMPETITOR > ECOMMERCE > SOCIAL > AUTHORITY > OTHER and presentObservationRecord normalizes fanOut + reclassifies citations', () => {
      expect(CITATION_SOURCE_KINDS).toEqual([
        'OWNED',
        'COMPETITOR',
        'SOCIAL',
        'AUTHORITY',
        'ECOMMERCE',
        'OTHER',
      ]);
      expect(higherPrioritySourceKind('AUTHORITY', 'SOCIAL')).toBe('SOCIAL');
      expect(higherPrioritySourceKind('SOCIAL', 'AUTHORITY')).toBe('SOCIAL');
      expect(higherPrioritySourceKind('OTHER', 'OWNED')).toBe('OWNED');
      expect(higherPrioritySourceKind('COMPETITOR', 'SOCIAL')).toBe('COMPETITOR');
      expect(higherPrioritySourceKind('ECOMMERCE', 'AUTHORITY')).toBe('ECOMMERCE');
      expect(higherPrioritySourceKind('ECOMMERCE', 'SOCIAL')).toBe('ECOMMERCE');

      const now = new Date('2026-11-18T08:00:00.000Z');
      const presented = presentObservationRecord(
        {
          id: 'obs_norm',
          runId: 'run_1',
          brandId: 'brand_1',
          brandMarketId: 'bm_1',
          promptText: '静音家用NAS推荐',
          engine: 'deepseek',
          status: 'SUCCESS',
          collectorKind: 'fake',
          answerText: '静音家用NAS推荐绿联。',
          brandMentioned: true,
          brandPosition: 1,
          brandSentiment: 'positive',
          brandPassage: '静音家用NAS推荐绿联。',
          competitorHits: [],
          fanOutQueries: ['安静NAS; 家用NAS功耗；安静NAS\n四盘位NAS'],
          judgeModel: 'fake',
          tokensIn: 10,
          tokensOut: 10,
          error: null,
          checkedAt: now,
          createdAt: now,
          citations: [
            {
              id: 'cite_1',
              url: 'https://newrival.example.com/review',
              domain: 'newrival.example.com',
              title: 'Rival Review',
              snippet: null,
              sourceKind: 'OTHER',
              position: 1,
              createdAt: now,
            },
          ],
        },
        { brandName: '绿联' },
        {
          market: 'CN',
          citationContext: {
            ownedDomains: ['ugreen.com'],
            competitorDomains: ['newrival.example.com'],
          },
        },
      );
      expect(presented.market).toBe('CN');
      expect(presented.fanOutQueries).toEqual(['安静NAS', '家用NAS功耗', '四盘位NAS']);
      expect(presented.citations[0]?.sourceKind).toBe('COMPETITOR');
    });

    it('computeOverviewMetricsAndGroups supports 0-brand, 1-brand, and >=2-brand isolated SoV tracks with domain priority merge', () => {
      const emptyFallback: ProfileForMetrics = {
        brandName: '本品牌',
        brandAliases: [],
        ownedDomains: [],
        competitors: [],
      };

      const obsA: OverviewObservationRow = {
        id: 'obs_a',
        brandMarketId: 'prof_a',
        engine: 'deepseek',
        status: 'SUCCESS',
        promptText: '便携显示器推荐哪家？',
        answerText: '便携显示器推荐阿卓帕，色彩表现优于竞品屏X。',
        brandMentioned: true,
        brandPosition: 1,
        brandSentiment: 'positive',
        competitorHits: [{ name: '竞品屏X', mentioned: true, position: 2, sentiment: 'neutral' }],
        checkedAt: new Date('2026-11-18T15:59:59.000Z'),
        createdAt: new Date('2026-11-18T15:59:59.000Z'),
        citations: [
          { url: 'https://arzopa.com/monitor', domain: 'arzopa.com', sourceKind: 'OWNED' },
        ],
      };

      const obsB1: OverviewObservationRow = {
        id: 'obs_b1',
        brandMarketId: 'prof_b',
        engine: 'doubao',
        status: 'SUCCESS',
        promptText: '氮化镓充电器哪款好？',
        answerText: '氮化镓充电器首选安克创新，温控稳定。',
        brandMentioned: true,
        brandPosition: 1,
        brandSentiment: 'positive',
        competitorHits: [{ name: '竞品充Y', mentioned: false, position: null, sentiment: null }],
        checkedAt: new Date('2026-11-18T16:00:00.000Z'),
        createdAt: new Date('2026-11-18T16:00:00.000Z'),
        citations: [
          { url: 'https://arzopa.com/cross-ref', domain: 'arzopa.com', sourceKind: 'OTHER' },
        ],
      };

      const obsB2: OverviewObservationRow = {
        id: 'obs_b2',
        brandMarketId: 'prof_b',
        engine: 'deepseek',
        status: 'SUCCESS',
        promptText: '氮化镓充电器横评推荐？',
        answerText: '在氮化镓充电器横评中，安克创新体积小巧，发热控制优秀。',
        brandMentioned: true,
        brandPosition: 2,
        brandSentiment: 'neutral',
        competitorHits: [{ name: '竞品充Y', mentioned: true, position: 1, sentiment: 'positive' }],
        checkedAt: null,
        createdAt: new Date('2026-11-18T16:30:00.000Z'),
        citations: [],
      };

      const orphanObs: OverviewObservationRow = {
        id: 'obs_orphan',
        brandMarketId: 'prof_deleted',
        engine: 'deepseek',
        status: 'SUCCESS',
        promptText: '便携显示器选购技巧？',
        answerText: '选购便携显示器可关注刷新率与色域表现。',
        brandMentioned: false,
        brandPosition: null,
        brandSentiment: null,
        competitorHits: [],
        checkedAt: new Date('2026-11-18T10:00:00.000Z'),
        createdAt: new Date('2026-11-18T10:00:00.000Z'),
        citations: [],
      };

      const zeroBrandCtx: OverviewProfileContext = {
        resolvedProfileId: null,
        profilesById: new Map(),
        brandEntries: [],
        fallbackProfileForMetrics: emptyFallback,
      };
      const zeroResult = computeOverviewMetricsAndGroups([obsA], zeroBrandCtx);
      expect(zeroResult.brandGroups).toEqual([]);
      expect(zeroResult.metrics.completedChecks).toBe(1);

      const profileA: ProfileForMetrics = {
        brandName: '阿卓帕',
        brandAliases: ['Arzopa'],
        ownedDomains: ['arzopa.com'],
        competitors: [{ name: '竞品屏X', aliases: [], domains: [] }],
      };
      const oneBrandCtx: OverviewProfileContext = {
        resolvedProfileId: 'prof_a',
        profilesById: new Map([['prof_a', profileA]]),
        brandEntries: [
          { brandName: '阿卓帕', profileIds: ['prof_a'], profileForMetrics: profileA },
        ],
        fallbackProfileForMetrics: profileA,
      };
      const oneResult = computeOverviewMetricsAndGroups([obsA], oneBrandCtx);
      expect(oneResult.brandGroups).toHaveLength(1);
      expect(oneResult.brandGroups[0]?.shareOfVoice).toEqual(oneResult.metrics.shareOfVoice);

      const profileB: ProfileForMetrics = {
        brandName: '安克创新',
        brandAliases: ['Anker'],
        ownedDomains: ['anker.com'],
        competitors: [{ name: '竞品充Y', aliases: [], domains: [] }],
      };
      const multiBrandCtx: OverviewProfileContext = {
        resolvedProfileId: null,
        profilesById: new Map([
          ['prof_a', profileA],
          ['prof_b', profileB],
        ]),
        brandEntries: [
          { brandName: '阿卓帕', profileIds: ['prof_a'], profileForMetrics: profileA },
          { brandName: '安克创新', profileIds: ['prof_b'], profileForMetrics: profileB },
        ],
        fallbackProfileForMetrics: profileA,
      };
      const multiResult = computeOverviewMetricsAndGroups(
        [obsA, obsB1, obsB2, orphanObs],
        multiBrandCtx,
      );

      expect(multiResult.brandGroups.map((g) => g.brandName)).toEqual(['安克创新', '阿卓帕']);
      expect(multiResult.brandGroups[0]?.shareOfVoice.entries.map((e) => e.name)).toEqual([
        '安克创新',
        '竞品充Y',
      ]);
      expect(multiResult.brandGroups[1]?.shareOfVoice.entries.map((e) => e.name)).toEqual([
        '阿卓帕',
        '竞品屏X',
      ]);
      expect(multiResult.metrics.completedChecks).toBe(4);
      expect(multiResult.metrics.mentionedChecks).toBe(3);

      const offTopicMulti = computeOverviewMetricsAndGroups(
        [
          {
            ...obsA,
            brandMentioned: true,
            brandPosition: 1,
            brandSentiment: 'POSITIVE',
            answerText: `${FAKE_MARK}阿卓帕 跑题占位回答`,
          },
          {
            ...obsB1,
            brandMentioned: true,
            brandPosition: 1,
            brandSentiment: 'POSITIVE',
            answerText: `${FAKE_MARK}安克创新 跑题占位回答`,
          },
        ],
        multiBrandCtx,
      );
      expect(offTopicMulti.metrics.mentionedChecks).toBe(0);
      expect(offTopicMulti.metrics.visibilityPct).toBe(0);
      expect(offTopicMulti.metrics.avgPosition).toBeNull();
      expect(offTopicMulti.metrics.sentimentSummary.total).toBe(0);

      const arzopaDomain = multiResult.metrics.topDomains.find((d) => d.domain === 'arzopa.com');
      expect(arzopaDomain).toEqual({
        domain: 'arzopa.com',
        sourceKind: 'OWNED',
        count: 2,
        observationCount: 2,
      });

      const dateKeys = ['2026-11-17', '2026-11-18', '2026-11-19'];
      const allTrend = buildDailyTrend([obsA, obsB1, obsB2], dateKeys, multiBrandCtx);
      const emptyDay = allTrend.find((p) => p.engine === 'all' && p.date === '2026-11-17');
      const day18 = allTrend.find((p) => p.engine === 'all' && p.date === '2026-11-18');
      const day19 = allTrend.find((p) => p.engine === 'all' && p.date === '2026-11-19');

      expect(emptyDay).toEqual({
        date: '2026-11-17',
        engine: 'all',
        completedChecks: 0,
        mentionedChecks: 0,
        visibilityPct: 0,
        shareOfVoicePct: null,
      });
      expect(day18?.completedChecks).toBe(1);
      expect(day19?.completedChecks).toBe(2);

      const filteredTrend = buildDailyTrend(
        [obsA, obsB1, obsB2],
        dateKeys,
        multiBrandCtx,
        'doubao',
      );
      expect(filteredTrend).toHaveLength(3);
      expect(filteredTrend.every((p) => p.engine === 'doubao')).toBe(true);
      expect(filteredTrend[0]?.shareOfVoicePct).toBeNull();
      expect(filteredTrend[2]?.completedChecks).toBe(1);

      const offTopicEngineObs: OverviewObservationRow = {
        ...obsA,
        id: 'obs_fake',
        answerText: `${FAKE_MARK}阿卓帕 跑题占位`,
        brandMentioned: true,
        brandPosition: 1,
      };
      const breakdown = buildEngineBreakdown(
        [obsA, obsB1, offTopicEngineObs, { ...obsA, id: 'obs_unknown', engine: 'custom_bot' }],
        multiBrandCtx,
      );
      expect(breakdown).toEqual([
        {
          engine: 'doubao',
          completedChecks: 1,
          mentionedChecks: 1,
          visibilityPct: 100,
          avgPosition: 1,
          top1RatePct: 100,
          top3RatePct: 100,
          mrrScore: 100,
        },
        {
          engine: 'deepseek',
          completedChecks: 2,
          mentionedChecks: 1,
          visibilityPct: 50,
          avgPosition: 1,
          top1RatePct: 50,
          top3RatePct: 50,
          mrrScore: 50,
        },
      ]);
    });

    it('computes top1RatePct, top3RatePct, and mrrScore in overview metrics and product-line breakdown (#443)', () => {
      const now = new Date('2026-11-20T08:00:00.000Z');
      // Product Line A: 10 checks -> 4x #1, 1x #5, 5x not mentioned -> avgPos=1.8, top1=40%, top3=40%, mrr=42.0
      // Product Line B: 10 checks -> 1x #1, 4x #2, 5x not mentioned -> avgPos=1.8, top1=10%, top3=50%, mrr=30.0
      const makeLineObs = (
        id: string,
        productLineId: string,
        mentioned: boolean,
        position: number | null,
      ): OverviewObservationRow => ({
        id,
        brandMarketId: 'bm_cn',
        engine: 'deepseek',
        status: 'SUCCESS',
        promptText: '无线耳机推荐',
        answerText: mentioned ? '推荐声界蓝牙耳机，综合表现优秀。' : '推荐其他品牌。',
        brandMentioned: mentioned,
        brandPosition: position,
        brandSentiment: mentioned ? 'positive' : null,
        competitorHits: [],
        checkedAt: now,
        createdAt: now,
        citations: [],
        run: { productLineId },
      });

      const observations: OverviewObservationRow[] = [
        ...Array.from({ length: 4 }, (_, i) => makeLineObs(`a1_${i}`, 'pl_a', true, 1)),
        makeLineObs('a5_0', 'pl_a', true, 5),
        ...Array.from({ length: 5 }, (_, i) => makeLineObs(`a0_${i}`, 'pl_a', false, null)),
        makeLineObs('b1_0', 'pl_b', true, 1),
        ...Array.from({ length: 4 }, (_, i) => makeLineObs(`b2_${i}`, 'pl_b', true, 2)),
        ...Array.from({ length: 5 }, (_, i) => makeLineObs(`b0_${i}`, 'pl_b', false, null)),
      ];

      const lines = [
        { id: 'pl_a', name: '头戴降噪线', localNamesJson: { CN: '头戴降噪线' } },
        { id: 'pl_b', name: '开放运动线', localNamesJson: { CN: '开放运动线' } },
      ];
      const byLine = buildProductLineBreakdown(observations, lines, 'CN', {
        localBrandName: '声界',
        aliases: [],
        competitors: [],
      });

      expect(byLine).toHaveLength(2);
      // Sorted by mrrScore descending: Line A (42.0) > Line B (30.0), despite identical avgPosition = 1.8!
      expect(byLine[0]).toMatchObject({
        productLineId: 'pl_a',
        productLineName: '头戴降噪线',
        completedChecks: 10,
        mentionedChecks: 5,
        visibilityPct: 50,
        avgPosition: 1.8,
        top1RatePct: 40,
        top3RatePct: 40,
        mrrScore: 42,
      });
      expect(byLine[1]).toMatchObject({
        productLineId: 'pl_b',
        productLineName: '开放运动线',
        completedChecks: 10,
        mentionedChecks: 5,
        visibilityPct: 50,
        avgPosition: 1.8,
        top1RatePct: 10,
        top3RatePct: 50,
        mrrScore: 30,
      });
    });
  });

  describe('module purity and acyclic dependency contract', () => {
    it('keeps visibility.mapper.ts pure (only node:crypto and @geomix/shared) and visibility/*.ts acyclic', () => {
      const mapperSource = readFileSync(join(CURRENT_DIR, 'visibility.mapper.ts'), 'utf8');
      const importSpecifiers = [
        ...mapperSource.matchAll(/^\s*import\s+(?:type\s+)?[\s\S]*?from\s+['"]([^'"]+)['"]/gm),
      ].map((m) => m[1]);

      expect(importSpecifiers.length).toBeGreaterThan(0);
      for (const spec of importSpecifiers) {
        expect(['node:crypto', '@geomix/shared']).toContain(spec);
      }

      const sourceFiles = readdirSync(CURRENT_DIR).filter(
        (name) => name.endsWith('.ts') && !name.endsWith('.spec.ts'),
      );
      const graph = new Map<string, string[]>();
      for (const file of sourceFiles) {
        const content = readFileSync(join(CURRENT_DIR, file), 'utf8');
        const edges: string[] = [];
        for (const match of content.matchAll(/from\s+['"](\.\/[^'"]+)['"]/g)) {
          const target = `${match[1]?.slice(2)}.ts`;
          if (sourceFiles.includes(target)) {
            edges.push(target);
          }
        }
        graph.set(file, edges);
      }

      const state = new Map<string, 'visiting' | 'visited'>();
      const visit = (node: string, stack: string[]) => {
        const cur = state.get(node);
        if (cur === 'visiting') {
          throw new Error(`Circular dependency detected: ${[...stack, node].join(' -> ')}`);
        }
        if (cur === 'visited') return;
        state.set(node, 'visiting');
        for (const dep of graph.get(node) ?? []) {
          visit(dep, [...stack, node]);
        }
        state.set(node, 'visited');
      };

      for (const file of sourceFiles) {
        visit(file, []);
      }
    });
  });

  describe('Issue #435 — multi-product-line competitor union & citation presentation cleanup', () => {
    it('merges brandMarket + multiple product lines competitors case-insensitively without 10-item cap and unions aliases & domains', () => {
      const merged = mergeVisibilityCompetitorsForAllLines(
        [{ name: 'Sony', aliases: ['索尼'], domains: ['sony.com'] }],
        [
          {
            id: 'pl_a',
            name: '头戴降噪',
            localNamesJson: { CN: '头戴降噪', GLOBAL: 'ANC Over-Ear' },
            competitorsJson: {
              CN: [
                { name: 'sony', aliases: ['Sony Audio'], domains: ['sony.com.cn'] },
                ...Array.from({ length: 7 }, (_, i) => ({
                  name: `LineA_Comp_${i + 1}`,
                  aliases: [],
                  domains: [`linea-${i + 1}.example.com`],
                })),
              ],
            },
          },
          {
            id: 'pl_b',
            name: '运动蓝牙',
            localNamesJson: { CN: '运动蓝牙', GLOBAL: 'Sport Earbuds' },
            competitorsJson: {
              CN: Array.from({ length: 6 }, (_, i) => ({
                name: `LineB_Comp_${i + 1}`,
                aliases: [],
                domains: [`lineb-${i + 1}.example.com`],
              })),
            },
          },
        ],
        'CN',
      );

      // 1 (Sony merged) + 7 + 6 = 14 (> 10 cap preserved!)
      expect(merged).toHaveLength(14);
      const sony = merged.find((c) => c.name === 'Sony');
      expect(sony?.aliases).toEqual(['索尼', 'Sony Audio']);
      expect(sony?.domains).toEqual(['sony.com', 'sony.com.cn']);

      // GLOBAL aliases exclude CJK names while keeping English local names
      const globalAliases = mergeAllProductLinesBrandAliases(
        ['SoundEdge'],
        [
          {
            id: 'pl_a',
            name: '头戴降噪',
            localNamesJson: { CN: '头戴降噪', GLOBAL: 'ANC Over-Ear' },
          },
          {
            id: 'pl_b',
            name: '运动蓝牙',
            localNamesJson: { CN: '运动蓝牙', GLOBAL: 'Sport Earbuds' },
          },
        ],
        'GLOBAL',
      );
      expect(globalAliases).toEqual(['SoundEdge', 'ANC Over-Ear', 'Sport Earbuds']);
    });

    it('presentCitationRecord strips repeated #1#1#1 fragments, unwraps search redirects, and cleans duplicated titles', () => {
      const now = new Date('2026-11-20T00:00:00.000Z');
      const presented = presentCitationRecord(
        {
          id: 'cit_dirty',
          url: 'https://www.google.com/url?q=https%3A%2F%2Fcompetitor-a.example.com%2Fspecs%231%231%231',
          domain: 'google.com',
          title: '[1] 旗舰降噪耳机评测旗舰降噪耳机评测',
          snippet: null,
          sourceKind: 'OTHER',
          position: 1,
          createdAt: now,
        },
        { ownedDomains: ['soundedge.cn'], competitorDomains: ['competitor-a.example.com'] },
      );

      expect(presented.url).toBe('https://competitor-a.example.com/specs');
      expect(presented.domain).toBe('competitor-a.example.com');
      expect(presented.title).toBe('旗舰降噪耳机评测');
      expect(presented.sourceKind).toBe('COMPETITOR');
    });

    it('presentObservationRecord filters historical Google Shopping and opaque redirect noise citations (#442)', () => {
      const now = new Date('2026-11-20T00:00:00.000Z');
      const presented = presentObservationRecord(
        {
          id: 'obs_noise_1',
          runId: 'run_1',
          brandId: 'brand_1',
          brandMarketId: 'bm_global',
          promptText: 'Best quiet 4-bay NAS 2026',
          engine: 'google_aio',
          status: 'SUCCESS',
          collectorKind: 'remote_scraper',
          answerText: 'AuroraNAS X4 Pro is a strong pick alongside Synology.',
          brandMentioned: true,
          brandPosition: 1,
          brandSentiment: 'positive',
          brandPassage: 'AuroraNAS X4 Pro is a strong pick.',
          competitorHits: [],
          fanOutQueries: [],
          judgeModel: 'rule',
          tokensIn: 0,
          tokensOut: 0,
          error: null,
          checkedAt: now,
          createdAt: now,
          citations: [
            {
              id: 'c1',
              url: 'https://www.google.com/search?q=AuroraNAS&prds=cid:99&ibp=oshop',
              domain: 'google.com',
              title: 'Shopping Card',
              snippet: null,
              sourceKind: 'OTHER',
              position: 1,
              createdAt: now,
            },
            {
              id: 'c2',
              url: 'https://www.google.com/goto?url=CAES_opaque_string',
              domain: 'google.com',
              title: 'Opaque Goto',
              snippet: null,
              sourceKind: 'OTHER',
              position: 2,
              createdAt: now,
            },
            {
              id: 'c3',
              url: 'https://www.google.com/url?q=https%3A%2F%2Fauroranas.example.com%2Fx4&sa=U',
              domain: 'google.com',
              title: 'AuroraNAS X4 Specs',
              snippet: null,
              sourceKind: 'OTHER',
              position: 3,
              createdAt: now,
            },
          ],
        },
        { brandName: 'AuroraNAS', brandAliases: [], competitorNames: ['Synology'] },
        {
          market: 'GLOBAL',
          citationContext: { ownedDomains: ['auroranas.example.com'], competitorDomains: [] },
        },
      );

      expect(presented.citations).toHaveLength(1);
      expect(presented.citations[0]?.url).toBe('https://auroranas.example.com/x4');
      expect(presented.citations[0]?.domain).toBe('auroranas.example.com');
      expect(presented.citations[0]?.sourceKind).toBe('OWNED');
    });

    it('labels unassigned productLineId=null observations as 品牌通用 even on GLOBAL market (#463)', () => {
      const now = new Date('2026-11-20T08:00:00.000Z');
      const obs: OverviewObservationRow = {
        id: 'obs_global_general',
        brandMarketId: 'bm_global',
        engine: 'chatgpt',
        status: 'SUCCESS',
        promptText: 'Best quiet 4-bay NAS 2026',
        answerText: 'AuroraNAS offers whisper-quiet home storage.',
        brandMentioned: true,
        brandPosition: 1,
        brandSentiment: 'positive',
        competitorHits: [],
        checkedAt: now,
        createdAt: now,
        citations: [],
        run: { productLineId: null },
      };

      const rows = buildProductLineBreakdown(
        [obs],
        [{ id: 'pl_nas', name: '4-Bay NAS', localNamesJson: { GLOBAL: '4-Bay NAS' } }],
        'GLOBAL',
        {
          localBrandName: 'AuroraNAS',
          aliases: [],
          competitors: [],
        },
      );

      expect(rows).toHaveLength(1);
      expect(rows[0]?.productLineId).toBeNull();
      expect(rows[0]?.productLineName).toBe('品牌通用');
      expect(rows[0]?.productLineName).not.toBe('Brand-Wide');
    });
  });

  describe('Issue #359 & #457 — no_ai_overview exclusion & per-product-line isolated SoV', () => {
    it('excludes google_aio no_ai_overview from presentRunRecord, buildEngineBreakdown, and buildDailyTrend while tagging presentObservationRecord (#359)', () => {
      const now = new Date('2026-12-01T08:00:00.000Z');
      const obsCtx = {
        brandName: 'AuroraNAS',
        brandAliases: ['AuroraNAS X4'],
        competitorNames: ['Synology'],
      };

      const presentedFlagOnly = presentObservationRecord(
        {
          id: 'obs_no_aio_flag',
          runId: 'run_1',
          brandId: 'brand_1',
          brandMarketId: 'bm_global',
          promptText: 'Best quiet 4-bay NAS 2026',
          engine: 'google_aio',
          status: 'SUCCESS',
          collectorKind: 'remote_scraper',
          answerText: 'Google SERP returned no AI Overview.',
          brandMentioned: false,
          brandPosition: null,
          brandSentiment: null,
          brandPassage: null,
          competitorHits: [
            { name: 'Synology', mentioned: true, position: 1, sentiment: 'positive' },
          ],
          rawMetaJson: { aiOverviewTriggered: false },
          fanOutQueries: ['nas noise'],
          judgeModel: null,
          tokensIn: 0,
          tokensOut: 0,
          error: null,
          checkedAt: now,
          createdAt: now,
          citations: [],
        },
        obsCtx,
        { market: 'GLOBAL' },
      );

      expect(presentedFlagOnly.noAnswerReason).toBe('no_ai_overview');
      expect(presentedFlagOnly.brandMentioned).toBe(false);
      expect(presentedFlagOnly.competitorHits).toEqual([]);
      expect(presentedFlagOnly.fanOutQueries).toEqual([]);

      const presentedMarkerOnly = presentObservationRecord(
        {
          id: 'obs_no_aio_marker',
          runId: 'run_1',
          brandId: 'brand_1',
          brandMarketId: 'bm_global',
          promptText: 'Best quiet 4-bay NAS 2026',
          engine: 'google_aio',
          status: 'SUCCESS',
          collectorKind: 'remote_scraper',
          answerText: '[NO_AI_OVERVIEW] 该查询未触发 Google AI Overview。',
          brandMentioned: false,
          brandPosition: null,
          brandSentiment: null,
          brandPassage: null,
          competitorHits: [],
          rawMetaJson: null,
          fanOutQueries: [],
          judgeModel: null,
          tokensIn: 0,
          tokensOut: 0,
          error: null,
          checkedAt: now,
          createdAt: now,
          citations: [],
        },
        obsCtx,
        { market: 'GLOBAL' },
      );
      expect(presentedMarkerOnly.noAnswerReason).toBe('no_ai_overview');

      const overviewObs: OverviewObservationRow[] = [
        ...(['chatgpt', 'perplexity', 'gemini', 'claude'] as const).map((engine, idx) => ({
          id: `obs_hit_${idx}`,
          brandMarketId: 'bm_global',
          engine,
          status: 'SUCCESS',
          promptText: 'Best quiet 4-bay NAS 2026',
          answerText: '1. AuroraNAS X4 Pro is the quietest 4-bay NAS.',
          brandMentioned: true,
          brandPosition: 1,
          brandSentiment: 'positive',
          competitorHits: [],
          rawMetaJson: null,
          checkedAt: now,
          createdAt: now,
          citations: [],
          run: { productLineId: null },
        })),
        {
          id: 'obs_no_aio',
          brandMarketId: 'bm_global',
          engine: 'google_aio',
          status: 'SUCCESS',
          promptText: 'Best quiet 4-bay NAS 2026',
          answerText: '[NO_AI_OVERVIEW] 该查询未触发 Google AI Overview。',
          brandMentioned: false,
          brandPosition: null,
          brandSentiment: null,
          competitorHits: [],
          rawMetaJson: { aiOverviewTriggered: false },
          checkedAt: now,
          createdAt: now,
          citations: [],
          run: { productLineId: null },
        },
      ];

      const overviewCtx = {
        resolvedProfileId: 'bm_global',
        profilesById: new Map([
          [
            'bm_global',
            {
              brandName: 'AuroraNAS',
              brandAliases: ['AuroraNAS X4'],
              ownedDomains: ['auroranas.example.com'],
              competitors: [{ name: 'Synology', aliases: [], domains: ['synology.com'] }],
            },
          ],
        ]),
        brandEntries: [
          {
            brandName: 'AuroraNAS',
            profileIds: ['bm_global'],
            profileForMetrics: {
              brandName: 'AuroraNAS',
              brandAliases: ['AuroraNAS X4'],
              ownedDomains: ['auroranas.example.com'],
              competitors: [{ name: 'Synology', aliases: [], domains: ['synology.com'] }],
            },
          },
        ],
        fallbackProfileForMetrics: {
          brandName: 'AuroraNAS',
          brandAliases: ['AuroraNAS X4'],
          ownedDomains: ['auroranas.example.com'],
          competitors: [{ name: 'Synology', aliases: [], domains: ['synology.com'] }],
        },
      };

      const { metrics } = computeOverviewMetricsAndGroups(overviewObs, overviewCtx);
      expect(metrics.completedChecks).toBe(4);
      expect(metrics.mentionedChecks).toBe(4);
      expect(metrics.visibilityPct).toBe(100);
      expect(metrics.noAiOverviewChecks).toBe(1);

      const engines = buildEngineBreakdown(overviewObs, overviewCtx);
      const aioRow = engines.find((e) => e.engine === 'google_aio');
      expect(aioRow).toMatchObject({
        engine: 'google_aio',
        completedChecks: 0,
        mentionedChecks: 0,
        visibilityPct: 0,
        noAiOverviewChecks: 1,
      });

      const runRecord = presentRunRecord({
        id: 'run_1',
        brandId: 'brand_1',
        brandMarketId: 'bm_global',
        productLineId: null,
        productLine: null,
        name: 'Global Run',
        engines: ['chatgpt', 'perplexity', 'gemini', 'claude', 'google_aio'],
        prompts: ['Best quiet 4-bay NAS 2026'],
        triggerType: 'MANUAL',
        retestArticleId: null,
        briefsGeneratedAt: null,
        totalChecks: 5,
        doneCount: 5,
        failCount: 0,
        unitPrice: 2,
        reservationId: null,
        status: 'COMPLETED',
        lastError: null,
        createdAt: now,
        updatedAt: now,
        finishedAt: now,
        brandMarket: {
          id: 'bm_global',
          market: 'GLOBAL',
          localBrandName: 'AuroraNAS',
          aliases: ['AuroraNAS X4'],
          competitors: [{ name: 'Synology', aliases: [], domains: ['synology.com'] }],
          brand: { name: 'AuroraNAS' },
        },
        observations: overviewObs.map((o) => ({
          engine: o.engine,
          status: o.status,
          brandMentioned: o.brandMentioned,
          promptText: o.promptText ?? null,
          answerText: o.answerText,
          rawMetaJson: o.rawMetaJson,
        })),
      });
      expect(runRecord.visibilityPct).toBe(100);
      expect(runRecord.noAiOverviewCount).toBe(1);
    });

    it('computes isolated same-category shareOfVoice per product line in buildProductLineBreakdown (#457)', () => {
      const now = new Date('2026-12-01T08:00:00.000Z');
      const lines = [
        {
          id: 'pl_monitor',
          name: '便携屏',
          localNamesJson: { GLOBAL: 'Portable Monitor' },
          competitorsJson: {
            GLOBAL: [
              { name: 'ASUS ZenScreen', aliases: [], domains: [] },
              { name: 'UPERFECT', aliases: [], domains: [] },
            ],
          },
        },
        {
          id: 'pl_frame',
          name: '数码相框',
          localNamesJson: { GLOBAL: 'Digital Photo Frame' },
          competitorsJson: {
            GLOBAL: [
              { name: 'Aura Frames', aliases: [], domains: [] },
              { name: 'Skylight', aliases: [], domains: [] },
            ],
          },
        },
      ];

      const obs: OverviewObservationRow[] = [
        {
          id: 'm1',
          brandMarketId: 'bm_g',
          engine: 'chatgpt',
          status: 'SUCCESS',
          promptText: 'Best portable monitor',
          answerText: 'ASUS ZenScreen and UPERFECT lead; MultiBrand is a budget pick.',
          brandMentioned: true,
          brandPosition: 3,
          brandSentiment: 'neutral',
          competitorHits: [
            { name: 'ASUS ZenScreen', mentioned: true, position: 1, sentiment: 'positive' },
            { name: 'UPERFECT', mentioned: true, position: 2, sentiment: 'positive' },
          ],
          checkedAt: now,
          createdAt: now,
          citations: [],
          run: { productLineId: 'pl_monitor' },
        },
        {
          id: 'f1',
          brandMarketId: 'bm_g',
          engine: 'chatgpt',
          status: 'SUCCESS',
          promptText: 'Best digital photo frame',
          answerText: 'Aura Frames and Skylight dominate digital photo frames.',
          brandMentioned: false,
          brandPosition: null,
          brandSentiment: null,
          competitorHits: [
            { name: 'Aura Frames', mentioned: true, position: 1, sentiment: 'positive' },
            { name: 'Skylight', mentioned: true, position: 2, sentiment: 'positive' },
          ],
          checkedAt: now,
          createdAt: now,
          citations: [],
          run: { productLineId: 'pl_frame' },
        },
      ];

      const breakdown = buildProductLineBreakdown(obs, lines, 'GLOBAL', {
        localBrandName: 'MultiBrand',
        aliases: [],
        competitors: [],
      });

      const monitor = breakdown.find((r) => r.productLineId === 'pl_monitor');
      const frame = breakdown.find((r) => r.productLineId === 'pl_frame');

      expect(monitor?.shareOfVoice?.brandSharePct).toBe(33.3);
      expect(monitor?.shareOfVoice?.entries.map((e) => e.name)).not.toContain('Aura Frames');
      expect(frame?.shareOfVoice?.brandSharePct).toBe(0);
      expect(frame?.shareOfVoice?.entries.map((e) => e.name)).toContain('Aura Frames');
      expect(frame?.shareOfVoice?.entries.map((e) => e.name)).not.toContain('ASUS ZenScreen');
    });
  });
});
