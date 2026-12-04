// @vitest-environment jsdom
import { AUTH_ERROR, type PublicGeoRoiReportDto } from '@geomix/shared';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GatewayApiError } from '../../lib/envelope';
import * as reportsApi from '../../lib/reports';
import { extractCssAtRuleBlock, readBundledGlobalsCss } from '../../lib/test-css';
import { PublicRoiReportView } from './public-roi-report-view';

const CJK_REGEX = /[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]/;

function makePublicReport(overrides?: Partial<PublicGeoRoiReportDto>): PublicGeoRoiReportDto {
  const isZh = overrides?.locale === 'zh-CN';
  return {
    title: isZh
      ? '星辰存储 GEO 周报（2026-10-08 ~ 2026-10-14）'
      : 'AstraVault Weekly GEO Report (2026-10-08 - 2026-10-14)',
    brandName: isZh ? '星辰存储' : 'AstraVault',
    category: isZh ? '智能家用 NAS' : 'Smart Home NAS',
    market: isZh ? 'CN' : 'GLOBAL',
    locale: isZh ? 'zh-CN' : 'en-US',
    whiteLabelOrg: null,
    periodStart: '2026-10-08T00:00:00.000Z',
    periodEnd: '2026-10-14T23:59:59.999Z',
    generatedAt: '2026-10-15T09:15:00.000Z',
    expiresAt: '2026-11-14T09:15:00.000Z',
    summary: {
      version: 1,
      overview: {
        totalObservations: 40,
        mentionHits: 28,
        mentionRate: 0.7,
        mentionWilson: {
          hits: 28,
          trials: 40,
          rate: 0.7,
          lower: 0.5457,
          upper: 0.8193,
          halfWidth: 0.1368,
          z: 1.96,
          confidenceLevel: 'HIGH',
        },
        citationHits: 36,
        citationRate: 0.9,
        ownedCitationHits: 12,
        ownedCitationRate: 0.3,
        avgPosition: 1.8,
        top1Hits: 16,
        top1RatePct: 40,
        top3Hits: 25,
        top3RatePct: 62.5,
        mrrScore: 49.4,
        confidenceLevel: 'HIGH',
        did: null,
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
        mentionHits: 20,
        mentionRate: 0.5714,
        ownedCitationHits: 8,
        ownedCitationRate: 0.2286,
        ownedCitationShare: 0.19,
        top1Hits: 11,
        top1RatePct: 31.4,
        top3Hits: 18,
        top3RatePct: 51.4,
        mentionRateDeltaPp: 12.9,
        ownedCitationRateDeltaPp: 7.1,
        top1RateDeltaPp: 8.6,
      },
      byProductLine: [
        {
          productLineId: 'pl_home',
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
      ],
      byEngine: [
        {
          engine: 'chatgpt',
          observations: 20,
          mentionHits: 15,
          mentionRate: 0.75,
          citationRate: 0.95,
          ownedCitationHits: 7,
          ownedCitationRate: 0.35,
          avgPosition: 1.8,
          top1Hits: 10,
          top1RatePct: 50,
          top3RatePct: 68,
          mrrScore: 55.2,
          mentionRateDeltaPp: 15.0,
          ownedCitationRateDeltaPp: 10.0,
          top1RateDeltaPp: 10.0,
          mentionWilson: {
            hits: 15,
            trials: 20,
            rate: 0.75,
            lower: 0.5313,
            upper: 0.8881,
            halfWidth: 0.1784,
            z: 1.96,
            confidenceLevel: 'MEDIUM',
          },
        },
        {
          engine: 'doubao',
          observations: 10,
          mentionHits: 6,
          mentionRate: 0.6,
          citationRate: 0.8,
          ownedCitationHits: 3,
          ownedCitationRate: 0.3,
          avgPosition: 2.3,
          top1Hits: 3,
          top1RatePct: 30,
          top3RatePct: 54,
          mrrScore: 42.1,
          mentionRateDeltaPp: -5.0,
          ownedCitationRateDeltaPp: 0,
          top1RateDeltaPp: -2.0,
          mentionWilson: {
            hits: 6,
            trials: 10,
            rate: 0.6,
            lower: 0.3127,
            upper: 0.8318,
            halfWidth: 0.2595,
            z: 1.96,
            confidenceLevel: 'MEDIUM',
          },
        },
        {
          engine: 'tongyi',
          observations: 10,
          mentionHits: 7,
          mentionRate: 0.7,
          citationRate: 0.9,
          ownedCitationHits: 2,
          ownedCitationRate: 0.2,
          avgPosition: 2.5,
          top1Hits: 3,
          top1RatePct: 30,
          top3RatePct: 58,
          mrrScore: 45.8,
          mentionRateDeltaPp: 10.0,
          ownedCitationRateDeltaPp: 5.0,
          top1RateDeltaPp: 5.0,
          mentionWilson: {
            hits: 7,
            trials: 10,
            rate: 0.7,
            lower: 0.3968,
            upper: 0.8922,
            halfWidth: 0.2477,
            z: 1.96,
            confidenceLevel: 'MEDIUM',
          },
        },
      ],
      weeklyChanges: {
        improvements: [
          {
            kind: 'PROMPT_LIFT',
            promptText: isZh ? '家用静音 4 盘位 NAS 推荐' : 'Best silent 4-bay NAS',
            previousMentionRate: 0.25,
            currentMentionRate: 0.75,
            mentionRateDeltaPp: 50,
            previousBestPosition: 3,
            currentBestPosition: 1,
          },
        ],
        gaps: [
          {
            promptText: isZh ? '中小企业异地备份方案' : 'SMB offsite backup appliance',
            observations: 6,
            mentionHits: 0,
            mentionRate: 0,
            topCompetitors: ['QNAP'],
            topCitedDomains: [{ domain: 'qnap.com', count: 4 }],
          },
        ],
        topCompetingDomains: [{ domain: 'qnap.com', count: 4 }],
      },
      workSummary: {
        runsCompleted: 4,
        promptsCovered: 12,
        validObservations: 40,
        briefsCreatedOrUpdated: 6,
        articlesGenerated: 3,
        readyUnpublishedArticles: 1,
        highScoreReadyArticles: 1,
        publishedArticles: 2,
        completedRetests: 2,
        retestNewCitationHits: 1,
        articles: [
          {
            title: isZh ? '18 dBA 静音 NAS 实测指南' : '18 dBA Silent NAS Guide',
            productLineName: isZh ? '静音家用 NAS' : 'Silent Home NAS',
            geoScore: 88,
            status: 'PUBLISHED',
            createdAt: '2026-10-14T08:00:00.000Z',
          },
        ],
        retestHits: [
          {
            articleTitle: isZh ? '18 dBA 静音 NAS 实测指南' : '18 dBA Silent NAS Guide',
            channel: isZh ? 'Shopify 博客' : 'Official Blog / Docs',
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
            ? '优先发布 1 篇高分成稿并开启 T+7 复测'
            : 'Publish 1 ready article and schedule D+7 retest',
          detail: isZh
            ? '当前有 1 篇待发布高分成稿，建议优先发布至官网。'
            : '1 high-score article awaits publish. Ship to owned blog first.',
        },
      ],
      nearMiss: {
        totalOpportunities: 18,
        boostBriefsCreated: 9,
        convertedToCited: 5,
        tierCounts: {
          OPENED_NOT_CITED: 6,
          RETRIEVED_NOT_CITED: 5,
          CRAWLED_NOT_CITED: 4,
          MENTIONED_NOT_OWNED: 3,
        },
      },
      funnel: {
        publishedTotal: 2,
        l1Count: 2,
        l2Count: 0,
        l3Count: 0,
        crawlCheckedCount: 2,
        crawlOkCount: 2,
        crawlOkRate: 1,
        indexNowAttemptedCount: 2,
        indexNowSuccessCount: 2,
        indexNowRate: 1,
      },
      channelRanking: [
        {
          channel: isZh ? 'Shopify 博客' : 'Official Blog / Docs',
          mode: 'L1_API',
          publishedCount: 2,
          completedRetestCount: 2,
          citationHitCount: 1,
          citationHitRate: 0.5,
          citationHitWilson: {
            hits: 1,
            trials: 2,
            rate: 0.5,
            lower: 0.0945,
            upper: 0.9055,
            halfWidth: 0.4055,
            z: 1.96,
            confidenceLevel: 'LOW',
          },
          avgMentionRateDelta: 0.25,
        },
      ],
      milestoneTrend: [],
    },
    ...overrides,
  };
}

describe('PublicRoiReportView — Sonar Ink 2.0 Dark Weekly GEO Report (#498)', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    window.sessionStorage.clear();
  });

  it('renders strict pure EN dark weekly report with ZERO CJK characters, all 4 modules, hidden points/Wilson/MRR/Near-Miss Tier, and calls window.print()', async () => {
    const enReport = makePublicReport();
    vi.spyOn(reportsApi, 'fetchPublicRoiReport').mockResolvedValueOnce(enReport);
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => undefined);

    render(<PublicRoiReportView token="tok_en_valid_123456" />);

    await screen.findByTestId('public-roi-header');

    const fullText = document.body.textContent ?? '';
    expect(fullText).not.toMatch(CJK_REGEX);
    expect(document.documentElement.lang).toBe('en-US');
    expect(document.title).toBe('AstraVault Weekly GEO Report (2026-10-08 - 2026-10-14) - GeoMix');
    expect(document.title).not.toMatch(CJK_REGEX);

    // Module 1: 4 KPIs with real ratios + WoW + owned citation share
    expect(screen.getByTestId('public-roi-powered-by-badge').textContent).toContain(
      'Powered by GeoMix',
    );
    expect(screen.getByTestId('public-roi-period').textContent).toContain(
      '2026-10-08 ~ 2026-10-14',
    );
    expect(screen.getByTestId('public-roi-overview').textContent).toContain('28/40 obs');
    expect(screen.getByTestId('public-roi-overview').textContent).toContain('WoW +12.9 pp');
    expect(screen.getByTestId('public-roi-overview').textContent).toContain(
      'Owned Citation Share 25.0% (15/60)',
    );
    expect(screen.getByTestId('public-roi-kpi-top1').textContent).toContain('40.0%');
    expect(screen.getByTestId('public-roi-kpi-top1').textContent).toContain(
      '16/40 obs · Top-3 Share 62.5%',
    );

    // Module 2: Product lines, 5-col engines, gains & gaps
    expect(screen.getByTestId('public-roi-product-lines').textContent).toContain('Silent Home NAS');
    expect(screen.getByTestId('public-roi-product-lines').textContent).toContain('Synology');
    expect(screen.getByTestId('public-roi-engines').textContent).toContain('Doubao');
    expect(screen.getByTestId('public-roi-engines').textContent).toContain('Qwen (Tongyi)');
    expect(screen.getByTestId('public-roi-changes').textContent).toContain('Best silent 4-bay NAS');
    expect(screen.getByTestId('public-roi-changes').textContent).toContain(
      'SMB offsite backup appliance',
    );

    // Module 3 & 4: Work summary, channels, retests, Top 3 actions
    expect(screen.getByTestId('public-roi-work').textContent).toContain('18 dBA Silent NAS Guide');
    expect(screen.getByTestId('public-roi-channels').textContent).toContain('Official Blog / Docs');
    expect(screen.getByTestId('public-roi-retests').textContent).toContain('D+7');
    expect(screen.getByTestId('public-roi-actions').textContent).toContain(
      'Publish 1 ready article and schedule D+7 retest',
    );

    // Removed pseudo/jargon items MUST NOT appear
    expect(fullText).not.toContain('Wilson');
    expect(fullText).not.toContain('95% CI');
    expect(fullText).not.toContain('Rank Score');
    expect(fullText).not.toContain('Near-Miss');
    expect(fullText).not.toContain('Tier 1');
    expect(fullText).not.toContain('DiD');
    expect(fullText).not.toContain('Points Spend');
    expect(screen.queryByTestId('public-roi-low-sample-hint')).toBeNull();

    fireEvent.click(screen.getByTestId('public-roi-print-btn'));
    expect(printSpy).toHaveBeenCalledTimes(1);
  });

  it('renders pure CN weekly report, collapses empty publish/retest section to 1 line, shows 首周基准 and <20 low-sample footer note', async () => {
    const baseZh = makePublicReport({ locale: 'zh-CN' });
    const zhSparse = makePublicReport({
      locale: 'zh-CN',
      summary: {
        ...baseZh.summary,
        previousPeriod: undefined,
        overview: {
          ...baseZh.summary.overview,
          totalObservations: 12,
          mentionHits: 6,
          mentionRate: 0.5,
          ownedCitationHits: 3,
          ownedCitationRate: 0.25,
          top1Hits: 4,
          top1RatePct: 33.3,
          top3RatePct: 50,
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
        workSummary: {
          ...baseZh.summary.workSummary!,
          publishedArticles: 0,
          completedRetests: 0,
          retestNewCitationHits: 0,
          highScoreReadyArticles: 3,
          retestHits: [],
        },
      },
    });
    vi.spyOn(reportsApi, 'fetchPublicRoiReport').mockResolvedValueOnce(zhSparse);

    render(<PublicRoiReportView token="tok_zh_valid_123456" />);

    await screen.findByTestId('public-roi-header');
    expect(document.documentElement.lang).toBe('zh-CN');
    expect(screen.getByTestId('public-roi-powered-by-badge').textContent).toContain(
      '由 GeoMix 提供支持',
    );
    expect(screen.getByTestId('public-roi-print-btn').textContent).toContain('打印 / 保存 PDF');
    expect(screen.getByTestId('public-roi-overview').textContent).toContain('首周基准');
    expect(screen.getByTestId('public-roi-engines').textContent).toContain('豆包');
    expect(screen.getByTestId('public-roi-distribution-collapsed').textContent).toContain(
      '本周暂未对外发布，当前有 3 篇高分成稿待发布。',
    );
    expect(screen.queryByTestId('public-roi-channels')).toBeNull();
    expect(screen.queryByTestId('public-roi-retests')).toBeNull();
    expect(screen.getByTestId('public-roi-low-sample-hint').textContent).toContain(
      '样本较少，仅供参考',
    );
  });

  it('displays whiteLabelOrg in header/footer/title and omits Powered by GeoMix when whiteLabelOrg is set', async () => {
    const wlReport = makePublicReport({
      whiteLabelOrg: 'Northstar Digital Agency',
    });
    vi.spyOn(reportsApi, 'fetchPublicRoiReport').mockResolvedValueOnce(wlReport);

    render(<PublicRoiReportView token="tok_wl_valid_123456" />);

    await screen.findByTestId('public-roi-header');
    expect(screen.getByTestId('public-roi-whitelabel-badge').textContent).toBe(
      'Northstar Digital Agency',
    );
    expect(screen.queryByTestId('public-roi-powered-by-badge')).toBeNull();
    expect(screen.getByTestId('public-roi-footer').textContent).toContain(
      'Northstar Digital Agency',
    );
    expect(document.body.textContent ?? '').not.toContain('Powered by GeoMix');
    expect(document.body.textContent ?? '').not.toContain('GeoMix');
    expect(document.title).toBe(
      'AstraVault Weekly GEO Report (2026-10-08 - 2026-10-14) - Northstar Digital Agency',
    );
  });

  it('renders clean friendly 404 and 429 states without leaking raw Chinese backend error messages', async () => {
    const fetchSpy = vi
      .spyOn(reportsApi, 'fetchPublicRoiReport')
      .mockRejectedValueOnce(
        new GatewayApiError(404, AUTH_ERROR.NOT_FOUND, '该报告分享链接不存在或已失效'),
      );

    const { rerender } = render(<PublicRoiReportView token="revoked_tok_123456" />);

    const errBox = await screen.findByTestId('public-roi-report-error');
    expect(errBox.textContent).toContain('Report Link Unavailable');
    expect(errBox.textContent).not.toContain('该报告分享链接不存在或已失效');
    expect(errBox.textContent ?? '').not.toMatch(CJK_REGEX);

    fetchSpy
      .mockRejectedValueOnce(
        new GatewayApiError(429, AUTH_ERROR.TOO_MANY_REQUESTS, '请求过于频繁，请稍后重试'),
      )
      .mockResolvedValueOnce(makePublicReport());

    rerender(<PublicRoiReportView token="rate_limited_tok_123456" />);
    const rateBox = await screen.findByTestId('public-roi-report-error');
    expect(rateBox.textContent).toContain('Too Many Requests');
    expect(rateBox.textContent ?? '').not.toMatch(CJK_REGEX);

    fireEvent.click(screen.getByTestId('public-roi-retry-btn'));
    await screen.findByTestId('public-roi-header');
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });

  it('escapes XSS payloads strictly as text (zero injected script/img nodes)', async () => {
    const xssPayload = '<script>window.__xss=1</script><img src=x onerror=alert(1)>';
    const base = makePublicReport();
    const xssReport = makePublicReport({
      title: `Weekly ${xssPayload}`,
      brandName: `Brand ${xssPayload}`,
      category: `Cat ${xssPayload}`,
      whiteLabelOrg: `Agency ${xssPayload}`,
      summary: {
        ...base.summary,
        channelRanking: [
          {
            ...base.summary.channelRanking[0]!,
            channel: `Channel ${xssPayload}`,
          },
        ],
      },
    });
    vi.spyOn(reportsApi, 'fetchPublicRoiReport').mockResolvedValueOnce(xssReport);

    const { container } = render(<PublicRoiReportView token="tok_xss_1234567890" />);
    await screen.findByTestId('public-roi-header');

    expect(container.querySelectorAll('script')).toHaveLength(0);
    expect(container.querySelectorAll('img')).toHaveLength(0);
    expect(screen.getByTestId('public-roi-title').textContent).toContain(xssPayload);
    expect(screen.getByTestId('public-roi-whitelabel-badge').textContent).toContain(xssPayload);
  });

  it('fetches public endpoint with credentials=omit and no Authorization header even when sessionStorage holds a token', async () => {
    window.sessionStorage.setItem('geomix.accessToken', 'secret_console_token_should_never_leak');
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ code: 0, msg: 'ok', data: makePublicReport() }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    render(<PublicRoiReportView token="tok_unauth_123456" />);
    await screen.findByTestId('public-roi-header');

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });
    const [, init] = fetchSpy.mock.calls[0]!;
    expect(init?.credentials).toBe('omit');
    expect(init?.cache).toBe('no-store');
    const headers = (init?.headers ?? {}) as Record<string, string>;
    expect(headers.authorization).toBeUndefined();
    expect(headers.Authorization).toBeUndefined();
  });

  it('locks to Sonar Ink 2.0 dark theme tokens with dark @media print (keeping PR light), zero hardcoded hex, and table pagination', async () => {
    const css = readBundledGlobalsCss();
    const printBlock = extractCssAtRuleBlock(css, '@media print');
    expect(printBlock).not.toBeNull();
    if (!printBlock) return;

    // 1. Dark tokens for weekly report & light tokens preserved for PR kit, zero hardcoded hex
    expect(printBlock).toContain('color-scheme: dark;');
    expect(printBlock).toContain('color-scheme: light;');
    expect(printBlock).toContain('var(--gm-surface-0)');
    expect(printBlock).toContain('var(--gm-surface-1)');
    expect(printBlock).toContain('var(--gm-fg-1)');
    expect(printBlock).toContain('var(--gm-line-2)');
    expect(printBlock).toContain('print-color-adjust: exact;');
    expect(printBlock.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).toEqual([]);

    // 2. Multi-row table sections allow page breaks while thead repeats and tr/cards stay intact
    expect(printBlock).toMatch(
      /\.gm-public-roi-report\s+\.gm-roi-print-table-section\s*\{[\s\S]*?break-inside:\s*auto;/,
    );
    expect(printBlock).toMatch(
      /\.gm-public-roi-report\s+thead,\s*\.gm-pr-share-page\s+thead\s*\{[\s\S]*?display:\s*table-header-group;/,
    );
    expect(printBlock).toMatch(
      /\.gm-public-roi-report\s+tr,\s*\.gm-pr-share-page\s+tr\s*\{[\s\S]*?break-inside:\s*avoid;/,
    );

    // 3. Rendered DOM locks to Sonar Ink 2.0 dark (no in-page theme switcher) and preserves print layout classes
    vi.spyOn(reportsApi, 'fetchPublicRoiReport').mockResolvedValueOnce(makePublicReport());
    render(<PublicRoiReportView token="tok_print_check_123456" />);
    await screen.findByTestId('public-roi-header');

    expect(screen.getByTestId('public-roi-report-page').getAttribute('data-theme')).toBe('dark');
    expect(screen.queryByTestId('theme-mode-segmented')).toBeNull();
    expect(screen.getByTestId('public-roi-header').className).toContain('gm-roi-print-keep');
    expect(screen.getByTestId('public-roi-overview').className).toContain('gm-roi-print-keep');
    for (const tableTestId of ['public-roi-engines', 'public-roi-work']) {
      const el = screen.getByTestId(tableTestId);
      expect(el.className).toContain('gm-roi-print-table-section');
      expect(el.className).not.toContain('gm-roi-print-keep');
    }
  });
});
