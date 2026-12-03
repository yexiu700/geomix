'use client';

import {
  UX_LOW_SAMPLE_THRESHOLD,
  UX_TERMS,
  type ActionHomeResponse,
  type GeoMarket,
} from '@geomix/shared';
import type { JSX } from 'react';
import { formatPct } from '../../lib/design-tokens';
import { Explain, KpiStrip, StatusBadge, type KpiStripItem } from '../ui';

export type HomeHealthStripProps = {
  activeMarket: GeoMarket;
  health: ActionHomeResponse['health'];
  readOnly?: boolean;
  onStartMonitor?: () => void;
  onWriteArticle?: () => void;
};

function formatPositionMetricCaption(
  completedChecks: number,
  top3RatePct: number | undefined,
  avgPosition: number | null,
): string {
  const hasTop3 = typeof top3RatePct === 'number' && Number.isFinite(top3RatePct);
  const hasAvgPos = avgPosition !== null && Number.isFinite(avgPosition);
  if (completedChecks > 0) {
    const top3Text = hasTop3 ? formatPct(top3RatePct) : '—';
    const avgPosText = hasAvgPos ? `#${avgPosition.toFixed(1)}` : '—';
    return `Top-3 占比 ${top3Text} · 均位 ${avgPosText}`;
  }
  if (hasAvgPos) {
    return `均位 #${avgPosition.toFixed(1)}`;
  }
  return '暂无排名观测';
}

export function HomeHealthStrip({ activeMarket, health }: HomeHealthStripProps): JSX.Element {
  const engineScopeLabel =
    activeMarket === 'GLOBAL' ? '海外 5 引擎隔离统计' : '国内 4 引擎隔离统计';

  const completedChecks = Number.isFinite(health.completedChecks) ? health.completedChecks : 0;
  const mentionPct = Number.isFinite(health.mentionRatePct) ? health.mentionRatePct : 0;
  const sovPct = Number.isFinite(health.shareOfVoicePct) ? health.shareOfVoicePct : 0;
  const ownedPct = Number.isFinite(health.ownedCitationRatePct) ? health.ownedCitationRatePct : 0;
  const hasTop1 = typeof health.top1RatePct === 'number' && Number.isFinite(health.top1RatePct);
  const top1Pct = hasTop1 ? health.top1RatePct! : 0;
  const hasAvgPosition = health.avgPosition !== null && Number.isFinite(health.avgPosition);
  const isLowSample = completedChecks > 0 && completedChecks < UX_LOW_SAMPLE_THRESHOLD;
  const lowSampleExplain = `当前有效观测仅 ${completedChecks} 条（不足 ${UX_LOW_SAMPLE_THRESHOLD} 条），结果仅供参考，建议增加问句或引擎复测。`;

  const items: KpiStripItem[] = [
    {
      key: 'mention',
      testId: 'home-kpi-mention',
      label: '提及率',
      value: formatPct(mentionPct),
      progressPct: mentionPct,
      tone: 'accent',
      badge:
        isLowSample && mentionPct >= 99.95
          ? {
              label: UX_TERMS.lowSampleTag,
              tone: 'warning',
              explain: lowSampleExplain,
              testId: 'home-kpi-mention-low-sample',
            }
          : undefined,
      caption: `近 ${health.days} 天 · ${engineScopeLabel}`,
    },
    {
      key: 'sov',
      testId: 'home-kpi-sov',
      label: '声量',
      value: formatPct(sovPct),
      progressPct: sovPct,
      tone: 'active',
      badge:
        isLowSample && sovPct >= 99.95
          ? {
              label: UX_TERMS.lowSampleTag,
              tone: 'warning',
              explain: lowSampleExplain,
              testId: 'home-kpi-sov-low-sample',
            }
          : undefined,
      caption: '本品牌 vs 竞品总声量',
    },
    {
      key: 'position',
      testId: 'home-kpi-position',
      label: 'Top-1 首推率',
      value:
        completedChecks > 0 && hasTop1
          ? formatPct(top1Pct)
          : hasAvgPosition
            ? `#${health.avgPosition!.toFixed(1)}`
            : '—',
      progressPct: completedChecks > 0 && hasTop1 ? top1Pct : undefined,
      tone: (completedChecks > 0 && hasTop1) || hasAvgPosition ? 'warning' : 'neutral',
      caption: formatPositionMetricCaption(completedChecks, health.top3RatePct, health.avgPosition),
    },
    {
      key: 'owned',
      testId: 'home-kpi-owned',
      label: '自有引用',
      value: formatPct(ownedPct),
      progressPct: ownedPct,
      tone: 'success',
      caption: '官网与自有域名被引用占比',
    },
  ];

  return (
    <>
      {health.hasSimulatedObservations ? (
        <div className="gm-home-simulated-notice" data-testid="home-simulated-badge">
          <StatusBadge tone="warning" label="模拟数据" />
          <Explain
            text="当前监测统计包含模拟采集观测，仅用于演示参考，不代表真实 AI 引擎线上表现"
            label="模拟数据说明"
          />
        </div>
      ) : null}
      <KpiStrip items={items} aria-label="品牌健康信号条" data-testid="home-health-strip" />
    </>
  );
}
