'use client';

import type { GeoBriefObservationsResponse, VisibilityObservationRecord } from '@geomix/shared';
import {
  formatShanghaiDateTime,
  isNoAiOverviewObservation,
  isVisibilitySentiment,
} from '@geomix/shared';
import { Button, Skeleton } from 'antd';
import type { JSX } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isSafeHttpUrl } from '../../lib/visibility';
import { AnswerLens, type AnswerLensSubject } from '../geo/answer-lens';
import {
  EngineChip,
  SentimentDot,
  SignalError,
  SourceKindChip,
  StatusPill,
} from '../geo/primitives';

export type BriefSourceObservationsProps = {
  briefTargetPrompt: string;
  loading: boolean;
  error: string | null;
  data: GeoBriefObservationsResponse | null;
  onRetry: () => void;
  onJumpToRun?: (target: { runId: string; observationId: string }) => void;
};

function observationConcernRank(obs: VisibilityObservationRecord): [number, number] {
  if (isNoAiOverviewObservation(obs)) return [5, 0];
  if (obs.brandSentiment === 'negative') return [0, -(obs.brandPosition ?? 999)];
  if (obs.brandSentiment === 'mixed') return [1, -(obs.brandPosition ?? 999)];
  if (!obs.brandMentioned) return [2, 0];
  if (obs.brandPosition !== null) return [3, -obs.brandPosition];
  return [4, 0];
}

/**
 * 默认优先选中最需关注的原始观测：负面 → 褒贬混合 → 未提及 → 顺位最靠后 → 其余按原顺序。
 */
export function pickDefaultObservationId(
  items: readonly VisibilityObservationRecord[],
): string | null {
  if (items.length === 0) return null;
  let best = items[0]!;
  let bestRank = observationConcernRank(best);
  for (let i = 1; i < items.length; i += 1) {
    const candidate = items[i]!;
    const rank = observationConcernRank(candidate);
    if (rank[0] < bestRank[0] || (rank[0] === bestRank[0] && rank[1] < bestRank[1])) {
      best = candidate;
      bestRank = rank;
    }
  }
  return best.id;
}

export function BriefSourceObservations({
  briefTargetPrompt,
  loading,
  error,
  data,
  onRetry,
  onJumpToRun,
}: BriefSourceObservationsProps): JSX.Element {
  const items = useMemo(() => data?.items ?? [], [data?.items]);
  const [selectedId, setSelectedId] = useState<string | null>(() =>
    pickDefaultObservationId(items),
  );
  const [highlightedCitationId, setHighlightedCitationId] = useState<string | null>(null);
  const blinkTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (items.length === 0) {
      setSelectedId(null);
      return;
    }
    setSelectedId((prev) => {
      if (prev && items.some((item) => item.id === prev)) return prev;
      return pickDefaultObservationId(items);
    });
  }, [items]);

  useEffect(() => {
    return () => {
      if (blinkTimerRef.current !== null) {
        window.clearTimeout(blinkTimerRef.current);
      }
    };
  }, []);

  const selectedObs = useMemo(() => {
    if (items.length === 0) return null;
    return items.find((item) => item.id === selectedId) ?? items[0] ?? null;
  }, [items, selectedId]);

  const brandSubject: AnswerLensSubject = useMemo(
    () => ({
      name: data?.brand.name ?? '',
      aliases: data?.brand.aliases ?? [],
    }),
    [data?.brand.aliases, data?.brand.name],
  );

  const competitorSubjects: AnswerLensSubject[] = useMemo(() => {
    const base = (data?.competitors ?? []).map((comp) => ({
      name: comp.name,
      aliases: comp.aliases,
    }));
    const seen = new Set(base.map((comp) => comp.name.toLowerCase()));
    if (selectedObs) {
      for (const hit of selectedObs.competitorHits) {
        const key = hit.name.toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          base.push({ name: hit.name, aliases: [] });
        }
      }
    }
    return base;
  }, [data?.competitors, selectedObs]);

  const handleCitationClick = useCallback((citationId: string) => {
    setHighlightedCitationId(citationId);
    const el = document.getElementById(`brief-citation-item-${citationId}`);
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

  if (loading && !data) {
    return (
      <div className="gm-brief-obs-panel" data-testid="brief-source-observations-loading">
        <Skeleton active paragraph={{ rows: 4 }} title={false} />
      </div>
    );
  }

  if (error) {
    return (
      <div className="gm-brief-obs-panel" data-testid="brief-source-observations-error">
        <SignalError message={error} onRetry={onRetry} />
      </div>
    );
  }

  if (!data || items.length === 0 || !selectedObs) {
    return (
      <div className="gm-brief-obs-panel" data-testid="brief-source-observations-empty">
        <div className="gm-brief-obs-empty">
          {data?.runDeleted ? '原监测记录已删除，无法查看溯源' : '暂无关联原始监测记录'}
        </div>
      </div>
    );
  }

  const normalizedBriefPrompt = briefTargetPrompt.trim().toLowerCase();
  const normalizedObsPrompt = selectedObs.promptText.trim().toLowerCase();
  const showDifferentPrompt =
    normalizedObsPrompt.length > 0 && normalizedObsPrompt !== normalizedBriefPrompt;
  const targetRunId = selectedObs.runId || data.sourceRunId;
  const selectedObsIsNoAiOverview = isNoAiOverviewObservation(selectedObs);

  return (
    <div className="gm-brief-obs-panel" data-testid="brief-source-observations-panel">
      {/* 1. Multi-engine pill switcher */}
      <div className="gm-brief-obs-tabs" role="tablist" aria-label="原始观测引擎">
        {items.map((obs) => {
          const active = obs.id === selectedObs.id;
          const isNoAio = isNoAiOverviewObservation(obs);
          const statusDotClass = isNoAio
            ? 'gm-brief-obs-dot gm-brief-obs-dot-miss'
            : obs.brandSentiment === 'negative'
              ? 'gm-brief-obs-dot gm-brief-obs-dot-neg'
              : obs.brandSentiment === 'mixed'
                ? 'gm-brief-obs-dot gm-brief-obs-dot-warn'
                : obs.brandMentioned
                  ? 'gm-brief-obs-dot gm-brief-obs-dot-hit'
                  : 'gm-brief-obs-dot gm-brief-obs-dot-miss';

          return (
            <button
              key={obs.id}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={`brief-obs-tab-${obs.id}`}
              className={`gm-brief-obs-tab${active ? ' gm-brief-obs-tab-active' : ''}`}
              onClick={() => setSelectedId(obs.id)}
            >
              <EngineChip engine={obs.engine} />
              <span className={statusDotClass} aria-hidden="true" />
              {obs.brandPosition !== null ? (
                <span className="gm-num gm-brief-obs-pos">#{obs.brandPosition}</span>
              ) : null}
            </button>
          );
        })}
      </div>

      {/* 2. Meta row + jump to visibility run button */}
      <div className="gm-brief-obs-meta">
        <div className="gm-brief-obs-meta-left">
          <EngineChip engine={selectedObs.engine} />
          <StatusPill kind="item" status={selectedObs.status} />
          {selectedObsIsNoAiOverview ? (
            <span className="gm-brief-obs-pill gm-brief-obs-pill-neutral">未触发 AI Overview</span>
          ) : selectedObs.brandMentioned ? (
            <span className="gm-brief-obs-pill gm-brief-obs-pill-hit">
              已提及{selectedObs.brandPosition !== null ? ` #${selectedObs.brandPosition}` : ''}
            </span>
          ) : (
            <span className="gm-brief-obs-pill gm-brief-obs-pill-miss">未提及</span>
          )}
          {selectedObs.brandSentiment && isVisibilitySentiment(selectedObs.brandSentiment) ? (
            <SentimentDot sentiment={selectedObs.brandSentiment} />
          ) : null}
          {selectedObs.checkedAt ? (
            <span className="gm-num gm-brief-obs-time">
              {formatShanghaiDateTime(selectedObs.checkedAt)}
            </span>
          ) : null}
        </div>
        {onJumpToRun && targetRunId && !data.runDeleted ? (
          <Button
            size="small"
            type="link"
            autoInsertSpace={false}
            data-testid="brief-obs-jump-run-btn"
            onClick={() =>
              onJumpToRun({
                runId: targetRunId,
                observationId: selectedObs.id,
              })
            }
          >
            去监测
          </Button>
        ) : null}
      </div>

      {/* 3. Show original promptText when brief aggregates multiple prompts */}
      {showDifferentPrompt ? (
        <div className="gm-brief-obs-origin-prompt" data-testid="brief-obs-origin-prompt">
          <span className="gm-brief-meta-label">原始监测问题：</span>
          <span>{selectedObs.promptText}</span>
        </div>
      ) : null}

      {/* 4. Scrollable AnswerLens */}
      <div className="gm-brief-obs-answer-scroll" data-testid="brief-obs-answer-lens">
        <AnswerLens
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

      {/* 5. Citations List */}
      <div className="gm-brief-obs-citations" data-testid="brief-obs-citations">
        <div className="gm-brief-meta-label">
          引用信源（<span className="gm-num">{selectedObs.citations.length}</span>）
        </div>
        {selectedObs.citations.length === 0 ? (
          <div className="gm-brief-obs-empty-inline">该回答未返回可核验引用链接</div>
        ) : (
          <div className="gm-brief-obs-cite-list">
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
                      <div className="gm-clamp-2 gm-run-ws-cite-snippet">{cite.snippet}</div>
                    ) : null}
                  </div>
                </>
              );
              return safeHref ? (
                <a
                  key={cite.id}
                  id={`brief-citation-item-${cite.id}`}
                  data-testid={`brief-citation-item-${cite.id}`}
                  href={cite.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={itemClass}
                >
                  {inner}
                </a>
              ) : (
                <div
                  key={cite.id}
                  id={`brief-citation-item-${cite.id}`}
                  data-testid={`brief-citation-item-${cite.id}`}
                  className={itemClass}
                >
                  {inner}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
