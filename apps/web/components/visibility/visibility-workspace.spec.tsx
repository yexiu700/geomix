// @vitest-environment jsdom
import type {
  BrandRecord,
  GeoBriefRecord,
  VisibilityCitationListResponse,
  VisibilityEngineAvailabilityResponse,
  VisibilityOpportunitiesResponse,
  VisibilityOverviewResponse,
  VisibilityRunDetailRecord,
  VisibilityRunListResponse,
} from '@geomix/shared';
import { API_ERROR, CITATION_SOURCE_KINDS } from '@geomix/shared';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as brandsApi from '../../lib/brands';
import * as briefsApi from '../../lib/briefs';
import { GatewayApiError } from '../../lib/envelope';
import * as studioApi from '../../lib/studio';
import * as freshnessLib from '../../lib/tab-freshness';
import * as visibilityApi from '../../lib/visibility';
import { useWorkspaceStore } from '../../lib/workspace-store';
import { ConsoleProvider, type ConsoleContextValue } from '../shell/console-context';
import { VisibilityWorkspace } from './visibility-workspace';

const mockConfirm = vi.fn();
const mockNotifySuccess = vi.fn();
const mockNotifyError = vi.fn();

vi.mock('../crud/ux-feedback', () => ({
  useUxFeedback: () => ({
    confirm: mockConfirm,
    notifySuccess: mockNotifySuccess,
    notifyWarning: vi.fn(),
    notifyError: mockNotifyError,
  }),
}));

const DUAL_BRAND: BrandRecord = {
  id: 'brand_dual_1',
  name: '极光NAS',
  category: '家用NAS',
  truthAgreementSignedAt: '2026-11-18T00:00:00.000Z',
  createdAt: '2026-11-18T00:00:00.000Z',
  updatedAt: '2026-11-18T00:00:00.000Z',
  markets: [
    {
      id: 'bm_cn_1',
      brandId: 'brand_dual_1',
      market: 'CN',
      locale: 'zh-CN',
      region: 'CN',
      localBrandName: '极光NAS',
      aliases: ['JiguangNAS'],
      ownedDomains: ['jiguangnas.cn'],
      competitors: [{ name: '群晖', aliases: ['Synology'], domains: ['synology.com'] }],
      seedPrompts: ['家用静音四盘位NAS推荐', '客厅静音NAS功耗对比'],
      createdAt: '2026-11-18T00:00:00.000Z',
      updatedAt: '2026-11-18T00:00:00.000Z',
    },
    {
      id: 'bm_gl_1',
      brandId: 'brand_dual_1',
      market: 'GLOBAL',
      locale: 'en-US',
      region: 'US',
      localBrandName: 'AuroraNAS',
      aliases: ['Aurora NAS'],
      ownedDomains: ['auroranas.com'],
      competitors: [{ name: 'Synology', aliases: [], domains: ['synology.com'] }],
      seedPrompts: ['Best quiet 4-bay NAS for home office'],
      createdAt: '2026-11-18T00:00:00.000Z',
      updatedAt: '2026-11-18T00:00:00.000Z',
    },
  ],
};

const CN_ENGINES_RES: VisibilityEngineAvailabilityResponse = {
  collector: 'fake',
  market: 'CN',
  checkedAt: '2026-11-20T00:00:00.000Z',
  refreshIntervalMs: 300_000,
  engines: [
    {
      key: 'deepseek',
      label: 'DeepSeek',
      domestic: true,
      market: 'CN',
      available: true,
      status: 'online',
      defaultChecked: true,
      unavailableReason: null,
    },
    {
      key: 'doubao',
      label: '豆包',
      domestic: true,
      market: 'CN',
      available: true,
      status: 'online',
      defaultChecked: true,
      unavailableReason: null,
    },
    {
      key: 'yuanbao',
      label: '腾讯元宝',
      domestic: true,
      market: 'CN',
      available: false,
      status: 'offline',
      defaultChecked: false,
      unavailableReason: '暂未上线',
    },
    {
      key: 'tongyi',
      label: '通义千问',
      domestic: true,
      market: 'CN',
      available: false,
      status: 'offline',
      defaultChecked: false,
      unavailableReason: '暂未上线',
    },
  ],
};

const GLOBAL_ENGINES_RES: VisibilityEngineAvailabilityResponse = {
  collector: 'fake',
  market: 'GLOBAL',
  checkedAt: '2026-11-20T00:00:00.000Z',
  refreshIntervalMs: 300_000,
  engines: [
    {
      key: 'chatgpt',
      label: 'ChatGPT',
      domestic: false,
      market: 'GLOBAL',
      available: true,
      status: 'online',
      defaultChecked: true,
      unavailableReason: null,
    },
    {
      key: 'perplexity',
      label: 'Perplexity',
      domestic: false,
      market: 'GLOBAL',
      available: true,
      status: 'online',
      defaultChecked: true,
      unavailableReason: null,
    },
    {
      key: 'claude',
      label: 'Claude',
      domestic: false,
      market: 'GLOBAL',
      available: true,
      status: 'online',
      defaultChecked: true,
      unavailableReason: null,
    },
    {
      key: 'gemini',
      label: 'Gemini',
      domestic: false,
      market: 'GLOBAL',
      available: true,
      status: 'online',
      defaultChecked: true,
      unavailableReason: null,
    },
    {
      key: 'google_aio',
      label: 'Google AI Overviews',
      domestic: false,
      market: 'GLOBAL',
      available: true,
      status: 'online',
      defaultChecked: true,
      unavailableReason: null,
    },
  ],
};

const CN_OVERVIEW_RES: VisibilityOverviewResponse = {
  profileId: 'bm_cn_1',
  brandId: 'brand_dual_1',
  brandMarketId: 'bm_cn_1',
  market: 'CN',
  metrics: {
    completedChecks: 4,
    mentionedChecks: 3,
    visibilityPct: 75,
    avgPosition: 1.5,
    top1RatePct: 50,
    top3RatePct: 75,
    mrrScore: 62.5,
    sentimentSummary: {
      positive: 2,
      neutral: 1,
      mixed: 0,
      negative: 0,
      total: 3,
      positivePct: 66.7,
      negativePct: 0,
    },
    totalCitations: 3,
    ownedCitations: 1,
    ownedCitationChecks: 1,
    ownedCitationRatePct: 33.3,
    ownedCitationCheckRatePct: 25,
    shareOfVoice: {
      totalMentions: 5,
      brandMentions: 3,
      brandSharePct: 60,
      entries: [
        { name: '极光NAS', isBrand: true, mentions: 3, sharePct: 60 },
        { name: '群晖', isBrand: false, mentions: 2, sharePct: 40 },
      ],
    },
    topDomains: [],
  },
  trend: [
    {
      date: '2026-11-19',
      engine: 'all',
      completedChecks: 2,
      mentionedChecks: 1,
      visibilityPct: 50,
    },
    {
      date: '2026-11-20',
      engine: 'all',
      completedChecks: 2,
      mentionedChecks: 2,
      visibilityPct: 100,
    },
  ],
  byEngine: [
    {
      engine: 'deepseek',
      completedChecks: 2,
      mentionedChecks: 2,
      visibilityPct: 100,
      avgPosition: 1,
      top1RatePct: 100,
      top3RatePct: 100,
      mrrScore: 100,
    },
    {
      engine: 'doubao',
      completedChecks: 2,
      mentionedChecks: 1,
      visibilityPct: 50,
      avgPosition: 2,
      top1RatePct: 0,
      top3RatePct: 50,
      mrrScore: 25,
    },
  ],
};

const GLOBAL_OVERVIEW_RES: VisibilityOverviewResponse = {
  ...CN_OVERVIEW_RES,
  profileId: 'bm_gl_1',
  brandMarketId: 'bm_gl_1',
  market: 'GLOBAL',
  metrics: {
    ...CN_OVERVIEW_RES.metrics,
    visibilityPct: 40,
    completedChecks: 5,
    mentionedChecks: 2,
  },
  byEngine: [
    {
      engine: 'chatgpt',
      completedChecks: 3,
      mentionedChecks: 1,
      visibilityPct: 33.3,
      avgPosition: 2,
    },
    {
      engine: 'perplexity',
      completedChecks: 2,
      mentionedChecks: 1,
      visibilityPct: 50,
      avgPosition: 1,
    },
  ],
};

const SAMPLE_RUN_DETAIL: VisibilityRunDetailRecord = {
  id: 'vrun_sample_1',
  profileId: 'bm_cn_1',
  profileName: '极光NAS',
  brandName: '极光NAS',
  brandId: 'brand_dual_1',
  brandMarketId: 'bm_cn_1',
  market: 'CN',
  keywordId: null,
  keywordMain: null,
  name: 'CN首轮监测',
  engines: ['deepseek', 'doubao'],
  prompts: ['家用静音四盘位NAS推荐'],
  questionIds: [],
  triggerType: 'MANUAL',
  retestArticleId: null,
  totalChecks: 2,
  doneCount: 2,
  failCount: 0,
  skipCount: 0,
  unitPrice: 2,
  frozenPoints: 4,
  settledPoints: 4,
  releasedPoints: 0,
  reservationId: null,
  status: 'COMPLETED',
  visibilityPct: 100,
  lastError: null,
  createdAt: '2026-11-20T06:00:00.000Z',
  updatedAt: '2026-11-20T06:01:00.000Z',
  finishedAt: '2026-11-20T06:01:00.000Z',
  metrics: CN_OVERVIEW_RES.metrics,
  observations: [
    {
      id: 'obs_1',
      runId: 'vrun_sample_1',
      profileId: 'bm_cn_1',
      brandId: 'brand_dual_1',
      brandMarketId: 'bm_cn_1',
      market: 'CN',
      questionId: null,
      promptText: '家用静音四盘位NAS推荐',
      engine: 'deepseek',
      status: 'SUCCESS',
      collectorKind: 'fake',
      answerText: '1. 极光NAS：静音且功耗低。\n2. 群晖：生态成熟。',
      brandMentioned: true,
      brandPosition: 1,
      brandSentiment: 'positive',
      brandPassage: '1. 极光NAS：静音且功耗低。',
      competitorHits: [{ name: '群晖', mentioned: true, position: 2, sentiment: 'neutral' }],
      fanOutQueries: ['安静NAS', '四盘位NAS'],
      judgeModel: 'fake',
      tokensIn: 10,
      tokensOut: 10,
      error: null,
      checkedAt: '2026-11-20T06:01:00.000Z',
      createdAt: '2026-11-20T06:00:00.000Z',
      citations: [
        {
          id: 'cite_1',
          url: 'https://jiguangnas.cn/specs',
          domain: 'jiguangnas.cn',
          title: '极光NAS参数',
          snippet: '实测噪音 19dB',
          sourceKind: 'OWNED',
          position: 1,
          createdAt: '2026-11-20T06:01:00.000Z',
        },
      ],
    },
  ],
};

const SAMPLE_RUNS_RES: VisibilityRunListResponse = {
  page: 1,
  pageSize: 25,
  total: 1,
  items: [SAMPLE_RUN_DETAIL],
};

const SAMPLE_CITATIONS_RES: VisibilityCitationListResponse = {
  page: 1,
  pageSize: 25,
  total: 2,
  totalCitations: 3,
  sourceBreakdown: {
    OWNED: 1,
    COMPETITOR: 1,
    SOCIAL: 1,
    AUTHORITY: 0,
    ECOMMERCE: 0,
    OTHER: 0,
  },
  items: [
    {
      domain: 'synology.com',
      sourceKind: 'COMPETITOR',
      citationCount: 2,
      questionCount: 1,
      topUrls: [
        { url: 'https://synology.com/review', title: '群晖对比页', count: 2 },
        { url: 'javascript:alert(1)', title: '恶意脚本测试链接', count: 1 },
      ],
    },
  ],
};

const SAMPLE_OPPS_RES: VisibilityOpportunitiesResponse = {
  gaps: [
    {
      promptText: '入门四盘位NAS推荐',
      questionId: null,
      competitors: ['群晖'],
      engines: ['deepseek'],
      observationCount: 1,
      observationIds: ['obs_gap_1'],
      mentionedChecks: 0,
      totalChecks: 1,
      latestCheckedAt: '2026-11-20T06:00:00.000Z',
    },
  ],
  fanOutQueries: [
    {
      query: '安静NAS',
      frequency: 3,
      sourcePrompts: ['家用静音四盘位NAS推荐'],
      engines: ['deepseek'],
      brandMentionedPct: 66.7,
    },
    {
      query: '家用NAS功耗',
      frequency: 2,
      sourcePrompts: ['家用静音四盘位NAS推荐'],
      engines: ['doubao'],
      brandMentionedPct: 50,
    },
  ],
};

const SAMPLE_ACCOUNT: ConsoleContextValue['account'] = {
  id: 'u-vis-1',
  username: 'demo',
  nickname: '演示用户',
  role: 'MERCHANT',
  tenant: {
    id: 't-vis-1',
    name: '演示租户',
    expiresAt: '2027-12-31T00:00:00.000Z',
    isActive: true,
    readOnly: false,
  },
};

function makeConsoleContext(overrides?: Partial<ConsoleContextValue>): ConsoleContextValue {
  return {
    account: SAMPLE_ACCOUNT,
    readOnly: false,
    wallet: {
      points: 200,
      pointsReserved: 0,
      available: 200,
      money: '0.00',
      billingMode: 'SHADOW',
      billingModeSource: 'global',
      tenantBillingMode: null,
    },
    walletLoading: false,
    openCreateBrandModal: vi.fn(),
    openEnableMarketModal: vi.fn(),
    refreshWallet: vi.fn(async () => undefined),
    navigateWorkspace: vi.fn(),
    ...overrides,
  };
}

describe('VisibilityWorkspace 3-Tab dual-market UI', () => {
  beforeEach(() => {
    useWorkspaceStore.getState().reset();
    mockConfirm.mockReset();
    mockNotifySuccess.mockReset();
    mockNotifyError.mockReset();
    window.history.replaceState(null, '', '/visibility');
    vi.spyOn(briefsApi, 'fetchBriefs').mockResolvedValue({ items: [], total: 0 });
    vi.spyOn(visibilityApi, 'fetchVisibilityNearMiss').mockResolvedValue({
      brandId: 'brand_dual_1',
      market: 'CN',
      days: 14,
      total: 0,
      tierCounts: {
        OPENED_NOT_CITED: 0,
        RETRIEVED_NOT_CITED: 0,
        CRAWLED_NOT_CITED: 0,
        MENTIONED_NOT_OWNED: 0,
      },
      hasRawRetrievalSignals: false,
      items: [],
    });
    vi.spyOn(brandsApi, 'getBrandFacts').mockResolvedValue({
      brandId: 'brand_dual_1',
      truthAgreementSignedAt: '2026-11-18T00:00:00.000Z',
      totalChars: 0,
      vectorIndexRequired: false,
      vectorIndexed: false,
      items: [],
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders cold-load Skeleton without 0% / 0 点 / 免费体验期 flash while brandsLoading=true', () => {
    useWorkspaceStore.setState({ brandsLoading: true, brandsLoaded: false, brands: [] });

    render(
      <ConsoleProvider value={makeConsoleContext({ walletLoading: true, wallet: null })}>
        <VisibilityWorkspace />
      </ConsoleProvider>,
    );

    const loadingEl = screen.getByTestId('visibility-loading');
    expect(loadingEl.getAttribute('aria-busy')).toBe('true');
    expect(loadingEl.textContent).not.toContain('0 点');
    expect(loadingEl.textContent).not.toContain('免费体验期');
    expect(loadingEl.textContent).not.toContain('0.0%');
  });

  it('switches 3 tabs cleanly, enforces CN (8) vs GLOBAL (5) isolation with AbortController anti-race, and pre-checks only online engines', async () => {
    useWorkspaceStore.setState({
      brands: [DUAL_BRAND],
      brandsLoading: false,
      brandsLoaded: true,
      brandsError: null,
      activeBrandId: 'brand_dual_1',
      activeMarket: 'CN',
      contextEpoch: 1,
    });

    let resolveDelayedCnOverview!: (val: VisibilityOverviewResponse) => void;
    let cnOverviewSignal: AbortSignal | undefined;
    let overviewCalls = 0;

    vi.spyOn(visibilityApi, 'fetchVisibilityOverview').mockImplementation(
      (_bid, market, _p, opts) => {
        overviewCalls += 1;
        if (market === 'CN' && overviewCalls === 1) {
          return Promise.resolve(CN_OVERVIEW_RES);
        }
        if (market === 'CN') {
          cnOverviewSignal = opts?.signal;
          return new Promise((resolve) => {
            resolveDelayedCnOverview = resolve;
          });
        }
        return Promise.resolve(GLOBAL_OVERVIEW_RES);
      },
    );
    vi.spyOn(visibilityApi, 'fetchVisibilityEngines').mockImplementation(async (_bid, market) =>
      market === 'CN' ? CN_ENGINES_RES : GLOBAL_ENGINES_RES,
    );
    vi.spyOn(visibilityApi, 'fetchVisibilityRuns').mockResolvedValue(SAMPLE_RUNS_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityRunDetail').mockResolvedValue(SAMPLE_RUN_DETAIL);
    vi.spyOn(visibilityApi, 'fetchVisibilityCitations').mockResolvedValue(SAMPLE_CITATIONS_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityOpportunities').mockResolvedValue(SAMPLE_OPPS_RES);

    render(
      <ConsoleProvider value={makeConsoleContext()}>
        <VisibilityWorkspace />
      </ConsoleProvider>,
    );

    // Tab 1: CN SonarDial excludes 2 offline engines from polygon (2 online spokes + offline legend) (#411, #460)
    await waitFor(() => {
      expect(document.querySelector('.gm-sonar')?.getAttribute('data-engine-count')).toBe('2');
    });
    expect(screen.getByTestId('sonar-offline-engines').textContent).toContain('暂未上线');
    expect(screen.getAllByText('75.0%').length).toBeGreaterThan(0);

    // Switch to Tab 2 (Runs): 4 CN engines, ONLY 2 online pre-checked, 2 offline disabled with 暂未上线
    fireEvent.click(screen.getByTestId('visibility-tab-runs'));
    expect(window.location.search).toContain('tab=runs');

    await waitFor(() => {
      expect(screen.getByTestId('engine-option-deepseek')).toBeTruthy();
      expect(screen.getByTestId('engine-option-yuanbao')).toBeTruthy();
    });
    expect(document.querySelectorAll('[data-testid^="engine-option-"]')).toHaveLength(4);
    expect(screen.queryByTestId('engine-option-chatgpt')).toBeNull();

    const deepseekBox = within(screen.getByTestId('engine-option-deepseek')).getByRole('checkbox');
    const yuanbaoBox = within(screen.getByTestId('engine-option-yuanbao')).getByRole('checkbox');
    expect((deepseekBox as HTMLInputElement).checked).toBe(true);
    expect((yuanbaoBox as HTMLInputElement).checked).toBe(false);
    expect((yuanbaoBox as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByTestId('engine-option-yuanbao').textContent).toContain('暂未上线');

    // Trigger a delayed CN overview request, then immediately switch global market to GLOBAL
    fireEvent.click(screen.getByTestId('visibility-tab-overview'));
    fireEvent.click(screen.getByText('30 天'));
    expect(cnOverviewSignal?.aborted).toBe(false);

    act(() => {
      useWorkspaceStore.getState().setActiveMarket('GLOBAL');
    });

    // Previous in-flight CN request MUST be aborted!
    expect(cnOverviewSignal?.aborted).toBe(true);

    // Late resolution of stale CN response must be ignored; GLOBAL 5 spokes & 40.0% must win
    await act(async () => {
      resolveDelayedCnOverview(CN_OVERVIEW_RES);
    });

    await waitFor(() => {
      expect(document.querySelector('.gm-sonar')?.getAttribute('data-engine-count')).toBe('5');
      expect(screen.getAllByText('40.0%').length).toBeGreaterThan(0);
    });

    // Switch to Tab 2 on GLOBAL: strictly 5 GLOBAL engines, zero CN engines
    fireEvent.click(screen.getByTestId('visibility-tab-runs'));
    await waitFor(() => {
      expect(document.querySelectorAll('[data-testid^="engine-option-"]')).toHaveLength(5);
    });
    expect(screen.getByTestId('engine-option-chatgpt')).toBeTruthy();
    expect(screen.queryByTestId('engine-option-deepseek')).toBeNull();
  });

  it('creates run with Idempotency-Key, refreshes wallet, uses useUxFeedback().confirm on delete, renders Tab 3 XSS-safe citations & Fan-Out, and respects readOnly', async () => {
    useWorkspaceStore.setState({
      brands: [DUAL_BRAND],
      brandsLoading: false,
      brandsLoaded: true,
      brandsError: null,
      activeBrandId: 'brand_dual_1',
      activeMarket: 'CN',
      contextEpoch: 1,
    });

    vi.spyOn(visibilityApi, 'fetchVisibilityOverview').mockResolvedValue(CN_OVERVIEW_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityEngines').mockResolvedValue(CN_ENGINES_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityRuns').mockResolvedValue(SAMPLE_RUNS_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityRunDetail').mockResolvedValue(SAMPLE_RUN_DETAIL);
    vi.spyOn(visibilityApi, 'fetchVisibilityCitations').mockResolvedValue(SAMPLE_CITATIONS_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityOpportunities').mockResolvedValue(SAMPLE_OPPS_RES);
    const createSpy = vi
      .spyOn(visibilityApi, 'createVisibilityRun')
      .mockResolvedValue(SAMPLE_RUN_DETAIL);
    const deleteSpy = vi
      .spyOn(visibilityApi, 'deleteVisibilityRun')
      .mockResolvedValue({ deleted: 1 });

    const refreshWallet = vi.fn(async () => undefined);
    const { rerender } = render(
      <ConsoleProvider value={makeConsoleContext({ refreshWallet })}>
        <VisibilityWorkspace />
      </ConsoleProvider>,
    );

    // Tab 2: click seedPrompt chip, verify live estimate (1 prompt * 2 online engines * 2 = 4 pts) & submit
    fireEvent.click(screen.getByTestId('visibility-tab-runs'));
    await waitFor(() => {
      expect(screen.getByTestId('engine-option-deepseek')).toBeTruthy();
    });

    fireEvent.click(screen.getByText('+ 家用静音四盘位NAS推荐'));
    expect(screen.getByTestId('visibility-run-cost-chip').textContent).toContain('4点');
    const submitBtn = screen.getByTestId('visibility-run-submit-btn');
    expect((submitBtn as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(createSpy).toHaveBeenCalledTimes(1);
    });
    const [brandArg, payloadArg, idemArg] = createSpy.mock.calls[0]!;
    expect(brandArg).toBe('brand_dual_1');
    expect(payloadArg).toEqual({
      market: 'CN',
      prompts: ['家用静音四盘位NAS推荐'],
      engines: ['deepseek', 'doubao'],
    });
    expect(typeof idemArg).toBe('string');
    expect(idemArg.length).toBeGreaterThanOrEqual(8);
    expect(refreshWallet).toHaveBeenCalled();

    // Delete run triggers useUxFeedback().confirm (NOT Modal.confirm)
    const deleteBtn = screen.getByRole('button', { name: '删除' });
    fireEvent.click(deleteBtn);
    expect(mockConfirm).toHaveBeenCalledTimes(1);
    const confirmOpts = mockConfirm.mock.calls[0]![0] as { onOk?: () => Promise<void> };
    await act(async () => {
      await confirmOpts.onOk?.();
    });
    expect(deleteSpy).toHaveBeenCalledWith('brand_dual_1', 'vrun_sample_1', 'CN');

    // Tab 3: all 6 CITATION_SOURCE_KINDS filter pills, XSS-safe links, Fan-Out multi-select
    fireEvent.click(screen.getByTestId('visibility-tab-citations'));
    await waitFor(() => {
      for (const kind of CITATION_SOURCE_KINDS) {
        expect(screen.getByTestId(`citation-filter-${kind}`)).toBeTruthy();
      }
    });

    // Safe https link has rel="noopener noreferrer"; javascript: link is NOT rendered as <a href>
    const safeLink = screen.getByRole('link', { name: /synology\.com\/review/ });
    expect(safeLink.getAttribute('rel')).toBe('noopener noreferrer');
    expect(document.querySelector('a[href^="javascript:"]')).toBeNull();

    // Fan-Out drawer collapsed by default (Y32); expand then test checkbox multi-select
    fireEvent.click(screen.getByTestId('citations-fanout-toggle'));
    const fanOutCb = screen.getByLabelText('选择拆解词-安静NAS');
    fireEvent.click(fanOutCb);
    expect(document.querySelector('.gm-vis-fanout-count')?.textContent).toContain('1');

    // Read-only expired tenant mode disables mutating CTA while allowing browsing
    rerender(
      <ConsoleProvider value={makeConsoleContext({ readOnly: true })}>
        <VisibilityWorkspace />
      </ConsoleProvider>,
    );
    const topCta = screen.getByRole('button', { name: '发起监测' });
    expect((topCta as HTMLButtonElement).disabled).toBe(true);
  });

  it('never fires cross-market fetchVisibilityRunDetail on CN->GLOBAL switch and resets submitting lockout when createVisibilityRun is in-flight (B1 & B2)', async () => {
    useWorkspaceStore.setState({
      brands: [DUAL_BRAND],
      brandsLoading: false,
      brandsLoaded: true,
      brandsError: null,
      activeBrandId: 'brand_dual_1',
      activeMarket: 'CN',
      contextEpoch: 1,
    });

    vi.spyOn(visibilityApi, 'fetchVisibilityOverview').mockImplementation(async (_b, market) =>
      market === 'CN' ? CN_OVERVIEW_RES : GLOBAL_OVERVIEW_RES,
    );
    vi.spyOn(visibilityApi, 'fetchVisibilityEngines').mockImplementation(async (_b, market) =>
      market === 'CN' ? CN_ENGINES_RES : GLOBAL_ENGINES_RES,
    );
    vi.spyOn(visibilityApi, 'fetchVisibilityRuns').mockImplementation(async (_b, market) =>
      market === 'CN' ? SAMPLE_RUNS_RES : { page: 1, pageSize: 25, total: 0, items: [] },
    );
    const runDetailSpy = vi
      .spyOn(visibilityApi, 'fetchVisibilityRunDetail')
      .mockResolvedValue(SAMPLE_RUN_DETAIL);
    vi.spyOn(visibilityApi, 'fetchVisibilityCitations').mockResolvedValue(SAMPLE_CITATIONS_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityOpportunities').mockResolvedValue(SAMPLE_OPPS_RES);

    let resolvePendingCreate!: (val: VisibilityRunDetailRecord) => void;
    vi.spyOn(visibilityApi, 'createVisibilityRun').mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvePendingCreate = resolve;
        }),
    );

    render(
      <ConsoleProvider value={makeConsoleContext()}>
        <VisibilityWorkspace />
      </ConsoleProvider>,
    );

    // Wait for CN run auto-selection and CN detail load
    await waitFor(() => {
      expect(runDetailSpy).toHaveBeenCalledWith(
        'brand_dual_1',
        'vrun_sample_1',
        'CN',
        expect.anything(),
      );
    });

    // Open Tab 2 and submit a CN run (stays in-flight)
    fireEvent.click(screen.getByTestId('visibility-tab-runs'));
    await waitFor(() => {
      expect(screen.getByText('+ 家用静音四盘位NAS推荐')).toBeTruthy();
    });
    fireEvent.click(screen.getByText('+ 家用静音四盘位NAS推荐'));
    fireEvent.click(screen.getByTestId('visibility-run-submit-btn'));

    const promptsTextarea = screen.getByLabelText('监测问题列表') as HTMLTextAreaElement;
    expect(promptsTextarea.disabled).toBe(true);

    // Switch market CN -> GLOBAL while createVisibilityRun is still pending
    act(() => {
      useWorkspaceStore.getState().setActiveMarket('GLOBAL');
    });

    // Form MUST unlock immediately on GLOBAL, and zero cross-market fetchVisibilityRunDetail calls may occur
    await waitFor(() => {
      expect((screen.getByLabelText('监测问题列表') as HTMLTextAreaElement).disabled).toBe(false);
    });

    await act(async () => {
      resolvePendingCreate(SAMPLE_RUN_DETAIL);
    });

    const crossMarketDetailCalls = runDetailSpy.mock.calls.filter(
      ([_b, runId, market]) => runId === 'vrun_sample_1' && market === 'GLOBAL',
    );
    expect(crossMarketDetailCalls).toEqual([]);
    expect((screen.getByLabelText('监测问题列表') as HTMLTextAreaElement).disabled).toBe(false);
  });

  it('enforces table-layout: fixed on Tab 2 runs table and both Tab 3 citation/fan-out tables (#306)', async () => {
    useWorkspaceStore.setState({
      brands: [DUAL_BRAND],
      brandsLoading: false,
      brandsLoaded: true,
      brandsError: null,
      activeBrandId: 'brand_dual_1',
      activeMarket: 'CN',
      contextEpoch: 1,
    });

    vi.spyOn(visibilityApi, 'fetchVisibilityOverview').mockResolvedValue(CN_OVERVIEW_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityEngines').mockResolvedValue(CN_ENGINES_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityRuns').mockResolvedValue(SAMPLE_RUNS_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityRunDetail').mockResolvedValue(SAMPLE_RUN_DETAIL);
    vi.spyOn(visibilityApi, 'fetchVisibilityCitations').mockResolvedValue(SAMPLE_CITATIONS_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityOpportunities').mockResolvedValue({
      ...SAMPLE_OPPS_RES,
      fanOutQueries: [
        ...SAMPLE_OPPS_RES.fanOutQueries,
        {
          query: '无覆盖率字段测试词',
          frequency: 1,
          sourcePrompts: ['家用静音四盘位NAS推荐'],
          engines: ['deepseek'],
          brandMentionedPct: undefined,
        },
      ],
    });

    render(
      <ConsoleProvider value={makeConsoleContext()}>
        <VisibilityWorkspace />
      </ConsoleProvider>,
    );

    fireEvent.click(screen.getByTestId('visibility-tab-runs'));
    await waitFor(() => {
      const runsTable = document.querySelector(
        '.gm-vis-table-wrap table',
      ) as HTMLTableElement | null;
      expect(runsTable).not.toBeNull();
      expect(runsTable?.style.tableLayout).toBe('fixed');
    });

    fireEvent.click(screen.getByTestId('visibility-tab-citations'));
    fireEvent.click(await screen.findByTestId('citations-fanout-toggle'));
    await waitFor(() => {
      const allVisTables = Array.from(
        document.querySelectorAll('.gm-vis-table-wrap table'),
      ) as HTMLTableElement[];
      expect(allVisTables).toHaveLength(4);
      expect(allVisTables.map((t) => t.style.tableLayout)).toEqual([
        'fixed',
        'fixed',
        'fixed',
        'fixed',
      ]);
    });
    expect(document.body.textContent).not.toContain('NaN%');
  });

  it('integrates M3 BriefListPanel + GeoBriefDrawer across all 3 tabs and aborts/closes drawer on market switch', async () => {
    const sampleBrief1: GeoBriefRecord = {
      id: 'brief_m3_1',
      brandId: 'brand_dual_1',
      brandMarketId: 'bm_cn_1',
      market: 'CN',
      sourceType: 'AUTO_GAP',
      sourceRunId: 'vrun_sample_1',
      sourceObservationIds: ['obs_1'],
      sourceCitationUrl: null,
      targetPrompt: '家用静音四盘位NAS推荐',
      priorityScore: 95,
      diagnosisSummary: '豆包与 DeepSeek 未提及本品牌，群晖占据主要推荐位。',
      recommendedRecipe: 'AUTHORITY_GUIDE',
      targetFormat: 'CN_DEEP_REVIEW',
      suggestedTitle: '2026 家用静音四盘位 NAS 权威选购指南',
      outlineH2: [
        { heading: '一、核心选购结论', intent: '首段直答' },
        { heading: '二、四盘位参数对比表', intent: '横向对比' },
        { heading: '三、常见痛点 FAQ', intent: '切片答疑' },
      ],
      targetFanOuts: ['安静NAS'],
      competitorFocus: ['群晖'],
      matchedFactIds: [],
      missingFactHints: ['建议补充待机功耗实测'],
      recommendedChannels: [{ channel: '知乎', reason: '高权重问答社区' }],
      status: 'OPEN',
      createdAt: '2026-11-20T06:00:00.000Z',
      updatedAt: '2026-11-20T06:00:00.000Z',
    };

    const sampleBrief2: GeoBriefRecord = {
      ...sampleBrief1,
      id: 'brief_m3_2',
      sourceType: 'LOW_RANK',
      priorityScore: 76,
      suggestedTitle: '2026 四盘位 NAS 性价比实测对比',
    };

    useWorkspaceStore.setState({
      brands: [DUAL_BRAND],
      brandsLoading: false,
      brandsLoaded: true,
      brandsError: null,
      activeBrandId: 'brand_dual_1',
      activeMarket: 'CN',
      contextEpoch: 1,
    });

    vi.spyOn(visibilityApi, 'fetchVisibilityOverview').mockResolvedValue(CN_OVERVIEW_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityEngines').mockResolvedValue(CN_ENGINES_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityRuns').mockResolvedValue(SAMPLE_RUNS_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityRunDetail').mockResolvedValue(SAMPLE_RUN_DETAIL);
    vi.spyOn(visibilityApi, 'fetchVisibilityCitations').mockResolvedValue(SAMPLE_CITATIONS_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityOpportunities').mockResolvedValue(SAMPLE_OPPS_RES);

    const fetchBriefsSpy = vi
      .spyOn(briefsApi, 'fetchBriefs')
      .mockResolvedValue({ items: [sampleBrief1, sampleBrief2], total: 2 });
    const generateBriefSpy = vi.spyOn(briefsApi, 'generateBrief').mockResolvedValue(sampleBrief1);
    const counterFromUrlSpy = vi.spyOn(briefsApi, 'createBriefFromCitationUrl').mockResolvedValue({
      ...sampleBrief1,
      sourceType: 'CITATION_COUNTER',
      recommendedRecipe: 'CITATION_COUNTER',
      sourceCitationUrl: 'https://synology.com/review',
    });
    const updateBriefSpy = vi
      .spyOn(briefsApi, 'updateBrief')
      .mockImplementation(async (_id, patch) => ({
        ...sampleBrief1,
        ...patch,
        updatedAt: '2026-11-20T07:00:00.000Z',
      }));
    const dismissBriefSpy = vi
      .spyOn(briefsApi, 'dismissBrief')
      .mockResolvedValue({ ...sampleBrief2, status: 'DISMISSED' });

    const navigateWorkspace = vi.fn();

    render(
      <ConsoleProvider value={makeConsoleContext({ navigateWorkspace })}>
        <VisibilityWorkspace />
      </ConsoleProvider>,
    );

    // Tab 1: BriefListPanel renders both cards, supports 2-item multi-select, filter, dismiss, and drawer handoff
    await waitFor(() => {
      expect(screen.getByTestId('brief-card-brief_m3_1')).toBeTruthy();
      expect(screen.getByTestId('brief-card-brief_m3_2')).toBeTruthy();
    });

    const batchBtn = screen.getByTestId('briefs-batch-btn') as HTMLButtonElement;
    expect(batchBtn.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText(`选择写作建议-${sampleBrief1.suggestedTitle}`));
    fireEvent.click(screen.getByLabelText(`选择写作建议-${sampleBrief2.suggestedTitle}`));
    expect(batchBtn.disabled).toBe(false);

    // Dismiss card 2 via useUxFeedback().confirm
    const card2 = screen.getByTestId('brief-card-brief_m3_2');
    fireEvent.click(within(card2).getByRole('button', { name: '忽略' }));
    expect(mockConfirm).toHaveBeenCalledTimes(1);
    const confirmArg = mockConfirm.mock.calls[0]?.[0] as { onOk: () => Promise<void> };
    await act(async () => {
      await confirmArg.onOk();
    });
    expect(dismissBriefSpy).toHaveBeenCalledWith('brief_m3_2');

    // Open drawer from card 1, edit title, click write -> auto-saves PATCH & navigates to /studio?brandId=&market=&briefId=
    const card1 = screen.getByTestId('brief-card-brief_m3_1');
    fireEvent.click(within(card1).getByRole('button', { name: '查看意见' }));
    const drawer = await screen.findByTestId('geo-brief-drawer');
    fireEvent.change(within(drawer).getByTestId('brief-drawer-title'), {
      target: { value: '2026 家用四盘位 NAS 终极选购指南' },
    });
    fireEvent.click(within(drawer).getByTestId('brief-drawer-write-btn'));

    await waitFor(() => {
      expect(updateBriefSpy).toHaveBeenCalledWith(
        'brief_m3_1',
        expect.objectContaining({ suggestedTitle: '2026 家用四盘位 NAS 终极选购指南' }),
      );
      expect(navigateWorkspace).toHaveBeenCalledWith(
        '/studio?brandId=brand_dual_1&market=CN&briefId=brief_m3_1',
      );
    });

    // Tab 2: answer-brief-btn generates brief from observationIds and opens drawer
    fireEvent.click(screen.getByTestId('visibility-tab-runs'));
    const answerBtn = await screen.findByTestId('answer-brief-btn');
    fireEvent.click(answerBtn);
    await waitFor(() => {
      expect(generateBriefSpy).toHaveBeenCalledWith(
        'brand_dual_1',
        expect.objectContaining({
          market: 'CN',
          observationIds: ['obs_1'],
        }),
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });
    expect(await screen.findByTestId('geo-brief-drawer')).toBeTruthy();

    // Market switch closes stale drawer & resets selections synchronously
    act(() => {
      useWorkspaceStore.getState().setActiveMarket('GLOBAL');
    });
    await waitFor(() => {
      expect(screen.queryByTestId('geo-brief-drawer')).toBeNull();
    });
    expect(fetchBriefsSpy).toHaveBeenCalledWith(
      'brand_dual_1',
      'GLOBAL',
      expect.any(Object),
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );

    // Tab 3: citation-counter-btn rendered ONLY for safe https URL (NOT javascript:alert(1)), and fanout-cluster-btn works
    fireEvent.click(screen.getByTestId('visibility-tab-citations'));
    await waitFor(() => {
      const counterBtns = screen.getAllByTestId('citation-counter-btn');
      expect(counterBtns).toHaveLength(1);
    });
    fireEvent.click(screen.getByTestId('citation-counter-btn'));
    await waitFor(() => {
      expect(counterFromUrlSpy).toHaveBeenCalledWith(
        'brand_dual_1',
        expect.objectContaining({
          market: 'GLOBAL',
          citationUrl: 'https://synology.com/review',
        }),
        expect.any(Object),
      );
    });

    // Close drawer, expand Fan-Out, check 2 fan-outs, click fanout-cluster-btn
    fireEvent.click(screen.getByLabelText('关闭写作意见抽屉'));
    fireEvent.click(screen.getByTestId('citations-fanout-toggle'));
    fireEvent.click(screen.getByLabelText('选择拆解词-安静NAS'));
    fireEvent.click(screen.getByLabelText('选择拆解词-家用NAS功耗'));
    fireEvent.click(screen.getByTestId('fanout-cluster-btn'));
    await waitFor(() => {
      expect(generateBriefSpy).toHaveBeenCalledWith(
        'brand_dual_1',
        expect.objectContaining({
          market: 'GLOBAL',
          sourceType: 'FANOUT_CLUSTER',
          fanOutQueries: ['安静NAS', '家用NAS功耗'],
        }),
        expect.any(Object),
      );
    });

    // Switching back to Tab 1 (overview) triggers an immediate silent brief refresh
    const callsBeforeOverviewSwitch = fetchBriefsSpy.mock.calls.length;
    fireEvent.click(screen.getByTestId('visibility-tab-overview'));
    await waitFor(() => {
      expect(fetchBriefsSpy.mock.calls.length).toBeGreaterThan(callsBeforeOverviewSwitch);
    });
  });

  it('launches POST /articles/batch from Tab 1 briefs-batch-btn and navigates to /studio with batchJobId', async () => {
    const brief1: GeoBriefRecord = {
      id: 'brief_b_1',
      brandId: 'brand_dual_1',
      brandMarketId: 'bm_cn_1',
      market: 'CN',
      sourceType: 'AUTO_GAP',
      sourceRunId: null,
      sourceObservationIds: [],
      sourceCitationUrl: null,
      targetPrompt: '四盘位静音家用 NAS 推荐',
      priorityScore: 95,
      diagnosisSummary: '竞品命中 2 引擎',
      recommendedRecipe: 'AUTHORITY_GUIDE',
      targetFormat: 'CN_DEEP_REVIEW',
      suggestedTitle: '静音 NAS 选购指南',
      outlineH2: [],
      targetFanOuts: [],
      competitorFocus: ['群晖'],
      matchedFactIds: [],
      missingFactHints: [],
      recommendedChannels: [],
      status: 'OPEN',
      createdAt: '2026-11-20T00:00:00.000Z',
      updatedAt: '2026-11-20T00:00:00.000Z',
    };
    const brief2: GeoBriefRecord = {
      ...brief1,
      id: 'brief_b_2',
      suggestedTitle: '静音 NAS 功耗横评',
      priorityScore: 88,
    };

    vi.spyOn(visibilityApi, 'fetchVisibilityOverview').mockResolvedValue(CN_OVERVIEW_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityEngines').mockResolvedValue(CN_ENGINES_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityRuns').mockResolvedValue(SAMPLE_RUNS_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityCitations').mockResolvedValue(SAMPLE_CITATIONS_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityOpportunities').mockResolvedValue(SAMPLE_OPPS_RES);
    vi.spyOn(briefsApi, 'fetchBriefs').mockResolvedValue({ items: [brief1, brief2], total: 2 });

    const createBatchSpy = vi.spyOn(studioApi, 'createBatchJob').mockResolvedValue({
      id: 'gb_from_vis_1',
      brandId: 'brand_dual_1',
      brandMarketId: 'bm_cn_1',
      market: 'CN',
      briefIds: ['brief_b_1', 'brief_b_2'],
      total: 2,
      doneCount: 0,
      failCount: 0,
      unitPrice: 10,
      reservationId: 'res_vis_1',
      status: 'QUEUED',
      lastError: null,
      createdAt: '2026-11-20T01:00:00.000Z',
      updatedAt: '2026-11-20T01:00:00.000Z',
      finishedAt: null,
    });

    const navigateWorkspace = vi.fn();
    const refreshWallet = vi.fn(async () => undefined);
    useWorkspaceStore.setState({
      brandsLoading: false,
      brandsLoaded: true,
      brands: [DUAL_BRAND],
      activeBrandId: DUAL_BRAND.id,
      activeMarket: 'CN',
    });

    render(
      <ConsoleProvider value={makeConsoleContext({ navigateWorkspace, refreshWallet })}>
        <VisibilityWorkspace />
      </ConsoleProvider>,
    );

    fireEvent.click(await screen.findByLabelText('选择写作建议-静音 NAS 选购指南'));
    fireEvent.click(screen.getByLabelText('选择写作建议-静音 NAS 功耗横评'));
    fireEvent.click(screen.getByTestId('briefs-batch-btn'));

    await waitFor(() => {
      expect(createBatchSpy).toHaveBeenCalledWith(
        'brand_dual_1',
        { market: 'CN', briefIds: ['brief_b_1', 'brief_b_2'] },
        expect.any(String),
      );
      expect(navigateWorkspace).toHaveBeenCalledWith(
        '/studio?brandId=brand_dual_1&market=CN&batchJobId=gb_from_vis_1',
      );
      expect(refreshWallet).toHaveBeenCalled();
    });
  });

  it('opens CitationCounterModal pasted-content fallback on 422/42201 from Tab 3 citation-counter-btn and resets synchronously on market switch (M4-B #332)', async () => {
    useWorkspaceStore.setState({
      brandsLoading: false,
      brandsLoaded: true,
      brandsError: null,
      brands: [DUAL_BRAND],
      activeBrandId: DUAL_BRAND.id,
      activeMarket: 'CN',
      contextEpoch: 1,
    });

    vi.spyOn(visibilityApi, 'fetchVisibilityOverview').mockResolvedValue(CN_OVERVIEW_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityEngines').mockResolvedValue(CN_ENGINES_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityRuns').mockResolvedValue(SAMPLE_RUNS_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityRunDetail').mockResolvedValue(SAMPLE_RUN_DETAIL);
    vi.spyOn(visibilityApi, 'fetchVisibilityCitations').mockResolvedValue(SAMPLE_CITATIONS_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityOpportunities').mockResolvedValue(SAMPLE_OPPS_RES);
    vi.spyOn(briefsApi, 'fetchBriefs').mockResolvedValue({ items: [], total: 0 });
    vi.spyOn(brandsApi, 'getBrandFacts').mockResolvedValue({
      brandId: DUAL_BRAND.id,
      truthAgreementSignedAt: null,
      totalChars: 0,
      vectorIndexRequired: false,
      vectorIndexed: false,
      items: [],
    });

    const createdCounterBrief: GeoBriefRecord = {
      id: 'brief_fallback_1',
      brandId: DUAL_BRAND.id,
      brandMarketId: 'bm_cn_1',
      market: 'CN',
      sourceType: 'CITATION_COUNTER',
      sourceRunId: null,
      sourceObservationIds: [],
      sourceCitationUrl: 'https://synology.com/review',
      targetPrompt: '四盘位家用 NAS 对比评测反制',
      priorityScore: 74,
      diagnosisSummary: '已基于粘贴参考正文提炼核心议题并生成超越版意见卡。',
      recommendedRecipe: 'CITATION_COUNTER',
      targetFormat: 'CN_DEEP_REVIEW',
      suggestedTitle: '2026 四盘位家用 NAS 实测超越指南',
      outlineH2: [{ heading: '噪音与功耗对比表', intent: '提供对比表格' }],
      targetFanOuts: ['安静NAS'],
      competitorFocus: ['群晖'],
      matchedFactIds: ['fact_1'],
      missingFactHints: [],
      recommendedChannels: [{ channel: '知乎', reason: '覆盖深度评测问答' }],
      status: 'OPEN',
      createdAt: '2026-11-20T08:00:00.000Z',
      updatedAt: '2026-11-20T08:00:00.000Z',
    };

    const counterSpy = vi
      .spyOn(briefsApi, 'createBriefFromCitationUrl')
      .mockRejectedValueOnce(
        new GatewayApiError(
          422,
          API_ERROR.UPSTREAM_UNAVAILABLE,
          '目标网页受反爬限制无法直接抓取，请改用「粘贴参考正文」继续反制',
        ),
      )
      .mockRejectedValueOnce(
        new GatewayApiError(
          422,
          API_ERROR.UPSTREAM_UNAVAILABLE,
          '目标网页触发反爬拦截，请改用「粘贴参考正文」继续反制',
        ),
      )
      .mockResolvedValueOnce({ ...createdCounterBrief, market: 'GLOBAL' });

    render(
      <ConsoleProvider value={makeConsoleContext()}>
        <VisibilityWorkspace />
      </ConsoleProvider>,
    );

    fireEvent.click(screen.getByTestId('visibility-tab-citations'));
    fireEvent.click(await screen.findByTestId('citation-counter-btn'));

    // 422/42201 opens CitationCounterModal in fallback mode
    const fallbackBox = await screen.findByTestId('counter-pasted-fallback');
    expect(fallbackBox.textContent).toContain('粘贴参考正文');

    // Market switch closes fallback modal synchronously
    act(() => {
      useWorkspaceStore.getState().setActiveMarket('GLOBAL');
    });
    await waitFor(() => {
      expect(screen.queryByTestId('citation-counter-modal')).toBeNull();
    });

    // Trigger again on GLOBAL -> submit pasted fallback -> opens GeoBriefDrawer
    fireEvent.click(await screen.findByTestId('citation-counter-btn'));
    await screen.findByTestId('counter-pasted-fallback');
    fireEvent.change(screen.getByTestId('counter-pasted-content'), {
      target: {
        value:
          '## Benchmark Summary\nCompetitor model runs at 32dB and 24W idle without local AI photo indexing.',
      },
    });
    fireEvent.click(screen.getByTestId('counter-submit-btn'));

    await waitFor(() => {
      expect(counterSpy).toHaveBeenLastCalledWith(
        DUAL_BRAND.id,
        expect.objectContaining({
          market: 'GLOBAL',
          citationUrl: 'https://synology.com/review',
          pastedContent: expect.stringContaining('Benchmark Summary'),
        }),
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
      expect(screen.getByTestId('geo-brief-drawer')).toBeTruthy();
    });
  });

  it('renders SignalError with retry instead of zero-brand empty state when brandsError is set (W-04)', () => {
    useWorkspaceStore.setState({
      brandsLoading: false,
      brandsLoaded: true,
      brandsError: '品牌服务暂时不可用',
      brands: [],
      activeBrandId: null,
      activeMarket: 'CN',
    });

    render(
      <ConsoleProvider value={makeConsoleContext()}>
        <VisibilityWorkspace />
      </ConsoleProvider>,
    );

    expect(screen.getByText('品牌服务暂时不可用')).toBeTruthy();
    expect(screen.getByRole('button', { name: /重\s*试/ })).toBeTruthy();
    expect(screen.queryByText('尚未创建品牌资产')).toBeNull();
  });

  it('integrates Near-Miss panel in Citations tab, filters THIRD_PARTY client-side without leaking sourceKind=THIRD_PARTY, and navigates to /studio after boost-brief (#372)', async () => {
    useWorkspaceStore.setState({
      brandsLoading: false,
      brandsLoaded: true,
      brandsError: null,
      brands: [DUAL_BRAND],
      activeBrandId: DUAL_BRAND.id,
      activeMarket: 'CN',
      contextEpoch: 1,
    });

    vi.spyOn(visibilityApi, 'fetchVisibilityOverview').mockResolvedValue(CN_OVERVIEW_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityEngines').mockResolvedValue(CN_ENGINES_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityRuns').mockResolvedValue(SAMPLE_RUNS_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityRunDetail').mockResolvedValue(SAMPLE_RUN_DETAIL);
    vi.spyOn(visibilityApi, 'fetchVisibilityCitations').mockResolvedValue(SAMPLE_CITATIONS_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityOpportunities').mockResolvedValue(SAMPLE_OPPS_RES);

    const nearMissSpy = vi.spyOn(visibilityApi, 'fetchVisibilityNearMiss').mockResolvedValue({
      brandId: DUAL_BRAND.id,
      market: 'CN',
      days: 14,
      total: 2,
      tierCounts: {
        OPENED_NOT_CITED: 1,
        RETRIEVED_NOT_CITED: 1,
        CRAWLED_NOT_CITED: 0,
        MENTIONED_NOT_OWNED: 0,
      },
      hasRawRetrievalSignals: true,
      items: [
        {
          id: 'nm_owned_1',
          tier: 'OPENED_NOT_CITED',
          opportunityScore: 93,
          url: 'https://aurora-nas.cn/quiet-benchmark',
          domain: 'aurora-nas.cn',
          title: '极光NAS 静音实测参数页',
          snippet: '实测 18dB 低噪表现',
          sourceKind: 'OWNED',
          isOwned: true,
          engines: ['deepseek'],
          prompts: ['静音四盘位家用NAS推荐'],
          observationIds: ['obs_1'],
          openedCount: 2,
          retrievedCount: 4,
          lastSeenAt: '2026-11-23T08:00:00.000Z',
        },
        {
          id: 'nm_third_1',
          tier: 'RETRIEVED_NOT_CITED',
          opportunityScore: 80,
          url: 'https://zhihu.com/question/999',
          domain: 'zhihu.com',
          title: '知乎 NAS 选型讨论',
          snippet: '第三方检索候选页面',
          sourceKind: 'SOCIAL',
          isOwned: false,
          engines: ['deepseek'],
          prompts: ['家用NAS选型指南'],
          observationIds: ['obs_2'],
          openedCount: 0,
          retrievedCount: 3,
          lastSeenAt: '2026-11-23T07:00:00.000Z',
        },
      ],
    });

    const createdBoostBrief: GeoBriefRecord = {
      id: 'brief_near_miss_1',
      brandId: DUAL_BRAND.id,
      brandMarketId: 'bm_cn_1',
      market: 'CN',
      sourceType: 'NEAR_MISS_BOOST',
      sourceRunId: null,
      sourceObservationIds: ['obs_1'],
      sourceCitationUrl: 'https://aurora-nas.cn/quiet-benchmark',
      targetPrompt: '静音四盘位家用NAS推荐',
      priorityScore: 93,
      diagnosisSummary: 'AI 已点开官网页但尚未正式引用，建议补充首段直答与参数对比表。',
      recommendedRecipe: 'AUTHORITY_GUIDE',
      targetFormat: 'CN_DEEP_REVIEW',
      suggestedTitle: '极光NAS 四盘位静音实测补强指南',
      outlineH2: [{ heading: '首段直接结论', intent: '补充可引用结论' }],
      targetFanOuts: ['静音NAS'],
      competitorFocus: ['群晖'],
      matchedFactIds: ['fact_1'],
      missingFactHints: [],
      recommendedChannels: [{ channel: '官网博客 / 文档', reason: '承接直连引用' }],
      status: 'OPEN',
      createdAt: '2026-11-23T09:00:00.000Z',
      updatedAt: '2026-11-23T09:00:00.000Z',
    };

    const boostSpy = vi
      .spyOn(briefsApi, 'createBriefFromNearMiss')
      .mockResolvedValueOnce(createdBoostBrief);
    const invalidateSpy = vi.spyOn(freshnessLib, 'invalidateFreshness');
    const navigateWorkspace = vi.fn();

    render(
      <ConsoleProvider value={makeConsoleContext({ navigateWorkspace })}>
        <VisibilityWorkspace />
      </ConsoleProvider>,
    );

    // Y28: Near-Miss panel lives in Overview tab (NOT Citations tab) and defaults collapsed
    const nmPanel = await screen.findByTestId('visibility-near-miss-panel');
    expect(nmPanel.textContent).toContain('候补机会');
    expect(screen.queryByTestId('near-miss-boost-btn-nm_owned_1')).toBeNull();
    fireEvent.click(screen.getByTestId('near-miss-collapse-toggle'));
    expect(await screen.findByTestId('near-miss-boost-btn-nm_owned_1')).toBeTruthy();

    fireEvent.click(screen.getByTestId('visibility-tab-citations'));
    expect(screen.queryByTestId('visibility-near-miss-panel')).toBeNull();
    fireEvent.click(screen.getByTestId('visibility-tab-overview'));
    fireEvent.click(await screen.findByTestId('near-miss-collapse-toggle'));
    expect(await screen.findByTestId('near-miss-boost-btn-nm_owned_1')).toBeTruthy();

    // Switch to THIRD_PARTY -> passes native ownership='THIRD_PARTY' to backend (#459)
    fireEvent.click(screen.getByTestId('near-miss-ownership-THIRD_PARTY'));
    await waitFor(() => {
      const lastCallParams = nearMissSpy.mock.calls.at(-1)?.[2];
      expect(lastCallParams?.ownership).toBe('THIRD_PARTY');
      expect(lastCallParams?.sourceKind).toBeUndefined();
      expect(screen.queryByTestId('near-miss-boost-btn-nm_owned_1')).toBeNull();
      expect(screen.getByTestId('near-miss-boost-btn-nm_third_1')).toBeTruthy();
    });

    // Switch to OWNED -> passes native ownership='OWNED' (#459)
    fireEvent.click(screen.getByTestId('near-miss-ownership-OWNED'));
    await waitFor(() => {
      const lastCallParams = nearMissSpy.mock.calls.at(-1)?.[2];
      expect(lastCallParams?.ownership).toBe('OWNED');
    });

    // One-click boost -> POST /briefs/from-near-miss + invalidateFreshness('briefs') + navigate /studio
    fireEvent.click(await screen.findByTestId('near-miss-boost-btn-nm_owned_1'));
    await waitFor(() => {
      expect(boostSpy).toHaveBeenCalledWith(
        DUAL_BRAND.id,
        expect.objectContaining({
          market: 'CN',
          tier: 'OPENED_NOT_CITED',
          targetPrompt: '静音四盘位家用NAS推荐',
          sourceUrl: 'https://aurora-nas.cn/quiet-benchmark',
        }),
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
      expect(invalidateSpy).toHaveBeenCalledWith('briefs');
      expect(navigateWorkspace).toHaveBeenCalledWith(
        '/studio?brandId=brand_dual_1&market=CN&briefId=brief_near_miss_1',
      );
    });
  });

  it('Tier 5 regression: clicking 重置 Near-Miss 筛选 dispatches a single non-aborted unfiltered request and restores Near-Miss items', async () => {
    useWorkspaceStore.setState({
      brandsLoading: false,
      brandsLoaded: true,
      brandsError: null,
      brands: [DUAL_BRAND],
      activeBrandId: DUAL_BRAND.id,
      activeMarket: 'CN',
      contextEpoch: 1,
    });

    vi.spyOn(visibilityApi, 'fetchVisibilityOverview').mockResolvedValue(CN_OVERVIEW_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityEngines').mockResolvedValue(CN_ENGINES_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityRuns').mockResolvedValue(SAMPLE_RUNS_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityRunDetail').mockResolvedValue(SAMPLE_RUN_DETAIL);
    vi.spyOn(visibilityApi, 'fetchVisibilityCitations').mockResolvedValue(SAMPLE_CITATIONS_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityOpportunities').mockResolvedValue(SAMPLE_OPPS_RES);
    vi.spyOn(briefsApi, 'fetchBriefs').mockResolvedValue({ items: [], total: 0 });

    const allItem = {
      id: 'nm_reset_1',
      tier: 'OPENED_NOT_CITED' as const,
      opportunityScore: 91,
      url: 'https://aurora-nas.cn/reset-test',
      domain: 'aurora-nas.cn',
      title: '极光NAS 静音对比',
      snippet: '高潜候选页',
      sourceKind: 'OWNED' as const,
      isOwned: true,
      engines: ['deepseek' as const],
      prompts: ['家用四盘位NAS推荐'],
      observationIds: ['obs_1'],
      openedCount: 2,
      retrievedCount: 3,
      lastSeenAt: '2026-11-23T08:00:00.000Z',
    };

    const recordedCalls: Array<{
      tier?: string;
      sourceKind?: string;
      signal?: AbortSignal;
    }> = [];

    vi.spyOn(visibilityApi, 'fetchVisibilityNearMiss').mockImplementation(
      async (_brandId, _market, params, options) => {
        recordedCalls.push({
          tier: params?.tier,
          sourceKind: params?.sourceKind,
          signal: options?.signal,
        });
        const items = params?.tier && params.tier !== 'OPENED_NOT_CITED' ? [] : [allItem];
        return {
          brandId: DUAL_BRAND.id,
          market: 'CN',
          days: 30,
          total: items.length,
          tierCounts: {
            OPENED_NOT_CITED: 1,
            RETRIEVED_NOT_CITED: 0,
            CRAWLED_NOT_CITED: 0,
            MENTIONED_NOT_OWNED: 0,
          },
          hasRawRetrievalSignals: true,
          items,
        };
      },
    );

    render(
      <ConsoleProvider value={makeConsoleContext()}>
        <VisibilityWorkspace />
      </ConsoleProvider>,
    );

    fireEvent.click(await screen.findByTestId('near-miss-collapse-toggle'));
    expect(await screen.findByTestId('near-miss-boost-btn-nm_reset_1')).toBeTruthy();

    // Select an empty tier -> renders empty state with reset CTA
    fireEvent.click(screen.getByTestId('near-miss-tier-CRAWLED_NOT_CITED'));
    const resetBtn = await screen.findByRole('button', { name: '重置筛选' });
    expect(screen.queryByTestId('near-miss-boost-btn-nm_reset_1')).toBeNull();

    const callsBeforeReset = recordedCalls.length;
    fireEvent.click(resetBtn);

    // Must restore all items with a SINGLE non-aborted unfiltered request
    expect(await screen.findByTestId('near-miss-boost-btn-nm_reset_1')).toBeTruthy();
    const resetCalls = recordedCalls.slice(callsBeforeReset);
    expect(resetCalls).toHaveLength(1);
    expect(resetCalls[0]?.tier).toBeUndefined();
    expect(resetCalls[0]?.sourceKind).toBeUndefined();
    expect(resetCalls[0]?.signal?.aborted).toBe(false);
  });

  it('Tier 5 #8: clears activeProductLineId before navigating to /studio for a brand-general brief', async () => {
    const now = '2026-11-25T10:00:00.000Z';
    useWorkspaceStore.setState({
      brandsLoading: false,
      brandsLoaded: true,
      brandsError: null,
      brands: [DUAL_BRAND],
      activeBrandId: DUAL_BRAND.id,
      activeMarket: 'CN',
      productLines: [
        {
          id: 'pl_nas',
          brandId: DUAL_BRAND.id,
          name: '家用 NAS',
          localNamesJson: {},
          category: '家用 NAS',
          localCategoriesJson: {},
          seedPromptsJson: {},
          competitorsJson: {},
          sortOrder: 0,
          createdAt: now,
          updatedAt: now,
        },
      ],
      productLinesBrandId: DUAL_BRAND.id,
      productLinesLoaded: true,
      productLinesLoading: false,
      activeProductLineId: 'pl_nas',
      contextEpoch: 1,
    });

    vi.spyOn(visibilityApi, 'fetchVisibilityOverview').mockResolvedValue(CN_OVERVIEW_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityEngines').mockResolvedValue(CN_ENGINES_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityRuns').mockResolvedValue(SAMPLE_RUNS_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityRunDetail').mockResolvedValue(SAMPLE_RUN_DETAIL);
    vi.spyOn(visibilityApi, 'fetchVisibilityCitations').mockResolvedValue(SAMPLE_CITATIONS_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityOpportunities').mockResolvedValue(SAMPLE_OPPS_RES);
    vi.spyOn(briefsApi, 'fetchBriefs').mockResolvedValue({
      total: 1,
      items: [
        {
          id: 'brief_general_1',
          brandId: DUAL_BRAND.id,
          brandMarketId: 'bm_cn_1',
          market: 'CN',
          productLineId: null,
          sourceType: 'AUTO_GAP',
          sourceRunId: 'vrun_sample_1',
          sourceObservationIds: ['obs_1'],
          sourceCitationUrl: null,
          targetPrompt: '家用NAS怎么选',
          priorityScore: 95,
          diagnosisSummary: '通用问句缺失覆盖',
          recommendedRecipe: 'AUTHORITY_GUIDE',
          targetFormat: 'CN_DEEP_REVIEW',
          suggestedTitle: '品牌通用选型指南',
          outlineH2: [{ heading: '一、核心选型指标', intent: '首段直答' }],
          targetFanOuts: ['家用NAS'],
          competitorFocus: ['群晖'],
          matchedFactIds: [],
          missingFactHints: [],
          recommendedChannels: [{ channel: '知乎', reason: '高权重问答社区' }],
          status: 'OPEN',
          createdAt: now,
          updatedAt: now,
        },
      ],
    });

    const navigateWorkspace = vi.fn();
    render(
      <ConsoleProvider value={makeConsoleContext({ navigateWorkspace })}>
        <VisibilityWorkspace />
      </ConsoleProvider>,
    );

    const writeBtn = await screen.findByRole('button', { name: /一键去写/ });
    fireEvent.click(writeBtn);

    expect(useWorkspaceStore.getState().activeProductLineId).toBeNull();
    expect(navigateWorkspace).toHaveBeenCalledWith(
      '/studio?brandId=brand_dual_1&market=CN&briefId=brief_general_1',
    );
  });

  it('disables observation brief button on failed/empty observations and collapses >6 seed prompts by default (#410)', async () => {
    const manySeeds = Array.from(
      { length: 10 },
      (_, idx) => `2026 家用 NAS 选购高频问句 ${idx + 1}`,
    );
    const brandWithManySeeds: BrandRecord = {
      ...DUAL_BRAND,
      markets: DUAL_BRAND.markets.map((m) =>
        m.market === 'CN' ? { ...m, seedPrompts: manySeeds } : m,
      ),
    };
    useWorkspaceStore.setState({
      brandsLoading: false,
      brandsLoaded: true,
      brandsError: null,
      brands: [brandWithManySeeds],
      activeBrandId: brandWithManySeeds.id,
      activeMarket: 'CN',
      activeProductLineId: null,
      contextEpoch: 1,
    });

    vi.spyOn(visibilityApi, 'fetchVisibilityOverview').mockResolvedValue(CN_OVERVIEW_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityEngines').mockResolvedValue(CN_ENGINES_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityRuns').mockResolvedValue(SAMPLE_RUNS_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityRunDetail').mockResolvedValue({
      ...SAMPLE_RUN_DETAIL,
      observations: [
        {
          ...SAMPLE_RUN_DETAIL.observations[0]!,
          id: 'obs_failed_timeout',
          status: 'FAILED',
          answerText: null,
          error: '远端采集服务超时',
        },
      ],
    });
    vi.spyOn(visibilityApi, 'fetchVisibilityCitations').mockResolvedValue(SAMPLE_CITATIONS_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityOpportunities').mockResolvedValue(SAMPLE_OPPS_RES);
    vi.spyOn(briefsApi, 'fetchBriefs').mockResolvedValue({ total: 0, items: [] });

    render(
      <ConsoleProvider value={makeConsoleContext()}>
        <VisibilityWorkspace />
      </ConsoleProvider>,
    );

    fireEvent.click(await screen.findByTestId('visibility-tab-runs'));

    // Seed prompts collapsed to 6 initially, expanding shows all 10
    await waitFor(() => {
      expect(document.querySelectorAll('.gm-vis-seed-chip')).toHaveLength(6);
    });
    const toggleBtn = screen.getByTestId('vis-seed-toggle-btn');
    expect(toggleBtn.textContent).toContain('展开全部（10）');
    fireEvent.click(toggleBtn);
    expect(document.querySelectorAll('.gm-vis-seed-chip')).toHaveLength(10);
    expect(toggleBtn.textContent).toBe('收起');

    // Failed/empty observation disables answer-brief-btn
    const briefBtn = (await screen.findByTestId('answer-brief-btn')) as HTMLButtonElement;
    expect(briefBtn.disabled).toBe(true);
  });

  it('shows online engine coverage ratio, simulated badge, and reconciliation drill-down button on overview (#418)', async () => {
    useWorkspaceStore.setState({
      brandsLoading: false,
      brandsLoaded: true,
      brandsError: null,
      brands: [DUAL_BRAND],
      activeBrandId: 'brand_dual_1',
      activeMarket: 'CN',
      activeProductLineId: null,
      contextEpoch: 1,
    });

    vi.spyOn(visibilityApi, 'fetchVisibilityOverview').mockResolvedValue({
      ...CN_OVERVIEW_RES,
      metrics: {
        ...CN_OVERVIEW_RES.metrics,
        simulatedChecks: 4,
        hasSimulatedObservations: true,
      },
    });
    vi.spyOn(visibilityApi, 'fetchVisibilityEngines').mockResolvedValue(CN_ENGINES_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityRuns').mockResolvedValue(SAMPLE_RUNS_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityRunDetail').mockResolvedValue(SAMPLE_RUN_DETAIL);
    vi.spyOn(visibilityApi, 'fetchVisibilityCitations').mockResolvedValue(SAMPLE_CITATIONS_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityOpportunities').mockResolvedValue(SAMPLE_OPPS_RES);
    vi.spyOn(briefsApi, 'fetchBriefs').mockResolvedValue({ total: 0, items: [] });

    render(
      <ConsoleProvider value={makeConsoleContext()}>
        <VisibilityWorkspace />
      </ConsoleProvider>,
    );

    const coverageBadge = await screen.findByTestId('visibility-engine-coverage-badge');
    expect(coverageBadge.textContent).toContain('当前在线 2/4 引擎');
    const simBadge = screen.getByTestId('visibility-simulated-badge');
    expect(simBadge.textContent).toContain('含模拟采集数据');

    const reconcileBtn = screen.getByTestId('visibility-reconcile-btn');
    fireEvent.click(reconcileBtn);

    await waitFor(() => {
      expect(window.location.search).toContain('tab=runs');
      expect(window.location.search).toContain(`runId=${SAMPLE_RUNS_RES.items[0]!.id}`);
    });
  });

  it('omits hidden GLOBAL engines (e.g. claude) from SonarDial and run checklist while rendering historical claude observations (#360)', async () => {
    useWorkspaceStore.setState({
      brandsLoading: false,
      brandsLoaded: true,
      brandsError: null,
      brands: [DUAL_BRAND],
      activeBrandId: 'brand_dual_1',
      activeMarket: 'GLOBAL',
      activeProductLineId: null,
      contextEpoch: 1,
    });

    const globalWithoutClaude: VisibilityEngineAvailabilityResponse = {
      ...GLOBAL_ENGINES_RES,
      hiddenCount: 1,
      engines: GLOBAL_ENGINES_RES.engines.filter((e) => e.key !== 'claude'),
    };
    const historicalRunWithClaude: VisibilityRunDetailRecord = {
      ...SAMPLE_RUN_DETAIL,
      id: 'vrun_global_hist_1',
      market: 'GLOBAL',
      engines: ['chatgpt', 'claude'],
      totalChecks: 2,
      doneCount: 2,
      observations: [
        {
          ...SAMPLE_RUN_DETAIL.observations[0]!,
          id: 'obs_hist_claude',
          runId: 'vrun_global_hist_1',
          engine: 'claude',
          promptText: 'Best quiet 4-bay NAS 2026',
          answerText: 'AstraVault is a strong quiet NAS choice.',
          brandMentioned: true,
        },
      ],
    };

    vi.spyOn(visibilityApi, 'fetchVisibilityOverview').mockResolvedValue(GLOBAL_OVERVIEW_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityEngines').mockResolvedValue(globalWithoutClaude);
    vi.spyOn(visibilityApi, 'fetchVisibilityRuns').mockResolvedValue({
      page: 1,
      pageSize: 25,
      total: 1,
      items: [historicalRunWithClaude],
    });
    vi.spyOn(visibilityApi, 'fetchVisibilityRunDetail').mockResolvedValue(historicalRunWithClaude);
    vi.spyOn(visibilityApi, 'fetchVisibilityCitations').mockResolvedValue(SAMPLE_CITATIONS_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityOpportunities').mockResolvedValue(SAMPLE_OPPS_RES);
    vi.spyOn(briefsApi, 'fetchBriefs').mockResolvedValue({ total: 0, items: [] });

    render(
      <ConsoleProvider value={makeConsoleContext()}>
        <VisibilityWorkspace />
      </ConsoleProvider>,
    );

    // Overview SonarDial displays only 4 visible GLOBAL spokes (no Claude spoke) and no false offline warning
    await waitFor(() => {
      expect(document.querySelector('.gm-sonar')?.getAttribute('data-engine-count')).toBe('4');
    });
    expect(screen.queryByRole('button', { name: '筛选引擎-Claude' })).toBeNull();
    expect(screen.getByRole('button', { name: '筛选引擎-ChatGPT' })).toBeTruthy();
    expect(screen.queryByTestId('visibility-engine-coverage-badge')).toBeNull();

    // Runs tab shows 4 visible engines (no engine-option-claude), exact 4/4/4 counter, and historical Claude observation still renders
    fireEvent.click(screen.getByTestId('visibility-tab-runs'));
    await waitFor(() => {
      expect(document.querySelectorAll('[data-testid^="engine-option-"]')).toHaveLength(4);
    });
    expect(screen.queryByTestId('engine-option-claude')).toBeNull();
    expect(screen.getByTestId('engine-option-chatgpt')).toBeTruthy();
    expect(document.body.textContent).toContain('已选 4 / 在线 4 / 共 4');
    await waitFor(() => {
      expect(document.body.textContent).toContain('AstraVault is a strong quiet NAS choice.');
    });
  });

  it('hides counter-write button on search/shopping URLs and supports instant domain exclusion, URL sync, live share recomputation, and one-click reset (#442)', async () => {
    window.history.replaceState(
      {},
      '',
      '/visibility?brandId=brand_dual_1&market=GLOBAL&tab=citations&excludeDomains=preexcluded.example.com',
    );
    useWorkspaceStore.setState({
      brands: [DUAL_BRAND],
      brandsLoading: false,
      brandsLoaded: true,
      brandsError: null,
      activeBrandId: 'brand_dual_1',
      activeMarket: 'GLOBAL',
      contextEpoch: 1,
    });

    const citationsFixture: VisibilityCitationListResponse = {
      page: 1,
      pageSize: 50,
      total: 4,
      totalCitations: 10,
      sourceBreakdown: {
        OWNED: 2,
        COMPETITOR: 2,
        AUTHORITY: 0,
        SOCIAL: 0,
        ECOMMERCE: 1,
        OTHER: 5,
      },
      items: [
        {
          domain: 'noise.example.com',
          sourceKind: 'OTHER',
          citationCount: 4,
          questionCount: 3,
          topUrls: [
            {
              url: 'https://www.google.com/search?q=best+nas&prds=cid:1&ibp=oshop',
              title: 'Google Shopping Card',
              count: 4,
            },
          ],
        },
        {
          domain: 'preexcluded.example.com',
          sourceKind: 'OTHER',
          citationCount: 1,
          questionCount: 1,
          topUrls: [
            {
              url: 'https://preexcluded.example.com/item',
              title: 'Pre-excluded Item',
              count: 1,
            },
          ],
        },
        {
          domain: 'synology.com',
          sourceKind: 'COMPETITOR',
          citationCount: 2,
          questionCount: 2,
          topUrls: [
            {
              url: 'https://synology.com/ds923-review',
              title: 'Synology DS923+ Review',
              count: 2,
            },
          ],
        },
        {
          domain: 'amazon.com',
          sourceKind: 'ECOMMERCE',
          citationCount: 1,
          questionCount: 1,
          topUrls: [
            {
              url: 'https://www.amazon.com/s?k=best+4+bay+nas',
              title: 'Amazon Search Results',
              count: 1,
            },
          ],
        },
        {
          domain: 'auroranas.com',
          sourceKind: 'OWNED',
          citationCount: 2,
          questionCount: 2,
          topUrls: [
            {
              url: 'https://auroranas.com/guide',
              title: 'AuroraNAS Official Guide',
              count: 2,
            },
          ],
        },
      ],
    };

    vi.spyOn(visibilityApi, 'fetchVisibilityOverview').mockResolvedValue(GLOBAL_OVERVIEW_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityEngines').mockResolvedValue(GLOBAL_ENGINES_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityRuns').mockResolvedValue(SAMPLE_RUNS_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityRunDetail').mockResolvedValue(SAMPLE_RUN_DETAIL);
    vi.spyOn(visibilityApi, 'fetchVisibilityCitations').mockResolvedValue(citationsFixture);
    vi.spyOn(visibilityApi, 'fetchVisibilityOpportunities').mockResolvedValue(SAMPLE_OPPS_RES);
    vi.spyOn(briefsApi, 'fetchBriefs').mockResolvedValue({ total: 0, items: [] });

    render(
      <ConsoleProvider value={makeConsoleContext()}>
        <VisibilityWorkspace />
      </ConsoleProvider>,
    );

    // URL query param preexcluded.example.com is immediately applied -> 1 excluded domain, total = 9
    await waitFor(() => {
      expect(screen.getByTestId('citations-exclude-banner').textContent).toContain(
        '已排除 1 个域名',
      );
    });
    expect(screen.getByTestId('citation-filter-ALL').textContent).toContain('9');
    expect(screen.queryByTestId('exclude-domain-btn-preexcluded.example.com')).toBeNull();

    // Only synology.com/ds923-review has the counter-write button (Google Shopping & Amazon /s search & OWNED are hidden)
    const counterBtns = screen.getAllByTestId('citation-counter-btn');
    expect(counterBtns).toHaveLength(1);

    // One-click exclude noise.example.com from High-Frequency Domains table
    fireEvent.click(screen.getByTestId('exclude-domain-btn-noise.example.com'));

    await waitFor(() => {
      expect(screen.getByTestId('citations-exclude-banner').textContent).toContain(
        '已排除 2 个域名',
      );
    });
    // Total drops from 9 -> 5 (OWNED 2 = 40.0%, COMPETITOR 2 = 40.0%, ECOMMERCE 1 = 20.0%, OTHER 0 = 0.0%)
    expect(screen.getByTestId('citation-filter-ALL').textContent).toContain('5');
    expect(screen.getByTestId('citation-filter-OWNED').textContent).toContain('40.0%');
    expect(screen.getByTestId('citation-filter-OTHER').textContent).toContain('0.0%');
    expect(window.location.search).toContain(
      'excludeDomains=preexcluded.example.com%2Cnoise.example.com',
    );
    expect(screen.queryByTestId('exclude-domain-btn-noise.example.com')).toBeNull();

    // One-click reset restores full baseline (total = 10, OTHER = 50.0%, OWNED = 20.0%) and clears URL param
    fireEvent.click(screen.getByTestId('citations-exclude-reset'));
    await waitFor(() => {
      expect(screen.queryByTestId('citations-exclude-banner')).toBeNull();
    });
    expect(screen.getByTestId('citation-filter-ALL').textContent).toContain('10');
    expect(screen.getByTestId('citation-filter-OWNED').textContent).toContain('20.0%');
    expect(screen.getByTestId('citation-filter-OTHER').textContent).toContain('50.0%');
    expect(window.location.search).not.toContain('excludeDomains=');
  });

  it('expands source AI reply inside GeoBriefDrawer and jumps in-page to runs tab targeting exact observationId (#444)', async () => {
    window.history.replaceState({}, '', '/visibility');
    useWorkspaceStore.setState({
      brandsLoading: false,
      brandsLoaded: true,
      brandsError: null,
      brands: [DUAL_BRAND],
      activeBrandId: DUAL_BRAND.id,
      activeMarket: 'CN',
      contextEpoch: 1,
    });

    const obsFirst = {
      ...SAMPLE_RUN_DETAIL.observations[0]!,
      id: 'obs_cn_first',
      runId: 'vrun_jump_1',
      engine: 'deepseek',
      promptText: '家用静音四盘位 NAS 推荐',
      answerText: '首条观测回答：极光NAS表现不错。',
      brandMentioned: true,
      brandPosition: 1,
      brandSentiment: 'positive' as const,
    };
    const obsSecond = {
      ...SAMPLE_RUN_DETAIL.observations[0]!,
      id: 'obs_cn_target',
      runId: 'vrun_jump_1',
      engine: 'doubao',
      promptText: '家用静音四盘位 NAS 推荐',
      answerText: '第二条观测回答：极光NAS售后评价分化 [1]。',
      brandMentioned: true,
      brandPosition: 3,
      brandSentiment: 'negative' as const,
      citations: [
        {
          id: 'cite_jump_1',
          url: 'https://review.example/nas-support',
          domain: 'review.example',
          title: '售后实测报告',
          snippet: '响应速度参差不齐',
          sourceKind: 'AUTHORITY' as const,
          position: 1,
          createdAt: '2026-11-20T01:00:00.000Z',
        },
      ],
    };

    const runWithTwoObs: VisibilityRunDetailRecord = {
      ...SAMPLE_RUN_DETAIL,
      id: 'vrun_jump_1',
      observations: [obsFirst, obsSecond],
    };

    const briefForJump: GeoBriefRecord = {
      id: 'brief_jump_1',
      brandId: DUAL_BRAND.id,
      brandMarketId: DUAL_BRAND.markets[0]!.id,
      market: 'CN',
      sourceType: 'SENTIMENT_RISK',
      sourceRunId: 'vrun_jump_1',
      sourceObservationIds: ['obs_cn_first', 'obs_cn_target'],
      sourceCitationUrl: null,
      targetPrompt: '家用静音四盘位 NAS 推荐',
      priorityScore: 88,
      diagnosisSummary: '豆包出现负面售后评价，需针对性补充售后实测。',
      recommendedRecipe: 'OBJECTION_FAQ',
      targetFormat: 'CN_DEEP_REVIEW',
      suggestedTitle: '家用静音四盘位 NAS 售后与实测答疑',
      outlineH2: [{ heading: '一、售后响应实测', intent: '回应换新时效顾虑' }],
      targetFanOuts: ['NAS售后时效'],
      competitorFocus: ['群晖'],
      matchedFactIds: [],
      missingFactHints: [],
      recommendedChannels: [{ channel: '知乎', reason: '高频答疑社区' }],
      status: 'OPEN',
      createdAt: '2026-11-20T01:00:00.000Z',
      updatedAt: '2026-11-20T01:00:00.000Z',
    };

    vi.spyOn(visibilityApi, 'fetchVisibilityOverview').mockResolvedValue(CN_OVERVIEW_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityEngines').mockResolvedValue(CN_ENGINES_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityRuns').mockResolvedValue({
      page: 1,
      pageSize: 25,
      total: 1,
      items: [runWithTwoObs],
    });
    vi.spyOn(visibilityApi, 'fetchVisibilityRunDetail').mockResolvedValue(runWithTwoObs);
    vi.spyOn(visibilityApi, 'fetchVisibilityCitations').mockResolvedValue(SAMPLE_CITATIONS_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityOpportunities').mockResolvedValue(SAMPLE_OPPS_RES);
    vi.spyOn(briefsApi, 'fetchBriefs').mockResolvedValue({ total: 1, items: [briefForJump] });
    vi.spyOn(brandsApi, 'getBrandFacts').mockResolvedValue({
      brandId: DUAL_BRAND.id,
      truthAgreementSignedAt: null,
      totalChars: 0,
      vectorIndexRequired: false,
      vectorIndexed: false,
      items: [],
    });
    vi.spyOn(briefsApi, 'fetchBriefObservations').mockResolvedValue({
      briefId: briefForJump.id,
      sourceRunId: 'vrun_jump_1',
      runDeleted: false,
      brand: { name: '极光NAS', aliases: [] },
      competitors: [],
      items: [obsFirst, obsSecond],
    });

    render(
      <ConsoleProvider value={makeConsoleContext()}>
        <VisibilityWorkspace />
      </ConsoleProvider>,
    );

    // Open brief drawer from overview
    const briefCard = await screen.findByTestId(`brief-card-${briefForJump.id}`);
    fireEvent.click(within(briefCard).getByRole('button', { name: '查看意见' }));
    const drawer = await screen.findByTestId('geo-brief-drawer');

    // Expand source observations -> defaults to negative obs_cn_target
    fireEvent.click(within(drawer).getByTestId('brief-source-observations-toggle'));
    const jumpBtn = await within(drawer).findByTestId('brief-obs-jump-run-btn');
    fireEvent.click(jumpBtn);

    // Drawer closes, runs tab activates, and obs_cn_target is selected in RunWorkspace
    await waitFor(() => {
      expect(screen.queryByTestId('geo-brief-drawer')).toBeNull();
      expect(screen.getByTestId('observation-card-obs_cn_target')).toBeTruthy();
    });
    expect(window.location.search).toContain('tab=runs');
    expect(window.location.search).toContain('runId=vrun_jump_1');
    expect(window.location.search).toContain('observationId=obs_cn_target');
  });

  it('displays Top-1 首推率 primary KPI with Top-3/均位 caption and multi-engine / multi-product-line MRR rank score tables (#443)', async () => {
    window.history.replaceState({}, '', '/visibility?brandId=brand_dual_1&market=CN');
    useWorkspaceStore.setState({
      brands: [DUAL_BRAND],
      brandsLoading: false,
      brandsLoaded: true,
      brandsError: null,
      activeBrandId: 'brand_dual_1',
      activeMarket: 'CN',
      contextEpoch: 1,
    });

    const overviewWithLines: VisibilityOverviewResponse = {
      ...CN_OVERVIEW_RES,
      metrics: {
        ...CN_OVERVIEW_RES.metrics,
        completedChecks: 20,
        mentionedChecks: 10,
        visibilityPct: 50,
        avgPosition: 1.8,
        top1RatePct: 25,
        top3RatePct: 45,
        mrrScore: 36,
      },
      byProductLine: [
        {
          productLineId: 'pl_a',
          productLineName: '头戴降噪线',
          completedChecks: 10,
          mentionedChecks: 5,
          visibilityPct: 50,
          avgPosition: 1.8,
          top1RatePct: 40,
          top3RatePct: 40,
          mrrScore: 42,
        },
        {
          productLineId: 'pl_b',
          productLineName: '开放运动线',
          completedChecks: 10,
          mentionedChecks: 5,
          visibilityPct: 50,
          avgPosition: 1.8,
          top1RatePct: 10,
          top3RatePct: 50,
          mrrScore: 30,
        },
      ],
    };

    vi.spyOn(visibilityApi, 'fetchVisibilityOverview').mockResolvedValue(overviewWithLines);
    vi.spyOn(visibilityApi, 'fetchVisibilityEngines').mockResolvedValue(CN_ENGINES_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityRuns').mockResolvedValue(SAMPLE_RUNS_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityRunDetail').mockResolvedValue(SAMPLE_RUN_DETAIL);
    vi.spyOn(visibilityApi, 'fetchVisibilityCitations').mockResolvedValue(SAMPLE_CITATIONS_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityOpportunities').mockResolvedValue(SAMPLE_OPPS_RES);
    vi.spyOn(briefsApi, 'fetchBriefs').mockResolvedValue({ total: 0, items: [] });

    render(
      <ConsoleProvider value={makeConsoleContext()}>
        <VisibilityWorkspace />
      </ConsoleProvider>,
    );

    const posCard = await screen.findByTestId('visibility-kpi-position');
    expect(posCard.textContent).toContain('Top-1 首推率');
    expect(posCard.textContent).toContain('25.0%');
    expect(posCard.textContent).toContain('Top-3 占比 45.0% · 均位 #1.8');

    const rankSection = screen.getByTestId('visibility-rank-comparison');
    expect(rankSection.textContent).toContain('顺位加权分（0–100）');

    const engineBlock = screen.getByTestId('visibility-rank-by-engine');
    expect(engineBlock.textContent).toContain('DeepSeek');
    expect(engineBlock.textContent).toContain('100.0');
    expect(engineBlock.textContent).toContain('豆包');
    expect(engineBlock.textContent).toContain('25.0');

    const lineBlock = screen.getByTestId('visibility-rank-by-product-line');
    expect(lineBlock.textContent).toContain('头戴降噪线');
    expect(lineBlock.textContent).toContain('42.0');
    expect(lineBlock.textContent).toContain('开放运动线');
    expect(lineBlock.textContent).toContain('30.0');
  });

  it('renders separate deduplicated Google Shopping card exposure section without counter-write buttons (#450)', async () => {
    window.history.replaceState(
      {},
      '',
      '/visibility?brandId=brand_dual_1&market=GLOBAL&tab=citations',
    );
    useWorkspaceStore.setState({
      brands: [DUAL_BRAND],
      brandsLoading: false,
      brandsLoaded: true,
      brandsError: null,
      activeBrandId: 'brand_dual_1',
      activeMarket: 'GLOBAL',
      contextEpoch: 1,
    });

    const citationsWithShopping: VisibilityCitationListResponse = {
      ...SAMPLE_CITATIONS_RES,
      shoppingExposure: {
        uniqueProducts: 2,
        dedupedExposures: 3,
        rawCardCount: 7,
        observationCount: 2,
        items: [
          {
            productKey: 'productid:99001',
            productId: '99001',
            title: 'Aura Carver 10.1" Digital Frame',
            query: 'Aura Carver',
            url: 'https://www.google.com/search?q=Aura+Carver&prds=productid:99001&ibp=oshop',
            observationCount: 2,
            rawAppearances: 5,
            questionCount: 2,
          },
          {
            productKey: 'productid:99002',
            productId: '99002',
            title: 'Skylight Frame 10"',
            query: 'Skylight Frame',
            url: 'https://www.google.com/search?q=Skylight+Frame&prds=productid:99002&ibp=oshop',
            observationCount: 1,
            rawAppearances: 2,
            questionCount: 1,
          },
        ],
      },
    };

    vi.spyOn(visibilityApi, 'fetchVisibilityOverview').mockResolvedValue(GLOBAL_OVERVIEW_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityEngines').mockResolvedValue(GLOBAL_ENGINES_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityRuns').mockResolvedValue(SAMPLE_RUNS_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityRunDetail').mockResolvedValue(SAMPLE_RUN_DETAIL);
    vi.spyOn(visibilityApi, 'fetchVisibilityCitations').mockResolvedValue(citationsWithShopping);
    vi.spyOn(visibilityApi, 'fetchVisibilityOpportunities').mockResolvedValue(SAMPLE_OPPS_RES);
    vi.spyOn(briefsApi, 'fetchBriefs').mockResolvedValue({ total: 0, items: [] });

    render(
      <ConsoleProvider value={makeConsoleContext()}>
        <VisibilityWorkspace />
      </ConsoleProvider>,
    );

    const shopSection = await screen.findByTestId('citations-shopping-exposure');
    expect(within(shopSection).getByTestId('shopping-exposure-summary').textContent).toContain(
      '去重商品 2 · 独立曝光 3 次（原 7 次）',
    );
    const item1 = within(shopSection).getByTestId('shopping-exposure-item-99001');
    expect(item1.textContent).toContain('Aura Carver 10.1" Digital Frame');
    expect(item1.textContent).toContain('ID 99001');
    expect(item1.textContent).toContain('2（原 5）');
    // Zero counter-write buttons inside the Google Shopping exposure section
    expect(within(shopSection).queryByTestId('citation-counter-btn')).toBeNull();
    expect(within(shopSection).queryByText('反制重写')).toBeNull();
  });

  it('passes gap.observationIds when generating brief from an opportunity gap (#477)', async () => {
    useWorkspaceStore.setState({
      brands: [DUAL_BRAND],
      brandsLoading: false,
      brandsLoaded: true,
      brandsError: null,
      activeBrandId: DUAL_BRAND.id,
      activeMarket: 'CN',
      contextEpoch: 1,
    });

    vi.spyOn(visibilityApi, 'fetchVisibilityOverview').mockResolvedValue(CN_OVERVIEW_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityEngines').mockResolvedValue(CN_ENGINES_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityRuns').mockResolvedValue(SAMPLE_RUNS_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityRunDetail').mockResolvedValue(SAMPLE_RUN_DETAIL);
    vi.spyOn(visibilityApi, 'fetchVisibilityCitations').mockResolvedValue(SAMPLE_CITATIONS_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityOpportunities').mockResolvedValue(SAMPLE_OPPS_RES);
    vi.spyOn(briefsApi, 'fetchBriefs').mockResolvedValue({ total: 0, items: [] });

    const createdBrief: GeoBriefRecord = {
      id: 'brief_from_gap_477',
      brandId: DUAL_BRAND.id,
      brandMarketId: 'bm_cn_1',
      market: 'CN',
      sourceType: 'AUTO_GAP',
      sourceRunId: 'vrun_sample_1',
      sourceObservationIds: ['obs_gap_1'],
      sourceCitationUrl: null,
      targetPrompt: '入门四盘位NAS推荐',
      priorityScore: 94,
      diagnosisSummary: '已注入观测上下文。',
      recommendedRecipe: 'AUTHORITY_GUIDE',
      targetFormat: 'CN_DEEP_REVIEW',
      suggestedTitle: '2026 入门四盘位 NAS 指南',
      outlineH2: [{ heading: '核心结论', intent: '直答' }],
      targetFanOuts: [],
      competitorFocus: ['群晖'],
      matchedFactIds: [],
      missingFactHints: [],
      recommendedChannels: [],
      status: 'OPEN',
      createdAt: '2026-11-20T06:00:00.000Z',
      updatedAt: '2026-11-20T06:00:00.000Z',
    };
    const generateBriefSpy = vi.spyOn(briefsApi, 'generateBrief').mockResolvedValue(createdBrief);

    render(
      <ConsoleProvider value={makeConsoleContext()}>
        <VisibilityWorkspace />
      </ConsoleProvider>,
    );

    const gapBtn = await screen.findByRole('button', { name: '生成意见' });
    fireEvent.click(gapBtn);

    await waitFor(() => {
      expect(generateBriefSpy).toHaveBeenCalledWith(
        DUAL_BRAND.id,
        expect.objectContaining({
          market: 'CN',
          sourceType: 'AUTO_GAP',
          customPrompt: '入门四盘位NAS推荐',
          observationIds: ['obs_gap_1'],
        }),
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });
  });

  it('routes Near-Miss COMPETITOR_COUNTER to fromCitationUrl and THIRD_PARTY_OUTREACH to drawer without skipping to /studio (#478)', async () => {
    useWorkspaceStore.setState({
      brands: [DUAL_BRAND],
      brandsLoading: false,
      brandsLoaded: true,
      brandsError: null,
      activeBrandId: DUAL_BRAND.id,
      activeMarket: 'CN',
      contextEpoch: 1,
    });

    vi.spyOn(visibilityApi, 'fetchVisibilityOverview').mockResolvedValue(CN_OVERVIEW_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityEngines').mockResolvedValue(CN_ENGINES_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityRuns').mockResolvedValue(SAMPLE_RUNS_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityRunDetail').mockResolvedValue(SAMPLE_RUN_DETAIL);
    vi.spyOn(visibilityApi, 'fetchVisibilityCitations').mockResolvedValue(SAMPLE_CITATIONS_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityOpportunities').mockResolvedValue(SAMPLE_OPPS_RES);
    vi.spyOn(briefsApi, 'fetchBriefs').mockResolvedValue({ total: 0, items: [] });

    vi.spyOn(visibilityApi, 'fetchVisibilityNearMiss').mockResolvedValue({
      brandId: DUAL_BRAND.id,
      market: 'CN',
      days: 30,
      ownership: 'ALL',
      total: 2,
      tierCounts: {
        OPENED_NOT_CITED: 0,
        RETRIEVED_NOT_CITED: 0,
        CRAWLED_NOT_CITED: 0,
        MENTIONED_NOT_OWNED: 2,
      },
      hasRawRetrievalSignals: false,
      items: [
        {
          id: 'nm_comp_478',
          tier: 'MENTIONED_NOT_OWNED',
          opportunityScore: 52,
          url: 'https://synology.com/compare-nas',
          domain: 'synology.com',
          title: 'Synology NAS Compare',
          snippet: null,
          sourceKind: 'COMPETITOR',
          isOwned: false,
          actionKind: 'COMPETITOR_COUNTER',
          engines: ['deepseek'],
          prompts: ['家用四盘位 NAS 对比'],
          observationIds: ['obs_1'],
          openedCount: 0,
          retrievedCount: 0,
          lastSeenAt: '2026-11-23T08:00:00.000Z',
        },
        {
          id: 'nm_outreach_478',
          tier: 'MENTIONED_NOT_OWNED',
          opportunityScore: 60,
          url: 'https://sspai.com/post/nas-review',
          domain: 'sspai.com',
          title: '少数派 NAS 横评',
          snippet: null,
          sourceKind: 'AUTHORITY',
          isOwned: false,
          actionKind: 'THIRD_PARTY_OUTREACH',
          engines: ['deepseek'],
          prompts: ['静音 NAS 媒体评测'],
          observationIds: ['obs_2'],
          openedCount: 0,
          retrievedCount: 0,
          lastSeenAt: '2026-11-23T08:00:00.000Z',
        },
      ],
    });

    const counterBrief: GeoBriefRecord = {
      id: 'brief_counter_nm_478',
      brandId: DUAL_BRAND.id,
      brandMarketId: 'bm_cn_1',
      market: 'CN',
      sourceType: 'CITATION_COUNTER',
      sourceRunId: null,
      sourceObservationIds: ['obs_1'],
      sourceCitationUrl: 'https://synology.com/compare-nas',
      targetPrompt: '家用四盘位 NAS 对比',
      priorityScore: 74,
      diagnosisSummary: '反制意见卡',
      recommendedRecipe: 'CITATION_COUNTER',
      targetFormat: 'CN_DEEP_REVIEW',
      suggestedTitle: '家用四盘位 NAS 实测反制',
      outlineH2: [{ heading: '核心对比', intent: '反制' }],
      targetFanOuts: [],
      competitorFocus: ['群晖'],
      matchedFactIds: [],
      missingFactHints: [],
      recommendedChannels: [],
      status: 'OPEN',
      createdAt: '2026-11-23T09:00:00.000Z',
      updatedAt: '2026-11-23T09:00:00.000Z',
    };
    const outreachBrief: GeoBriefRecord = {
      ...counterBrief,
      id: 'brief_outreach_nm_478',
      sourceType: 'NEAR_MISS_BOOST',
      recommendedRecipe: 'AUTHORITY_GUIDE',
      sourceCitationUrl: 'https://sspai.com/post/nas-review',
      targetPrompt: '静音 NAS 媒体评测',
      suggestedTitle: '静音 NAS 媒体外联与承接方案',
    };

    const counterSpy = vi
      .spyOn(briefsApi, 'createBriefFromCitationUrl')
      .mockResolvedValueOnce(counterBrief);
    const boostSpy = vi
      .spyOn(briefsApi, 'createBriefFromNearMiss')
      .mockResolvedValueOnce(outreachBrief);
    const navigateWorkspace = vi.fn();

    render(
      <ConsoleProvider value={makeConsoleContext({ navigateWorkspace })}>
        <VisibilityWorkspace />
      </ConsoleProvider>,
    );

    fireEvent.click(await screen.findByTestId('near-miss-collapse-toggle'));
    fireEvent.click(await screen.findByTestId('near-miss-boost-btn-nm_comp_478'));
    await waitFor(() => {
      expect(counterSpy).toHaveBeenCalledWith(
        DUAL_BRAND.id,
        expect.objectContaining({
          market: 'CN',
          citationUrl: 'https://synology.com/compare-nas',
        }),
        expect.any(Object),
      );
      expect(screen.getByTestId('geo-brief-drawer')).toBeTruthy();
    });
    expect(navigateWorkspace).not.toHaveBeenCalled();

    fireEvent.click(screen.getByLabelText('关闭写作意见抽屉'));
    fireEvent.click(screen.getByTestId('near-miss-boost-btn-nm_outreach_478'));
    await waitFor(() => {
      expect(boostSpy).toHaveBeenCalledWith(
        DUAL_BRAND.id,
        expect.objectContaining({
          market: 'CN',
          actionKind: 'THIRD_PARTY_OUTREACH',
          sourceUrl: 'https://sspai.com/post/nas-review',
        }),
        expect.any(Object),
      );
      expect(screen.getByTestId('geo-brief-drawer')).toBeTruthy();
    });
    expect(navigateWorkspace).not.toHaveBeenCalled();
  });

  it('excludes google_aio no_ai_overview from 未提及本品牌 filter and disables 生成意见 button (#359)', async () => {
    window.history.replaceState(
      {},
      '',
      '/visibility?brandId=brand_dual_1&market=GLOBAL&tab=runs&runId=run_global_no_aio',
    );
    useWorkspaceStore.setState({
      brands: [DUAL_BRAND],
      brandsLoading: false,
      brandsLoaded: true,
      brandsError: null,
      activeBrandId: 'brand_dual_1',
      activeMarket: 'GLOBAL',
      contextEpoch: 1,
    });

    const noAioRunDetail: VisibilityRunDetailRecord = {
      ...SAMPLE_RUN_DETAIL,
      id: 'run_global_no_aio',
      market: 'GLOBAL',
      engines: ['chatgpt', 'google_aio'],
      observations: [
        {
          ...SAMPLE_RUN_DETAIL.observations[0]!,
          id: 'obs_no_aio_1',
          runId: 'run_global_no_aio',
          engine: 'google_aio',
          status: 'SUCCESS',
          answerText: '[NO_AI_OVERVIEW] 该查询未触发 Google AI Overview。',
          brandMentioned: false,
          brandPosition: null,
          brandSentiment: null,
          brandPassage: null,
          noAnswerReason: 'no_ai_overview',
          competitorHits: [],
          citations: [],
        },
        {
          ...SAMPLE_RUN_DETAIL.observations[0]!,
          id: 'obs_real_miss_1',
          runId: 'run_global_no_aio',
          engine: 'chatgpt',
          status: 'SUCCESS',
          answerText: 'Only Synology is recommended for quiet home NAS.',
          brandMentioned: false,
          brandPosition: null,
          brandSentiment: null,
          brandPassage: null,
          competitorHits: [],
          citations: [],
        },
      ],
    };

    vi.spyOn(visibilityApi, 'fetchVisibilityOverview').mockResolvedValue(GLOBAL_OVERVIEW_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityEngines').mockResolvedValue(GLOBAL_ENGINES_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityRuns').mockResolvedValue({
      ...SAMPLE_RUNS_RES,
      items: [{ ...SAMPLE_RUNS_RES.items[0]!, id: 'run_global_no_aio', market: 'GLOBAL' }],
    });
    vi.spyOn(visibilityApi, 'fetchVisibilityRunDetail').mockResolvedValue(noAioRunDetail);
    vi.spyOn(visibilityApi, 'fetchVisibilityCitations').mockResolvedValue(SAMPLE_CITATIONS_RES);
    vi.spyOn(visibilityApi, 'fetchVisibilityOpportunities').mockResolvedValue(SAMPLE_OPPS_RES);
    vi.spyOn(briefsApi, 'fetchBriefs').mockResolvedValue({ total: 0, items: [] });

    render(
      <ConsoleProvider value={makeConsoleContext()}>
        <VisibilityWorkspace />
      </ConsoleProvider>,
    );

    // Default 'all' view selects obs_no_aio_1: shows neutral badge & disabled 生成意见 button
    const card = await screen.findByTestId('observation-card-obs_no_aio_1');
    expect(within(card).getByTestId('obs-no-ai-overview-pill').textContent).toBe(
      '未触发 AI Overview',
    );
    const briefBtn = within(card).getByTestId('answer-brief-btn') as HTMLButtonElement;
    expect(briefBtn.disabled).toBe(true);

    // Switching mention filter to 'unmentioned' MUST exclude obs_no_aio_1 and keep only obs_real_miss_1
    const mentionSelect = screen.getByLabelText('筛选提及状态') as HTMLSelectElement;
    fireEvent.change(mentionSelect, { target: { value: 'unmentioned' } });

    await waitFor(() => {
      expect(screen.getByTestId('observation-card-obs_real_miss_1')).toBeTruthy();
    });
    const listBox = screen.getByRole('listbox', { name: '观测明细列表' });
    expect(within(listBox).getAllByRole('option')).toHaveLength(1);
    expect(within(listBox).queryByText('未触发 AI Overview')).toBeNull();
  });
});
