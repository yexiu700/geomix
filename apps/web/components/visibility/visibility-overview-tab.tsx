'use client';

import type {
  BrandProductLineDto,
  GeoMarket,
  ShareOfVoiceEntry,
  VisibilityEngineAvailabilityItem,
  VisibilityEngineKey,
  VisibilityOpportunitiesResponse,
  VisibilityOverviewResponse,
  VisibilitySentiment,
} from '@geomix/shared';
import {
  MRR_SCORE_TOOLTIP_ZH,
  UX_GLOSSARY_TOOLTIPS,
  UX_LOW_SAMPLE_THRESHOLD,
  UX_TERMS,
  VISIBILITY_ENGINE_LABELS,
  VISIBILITY_SENTIMENT_LABELS,
  VISIBILITY_SENTIMENTS,
  resolveProductLineDisplayLabel,
} from '@geomix/shared';
import { Button, Tag } from 'antd';
import type { JSX, ReactNode } from 'react';
import { useState } from 'react';
import { formatPct } from '../../lib/design-tokens';
import { GEO_BRIEF_SOURCE_SHORT } from '../../lib/short-labels';
import { EngineChipList, SignalError, SignalSkeleton, TruncText } from '../geo/primitives';
import { SonarDial } from '../geo/sonar-dial';
import { EmptyState, Explain, KpiStrip, Section, StatusBadge, type KpiStripItem } from '../ui';
import { VisibilityTrendChart } from './visibility-trend-chart';

const SOV_COLLAPSED_LIMIT = 8;

export type DisplayedSovRow = {
  key: string;
  name: string;
  mentions: number;
  sharePct: number;
  role: 'brand' | 'competitor' | 'other';
};

/**
 * 构建竞品声量展示行（Issue #457）：
 * - <= 8 项或展开态：展示全部条目；
 * - > 8 项且收起态：保留 Top 8（若本品牌跌出前 8 则固定纳入前 8，避免被归入「其他竞品」），
 *   将剩余 N 个竞品汇总为「其他 N 个竞品」行，确保可见占比之和与 100% 对齐。
 */
export function buildDisplayedSovRows(
  entries: readonly ShareOfVoiceEntry[],
  totalMentions: number,
  expanded: boolean,
): { rows: DisplayedSovRow[]; hiddenCount: number } {
  if (entries.length <= SOV_COLLAPSED_LIMIT || expanded) {
    return {
      rows: entries.map((entry) => ({
        key: `${entry.isBrand ? 'b' : 'c'}-${entry.name}`,
        name: entry.name,
        mentions: entry.mentions,
        sharePct: entry.sharePct,
        role: entry.isBrand ? 'brand' : 'competitor',
      })),
      hiddenCount: 0,
    };
  }

  let visible = entries.slice(0, SOV_COLLAPSED_LIMIT);
  let hidden = entries.slice(SOV_COLLAPSED_LIMIT);
  const brandInHiddenIdx = hidden.findIndex((entry) => entry.isBrand);
  if (brandInHiddenIdx >= 0) {
    const brandEntry = hidden[brandInHiddenIdx]!;
    const bumpedOut = visible[visible.length - 1]!;
    visible = [...visible.slice(0, SOV_COLLAPSED_LIMIT - 1), brandEntry];
    hidden = [
      bumpedOut,
      ...hidden.slice(0, brandInHiddenIdx),
      ...hidden.slice(brandInHiddenIdx + 1),
    ];
  }

  const otherMentions = hidden.reduce((sum, item) => sum + item.mentions, 0);
  const otherSharePct =
    totalMentions > 0 ? Math.round((otherMentions / totalMentions) * 1000) / 10 : 0;

  return {
    rows: [
      ...visible.map((entry) => ({
        key: `${entry.isBrand ? 'b' : 'c'}-${entry.name}`,
        name: entry.name,
        mentions: entry.mentions,
        sharePct: entry.sharePct,
        role: (entry.isBrand ? 'brand' : 'competitor') as 'brand' | 'competitor',
      })),
      {
        key: '__other_competitors__',
        name: `其他 ${hidden.length} 个竞品`,
        mentions: otherMentions,
        sharePct: otherSharePct,
        role: 'other',
      },
    ],
    hiddenCount: hidden.length,
  };
}

export type VisibilityOverviewTabProps = {
  activeMarket: GeoMarket;
  days: number;
  overview: VisibilityOverviewResponse | null;
  opportunities: VisibilityOpportunitiesResponse | null;
  loading: boolean;
  error: string | null;
  selectedEngine?: VisibilityEngineKey;
  marketEngines?: readonly VisibilityEngineAvailabilityItem[];
  /** Optional configured product lines for multi-line cross-category SoV guard (#457). */
  productLines?: readonly BrandProductLineDto[];
  /** Optional active product line filter ID (null = All product lines). */
  activeProductLineId?: string | null;
  /** Optional callback to switch global product line filter. */
  onSelectProductLine?: (productLineId: string | null) => void;
  onSelectEngine: (engine: VisibilityEngineKey | undefined) => void;
  onInspectRuns?: (engine?: VisibilityEngineKey) => void;
  onRetry: () => void;
  onSwitchToRuns: () => void;
  readOnly: boolean;
  /** Optional M3 slot for full GeoBrief list & 2-20 batch launch toolbar. */
  briefsSlot?: ReactNode;
  /** Optional v2.2 slot for 4-tier Near-Miss panel rendered on Overview when active. */
  nearMissSlot?: ReactNode;
};

/**
 * 最大余数法（Largest Remainder / Hamilton Method）：
 * 确保非零情感分布的整数百分比之和严格等于 100%（#505）。
 */
export function allocateIntegerPercentages(counts: readonly number[]): number[] {
  const safe = counts.map((c) => (Number.isFinite(c) && c > 0 ? c : 0));
  const total = safe.reduce((acc, v) => acc + v, 0);
  if (total <= 0) return safe.map(() => 0);

  const exact = safe.map((c) => (c / total) * 100);
  const floors = exact.map((v) => Math.floor(v));
  let remainder = 100 - floors.reduce((acc, v) => acc + v, 0);

  const order = safe
    .map((count, idx) => ({ idx, count, frac: (exact[idx] ?? 0) - (floors[idx] ?? 0) }))
    .filter((item) => item.count > 0)
    .sort((a, b) => b.frac - a.frac || b.count - a.count || a.idx - b.idx);

  for (let i = 0; i < order.length && remainder > 0; i += 1) {
    const idx = order[i]!.idx;
    floors[idx] = (floors[idx] ?? 0) + 1;
    remainder -= 1;
  }
  return floors;
}

export function VisibilityOverviewTab({
  activeMarket,
  days,
  overview,
  opportunities,
  loading,
  error,
  selectedEngine,
  marketEngines,
  productLines,
  activeProductLineId,
  onSelectProductLine,
  onSelectEngine,
  onInspectRuns,
  onRetry,
  onSwitchToRuns,
  readOnly,
  briefsSlot,
  nearMissSlot,
}: VisibilityOverviewTabProps): JSX.Element {
  const [showSentiment, setShowSentiment] = useState(false);
  const [selectedSovLineId, setSelectedSovLineId] = useState<string | null>(null);
  const [sovExpanded, setSovExpanded] = useState(false);

  if (error && !overview) {
    return (
      <Section variant="card">
        <SignalError message={error} onRetry={onRetry} />
      </Section>
    );
  }

  const metrics = overview?.metrics;
  const completedChecks = metrics?.completedChecks ?? 0;
  const totalMentions = metrics?.shareOfVoice.totalMentions ?? 0;
  const totalCitations = metrics?.totalCitations ?? 0;
  const sovEntries = metrics?.shareOfVoice.entries ?? [];
  const effectiveProductLineId =
    activeProductLineId !== undefined ? activeProductLineId : (overview?.productLineId ?? null);
  const productLineSovGroups = (overview?.byProductLine ?? []).filter(
    (item) => item.productLineId !== null && Boolean(item.shareOfVoice),
  );
  const realBreakdownLineCount = (overview?.byProductLine ?? []).filter(
    (item) => item.productLineId !== null,
  ).length;
  const configuredLineCount = productLines?.length ?? 0;
  const isMultiLineAllView =
    effectiveProductLineId === null && (configuredLineCount >= 2 || realBreakdownLineCount >= 2);
  const matchedSovLine =
    isMultiLineAllView && selectedSovLineId
      ? (productLineSovGroups.find((item) => item.productLineId === selectedSovLineId) ?? null)
      : null;
  const activeSovSummary = matchedSovLine?.shareOfVoice ?? metrics?.shareOfVoice;
  const activeSovEntries = activeSovSummary?.entries ?? sovEntries;
  const activeSovTotalMentions = activeSovSummary?.totalMentions ?? totalMentions;
  const { rows: displayedSovRows } = buildDisplayedSovRows(
    activeSovEntries,
    activeSovTotalMentions,
    sovExpanded,
  );
  const canExpandSov = activeSovEntries.length > SOV_COLLAPSED_LIMIT;
  const sentiment = metrics?.sentimentSummary;
  const sentimentTotal = sentiment?.total ?? 0;
  const gaps = opportunities?.gaps ?? [];
  const totalMarketEngines = marketEngines?.length ?? 0;
  const availableMarketEngines = marketEngines
    ? marketEngines.filter((item) => item.available).length
    : 0;
  const visibleEngineCount =
    totalMarketEngines > 0 ? totalMarketEngines : activeMarket === 'CN' ? 4 : 5;
  const visibleEngineKeys =
    totalMarketEngines > 0 ? marketEngines!.map((item) => item.key) : undefined;
  const onlineEngineKeys =
    totalMarketEngines > 0
      ? marketEngines!.filter((item) => item.available).map((item) => item.key)
      : undefined;
  const offlineEngineKeys =
    totalMarketEngines > 0
      ? marketEngines!.filter((item) => !item.available).map((item) => item.key)
      : undefined;
  const trendTimezoneLabel =
    (overview?.trendTimezone ?? (activeMarket === 'GLOBAL' ? 'UTC' : 'Asia/Shanghai')) === 'UTC'
      ? 'UTC'
      : '上海自然日';
  const showEngineCoverageBadge =
    totalMarketEngines > 0 && availableMarketEngines < totalMarketEngines;
  const hasSimulatedObservations = Boolean(metrics?.hasSimulatedObservations);

  const rankEngineRows = (overview?.byEngine ?? [])
    .filter(
      (item) =>
        item.completedChecks > 0 ||
        (item.failedChecks ?? 0) > 0 ||
        (item.noAiOverviewChecks ?? 0) > 0,
    )
    .slice()
    .sort((a, b) => {
      const aHas = a.completedChecks > 0 ? 1 : 0;
      const bHas = b.completedChecks > 0 ? 1 : 0;
      if (aHas !== bHas) return bHas - aHas;
      return (
        (b.mrrScore ?? -1) - (a.mrrScore ?? -1) ||
        (b.top1RatePct ?? -1) - (a.top1RatePct ?? -1) ||
        b.visibilityPct - a.visibilityPct
      );
    });
  const rankProductLineRows = (overview?.byProductLine ?? []).filter(
    (item) => item.completedChecks > 0,
  );
  const posAvgText =
    metrics?.avgPosition !== null && metrics?.avgPosition !== undefined
      ? `#${metrics.avgPosition.toFixed(1)}`
      : '—';

  const isLowSample = completedChecks > 0 && completedChecks < UX_LOW_SAMPLE_THRESHOLD;
  const lowSampleExplain = `当前有效观测仅 ${completedChecks} 条（不足 ${UX_LOW_SAMPLE_THRESHOLD} 条），结果仅供参考，建议增加问句或引擎复测。`;
  const mentionPctValue = metrics?.visibilityPct ?? 0;
  const sovPctValue = metrics?.shareOfVoice.brandSharePct ?? 0;

  const kpiItems: KpiStripItem[] = [
    {
      key: 'mention',
      testId: 'visibility-kpi-mention',
      label: '提及率',
      value: completedChecks > 0 ? formatPct(metrics?.visibilityPct) : '—',
      progressPct: completedChecks > 0 ? mentionPctValue : undefined,
      tone: 'success',
      badge:
        isLowSample && mentionPctValue >= 99.95
          ? {
              label: UX_TERMS.lowSampleTag,
              tone: 'warning',
              explain: lowSampleExplain,
              testId: 'visibility-kpi-mention-low-sample',
            }
          : undefined,
      caption:
        completedChecks > 0
          ? `${metrics?.mentionedChecks ?? 0} / ${completedChecks} · 有效观测`
          : '暂无有效观测',
    },
    {
      key: 'sov',
      testId: 'visibility-kpi-sov',
      label: '声量',
      value: totalMentions > 0 ? formatPct(metrics?.shareOfVoice.brandSharePct) : '—',
      progressPct: totalMentions > 0 ? sovPctValue : undefined,
      tone: 'active',
      badge:
        isLowSample && totalMentions > 0 && sovPctValue >= 99.95
          ? {
              label: UX_TERMS.lowSampleTag,
              tone: 'warning',
              explain: lowSampleExplain,
              testId: 'visibility-kpi-sov-low-sample',
            }
          : undefined,
      caption:
        totalMentions > 0
          ? `${metrics?.shareOfVoice.brandMentions ?? 0} / ${totalMentions} · 总提及`
          : '等待监测数据',
    },
    {
      key: 'position',
      testId: 'visibility-kpi-position',
      label: 'Top-1 首推率',
      value: completedChecks > 0 ? formatPct(metrics?.top1RatePct) : '—',
      progressPct: completedChecks > 0 ? (metrics?.top1RatePct ?? 0) : undefined,
      tone: completedChecks > 0 ? 'warning' : 'neutral',
      caption:
        completedChecks > 0
          ? `Top-3 占比 ${formatPct(metrics?.top3RatePct)} · 均位 ${posAvgText}`
          : '暂无有效观测',
    },
    {
      key: 'owned',
      testId: 'visibility-kpi-owned',
      label: '自有引用',
      value: totalCitations > 0 ? formatPct(metrics?.ownedCitationRatePct) : '—',
      progressPct: totalCitations > 0 ? (metrics?.ownedCitationRatePct ?? 0) : undefined,
      tone: 'success',
      caption:
        totalCitations > 0
          ? `${metrics?.ownedCitations ?? 0} / ${totalCitations} · 总引用`
          : '暂无引用信源',
    },
  ];

  return (
    <div className="gm-vis-tab-stack">
      {/* 4 KPI Strip (No colored top border stripes) */}
      <KpiStrip
        items={kpiItems}
        loading={loading && !overview}
        skeletonCount={4}
        aria-label="可见度核心指标"
        data-testid="visibility-kpi-strip"
      />

      {/* 12-Column Unified Chart Grid */}
      <div className="gm-vis-chart-grid">
        <Section
          variant="card"
          className="gm-vis-chart-card gm-vis-chart-span-5"
          title="声呐盘"
          actions={
            <div className="gm-vis-chart-meta">
              <span className="gm-vis-chart-unit">单位：%</span>
              <span className="gm-vis-chart-range gm-num">近 {days} 天</span>
              <Explain
                text={`当前市场引擎组：${activeMarket === 'CN' ? '国内' : '海外'} ${visibleEngineCount} 引擎`}
              />
              {selectedEngine ? (
                <Tag
                  closable
                  onClose={(e) => {
                    e.preventDefault();
                    onSelectEngine(undefined);
                  }}
                >
                  当前筛选：{VISIBILITY_ENGINE_LABELS[selectedEngine]}
                </Tag>
              ) : null}
            </div>
          }
        >
          {showEngineCoverageBadge ||
          hasSimulatedObservations ||
          (completedChecks > 0 && onInspectRuns) ? (
            <div className="gm-vis-dial-meta-bar">
              {showEngineCoverageBadge ? (
                <StatusBadge
                  tone="warning"
                  data-testid="visibility-engine-coverage-badge"
                  label={`当前在线 ${availableMarketEngines}/${totalMarketEngines} 引擎`}
                />
              ) : null}
              {hasSimulatedObservations ? (
                <StatusBadge
                  tone="warning"
                  data-testid="visibility-simulated-badge"
                  label="含模拟采集数据"
                />
              ) : null}
              {completedChecks > 0 && onInspectRuns ? (
                <Button
                  size="small"
                  data-testid="visibility-reconcile-btn"
                  onClick={() => onInspectRuns(selectedEngine)}
                >
                  核对观测
                </Button>
              ) : null}
            </div>
          ) : null}
          <SonarDial
            market={activeMarket}
            engines={
              onlineEngineKeys && onlineEngineKeys.length > 0 ? onlineEngineKeys : visibleEngineKeys
            }
            offlineEngines={offlineEngineKeys}
            byEngine={overview?.byEngine}
            overallPct={metrics?.visibilityPct ?? 0}
            selectedEngine={selectedEngine}
            onSelectEngine={onSelectEngine}
            loading={loading && !overview}
            error={error}
            onRetry={onRetry}
          />
        </Section>

        <Section
          variant="card"
          className="gm-vis-chart-card gm-vis-chart-span-7"
          title="提及趋势"
          actions={
            <div className="gm-vis-chart-meta">
              <span className="gm-vis-chart-unit">单位：%</span>
              <span className="gm-vis-chart-range gm-num">近 {days} 天</span>
              <Explain
                text={`按${trendTimezoneLabel === 'UTC' ? ' UTC 自然日' : '上海自然日'}聚合有效观测提及率${selectedEngine ? ` · ${VISIBILITY_ENGINE_LABELS[selectedEngine]}` : ''}`}
              />
            </div>
          }
        >
          <VisibilityTrendChart
            points={overview?.trend ?? []}
            selectedEngine={selectedEngine}
            days={days}
            timezoneLabel={trendTimezoneLabel}
            loading={loading && !overview}
          />
        </Section>

        <Section
          variant="card"
          className={`gm-vis-chart-card ${showSentiment ? 'gm-vis-chart-span-6' : 'gm-vis-chart-span-12'}`}
          title="竞品声量"
          actions={
            <div className="gm-vis-chart-meta">
              <span className="gm-vis-chart-unit">单位：占比 %</span>
              <span className="gm-vis-chart-range gm-num">近 {days} 天</span>
              <Explain text="本品牌高亮显示，竞品以中性灰阶对照。" />
              <Button
                size="small"
                type="text"
                autoInsertSpace={false}
                data-testid="visibility-sentiment-toggle"
                aria-expanded={showSentiment}
                onClick={() => setShowSentiment((v) => !v)}
              >
                {showSentiment ? '收起情感' : '情感分布'}
              </Button>
            </div>
          }
        >
          {loading && !overview ? (
            <SignalSkeleton variant="row" rows={4} />
          ) : activeSovEntries.length === 0 || activeSovTotalMentions === 0 ? (
            <EmptyState
              size="compact"
              title="暂无声量"
              description="完成监测后展示本品牌与竞品提及占比"
            />
          ) : (
            <>
              {isMultiLineAllView ? (
                <div className="gm-vis-sov-scope-bar">
                  {!matchedSovLine ? (
                    <div
                      className="gm-vis-sov-cross-notice"
                      role="status"
                      data-testid="visibility-sov-cross-category-notice"
                    >
                      <StatusBadge tone="warning" label="跨品类" />
                      <span>
                        当前为多产品线汇总，跨品类竞品声量不可直接横比；请按产品线切换查看同品类真实竞争格局。
                      </span>
                    </div>
                  ) : null}
                  {productLineSovGroups.length > 0 ? (
                    <div
                      className="gm-vis-sov-line-pills"
                      role="group"
                      aria-label="按产品线切换竞品声量"
                      data-testid="visibility-sov-line-switcher"
                    >
                      <button
                        type="button"
                        className={`gm-vis-sov-line-pill${matchedSovLine === null ? ' gm-vis-sov-line-pill--active' : ''}`}
                        aria-pressed={matchedSovLine === null}
                        data-testid="visibility-sov-line-tab-all"
                        onClick={() => {
                          setSelectedSovLineId(null);
                          setSovExpanded(false);
                        }}
                      >
                        全部
                      </button>
                      {productLineSovGroups.map((line) => {
                        const active = matchedSovLine?.productLineId === line.productLineId;
                        return (
                          <button
                            key={line.productLineId}
                            type="button"
                            className={`gm-vis-sov-line-pill${active ? ' gm-vis-sov-line-pill--active' : ''}`}
                            aria-pressed={active}
                            title={line.productLineName}
                            data-testid={`visibility-sov-line-tab-${line.productLineId}`}
                            onClick={() => {
                              setSelectedSovLineId(line.productLineId);
                              setSovExpanded(false);
                            }}
                          >
                            {line.productLineName}
                          </button>
                        );
                      })}
                    </div>
                  ) : productLines && productLines.length >= 2 && onSelectProductLine ? (
                    <div
                      className="gm-vis-sov-line-pills"
                      role="group"
                      aria-label="切换产品线查看同品类声量"
                      data-testid="visibility-sov-line-switcher"
                    >
                      {productLines.map((line) => {
                        const label = resolveProductLineDisplayLabel(line, activeMarket);
                        return (
                          <button
                            key={line.id}
                            type="button"
                            className="gm-vis-sov-line-pill"
                            title={label}
                            data-testid={`visibility-sov-line-tab-${line.id}`}
                            onClick={() => onSelectProductLine(line.id)}
                          >
                            {label}
                          </button>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              ) : null}

              <div className="gm-vis-sov-list">
                {displayedSovRows.map((entry) => (
                  <div
                    key={entry.key}
                    className="gm-sov-row"
                    data-sov-role={entry.role}
                    data-testid={entry.role === 'other' ? 'visibility-sov-other-row' : undefined}
                  >
                    <div className="gm-sov-row-head">
                      <span
                        className={`gm-vis-sov-name${entry.role === 'brand' ? ' gm-vis-sov-name--brand' : ''}`}
                      >
                        <TruncText text={entry.name} lines={1} />
                        {entry.role === 'brand' ? (
                          <StatusBadge tone="success" label="本品牌" />
                        ) : null}
                      </span>
                      <span className="gm-num gm-vis-sov-val">
                        {formatPct(entry.sharePct)}（{entry.mentions} 次）
                      </span>
                    </div>
                    <div className="gm-sov-track">
                      <div
                        className={`gm-sov-fill ${
                          entry.role === 'brand'
                            ? 'gm-sov-fill--brand'
                            : entry.role === 'other'
                              ? 'gm-sov-fill--other'
                              : 'gm-sov-fill--competitor'
                        }`}
                        style={{
                          width: `${entry.mentions > 0 ? Math.max(2, Math.min(100, entry.sharePct)) : 0}%`,
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>

              {canExpandSov ? (
                <div className="gm-vis-sov-footer">
                  <Button
                    size="small"
                    type="text"
                    autoInsertSpace={false}
                    data-testid="visibility-sov-expand-toggle"
                    aria-expanded={sovExpanded}
                    onClick={() => setSovExpanded((v) => !v)}
                  >
                    {sovExpanded ? '收起' : '展开全部'}
                  </Button>
                </div>
              ) : null}
            </>
          )}
        </Section>

        {showSentiment ? (
          <Section
            variant="card"
            className="gm-vis-chart-card gm-vis-chart-span-6"
            title="情感分布"
            actions={
              <div className="gm-vis-chart-meta">
                <span className="gm-vis-chart-unit">单位：次数 / %</span>
                <span className="gm-vis-chart-range gm-num">近 {days} 天</span>
                <Explain text="已提及回答的正负面情感构成。" />
              </div>
            }
          >
            {loading && !overview ? (
              <SignalSkeleton variant="row" rows={4} />
            ) : sentimentTotal === 0 || !sentiment ? (
              <EmptyState
                size="compact"
                title="暂无样本"
                description="品牌被 AI 提及后将展示正负面情感分布"
              />
            ) : (
              <div className="gm-vis-sentiment-box">
                <div className="gm-sentiment-bar" role="img" aria-label="品牌情感占比条">
                  {VISIBILITY_SENTIMENTS.map((sKey: VisibilitySentiment) => {
                    const count = sentiment[sKey];
                    const pct = sentimentTotal > 0 ? (count / sentimentTotal) * 100 : 0;
                    if (pct <= 0) return null;
                    return (
                      <div
                        key={sKey}
                        className={`gm-vis-sentiment-seg--${sKey}`}
                        style={{ width: `${pct}%` }}
                        title={`${VISIBILITY_SENTIMENT_LABELS[sKey]} ${count} 次 (${pct.toFixed(1)}%)`}
                      />
                    );
                  })}
                </div>
                <div className="gm-sentiment-legend">
                  {(() => {
                    const counts = VISIBILITY_SENTIMENTS.map((k) => sentiment[k]);
                    const roundedPcts = allocateIntegerPercentages(counts);
                    return VISIBILITY_SENTIMENTS.map((sKey: VisibilitySentiment, idx: number) => {
                      const count = sentiment[sKey];
                      const pctInt = roundedPcts[idx] ?? 0;
                      return (
                        <div key={sKey} className="gm-vis-sentiment-item">
                          <span className={`gm-vis-sentiment-dot gm-vis-sentiment-dot--${sKey}`} />
                          <span>{VISIBILITY_SENTIMENT_LABELS[sKey]}</span>
                          <span className="gm-num gm-vis-sentiment-num">
                            {count}（{pctInt}%）
                          </span>
                        </div>
                      );
                    });
                  })()}
                </div>
              </div>
            )}
          </Section>
        ) : null}
      </div>

      {/* Multi-engine & multi-product-line MRR rank score comparison (#443) */}
      {rankEngineRows.length > 0 || rankProductLineRows.length > 0 ? (
        <Section
          variant="card"
          data-testid="visibility-rank-comparison"
          title="顺位对比"
          actions={
            <div className="gm-vis-chart-meta">
              <span className="gm-vis-chart-unit">顺位加权分（0–100）</span>
              <span className="gm-vis-chart-range gm-num">近 {days} 天</span>
              <Explain text={MRR_SCORE_TOOLTIP_ZH} label="顺位加权分说明" />
            </div>
          }
        >
          <div className="gm-vis-rank-stack">
            {rankEngineRows.length > 0 ? (
              <div className="gm-vis-rank-group" data-testid="visibility-rank-by-engine">
                {rankProductLineRows.length > 0 ? (
                  <div className="gm-vis-rank-subtitle">多引擎顺位对比</div>
                ) : null}
                <div className="gm-vis-rank-table-wrap">
                  <table className="gm-vis-rank-table">
                    <thead>
                      <tr>
                        <th className="gm-vis-rank-col-name">引擎</th>
                        <th className="gm-vis-rank-col-num">提及率</th>
                        <th className="gm-vis-rank-col-num">Top-1 首推率</th>
                        <th className="gm-vis-rank-col-num">Top-3 占比</th>
                        <th className="gm-vis-rank-col-score">
                          <span className="gm-vis-rank-th-inline">
                            <span>顺位加权分（0–100）</span>
                            <Explain text={MRR_SCORE_TOOLTIP_ZH} label="顺位加权分口径" />
                          </span>
                        </th>
                        <th className="gm-vis-rank-col-num">均位</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rankEngineRows.map((row) => {
                        const isSelected = selectedEngine === row.engine;
                        const hasValidData = row.completedChecks > 0;
                        const failedCount = row.failedChecks ?? 0;
                        const noAioCount = row.noAiOverviewChecks ?? 0;
                        return (
                          <tr
                            key={row.engine}
                            className={isSelected ? 'gm-vis-rank-row--active' : undefined}
                          >
                            <td className="gm-vis-rank-name">
                              <TruncText
                                text={VISIBILITY_ENGINE_LABELS[row.engine] ?? row.engine}
                                lines={1}
                              />
                            </td>
                            <td className="gm-num gm-vis-rank-num">
                              {hasValidData
                                ? formatPct(row.visibilityPct)
                                : failedCount > 0
                                  ? `采集失败（${failedCount}）`
                                  : noAioCount > 0
                                    ? '未触发 AIO'
                                    : '无有效数据'}
                            </td>
                            <td className="gm-num gm-vis-rank-num gm-vis-rank-top1">
                              {hasValidData && typeof row.top1RatePct === 'number'
                                ? formatPct(row.top1RatePct)
                                : '—'}
                            </td>
                            <td className="gm-num gm-vis-rank-num">
                              {hasValidData && typeof row.top3RatePct === 'number'
                                ? formatPct(row.top3RatePct)
                                : '—'}
                            </td>
                            <td className="gm-num gm-vis-rank-num gm-vis-rank-mrr">
                              {hasValidData && typeof row.mrrScore === 'number'
                                ? row.mrrScore.toFixed(1)
                                : '—'}
                            </td>
                            <td className="gm-num gm-vis-rank-num">
                              {hasValidData && row.avgPosition !== null
                                ? `#${row.avgPosition.toFixed(1)}`
                                : '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : null}

            {rankProductLineRows.length > 0 ? (
              <div className="gm-vis-rank-group" data-testid="visibility-rank-by-product-line">
                <div className="gm-vis-rank-subtitle">多产品线顺位对比</div>
                <div className="gm-vis-rank-table-wrap">
                  <table className="gm-vis-rank-table">
                    <thead>
                      <tr>
                        <th className="gm-vis-rank-col-name">产品线</th>
                        <th className="gm-vis-rank-col-num">提及率</th>
                        <th className="gm-vis-rank-col-num">Top-1 首推率</th>
                        <th className="gm-vis-rank-col-num">Top-3 占比</th>
                        <th className="gm-vis-rank-col-score">
                          <span className="gm-vis-rank-th-inline">
                            <span>顺位加权分（0–100）</span>
                            <Explain text={MRR_SCORE_TOOLTIP_ZH} label="顺位加权分口径" />
                          </span>
                        </th>
                        <th className="gm-vis-rank-col-num">均位</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rankProductLineRows.map((row) => (
                        <tr key={row.productLineId ?? '__general__'}>
                          <td className="gm-vis-rank-name">
                            {row.productLineId === null ? (
                              <span className="gm-vis-rank-th-inline">
                                <TruncText text={UX_TERMS.brandGeneral} lines={1} />
                                <Explain
                                  text={UX_GLOSSARY_TOOLTIPS.brandGeneral}
                                  label="品牌通用说明"
                                />
                              </span>
                            ) : (
                              <TruncText text={row.productLineName} lines={1} />
                            )}
                          </td>
                          <td className="gm-num gm-vis-rank-num">{formatPct(row.visibilityPct)}</td>
                          <td className="gm-num gm-vis-rank-num gm-vis-rank-top1">
                            {formatPct(row.top1RatePct)}
                          </td>
                          <td className="gm-num gm-vis-rank-num">{formatPct(row.top3RatePct)}</td>
                          <td className="gm-num gm-vis-rank-num gm-vis-rank-mrr">
                            {row.mrrScore.toFixed(1)}
                          </td>
                          <td className="gm-num gm-vis-rank-num">
                            {row.avgPosition !== null ? `#${row.avgPosition.toFixed(1)}` : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : null}
          </div>
        </Section>
      ) : null}

      {/* GEO Writing Briefs Slot (M3 Ready) */}
      <Section
        variant="card"
        data-testid="visibility-briefs-slot"
        title="写作建议"
        actions={
          <div className="gm-vis-chart-meta">
            <Explain text="基于当前市场可见度诊断自动识别竞品霸榜缺口、顺位落后与口碑风险。" />
            {!readOnly ? (
              <Button size="small" onClick={onSwitchToRuns}>
                发起监测
              </Button>
            ) : null}
          </div>
        }
      >
        {briefsSlot ? (
          briefsSlot
        ) : completedChecks === 0 ? (
          <EmptyState
            size="compact"
            title="暂无建议"
            description="发起当前市场的 AI 引擎监测，系统将自动识别竞品霸榜缺口、顺位落后与负面情感问题。"
            action={
              readOnly ? undefined : (
                <Button size="small" onClick={onSwitchToRuns}>
                  发起监测
                </Button>
              )
            }
          />
        ) : gaps.length === 0 ? (
          <EmptyState
            size="compact"
            title="暂无缺口"
            description="可前往「监测」查看各引擎完整回答，或补充更多高意图选购问句。"
            action={
              <Button size="small" onClick={onSwitchToRuns}>
                查看监测
              </Button>
            }
          />
        ) : (
          <div className="gm-vis-gap-list">
            {gaps.slice(0, 5).map((gap) => (
              <div key={gap.promptText} className="gm-vis-gap-row">
                <div className="gm-vis-gap-main">
                  <div className="gm-vis-gap-prompt">
                    <StatusBadge tone="danger" label={GEO_BRIEF_SOURCE_SHORT.AUTO_GAP} />
                    <TruncText text={gap.promptText} lines={1} />
                  </div>
                  <div className="gm-vis-gap-meta">
                    <span>命中竞品：{gap.competitors.join('、')}</span>
                    <EngineChipList engines={gap.engines} max={3} />
                  </div>
                </div>
                <Button size="small" autoInsertSpace={false} onClick={onSwitchToRuns}>
                  透视
                </Button>
              </div>
            ))}
          </div>
        )}
      </Section>

      {/* v2.2 Near-Miss 4-Tier Opportunities Panel */}
      {nearMissSlot ?? null}
    </div>
  );
}
