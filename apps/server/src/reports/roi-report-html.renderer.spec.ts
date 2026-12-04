import { describe, expect, it } from 'vitest';
import {
  computeDifferenceInDifferences,
  computeWilsonInterval,
  type GeoRoiReportSummaryDto,
} from '@geomix/shared';
import {
  RoiReportHtmlRenderer,
  escapeHtml,
  renderRoiReportHtml,
  type RoiReportHtmlRenderInput,
} from './roi-report-html.renderer';

function buildRichWeeklySummary(lang: 'en' | 'zh' = 'en'): GeoRoiReportSummaryDto {
  const isZh = lang === 'zh';
  const did = computeDifferenceInDifferences({
    treatmentBaseline: 0.2,
    treatmentCurrent: 0.65,
    controlBaseline: 0.2,
    controlCurrent: 0.25,
  });

  return {
    version: 1,
    overview: {
      totalObservations: 40,
      mentionHits: 26,
      mentionRate: 0.65,
      mentionWilson: computeWilsonInterval(26, 40),
      citationHits: 36,
      citationRate: 0.9,
      ownedCitationHits: 12,
      ownedCitationRate: 0.3,
      confidenceLevel: computeWilsonInterval(26, 40).confidenceLevel,
      did,
      avgPosition: 1.6,
      top1Hits: 16,
      top1RatePct: 40,
      top3Hits: 24,
      top3RatePct: 60,
      mrrScore: 48.5,
    },
    ownedCitationShare: {
      ownedCitations: 15,
      totalCitations: 60,
      shareRate: 0.25,
    },
    previousPeriod: {
      periodStart: '2026-10-01T00:00:00.000Z',
      periodEnd: '2026-10-07T23:59:59.999Z',
      totalObservations: 35,
      mentionHits: 19,
      mentionRate: 0.5429,
      ownedCitationHits: 8,
      ownedCitationRate: 0.2286,
      ownedCitationShare: 0.18,
      top1Hits: 11,
      top1RatePct: 31.4,
      top3Hits: 18,
      top3RatePct: 51.4,
      mentionRateDeltaPp: 10.7,
      ownedCitationRateDeltaPp: 7.1,
      top1RateDeltaPp: 8.6,
    },
    byProductLine: [
      {
        productLineId: 'pl_nas',
        productLineName: isZh ? '静音家用 NAS' : 'Silent Home NAS',
        observations: 24,
        mentionHits: 18,
        mentionRate: 0.75,
        mentionRateDeltaPp: 12.5,
        top1Hits: 12,
        top1RatePct: 50,
        top3Hits: 17,
        top3RatePct: 70.8,
        ownedCitationHits: 9,
        ownedCitationRate: 0.375,
        ownedCitationRateDeltaPp: 8.3,
        topCompetitor: {
          name: 'Synology',
          mentionHits: 14,
          observations: 24,
          mentionRate: 0.5833,
        },
      },
      {
        productLineId: 'pl_backup',
        productLineName: isZh ? '企业备份阵列' : 'Enterprise Backup',
        observations: 16,
        mentionHits: 8,
        mentionRate: 0.5,
        mentionRateDeltaPp: -5.0,
        top1Hits: 4,
        top1RatePct: 25,
        top3Hits: 7,
        top3RatePct: 43.8,
        ownedCitationHits: 3,
        ownedCitationRate: 0.1875,
        ownedCitationRateDeltaPp: 2.1,
        topCompetitor: {
          name: 'QNAP',
          mentionHits: 12,
          observations: 16,
          mentionRate: 0.75,
        },
      },
    ],
    byEngine: [
      {
        engine: 'chatgpt',
        observations: 20,
        mentionHits: 14,
        mentionRate: 0.7,
        citationRate: 0.95,
        ownedCitationHits: 7,
        ownedCitationRate: 0.35,
        avgPosition: 1.4,
        mentionWilson: computeWilsonInterval(14, 20),
        top1Hits: 10,
        top1RatePct: 50,
        top3RatePct: 70,
        mrrScore: 56.5,
        mentionRateDeltaPp: 15.0,
        ownedCitationRateDeltaPp: 10.0,
        top1RateDeltaPp: 10.0,
      },
      {
        engine: 'doubao',
        observations: 20,
        mentionHits: 12,
        mentionRate: 0.6,
        citationRate: 0.85,
        ownedCitationHits: 5,
        ownedCitationRate: 0.25,
        avgPosition: 2.1,
        mentionWilson: computeWilsonInterval(12, 20),
        top1Hits: 6,
        top1RatePct: 30,
        top3RatePct: 50,
        mrrScore: 40.5,
        mentionRateDeltaPp: -5.0,
        ownedCitationRateDeltaPp: 0,
        top1RateDeltaPp: -2.0,
      },
    ],
    weeklyChanges: {
      improvements: [
        {
          kind: 'PROMPT_LIFT',
          promptText: isZh ? '家用静音 4 盘位 NAS 推荐' : 'Best silent 4-bay NAS for apartment',
          productLineName: isZh ? '静音家用 NAS' : 'Silent Home NAS',
          previousMentionRate: 0.25,
          currentMentionRate: 0.75,
          mentionRateDeltaPp: 50,
          previousBestPosition: 3,
          currentBestPosition: 1,
          previousHits: 1,
          previousObservations: 4,
          currentHits: 3,
          currentObservations: 4,
        },
        {
          kind: 'RETEST_CITED',
          promptText: isZh ? '18 dBA 静音 NAS 实测指南' : '18 dBA Silent NAS Benchmark Guide',
          publishedUrl: 'https://astravault.example/guides/silent-nas',
          previousMentionRate: 0.2,
          currentMentionRate: 0.7,
          mentionRateDeltaPp: 50,
          previousBestPosition: null,
          currentBestPosition: null,
        },
      ],
      gaps: [
        {
          promptText: isZh ? '中小企业异地备份方案对比' : 'SMB offsite backup appliance comparison',
          productLineName: isZh ? '企业备份阵列' : 'Enterprise Backup',
          observations: 6,
          mentionHits: 0,
          mentionRate: 0,
          topCompetitors: ['QNAP', 'Synology'],
          topCitedDomains: [
            { domain: 'qnap.com', count: 5 },
            { domain: 'nascompares.com', count: 3 },
          ],
        },
      ],
      topCompetingDomains: [
        { domain: 'qnap.com', count: 9 },
        { domain: 'synology.com', count: 7 },
      ],
    },
    workSummary: {
      runsCompleted: 4,
      promptsCovered: 12,
      validObservations: 40,
      briefsCreatedOrUpdated: 6,
      articlesGenerated: 12,
      readyUnpublishedArticles: 3,
      highScoreReadyArticles: 2,
      publishedArticles: 5,
      completedRetests: 4,
      retestNewCitationHits: 3,
      articles: [
        {
          title: isZh ? '18 dBA 静音 NAS 实测指南' : '18 dBA Silent NAS Benchmark Guide',
          productLineName: isZh ? '静音家用 NAS' : 'Silent Home NAS',
          geoScore: 88,
          status: 'PUBLISHED',
          createdAt: '2026-10-14T08:00:00.000Z',
        },
        {
          title: isZh ? 'SMB 异地备份方案深度对比' : 'SMB Offsite Backup Comparison',
          productLineName: isZh ? '企业备份阵列' : 'Enterprise Backup',
          geoScore: 82,
          status: 'READY',
          createdAt: '2026-10-13T08:00:00.000Z',
        },
      ],
      retestHits: [
        {
          articleTitle: isZh ? '18 dBA 静音 NAS 实测指南' : '18 dBA Silent NAS Benchmark Guide',
          channel: 'Shopify Blog',
          provider: 'SHOPIFY',
          publishedUrl: 'https://astravault.example/guides/silent-nas',
          milestoneDay: 7,
          beforeMentionRate: 0.2,
          afterMentionRate: 0.7,
          mentionRateDeltaPp: 50,
          citationHit: true,
        },
      ],
    },
    nextActions: [
      {
        priority: 1,
        code: 'PUBLISH_READY_ARTICLES',
        title: isZh
          ? '优先发布 2 篇待发高分成稿并开启 T+7 复测'
          : 'Publish 2 ready articles and schedule D+7 retest',
        detail: isZh
          ? '当前有 3 篇未发布成稿（其中 2 篇已就绪/高分），建议优先发布并跟踪引用命中。'
          : '3 generated articles remain unpublished (2 high-score/ready). Publish to owned channels first.',
      },
      {
        priority: 2,
        code: 'BOOST_OWNED_CITATIONS',
        title: isZh
          ? '补强「ChatGPT」官网结构化承接页'
          : 'Strengthen owned landing pages for ChatGPT',
        detail: isZh
          ? 'ChatGPT 品牌提及率达 70.0%，但官网引用率仅 35.0%。'
          : 'Brand mention rate on ChatGPT is 70.0% vs. 35.0% owned citation.',
      },
      {
        priority: 3,
        code: 'ATTACK_WEAK_LINE_OR_GAPS',
        title: isZh
          ? '攻坚「企业备份阵列」薄弱问句，直面 QNAP'
          : 'Target weak prompts in Enterprise Backup vs. QNAP',
        detail: isZh
          ? '企业备份阵列本周提及率 50.0%，落后于头号竞品 QNAP（75.0%）。'
          : 'Enterprise Backup recorded 50.0% mention rate behind top competitor QNAP (75.0%).',
      },
    ],
    nearMiss: {
      totalOpportunities: 11,
      boostBriefsCreated: 4,
      convertedToCited: 2,
      tierCounts: {
        OPENED_NOT_CITED: 3,
        RETRIEVED_NOT_CITED: 4,
        CRAWLED_NOT_CITED: 2,
        MENTIONED_NOT_OWNED: 2,
      },
    },
    funnel: {
      publishedTotal: 5,
      l1Count: 3,
      l2Count: 1,
      l3Count: 1,
      crawlCheckedCount: 5,
      crawlOkCount: 4,
      crawlOkRate: 0.8,
      indexNowAttemptedCount: 4,
      indexNowSuccessCount: 3,
      indexNowRate: 0.75,
    },
    channelRanking: [
      {
        channel: 'Shopify Blog',
        provider: 'SHOPIFY',
        mode: 'L1_API',
        publishedCount: 3,
        completedRetestCount: 2,
        citationHitCount: 2,
        citationHitRate: 1,
        citationHitWilson: computeWilsonInterval(2, 2),
        avgMentionRateDelta: 0.25,
      },
      {
        channel: '微信公众号草稿箱',
        provider: 'WECHAT_OFFICIAL',
        mode: 'L1_API',
        publishedCount: 2,
        completedRetestCount: 2,
        citationHitCount: 1,
        citationHitRate: 0.5,
        citationHitWilson: computeWilsonInterval(1, 2),
        avgMentionRateDelta: 0.15,
      },
    ],
    milestoneTrend: [],
    pointsRoi: {
      totalPointsSpent: 480,
      articlesPublished: 5,
      citationHitsGained: 3,
      pointsPerPublishedArticle: 96,
      pointsPerCitationHit: 160,
    },
  };
}

function buildLegacyV1Summary(): GeoRoiReportSummaryDto {
  return {
    version: 1,
    overview: {
      totalObservations: 10,
      mentionHits: 4,
      mentionRate: 0.4,
      mentionWilson: computeWilsonInterval(4, 10),
      citationHits: 9,
      citationRate: 0.9,
      ownedCitationHits: 2,
      ownedCitationRate: 0.2,
      confidenceLevel: 'LOW',
      did: null,
    },
    byEngine: [
      {
        engine: 'chatgpt',
        observations: 10,
        mentionRate: 0.4,
        citationRate: 0.9,
        ownedCitationRate: 0.2,
        avgPosition: 2.0,
        mentionWilson: computeWilsonInterval(4, 10),
      },
    ],
    nearMiss: {
      totalOpportunities: 3,
      boostBriefsCreated: 0,
      convertedToCited: 0,
      tierCounts: {
        OPENED_NOT_CITED: 1,
        RETRIEVED_NOT_CITED: 1,
        CRAWLED_NOT_CITED: 0,
        MENTIONED_NOT_OWNED: 1,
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
    pointsRoi: {
      totalPointsSpent: 98765,
      articlesPublished: 0,
      citationHitsGained: 0,
      pointsPerPublishedArticle: null,
      pointsPerCitationHit: null,
    },
  };
}

function makeInput(overrides: Partial<RoiReportHtmlRenderInput> = {}): RoiReportHtmlRenderInput {
  return {
    title: 'AstraVault Weekly GEO Report (2026-10-08 - 2026-10-14)',
    brandName: 'AstraVault',
    category: 'Home NAS Storage',
    market: 'GLOBAL',
    locale: 'en-US',
    whiteLabelOrg: null,
    periodStart: '2026-10-08T00:00:00.000Z',
    periodEnd: '2026-10-14T23:59:59.999Z',
    generatedAt: '2026-10-15T08:30:00.000Z',
    summary: buildRichWeeklySummary('en'),
    includePointsRoi: true,
    ...overrides,
  };
}

describe('RoiReportHtmlRenderer — Sonar Ink 2.0 Weekly GEO Report (#498)', () => {
  it('renders Sonar Ink 2.0 dark offline HTML5 with inline SVGs, dark @media print, zero legacy light-blue CSS, and zero external URLs/scripts', () => {
    const renderer = new RoiReportHtmlRenderer();
    const html = renderer.render(makeInput());

    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(html).toContain('<html lang="en-US">');

    // Sonar Ink 2.0 palette tokens
    expect(html).toContain('#090B0A');
    expect(html).toContain('#111513');
    expect(html).toContain('#181D1B');
    expect(html).toContain('#EEF2F0');
    expect(html).toContain('#ADB6B2');
    expect(html).toContain('#C5F04A');
    expect(html).toContain('#3DE0C8');
    expect(html).toContain('#FF7A59');

    // Zero legacy Tailwind light-blue residuals
    expect(html.toLowerCase()).not.toContain('#0284c7');
    expect(html.toLowerCase()).not.toContain('#f8fafc');
    expect(html.toLowerCase()).not.toContain('#0369a1');
    expect(html.toLowerCase()).not.toContain('#e0f2fe');

    // Inline SVGs (brand pulse mark + dark engine comparison bar chart)
    const svgMatches = html.match(/<svg\b/g) ?? [];
    expect(svgMatches.length).toBeGreaterThanOrEqual(2);

    // Dark @media print + A4 pagination CSS with print-color-adjust: exact
    expect(html).toContain('@page');
    expect(html).toContain('size: A4');
    expect(html).toContain('@media print');
    expect(html).toContain('print-color-adjust: exact');
    expect(html).toContain('break-inside: avoid');

    // ZERO external resources, CDNs, or scripts
    expect(html).not.toMatch(/<script\b/i);
    expect(html).not.toMatch(/<link\b/i);
    expect(html).not.toMatch(/(?:href|src)\s*=\s*["']https?:/i);
    expect(html).not.toMatch(/https?:\/\//i);
    expect(html).not.toMatch(/@import/i);
    expect(html).not.toMatch(/url\(\s*['"]?https?:/i);
    expect(html).not.toMatch(/fonts\.googleapis\.com/i);
    expect(html).not.toMatch(/cdn\./i);
  });

  it('globally hides pointsRoi AND removes pseudo total citation rate, Wilson CI, MRR, Near-Miss Tier, and fixed DiD blocks', () => {
    const enHtml = renderRoiReportHtml(makeInput({ includePointsRoi: true }));
    const zhHtml = renderRoiReportHtml(
      makeInput({
        locale: 'zh-CN',
        market: 'CN',
        title: '星辰存储 GEO 周报（2026-10-08 ~ 2026-10-14）',
        brandName: '星辰存储',
        category: '家用 NAS 存储',
        summary: buildRichWeeklySummary('zh'),
        includePointsRoi: true,
      }),
    );

    for (const html of [enHtml, zhHtml]) {
      // Points MUST be completely hidden even when includePointsRoi: true
      expect(html).not.toContain('480 pts');
      expect(html).not.toContain('480 点');
      expect(html).not.toContain('Points Spend');
      expect(html).not.toContain('点数投入');
      expect(html).not.toContain('消耗点数');
      expect(html).not.toContain('单篇点数');
      expect(html).not.toContain('单次引用成本');

      // Removed pseudo/jargon metrics
      expect(html).not.toContain('总引用率');
      expect(html).not.toContain('Total Citation');
      expect(html).not.toContain('Wilson');
      expect(html).not.toContain('95% CI');
      expect(html).not.toContain('可信区间');
      expect(html).not.toContain('顺位加权分');
      expect(html).not.toContain('Rank Score');
      expect(html).not.toContain('MRR');
      expect(html).not.toContain('Tier 1');
      expect(html).not.toContain('Tier 2');
      expect(html).not.toContain('Tier 3A');
      expect(html).not.toContain('Tier 3B');
      expect(html).not.toContain('Near-Miss');
      expect(html).not.toContain('候补机会');
      expect(html).not.toContain('真实提升');
      expect(html).not.toContain('高置信');
      expect(html).not.toContain('High Confidence');
    }
  });

  it('renders all 4 weekly report modules with real numerators/denominators, WoW deltas, product lines, 5-col engines, work summary, and Top 3 actions in ZH & pure EN (zero CJK)', () => {
    const enHtml = renderRoiReportHtml(makeInput({ locale: 'en-US', market: 'GLOBAL' }));
    expect(enHtml).toContain('1. Weekly Executive Snapshot');
    expect(enHtml).toContain('65.0%');
    expect(enHtml).toContain('26/40 obs');
    expect(enHtml).toContain('WoW +10.7 pp');
    expect(enHtml).toContain('40.0%');
    expect(enHtml).toContain('16/40 obs · Top-3 Share 60.0%');
    expect(enHtml).toContain('30.0%');
    expect(enHtml).toContain('Owned Citation Share 25.0% (15/60)');
    expect(enHtml).toContain('Silent Home NAS');
    expect(enHtml).toContain('Enterprise Backup');
    expect(enHtml).toContain('Synology');
    expect(enHtml).toContain('QNAP');
    expect(enHtml).toContain('Doubao');
    expect(enHtml).toContain('WeChat Official Drafts');
    expect(enHtml).toContain('18 dBA Silent NAS Benchmark Guide');
    expect(enHtml).toContain('12 articles generated in total; showing latest 2.');
    expect(enHtml).toContain('4. Next Week Priority Actions (Top 3)');
    // >= 20 observations => no low-sample footer note
    expect(enHtml).not.toContain('class="low-sample-note"');
    // ZERO CJK in EN output
    expect(enHtml).not.toMatch(/[\u4E00-\u9FFF]/);

    const zhHtml = renderRoiReportHtml(
      makeInput({
        locale: 'zh-CN',
        market: 'CN',
        title: '星辰存储 GEO 周报（2026-10-08 ~ 2026-10-14）',
        brandName: '星辰存储',
        category: '家用 NAS 存储',
        summary: buildRichWeeklySummary('zh'),
      }),
    );
    expect(zhHtml).toContain('<html lang="zh-CN">');
    expect(zhHtml).toContain('1. 本周核心大盘');
    expect(zhHtml).toContain('26/40 观测');
    expect(zhHtml).toContain('较上周 +10.7 pp');
    expect(zhHtml).toContain('自有引文占比 25.0% (15/60)');
    expect(zhHtml).toContain('静音家用 NAS');
    expect(zhHtml).toContain('豆包');
    expect(zhHtml).toContain('Shopify 博客');
    expect(zhHtml).toContain(
      '本周完成 4 轮监测（覆盖 12 个问句、40 次有效观测），新增/更新 6 条高优写作建议。',
    );
    expect(zhHtml).toContain('本周共生成 12 篇稿件，此处展示最近 2 篇。');
    expect(zhHtml).toContain('4. 下周优先动作（Top 3）');
    expect(zhHtml).toContain('由 GeoMix 提供支持');
    expect(zhHtml).not.toContain('Powered by GeoMix');
  });

  it('collapses publishing/retest section to 1 line when published=0 & retests=0, shows first-week baseline and <20 low-sample footer note, and stays compatible with legacy v1 snapshots', () => {
    const legacySummary = buildLegacyV1Summary();

    const zhLegacy = renderRoiReportHtml(
      makeInput({
        locale: 'zh-CN',
        market: 'CN',
        title: '历史快照周报',
        brandName: '星辰存储',
        category: '家用存储',
        summary: legacySummary,
      }),
    );
    expect(zhLegacy).toContain('首周基准');
    expect(zhLegacy).toContain('4/10 观测');
    expect(zhLegacy).toContain('本周暂未对外发布，也暂无已完成复测记录。');
    expect(zhLegacy).toContain('class="low-sample-note"');
    expect(zhLegacy).toContain('样本较少，仅供参考');
    // Must NOT render channel or retest tables when both are 0
    expect(zhLegacy).not.toContain('分发渠道');
    expect(zhLegacy).not.toContain('上线链接');
    // Must NOT leak legacy pointsRoi
    expect(zhLegacy).not.toContain('98765');
    expect(zhLegacy).not.toContain('NaN');
    expect(zhLegacy).not.toContain('Infinity');

    // Also test collapsed message when highScoreReadyArticles > 0
    const withReadyDrafts = buildRichWeeklySummary('zh');
    withReadyDrafts.funnel.publishedTotal = 0;
    withReadyDrafts.channelRanking = [];
    withReadyDrafts.workSummary!.publishedArticles = 0;
    withReadyDrafts.workSummary!.completedRetests = 0;
    withReadyDrafts.workSummary!.retestHits = [];
    withReadyDrafts.workSummary!.highScoreReadyArticles = 4;

    const readyCollapsedHtml = renderRoiReportHtml(
      makeInput({
        locale: 'zh-CN',
        market: 'CN',
        title: '待发布成稿周报',
        brandName: '星辰存储',
        category: '家用存储',
        summary: withReadyDrafts,
      }),
    );
    expect(readyCollapsedHtml).toContain('本周暂未对外发布，当前有 4 篇高分成稿待发布。');
    expect(readyCollapsedHtml).not.toContain('分发渠道');
  });

  it('escapes all XSS payloads across header, product lines, engines, changes, articles, channels, and actions', () => {
    expect(escapeHtml(`<script>alert("x")</script>'`)).toBe(
      '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;&#39;',
    );

    const summary = buildRichWeeklySummary('en');
    summary.byEngine[0]!.engine = `"><img src=x onerror=alert(1)>`;
    summary.byProductLine![0]!.productLineName = `<script>alert('pl')</script>`;
    summary.weeklyChanges!.gaps[0]!.promptText = `<svg onload=alert(2)>`;
    summary.workSummary!.articles[0]!.title = `' onclick='alert(3)`;
    summary.nextActions![0]!.title = `<img src=x onerror=alert(4)>`;
    summary.channelRanking[0] = {
      ...summary.channelRanking[0]!,
      provider: null,
      channel: `' onmouseover='alert(5)<svg onload=alert(6)>`,
    };

    const html = renderRoiReportHtml(
      makeInput({
        title: `<script>alert('title')</script>`,
        whiteLabelOrg: `"><img src=x onerror=alert('org')>`,
        brandName: `Brand <script>alert('brand')</script>`,
        category: `Cat ' onclick='alert(7)`,
        summary,
      }),
    );

    expect(html).not.toMatch(/<script\b/i);
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('<svg onload=');
    expect(html).not.toMatch(/<[a-z][^>]*\son(?:error|mouseover|click|load)\s*=/i);

    expect(html).toContain('&lt;script&gt;alert(&#39;title&#39;)&lt;/script&gt;');
    expect(html).toContain('&quot;&gt;&lt;img src=x onerror=alert(&#39;org&#39;)&gt;');
    expect(html).toContain('&lt;script&gt;alert(&#39;pl&#39;)&lt;/script&gt;');
  });

  it('handles whiteLabelOrg toggle, UTC calendar period dates, NaN/Infinity safety, prototype keys, retired engines, and simulated observation banner', () => {
    const whiteLabeled = renderRoiReportHtml(
      makeInput({
        whiteLabelOrg: 'Apex Growth Partners',
        periodStart: '2026-10-01T00:00:00.000Z',
        periodEnd: '2026-10-31T23:59:59.999Z',
      }),
    );
    expect(whiteLabeled).toContain('Apex Growth Partners');
    expect(whiteLabeled).not.toContain('Powered by GeoMix');
    expect(whiteLabeled).toContain('2026-10-01 ~ 2026-10-31');
    expect(whiteLabeled).toContain('GEO Review Report');

    // Empty + NaN / Infinity safety (still keeps header pulse <svg>)
    const nanSummary = buildLegacyV1Summary();
    nanSummary.overview.totalObservations = 0;
    nanSummary.overview.mentionRate = Number.NaN;
    nanSummary.overview.ownedCitationRate = Number.POSITIVE_INFINITY;
    nanSummary.byEngine = [];
    const nanHtml = renderRoiReportHtml(makeInput({ summary: nanSummary }));
    expect(nanHtml).not.toContain('NaN');
    expect(nanHtml).not.toContain('Infinity');
    expect(nanHtml).toContain('<svg');

    // Prototype keys & retired CN engines
    const protoSummary = buildRichWeeklySummary('en');
    protoSummary.byEngine = [
      { ...protoSummary.byEngine[0]!, engine: 'constructor' },
      { ...protoSummary.byEngine[1]!, engine: 'toString' },
      { ...protoSummary.byEngine[0]!, engine: 'wenxin' },
      { ...protoSummary.byEngine[0]!, engine: 'zhipu' },
      { ...protoSummary.byEngine[0]!, engine: 'nami' },
    ];
    protoSummary.channelRanking = (
      ['constructor', 'toString', '__proto__', 'valueOf'] as const
    ).map((channel) => ({
      channel,
      provider: 'SHOPIFY' as const,
      mode: 'L1_API' as const,
      publishedCount: 1,
      completedRetestCount: 1,
      citationHitCount: 1,
      citationHitRate: 1,
      citationHitWilson: computeWilsonInterval(1, 1),
      avgMentionRateDelta: 0.1,
    }));
    protoSummary.overview.hasSimulatedObservations = true;

    const protoEnHtml = renderRoiReportHtml(makeInput({ summary: protoSummary }));
    expect(protoEnHtml).not.toContain('[native code]');
    expect(protoEnHtml).not.toContain('function Object');
    expect(protoEnHtml).toContain('ERNIE Bot');
    expect(protoEnHtml).toContain('Zhipu GLM');
    expect(protoEnHtml).toContain('Nami AI');
    expect(protoEnHtml).toContain('class="simulated-banner"');
    expect(protoEnHtml).toContain('simulated collector observations');
    expect(protoEnHtml).not.toMatch(/[\u4E00-\u9FFF]/);

    const protoZhHtml = renderRoiReportHtml(
      makeInput({
        locale: 'zh-CN',
        market: 'CN',
        title: '原型键与历史引擎测试',
        brandName: '星辰',
        category: '存储',
        summary: protoSummary,
      }),
    );
    expect(protoZhHtml).not.toContain('[native code]');
    expect(protoZhHtml).toContain('文心一言');
    expect(protoZhHtml).toContain('智谱');
    expect(protoZhHtml).toContain('纳米');
    expect(protoZhHtml).toContain('Shopify 博客');
    expect(protoZhHtml).toContain('包含模拟采集观测');
  });
});
