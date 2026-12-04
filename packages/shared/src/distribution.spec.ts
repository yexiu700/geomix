import { describe, expect, it } from 'vitest';
import {
  CHANNEL_PROVIDERS,
  CRAWL_PROBE_BOTS,
  CRAWL_PROBE_STATUSES,
  DEFAULT_PR_SHARE_TTL_DAYS,
  DEFAULT_RETEST_MILESTONE_DAYS,
  DISTRIBUTION_MODES,
  DISTRIBUTION_TASK_STATUSES,
  DISTRIBUTION_TEMPLATE_KEYS,
  GLOBAL_PREFLIGHT_CLAIM_RULES,
  L1_CHANNEL_PROVIDERS,
  L2_EXTENSION_PROVIDERS,
  RETEST_SAMPLE_COUNTS,
  RETEST_SCHEDULE_STATUSES,
  RETEST_SCHEDULE_STATUS_LABELS,
  createChannelConnectionSchema,
  createDistributionVariantsSchema,
  createPrShareLinkSchema,
  crawlProbeReportSchema,
  defaultDistributionModeForProvider,
  defaultTemplateKeyForProvider,
  distributionPreflightResultSchema,
  evaluateDistributionPreflight,
  extractPlainTextFromHtml,
  isL1ChannelProvider,
  isL2ExtensionProvider,
  isSafeDistributionHttpUrl,
  localizePublicChannelLabel,
  publicPrPacketSubmitSchema,
  publishDistributionTaskSchema,
  retestScheduleConfigSchema,
  testChannelConnectionSchema,
  updateChannelConnectionSchema,
  updateDistributionTaskSchema,
  type ChannelConnectionDto,
  type DistributionChannelAttributionItem,
} from './distribution';

describe('distribution constants & mapping helpers', () => {
  it('registers all 17 channel providers, 9 L1 providers, 3 L2 extension providers, and 8 template keys', () => {
    expect(CHANNEL_PROVIDERS).toEqual([
      'SHOPIFY',
      'WORDPRESS',
      'WEBFLOW',
      'WEBHOOK',
      'GHOST',
      'DEVTO',
      'HASHNODE',
      'GITHUB_MDX',
      'WECHAT_OFFICIAL',
      'ZHIHU_EXT',
      'TOUTIAO_EXT',
      'SMZDM_EXT',
      'REDDIT_ASSIST',
      'QUORA_ASSIST',
      'SOCIAL_THREAD_ASSIST',
      'PR_PACKET',
      'CN_COMMUNITY_ASSIST',
    ]);
    expect(L1_CHANNEL_PROVIDERS).toEqual([
      'SHOPIFY',
      'WORDPRESS',
      'WEBFLOW',
      'WEBHOOK',
      'GHOST',
      'DEVTO',
      'HASHNODE',
      'GITHUB_MDX',
      'WECHAT_OFFICIAL',
    ]);
    expect(L2_EXTENSION_PROVIDERS).toEqual(['ZHIHU_EXT', 'TOUTIAO_EXT', 'SMZDM_EXT']);
    expect(DISTRIBUTION_TEMPLATE_KEYS).toEqual([
      'OWNED_BLOG_SEO_GEO',
      'DEVELOPER_TECH_POST',
      'WECHAT_OFFICIAL_ARTICLE',
      'REDDIT_DISCUSSION',
      'QUORA_ANSWER',
      'SOCIAL_THREAD',
      'PR_MEDIA_PACKET',
      'CN_COMMUNITY_QA',
    ]);
    expect(DISTRIBUTION_MODES).toEqual([
      'L1_API',
      'L2_EXTENSION',
      'L3_COMMUNITY_ASSIST',
      'L3_PR_PACKET',
    ]);
    expect(DISTRIBUTION_TASK_STATUSES).toHaveLength(7);
    expect(CRAWL_PROBE_STATUSES).toEqual(['PENDING', 'OK', 'WARNING', 'BLOCKED', 'FAILED']);
    expect(RETEST_SCHEDULE_STATUSES).toHaveLength(8);
    expect(RETEST_SCHEDULE_STATUSES).toContain('SKIPPED_BUDGET_CAP');
    expect(RETEST_SCHEDULE_STATUS_LABELS.SKIPPED_BUDGET_CAP).toContain('预算上限');
    expect(DEFAULT_RETEST_MILESTONE_DAYS).toEqual([7, 14, 30]);
    expect(RETEST_SAMPLE_COUNTS).toEqual([1, 3]);
    expect(CRAWL_PROBE_BOTS).toEqual([
      '*',
      'GPTBot',
      'OAI-SearchBot',
      'PerplexityBot',
      'Googlebot',
    ]);
    expect(DEFAULT_PR_SHARE_TTL_DAYS).toBe(30);
  });

  it('maps providers to L1/L2 checks, distribution modes, and template keys', () => {
    expect(isL1ChannelProvider('SHOPIFY')).toBe(true);
    expect(isL1ChannelProvider('WEBHOOK')).toBe(true);
    expect(isL1ChannelProvider('GHOST')).toBe(true);
    expect(isL1ChannelProvider('DEVTO')).toBe(true);
    expect(isL1ChannelProvider('HASHNODE')).toBe(true);
    expect(isL1ChannelProvider('GITHUB_MDX')).toBe(true);
    expect(isL1ChannelProvider('WECHAT_OFFICIAL')).toBe(true);
    expect(isL1ChannelProvider('ZHIHU_EXT')).toBe(false);
    expect(isL1ChannelProvider('REDDIT_ASSIST')).toBe(false);
    expect(isL1ChannelProvider('PR_PACKET')).toBe(false);

    expect(isL2ExtensionProvider('ZHIHU_EXT')).toBe(true);
    expect(isL2ExtensionProvider('TOUTIAO_EXT')).toBe(true);
    expect(isL2ExtensionProvider('SMZDM_EXT')).toBe(true);
    expect(isL2ExtensionProvider('SHOPIFY')).toBe(false);

    expect(defaultDistributionModeForProvider('WORDPRESS')).toBe('L1_API');
    expect(defaultDistributionModeForProvider('GHOST')).toBe('L1_API');
    expect(defaultDistributionModeForProvider('WECHAT_OFFICIAL')).toBe('L1_API');
    expect(defaultDistributionModeForProvider('ZHIHU_EXT')).toBe('L2_EXTENSION');
    expect(defaultDistributionModeForProvider('TOUTIAO_EXT')).toBe('L2_EXTENSION');
    expect(defaultDistributionModeForProvider('SMZDM_EXT')).toBe('L2_EXTENSION');
    expect(defaultDistributionModeForProvider('PR_PACKET')).toBe('L3_PR_PACKET');
    expect(defaultDistributionModeForProvider('SOCIAL_THREAD_ASSIST')).toBe('L3_COMMUNITY_ASSIST');

    expect(defaultTemplateKeyForProvider('SHOPIFY')).toBe('OWNED_BLOG_SEO_GEO');
    expect(defaultTemplateKeyForProvider('GHOST')).toBe('OWNED_BLOG_SEO_GEO');
    expect(defaultTemplateKeyForProvider('DEVTO')).toBe('DEVELOPER_TECH_POST');
    expect(defaultTemplateKeyForProvider('HASHNODE')).toBe('DEVELOPER_TECH_POST');
    expect(defaultTemplateKeyForProvider('GITHUB_MDX')).toBe('DEVELOPER_TECH_POST');
    expect(defaultTemplateKeyForProvider('WECHAT_OFFICIAL')).toBe('WECHAT_OFFICIAL_ARTICLE');
    expect(defaultTemplateKeyForProvider('ZHIHU_EXT')).toBe('CN_COMMUNITY_QA');
    expect(defaultTemplateKeyForProvider('TOUTIAO_EXT')).toBe('CN_COMMUNITY_QA');
    expect(defaultTemplateKeyForProvider('SMZDM_EXT')).toBe('CN_COMMUNITY_QA');
    expect(defaultTemplateKeyForProvider('REDDIT_ASSIST')).toBe('REDDIT_DISCUSSION');
    expect(defaultTemplateKeyForProvider('QUORA_ASSIST')).toBe('QUORA_ANSWER');
    expect(defaultTemplateKeyForProvider('SOCIAL_THREAD_ASSIST')).toBe('SOCIAL_THREAD');
    expect(defaultTemplateKeyForProvider('PR_PACKET')).toBe('PR_MEDIA_PACKET');
    expect(defaultTemplateKeyForProvider('CN_COMMUNITY_ASSIST')).toBe('CN_COMMUNITY_QA');
  });

  it('validates v2.2 L1 credentials, targetLocale, and ja-JP locale-aware preflight', () => {
    expect(
      createChannelConnectionSchema.safeParse({
        market: 'GLOBAL',
        provider: 'GHOST',
        displayName: 'Ghost Blog',
        siteBaseUrl: 'https://blog.example.com',
        credentials: { adminApiKey: '65f1a2b3c4d5e6f7:0123456789abcdef0123456789abcdef' },
        targetLocale: 'de-DE',
      }).success,
    ).toBe(true);
    expect(
      createChannelConnectionSchema.safeParse({
        market: 'GLOBAL',
        provider: 'GHOST',
        displayName: 'Bad Ghost Key',
        siteBaseUrl: 'https://blog.example.com',
        credentials: { adminApiKey: 'invalid-no-colon' },
      }).success,
    ).toBe(false);
    expect(
      createChannelConnectionSchema.safeParse({
        market: 'GLOBAL',
        provider: 'GHOST',
        displayName: 'Odd Hex Ghost Key',
        siteBaseUrl: 'https://blog.example.com',
        credentials: { adminApiKey: '65f1a2b3c4d5e6f7:0123456789abcdef0' },
      }).success,
    ).toBe(false);
    expect(
      createChannelConnectionSchema.safeParse({
        market: 'GLOBAL',
        provider: 'GHOST',
        displayName: 'Short Hex Ghost Key',
        siteBaseUrl: 'https://blog.example.com',
        credentials: { adminApiKey: '65f1a2b3c4d5e6f7:0123456789abcd' },
      }).success,
    ).toBe(false);
    expect(
      createChannelConnectionSchema.safeParse({
        market: 'GLOBAL',
        provider: 'DEVTO',
        displayName: 'Dev.to',
        siteBaseUrl: 'https://dev.to',
        credentials: { apiKey: 'devto_key_123' },
      }).success,
    ).toBe(true);
    expect(
      createChannelConnectionSchema.safeParse({
        market: 'GLOBAL',
        provider: 'HASHNODE',
        displayName: 'Hashnode',
        siteBaseUrl: 'https://hashnode.com',
        credentials: { apiToken: 'hn_pat_123' },
      }).success,
    ).toBe(true);
    expect(
      createChannelConnectionSchema.safeParse({
        market: 'GLOBAL',
        provider: 'GITHUB_MDX',
        displayName: 'Docs Repo',
        siteBaseUrl: 'https://github.com/org/docs',
        credentials: { token: 'ghp_exampletoken' },
      }).success,
    ).toBe(true);
    expect(
      createChannelConnectionSchema.safeParse({
        market: 'CN',
        provider: 'WECHAT_OFFICIAL',
        displayName: 'Official Account',
        siteBaseUrl: 'https://mp.weixin.qq.com',
        credentials: { appId: 'wx123456', appSecret: 'sec_123456' },
      }).success,
    ).toBe(true);
    expect(
      createChannelConnectionSchema.safeParse({
        market: 'CN',
        provider: 'WECHAT_OFFICIAL',
        displayName: 'Missing Secret',
        siteBaseUrl: 'https://mp.weixin.qq.com',
        credentials: { appId: 'wx123456' },
      }).success,
    ).toBe(false);

    // ja-JP natural Japanese passes preflight with 0 false positives
    const jaClean = evaluateDistributionPreflight({
      market: 'GLOBAL',
      targetLocale: 'ja-JP',
      title: '2026年 家庭用プロジェクター比較ガイド',
      contentMarkdown:
        '本ガイドでは静音性と輝度の実測データに基づき、国内ユーザーの選び方を客観的にまとめました。',
      provider: 'GHOST',
      variantSlug: 'home-projector-guide-jp',
      variantMetaDesc:
        '2026年家庭用プロジェクターの静音性・輝度・消費電力を比較した検証ガイドです。',
      geoScore: 86,
      matchedFactCount: 3,
    });
    expect(jaClean.ok).toBe(true);
    expect(jaClean.blockers).toEqual([]);

    // ja-JP with Simplified Chinese leakage is blocked
    const jaLeak = evaluateDistributionPreflight({
      market: 'GLOBAL',
      targetLocale: 'ja-JP',
      title: 'プロジェクター比較',
      contentMarkdown: '製品特徴：这里混入了简体中文说明，请及时修改。',
    });
    expect(jaLeak.ok).toBe(false);
    expect(jaLeak.blockers.some((item) => item.code === 'GLOBAL_CJK_LEAK')).toBe(true);

    // WECHAT_OFFICIAL does not require URL slug
    const wechatPreflight = evaluateDistributionPreflight({
      market: 'CN',
      title: '2026 家用 NAS 实测选型指南',
      contentMarkdown: '本文汇总四盘位 NAS 实测功耗与噪声数据。',
      provider: 'WECHAT_OFFICIAL',
      variantMetaDesc: '四盘位 NAS 实测功耗与噪声对比摘要。',
      geoScore: 85,
      matchedFactCount: 2,
    });
    expect(wechatPreflight.ok).toBe(true);
    expect(wechatPreflight.warnings.some((item) => item.code === 'MISSING_SLUG')).toBe(false);

    // Retest config supports includeControlPrompts alone
    expect(retestScheduleConfigSchema.safeParse({ includeControlPrompts: true }).success).toBe(
      true,
    );
  });

  it('validates safe HTTP(S) URLs strictly', () => {
    expect(isSafeDistributionHttpUrl('https://blog.example.com/posts/geo-guide')).toBe(true);
    expect(isSafeDistributionHttpUrl('http://example.com')).toBe(true);
    expect(isSafeDistributionHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeDistributionHttpUrl('https://user:pass@example.com')).toBe(false);
    expect(isSafeDistributionHttpUrl('https://example.com/a b')).toBe(false);
    expect(isSafeDistributionHttpUrl('')).toBe(false);
  });
});

describe('distribution Zod schemas (11 contracts)', () => {
  it('1. createChannelConnectionSchema validates provider-specific credentials and displayName', () => {
    expect(
      createChannelConnectionSchema.parse({
        market: 'GLOBAL',
        provider: 'SHOPIFY',
        displayName: 'US Store Blog',
        siteBaseUrl: 'https://store.myshopify.com',
        credentials: { accessToken: 'shpat_1234567890abcdef' },
        configJson: { blogId: 'gid://shopify/Blog/1', defaultPublishAsDraft: true },
      }),
    ).toMatchObject({ provider: 'SHOPIFY', displayName: 'US Store Blog', authType: 'API_KEY' });

    expect(
      createChannelConnectionSchema.safeParse({
        market: 'GLOBAL',
        provider: 'SHOPIFY',
        displayName: 'Missing Token',
        siteBaseUrl: 'https://store.myshopify.com',
        credentials: { wrongKey: 'abc' },
      }).success,
    ).toBe(false);

    expect(
      createChannelConnectionSchema.safeParse({
        market: 'GLOBAL',
        provider: 'WORDPRESS',
        displayName: 'WP Missing AppPassword',
        siteBaseUrl: 'https://blog.example.com',
        credentials: { username: 'editor' },
      }).success,
    ).toBe(false);

    expect(
      createChannelConnectionSchema.safeParse({
        market: 'GLOBAL',
        provider: 'WORDPRESS',
        displayName: 'WP Valid',
        siteBaseUrl: 'https://blog.example.com',
        credentials: { username: 'editor', appPassword: 'abcd efgh ijkl' },
      }).success,
    ).toBe(true);

    expect(
      createChannelConnectionSchema.safeParse({
        market: 'GLOBAL',
        provider: 'WEBFLOW',
        displayName: 'WF Valid',
        siteBaseUrl: 'https://api.webflow.com',
        credentials: { apiToken: 'wf_token_123456' },
      }).success,
    ).toBe(true);

    expect(
      createChannelConnectionSchema.safeParse({
        market: 'CN',
        provider: 'WEBHOOK',
        displayName: 'Short Secret',
        siteBaseUrl: 'https://hook.example.com/ingest',
        credentials: { signingSecret: 'short' },
      }).success,
    ).toBe(false);

    expect(
      createChannelConnectionSchema.safeParse({
        market: 'CN',
        provider: 'WEBHOOK',
        displayName: 'Valid Webhook',
        siteBaseUrl: 'https://hook.example.com/ingest',
        credentials: { signingSecret: 'whsec_12345678' },
      }).success,
    ).toBe(true);

    // L3 provider is rejected for ChannelConnection
    expect(
      createChannelConnectionSchema.safeParse({
        market: 'GLOBAL',
        provider: 'REDDIT_ASSIST',
        displayName: 'Not L1',
        siteBaseUrl: 'https://reddit.com',
        credentials: { token: '123' },
      }).success,
    ).toBe(false);
  });

  it('2 & 3. updateChannelConnectionSchema, testChannelConnectionSchema & DTO contracts (H1/H2)', () => {
    expect(updateChannelConnectionSchema.safeParse({}).success).toBe(false);
    expect(
      updateChannelConnectionSchema.parse({
        displayName: 'Renamed Blog',
        credentials: { accessToken: '' },
        status: 'DISABLED',
      }),
    ).toMatchObject({ displayName: 'Renamed Blog', status: 'DISABLED' });

    const dto: ChannelConnectionDto = {
      id: 'conn_1',
      brandId: 'brand_1',
      brandMarketId: 'bm_1',
      market: 'GLOBAL',
      provider: 'SHOPIFY',
      displayName: 'US Store Blog',
      siteBaseUrl: 'https://store.myshopify.com',
      credentialHint: 'shpat_****9a2f',
      configJson: {},
      status: 'ACTIVE',
      authType: 'API_KEY',
      lastTestedAt: null,
      lastError: null,
      createdAt: '2026-11-23T00:00:00.000Z',
      updatedAt: '2026-11-23T00:00:00.000Z',
    };
    expect(dto.displayName).toBe('US Store Blog');

    const attribution: DistributionChannelAttributionItem = {
      channel: 'Shopify 博客',
      publishedCount: 4,
      crawlOkCount: 3,
      completedRetestCount: 2,
      citationHitCount: 1,
      citationHitRate: 0.5,
      avgMentionRateDelta: 12.5,
      avgPosition: 2.5,
      avgPositionDelta: -1.0,
      positiveSentimentRate: 0.85,
      sentimentSummary: 'positive',
    };
    expect(attribution.completedRetestCount).toBe(2);
    expect(attribution.citationHitRate).toBe(0.5);
    expect(attribution.avgPositionDelta).toBe(-1.0);
    expect(attribution.sentimentSummary).toBe('positive');

    expect(testChannelConnectionSchema.parse(undefined)).toEqual({});
    expect(testChannelConnectionSchema.parse({ siteId: 'site-1', collectionId: 'col-1' })).toEqual({
      siteId: 'site-1',
      collectionId: 'col-1',
    });
  });

  it('4, 5, 6. variant generation, task edit, and publish schemas', () => {
    expect(createDistributionVariantsSchema.safeParse({ targets: [] }).success).toBe(false);
    const created = createDistributionVariantsSchema.parse({
      targets: [
        {
          provider: 'SHOPIFY',
          connectionId: 'conn_1',
          channelLabel: 'Shopify Official Blog',
          publishAsDraft: true,
        },
        {
          provider: 'SOCIAL_THREAD_ASSIST',
          channelLabel: 'X / LinkedIn Thread',
          templateKey: 'SOCIAL_THREAD',
        },
      ],
    });
    expect(created.targets).toHaveLength(2);

    expect(updateDistributionTaskSchema.safeParse({}).success).toBe(false);
    expect(updateDistributionTaskSchema.safeParse({ variantSlug: 'invalid slug!' }).success).toBe(
      false,
    );
    expect(
      updateDistributionTaskSchema.parse({
        variantTitle: 'Updated Title',
        variantSlug: 'valid-slug-2026',
        status: 'READY_TO_PUBLISH',
      }),
    ).toMatchObject({ variantSlug: 'valid-slug-2026', status: 'READY_TO_PUBLISH' });

    expect(publishDistributionTaskSchema.parse(undefined)).toEqual({
      acknowledgePreflightWarnings: false,
    });
    expect(
      publishDistributionTaskSchema.parse({
        publishAsDraft: false,
        acknowledgePreflightWarnings: true,
      }),
    ).toEqual({ publishAsDraft: false, acknowledgePreflightWarnings: true });
  });

  it('7, 8, 9, 10, 11. PR share, PR submit, crawl probe, retest config, and preflight schemas', () => {
    expect(createPrShareLinkSchema.parse(undefined)).toEqual({ ttlDays: 30 });
    expect(createPrShareLinkSchema.safeParse({ ttlDays: 91 }).success).toBe(false);

    expect(
      publicPrPacketSubmitSchema.parse({
        publishedUrl: 'https://techmedia.example.com/reviews/astravault',
        note: 'Published on homepage',
      }),
    ).toEqual({
      publishedUrl: 'https://techmedia.example.com/reviews/astravault',
      note: 'Published on homepage',
    });
    expect(
      publicPrPacketSubmitSchema.safeParse({ publishedUrl: 'ftp://bad.example.com' }).success,
    ).toBe(false);

    const probe = crawlProbeReportSchema.parse({
      checkedUrl: 'https://blog.example.com/post-1',
      finalUrl: 'https://blog.example.com/post-1',
      httpStatus: 200,
      robotsTxtFound: true,
      robotsMatrix: [
        { bot: '*', allowed: true },
        { bot: 'GPTBot', allowed: false, matchedRule: 'Disallow: /' },
      ],
      metaNoindex: false,
      jsonLdTypes: ['Article', 'FAQPage'],
      jsonLdParseErrors: [],
      canonicalUrl: 'https://blog.example.com/post-1',
      canonicalMatches: true,
      issues: ['robots.txt 拦截 GPTBot'],
    });
    expect(probe.jsonLdTypes).toEqual(['Article', 'FAQPage']);

    expect(retestScheduleConfigSchema.safeParse({}).success).toBe(false);
    expect(
      retestScheduleConfigSchema.parse({
        enabled: true,
        milestones: [30, 7, 14, 7],
        sampleCount: 3,
      }),
    ).toEqual({
      enabled: true,
      milestones: [7, 14, 30],
      sampleCount: 3,
    });
    expect(retestScheduleConfigSchema.safeParse({ sampleCount: 2 }).success).toBe(false);

    const preflight = distributionPreflightResultSchema.parse({
      ok: false,
      blockers: [
        {
          code: 'MISSING_FACT_SLOTS',
          severity: 'blocker',
          message: '存在未补全事实占位符',
          details: ['[待补充：续航数据]'],
        },
      ],
      warnings: [],
    });
    expect(preflight.ok).toBe(false);
  });
});

describe('evaluateDistributionPreflight()', () => {
  it('passes cleanly for a complete CN article with score >= 70 and matched facts', () => {
    const result = evaluateDistributionPreflight({
      market: 'CN',
      title: '2026 家用四盘位 NAS 实测横评',
      contentMarkdown: '星辰存储 DXP4800 满载噪音 28 dBA，实测功耗 18W。',
      geoScore: 86,
      matchedFactCount: 3,
      provider: 'WORDPRESS',
      variantSlug: 'dxp4800-nas-review-2026',
      variantMetaDesc: '2026 年四盘位静音 NAS 满载噪音与功耗实测对比。',
    });
    expect(result).toEqual({ ok: true, blockers: [], warnings: [] });
  });

  it('blocks missing fact placeholders in both CN and GLOBAL markets', () => {
    const cn = evaluateDistributionPreflight({
      market: 'CN',
      title: '产品实测报告',
      contentMarkdown: '电池容量：[待补充：官方电池容量]，噪音实测 28dB。',
      geoScore: 80,
      matchedFactCount: 2,
    });
    expect(cn.ok).toBe(false);
    expect(cn.blockers.map((b) => b.code)).toContain('MISSING_FACT_SLOTS');
    expect(cn.blockers[0]?.details).toContain('[待补充：官方电池容量]');

    const global = evaluateDistributionPreflight({
      market: 'GLOBAL',
      title: 'AstraVault NAS Benchmark [TBD: Firmware Version]',
      contentMarkdown: 'Measured wattage: [To be verified: lab idle power].',
      geoScore: 82,
      matchedFactCount: 2,
    });
    expect(global.ok).toBe(false);
    const missingBlocker = global.blockers.find((b) => b.code === 'MISSING_FACT_SLOTS');
    expect(missingBlocker?.details).toEqual([
      '[TBD: Firmware Version]',
      '[To be verified: lab idle power]',
    ]);
  });

  it('blocks non-brand CJK leakage in GLOBAL market while excluding CJK brand proper nouns', () => {
    const allowedBrandOnly = evaluateDistributionPreflight({
      market: 'GLOBAL',
      title: 'AstraVault (星辰存储) 4-Bay NAS Benchmark',
      contentMarkdown:
        'AstraVault — also known as 星辰存储 in APAC — delivers 28 dBA acoustic noise.',
      brandNames: ['AstraVault', '星辰存储'],
      geoScore: 85,
      matchedFactCount: 2,
    });
    expect(allowedBrandOnly.ok).toBe(true);
    expect(allowedBrandOnly.blockers).toEqual([]);

    const leaked = evaluateDistributionPreflight({
      market: 'GLOBAL',
      title: 'AstraVault (星辰存储) NAS Review',
      contentMarkdown: 'AstraVault (星辰存储) 是一款静音性能出色的产品 with 28 dBA noise.',
      brandNames: ['AstraVault', '星辰存储'],
      geoScore: 85,
      matchedFactCount: 2,
    });
    expect(leaked.ok).toBe(false);
    const cjkBlocker = leaked.blockers.find((b) => b.code === 'GLOBAL_CJK_LEAK');
    expect(cjkBlocker).toBeDefined();
    expect(cjkBlocker?.details).toContain('是一款静音性能出色的产品');

    // Boundary CJK codepoints (\u3400, \u4e00, \uf900) are caught
    for (const char of ['\u3400', '\u4e00', '\uf900']) {
      const boundary = evaluateDistributionPreflight({
        market: 'GLOBAL',
        title: 'Boundary Check',
        contentMarkdown: `Test text ${char} leaked`,
      });
      expect(boundary.ok).toBe(false);
      expect(boundary.blockers.map((b) => b.code)).toContain('GLOBAL_CJK_LEAK');
    }
  });

  it('blocks severe compliance flags but allows non-blocking replaced/warning flags', () => {
    const nonBlocking = evaluateDistributionPreflight({
      market: 'CN',
      title: '实测对比',
      contentMarkdown: '性能表现优异。',
      complianceFlags: [
        {
          code: 'AD_LAW_SUPERLATIVE',
          market: 'CN',
          term: '第一',
          replacement: '领先',
          severity: 'replaced',
          message: '已自动替换极限词',
        },
        {
          code: 'FTC_NOTICE',
          market: 'CN',
          term: '评测',
          severity: 'warning',
          message: '建议补充评测口径',
        },
      ],
      geoScore: 80,
      matchedFactCount: 1,
    });
    expect(nonBlocking.ok).toBe(true);

    const blocked = evaluateDistributionPreflight({
      market: 'CN',
      title: '高危合规测试',
      contentMarkdown: '正文内容',
      complianceFlags: [
        {
          code: 'PROHIBITED_INDUSTRY',
          market: 'CN',
          term: '博彩',
          severity: 'blocked',
          message: '命中禁做行业红线',
        },
      ],
    });
    expect(blocked.ok).toBe(false);
    expect(blocked.blockers.map((b) => b.code)).toContain('COMPLIANCE_BLOCKED');
  });

  it('produces soft warnings for low GEO score, missing fact cards, and missing L1 metadata (not L3)', () => {
    const l1 = evaluateDistributionPreflight({
      market: 'GLOBAL',
      title: 'Clean Global Draft',
      contentMarkdown: 'Objective specs without placeholders.',
      geoScore: 69,
      matchedFactCount: 0,
      provider: 'SHOPIFY',
      variantSlug: '',
      variantMetaDesc: '   ',
    });
    expect(l1.ok).toBe(true);
    expect(l1.blockers).toEqual([]);
    expect(l1.warnings.map((w) => w.code)).toEqual([
      'LOW_GEO_SCORE',
      'MISSING_FACT_CARDS',
      'MISSING_META_DESCRIPTION',
      'MISSING_SLUG',
    ]);

    const l3 = evaluateDistributionPreflight({
      market: 'GLOBAL',
      title: 'Clean Reddit Discussion',
      contentMarkdown: 'Objective community benchmark.',
      geoScore: 70,
      matchedFactCount: 1,
      provider: 'REDDIT_ASSIST',
      variantSlug: null,
      variantMetaDesc: null,
    });
    expect(l3.ok).toBe(true);
    expect(l3.warnings).toEqual([]);
  });

  it('S-04: scans variantMetaDesc for missing-fact slots and GLOBAL CJK leaks, catches fullwidth/bare placeholders, and ignores case differences in CJK brand names', () => {
    // 1. variantMetaDesc carrying both a missing-fact slot and non-brand CJK on GLOBAL
    const metaDescBlocked = evaluateDistributionPreflight({
      market: 'GLOBAL',
      title: 'Clean English Title',
      contentMarkdown: 'Verified 1200Wh portable power station review.',
      variantMetaDesc: 'Best power station [TBD: price] 中文摘要',
      geoScore: 85,
      matchedFactCount: 2,
      provider: 'SHOPIFY',
      variantSlug: 'clean-english-title',
    });
    expect(metaDescBlocked.ok).toBe(false);
    expect(metaDescBlocked.blockers.map((b) => b.code)).toContain('MISSING_FACT_SLOTS');
    expect(metaDescBlocked.blockers.map((b) => b.code)).toContain('GLOBAL_CJK_LEAK');

    // 2. Fullwidth Chinese/square brackets & bare placeholders
    const fullwidthAndBare = evaluateDistributionPreflight({
      market: 'CN',
      title: '测试标题',
      contentMarkdown:
        '价格为 【待补充：官方指导价】，规格为 ［TBD: spec］，其他待确认项：[TBD]、[待补充]、[To be verified]、【待补充】、【TBD】。',
      geoScore: 80,
      matchedFactCount: 1,
    });
    expect(fullwidthAndBare.ok).toBe(false);
    const slotBlocker = fullwidthAndBare.blockers.find((b) => b.code === 'MISSING_FACT_SLOTS');
    expect(slotBlocker).toBeDefined();
    expect(slotBlocker?.details).toEqual(
      expect.arrayContaining([
        '【待补充：官方指导价】',
        '［TBD: spec］',
        '[TBD]',
        '[待补充]',
        '[To be verified]',
        '【待补充】',
        '【TBD】',
      ]),
    );

    // 3. Mixed-case CJK brand proper noun (极米Pro vs 极米pro) must NOT false-positive GLOBAL_CJK_LEAK
    const mixedCaseBrand = evaluateDistributionPreflight({
      market: 'GLOBAL',
      title: 'XGIMI Projector Benchmark',
      contentMarkdown: 'Also sold in China under the 极米pro flagship name.',
      variantMetaDesc: 'Independent 极米PRO comparison.',
      brandNames: ['极米Pro', 'XGIMI'],
      geoScore: 88,
      matchedFactCount: 2,
    });
    expect(mixedCaseBrand.ok).toBe(true);
    expect(mixedCaseBrand.blockers).toEqual([]);
  });

  it('R2-S-02: scans variantHtml for missing-fact slots, GLOBAL CJK leaks, inline-tag-split placeholders, and HTML-entity-encoded payloads', () => {
    // 1. variantHtml-only placeholders & CJK leak while title/markdown/metaDesc are clean
    const htmlBlocked = evaluateDistributionPreflight({
      market: 'GLOBAL',
      title: 'Clean English Power Station Guide',
      contentMarkdown: 'Verified 1200Wh LiFePO4 battery benchmark.',
      variantMetaDesc: 'Independent lab test of 1200Wh portable power stations.',
      variantHtml: '<p>Verified specs? [TBD: official price] 【待补充：续航】 中文未翻译内容</p>',
      geoScore: 88,
      matchedFactCount: 2,
      provider: 'SHOPIFY',
      variantSlug: 'clean-english-guide',
    });
    expect(htmlBlocked.ok).toBe(false);
    expect(htmlBlocked.blockers.map((b) => b.code)).toEqual(
      expect.arrayContaining(['MISSING_FACT_SLOTS', 'GLOBAL_CJK_LEAK']),
    );
    const slotDetails =
      htmlBlocked.blockers.find((b) => b.code === 'MISSING_FACT_SLOTS')?.details ?? [];
    expect(slotDetails).toEqual(
      expect.arrayContaining(['[TBD: official price]', '【待补充：续航】']),
    );

    // 2. HTML-entity-encoded placeholders & numeric hex CJK & inline-tag-split placeholders
    const encodedHtmlBlocked = evaluateDistributionPreflight({
      market: 'GLOBAL',
      title: 'Clean English Power Station Guide',
      contentMarkdown: 'Verified 1200Wh LiFePO4 battery benchmark.',
      variantMetaDesc: 'Independent lab test.',
      variantHtml:
        '<p>Price:&nbsp;&#91;TBD&#58; price&#93; and <span>[To be </span><span>verified: warranty]</span> &#x4E2D;&#x6587;</p>',
      geoScore: 88,
      matchedFactCount: 2,
      provider: 'WORDPRESS',
      variantSlug: 'clean-english-guide',
    });
    expect(encodedHtmlBlocked.ok).toBe(false);
    expect(encodedHtmlBlocked.blockers.map((b) => b.code)).toEqual(
      expect.arrayContaining(['MISSING_FACT_SLOTS', 'GLOBAL_CJK_LEAK']),
    );

    // 3. Clean variantHtml with allowed CJK brand proper noun passes cleanly
    const cleanHtml = evaluateDistributionPreflight({
      market: 'GLOBAL',
      title: 'XGIMI Projector Benchmark',
      contentMarkdown: 'Verified specs without placeholders.',
      variantMetaDesc: 'Independent XGIMI review.',
      variantHtml: '<p>Also sold as <strong>极米Pro</strong>&nbsp;&amp;&nbsp;XGIMI.</p>',
      brandNames: ['极米Pro', 'XGIMI'],
      geoScore: 88,
      matchedFactCount: 2,
      provider: 'SHOPIFY',
      variantSlug: 'xgimi-benchmark',
    });
    expect(cleanHtml.ok).toBe(true);
    expect(cleanHtml.blockers).toEqual([]);
  });

  it('R3-S-01: preserves literal `<` per HTML5 §13.2.5.6, decodes uppercase/leading-zero/named HTML5 entities, and stays strictly linear O(N) on pathological inputs', () => {
    // 1. Literal `< 100` must NOT swallow the remainder of the paragraph into a fake tag
    const ltSpaceHtml = '<p>Price < 100 [TBD: official price] 中文泄漏 在线赌博</p>';
    expect(extractPlainTextFromHtml(ltSpaceHtml)).toBe(
      'Price < 100 [TBD: official price] 中文泄漏 在线赌博',
    );
    const ltSpacePreflight = evaluateDistributionPreflight({
      market: 'GLOBAL',
      title: 'Clean English Power Station Guide',
      contentMarkdown: 'Verified 1200Wh LiFePO4 battery benchmark.',
      variantMetaDesc: 'Independent lab test of 1200Wh portable power stations.',
      variantHtml: ltSpaceHtml,
      geoScore: 88,
      matchedFactCount: 2,
      provider: 'SHOPIFY',
      variantSlug: 'clean-english-guide',
    });
    expect(ltSpacePreflight.ok).toBe(false);
    expect(ltSpacePreflight.blockers.map((b) => b.code)).toEqual(
      expect.arrayContaining(['MISSING_FACT_SLOTS', 'GLOBAL_CJK_LEAK']),
    );
    expect(
      ltSpacePreflight.blockers.find((b) => b.code === 'MISSING_FACT_SLOTS')?.details,
    ).toContain('[TBD: official price]');

    // 2. Literal `<20ms`, `<中文`, and non-tag boundary `<a.b` preserve all text & paragraphs intact
    const ltDigitHtml = '<p>Latency <20ms [TBD: latency]</p><p>Second para</p>';
    expect(extractPlainTextFromHtml(ltDigitHtml)).toBe(
      'Latency <20ms [TBD: latency]\n\nSecond para',
    );
    expect(extractPlainTextFromHtml('<p>Tag <中文 [TBD: spec] and <a.b [TBD: ratio]</p>')).toBe(
      'Tag <中文 [TBD: spec] and <a.b [TBD: ratio]',
    );

    // 3. HTML5 uppercase hex, leading-zero hex/decimal, and named bracket/colon aliases
    const html5Entities =
      '<p>&#X5B;TBD: price&#X5D; &#x000005b;TBD&#x000005d; &lsqb;TBD&rsqb; &lbrack;TBD&colon; x&rbrack; &#X5728;&#X7EBF;&#X8D4C;&#X535A; &#00000022312;&#00000032447;&#00000036172;&#00000021338;</p>';
    expect(extractPlainTextFromHtml(html5Entities)).toBe(
      '[TBD: price] [TBD] [TBD] [TBD: x] 在线赌博 在线赌博',
    );
    const entityPreflight = evaluateDistributionPreflight({
      market: 'GLOBAL',
      title: 'Clean English Power Station Guide',
      contentMarkdown: 'Verified 1200Wh LiFePO4 battery benchmark.',
      variantMetaDesc: 'Independent lab test.',
      variantHtml: html5Entities,
      geoScore: 88,
      matchedFactCount: 2,
      provider: 'WORDPRESS',
      variantSlug: 'clean-english-guide',
    });
    expect(entityPreflight.ok).toBe(false);
    expect(entityPreflight.blockers.map((b) => b.code)).toEqual(
      expect.arrayContaining(['MISSING_FACT_SLOTS', 'GLOBAL_CJK_LEAK']),
    );
    expect(entityPreflight.blockers.find((b) => b.code === 'MISSING_FACT_SLOTS')?.details).toEqual(
      expect.arrayContaining(['[TBD: price]', '[TBD]', '[TBD: x]']),
    );

    // 4. Out-of-range numeric entities remain safely undecoded without throwing
    expect(extractPlainTextFromHtml('<p>&#x110000; &#999999999999; &#x000000;</p>')).toBe(
      '&#x110000; &#999999999999; &#x000000;',
    );

    // 5. ReDoS / quadratic-scan linear-time guard (< 500ms even on slow CI runners)
    const startMs = Date.now();
    const repeatLtSpace = `${'< 1 '.repeat(30_000)}>`;
    const repeatLtOnly = '<'.repeat(60_000);
    const repeatZeroEntity = `&#x${'0'.repeat(60_000)};`;
    expect(extractPlainTextFromHtml(repeatLtSpace)).toContain('< 1 >');
    expect(extractPlainTextFromHtml(repeatLtOnly)).toHaveLength(60_000);
    expect(extractPlainTextFromHtml(repeatZeroEntity)).toBe(repeatZeroEntity);
    expect(Date.now() - startMs).toBeLessThan(500);
  });

  it('W3-S-01 & N-01: decodes semicolon-less HTML5 numeric entities, blocks smuggling in preflight, guards Object.prototype names, and stays O(N) without trailing semicolons', () => {
    const decHtml = '<p>&#91TBD: official price&#93 &#22312&#32447&#36172&#21338</p>';
    const hexLowerHtml = '<p>&#x5bTBD: hex&#x5d &#x5728&#x7ebf&#x8d4c&#x535a</p>';
    const hexUpperPaddedHtml = '<p>&#X00005BTBD: upper&#X00005D</p>';

    expect(extractPlainTextFromHtml(decHtml)).toBe('[TBD: official price] 在线赌博');
    expect(extractPlainTextFromHtml(hexLowerHtml)).toBe('[TBD: hex] 在线赌博');
    expect(extractPlainTextFromHtml(hexUpperPaddedHtml)).toBe('[TBD: upper]');

    for (const [variantHtml, expectedSlot, expectCjk] of [
      [decHtml, '[TBD: official price]', true],
      [hexLowerHtml, '[TBD: hex]', true],
      [hexUpperPaddedHtml, '[TBD: upper]', false],
    ] as const) {
      const pf = evaluateDistributionPreflight({
        market: 'GLOBAL',
        title: 'Clean English Power Station Guide',
        contentMarkdown: 'Verified 1200Wh LiFePO4 battery benchmark.',
        variantMetaDesc: 'Independent lab test.',
        variantHtml,
        geoScore: 88,
        matchedFactCount: 2,
        provider: 'WORDPRESS',
        variantSlug: 'clean-english-guide',
      });
      expect(pf.ok).toBe(false);
      expect(pf.blockers.map((b) => b.code)).toContain('MISSING_FACT_SLOTS');
      expect(pf.blockers.find((b) => b.code === 'MISSING_FACT_SLOTS')?.details).toContain(
        expectedSlot,
      );
      if (expectCjk) {
        expect(pf.blockers.map((b) => b.code)).toContain('GLOBAL_CJK_LEAK');
        expect(pf.blockers.find((b) => b.code === 'GLOBAL_CJK_LEAK')?.details).toContain(
          '在线赌博',
        );
      }
    }

    // Normal ampersands & URLs remain untouched; surrogates map cleanly to U+FFFD
    expect(extractPlainTextFromHtml('<p>AT&T R&D ?a=1&b=2 &#xD800; &#55296</p>')).toBe(
      'AT&T R&D ?a=1&b=2 \uFFFD \uFFFD',
    );

    // N-01: Object.prototype property names remain literal and never resolve prototype functions
    const protoPlain = extractPlainTextFromHtml('<p>&constructor; &toString; &__proto__;</p>');
    expect(protoPlain).toBe('&constructor; &toString; &__proto__;');
    expect(protoPlain).not.toContain('function Object');
    expect(protoPlain).not.toContain('[native code]');

    // Linear-time guard for semicolon-less leading-zero hex entity (< 500ms, no throw)
    const startMs = Date.now();
    const repeatZeroNoSemi = `&#x${'0'.repeat(60_000)}`;
    expect(extractPlainTextFromHtml(repeatZeroNoSemi)).toBe(repeatZeroNoSemi);
    expect(Date.now() - startMs).toBeLessThan(500);
  });

  it('flags GLOBAL deceptive medical/financial claims as blockers and exaggerated superlatives as warnings with line & excerpt (#365)', () => {
    const res = evaluateDistributionPreflight({
      market: 'GLOBAL',
      title: 'AstraVault Benchmark Review',
      contentMarkdown: [
        '## Lab Measurements',
        'AstraVault runs at 21 dBA under full load.',
        'Guaranteed #1 cure-all miracle!',
        'Backed by 100% safe design and risk-free return for investors.',
      ].join('\n'),
      geoScore: 88,
      matchedFactCount: 3,
    });

    expect(res.ok).toBe(false);
    const blocker = res.blockers.find((b) => b.code === 'COMPLIANCE_BLOCKED');
    expect(blocker).toBeDefined();
    expect(blocker?.matches?.map((m) => m.matchedText.toLowerCase())).toEqual(
      expect.arrayContaining(['cure-all', 'miracle', '100% safe', 'risk-free return']),
    );
    expect(blocker?.matches?.find((m) => m.matchedText.toLowerCase() === 'cure-all')?.line).toBe(3);
    expect(blocker?.details?.some((d) => d.includes('第 3 行') && d.includes('cure-all'))).toBe(
      true,
    );

    const warn = res.warnings.find((w) => w.code === 'GLOBAL_CLAIM_WARNING');
    expect(warn).toBeDefined();
    expect(warn?.matches?.map((m) => m.matchedText.toLowerCase())).toEqual(
      expect.arrayContaining(['guaranteed', '#1']),
    );
    // Overlapping "risk-free" inside "risk-free return" must not double-warn
    expect(warn?.matches?.some((m) => m.matchedText.toLowerCase() === 'risk-free')).toBe(false);
  });

  it('handles case, space/hyphen variants, configurable rules, and produces zero false positives on clean GLOBAL specs (#365)', () => {
    // Mixed case & space/hyphen variants
    const variants = evaluateDistributionPreflight({
      market: 'GLOBAL',
      title: 'CURE ALL & RISK FREE Testing',
      contentMarkdown: 'Claims include 100-PERCENT SAFE, Zero Side Effects, and NUMBER ONE pick.',
      geoScore: 86,
      matchedFactCount: 2,
    });
    expect(variants.ok).toBe(false);
    const blockerTerms =
      variants.blockers
        .find((b) => b.code === 'COMPLIANCE_BLOCKED')
        ?.matches?.map((m) => m.matchedText.toLowerCase()) ?? [];
    expect(blockerTerms).toEqual(
      expect.arrayContaining(['cure all', '100-percent safe', 'zero side effects']),
    );
    const warningTerms =
      variants.warnings
        .find((w) => w.code === 'GLOBAL_CLAIM_WARNING')
        ?.matches?.map((m) => m.matchedText.toLowerCase()) ?? [];
    expect(warningTerms).toEqual(expect.arrayContaining(['risk free', 'number one']));

    // Clean technical copy with factual 100% specs, Step #1, Item #1, Issue #1, and warranty guarantees
    const clean = evaluateDistributionPreflight({
      market: 'GLOBAL',
      title: '2026 Quiet 4-Bay NAS Benchmark',
      contentMarkdown: [
        '## Methodology',
        'Step #1: Measure acoustic floor at 1m in an ISO chamber.',
        'Item #1 uses a 100% aluminum chassis and 100% recyclable packaging.',
        'See https://example.com/guide#1 and Issue #1 for raw logs.',
        'The 3-year hardware warranty guarantees free replacement of defective fans.',
      ].join('\n'),
      geoScore: 90,
      matchedFactCount: 4,
    });
    expect(clean).toEqual({ ok: true, blockers: [], warnings: [] });

    // Custom configurable rules override
    const custom = evaluateDistributionPreflight({
      market: 'GLOBAL',
      title: 'Custom Policy Check',
      contentMarkdown: 'This device is totally indestructible in daily use.',
      geoScore: 88,
      matchedFactCount: 2,
      globalClaimRules: [
        ...GLOBAL_PREFLIGHT_CLAIM_RULES,
        {
          id: 'custom-indestructible',
          label: 'indestructible',
          category: 'superlative',
          severity: 'blocker',
          pattern: /\bindestructible\b/gi,
        },
      ],
    });
    expect(custom.ok).toBe(false);
    expect(custom.blockers[0]?.code).toBe('COMPLIANCE_BLOCKED');
    expect(custom.blockers[0]?.matches?.[0]?.matchedText).toBe('indestructible');
  });

  it('emits CN_AD_LAW_WARNING for CN Ad Law superlatives and absolute claims', () => {
    const cnHype = evaluateDistributionPreflight({
      market: 'CN',
      title: '北境声学 Studio Pro 4 实测',
      contentMarkdown: '全网第一音质，绝对顶级降噪体验，42 小时续航。',
      geoScore: 88,
      matchedFactCount: 3,
      provider: 'WORDPRESS',
      variantSlug: 'nordicaudio-studio-pro-4',
      variantMetaDesc: '实验室实测对比摘要。',
    });
    expect(cnHype.ok).toBe(true);
    const warn = cnHype.warnings.find((w) => w.code === 'CN_AD_LAW_WARNING');
    expect(warn).toBeTruthy();
    expect(warn?.details).toEqual(expect.arrayContaining(['全网第一', '顶级', '绝对']));
  });

  it('localizes public PR channel labels by market without leaking CJK on GLOBAL pages (#366)', () => {
    expect(localizePublicChannelLabel('PR / KOL 外部媒体协作包', 'GLOBAL', 'PR_PACKET')).toBe(
      'PR / KOL Media Kit',
    );
    expect(localizePublicChannelLabel('自定义中文媒体包', 'GLOBAL', 'PR_PACKET')).toBe(
      'PR / KOL Media Kit',
    );
    expect(localizePublicChannelLabel('Tech Review Media', 'GLOBAL', 'PR_PACKET')).toBe(
      'Tech Review Media',
    );
    expect(localizePublicChannelLabel('PR / KOL Media Kit', 'CN', 'PR_PACKET')).toBe(
      'PR / KOL 外部媒体协作包',
    );
    expect(localizePublicChannelLabel('国内科技媒体协作包', 'CN', 'PR_PACKET')).toBe(
      '国内科技媒体协作包',
    );
  });

  it('blocks empty/placeholder Markdown & HTML links (EMPTY_MARKDOWN_LINK) and Latin full-width punctuation leaks', () => {
    const emptyMd = evaluateDistributionPreflight({
      market: 'GLOBAL',
      targetLocale: 'en-US',
      title: 'How to Connect iPhone 16 to a Portable Monitor',
      contentMarkdown:
        'See [Apple’s USB-C support guide]() or [ARZOPA Z1RC](#) for 1080p（1920×1080）@ 60Hz output.',
      geoScore: 86,
      matchedFactCount: 2,
    });
    expect(emptyMd.ok).toBe(false);
    expect(emptyMd.blockers.map((b) => b.code)).toEqual(
      expect.arrayContaining(['EMPTY_MARKDOWN_LINK', 'GLOBAL_CJK_LEAK']),
    );
    const linkBlocker = emptyMd.blockers.find((b) => b.code === 'EMPTY_MARKDOWN_LINK');
    expect(linkBlocker?.details?.join(' ')).toContain('[Apple’s USB-C support guide]()');
    expect(linkBlocker?.details?.join(' ')).toContain('[ARZOPA Z1RC](#)');
    const punctBlocker = emptyMd.blockers.find((b) => b.code === 'GLOBAL_CJK_LEAK');
    expect(punctBlocker?.message).toContain('全角中文标点');

    const emptyHtml = evaluateDistributionPreflight({
      market: 'GLOBAL',
      targetLocale: 'en-US',
      title: 'Clean English Guide',
      contentMarkdown: 'See Apple USB-C support guide for 1080p (1920×1080) @ 60Hz output.',
      variantHtml: '<p>See <a href="">Apple guide</a> and <a href="#">Z1RC</a>.</p>',
      geoScore: 88,
      matchedFactCount: 2,
    });
    expect(emptyHtml.ok).toBe(false);
    expect(emptyHtml.blockers.map((b) => b.code)).toContain('EMPTY_MARKDOWN_LINK');

    const validLinks = evaluateDistributionPreflight({
      market: 'GLOBAL',
      targetLocale: 'en-US',
      title: 'How to Connect iPhone 16 to a Portable Monitor',
      contentMarkdown:
        'See [Apple’s USB-C support guide](https://support.apple.com/en-us/105099) for 1080p (1920×1080) @ 60Hz output.',
      variantHtml:
        '<p>See <a href="https://support.apple.com/en-us/105099">Apple guide</a> for 1080p output.</p>',
      geoScore: 88,
      matchedFactCount: 2,
    });
    expect(validLinks.ok).toBe(true);
    expect(validLinks.blockers).toEqual([]);
  });

  it('blocks 150-400 char [TBD]/[待补充] placeholders and warns on empty disclaimer tables & leaked fact card titles (#480)', () => {
    const longTbd = `[TBD: ${'Verify multi-room Wi-Fi recovery after power loss and offline SD card slideshow playback behavior across hardware revisions. '.repeat(2).trim()}]`;
    expect(longTbd.length).toBeGreaterThan(200);

    const blockedRes = evaluateDistributionPreflight({
      market: 'GLOBAL',
      targetLocale: 'en-US',
      title: 'Digital Photo Frame Buying Guide',
      contentMarkdown: [
        'AuraFrame P10 Pro supports offline storage.',
        '',
        '| Model | Retail Price | Verification |',
        '| --- | --- | --- |',
        '| AuraFrame P10 | No dated price available | Not verified |',
        '| Rival X1 | No dated price available | Not established |',
        '',
        'Details sourced from Differentiators & Competitor Benchmarks.',
        '',
        longTbd,
      ].join('\n'),
      brandFactTitles: ['Differentiators & Competitor Benchmarks'],
      geoScore: 82,
      matchedFactCount: 2,
    });

    expect(blockedRes.ok).toBe(false);
    expect(blockedRes.blockers.map((b) => b.code)).toContain('MISSING_FACT_SLOTS');
    expect(blockedRes.warnings.map((w) => w.code)).toEqual(
      expect.arrayContaining(['EMPTY_DISCLAIMER_TABLE', 'INTERNAL_FACT_TITLE_LEAK']),
    );

    const longCnTbd = `[待补充：${'请核验产品在满载静音与断网重连条件下的具体实测分贝数值和功耗数据记录'.repeat(5)}]`;
    const cnBlocked = evaluateDistributionPreflight({
      market: 'CN',
      targetLocale: 'zh-CN',
      title: '静音 NAS 实测',
      contentMarkdown: `正文参数：${longCnTbd}`,
      geoScore: 82,
      matchedFactCount: 1,
    });
    expect(cnBlocked.ok).toBe(false);
    expect(cnBlocked.blockers.map((b) => b.code)).toContain('MISSING_FACT_SLOTS');
  });

  it('blocks unreplaced [Visual Slot ...] and [配图位 ...] placeholders (UNREPLACED_VISUAL_SLOTS) and passes once replaced or removed (#488)', () => {
    const enBlocked = evaluateDistributionPreflight({
      market: 'GLOBAL',
      targetLocale: 'en-US',
      title: 'Best Portable Power Stations for Camping (2026 Guide)',
      contentMarkdown: [
        'For weekend campers, a 1024Wh LiFePO4 station runs a 12V fridge for 24 hours.',
        '',
        '> **[Visual Slot · Hero]**: Power station beside camp stove | Alt: Portable power station on camp table',
        '',
        '## Comparison',
        '> **[Visual Slot · Comparison Shot]**: Side-by-side ports | Alt: Port layout comparison',
      ].join('\n'),
      variantHtml:
        '<blockquote><p><strong>[Visual Slot · Hero]</strong>: Power station beside camp stove</p></blockquote>',
      geoScore: 86,
      matchedFactCount: 2,
    });
    expect(enBlocked.ok).toBe(false);
    const enBlocker = enBlocked.blockers.find((b) => b.code === 'UNREPLACED_VISUAL_SLOTS');
    expect(enBlocker?.severity).toBe('blocker');
    // Does not double-count [Visual Slot · Hero] already detected in Markdown
    expect(enBlocker?.details).toEqual([
      '第 3 行：[Visual Slot · Hero]',
      '第 6 行：[Visual Slot · Comparison Shot]',
    ]);

    const cnBlocked = evaluateDistributionPreflight({
      market: 'CN',
      targetLocale: 'zh-CN',
      title: '2026 户外露营便携电源选购指南',
      contentMarkdown: [
        '露营场景优先选择 1024Wh 磷酸铁锂便携电源。',
        '',
        '> **[配图位 · 对比图]**: 两款机身端口并排实拍 | Alt: 户外电源接口对比图',
      ].join('\n'),
      geoScore: 88,
      matchedFactCount: 2,
    });
    expect(cnBlocked.ok).toBe(false);
    const cnBlocker = cnBlocked.blockers.find((b) => b.code === 'UNREPLACED_VISUAL_SLOTS');
    expect(cnBlocker?.severity).toBe('blocker');
    expect(cnBlocker?.details).toEqual(['第 3 行：[配图位 · 对比图]']);

    // HTML-only entity-encoded visual slot is also blocked
    const htmlOnlyBlocked = evaluateDistributionPreflight({
      market: 'GLOBAL',
      targetLocale: 'en-US',
      title: 'Clean Guide',
      contentMarkdown: 'Verified 1024Wh LiFePO4 benchmark.',
      variantHtml: '<p>&#91;Visual Slot · Wiring Diagram&#93;: Solar wiring layout</p>',
      geoScore: 88,
      matchedFactCount: 2,
    });
    expect(htmlOnlyBlocked.ok).toBe(false);
    expect(
      htmlOnlyBlocked.blockers.find((b) => b.code === 'UNREPLACED_VISUAL_SLOTS')?.details,
    ).toEqual(['HTML 正文：[Visual Slot · Wiring Diagram]']);

    // Replaced with a real image or removed passes preflight cleanly (fenced/inline examples ignored)
    const replaced = evaluateDistributionPreflight({
      market: 'GLOBAL',
      targetLocale: 'en-US',
      title: 'Best Portable Power Stations for Camping (2026 Guide)',
      contentMarkdown: [
        'For weekend campers, a 1024Wh LiFePO4 station runs a 12V fridge for 24 hours.',
        '',
        '![Portable power station on camp table](https://cdn.example.com/camping-hero.jpg)',
        '',
        'Template syntax example: `> **[Visual Slot · Hero]**: brief`',
      ].join('\n'),
      geoScore: 90,
      matchedFactCount: 2,
    });
    expect(replaced.ok).toBe(true);
    expect(replaced.blockers).toEqual([]);
  });

  it('emits SELF_UNDERMINING_DISCLAIMER soft warning for EN/ZH self-undermining disclaimers without blocking and stays silent on objective specs (#500)', () => {
    const enWarned = evaluateDistributionPreflight({
      market: 'GLOBAL',
      targetLocale: 'en-US',
      title: 'AuraFrame P10 Pro Buying Guide',
      contentMarkdown: [
        'AuraFrame P10 Pro delivers 300 nits brightness and 64GB local storage.',
        'These figures are not hands-on measurements and are not measured results.',
        'Core features are free, though this is not a promise that every present or future service is free forever.',
        'Confirm the regional model with support before ordering.',
      ].join('\n'),
      variantHtml:
        '<p>These figures are not hands-on measurements.</p><p>Purely based on manufacturer specs.</p>',
      geoScore: 84,
      matchedFactCount: 2,
    });
    expect(enWarned.ok).toBe(true);
    expect(enWarned.blockers).toEqual([]);
    const enWarn = enWarned.warnings.find((w) => w.code === 'SELF_UNDERMINING_DISCLAIMER');
    expect(enWarn?.severity).toBe('warning');
    expect(enWarn?.details).toEqual(
      expect.arrayContaining([
        '第 2 行：not hands-on measurements',
        '第 2 行：not measured results',
        expect.stringContaining('第 3 行：not a promise that'),
        expect.stringContaining('第 4 行：Confirm the regional model with support before ordering'),
        'HTML 正文：Purely based on manufacturer specs',
      ]),
    );
    // Deduplicates "not hands-on measurements" already reported from Markdown
    expect(enWarn?.details?.filter((d) => d.includes('not hands-on measurements'))).toHaveLength(1);

    const cnWarned = evaluateDistributionPreflight({
      market: 'CN',
      targetLocale: 'zh-CN',
      title: '星辰相框选购指南',
      contentMarkdown:
        '核心相册功能免订阅，但本文并非实测，下单前请自行联系客服核实壁挂件或地区型号。',
      geoScore: 86,
      matchedFactCount: 2,
    });
    expect(cnWarned.ok).toBe(true);
    const cnWarn = cnWarned.warnings.find((w) => w.code === 'SELF_UNDERMINING_DISCLAIMER');
    expect(cnWarn?.severity).toBe('warning');
    expect(cnWarn?.details?.length).toBeGreaterThanOrEqual(2);

    const clean = evaluateDistributionPreflight({
      market: 'GLOBAL',
      targetLocale: 'en-US',
      title: 'AuraFrame P10 Pro Buying Guide',
      contentMarkdown:
        'AuraFrame P10 Pro features a rated 300 nits brightness matte IPS screen, 64GB internal storage, and subscription-free core photo sharing.',
      geoScore: 90,
      matchedFactCount: 2,
    });
    expect(clean.ok).toBe(true);
    expect(clean.warnings.find((w) => w.code === 'SELF_UNDERMINING_DISCLAIMER')).toBeUndefined();
  });
});
