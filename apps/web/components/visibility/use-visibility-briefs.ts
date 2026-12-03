'use client';

import type {
  BrandFactRecord,
  GeoBriefGenerateInput,
  GeoBriefRecord,
  GeoBriefSource,
  GeoBriefUpdateInput,
  GeoMarket,
  NearMissItemDto,
  VisibilityObservationRecord,
  VisibilityOpportunitiesResponse,
} from '@geomix/shared';
import { type MutableRefObject, useCallback, useEffect, useRef, useState } from 'react';
import { getBrandFacts } from '../../lib/brands';
import {
  createBriefFromCitationUrl,
  createBriefFromNearMiss,
  deriveObservationBriefSource,
  dismissBrief,
  fetchBriefs,
  generateBrief,
  isCitationCounterFallbackError,
  updateBrief,
} from '../../lib/briefs';
import { buildWorkspaceHref } from '../../lib/routes';
import { createBatchJob, createStudioIdempotencyKey } from '../../lib/studio';
import { invalidateFreshness } from '../../lib/tab-freshness';
import { isSafeHttpUrl } from '../../lib/visibility';
import { useWorkspaceStore } from '../../lib/workspace-store';
import type { BriefStatusFilterValue } from '../briefs/brief-list-panel';
import type { UxFeedbackApi } from '../crud/ux-feedback';
import type { RankedCitationRow } from './visibility-citations-tab';
import { buildNearMissBoostInput } from './visibility-near-miss-panel';
import { extractErrorMessage, isAbortError } from './visibility-workspace-helpers';

export interface CitationFallbackState {
  url: string;
  title: string;
  errorMessage: string;
}

export interface UseVisibilityBriefsOptions {
  activeBrandId: string | null;
  activeMarket: GeoMarket;
  activeProductLineId: string | null;
  readOnly: boolean;
  contextSeqRef: MutableRefObject<number>;
  feedback: UxFeedbackApi;
  navigateWorkspace?: (href: string) => void;
  refreshWallet?: () => Promise<void> | void;
  onClearFanOuts: () => void;
}

export function useVisibilityBriefs({
  activeBrandId,
  activeMarket,
  activeProductLineId,
  readOnly,
  contextSeqRef,
  feedback,
  navigateWorkspace,
  refreshWallet,
  onClearFanOuts,
}: UseVisibilityBriefsOptions) {
  const [briefs, setBriefs] = useState<GeoBriefRecord[]>([]);
  const [briefsTotal, setBriefsTotal] = useState(0);
  const [briefsLoading, setBriefsLoading] = useState(false);
  const [briefsError, setBriefsError] = useState<string | null>(null);
  const [briefSourceFilter, setBriefSourceFilter] = useState<GeoBriefSource | ''>('');
  const [briefStatusFilter, setBriefStatusFilter] = useState<BriefStatusFilterValue>('OPEN');
  const [selectedBriefIds, setSelectedBriefIds] = useState<string[]>([]);
  const [activeBrief, setActiveBrief] = useState<GeoBriefRecord | null>(null);
  const [citationFallback, setCitationFallback] = useState<CitationFallbackState | null>(null);
  const [generatingBriefKey, setGeneratingBriefKey] = useState<string | null>(null);
  const [batchSubmitting, setBatchSubmitting] = useState(false);
  const [brandFacts, setBrandFacts] = useState<BrandFactRecord[]>([]);
  const [brandFactsLoading, setBrandFactsLoading] = useState(false);

  const briefsCtrlRef = useRef<AbortController | null>(null);
  const briefGenCtrlRef = useRef<AbortController | null>(null);
  const factsCtrlRef = useRef<AbortController | null>(null);
  const brandFactsLoadedBrandIdRef = useRef<string | null>(null);
  const postRunBriefTimerRef = useRef<number | null>(null);

  const briefFilterRef = useRef<{
    status: BriefStatusFilterValue;
    sourceType: GeoBriefSource | '';
  }>({ status: briefStatusFilter, sourceType: briefSourceFilter });
  briefFilterRef.current = { status: briefStatusFilter, sourceType: briefSourceFilter };

  const abortBriefs = useCallback(() => {
    briefsCtrlRef.current?.abort();
    briefGenCtrlRef.current?.abort();
    factsCtrlRef.current?.abort();
    if (postRunBriefTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(postRunBriefTimerRef.current);
      postRunBriefTimerRef.current = null;
    }
  }, []);

  const loadBriefs = useCallback(
    async (
      brandId: string,
      market: GeoMarket,
      seq: number,
      filters: { status: BriefStatusFilterValue; sourceType: GeoBriefSource | '' },
      silent = false,
      productLineId?: string | null,
    ) => {
      briefsCtrlRef.current?.abort();
      const ctrl = new AbortController();
      briefsCtrlRef.current = ctrl;
      if (!silent) {
        setBriefsLoading(true);
        setBriefsError(null);
      }
      try {
        const res = await fetchBriefs(
          brandId,
          market,
          {
            ...(filters.status !== 'ACTIVE' ? { status: filters.status } : {}),
            ...(filters.sourceType ? { sourceType: filters.sourceType } : {}),
            ...(productLineId ? { productLineId } : {}),
            includeDismissed: filters.status === 'DISMISSED',
            pageSize: 50,
          },
          { signal: ctrl.signal },
        );
        if (ctrl.signal.aborted || seq !== contextSeqRef.current) return;
        setBriefs(res.items);
        setBriefsTotal(res.total);
        setBriefsError(null);
        setSelectedBriefIds((prev) => {
          const validIds = new Set(res.items.filter((b) => b.status === 'OPEN').map((b) => b.id));
          const next = prev.filter((id) => validIds.has(id));
          return next.length === prev.length ? prev : next;
        });
      } catch (err) {
        if (ctrl.signal.aborted || isAbortError(err) || seq !== contextSeqRef.current) return;
        setBriefsError(extractErrorMessage(err, '加载写作建议列表失败'));
      } finally {
        if (!ctrl.signal.aborted && seq === contextSeqRef.current) {
          setBriefsLoading(false);
        }
      }
    },
    [contextSeqRef],
  );

  const resetBriefs = useCallback(() => {
    setBriefs([]);
    setBriefsTotal(0);
    setBriefsError(null);
    setBriefSourceFilter('');
    setBriefStatusFilter('OPEN');
    setSelectedBriefIds([]);
    setActiveBrief(null);
    setCitationFallback(null);
    setGeneratingBriefKey(null);
    setBatchSubmitting(false);
    setBrandFacts([]);
    setBrandFactsLoading(false);
    brandFactsLoadedBrandIdRef.current = null;
  }, []);

  const stopBriefsLoading = useCallback(() => {
    setBriefsLoading(false);
  }, []);

  const schedulePostRunBriefRefresh = useCallback(
    (brandId: string, market: GeoMarket, seq: number, productLineId: string | null) => {
      void loadBriefs(brandId, market, seq, briefFilterRef.current, true, productLineId);
      if (typeof window !== 'undefined') {
        if (postRunBriefTimerRef.current !== null) {
          window.clearTimeout(postRunBriefTimerRef.current);
        }
        postRunBriefTimerRef.current = window.setTimeout(() => {
          postRunBriefTimerRef.current = null;
          if (seq !== contextSeqRef.current) return;
          void loadBriefs(brandId, market, seq, briefFilterRef.current, true, productLineId);
        }, 1500);
      }
    },
    [contextSeqRef, loadBriefs],
  );

  // Lazily fetch BrandFacts when GeoBriefDrawer opens so matchedFactIds resolve to human-readable titles (never CUIDs)
  useEffect(() => {
    if (!activeBrief) return;
    const targetProductLineId = activeBrief.productLineId ?? activeProductLineId;
    const cacheKey = `${activeBrief.brandId}::${targetProductLineId ?? ''}`;
    if (brandFactsLoadedBrandIdRef.current === cacheKey) return;
    factsCtrlRef.current?.abort();
    const ctrl = new AbortController();
    factsCtrlRef.current = ctrl;
    const seq = contextSeqRef.current;
    const targetBrandId = activeBrief.brandId;
    setBrandFactsLoading(true);
    void getBrandFacts(targetBrandId, {
      signal: ctrl.signal,
      productLineId: targetProductLineId,
    })
      .then((res) => {
        if (ctrl.signal.aborted || seq !== contextSeqRef.current) return;
        setBrandFacts(res.items);
        brandFactsLoadedBrandIdRef.current = cacheKey;
      })
      .catch(() => {
        // Fallback count message handles failed fact lookup without exposing CUIDs
      })
      .finally(() => {
        if (!ctrl.signal.aborted && seq === contextSeqRef.current) {
          setBrandFactsLoading(false);
        }
      });
  }, [activeBrief, activeProductLineId, contextSeqRef]);

  const handleBriefSourceFilterChange = (nextSource: GeoBriefSource | '') => {
    setBriefSourceFilter(nextSource);
    if (!activeBrandId) return;
    void loadBriefs(
      activeBrandId,
      activeMarket,
      contextSeqRef.current,
      { status: briefStatusFilter, sourceType: nextSource },
      false,
      activeProductLineId,
    );
  };

  const handleBriefStatusFilterChange = (nextStatus: BriefStatusFilterValue) => {
    setBriefStatusFilter(nextStatus);
    setSelectedBriefIds([]);
    if (!activeBrandId) return;
    void loadBriefs(
      activeBrandId,
      activeMarket,
      contextSeqRef.current,
      { status: nextStatus, sourceType: briefSourceFilter },
      false,
      activeProductLineId,
    );
  };

  const handleNavigateToStudioWithBrief = (brief: GeoBriefRecord) => {
    if (!brief.productLineId && activeProductLineId) {
      useWorkspaceStore.getState().setActiveProductLine(null);
    }
    const href = buildWorkspaceHref('/studio', brief.brandId, brief.market, {
      briefId: brief.id,
      ...(brief.productLineId ? { productLineId: brief.productLineId } : {}),
    });
    setActiveBrief(null);
    if (navigateWorkspace) {
      navigateWorkspace(href);
    } else if (typeof window !== 'undefined') {
      window.location.assign(href);
    }
  };

  const handleGenerateBrief = async (
    triggerKey: string,
    input: GeoBriefGenerateInput,
    options?: { clearFanOuts?: boolean },
  ) => {
    if (!activeBrandId || readOnly || generatingBriefKey !== null) return;
    briefGenCtrlRef.current?.abort();
    const ctrl = new AbortController();
    briefGenCtrlRef.current = ctrl;
    const seq = contextSeqRef.current;
    setGeneratingBriefKey(triggerKey);
    try {
      const payload: GeoBriefGenerateInput = {
        ...input,
        ...(activeProductLineId && input.productLineId === undefined
          ? { productLineId: activeProductLineId }
          : {}),
      };
      const created = await generateBrief(activeBrandId, payload, { signal: ctrl.signal });
      if (ctrl.signal.aborted || seq !== contextSeqRef.current) return;
      setActiveBrief(created);
      if (options?.clearFanOuts) {
        onClearFanOuts();
      }
      feedback.notifySuccess('已生成 GEO 写作意见（0 点免费）');
      invalidateFreshness('briefs');
      void loadBriefs(
        activeBrandId,
        activeMarket,
        seq,
        briefFilterRef.current,
        true,
        activeProductLineId,
      );
    } catch (err) {
      if (ctrl.signal.aborted || isAbortError(err) || seq !== contextSeqRef.current) return;
      feedback.notifyError(extractErrorMessage(err, '生成写作意见失败，请稍后重试'));
    } finally {
      if (!ctrl.signal.aborted && seq === contextSeqRef.current) {
        setGeneratingBriefKey(null);
      }
    }
  };

  const handleGenerateFromGap = (gap: VisibilityOpportunitiesResponse['gaps'][number]) => {
    void handleGenerateBrief(`gap:${gap.promptText}`, {
      market: activeMarket,
      sourceType: 'AUTO_GAP',
      customPrompt: gap.promptText.slice(0, 300),
      ...(gap.observationIds && gap.observationIds.length > 0
        ? { observationIds: gap.observationIds.slice(0, 20) }
        : {}),
    });
  };

  const handleGenerateFromObservation = (obs: VisibilityObservationRecord) => {
    if (obs.status !== 'SUCCESS' || !obs.answerText?.trim()) return;
    void handleGenerateBrief(`obs:${obs.id}`, {
      market: activeMarket,
      sourceType: deriveObservationBriefSource(obs),
      observationIds: [obs.id],
    });
  };

  const runCitationCounterRequest = async (
    brandId: string,
    seq: number,
    signal: AbortSignal,
    params: { url: string; title: string; targetPrompt?: string },
  ) => {
    const created = await createBriefFromCitationUrl(
      brandId,
      {
        market: activeMarket,
        ...(activeProductLineId ? { productLineId: activeProductLineId } : {}),
        citationUrl: params.url,
        ...(params.targetPrompt && params.targetPrompt.length >= 2
          ? { targetPrompt: params.targetPrompt }
          : {}),
      },
      { signal },
    );
    if (signal.aborted || seq !== contextSeqRef.current) return;
    setActiveBrief(created);
    feedback.notifySuccess('已生成高引用信源反制意见（0 点免费）');
    invalidateFreshness('briefs');
    void loadBriefs(brandId, activeMarket, seq, briefFilterRef.current, true, activeProductLineId);
  };

  const openCitationFallback = (url: string, title: string, err: unknown) => {
    setCitationFallback({
      url,
      title,
      errorMessage: extractErrorMessage(
        err,
        '目标页面触发反爬或抓取超时，请粘贴参考正文继续生成反制意见',
      ),
    });
  };

  const handleGenerateFromCitation = async (row: RankedCitationRow) => {
    if (!activeBrandId || readOnly || generatingBriefKey !== null) return;
    if (!isSafeHttpUrl(row.url)) return;

    briefGenCtrlRef.current?.abort();
    const ctrl = new AbortController();
    briefGenCtrlRef.current = ctrl;
    const seq = contextSeqRef.current;
    setGeneratingBriefKey(`cite:${row.key}`);

    const trimmedTitle = row.title?.trim() ?? '';

    try {
      await runCitationCounterRequest(activeBrandId, seq, ctrl.signal, {
        url: row.url,
        title: trimmedTitle,
        targetPrompt: trimmedTitle.length >= 2 ? trimmedTitle.slice(0, 300) : undefined,
      });
    } catch (err) {
      if (ctrl.signal.aborted || isAbortError(err) || seq !== contextSeqRef.current) return;
      if (isCitationCounterFallbackError(err)) {
        openCitationFallback(row.url, trimmedTitle, err);
      } else {
        feedback.notifyError(extractErrorMessage(err, '生成竞品反制意见失败，请稍后重试'));
      }
    } finally {
      if (!ctrl.signal.aborted && seq === contextSeqRef.current) {
        setGeneratingBriefKey(null);
      }
    }
  };

  const handleGenerateFromFanOuts = (queries: readonly string[]) => {
    if (queries.length === 0) return;
    void handleGenerateBrief(
      'fanout:cluster',
      {
        market: activeMarket,
        sourceType: 'FANOUT_CLUSTER',
        fanOutQueries: queries.slice(0, 20),
      },
      { clearFanOuts: true },
    );
  };

  const handleBoostFromNearMiss = async (item: NearMissItemDto) => {
    if (!activeBrandId || readOnly || generatingBriefKey !== null) return;
    briefGenCtrlRef.current?.abort();
    const ctrl = new AbortController();
    briefGenCtrlRef.current = ctrl;
    const seq = contextSeqRef.current;
    setGeneratingBriefKey(`near-miss:${item.id}`);

    const actionKind =
      item.actionKind ??
      (item.isOwned
        ? 'OWNED_BOOST'
        : item.sourceKind === 'COMPETITOR'
          ? 'COMPETITOR_COUNTER'
          : 'THIRD_PARTY_OUTREACH');

    try {
      if (actionKind === 'COMPETITOR_COUNTER' && item.url && isSafeHttpUrl(item.url)) {
        const promptCandidate = (item.prompts[0] ?? item.title ?? '').trim().slice(0, 300);
        await runCitationCounterRequest(activeBrandId, seq, ctrl.signal, {
          url: item.url,
          title: item.title?.trim() ?? '',
          targetPrompt: promptCandidate,
        });
        return;
      }

      const payload = {
        ...buildNearMissBoostInput({ ...item, actionKind }, activeMarket),
        ...(activeProductLineId ? { productLineId: activeProductLineId } : {}),
      };
      const created = await createBriefFromNearMiss(activeBrandId, payload, {
        signal: ctrl.signal,
      });
      if (ctrl.signal.aborted || seq !== contextSeqRef.current) return;
      invalidateFreshness('briefs');
      void loadBriefs(
        activeBrandId,
        activeMarket,
        seq,
        briefFilterRef.current,
        true,
        activeProductLineId,
      );
      if (actionKind === 'THIRD_PARTY_OUTREACH') {
        feedback.notifySuccess('已生成第三方拓展与自有承接方案（0 点免费）');
        setActiveBrief(created);
      } else {
        feedback.notifySuccess('已生成补强意见卡（免费），正在前往 GEO 写作台');
        handleNavigateToStudioWithBrief(created);
      }
    } catch (err) {
      if (ctrl.signal.aborted || isAbortError(err) || seq !== contextSeqRef.current) return;
      if (actionKind === 'COMPETITOR_COUNTER' && isCitationCounterFallbackError(err) && item.url) {
        openCitationFallback(item.url, item.title?.trim() ?? '', err);
      } else {
        feedback.notifyError(extractErrorMessage(err, '生成补强意见卡失败，请稍后重试'));
      }
    } finally {
      if (!ctrl.signal.aborted && seq === contextSeqRef.current) {
        setGeneratingBriefKey(null);
      }
    }
  };

  const handleSaveBrief = async (
    briefId: string,
    patch: GeoBriefUpdateInput,
  ): Promise<GeoBriefRecord> => {
    const seq = contextSeqRef.current;
    const updated = await updateBrief(briefId, patch);
    if (seq === contextSeqRef.current) {
      setActiveBrief((curr) => (curr?.id === updated.id ? updated : curr));
      setBriefs((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      feedback.notifySuccess('写作意见已保存');
      invalidateFreshness('briefs');
    }
    return updated;
  };

  const handleDismissBrief = async (brief: GeoBriefRecord): Promise<void> => {
    const seq = contextSeqRef.current;
    try {
      await dismissBrief(brief.id);
      if (seq !== contextSeqRef.current) return;
      if (activeBrief?.id === brief.id) {
        setActiveBrief(null);
      }
      setSelectedBriefIds((prev) => prev.filter((id) => id !== brief.id));
      feedback.notifySuccess('已忽略该写作意见');
      invalidateFreshness('briefs');
      if (activeBrandId) {
        void loadBriefs(
          activeBrandId,
          activeMarket,
          seq,
          briefFilterRef.current,
          true,
          activeProductLineId,
        );
      }
    } catch (err) {
      if (seq !== contextSeqRef.current) return;
      feedback.notifyError(extractErrorMessage(err, '忽略写作意见失败'));
    }
  };

  const handleBatchWriteBriefs = async (briefIds: readonly string[]) => {
    if (!activeBrandId || readOnly || batchSubmitting) return;
    if (briefIds.length < 2 || briefIds.length > 20) return;
    setBatchSubmitting(true);
    const seq = contextSeqRef.current;
    try {
      const idemKey = createStudioIdempotencyKey('batch');
      const job = await createBatchJob(
        activeBrandId,
        { market: activeMarket, briefIds: [...briefIds] },
        idemKey,
      );
      if (seq !== contextSeqRef.current) return;
      setSelectedBriefIds([]);
      feedback.notifySuccess(`已提交 ${job.total} 篇批量写作任务，正在前往 GEO 写作台查看进度`);
      invalidateFreshness('briefs', 'articles', 'points');
      void refreshWallet?.();
      const href = buildWorkspaceHref('/studio', activeBrandId, activeMarket, {
        batchJobId: job.id,
      });
      if (navigateWorkspace) {
        navigateWorkspace(href);
      } else if (typeof window !== 'undefined') {
        window.location.assign(href);
      }
    } catch (err) {
      if (seq !== contextSeqRef.current) return;
      const msg = err instanceof Error && err.message.trim() ? err.message : '发起批量写作任务失败';
      feedback.notifyError(msg);
    } finally {
      if (seq === contextSeqRef.current) {
        setBatchSubmitting(false);
      }
    }
  };

  const handleFallbackBriefCreated = (created: GeoBriefRecord) => {
    setCitationFallback(null);
    setActiveBrief(created);
    feedback.notifySuccess('已基于参考正文生成反制意见（0 点免费）');
    invalidateFreshness('briefs');
    if (activeBrandId) {
      void loadBriefs(
        activeBrandId,
        activeMarket,
        contextSeqRef.current,
        briefFilterRef.current,
        true,
        activeProductLineId,
      );
    }
  };

  return {
    briefs,
    briefsTotal,
    briefsLoading,
    briefsError,
    briefSourceFilter,
    briefStatusFilter,
    briefFilterRef,
    selectedBriefIds,
    setSelectedBriefIds,
    activeBrief,
    setActiveBrief,
    citationFallback,
    setCitationFallback,
    generatingBriefKey,
    batchSubmitting,
    brandFacts,
    brandFactsLoading,
    abortBriefs,
    resetBriefs,
    stopBriefsLoading,
    loadBriefs,
    schedulePostRunBriefRefresh,
    handleBriefSourceFilterChange,
    handleBriefStatusFilterChange,
    handleGenerateFromGap,
    handleGenerateFromObservation,
    handleGenerateFromCitation,
    handleGenerateFromFanOuts,
    handleBoostFromNearMiss,
    handleSaveBrief,
    handleDismissBrief,
    handleNavigateToStudioWithBrief,
    handleBatchWriteBriefs,
    handleFallbackBriefCreated,
  };
}
