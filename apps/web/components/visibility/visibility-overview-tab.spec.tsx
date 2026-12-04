// @vitest-environment jsdom
import type { BrandProductLineDto, VisibilityOverviewResponse } from '@geomix/shared';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  VisibilityOverviewTab,
  allocateIntegerPercentages,
  buildDisplayedSovRows,
} from './visibility-overview-tab';

afterEach(() => {
  cleanup();
});

function makeOverview(
  overrides: Partial<VisibilityOverviewResponse> = {},
): VisibilityOverviewResponse {
  return {
    profileId: 'bm_global',
    brandId: 'brand_1',
    brandMarketId: 'bm_global',
    productLineId: null,
    market: 'GLOBAL',
    metrics: {
      completedChecks: 40,
      mentionedChecks: 20,
      visibilityPct: 50,
      shareOfVoice: {
        totalMentions: 244,
        brandMentions: 60,
        brandSharePct: 24.6,
        entries: [
          { name: 'MultiBrand', isBrand: true, mentions: 60, sharePct: 24.6 },
          { name: 'Comp1', isBrand: false, mentions: 35, sharePct: 14.3 },
          { name: 'Comp2', isBrand: false, mentions: 30, sharePct: 12.3 },
          { name: 'Comp3', isBrand: false, mentions: 25, sharePct: 10.2 },
          { name: 'Comp4', isBrand: false, mentions: 20, sharePct: 8.2 },
          { name: 'Comp5', isBrand: false, mentions: 16, sharePct: 6.6 },
          { name: 'Comp6', isBrand: false, mentions: 14, sharePct: 5.7 },
          { name: 'Comp7', isBrand: false, mentions: 12, sharePct: 4.9 },
          { name: 'Comp8', isBrand: false, mentions: 10, sharePct: 4.1 },
          { name: 'Comp9', isBrand: false, mentions: 9, sharePct: 3.7 },
          { name: 'Comp10', isBrand: false, mentions: 7, sharePct: 2.9 },
          { name: 'Comp11', isBrand: false, mentions: 6, sharePct: 2.5 },
        ],
      },
      avgPosition: 2.1,
      top1RatePct: 20,
      top3RatePct: 40,
      mrrScore: 34.5,
      sentimentSummary: {
        positive: 12,
        neutral: 6,
        mixed: 2,
        negative: 0,
        total: 20,
        positivePct: 60,
        negativePct: 0,
      },
      totalCitations: 20,
      ownedCitations: 4,
      ownedCitationChecks: 4,
      ownedCitationRatePct: 20,
      ownedCitationCheckRatePct: 10,
      topDomains: [],
    },
    trend: [],
    trendTimezone: 'UTC',
    byEngine: [
      {
        engine: 'chatgpt',
        completedChecks: 20,
        mentionedChecks: 10,
        visibilityPct: 50,
        avgPosition: 2.0,
        top1RatePct: 20,
        top3RatePct: 40,
        mrrScore: 35,
      },
    ],
    byProductLine: [
      {
        productLineId: 'pl_monitor',
        productLineName: 'Portable Monitor',
        completedChecks: 20,
        mentionedChecks: 15,
        visibilityPct: 75,
        avgPosition: 1.5,
        top1RatePct: 35,
        top3RatePct: 60,
        mrrScore: 52.5,
        shareOfVoice: {
          totalMentions: 50,
          brandMentions: 15,
          brandSharePct: 30,
          entries: [
            { name: 'ASUS ZenScreen', isBrand: false, mentions: 20, sharePct: 40 },
            { name: 'MultiBrand', isBrand: true, mentions: 15, sharePct: 30 },
            { name: 'UPERFECT', isBrand: false, mentions: 15, sharePct: 30 },
          ],
        },
      },
      {
        productLineId: 'pl_frame',
        productLineName: 'Digital Photo Frame',
        completedChecks: 20,
        mentionedChecks: 5,
        visibilityPct: 25,
        avgPosition: 3.0,
        top1RatePct: 5,
        top3RatePct: 20,
        mrrScore: 16.5,
        shareOfVoice: {
          totalMentions: 50,
          brandMentions: 5,
          brandSharePct: 10,
          entries: [
            { name: 'Aura Frames', isBrand: false, mentions: 30, sharePct: 60 },
            { name: 'Skylight', isBrand: false, mentions: 15, sharePct: 30 },
            { name: 'MultiBrand', isBrand: true, mentions: 5, sharePct: 10 },
          ],
        },
      },
    ],
    brandGroups: [],
    ...overrides,
  };
}

const TWO_PRODUCT_LINES: BrandProductLineDto[] = [
  {
    id: 'pl_monitor',
    brandId: 'brand_1',
    name: '便携屏',
    category: '便携显示器',
    localNamesJson: { GLOBAL: 'Portable Monitor' },
    localCategoriesJson: { GLOBAL: 'Portable Monitor' },
    competitorsJson: {},
    seedPromptsJson: {},
    sortOrder: 0,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  },
  {
    id: 'pl_frame',
    brandId: 'brand_1',
    name: '数码相框',
    category: '数码相框',
    localNamesJson: { GLOBAL: 'Digital Photo Frame' },
    localCategoriesJson: { GLOBAL: 'Digital Photo Frame' },
    competitorsJson: {},
    seedPromptsJson: {},
    sortOrder: 1,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  },
];

describe('VisibilityOverviewTab (#457 — multi-line SoV isolation & long-tail competitors)', () => {
  it('shows cross-category warning in multi-line All view and switches cleanly to isolated per-product-line SoV', () => {
    const overview = makeOverview();
    render(
      <VisibilityOverviewTab
        activeMarket="GLOBAL"
        days={14}
        overview={overview}
        opportunities={null}
        loading={false}
        error={null}
        productLines={TWO_PRODUCT_LINES}
        activeProductLineId={null}
        onSelectEngine={vi.fn()}
        onRetry={vi.fn()}
        onSwitchToRuns={vi.fn()}
        readOnly={false}
      />,
    );

    // Cross-category warning & product-line switcher visible in All view
    const notice = screen.getByTestId('visibility-sov-cross-category-notice');
    expect(notice.textContent).toContain('跨品类');
    expect(screen.getByTestId('visibility-sov-line-switcher')).toBeTruthy();

    // Switch to Digital Photo Frame line -> shows isolated same-category SoV (10.0%) and hides cross-category warning
    fireEvent.click(screen.getByTestId('visibility-sov-line-tab-pl_frame'));
    expect(screen.queryByTestId('visibility-sov-cross-category-notice')).toBeNull();
    expect(screen.getByText('Aura Frames')).toBeTruthy();
    expect(screen.getByText('60.0%（30 次）')).toBeTruthy();
    expect(screen.getByText('10.0%（5 次）')).toBeTruthy();
    expect(screen.queryByText('ASUS ZenScreen')).toBeNull();

    // Switch back to All -> restores aggregate view and cross-category warning
    fireEvent.click(screen.getByTestId('visibility-sov-line-tab-all'));
    expect(screen.getByTestId('visibility-sov-cross-category-notice')).toBeTruthy();
  });

  it('hides cross-category warning when scoped to a single product line', () => {
    const overview = makeOverview({ productLineId: 'pl_frame' });
    render(
      <VisibilityOverviewTab
        activeMarket="GLOBAL"
        days={14}
        overview={overview}
        opportunities={null}
        loading={false}
        error={null}
        productLines={TWO_PRODUCT_LINES}
        activeProductLineId="pl_frame"
        onSelectEngine={vi.fn()}
        onRetry={vi.fn()}
        onSwitchToRuns={vi.fn()}
        readOnly={false}
      />,
    );

    expect(screen.queryByTestId('visibility-sov-cross-category-notice')).toBeNull();
    expect(screen.queryByTestId('visibility-sov-line-switcher')).toBeNull();
  });

  it('aggregates competitors beyond Top 8 into 其他 N 个竞品 summing to 100% and toggles 展开全部 / 收起', () => {
    const overview = makeOverview({ byProductLine: [] });
    render(
      <VisibilityOverviewTab
        activeMarket="GLOBAL"
        days={14}
        overview={overview}
        opportunities={null}
        loading={false}
        error={null}
        productLines={[TWO_PRODUCT_LINES[0]!]}
        activeProductLineId={null}
        onSelectEngine={vi.fn()}
        onRetry={vi.fn()}
        onSwitchToRuns={vi.fn()}
        readOnly={false}
      />,
    );

    // Collapsed: Top 8 + Other 4 competitors (32 / 244 = 13.1%) -> visible sum = 212 + 32 = 244 (100%)
    const otherRow = screen.getByTestId('visibility-sov-other-row');
    expect(within(otherRow).getByText('其他 4 个竞品')).toBeTruthy();
    expect(within(otherRow).getByText('13.1%（32 次）')).toBeTruthy();
    expect(screen.queryByText('Comp8')).toBeNull();
    expect(screen.queryByText('Comp11')).toBeNull();

    const toggleBtn = screen.getByTestId('visibility-sov-expand-toggle');
    expect(toggleBtn.textContent).toBe('展开全部');

    // Expand -> shows all 12 entries and hides summary row
    fireEvent.click(toggleBtn);
    expect(screen.queryByTestId('visibility-sov-other-row')).toBeNull();
    expect(screen.getByText('Comp8')).toBeTruthy();
    expect(screen.getByText('Comp11')).toBeTruthy();
    expect(toggleBtn.textContent).toBe('收起');

    // Collapse back
    fireEvent.click(toggleBtn);
    expect(screen.getByTestId('visibility-sov-other-row')).toBeTruthy();
    expect(screen.queryByText('Comp11')).toBeNull();
  });

  it('pins brand entry into visible Top 8 when brand ranks below #8 so 其他 N 个竞品 never swallows brand', () => {
    const entries = [
      ...Array.from({ length: 9 }, (_, idx) => ({
        name: `BigComp${idx + 1}`,
        isBrand: false,
        mentions: 10,
        sharePct: 10,
      })),
      { name: 'MyBrand', isBrand: true, mentions: 5, sharePct: 5 },
      { name: 'SmallComp', isBrand: false, mentions: 5, sharePct: 5 },
    ];
    const { rows, hiddenCount } = buildDisplayedSovRows(entries, 100, false);
    expect(hiddenCount).toBe(3);
    expect(rows).toHaveLength(9); // 8 visible + 1 other summary
    expect(rows.some((r) => r.role === 'brand' && r.name === 'MyBrand')).toBe(true);
    const other = rows[rows.length - 1]!;
    expect(other).toMatchObject({
      role: 'other',
      name: '其他 3 个竞品',
      mentions: 25,
      sharePct: 25,
    });
  });

  it('rounds sentiment percentages to sum strictly to 100% (#505) and displays failed-only engines in rank comparison (#504)', () => {
    expect(allocateIntegerPercentages([5, 5, 4, 0])).toEqual([36, 36, 28, 0]);
    expect(allocateIntegerPercentages([5, 5, 4, 0]).reduce((a, b) => a + b, 0)).toBe(100);
    expect(allocateIntegerPercentages([1, 1, 1, 0]).reduce((a, b) => a + b, 0)).toBe(100);
    expect(allocateIntegerPercentages([0, 0, 0, 0])).toEqual([0, 0, 0, 0]);

    const overview = makeOverview({
      byEngine: [
        {
          engine: 'chatgpt',
          completedChecks: 10,
          mentionedChecks: 5,
          visibilityPct: 50,
          avgPosition: 2.0,
          top1RatePct: 20,
          top3RatePct: 40,
          mrrScore: 35,
        },
        {
          engine: 'gemini',
          completedChecks: 0,
          mentionedChecks: 0,
          visibilityPct: 0,
          avgPosition: null,
          failedChecks: 9,
        },
      ],
    });
    render(
      <VisibilityOverviewTab
        activeMarket="GLOBAL"
        days={14}
        overview={overview}
        opportunities={null}
        loading={false}
        error={null}
        productLines={[]}
        activeProductLineId={null}
        onSelectEngine={vi.fn()}
        onRetry={vi.fn()}
        onSwitchToRuns={vi.fn()}
        readOnly={false}
      />,
    );
    const engineRank = screen.getByTestId('visibility-rank-by-engine');
    expect(within(engineRank).getByText('Gemini')).toBeTruthy();
    expect(within(engineRank).getByText('采集失败（9）')).toBeTruthy();
  });
});
