'use client';

import type {
  GeoMarket,
  TaskStatusName,
  VisibilityEngineAvailabilityItem,
  VisibilityEngineKey,
  VisibilityRunDetailRecord,
  VisibilityRunRecord,
  VisibilityRunRetryInput,
} from '@geomix/shared';
import { sanitizeEntityTitleSegment } from '@geomix/shared';
import { type MutableRefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { invalidateFreshness } from '../../lib/tab-freshness';
import { useTaskPolling } from '../../lib/use-task-polling';
import {
  cancelVisibilityRun,
  createVisibilityIdempotencyKey,
  createVisibilityRun,
  deleteVisibilityRun,
  fetchVisibilityRunDetail,
  fetchVisibilityRuns,
  filterEnginesForMarket,
  parsePromptLines,
  pauseVisibilityRun,
  resumeVisibilityRun,
  retryVisibilityRun,
} from '../../lib/visibility';
import type { UxFeedbackApi } from '../crud/ux-feedback';
import {
  extractErrorMessage,
  isAbortError,
  readInitialObservationId,
  readInitialRunId,
  syncUrlParams,
} from './visibility-workspace-helpers';

export interface UseVisibilityRunsOptions {
  activeBrandId: string | null;
  activeMarket: GeoMarket;
  activeProductLineId: string | null;
  currentContextKey: string | null;
  readOnly: boolean;
  contextSeqRef: MutableRefObject<number>;
  engines: VisibilityEngineAvailabilityItem[];
  checkedEngines: VisibilityEngineKey[];
  feedback: UxFeedbackApi;
  refreshWallet?: () => Promise<void> | void;
  onRunsSettled: (seq: number) => void;
  onRunDeleted: (seq: number) => void;
}

export function useVisibilityRuns({
  activeBrandId,
  activeMarket,
  activeProductLineId,
  currentContextKey,
  readOnly,
  contextSeqRef,
  engines,
  checkedEngines,
  feedback,
  refreshWallet,
  onRunsSettled,
  onRunDeleted,
}: UseVisibilityRunsOptions) {
  // Create run form state
  const [runName, setRunName] = useState('');
  const [promptsText, setPromptsText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Runs list & detail state
  const [runs, setRuns] = useState<VisibilityRunRecord[]>([]);
  const [runsTotal, setRunsTotal] = useState(0);
  const [runsPage, setRunsPage] = useState(1);
  const runsPageSize = 25;
  const [runsLoading, setRunsLoading] = useState(false);
  const [runsError, setRunsError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<TaskStatusName | ''>('');
  const [keywordFilter, setKeywordFilter] = useState('');

  const [activeRunState, setActiveRunState] = useState<{
    id: string;
    contextKey: string | null;
  } | null>(() => {
    const initialId = readInitialRunId();
    return initialId ? { id: initialId, contextKey: null } : null;
  });
  const activeRunId =
    activeRunState &&
    (activeRunState.contextKey === null || activeRunState.contextKey === currentContextKey)
      ? activeRunState.id
      : null;

  const [targetObservationState, setTargetObservationState] = useState<{
    id: string;
    contextKey: string | null;
  } | null>(() => {
    const initialObsId = readInitialObservationId();
    return initialObsId ? { id: initialObsId, contextKey: null } : null;
  });
  const targetObservationId =
    targetObservationState &&
    (targetObservationState.contextKey === null ||
      targetObservationState.contextKey === currentContextKey)
      ? targetObservationState.id
      : null;

  const [activeRunDetail, setActiveRunDetail] = useState<VisibilityRunDetailRecord | null>(null);
  const [runDetailLoading, setRunDetailLoading] = useState(false);
  const [runDetailError, setRunDetailError] = useState<string | null>(null);
  const [actionLoadingRunId, setActionLoadingRunId] = useState<string | null>(null);

  // Observation filters inside RunWorkspace
  const [obsEngineFilter, setObsEngineFilter] = useState('');
  const [obsMentionFilter, setObsMentionFilter] = useState<'all' | 'mentioned' | 'unmentioned'>(
    'all',
  );
  const [obsSentimentFilter, setObsSentimentFilter] = useState('');

  const runsCtrlRef = useRef<AbortController | null>(null);
  const runDetailCtrlRef = useRef<AbortController | null>(null);
  const hadLiveRunsRef = useRef(false);
  const onRunsSettledRef = useRef(onRunsSettled);
  onRunsSettledRef.current = onRunsSettled;

  const activeRunIdRef = useRef<string | null>(activeRunId);
  activeRunIdRef.current = activeRunId;
  const activeRunDetailRef = useRef<VisibilityRunDetailRecord | null>(activeRunDetail);
  activeRunDetailRef.current = activeRunDetail;
  const runsRef = useRef<VisibilityRunRecord[]>(runs);
  runsRef.current = runs;
  const detailRequestSeqRef = useRef(0);
  const detailUserInFlightRef = useRef(false);

  const abortRuns = useCallback(() => {
    runsCtrlRef.current?.abort();
    runDetailCtrlRef.current?.abort();
    detailUserInFlightRef.current = false;
  }, []);

  const loadRunDetail = useCallback(
    async (brandId: string, runId: string, market: GeoMarket, seq: number, silent = false) => {
      // Never let a background silent poll abort an active user-initiated run switch (#506)
      if (silent && detailUserInFlightRef.current) {
        return;
      }
      runDetailCtrlRef.current?.abort();
      const ctrl = new AbortController();
      runDetailCtrlRef.current = ctrl;
      const requestId = ++detailRequestSeqRef.current;
      if (!silent) {
        detailUserInFlightRef.current = true;
        setRunDetailLoading(true);
        setRunDetailError(null);
      }
      try {
        const detail = await fetchVisibilityRunDetail(brandId, runId, market, {
          signal: ctrl.signal,
        });
        if (
          ctrl.signal.aborted ||
          seq !== contextSeqRef.current ||
          requestId !== detailRequestSeqRef.current ||
          (activeRunIdRef.current && activeRunIdRef.current !== runId)
        ) {
          return;
        }
        setActiveRunDetail(detail);
        setRunDetailError(null);
      } catch (err) {
        if (
          ctrl.signal.aborted ||
          isAbortError(err) ||
          seq !== contextSeqRef.current ||
          requestId !== detailRequestSeqRef.current
        ) {
          return;
        }
        setRunDetailError(extractErrorMessage(err, '加载监测任务详情失败'));
      } finally {
        if (requestId === detailRequestSeqRef.current) {
          if (!silent) {
            detailUserInFlightRef.current = false;
          }
          if (!ctrl.signal.aborted && seq === contextSeqRef.current) {
            setRunDetailLoading(false);
          }
        }
      }
    },
    [contextSeqRef],
  );

  const loadRuns = useCallback(
    async (
      brandId: string,
      market: GeoMarket,
      seq: number,
      params: { page: number; status: TaskStatusName | ''; keyword: string },
      silent = false,
      productLineId?: string | null,
    ) => {
      runsCtrlRef.current?.abort();
      const ctrl = new AbortController();
      runsCtrlRef.current = ctrl;
      if (!silent) {
        setRunsLoading(true);
        setRunsError(null);
      }
      try {
        const res = await fetchVisibilityRuns(
          brandId,
          market,
          {
            page: params.page,
            pageSize: runsPageSize,
            ...(params.status ? { status: params.status } : {}),
            ...(params.keyword.trim() ? { keyword: params.keyword.trim() } : {}),
            ...(productLineId ? { productLineId } : {}),
          },
          { signal: ctrl.signal },
        );
        if (ctrl.signal.aborted || seq !== contextSeqRef.current) return;
        setRuns(res.items);
        setRunsTotal(res.total);
        setRunsError(null);
        const runContextKey = `${brandId}::${market}::${productLineId ?? ''}`;
        setActiveRunState((curr) => {
          if (
            curr &&
            (curr.contextKey === null || curr.contextKey === runContextKey) &&
            (res.items.some((r) => r.id === curr.id) ||
              params.page > 1 ||
              Boolean(params.status) ||
              Boolean(params.keyword.trim()))
          ) {
            return curr.contextKey === runContextKey
              ? curr
              : { id: curr.id, contextKey: runContextKey };
          }
          const firstId = res.items[0]?.id ?? null;
          return firstId ? { id: firstId, contextKey: runContextKey } : null;
        });
      } catch (err) {
        if (ctrl.signal.aborted || isAbortError(err) || seq !== contextSeqRef.current) return;
        setRunsError(extractErrorMessage(err, '加载监测任务列表失败'));
      } finally {
        if (!ctrl.signal.aborted && seq === contextSeqRef.current) {
          setRunsLoading(false);
        }
      }
    },
    [contextSeqRef],
  );

  const resetRuns = useCallback((contextChanged: boolean, nextContextKey: string | null) => {
    setRunName('');
    setSubmitting(false);
    setSubmitError(null);
    setPromptsText('');
    setActionLoadingRunId(null);

    setRuns([]);
    setRunsTotal(0);
    setRunsPage(1);
    setRunsError(null);
    setStatusFilter('');
    setKeywordFilter('');

    if (contextChanged) {
      setActiveRunState(null);
      setTargetObservationState(null);
    } else if (nextContextKey) {
      setActiveRunState((curr) =>
        curr && curr.contextKey === null ? { id: curr.id, contextKey: nextContextKey } : curr,
      );
      setTargetObservationState((curr) =>
        curr && curr.contextKey === null ? { id: curr.id, contextKey: nextContextKey } : curr,
      );
    }

    setActiveRunDetail(null);
    setRunDetailLoading(false);
    setRunDetailError(null);
    setObsEngineFilter('');
    setObsMentionFilter('all');
    setObsSentimentFilter('');
    hadLiveRunsRef.current = false;
  }, []);

  const stopRunsLoading = useCallback(() => {
    setRunsLoading(false);
  }, []);

  const clearRunDetail = useCallback(() => {
    runDetailCtrlRef.current?.abort();
    setActiveRunDetail(null);
    setRunDetailError(null);
    setRunDetailLoading(false);
  }, []);

  const abortRunDetail = useCallback(() => {
    runDetailCtrlRef.current?.abort();
  }, []);

  // Detect live runs for background polling
  const hasLiveRuns = useMemo(() => {
    if (
      activeRunDetail &&
      (activeRunDetail.status === 'QUEUED' || activeRunDetail.status === 'RUNNING')
    ) {
      return true;
    }
    return runs.some((r) => r.status === 'QUEUED' || r.status === 'RUNNING');
  }, [activeRunDetail, runs]);

  useEffect(() => {
    if (hasLiveRuns) {
      hadLiveRunsRef.current = true;
    } else if (hadLiveRunsRef.current && activeBrandId) {
      hadLiveRunsRef.current = false;
      onRunsSettledRef.current(contextSeqRef.current);
    }
  }, [activeBrandId, contextSeqRef, hasLiveRuns]);

  useTaskPolling({
    enabled: Boolean(activeBrandId && hasLiveRuns),
    intervalMs: 4_000,
    onPoll: async () => {
      if (!activeBrandId) return;
      const seq = contextSeqRef.current;
      await loadRuns(
        activeBrandId,
        activeMarket,
        seq,
        { page: runsPage, status: statusFilter, keyword: keywordFilter },
        true,
        activeProductLineId,
      );
      if (seq !== contextSeqRef.current) return;
      // Read the latest selected runId from ref (never stale closure) and skip polling terminal runs (#506)
      const latestRunId = activeRunIdRef.current;
      if (!latestRunId) return;
      const latestSummary = runsRef.current.find((r) => r.id === latestRunId);
      const latestDetail = activeRunDetailRef.current;
      const isSelectedRunLive =
        latestSummary?.status === 'QUEUED' ||
        latestSummary?.status === 'RUNNING' ||
        latestDetail?.status === 'QUEUED' ||
        latestDetail?.status === 'RUNNING' ||
        latestDetail?.id !== latestRunId;
      if (isSelectedRunLive) {
        await loadRunDetail(activeBrandId, latestRunId, activeMarket, seq, true);
      }
    },
  });

  const handleRunsFilterChange = (next: {
    page?: number;
    status?: TaskStatusName | '';
    keyword?: string;
  }) => {
    const page = next.page ?? 1;
    const status = next.status ?? statusFilter;
    const keyword = next.keyword ?? keywordFilter;
    setRunsPage(page);
    setStatusFilter(status);
    setKeywordFilter(keyword);
    if (!activeBrandId) return;
    void loadRuns(
      activeBrandId,
      activeMarket,
      contextSeqRef.current,
      { page, status, keyword },
      false,
      activeProductLineId,
    );
  };

  const resetObsFilters = () => {
    setObsEngineFilter('');
    setObsMentionFilter('all');
    setObsSentimentFilter('');
  };

  const handleSelectRun = (runId: string) => {
    const isSameRunRetry =
      runId === activeRunId &&
      Boolean(activeBrandId) &&
      (Boolean(runDetailError) || activeRunDetail?.id !== runId);
    activeRunIdRef.current = runId;
    setActiveRunState({ id: runId, contextKey: currentContextKey });
    setTargetObservationState(null);
    resetObsFilters();
    syncUrlParams({ runId, observationId: null });
    if (isSameRunRetry && activeBrandId) {
      void loadRunDetail(activeBrandId, runId, activeMarket, contextSeqRef.current, false);
    }
  };

  const handleSelectObservation = (observationId: string) => {
    setTargetObservationState({ id: observationId, contextKey: currentContextKey });
    syncUrlParams({ observationId });
  };

  const selectRunAndObservation = (runId: string, observationId: string) => {
    const isSameRunRetry =
      runId === activeRunId &&
      Boolean(activeBrandId) &&
      (Boolean(runDetailError) || activeRunDetail?.id !== runId);
    activeRunIdRef.current = runId;
    setActiveRunState({ id: runId, contextKey: currentContextKey });
    setTargetObservationState({ id: observationId, contextKey: currentContextKey });
    resetObsFilters();
    if (isSameRunRetry && activeBrandId) {
      void loadRunDetail(activeBrandId, runId, activeMarket, contextSeqRef.current, false);
    }
  };

  const handleSubmitRun = async () => {
    if (!activeBrandId || readOnly || submitting) return;
    const prompts = parsePromptLines(promptsText);
    const marketEngines = filterEnginesForMarket(engines, activeMarket);
    const onlineSet = new Set(marketEngines.filter((e) => e.available).map((e) => e.key));
    const selectedOnline = checkedEngines.filter((k) => onlineSet.has(k));

    if (prompts.length === 0) {
      setSubmitError('请至少输入一条不少于 2 个字的监测问题');
      return;
    }
    if (selectedOnline.length === 0) {
      setSubmitError('请至少勾选一个已上线的 AI 引擎');
      return;
    }

    setSubmitting(true);
    setSubmitError(null);
    const seq = contextSeqRef.current;
    try {
      const idempotencyKey = createVisibilityIdempotencyKey();
      const created = await createVisibilityRun(
        activeBrandId,
        {
          market: activeMarket,
          ...(activeProductLineId ? { productLineId: activeProductLineId } : {}),
          ...(runName.trim() ? { name: runName.trim() } : {}),
          prompts,
          engines: selectedOnline,
        },
        idempotencyKey,
      );
      if (seq !== contextSeqRef.current) return;
      feedback.notifySuccess('监测任务已提交，正在后台依次采集各引擎回答');
      setRunName('');
      setActiveRunState({
        id: created.id,
        contextKey: `${activeBrandId}::${activeMarket}::${activeProductLineId ?? ''}`,
      });
      setActiveRunDetail(created);
      syncUrlParams({ tab: 'runs', runId: created.id });
      invalidateFreshness('visibility-runs');
      invalidateFreshness('points');
      void refreshWallet?.();
      void loadRuns(
        activeBrandId,
        activeMarket,
        seq,
        { page: 1, status: statusFilter, keyword: keywordFilter },
        true,
        activeProductLineId,
      );
    } catch (err) {
      if (seq !== contextSeqRef.current) return;
      const msg = extractErrorMessage(err, '发起监测任务失败');
      setSubmitError(msg);
      feedback.notifyError(msg);
    } finally {
      if (seq === contextSeqRef.current) {
        setSubmitting(false);
      }
    }
  };

  const executeRunTransition = async (
    run: VisibilityRunRecord,
    action: (
      brandId: string,
      runId: string,
      market: GeoMarket,
    ) => Promise<VisibilityRunDetailRecord>,
    successMsg: string,
    errorFallback: string,
    refreshBilling = false,
  ) => {
    if (!activeBrandId || readOnly) return;
    setActionLoadingRunId(run.id);
    const seq = contextSeqRef.current;
    try {
      const updated = await action(activeBrandId, run.id, activeMarket);
      if (seq !== contextSeqRef.current) return;
      if (activeRunId === run.id) setActiveRunDetail(updated);
      feedback.notifySuccess(successMsg);
      if (refreshBilling) {
        invalidateFreshness('visibility-runs');
        invalidateFreshness('points');
        void refreshWallet?.();
      }
      void loadRuns(
        activeBrandId,
        activeMarket,
        seq,
        { page: runsPage, status: statusFilter, keyword: keywordFilter },
        true,
        activeProductLineId,
      );
    } catch (err) {
      if (seq !== contextSeqRef.current) return;
      feedback.notifyError(extractErrorMessage(err, errorFallback));
    } finally {
      if (seq === contextSeqRef.current) {
        setActionLoadingRunId(null);
      }
    }
  };

  const handlePauseRun = (run: VisibilityRunRecord) =>
    executeRunTransition(run, pauseVisibilityRun, '已暂停监测任务', '暂停监测任务失败');

  const handleResumeRun = (run: VisibilityRunRecord) =>
    executeRunTransition(run, resumeVisibilityRun, '已恢复监测任务运行', '恢复监测任务失败');

  const handleRetryRun = async (run: VisibilityRunRecord, input?: VisibilityRunRetryInput) => {
    if (!activeBrandId || readOnly || actionLoadingRunId) return;
    setActionLoadingRunId(run.id);
    const seq = contextSeqRef.current;
    try {
      const idempotencyKey = createVisibilityIdempotencyKey();
      const updated = await retryVisibilityRun(activeBrandId, run.id, activeMarket, input, {
        idempotencyKey,
      });
      if (seq !== contextSeqRef.current) return;
      feedback.notifySuccess(
        input?.observationIds?.length === 1 ? '已提交单条失败观测重试' : '已提交失败观测重试',
      );
      activeRunIdRef.current = updated.id;
      setActiveRunState({ id: updated.id, contextKey: currentContextKey });
      setActiveRunDetail(updated);
      setRunDetailError(null);
      invalidateFreshness('visibility-runs', 'points');
      void refreshWallet?.();
      void loadRuns(
        activeBrandId,
        activeMarket,
        seq,
        { page: runsPage, status: statusFilter, keyword: keywordFilter },
        true,
        activeProductLineId,
      );
    } catch (err) {
      if (seq !== contextSeqRef.current) return;
      feedback.notifyError(extractErrorMessage(err, '重试失败观测失败'));
    } finally {
      if (seq === contextSeqRef.current) {
        setActionLoadingRunId(null);
      }
    }
  };

  const handleCancelRun = (run: VisibilityRunRecord) => {
    if (!activeBrandId || readOnly) return;
    const title = sanitizeEntityTitleSegment(run.name, '监测任务');
    feedback.confirm({
      title: '确认终止监测任务？',
      content: `终止「${title}」后，尚未执行的监测项将被跳过，对应冻结点数会自动退还。`,
      okText: '确认终止',
      okButtonProps: { danger: true },
      onOk: () =>
        executeRunTransition(run, cancelVisibilityRun, '监测任务已终止', '终止监测任务失败', true),
    });
  };

  const handleDeleteRun = (run: VisibilityRunRecord) => {
    if (!activeBrandId || readOnly) return;
    const title = sanitizeEntityTitleSegment(run.name, '监测任务');
    feedback.confirm({
      title: '确认删除该监测记录？',
      content: `删除「${title}」后，该任务下的回答与引用记录将同步移除且不可恢复。`,
      okText: '确认删除',
      okButtonProps: { danger: true },
      onOk: async () => {
        setActionLoadingRunId(run.id);
        const seq = contextSeqRef.current;
        try {
          await deleteVisibilityRun(activeBrandId, run.id, activeMarket);
          if (seq !== contextSeqRef.current) return;
          feedback.notifySuccess('监测任务已删除');
          if (activeRunId === run.id) {
            setActiveRunState(null);
            setTargetObservationState(null);
            setActiveRunDetail(null);
            syncUrlParams({ runId: null, observationId: null });
          }
          void loadRuns(
            activeBrandId,
            activeMarket,
            seq,
            { page: runsPage, status: statusFilter, keyword: keywordFilter },
            false,
            activeProductLineId,
          );
          onRunDeleted(seq);
        } catch (err) {
          if (seq !== contextSeqRef.current) return;
          feedback.notifyError(extractErrorMessage(err, '删除监测任务失败'));
        } finally {
          if (seq === contextSeqRef.current) {
            setActionLoadingRunId(null);
          }
        }
      },
    });
  };

  return {
    runName,
    setRunName,
    promptsText,
    setPromptsText,
    submitting,
    submitError,
    runs,
    runsTotal,
    runsPage,
    runsPageSize,
    runsLoading,
    runsError,
    statusFilter,
    keywordFilter,
    activeRunId,
    setActiveRunState,
    targetObservationId,
    activeRunDetail,
    runDetailLoading,
    runDetailError,
    actionLoadingRunId,
    obsEngineFilter,
    setObsEngineFilter,
    obsMentionFilter,
    setObsMentionFilter,
    obsSentimentFilter,
    setObsSentimentFilter,
    abortRuns,
    abortRunDetail,
    clearRunDetail,
    resetRuns,
    stopRunsLoading,
    loadRuns,
    loadRunDetail,
    handleRunsFilterChange,
    handleSelectRun,
    handleSelectObservation,
    selectRunAndObservation,
    resetObsFilters,
    handleSubmitRun,
    handlePauseRun,
    handleResumeRun,
    handleRetryRun,
    handleCancelRun,
    handleDeleteRun,
  };
}
