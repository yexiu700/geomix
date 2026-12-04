'use client';

import type { GeoMarket, VisibilityEngineBreakdownItem, VisibilityEngineKey } from '@geomix/shared';
import {
  ACTIVE_VISIBILITY_ENGINES,
  DOMESTIC_VISIBILITY_ENGINE_KEYS,
  VISIBILITY_ENGINES,
  enginesForMarket,
} from '@geomix/shared';
import type { JSX, KeyboardEvent } from 'react';
import { useEffect, useId, useMemo, useState } from 'react';
import { formatPct, GM } from '../../lib/design-tokens';
import { SignalEmpty, SignalError } from './primitives';

export type SonarDialProps = {
  byEngine: VisibilityEngineBreakdownItem[] | undefined;
  overallPct: number;
  selectedEngine?: VisibilityEngineKey;
  onSelectEngine: (engine: VisibilityEngineKey | undefined) => void;
  /** Optional market filter: CN → 4 spokes, GLOBAL → 5 spokes. Omit for all 9 active engines. */
  market?: GeoMarket;
  /** Optional explicit engine key list (takes precedence over `market`). */
  engines?: readonly VisibilityEngineKey[];
  /** Optional engines excluded from radar polygon spokes and displayed in a muted legend (#460). */
  offlineEngines?: readonly VisibilityEngineKey[];
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
};

const CX = 160;
const CY = 160;
const R = 112;
const VB_X = -40;
const VB_Y = -40;
const VB_SIZE = 400;
const RING_RADII = [28, 56, 84, 112] as const;
const RING_LABEL_DEG = -76;
const SHORT_LABELS: Partial<Record<VisibilityEngineKey, string>> = { google_aio: 'Google AIO' };
const DEG = Math.PI / 180;
const polar = (r: number, deg: number) => ({
  x: CX + r * Math.cos(deg * DEG),
  y: CY + r * Math.sin(deg * DEG),
});
const sectorPath = (r: number, a0: number, a1: number) => {
  if (Math.abs(a1 - a0) >= 359.99) {
    return `M ${CX} ${CY - r} A ${r} ${r} 0 1 1 ${CX} ${CY + r} A ${r} ${r} 0 1 1 ${CX} ${CY - r} Z`;
  }
  const s = polar(r, a0);
  const e = polar(r, a1);
  const largeArc = Math.abs(a1 - a0) > 180 ? 1 : 0;
  return `M ${CX} ${CY} L ${s.x.toFixed(2)} ${s.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${e.x.toFixed(2)} ${e.y.toFixed(2)} Z`;
};
const fmtPos = (v: number | null) => (v === null || !Number.isFinite(v) ? '—' : `#${v.toFixed(1)}`);
function offlineEntriesFromUnlisted(
  offlineSet: ReadonlySet<string>,
  alreadyIncluded: ReadonlyArray<(typeof VISIBILITY_ENGINES)[number]>,
) {
  if (offlineSet.size === 0) return [];
  const seen = new Set(alreadyIncluded.map((e) => e.key));
  return VISIBILITY_ENGINES.filter((e) => offlineSet.has(e.key) && !seen.has(e.key));
}

export function SonarDial(p: SonarDialProps): JSX.Element {
  const gradId = useId();
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    const id = requestAnimationFrame(() => setMounted(true));
    return () => cancelAnimationFrame(id);
  }, []);

  const { dialEngines, offlineEntries } = useMemo(() => {
    const allowedKeys = p.engines ?? (p.market ? enginesForMarket(p.market) : null);
    const offlineSet = new Set<string>(p.offlineEngines ?? []);
    const baseList = allowedKeys
      ? VISIBILITY_ENGINES.filter((eng) => new Set<string>(allowedKeys).has(eng.key))
      : [...ACTIVE_VISIBILITY_ENGINES];
    const normalizedBase = baseList.length > 0 ? baseList : [...ACTIVE_VISIBILITY_ENGINES];
    const online = normalizedBase.filter((eng) => !offlineSet.has(eng.key));
    const offlineFromAllowed = normalizedBase.filter((eng) => offlineSet.has(eng.key));
    const offlineExtra = offlineEntriesFromUnlisted(offlineSet, normalizedBase);
    return {
      dialEngines: online.length > 0 ? online : normalizedBase,
      offlineEntries: [...offlineFromAllowed, ...offlineExtra],
    };
  }, [p.engines, p.market, p.offlineEngines]);

  useEffect(() => {
    setHoveredIdx(null);
  }, [dialEngines.length, p.market]);

  const nodes = useMemo(() => {
    const map = new Map((p.byEngine ?? []).map((row) => [row.engine, row]));
    const step = 360 / dialEngines.length;
    return dialEngines.map((eng, idx) => {
      const item = map.get(eng.key);
      const completed = item?.completedChecks ?? 0;
      const deg = -90 + idx * step;
      const hasData = completed > 0;
      const pct = hasData ? Math.max(0, Math.min(100, item?.visibilityPct ?? 0)) : 0;
      const cos = Math.cos(deg * DEG);
      return {
        idx,
        eng,
        completed,
        failedChecks: item?.failedChecks ?? 0,
        failedOnly: !hasData && (item?.failedChecks ?? 0) > 0,
        mentioned: item?.mentionedChecks ?? 0,
        noAiOverviewChecks: item?.noAiOverviewChecks ?? 0,
        visPct: item?.visibilityPct ?? 0,
        avgPos: item?.avgPosition ?? null,
        top1RatePct: item?.top1RatePct,
        top3RatePct: item?.top3RatePct,
        mrrScore: item?.mrrScore,
        deg,
        hasData,
        spokeEnd: polar(R, deg),
        point: polar(hasData ? (R * pct) / 100 : 0, deg),
        labelPos: polar(R + 16, deg),
        anchor: (cos > 0.2 ? 'start' : cos < -0.2 ? 'end' : 'middle') as 'start' | 'end' | 'middle',
        dialLabel: eng.label.length > 6 ? (SHORT_LABELS[eng.key] ?? eng.label) : eng.label,
        hitD: sectorPath(R + 28, deg - step / 2, deg + step / 2),
      };
    });
  }, [p.byEngine, dialEngines]);

  if (p.error) return <SignalError message={p.error} onRetry={p.onRetry} />;
  if (p.loading) {
    return (
      <div
        className="gm-skeleton gm-sonar-skeleton"
        aria-busy="true"
        aria-label="引擎覆盖率加载中"
      />
    );
  }

  const isEmpty = nodes.every((n) => n.completed === 0 && n.failedChecks === 0);
  const showCombinedDivider = dialEngines.length === ACTIVE_VISIBILITY_ENGINES.length;
  const validPolyNodes = nodes.filter((n) => n.hasData);
  const polyPoints = (validPolyNodes.length >= 3 ? validPolyNodes : nodes)
    .map((n) => `${n.point.x.toFixed(2)},${n.point.y.toFixed(2)}`)
    .join(' ');
  const failedOnlyNodes = nodes.filter((n) => n.failedOnly);
  const sweepStart = polar(R, -90);
  const sweepLead = polar(R, -60);
  const hovered = hoveredIdx !== null && !isEmpty ? (nodes[hoveredIdx] ?? null) : null;
  const toggle = (key: VisibilityEngineKey) =>
    p.onSelectEngine(p.selectedEngine === key ? undefined : key);
  const onKey = (e: KeyboardEvent<SVGPathElement>, key: VisibilityEngineKey) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      toggle(key);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      p.onSelectEngine(undefined);
    }
  };

  return (
    <div
      className={isEmpty ? 'gm-sonar gm-sonar--empty' : 'gm-sonar'}
      data-market={p.market ?? 'ALL'}
      data-engine-count={nodes.length}
      onKeyDown={(e) => e.key === 'Escape' && p.onSelectEngine(undefined)}
    >
      <svg
        viewBox={`${VB_X} ${VB_Y} ${VB_SIZE} ${VB_SIZE}`}
        width="100%"
        height="100%"
        role="img"
        aria-label="AI 引擎覆盖率声呐盘"
        className={isEmpty ? 'gm-sonar-svg gm-sonar-svg--empty' : 'gm-sonar-svg'}
      >
        <defs>
          <linearGradient
            id={gradId}
            gradientUnits="userSpaceOnUse"
            x1={sweepLead.x}
            y1={sweepLead.y}
            x2={sweepStart.x}
            y2={sweepStart.y}
          >
            <stop offset="0%" stopColor="var(--gm-phosphor)" stopOpacity={0.22} />
            <stop offset="100%" stopColor="var(--gm-phosphor)" stopOpacity={0} />
          </linearGradient>
        </defs>
        {RING_RADII.map((r) => (
          <circle
            key={r}
            cx={CX}
            cy={CY}
            r={r}
            fill="none"
            stroke={r === R ? GM.line.l2 : GM.line.l1}
            strokeWidth={1}
          />
        ))}
        {!isEmpty
          ? RING_RADII.slice(0, 3).map((r, i) => {
              const pos = polar(r + 3, RING_LABEL_DEG);
              return (
                <text
                  key={r}
                  x={pos.x}
                  y={pos.y}
                  textAnchor="start"
                  className="gm-sonar-ring-label gm-num"
                >
                  {`${(i + 1) * 25}%`}
                </text>
              );
            })
          : null}
        {nodes.map(
          ({ idx, eng, spokeEnd, deg, labelPos, anchor, dialLabel, hasData, failedOnly }) => {
            const sel = p.selectedEngine === eng.key;
            return (
              <g key={eng.key}>
                {sel && !isEmpty ? (
                  <line
                    x1={CX}
                    y1={CY}
                    x2={spokeEnd.x}
                    y2={spokeEnd.y}
                    stroke={GM.chart.activeHalo}
                    strokeWidth={4}
                    aria-hidden="true"
                  />
                ) : null}
                <line
                  x1={CX}
                  y1={CY}
                  x2={spokeEnd.x}
                  y2={spokeEnd.y}
                  stroke={
                    sel && !isEmpty ? GM.chart.active : failedOnly ? GM.status.danger : GM.line.l1
                  }
                  strokeWidth={sel && !isEmpty ? 1.5 : 1}
                  strokeDasharray={!hasData && !isEmpty ? '3 3' : undefined}
                  strokeOpacity={failedOnly ? 0.65 : undefined}
                />
                {!isEmpty &&
                showCombinedDivider &&
                (idx === 0 || idx === DOMESTIC_VISIBILITY_ENGINE_KEYS.length) ? (
                  <line
                    x1={polar(R + 2, deg).x}
                    y1={polar(R + 2, deg).y}
                    x2={polar(R + 8, deg).x}
                    y2={polar(R + 8, deg).y}
                    stroke={GM.fg.f3}
                    strokeWidth={1}
                  />
                ) : null}
                {!isEmpty ? (
                  <text
                    x={labelPos.x}
                    y={labelPos.y}
                    textAnchor={anchor}
                    dominantBaseline="middle"
                    fontSize={12}
                    fontWeight={sel ? 600 : 400}
                    fill={
                      sel
                        ? GM.fg.f1
                        : failedOnly
                          ? GM.status.danger
                          : eng.domestic
                            ? GM.fg.f2
                            : GM.fg.f3
                    }
                  >
                    {failedOnly ? `${dialLabel}（失败）` : dialLabel}
                  </text>
                ) : null}
              </g>
            );
          },
        )}
        {!isEmpty ? (
          <>
            {nodes.some((n) => n.mentioned > 0) ? (
              <>
                <g className="gm-sonar-sweep" aria-hidden="true">
                  <path d={sectorPath(R, -90, -60)} fill={`url(#${gradId})`} />
                  <line
                    x1={CX}
                    y1={CY}
                    x2={sweepLead.x}
                    y2={sweepLead.y}
                    stroke="var(--gm-phosphor)"
                    strokeOpacity={0.6}
                    strokeWidth={1}
                  />
                </g>
                <polygon
                  points={polyPoints}
                  fill="var(--gm-sig-cited)"
                  fillOpacity={0.12}
                  stroke={GM.sig.cited}
                  strokeWidth={1.5}
                  strokeLinejoin="round"
                  className="gm-sonar-poly"
                  style={{ transform: mounted ? 'scale(1)' : 'scale(0)' }}
                />
              </>
            ) : null}
            {nodes.map(({ eng, hasData, mentioned, point }) =>
              hasData ? (
                <circle
                  key={eng.key}
                  cx={point.x}
                  cy={point.y}
                  r={3}
                  fill={mentioned > 0 ? GM.sig.cited : 'none'}
                  stroke={mentioned > 0 ? undefined : GM.sig.absent}
                  strokeDasharray={mentioned > 0 ? undefined : '2 2'}
                />
              ) : null,
            )}
            <circle
              cx={CX}
              cy={CY}
              r={34}
              fill="var(--gm-bg-surface)"
              fillOpacity={0.94}
              stroke="var(--gm-line-1)"
              strokeWidth={1}
              className="gm-sonar-center-hub"
            />
            <text x={CX} y={161} textAnchor="middle" className="gm-sonar-center-val gm-num">
              {formatPct(p.overallPct)}
            </text>
            <text x={CX} y={178} textAnchor="middle" className="gm-sonar-center-sub">
              整体提及率
            </text>
            {nodes.map(({ idx, eng, hitD }) => {
              const sel = p.selectedEngine === eng.key;
              return (
                <path
                  key={eng.key}
                  d={hitD}
                  className="gm-sonar-hit"
                  role="button"
                  tabIndex={0}
                  aria-label={`筛选引擎-${eng.label}`}
                  aria-pressed={sel}
                  onClick={() => toggle(eng.key)}
                  onKeyDown={(e) => onKey(e, eng.key)}
                  onMouseEnter={() => setHoveredIdx(idx)}
                  onMouseLeave={() => setHoveredIdx((prev) => (prev === idx ? null : prev))}
                  onFocus={() => setHoveredIdx(idx)}
                  onBlur={() => setHoveredIdx((prev) => (prev === idx ? null : prev))}
                />
              );
            })}
          </>
        ) : null}
      </svg>
      {hovered ? (
        <div
          className="gm-sonar-tooltip"
          role="tooltip"
          style={{
            left: `calc(${(((hovered.point.x - VB_X) / VB_SIZE) * 100).toFixed(2)}% + 12px)`,
            top: `calc(${(((hovered.point.y - VB_Y) / VB_SIZE) * 100).toFixed(2)}% + 12px)`,
            ...(hovered.point.x > CX + 30 ? { transform: 'translateX(calc(-100% - 24px))' } : {}),
          }}
        >
          <div className="gm-sonar-tooltip-title">{hovered.eng.label}</div>
          <div>
            提及率：
            <span className="gm-num">
              {hovered.hasData
                ? formatPct(hovered.visPct)
                : hovered.failedOnly
                  ? '采集失败（无有效数据）'
                  : '无有效数据'}
            </span>
          </div>
          {hovered.failedChecks > 0 ? (
            <div>
              采集失败：<span className="gm-num">{hovered.failedChecks}</span> 次
            </div>
          ) : null}
          {hovered.hasData && typeof hovered.top1RatePct === 'number' ? (
            <div>
              Top-1 首推率：
              <span className="gm-num">{formatPct(hovered.top1RatePct)}</span>
            </div>
          ) : null}
          {hovered.hasData && typeof hovered.top3RatePct === 'number' ? (
            <div>
              Top-3 占比：
              <span className="gm-num">{formatPct(hovered.top3RatePct)}</span>
            </div>
          ) : null}
          {hovered.hasData && typeof hovered.mrrScore === 'number' ? (
            <div>
              顺位加权分（0–100）：
              <span className="gm-num">{hovered.mrrScore.toFixed(1)}</span>
            </div>
          ) : null}
          <div>
            提及 <span className="gm-num">{hovered.mentioned}</span> / 观测{' '}
            <span className="gm-num">{hovered.completed}</span>
          </div>
          {hovered.noAiOverviewChecks > 0 ? (
            <div>
              未触发 AI Overview：<span className="gm-num">{hovered.noAiOverviewChecks}</span> 次
            </div>
          ) : null}
          <div>
            平均顺位：<span className="gm-num">{fmtPos(hovered.avgPos)}</span>
          </div>
        </div>
      ) : null}
      {isEmpty ? (
        <div className="gm-sonar-empty">
          <SignalEmpty
            title="暂无引擎覆盖数据"
            description="完成一次监测任务后，这里会显示各 AI 引擎的提及率分布"
          />
        </div>
      ) : null}
      <table className="gm-sr-only">
        <thead>
          <tr>
            <th>引擎</th>
            <th>提及率</th>
            <th>Top-1 首推率</th>
            <th>Top-3 占比</th>
            <th>顺位加权分（0–100）</th>
            <th>提及次数</th>
            <th>有效观测</th>
            <th>平均顺位</th>
          </tr>
        </thead>
        <tbody>
          {nodes.map(
            ({
              eng,
              completed,
              mentioned,
              visPct,
              top1RatePct,
              top3RatePct,
              mrrScore,
              avgPos,
              hasData,
              failedChecks,
              failedOnly,
            }) => (
              <tr key={eng.key}>
                <td>{eng.label}</td>
                <td>
                  {hasData ? formatPct(visPct) : failedOnly ? `采集失败（${failedChecks}）` : '—'}
                </td>
                <td>{hasData && typeof top1RatePct === 'number' ? formatPct(top1RatePct) : '—'}</td>
                <td>{hasData && typeof top3RatePct === 'number' ? formatPct(top3RatePct) : '—'}</td>
                <td>{hasData && typeof mrrScore === 'number' ? mrrScore.toFixed(1) : '—'}</td>
                <td>{mentioned}</td>
                <td>{completed}</td>
                <td>{fmtPos(avgPos)}</td>
              </tr>
            ),
          )}
        </tbody>
      </table>
      {offlineEntries.length > 0 || failedOnlyNodes.length > 0 ? (
        <div className="gm-sonar-offline-legend" data-testid="sonar-offline-engines">
          {offlineEntries.map((eng) => (
            <span key={eng.key} className="gm-sonar-offline-pill">
              {SHORT_LABELS[eng.key] ?? eng.label} · 暂未上线
            </span>
          ))}
          {failedOnlyNodes.map(({ eng, failedChecks }) => (
            <span key={`failed-${eng.key}`} className="gm-sonar-offline-pill">
              {SHORT_LABELS[eng.key] ?? eng.label} · 采集失败（{failedChecks}）无有效数据
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}
