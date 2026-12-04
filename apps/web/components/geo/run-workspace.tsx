'use client';

import {
  FAKE_MARK,
  UX_GLOSSARY_TOOLTIPS,
  UX_TERMS,
  VISIBILITY_ENGINE_LABELS,
  VISIBILITY_OBSERVATION_ERROR_LABELS,
  VISIBILITY_SENTIMENT_LABELS,
  VISIBILITY_SENTIMENTS,
  assessAnswerTopicRelevance,
  cleanCollectedAnswerText,
  formatCollectorDisplayLabel,
  formatJudgeModelDisplayLabel,
  formatShanghaiDateTime,
  inferVisibilityObservationErrorCode,
  isNoAiOverviewObservation,
  isSimulatedCollectorKind,
  isVisibilitySentiment,
  wholeWordPattern,
  type BrandMarketRecord,
  type VisibilityObservationRecord,
  type VisibilityProfileRecord,
  type VisibilityRunDetailRecord,
  type VisibilityRunRetryInput,
} from '@geomix/shared';
import { Button, Tooltip } from 'antd';
import type { JSX, KeyboardEvent, ReactNode } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatPct, GM } from '../../lib/design-tokens';
import { isSafeHttpUrl } from '../../lib/visibility';
import { Explain } from '../ui';
import { AnswerLens, buildLensSegments, type AnswerLensHandle } from './answer-lens';
import {
  EngineChip,
  SentimentDot,
  SignalEmpty,
  SignalError,
  SignalKpiCard,
  SignalPill,
  SignalSkeleton,
  SourceKindChip,
  StatusPill,
} from './primitives';

export interface RunWorkspaceProps {
  run: VisibilityRunDetailRecord | null;
  loading?: boolean;
  /** Legacy v1 profile (backward-compatible). */
  profile?: VisibilityProfileRecord | undefined;
  /** v2 active BrandMarket context (preferred over `profile` when provided). */
  brandMarket?: BrandMarketRecord | null;
  /** Optional action slot rendered at the top-right of each observation detail card (e.g. M3 brief button). */
  renderObservationAction?: (obs: VisibilityObservationRecord) => ReactNode;
  obsEngineFilter: string;
  onObsEngineFilterChange: (value: string) => void;
  obsMentionFilter: 'all' | 'mentioned' | 'unmentioned';
  onObsMentionFilterChange: (value: 'all' | 'mentioned' | 'unmentioned') => void;
  obsSentimentFilter: string;
  onObsSentimentFilterChange: (value: string) => void;
  filteredObservations: VisibilityObservationRecord[];
  onResetFilters: () => void;
  /** Optional deep-linked observation ID to select and scroll into view. */
  requestedObservationId?: string | null;
  /** Notifies parent when the user explicitly selects another observation. */
  onSelectedObservationChange?: (obsId: string) => void;
  /** Configured competitor names for marking already-tracked discovered competitors (#456). */
  configuredCompetitorNames?: readonly string[];
  /** One-click callback to add a discovered competitor into config (#456). */
  onAddDiscoveredCompetitor?: (name: string) => Promise<void> | void;
  /** One-click retry callback for failed observations in PARTIAL/FAILED runs (#504). */
  onRetryFailed?: (input?: VisibilityRunRetryInput) => Promise<void> | void;
  /** Whether retry action is currently submitting. */
  retrying?: boolean;
}

function formatCheckedAt(iso: string | null): string {
  return formatShanghaiDateTime(iso);
}

function formatMerchantJudgeLabel(model: string | null | undefined): string | null {
  const formatted = formatJudgeModelDisplayLabel(model);
  if (!formatted) return null;
  return formatted === '规则语义判别' ? '规则语义判别' : '大模型语义判别';
}

export function RunWorkspace({
  run,
  loading = false,
  profile,
  brandMarket,
  renderObservationAction,
  obsEngineFilter,
  onObsEngineFilterChange,
  obsMentionFilter,
  onObsMentionFilterChange,
  obsSentimentFilter,
  onObsSentimentFilterChange,
  filteredObservations,
  onResetFilters,
  requestedObservationId = null,
  onSelectedObservationChange,
  configuredCompetitorNames,
  onAddDiscoveredCompetitor,
  onRetryFailed,
  retrying = false,
}: RunWorkspaceProps): JSX.Element {
  const [addingCompName, setAddingCompName] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(() => {
    if (
      requestedObservationId &&
      filteredObservations.some((o) => o.id === requestedObservationId)
    ) {
      return requestedObservationId;
    }
    return filteredObservations[0]?.id ?? null;
  });
  const [collapsedAnswerIds, setCollapsedAnswerIds] = useState<Record<string, boolean>>({});
  const [highlightedCitationId, setHighlightedCitationId] = useState<string | null>(null);

  const itemRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const lensRef = useRef<AnswerLensHandle>(null);
  const blinkTimerRef = useRef<number | null>(null);
  const lastAppliedRequestedIdRef = useRef<string | null>(
    requestedObservationId && filteredObservations.some((o) => o.id === requestedObservationId)
      ? requestedObservationId
      : null,
  );

  const selectObservation = useCallback(
    (obsId: string) => {
      setSelectedId(obsId);
      onSelectedObservationChange?.(obsId);
    },
    [onSelectedObservationChange],
  );

  useEffect(() => {
    if (!requestedObservationId) {
      lastAppliedRequestedIdRef.current = null;
      return;
    }
    if (
      lastAppliedRequestedIdRef.current !== requestedObservationId &&
      filteredObservations.some((o) => o.id === requestedObservationId)
    ) {
      lastAppliedRequestedIdRef.current = requestedObservationId;
      setSelectedId(requestedObservationId);
    }
  }, [requestedObservationId, filteredObservations]);

  useEffect(() => {
    if (filteredObservations.length === 0) {
      setSelectedId(null);
      return;
    }
    if (!selectedId || !filteredObservations.some((o) => o.id === selectedId)) {
      const nextId =
        requestedObservationId && filteredObservations.some((o) => o.id === requestedObservationId)
          ? requestedObservationId
          : filteredObservations[0]!.id;
      if (nextId === requestedObservationId) {
        lastAppliedRequestedIdRef.current = requestedObservationId;
      }
      setSelectedId(nextId);
    }
  }, [filteredObservations, requestedObservationId, selectedId]);

  const selectedObs = useMemo(() => {
    if (filteredObservations.length === 0) return null;
    return filteredObservations.find((o) => o.id === selectedId) ?? filteredObservations[0] ?? null;
  }, [filteredObservations, selectedId]);

  useEffect(() => {
    if (!selectedObs) return;
    const el = itemRefs.current.get(selectedObs.id);
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [selectedObs]);

  useEffect(() => {
    return () => {
      if (blinkTimerRef.current !== null) {
        window.clearTimeout(blinkTimerRef.current);
      }
    };
  }, []);

  const handleCitationClick = useCallback((citationId: string) => {
    setHighlightedCitationId(citationId);
    const el = document.getElementById(`citation-item-${citationId}`);
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
    if (blinkTimerRef.current !== null) {
      window.clearTimeout(blinkTimerRef.current);
    }
    blinkTimerRef.current = window.setTimeout(() => {
      setHighlightedCitationId((curr) => (curr === citationId ? null : curr));
    }, 1200);
  }, []);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')
      ) {
        return;
      }

      if (e.key === '[') {
        e.preventDefault();
        lensRef.current?.prevHit();
        return;
      }
      if (e.key === ']') {
        e.preventDefault();
        lensRef.current?.nextHit();
        return;
      }

      if (filteredObservations.length === 0) return;
      const currentIdx = selectedObs
        ? filteredObservations.findIndex((o) => o.id === selectedObs.id)
        : 0;

      if (e.key === 'ArrowDown' || e.key === 'j' || e.key === 'J') {
        e.preventDefault();
        const nextIdx = Math.min(filteredObservations.length - 1, Math.max(0, currentIdx + 1));
        selectObservation(filteredObservations[nextIdx]!.id);
      } else if (e.key === 'ArrowUp' || e.key === 'k' || e.key === 'K') {
        e.preventDefault();
        const prevIdx = Math.max(0, currentIdx - 1);
        selectObservation(filteredObservations[prevIdx]!.id);
      }
    },
    [filteredObservations, selectedObs, selectObservation],
  );

  const brandSubject = useMemo(
    () => ({
      name: brandMarket?.localBrandName ?? profile?.brandName ?? run?.brandName ?? '',
      aliases: brandMarket?.aliases ?? profile?.brandAliases ?? [],
    }),
    [
      brandMarket?.localBrandName,
      brandMarket?.aliases,
      profile?.brandName,
      profile?.brandAliases,
      run?.brandName,
    ],
  );

  const configuredCompetitors = useMemo(
    () => brandMarket?.competitors ?? profile?.competitors ?? [],
    [brandMarket?.competitors, profile?.competitors],
  );

  const configuredCompetitorNameSet = useMemo(() => {
    const names = [
      ...configuredCompetitors.map((c) => c.name),
      ...(configuredCompetitorNames ?? []),
    ];
    return new Set(names.map((n) => n.trim().toLowerCase()).filter(Boolean));
  }, [configuredCompetitors, configuredCompetitorNames]);

  const handleAddDiscovered = useCallback(
    async (name: string) => {
      if (!onAddDiscoveredCompetitor) return;
      setAddingCompName(name);
      try {
        await onAddDiscoveredCompetitor(name);
      } finally {
        setAddingCompName((curr) => (curr === name ? null : curr));
      }
    },
    [onAddDiscoveredCompetitor],
  );

  const competitorSubjects = useMemo(() => {
    const base =
      configuredCompetitors.length > 0
        ? configuredCompetitors.map((c) => ({ name: c.name, aliases: c.aliases }))
        : [];
    const seen = new Set(base.map((c) => c.name));
    for (const hit of selectedObs?.competitorHits ?? []) {
      if (!seen.has(hit.name)) {
        seen.add(hit.name);
        base.push({ name: hit.name, aliases: [] });
      }
    }
    return base;
  }, [configuredCompetitors, selectedObs]);

  const selectedObsIsNoAiOverview = selectedObs ? isNoAiOverviewObservation(selectedObs) : false;

  const selectedObsRelevance = useMemo(() => {
    if (
      !selectedObs ||
      selectedObs.status !== 'SUCCESS' ||
      !selectedObs.answerText ||
      isNoAiOverviewObservation(selectedObs)
    ) {
      return { relevant: true, reason: null as string | null };
    }
    if (selectedObs.topicRelevant === false) {
      return {
        relevant: false,
        reason:
          selectedObs.relevanceReason ??
          '回答正文未围绕监测问题核心主题展开，已降权且不计入推荐证据',
      };
    }
    return assessAnswerTopicRelevance(selectedObs.promptText, selectedObs.answerText, {
      brandName: brandSubject.name,
      brandAliases: brandSubject.aliases,
      competitorNames: competitorSubjects.map((c) => c.name),
    });
  }, [selectedObs, brandSubject.name, brandSubject.aliases, competitorSubjects]);

  const lensCompetitorHitCount = useMemo(() => {
    if (!selectedObs?.answerText) return 0;
    return buildLensSegments(
      selectedObs.answerText,
      brandSubject,
      competitorSubjects,
      selectedObs.citations,
    ).filter((s) => s.kind === 'competitor').length;
  }, [selectedObs, brandSubject, competitorSubjects]);

  if (loading && !run) {
    return (
      <div className="gm-run-ws-root">
        <div className="gm-run-ws-main">
          <div className="gm-run-ws-list">
            <SignalSkeleton variant="row" rows={8} />
          </div>
          <div className="gm-run-ws-detail">
            <div className="gm-skeleton" style={{ width: '70%', height: 16 }} />
            <div className="gm-skeleton" style={{ width: '40%', height: 12 }} />
            <SignalSkeleton variant="block" height={240} />
          </div>
        </div>
      </div>
    );
  }

  if (!run) {
    return (
      <div className="gm-run-ws-root" style={{ padding: 24 }}>
        <SignalEmpty title="暂无诊断任务数据" />
      </div>
    );
  }

  const total = Math.max(0, run.totalChecks);
  const donePct = total > 0 ? Math.min(100, (run.doneCount / total) * 100) : 0;
  const failPct = total > 0 ? Math.min(100 - donePct, (run.failCount / total) * 100) : 0;
  const skipPct =
    total > 0 ? Math.min(100 - donePct - failPct, ((run.skipCount ?? 0) / total) * 100) : 0;

  const hasSimulatedObservations = run.observations.some(
    (obs) =>
      isSimulatedCollectorKind(obs.collectorKind) ||
      Boolean(obs.answerText?.trimStart().startsWith(FAKE_MARK)),
  );

  const selectedObsIsSimulated = selectedObs
    ? isSimulatedCollectorKind(selectedObs.collectorKind) ||
      Boolean(selectedObs.answerText?.trimStart().startsWith(FAKE_MARK))
    : false;

  const answerExpanded = selectedObs ? !collapsedAnswerIds[selectedObs.id] : true;

  const failedObservationsCount = run.observations.filter((obs) => obs.status === 'FAILED').length;
  const canRetryRun =
    Boolean(onRetryFailed) &&
    failedObservationsCount > 0 &&
    (run.status === 'PARTIAL' || run.status === 'FAILED');
  const retryEstimatedPoints = failedObservationsCount * run.unitPrice;
  const selectedErrorCode =
    selectedObs?.status === 'FAILED'
      ? (selectedObs.errorCode ?? inferVisibilityObservationErrorCode(selectedObs.error))
      : null;

  return (
    <div className="gm-run-ws-root" onKeyDown={handleKeyDown}>
      {/* Top Region */}
      <div className="gm-run-ws-top">
        <div className="gm-run-ws-header">
          <div className="gm-run-ws-title-row">
            <h3 className="gm-run-ws-title">{run.name}</h3>
            <StatusPill kind="task" status={run.status} />
            {canRetryRun ? (
              <>
                <Button
                  size="small"
                  type="primary"
                  data-testid="retry-all-failed-btn"
                  title={`重试全部 ${failedObservationsCount} 条失败项（预估 ${retryEstimatedPoints} 点）`}
                  aria-label={`重试全部 ${failedObservationsCount} 条失败项（预估 ${retryEstimatedPoints} 点）`}
                  loading={retrying}
                  onClick={() => void onRetryFailed?.()}
                >
                  重试失败
                </Button>
                <span className="gm-run-ws-meta-tag gm-num">
                  失败 {failedObservationsCount} 条 · 预估 {retryEstimatedPoints} 点
                </span>
              </>
            ) : null}
          </div>
          <div className="gm-run-ws-meta-pills">
            <span className="gm-run-ws-meta-tag">主品牌：{run.brandName}</span>
            <span className="gm-run-ws-meta-tag">监测档案：{run.profileName}</span>
            <span className="gm-run-ws-meta-tag gm-num">
              进度：{run.doneCount}/{run.totalChecks}
            </span>
            <span className="gm-run-ws-meta-tag gm-num">
              计费：{UX_TERMS.billingFreeze} {run.frozenPoints ?? run.totalChecks * run.unitPrice}{' '}
              点 / {UX_TERMS.billingDeduct} {run.settledPoints ?? 0} 点
            </span>
          </div>
        </div>

        {hasSimulatedObservations ? (
          <div className="gm-run-ws-notice gm-run-ws-notice-sim" role="status">
            <strong>演示模式</strong>
            <span>
              当前任务包含模拟采集数据（非真实 AI
              引擎输出），仅用于流程演示；接入真实模型或采集网关后将显示实时结果。
            </span>
          </div>
        ) : null}

        {/* Segmented Progress Bar */}
        <div className="gm-run-ws-progress-track" aria-hidden="true">
          {donePct > 0 ? <div style={{ width: `${donePct}%`, background: GM.sig.cited }} /> : null}
          {run.status === 'RUNNING' ? <div className="gm-progress-pulse" /> : null}
          {failPct > 0 ? (
            <div style={{ width: `${failPct}%`, background: GM.status.danger }} />
          ) : null}
          {skipPct > 0 ? <div style={{ width: `${skipPct}%`, background: GM.fg.f4 }} /> : null}
        </div>

        {/* 4 Summary KPI Cards */}
        <div className="gm-run-ws-kpi-grid">
          <SignalKpiCard
            label="总提及率（Visibility）"
            value={formatPct(run.metrics.visibilityPct)}
            numerator={run.metrics.mentionedChecks}
            denominator={run.metrics.completedChecks}
            caption="提及 / 有效"
            tone="cited"
          />
          <SignalKpiCard
            label="声量占比（SoV）"
            value={formatPct(run.metrics.shareOfVoice.brandSharePct)}
            numerator={run.metrics.shareOfVoice.brandMentions}
            denominator={run.metrics.shareOfVoice.totalMentions}
            caption="本品牌 / 总提及"
            tone="info"
          />
          <SignalKpiCard
            label="Top-1 首推率"
            value={run.metrics.completedChecks > 0 ? formatPct(run.metrics.top1RatePct) : '—'}
            caption={
              run.metrics.completedChecks > 0
                ? `Top-3 占比 ${formatPct(run.metrics.top3RatePct)} · 均位 ${
                    run.metrics.avgPosition !== null
                      ? `#${run.metrics.avgPosition.toFixed(1)}`
                      : '—'
                  } · 顺位分 ${run.metrics.mrrScore.toFixed(1)}`
                : '暂无品牌命中顺位'
            }
            tone="warning"
          />
          <SignalKpiCard
            label="自有域名引用率"
            value={formatPct(run.metrics.ownedCitationRatePct)}
            numerator={run.metrics.ownedCitations}
            denominator={run.metrics.totalCitations}
            caption="自有 / 总引用"
            tone="cited"
          />
        </div>

        {/* Filter Bar + View Switcher */}
        <div className="gm-filterbar gm-run-ws-filterbar">
          <select
            aria-label="筛选明细引擎"
            value={obsEngineFilter}
            onChange={(e) => onObsEngineFilterChange(e.target.value)}
          >
            <option value="">全部引擎</option>
            {run.engines.map((eng) => (
              <option key={eng} value={eng}>
                {VISIBILITY_ENGINE_LABELS[eng] ?? eng}
              </option>
            ))}
          </select>

          <select
            aria-label="筛选提及状态"
            value={obsMentionFilter}
            onChange={(e) =>
              onObsMentionFilterChange(
                e.target.value === 'mentioned' || e.target.value === 'unmentioned'
                  ? e.target.value
                  : 'all',
              )
            }
          >
            <option value="all">全部提及状态</option>
            <option value="mentioned">已提及本品牌</option>
            <option value="unmentioned">未提及本品牌</option>
          </select>

          <select
            aria-label="筛选情感倾向"
            value={obsSentimentFilter}
            onChange={(e) => onObsSentimentFilterChange(e.target.value)}
          >
            <option value="">全部情感倾向</option>
            {VISIBILITY_SENTIMENTS.map((s) => (
              <option key={s} value={s}>
                {VISIBILITY_SENTIMENT_LABELS[s]}
              </option>
            ))}
          </select>

          <Button size="small" aria-label="重置明细筛选" onClick={onResetFilters}>
            重置
          </Button>

          <span className="gm-run-ws-count">
            当前展示 <span className="gm-num">{filteredObservations.length}</span> /{' '}
            <span className="gm-num">{run.observations.length}</span> 条观测
          </span>
        </div>
      </div>

      {/* Main Content */}
      <div className="gm-run-ws-main">
        {/* Left Observation List */}
        <div
          className="gm-run-ws-list"
          role="listbox"
          aria-label="观测明细列表"
          aria-activedescendant={selectedObs ? `obs-option-${selectedObs.id}` : undefined}
        >
          {filteredObservations.length === 0 ? (
            <div className="gm-run-ws-list-empty">
              <div style={{ color: 'var(--gm-fg-3)', fontSize: 13 }}>没有符合条件的观测</div>
              <Button size="small" onClick={onResetFilters}>
                重置筛选
              </Button>
            </div>
          ) : (
            filteredObservations.map((obs) => {
              const isSelected = selectedObs?.id === obs.id;
              const isNoAiOverview = isNoAiOverviewObservation(obs);
              const hasCompHit = !isNoAiOverview && obs.competitorHits.some((c) => c.mentioned);
              const dotCls = isNoAiOverview
                ? 'gm-run-ws-dot gm-run-ws-dot-absent'
                : obs.brandMentioned
                  ? 'gm-run-ws-dot gm-run-ws-dot-cited'
                  : hasCompHit
                    ? 'gm-run-ws-dot gm-run-ws-dot-comp'
                    : 'gm-run-ws-dot gm-run-ws-dot-absent';

              return (
                <div
                  key={obs.id}
                  id={`obs-option-${obs.id}`}
                  ref={(el) => {
                    if (el) itemRefs.current.set(obs.id, el);
                    else itemRefs.current.delete(obs.id);
                  }}
                  role="option"
                  aria-selected={isSelected}
                  tabIndex={0}
                  className={`gm-run-ws-item${isSelected ? ' gm-run-ws-item-selected' : ''}`}
                  onClick={() => selectObservation(obs.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      selectObservation(obs.id);
                    }
                  }}
                >
                  <div className="gm-run-ws-item-row1">
                    <EngineChip engine={obs.engine} />
                    <span className={dotCls} aria-hidden="true" />
                    {obs.brandPosition !== null ? (
                      <span className="gm-num gm-run-ws-item-pos">#{obs.brandPosition}</span>
                    ) : null}
                    {obs.status !== 'SUCCESS' ? (
                      <span style={{ marginLeft: 'auto' }}>
                        <StatusPill kind="item" status={obs.status} />
                      </span>
                    ) : isNoAiOverview ? (
                      <span className="gm-run-ws-item-tag">
                        <SignalPill tone="absent">未触发 AI Overview</SignalPill>
                      </span>
                    ) : null}
                  </div>
                  <div className="gm-clamp-2 gm-run-ws-item-prompt" title={obs.promptText}>
                    {obs.promptText}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Right Detail Panel */}
        <div className="gm-run-ws-detail">
          {!selectedObs ? (
            <SignalEmpty title="选择左侧任一监测问题查看 AI 原文" />
          ) : (
            <div
              data-testid={`observation-card-${selectedObs.id}`}
              className="gm-run-ws-detail-card"
            >
              {/* 1. Full Prompt & Optional Action Slot */}
              <div className="gm-vis-obs-header">
                <div className="gm-run-ws-prompt">{selectedObs.promptText}</div>
                {renderObservationAction ? (
                  <div className="gm-vis-obs-action">{renderObservationAction(selectedObs)}</div>
                ) : null}
              </div>

              {/* 2. Meta Row */}
              <div className="gm-run-ws-meta-row">
                <EngineChip engine={selectedObs.engine} />
                <StatusPill kind="item" status={selectedObs.status} />
                {selectedObsIsNoAiOverview ? (
                  <span data-testid="obs-no-ai-overview-pill">
                    <SignalPill tone="absent">未触发 AI Overview</SignalPill>
                  </span>
                ) : null}
                {selectedObsIsSimulated ? (
                  <SignalPill tone="warning">模拟演示数据</SignalPill>
                ) : null}
                {!selectedObsRelevance.relevant ? (
                  <SignalPill tone="warning">可能跑题</SignalPill>
                ) : null}
                <span className="gm-num">{formatCheckedAt(selectedObs.checkedAt)}</span>
                {formatCollectorDisplayLabel(selectedObs.collectorKind) ? (
                  <span className="gm-mono">
                    {formatCollectorDisplayLabel(selectedObs.collectorKind)}
                  </span>
                ) : null}
                {formatMerchantJudgeLabel(selectedObs.judgeModel) ? (
                  <span className="gm-mono">
                    {formatMerchantJudgeLabel(selectedObs.judgeModel)}
                  </span>
                ) : null}
                {selectedObs.brandSentiment && isVisibilitySentiment(selectedObs.brandSentiment) ? (
                  <SentimentDot sentiment={selectedObs.brandSentiment} />
                ) : null}
              </div>

              {selectedObsIsNoAiOverview ? (
                <div
                  className="gm-run-ws-notice gm-run-ws-notice-neutral"
                  role="status"
                  data-testid="obs-no-ai-overview-notice"
                >
                  <strong>未触发 AI Overview（不计入缺失）</strong>
                  <span>
                    该问句在 Google 搜索结果中未展示 AI
                    Overview，已自动排除出提及率与缺口统计；建议换用偏科普或指南类问句再测。
                  </span>
                </div>
              ) : null}

              {!selectedObsRelevance.relevant ? (
                <div className="gm-run-ws-notice gm-run-ws-notice-warn" role="alert">
                  <strong>主题相关性预警：</strong>
                  <span>
                    {selectedObsRelevance.reason || '回答正文疑似偏离监测问题核心主题'}
                    （已自动降权，不计入推荐证据）
                  </span>
                </div>
              ) : null}

              {selectedObs.status === 'FAILED' && selectedErrorCode ? (
                <div className="gm-run-ws-meta-row" data-testid="obs-error-code-row">
                  <SignalPill tone="warning">
                    错误分类：{VISIBILITY_OBSERVATION_ERROR_LABELS[selectedErrorCode]}（
                    {selectedErrorCode}）
                  </SignalPill>
                  {canRetryRun ? (
                    <>
                      <Button
                        size="small"
                        data-testid="retry-observation-btn"
                        title={`重试该条失败观测（预估 ${run.unitPrice} 点）`}
                        aria-label={`重试该条失败观测（预估 ${run.unitPrice} 点）`}
                        loading={retrying}
                        onClick={() => void onRetryFailed?.({ observationIds: [selectedObs.id] })}
                      >
                        重试该条
                      </Button>
                      <span className="gm-run-ws-meta-tag gm-num">预估 {run.unitPrice} 点</span>
                    </>
                  ) : null}
                </div>
              ) : null}

              {selectedObs.error ? (
                <SignalError
                  message={selectedObs.error}
                  onRetry={
                    canRetryRun && selectedObs.status === 'FAILED'
                      ? () => void onRetryFailed?.({ observationIds: [selectedObs.id] })
                      : undefined
                  }
                />
              ) : null}

              {/* 3. Brand Evidence Passage */}
              <div className="gm-run-ws-section">
                <div className="gm-run-ws-section-label">品牌证据段落</div>
                <div className="gm-run-ws-evidence">
                  {selectedObsIsNoAiOverview ? (
                    <span className="gm-run-ws-muted">
                      本次查询未触发 Google AI Overview，未执行品牌提及判别且不计入品牌缺失
                    </span>
                  ) : selectedObsRelevance.relevant && selectedObs.brandPassage ? (
                    cleanCollectedAnswerText(selectedObs.brandPassage)
                  ) : (
                    <span style={{ color: 'var(--gm-fg-3)' }}>
                      {!selectedObsRelevance.relevant
                        ? '该回答疑似跑题，已降权处理且不计为品牌推荐证据'
                        : '本次回答未出现品牌证据段落'}
                    </span>
                  )}
                </div>
              </div>

              {/* 4. Competitor Hits (mentioned only, with explicit empty & domain-only clarity) */}
              {(() => {
                if (selectedObsIsNoAiOverview) return null;
                const mentionedComps = selectedObs.competitorHits.filter((c) => c.mentioned);
                const showSection =
                  mentionedComps.length > 0 ||
                  selectedObs.competitorHits.length > 0 ||
                  configuredCompetitors.length > 0;
                if (!showSection) return null;

                const domainOnlyAll = mentionedComps.length > 0 && lensCompetitorHitCount === 0;

                return (
                  <div className="gm-run-ws-section">
                    <div className="gm-run-ws-section-label">
                      同题命中竞品
                      {domainOnlyAll ? (
                        <span className="gm-run-ws-comp-note">
                          （含信源域名归因，正文中未直接出现词面）
                        </span>
                      ) : null}
                    </div>
                    {mentionedComps.length === 0 ? (
                      <div className="gm-run-ws-comp-empty">本次回答未命中已配置竞品</div>
                    ) : (
                      <div className="gm-run-ws-comp-list">
                        {mentionedComps.map((comp) => {
                          const subj = competitorSubjects.find((s) => s.name === comp.name);
                          const terms = [comp.name, ...(subj?.aliases ?? [])].filter(Boolean);
                          const hasTextMatch =
                            Boolean(selectedObs.answerText) &&
                            terms.some((t) => wholeWordPattern(t).test(selectedObs.answerText!));

                          return (
                            <span key={comp.name} className="gm-run-ws-comp-hit">
                              <SignalPill tone="competitor">
                                {comp.name}
                                {comp.position !== null ? ` · #${comp.position}` : ''}
                              </SignalPill>
                              <SentimentDot sentiment={comp.sentiment} />
                              {!hasTextMatch ? (
                                <span className="gm-run-ws-meta-tag">信源域名归因</span>
                              ) : null}
                            </span>
                          );
                        })}
                      </div>
                    )}
                    {(selectedObs.discoveredCompetitors?.length ?? 0) > 0 ? (
                      <div
                        className="gm-run-ws-discovered-bar"
                        data-testid="discovered-competitors-bar"
                      >
                        <span className="gm-run-ws-comp-note">新发现竞品</span>
                        <div className="gm-run-ws-comp-list">
                          {selectedObs.discoveredCompetitors!.map((disc) => {
                            const alreadyAdded = configuredCompetitorNameSet.has(
                              disc.name.trim().toLowerCase(),
                            );
                            return (
                              <span key={disc.name} className="gm-run-ws-comp-hit">
                                <SignalPill tone="competitor">
                                  {disc.name}
                                  {disc.position !== null ? ` · #${disc.position}` : ''}
                                </SignalPill>
                                {onAddDiscoveredCompetitor ? (
                                  <Button
                                    size="small"
                                    autoInsertSpace={false}
                                    data-testid={`add-discovered-competitor-${disc.name}`}
                                    disabled={alreadyAdded || addingCompName !== null}
                                    loading={addingCompName === disc.name}
                                    onClick={() => void handleAddDiscovered(disc.name)}
                                  >
                                    {alreadyAdded ? '已加' : '加入'}
                                  </Button>
                                ) : null}
                              </span>
                            );
                          })}
                        </div>
                      </div>
                    ) : null}
                  </div>
                );
              })()}

              {/* 5. Query Fan-Out */}
              {selectedObs.fanOutQueries.length > 0 ? (
                <div className="gm-run-ws-section">
                  <div className="gm-run-ws-section-label">
                    {UX_TERMS.queryFanOut}{' '}
                    <Explain text={UX_GLOSSARY_TOOLTIPS.queryFanOut} label="追问词说明" />
                  </div>
                  <div className="gm-run-ws-fanout-list">
                    {selectedObs.fanOutQueries.map((fq) => (
                      <Tooltip key={fq} title={fq}>
                        <span className="gm-run-ws-fanout-chip">
                          <span className="gm-run-ws-fanout-chip-text">{fq}</span>
                        </span>
                      </Tooltip>
                    ))}
                  </div>
                </div>
              ) : null}

              {/* 6. Collapsible Raw AI Answer + AnswerLens */}
              <div className="gm-run-ws-section">
                <Button
                  size="small"
                  aria-label={`展开原始回答-${selectedObs.id}`}
                  aria-expanded={answerExpanded}
                  onClick={() =>
                    setCollapsedAnswerIds((curr) => ({
                      ...curr,
                      [selectedObs.id]: answerExpanded,
                    }))
                  }
                >
                  {answerExpanded ? '收起原始 AI 回答全文' : '展开原始 AI 回答全文'}
                </Button>

                <div
                  data-testid={`raw-answer-${selectedObs.id}`}
                  style={{ display: answerExpanded ? 'block' : 'none', marginTop: 8 }}
                >
                  <AnswerLens
                    ref={lensRef}
                    answerText={selectedObs.answerText}
                    brandPassage={selectedObs.brandPassage}
                    brand={brandSubject}
                    competitors={competitorSubjects}
                    citations={selectedObs.citations}
                    status={selectedObs.status}
                    error={selectedObs.error}
                    onCitationClick={handleCitationClick}
                  />
                </div>
              </div>

              {/* 7. Citations List */}
              {selectedObs.citations.length > 0 ? (
                <div className="gm-run-ws-section">
                  <div className="gm-run-ws-section-label">
                    引用信源（<span className="gm-num">{selectedObs.citations.length}</span>）
                  </div>
                  <div className="gm-run-ws-cite-list">
                    {selectedObs.citations.map((cite) => {
                      const safeHref = isSafeHttpUrl(cite.url);
                      const itemClass = `gm-run-ws-cite-item${
                        highlightedCitationId === cite.id ? ' gm-run-ws-cite-blink' : ''
                      }`;
                      const inner = (
                        <>
                          <span className="gm-lens-cite-chip gm-num">{cite.position}</span>
                          <div className="gm-run-ws-cite-body">
                            <div className="gm-clamp-1 gm-run-ws-cite-title">
                              {cite.title ?? cite.domain}
                            </div>
                            <div className="gm-run-ws-cite-meta">
                              <span className="gm-mono">{cite.domain}</span>
                              <SourceKindChip kind={cite.sourceKind} />
                            </div>
                            {cite.snippet ? (
                              <div className="gm-clamp-2 gm-run-ws-cite-snippet">
                                {cite.snippet}
                              </div>
                            ) : null}
                          </div>
                        </>
                      );
                      return safeHref ? (
                        <a
                          key={cite.id}
                          id={`citation-item-${cite.id}`}
                          href={cite.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={itemClass}
                        >
                          {inner}
                        </a>
                      ) : (
                        <div key={cite.id} id={`citation-item-${cite.id}`} className={itemClass}>
                          {inner}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : null}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
