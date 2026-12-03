import { describe, expect, it, vi } from 'vitest';
import type { BrandsService } from '../brands/brands.service';
import type { PrismaService } from '../prisma/prisma.service';
import { runInTenant } from '../tenant/tenant-context';
import { VisibilityAnalyticsService } from './visibility-analytics.service';
import { readVisibilityConfig } from './visibility.config';

describe('VisibilityAnalyticsService multi-product-line "All" aggregation (#435)', () => {
  function buildAnalyticsService(options: {
    market?: 'CN' | 'GLOBAL';
    marketCompetitors?: Array<{ name: string; aliases?: string[]; domains?: string[] }>;
    productLines: Array<{
      id: string;
      name: string;
      localNamesJson?: Record<string, string>;
      competitorsJson?: Record<
        string,
        Array<{ name: string; aliases?: string[]; domains?: string[] }>
      >;
    }>;
    observations?: unknown[];
    citationRows?: unknown[];
  }) {
    const activeMarket = options.market ?? 'CN';
    const brands = {
      resolveBrandMarket: vi.fn(async () => ({
        brand: { id: 'brand_1', name: '声界', category: '音频设备' },
        market: {
          id: 'bm_cn',
          brandId: 'brand_1',
          market: activeMarket,
          locale: activeMarket === 'GLOBAL' ? 'en-US' : 'zh-CN',
          region: activeMarket === 'GLOBAL' ? 'US' : 'CN',
          localBrandName: activeMarket === 'GLOBAL' ? 'SoundEdge' : '声界',
          aliases: ['SoundEdge'],
          ownedDomains: ['soundedge.cn'],
          competitors: options.marketCompetitors ?? [
            { name: '竞品通用', aliases: [], domains: ['general-comp.cn'] },
          ],
        },
      })),
    } as unknown as BrandsService;

    const prisma = {
      scoped: {
        brandMarket: {
          findMany: vi.fn(async () => [{ ownedDomains: ['soundedge.cn'] }]),
        },
        brandProductLine: {
          findFirst: vi.fn(
            async ({ where }: { where: { id: string } }) =>
              options.productLines.find((pl) => pl.id === where.id) ?? null,
          ),
          findMany: vi.fn(async () => options.productLines),
        },
        visibilityObservation: {
          findMany: vi.fn(async () => options.observations ?? []),
        },
        visibilityCitation: {
          findMany: vi.fn(async () => options.citationRows ?? []),
        },
      },
    } as unknown as PrismaService;

    const service = new VisibilityAnalyticsService(
      prisma,
      brands,
      readVisibilityConfig({ VISIBILITY_FEATURE_ENABLED: 'true', VISIBILITY_COLLECTOR: 'fake' }),
    );
    return { service, prisma };
  }

  it('merges all product-line competitors in "All product lines" view for both COMPETITOR citation classification and SoV denominator without 10-item cap', async () => {
    const now = new Date();
    const extraLineBCompetitors = Array.from({ length: 10 }, (_, idx) => ({
      name: `线B竞品${idx + 1}`,
      aliases: [],
      domains: [`lineb-comp-${idx + 1}.example.com`],
    }));

    // 4 brand mentions + 5 general competitor mentions + 1 line-A-only competitor mention = 10 total -> 40.0% SoV (not 4/9 = 44.4%)
    const observations = [
      ...Array.from({ length: 4 }, (_, idx) => ({
        id: `obs_brand_${idx}`,
        brandMarketId: 'bm_cn',
        engine: 'deepseek',
        status: 'SUCCESS',
        collectorKind: 'llm_api',
        promptText: '旗舰降噪耳机推荐',
        answerText: '推荐声界旗舰Pro与竞品通用。',
        brandMentioned: true,
        brandPosition: 1,
        brandSentiment: 'positive',
        competitorHits: [{ name: '竞品通用', mentioned: true, position: 2, sentiment: 'neutral' }],
        checkedAt: now,
        createdAt: now,
        citations: [
          {
            url: 'https://competitor-a.example.com/anc-pro#1#1#1',
            domain: 'competitor-a.example.com',
            sourceKind: 'OTHER',
          },
        ],
      })),
      {
        id: 'obs_comp_only',
        brandMarketId: 'bm_cn',
        engine: 'doubao',
        status: 'SUCCESS',
        collectorKind: 'llm_api',
        promptText: '旗舰降噪耳机横评',
        answerText: '竞品通用和产品线A专属竞品表现突出。',
        brandMentioned: false,
        brandPosition: null,
        brandSentiment: null,
        competitorHits: [
          { name: '竞品通用', mentioned: true, position: 1, sentiment: 'positive' },
          { name: '产品线A专属竞品', mentioned: true, position: 2, sentiment: 'positive' },
        ],
        checkedAt: now,
        createdAt: now,
        citations: [
          {
            url: 'https://lineb-comp-10.example.com/review',
            domain: 'lineb-comp-10.example.com',
            sourceKind: 'OTHER',
          },
        ],
      },
    ];

    const citationRows = [
      {
        id: 'cit_1',
        url: 'https://competitor-a.example.com/anc-pro#1#1#1',
        domain: 'competitor-a.example.com',
        title: '产品线A专属竞品官网产品线A专属竞品官网',
        sourceKind: 'OTHER',
        position: 1,
        createdAt: now,
        observation: {
          id: 'obs_brand_0',
          engine: 'deepseek',
          promptText: '旗舰降噪耳机推荐',
          checkedAt: now,
          createdAt: now,
        },
      },
      {
        id: 'cit_2',
        url: 'https://competitor-a.example.com/anc-pro',
        domain: 'competitor-a.example.com',
        title: '[1] 产品线A专属竞品官网',
        sourceKind: 'OTHER',
        position: 2,
        createdAt: now,
        observation: {
          id: 'obs_comp_only',
          engine: 'doubao',
          promptText: '旗舰降噪耳机横评',
          checkedAt: now,
          createdAt: now,
        },
      },
      {
        id: 'cit_3',
        url: 'https://lineb-comp-10.example.com/review',
        domain: 'lineb-comp-10.example.com',
        title: '第10个竞品评测',
        sourceKind: 'OTHER',
        position: 3,
        createdAt: now,
        observation: {
          id: 'obs_comp_only',
          engine: 'doubao',
          promptText: '旗舰降噪耳机横评',
          checkedAt: now,
          createdAt: now,
        },
      },
    ];

    const { service } = buildAnalyticsService({
      productLines: [
        {
          id: 'pl_a',
          name: '头戴降噪线',
          competitorsJson: {
            CN: [
              {
                name: '产品线A专属竞品',
                aliases: ['CompA-LineA'],
                domains: ['competitor-a.example.com'],
              },
            ],
          },
        },
        {
          id: 'pl_b',
          name: '开放式运动线',
          competitorsJson: {
            CN: extraLineBCompetitors,
          },
        },
      ],
      observations,
      citationRows,
    });

    const overview = await runInTenant('tenant_a', () =>
      service.overview('brand_1', { market: 'CN', days: 30 }),
    );
    // Brand mentions = 4, 竞品通用 = 5, 产品线A专属竞品 = 1 -> total = 10 -> brand SoV = 40.0%
    expect(overview.metrics.shareOfVoice.brandMentions).toBe(4);
    expect(overview.metrics.shareOfVoice.totalMentions).toBe(10);
    expect(overview.metrics.shareOfVoice.brandSharePct).toBe(40);
    expect(
      overview.metrics.shareOfVoice.entries.find((e) => e.name === '产品线A专属竞品')?.mentions,
    ).toBe(1);
    // Both product-line-only competitor domains (including >10th competitor) classify as COMPETITOR
    expect(
      overview.metrics.topDomains.find((d) => d.domain === 'competitor-a.example.com')?.sourceKind,
    ).toBe('COMPETITOR');
    expect(
      overview.metrics.topDomains.find((d) => d.domain === 'lineb-comp-10.example.com')?.sourceKind,
    ).toBe('COMPETITOR');

    const citations = await runInTenant('tenant_a', () =>
      service.listCitations('brand_1', { market: 'CN', days: 30, page: 1, pageSize: 25 }),
    );
    // Dirty #1#1#1 URL normalized & merged with clean URL into 1 topUrl entry; both domains classified COMPETITOR
    expect(citations.total).toBe(2);
    const compACite = citations.items.find((item) => item.domain === 'competitor-a.example.com');
    expect(compACite).toBeDefined();
    expect(compACite?.sourceKind).toBe('COMPETITOR');
    expect(compACite?.citationCount).toBe(2);
    expect(compACite?.topUrls).toHaveLength(1);
    expect(compACite?.topUrls[0]?.url).toBe('https://competitor-a.example.com/anc-pro');
    expect(compACite?.topUrls[0]?.count).toBe(2);
    expect(compACite?.topUrls[0]?.title).toBe('产品线A专属竞品官网');

    const compB10Cite = citations.items.find((item) => item.domain === 'lineb-comp-10.example.com');
    expect(compB10Cite?.sourceKind).toBe('COMPETITOR');
  });

  it('excludes historical Google Shopping cards and opaque redirect shells from overview and citations aggregation while unwrapping plaintext redirects (#442)', async () => {
    const now = new Date();
    const observations = [
      {
        id: 'obs_aio_1',
        brandMarketId: 'bm_cn',
        engine: 'deepseek',
        status: 'SUCCESS',
        collectorKind: 'remote_scraper',
        promptText: '旗舰降噪耳机推荐',
        answerText: '声界旗舰Pro与评测媒体均给出高分。',
        brandMentioned: true,
        brandPosition: 1,
        brandSentiment: 'positive',
        competitorHits: [],
        checkedAt: now,
        createdAt: now,
        citations: [
          {
            url: 'https://soundedge.cn/anc-pro',
            domain: 'soundedge.cn',
            sourceKind: 'OWNED',
          },
          {
            url: 'https://www.google.com/search?q=SoundEdge+ANC&prds=cid:123&ibp=oshop',
            domain: 'google.com',
            sourceKind: 'OTHER',
          },
          {
            url: 'https://www.google.com/goto?url=CAES_encoded_opaque_redirect',
            domain: 'google.com',
            sourceKind: 'OTHER',
          },
          {
            url: 'https://www.google.com/url?sa=t&rct=j',
            domain: 'google.com',
            sourceKind: 'OTHER',
          },
          {
            url: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/opaque-token',
            domain: 'vertexaisearch.cloud.google.com',
            sourceKind: 'OTHER',
          },
          {
            url: 'https://www.google.com/url?q=https%3A%2F%2Fwww.rtings.com%2Fheadphones%2Freviews&sa=U',
            domain: 'google.com',
            sourceKind: 'OTHER',
          },
        ],
      },
    ];

    const citationRows = [
      {
        id: 'cit_owned',
        url: 'https://soundedge.cn/anc-pro',
        domain: 'soundedge.cn',
        title: '声界旗舰Pro 官方参数',
        sourceKind: 'OWNED',
        position: 1,
        createdAt: now,
        observation: { id: 'obs_aio_1', promptText: '旗舰降噪耳机推荐' },
      },
      {
        id: 'cit_shop_1',
        url: 'https://www.google.com/search?q=SoundEdge+ANC&prds=cid:123&ibp=oshop',
        domain: 'google.com',
        title: 'Google Shopping Card 1',
        sourceKind: 'OTHER',
        position: 2,
        createdAt: now,
        observation: { id: 'obs_aio_1', promptText: '旗舰降噪耳机推荐' },
      },
      {
        id: 'cit_goto_opaque',
        url: 'https://www.google.com/goto?url=CAES_encoded_opaque_redirect',
        domain: 'google.com',
        title: 'Opaque Redirect',
        sourceKind: 'OTHER',
        position: 3,
        createdAt: now,
        observation: { id: 'obs_aio_1', promptText: '旗舰降噪耳机推荐' },
      },
      {
        id: 'cit_vertex',
        url: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/opaque-token',
        domain: 'vertexaisearch.cloud.google.com',
        title: 'Vertex Redirect',
        sourceKind: 'OTHER',
        position: 4,
        createdAt: now,
        observation: { id: 'obs_aio_1', promptText: '旗舰降噪耳机推荐' },
      },
      {
        id: 'cit_plain_redirect',
        url: 'https://www.google.com/url?q=https%3A%2F%2Fwww.rtings.com%2Fheadphones%2Freviews&sa=U',
        domain: 'google.com',
        title: 'RTINGS Headphones Review',
        sourceKind: 'OTHER',
        position: 5,
        createdAt: now,
        observation: { id: 'obs_aio_1', promptText: '旗舰降噪耳机推荐' },
      },
    ];

    const { service } = buildAnalyticsService({
      productLines: [],
      observations,
      citationRows,
    });

    const overview = await runInTenant('tenant_a', () =>
      service.overview('brand_1', { market: 'CN', days: 30 }),
    );
    expect(overview.metrics.totalCitations).toBe(2);
    expect(overview.metrics.ownedCitations).toBe(1);
    expect(overview.metrics.ownedCitationRatePct).toBe(50);
    expect(overview.metrics.topDomains.map((d) => d.domain)).toEqual([
      'rtings.com',
      'soundedge.cn',
    ]);

    const citations = await runInTenant('tenant_a', () =>
      service.listCitations('brand_1', { market: 'CN', days: 30, page: 1, pageSize: 25 }),
    );
    expect(citations.total).toBe(2);
    expect(citations.totalCitations).toBe(2);
    expect(citations.sourceBreakdown).toEqual({
      OWNED: 1,
      COMPETITOR: 0,
      AUTHORITY: 1,
      SOCIAL: 0,
      ECOMMERCE: 0,
      OTHER: 0,
    });
    expect(citations.items.map((item) => item.domain)).not.toContain('google.com');
    expect(citations.items.map((item) => item.domain)).not.toContain(
      'vertexaisearch.cloud.google.com',
    );
  });

  it('returns top1RatePct, top3RatePct, mrrScore across metrics, byEngine, and multi-product-line byProductLine (#443)', async () => {
    const now = new Date();
    const observations = [
      {
        id: 'obs_1',
        brandMarketId: 'bm_cn',
        engine: 'deepseek',
        status: 'SUCCESS',
        collectorKind: 'llm_api',
        promptText: '旗舰降噪耳机推荐',
        answerText: '声界旗舰Pro 排名第一。',
        brandMentioned: true,
        brandPosition: 1,
        brandSentiment: 'positive',
        competitorHits: [],
        checkedAt: now,
        createdAt: now,
        citations: [],
        run: { productLineId: 'pl_a' },
      },
      {
        id: 'obs_2',
        brandMarketId: 'bm_cn',
        engine: 'deepseek',
        status: 'SUCCESS',
        collectorKind: 'llm_api',
        promptText: '蓝牙耳机降噪实测',
        answerText: '文中提及声界但未给出名次。',
        brandMentioned: true,
        brandPosition: null,
        brandSentiment: 'neutral',
        competitorHits: [],
        checkedAt: now,
        createdAt: now,
        citations: [],
        run: { productLineId: 'pl_a' },
      },
      {
        id: 'obs_3',
        brandMarketId: 'bm_cn',
        engine: 'doubao',
        status: 'SUCCESS',
        collectorKind: 'llm_api',
        promptText: '开放式运动耳机推荐',
        answerText: '1. 竞品通用 2. 声界开放式运动线',
        brandMentioned: true,
        brandPosition: 2,
        brandSentiment: 'positive',
        competitorHits: [],
        checkedAt: now,
        createdAt: now,
        citations: [],
        run: { productLineId: 'pl_b' },
      },
      {
        id: 'obs_4',
        brandMarketId: 'bm_cn',
        engine: 'doubao',
        status: 'SUCCESS',
        collectorKind: 'llm_api',
        promptText: '跑步耳机横评',
        answerText: '仅推荐竞品通用。',
        brandMentioned: false,
        brandPosition: null,
        brandSentiment: null,
        competitorHits: [],
        checkedAt: now,
        createdAt: now,
        citations: [],
        run: { productLineId: 'pl_b' },
      },
    ];

    const { service } = buildAnalyticsService({
      productLines: [
        { id: 'pl_a', name: '头戴降噪线' },
        { id: 'pl_b', name: '开放式运动线' },
      ],
      observations,
    });

    const overview = await runInTenant('tenant_a', () =>
      service.overview('brand_1', { market: 'CN', days: 30 }),
    );
    // Overall: 4 checks -> #1 (1.0), mentioned no-rank (0.15), #2 (0.5), unmentioned (0) -> MRR = 1.65/4*100 = 41.3
    expect(overview.metrics.avgPosition).toBe(1.5);
    expect(overview.metrics.top1RatePct).toBe(25);
    expect(overview.metrics.top3RatePct).toBe(50);
    expect(overview.metrics.mrrScore).toBe(41.3);

    const deepseek = overview.byEngine?.find((e) => e.engine === 'deepseek');
    const doubao = overview.byEngine?.find((e) => e.engine === 'doubao');
    expect(deepseek).toMatchObject({ top1RatePct: 50, top3RatePct: 50, mrrScore: 57.5 });
    expect(doubao).toMatchObject({ top1RatePct: 0, top3RatePct: 50, mrrScore: 25 });

    // Multi-product-line breakdown present in "All lines" view
    expect(overview.byProductLine).toHaveLength(2);
    expect(overview.byProductLine?.[0]).toMatchObject({
      productLineId: 'pl_a',
      productLineName: '头戴降噪线',
      top1RatePct: 50,
      top3RatePct: 50,
      mrrScore: 57.5,
    });
    expect(overview.byProductLine?.[1]).toMatchObject({
      productLineId: 'pl_b',
      productLineName: '开放式运动线',
      top1RatePct: 0,
      top3RatePct: 50,
      mrrScore: 25,
    });

    // When scoped to a single productLineId, byProductLine is omitted
    const singleLine = await runInTenant('tenant_a', () =>
      service.overview('brand_1', { market: 'CN', days: 30, productLineId: 'pl_a' }),
    );
    expect(singleLine.byProductLine).toBeUndefined();
  });

  it('unwraps historical Protobuf google.com/goto redirects to true domains and separates deduplicated Google Shopping exposure (#450)', async () => {
    const auraBytes = Array.from(
      new TextEncoder().encode('https://auraframes.com/collections/frames'),
    );
    const auraToken = Buffer.from([0x08, 0x01, 0x12, auraBytes.length, ...auraBytes]).toString(
      'base64url',
    );
    const pcBytes = Array.from(
      new TextEncoder().encode('https://pregnantchicken.com/best-digital-photo-frames/'),
    );
    const pcToken = Buffer.from([0x08, 0x01, 0x12, pcBytes.length, ...pcBytes]).toString(
      'base64url',
    );

    const { service } = buildAnalyticsService({
      marketCompetitors: [{ name: 'Aura Frames', domains: ['auraframes.com'] }],
      productLines: [],
      citationRows: [
        // Historical Protobuf goto -> competitor domain (auraframes.com)
        {
          id: 'c_goto_1',
          url: `https://google.com/goto?url=${auraToken}`,
          domain: 'google.com',
          title: 'Aura Digital Frames',
          sourceKind: 'OTHER',
          observation: { id: 'obs_1', promptText: 'best digital photo frame' },
        },
        // Historical Protobuf goto -> third-party review site (pregnantchicken.com)
        {
          id: 'c_goto_2',
          url: `https://www.google.com/goto?url=${pcToken}`,
          domain: 'google.com',
          title: 'Best Digital Photo Frames',
          sourceKind: 'OTHER',
          observation: { id: 'obs_1', promptText: 'best digital photo frame' },
        },
        // Owned citation
        {
          id: 'c_owned_1',
          url: 'https://soundedge.cn/frame-guide',
          domain: 'soundedge.cn',
          title: 'Official Guide',
          sourceKind: 'OWNED',
          observation: { id: 'obs_1', promptText: 'best digital photo frame' },
        },
        // Historical duplicate ibp=oshop shopping cards (3x same productid in obs_1 -> collapsed to 1 exposure)
        {
          id: 'c_shop_1',
          url: 'https://www.google.com/search?q=Aura+Carver&prds=productid:99001,pvt:hg&ibp=oshop',
          domain: 'google.com',
          title: 'Aura Carver 10.1"',
          sourceKind: 'OTHER',
          observation: { id: 'obs_1', promptText: 'best digital photo frame' },
        },
        {
          id: 'c_shop_2',
          url: 'https://www.google.com/search?q=Aura+Carver&prds=productid:99001,pvt:a&ibp=oshop',
          domain: 'google.com',
          title: 'Google',
          sourceKind: 'OTHER',
          observation: { id: 'obs_1', promptText: 'best digital photo frame' },
        },
        {
          id: 'c_shop_3',
          url: 'https://www.google.com/search?q=Aura+Carver&prds=productid:99001,pvt:b&ibp=oshop',
          domain: 'google.com',
          title: 'Google Shopping',
          sourceKind: 'OTHER',
          observation: { id: 'obs_1', promptText: 'best digital photo frame' },
        },
      ],
      observations: [
        // Newly collected observation with Shopping cards stored in rawMetaJson.shoppingCards
        {
          id: 'obs_2',
          promptText: 'digital photo frame for grandparents',
          rawMetaJson: {
            provider: 'dataforseo',
            shoppingCards: [
              {
                productKey: 'productid:99001',
                productId: '99001',
                title: 'Aura Carver 10.1"',
                query: 'Aura Carver',
                url: 'https://www.google.com/search?q=Aura+Carver&prds=productid:99001&ibp=oshop',
                rawAppearances: 2,
              },
              {
                productKey: 'productid:99002',
                productId: '99002',
                title: 'Skylight Frame 10"',
                query: 'Skylight Frame',
                url: 'https://www.google.com/search?q=Skylight+Frame&prds=productid:99002&ibp=oshop',
                rawAppearances: 1,
              },
            ],
          },
        },
      ],
    });

    const res = await runInTenant('tenant_a', () =>
      service.listCitations('brand_1', { market: 'CN', days: 30, page: 1, pageSize: 25 }),
    );

    // Content citations denominator = 3 (owned + unwrapped auraframes.com + unwrapped pregnantchicken.com), ZERO google.com!
    expect(res.totalCitations).toBe(3);
    expect(res.sourceBreakdown).toEqual({
      OWNED: 1,
      COMPETITOR: 1,
      AUTHORITY: 0,
      SOCIAL: 0,
      ECOMMERCE: 0,
      OTHER: 1,
    });
    expect(res.items.map((i) => i.domain).sort()).toEqual([
      'auraframes.com',
      'pregnantchicken.com',
      'soundedge.cn',
    ]);
    expect(res.items.some((i) => i.domain === 'google.com')).toBe(false);

    // Separate Google Shopping Card Exposure dimension:
    // uniqueProducts = 2 (99001 & 99002), dedupedExposures = 3 (obs_1:1 + obs_2:2), rawCardCount = 6 (3+2+1), observationCount = 2
    expect(res.shoppingExposure).toEqual({
      uniqueProducts: 2,
      dedupedExposures: 3,
      rawCardCount: 6,
      observationCount: 2,
      items: [
        expect.objectContaining({
          productId: '99001',
          title: 'Aura Carver 10.1"',
          observationCount: 2,
          rawAppearances: 5,
          questionCount: 2,
        }),
        expect.objectContaining({
          productId: '99002',
          title: 'Skylight Frame 10"',
          observationCount: 1,
          rawAppearances: 1,
          questionCount: 1,
        }),
      ],
    });
  });

  it('classifies sibling product-line competitor subdomains, e-commerce CDNs, and tollbit authority hosts (#458), uses UTC for GLOBAL (#460), and deduplicates cleaned shopping titles while keeping distinct ID prefixes (#453/#461)', async () => {
    const utcEvening = new Date('2026-11-30T23:30:00.000Z'); // UTC 2026-11-30, Shanghai 2026-12-01
    const observations = [
      {
        id: 'obs_g1',
        brandMarketId: 'bm_cn',
        engine: 'chatgpt',
        status: 'SUCCESS',
        collectorKind: 'remote_scraper',
        promptText: 'Best smart calendar 2026',
        answerText: 'SoundEdge Frame is solid.',
        brandMentioned: true,
        brandPosition: 1,
        brandSentiment: 'positive',
        competitorHits: [],
        checkedAt: utcEvening,
        createdAt: utcEvening,
        citations: [],
        run: { productLineId: 'pl_a' },
        rawMetaJson: {
          shoppingCards: [
            {
              productKey: 'productid:111',
              productId: '111',
              title: 'Go to product viewer dialog for this item. Aura Carver 10.1" Digital Frame',
              query: 'Aura Frame',
              url: 'https://www.google.com/search?q=Aura+Frame&prds=productid:111&ibp=oshop',
              rawAppearances: 2,
            },
            {
              productKey: 'cid:222',
              productId: '222',
              title: 'Aura Carver 10.1" Digital Frame',
              query: 'Aura Frame',
              url: 'https://www.google.com/search?q=Aura+Frame&prds=cid:222&ibp=oshop',
              rawAppearances: 1,
            },
            {
              productKey: 'cid:777',
              productId: '777',
              title: 'Distinct Cid Frame',
              query: 'Distinct Cid',
              url: 'https://www.google.com/search?q=Distinct&prds=cid:777&ibp=oshop',
              rawAppearances: 1,
            },
            {
              productKey: 'productid:777',
              productId: '777',
              title: 'Distinct ProductId Frame',
              query: 'Distinct ProductId',
              url: 'https://www.google.com/search?q=Distinct&prds=productid:777&ibp=oshop',
              rawAppearances: 1,
            },
          ],
        },
      },
    ];

    const citationRows = [
      {
        id: 'c_sib',
        url: 'https://us.manage.myskylight.com/calendar',
        domain: 'us.manage.myskylight.com',
        title: 'Skylight Manage',
        sourceKind: 'OTHER',
        position: 1,
        createdAt: utcEvening,
        observation: { id: 'obs_g1', promptText: 'Best smart calendar 2026' },
      },
      {
        id: 'c_cdn',
        url: 'https://m.media-amazon.com/images/I/91abc.jpg',
        domain: 'm.media-amazon.com',
        title: 'Amazon Product',
        sourceKind: 'OTHER',
        position: 2,
        createdAt: utcEvening,
        observation: { id: 'obs_g1', promptText: 'Best smart calendar 2026' },
      },
      {
        id: 'c_tollbit',
        url: 'https://tollbit.forbes.com/sites/tech/2026/calendar',
        domain: 'tollbit.forbes.com',
        title: 'Forbes Tech',
        sourceKind: 'OTHER',
        position: 3,
        createdAt: utcEvening,
        observation: { id: 'obs_g1', promptText: 'Best smart calendar 2026' },
      },
    ];

    const { service } = buildAnalyticsService({
      market: 'GLOBAL',
      productLines: [
        { id: 'pl_a', name: 'Smart Calendar' },
        {
          id: 'pl_b',
          name: 'Digital Frame',
          competitorsJson: {
            GLOBAL: [{ name: 'Skylight', aliases: [], domains: ['myskylight.com'] }],
          },
        },
      ],
      observations,
      citationRows,
    });

    const overview = await runInTenant('tenant_a', () =>
      service.overview('brand_1', {
        market: 'GLOBAL',
        days: 7,
        from: '2026-11-29T00:00:00.000Z',
        to: '2026-12-01T23:59:59.000Z',
        productLineId: 'pl_a',
      }),
    );
    expect(overview.trendTimezone).toBe('UTC');
    const utcDay = overview.trend.find((p) => p.engine === 'all' && p.date === '2026-11-30');
    expect(utcDay?.completedChecks).toBe(1);

    const cites = await runInTenant('tenant_a', () =>
      service.listCitations('brand_1', {
        market: 'GLOBAL',
        days: 7,
        from: '2026-11-29T00:00:00.000Z',
        to: '2026-12-01T23:59:59.000Z',
        productLineId: 'pl_a',
        page: 1,
        pageSize: 25,
      }),
    );

    expect(cites.sourceBreakdown?.COMPETITOR).toBe(1);
    expect(cites.sourceBreakdown?.ECOMMERCE).toBe(1);
    expect(cites.sourceBreakdown?.AUTHORITY).toBe(1);
    expect(cites.items.some((i) => i.domain === 'forbes.com')).toBe(true);

    // 4 raw shopping cards merge Aura Carver (111 + 222) into 1 while keeping distinct cid:777 vs productid:777 -> 3 unique products
    expect(cites.shoppingExposure?.uniqueProducts).toBe(3);
    const aura = cites.shoppingExposure?.items.find(
      (i) => i.title === 'Aura Carver 10.1" Digital Frame',
    );
    expect(aura?.rawAppearances).toBe(3);
    expect(
      cites.shoppingExposure?.items.some((i) => i.title.includes('Go to product viewer')),
    ).toBe(false);
  });

  it('returns observationIds, mentionedChecks, and totalChecks in opportunities().gaps (#477)', async () => {
    const now = new Date();
    const { service } = buildAnalyticsService({
      market: 'GLOBAL',
      productLines: [],
      observations: [
        {
          id: 'obs_gap_miss',
          brandMarketId: 'bm_cn',
          engine: 'chatgpt',
          promptText: 'Best portable monitor for Mac',
          answerText: 'CompA is top pick.',
          brandMentioned: false,
          competitorHits: [{ name: 'CompA', mentioned: true }],
          fanOutQueries: [],
          checkedAt: now,
          createdAt: now,
        },
        {
          id: 'obs_gap_hit',
          brandMarketId: 'bm_cn',
          engine: 'perplexity',
          promptText: 'Best portable monitor for Mac',
          answerText: 'SoundEdge is also mentioned.',
          brandMentioned: true,
          competitorHits: [],
          fanOutQueries: [],
          checkedAt: now,
          createdAt: now,
        },
      ],
    });

    const opps = await runInTenant('tenant_a', () =>
      service.opportunities('brand_1', {
        market: 'GLOBAL',
        days: 30,
        limit: 20,
      }),
    );

    expect(opps.gaps).toHaveLength(1);
    expect(opps.gaps[0]).toMatchObject({
      promptText: 'Best portable monitor for Mac',
      observationCount: 1,
      mentionedChecks: 1,
      totalChecks: 2,
      observationIds: ['obs_gap_miss', 'obs_gap_hit'],
    });
  });

  it('merges cross-productid Google Shopping cards across merchant suffixes and filters off-topic fanOutQueries (#479)', async () => {
    const now = new Date();
    const { service } = buildAnalyticsService({
      market: 'GLOBAL',
      marketCompetitors: [],
      productLines: [],
      citationRows: [],
      observations: [
        {
          id: 'obs_shop_1',
          brandMarketId: 'bm_cn',
          engine: 'chatgpt',
          promptText: 'best portable monitor for laptop travel',
          answerText: 'MobilePixels portable monitor overview.',
          brandMentioned: true,
          competitorHits: [],
          fanOutQueries: [
            'monitor',
            'best portable monitor for laptop travel review',
            'best portable monitor for laptop travel reviews',
            '240hz gaming esports monitor 1ms',
          ],
          checkedAt: now,
          createdAt: now,
          rawMetaJson: {
            provider: 'dataforseo',
            shoppingCards: [
              {
                productKey: 'productid:101',
                productId: '101',
                title: 'MobilePixels 15.6" Portable Monitor - Amazon',
                query: 'MobilePixels',
                url: 'https://www.google.com/search?q=MP&prds=productid:101&ibp=oshop',
                rawAppearances: 2,
              },
              {
                productKey: 'productid:102',
                productId: '102',
                title: 'MobilePixels 15.6 Portable Monitor | Best Buy',
                query: 'MobilePixels',
                url: 'https://www.google.com/search?q=MP&prds=productid:102&ibp=oshop',
                rawAppearances: 1,
              },
            ],
          },
        },
        {
          id: 'obs_shop_2',
          brandMarketId: 'bm_cn',
          engine: 'perplexity',
          promptText: 'best portable monitor for laptop travel',
          answerText: 'Alternative travel monitors like CompA exist.',
          brandMentioned: false,
          competitorHits: [{ name: 'CompA', mentioned: true }],
          fanOutQueries: ['unrelated coffee grinder review'],
          checkedAt: now,
          createdAt: now,
          rawMetaJson: {
            provider: 'dataforseo',
          },
        },
      ],
    });

    const citationsRes = await runInTenant('tenant_a', () =>
      service.listCitations('brand_1', { market: 'GLOBAL', days: 30, page: 1, pageSize: 25 }),
    );
    expect(citationsRes.shoppingExposure).toMatchObject({
      uniqueProducts: 1,
      dedupedExposures: 1,
      rawCardCount: 3,
      observationCount: 1,
    });

    const opps = await runInTenant('tenant_a', () =>
      service.opportunities('brand_1', { market: 'GLOBAL', days: 30, limit: 20 }),
    );
    expect(opps.fanOutQueries.map((item) => item.query)).toHaveLength(1);
    expect(opps.fanOutQueries[0]?.query).toContain(
      'best portable monitor for laptop travel review',
    );
  });
});
