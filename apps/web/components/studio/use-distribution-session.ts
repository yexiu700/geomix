'use client';

import {
  GLOBAL_SUPPORTED_LOCALES,
  buildRecommendedChannelsForMarket,
  evaluateDistributionPreflight,
  type ChannelConnectionDto,
  type DistributionPreflightResult,
  type GeoArticleRecord,
  type GeoBriefChannelRecommendation,
  type GeoBriefRecord,
  type GeoEvaluationResult,
  type GeoMarket,
  type SupportedLocale,
} from '@geomix/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getBrief } from '../../lib/briefs';
import {
  getDistributionVariantJob,
  listArticleDistributions,
  listChannelConnections,
  listDistributionVariantJobs,
  runArticlePreflight,
  type ArticleDistributionTaskItem,
  type GeoVariantJobDto,
} from '../../lib/distribution';
import { listExtensionTokens } from '../../lib/extension';
import { invalidateFreshness, useTabFreshness } from '../../lib/tab-freshness';
import { useTaskPolling } from '../../lib/use-task-polling';
import type { UxFeedbackApi } from '../crud/ux-feedback';
import {
  DEFAULT_GEO_VARIANT_UNIT_PRICE,
  buildDraftFromTask,
  buildSelectableTargetOptions,
  fetchLiveGeoVariantUnitPrice,
  formatDrawerError,
  type DistributionPrimaryStage,
  type GeneratedPrShareInfo,
  type VariantDraftState,
} from './studio-distribution-helpers';

export interface UseDistributionSessionOptions {
  open: boolean;
  brandId: string | null;
  brandMarketId: string | null;
  market: GeoMarket;
  contextEpoch: number;
  article: GeoArticleRecord | null;
  draftTitle: string;
  draftMarkdown: string;
  brandNames?: readonly string[];
  matchedFactCount?: number;
  evaluation?: GeoEvaluationResult | null;
  linkedBrief?: GeoBriefRecord | null;
  supportedLocales?: readonly SupportedLocale[];
  defaultTargetLocale?: SupportedLocale | null;
  readOnly: boolean;
  feedback: UxFeedbackApi;
  onRefreshWallet?: () => Promise<void> | void;
  onPublishRecordsSynced?: (articleId: string) => Promise<void> | void;
}

export function useDistributionSession({
  open,
  brandId,
  brandMarketId,
  market,
  contextEpoch,
  article,
  draftTitle,
  draftMarkdown,
  brandNames,
  matchedFactCount,
  evaluation,
  linkedBrief,
  supportedLocales,
  defaultTargetLocale,
  readOnly,
  feedback,
  onRefreshWallet,
  onPublishRecordsSynced,
}: UseDistributionSessionOptions) {
  const articleMatchesContext = Boolean(
    article && article.market === market && (!brandId || article.brandId === brandId),
  );

  const effectiveSupportedLocales = useMemo<SupportedLocale[]>(() => {
    if (market !== 'GLOBAL') return ['zh-CN'];
    const raw = supportedLocales ?? [];
    const valid = raw.filter((code) =>
      (GLOBAL_SUPPORTED_LOCALES as readonly string[]).includes(code),
    );
    return valid.length > 0 ? [...new Set(valid)] : ['en-US'];
  }, [market, supportedLocales]);

  const showVariantLocaleSelector = market === 'GLOBAL' && effectiveSupportedLocales.length > 1;
  const effectiveArticleLocale: SupportedLocale | undefined =
    market === 'CN'
      ? 'zh-CN'
      : article?.targetLocale &&
          (GLOBAL_SUPPORTED_LOCALES as readonly string[]).includes(article.targetLocale)
        ? article.targetLocale
        : defaultTargetLocale &&
            (GLOBAL_SUPPORTED_LOCALES as readonly string[]).includes(defaultTargetLocale)
          ? defaultTargetLocale
          : undefined;

  // Core drawer data
  const [hydrating, setHydrating] = useState(false);
  const [drawerError, setDrawerError] = useState<string | null>(null);
  const [preflight, setPreflight] = useState<DistributionPreflightResult | null>(null);
  const [preflightLoading, setPreflightLoading] = useState(false);
  const [connections, setConnections] = useState<ChannelConnectionDto[]>([]);
  const [tasks, setTasks] = useState<ArticleDistributionTaskItem[]>([]);
  const [hydratedBrief, setHydratedBrief] = useState<GeoBriefRecord | null>(null);
  const [unitPrice, setUnitPrice] = useState<number>(DEFAULT_GEO_VARIANT_UNIT_PRICE);

  // Interactive workbench state
  const [selectedTargetKeys, setSelectedTargetKeys] = useState<string[]>([]);
  const [variantTargetLocale, setVariantTargetLocale] = useState<SupportedLocale | undefined>(() =>
    article?.targetLocale && effectiveSupportedLocales.includes(article.targetLocale)
      ? article.targetLocale
      : defaultTargetLocale && effectiveSupportedLocales.includes(defaultTargetLocale)
        ? defaultTargetLocale
        : effectiveSupportedLocales[0],
  );
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [ackWarnings, setAckWarnings] = useState(false);
  const [pointsConfirmOpen, setPointsConfirmOpen] = useState(false);
  const [inlineBindModalOpen, setInlineBindModalOpen] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [activeVariantJob, setActiveVariantJob] = useState<GeoVariantJobDto | null>(null);
  const [savingTaskId, setSavingTaskId] = useState<string | null>(null);
  const [publishingTaskId, setPublishingTaskId] = useState<string | null>(null);
  const [publishBlockedNoticeByTask, setPublishBlockedNoticeByTask] = useState<
    Record<string, string>
  >({});
  const [prActionTaskId, setPrActionTaskId] = useState<string | null>(null);
  const [quickRegisteringTaskId, setQuickRegisteringTaskId] = useState<string | null>(null);

  const [variantDrafts, setVariantDrafts] = useState<Record<string, VariantDraftState>>({});
  const [generatedPrShareByTask, setGeneratedPrShareByTask] = useState<
    Record<string, GeneratedPrShareInfo>
  >({});
  const [quickRegisterUrls, setQuickRegisterUrls] = useState<Record<string, string>>({});
  const [checkedChecklistByTask, setCheckedChecklistByTask] = useState<Record<string, string[]>>(
    {},
  );
  const [hasPairedExtension, setHasPairedExtension] = useState(false);
  const [showUnpairedL2, setShowUnpairedL2] = useState(false);
  const [expandedEngDetailsByTask, setExpandedEngDetailsByTask] = useState<Record<string, boolean>>(
    {},
  );

  const hasPreflightBlocker = Boolean(preflight && !preflight.ok && !ackWarnings);
  const primaryStage: DistributionPrimaryStage = hasPreflightBlocker
    ? 'preflight'
    : tasks.length === 0
      ? 'generate'
      : 'task';

  const skipNextSelfConnectionsRefreshRef = useRef(false);
  const sessionSeqRef = useRef(0);
  const pollMutationEpochRef = useRef(0);
  const hydrateCtrlRef = useRef<AbortController | null>(null);
  const actionCtrlRef = useRef<AbortController | null>(null);
  const taskActionCtrlsRef = useRef<Set<AbortController>>(new Set());
  const pollCtrlRef = useRef<AbortController | null>(null);
  const variantJobPollCtrlRef = useRef<AbortController | null>(null);
  const lastVariantJobDoneCountRef = useRef(0);
  const notifiedVariantJobIdsRef = useRef<Set<string>>(new Set());
  const prevPublishingIdsRef = useRef<Set<string>>(new Set());
  const generatingRef = useRef(false);
  const pendingVariantIdemKeyRef = useRef<string | null>(null);
  const publishingTasksRef = useRef<Set<string>>(new Set());
  const prActionTasksRef = useRef<Set<string>>(new Set());
  const savingTasksRef = useRef<Set<string>>(new Set());
  const quickRegisteringTasksRef = useRef<Set<string>>(new Set());

  const abortAllTaskActions = useCallback(() => {
    for (const ctrl of taskActionCtrlsRef.current) {
      ctrl.abort();
    }
    taskActionCtrlsRef.current.clear();
  }, []);

  const bumpPollEpoch = useCallback(() => {
    pollMutationEpochRef.current += 1;
    pollCtrlRef.current?.abort();
    pollCtrlRef.current = null;
  }, []);

  const resetAllDrawerState = useCallback(() => {
    hydrateCtrlRef.current?.abort();
    hydrateCtrlRef.current = null;
    actionCtrlRef.current?.abort();
    actionCtrlRef.current = null;
    variantJobPollCtrlRef.current?.abort();
    variantJobPollCtrlRef.current = null;
    abortAllTaskActions();
    bumpPollEpoch();
    sessionSeqRef.current += 1;
    prevPublishingIdsRef.current.clear();
    lastVariantJobDoneCountRef.current = 0;
    notifiedVariantJobIdsRef.current.clear();
    generatingRef.current = false;
    pendingVariantIdemKeyRef.current = null;
    publishingTasksRef.current.clear();
    prActionTasksRef.current.clear();
    savingTasksRef.current.clear();
    quickRegisteringTasksRef.current.clear();

    setHydrating(false);
    setDrawerError(null);
    setPreflight(null);
    setPreflightLoading(false);
    setConnections([]);
    setTasks([]);
    setHydratedBrief(null);
    setUnitPrice(DEFAULT_GEO_VARIANT_UNIT_PRICE);
    setSelectedTargetKeys([]);
    setActiveTaskId(null);
    setAckWarnings(false);
    setPointsConfirmOpen(false);
    setInlineBindModalOpen(false);
    setGenerating(false);
    setActiveVariantJob(null);
    setSavingTaskId(null);
    setPublishingTaskId(null);
    setPublishBlockedNoticeByTask({});
    setPrActionTaskId(null);
    setQuickRegisteringTaskId(null);
    setVariantDrafts({});
    setGeneratedPrShareByTask({});
    setQuickRegisterUrls({});
    setCheckedChecklistByTask({});
    setHasPairedExtension(false);
    setShowUnpairedL2(false);
    setExpandedEngDetailsByTask({});
  }, [abortAllTaskActions, bumpPollEpoch]);

  const syncTasksState = useCallback((nextTasks: ArticleDistributionTaskItem[]) => {
    setTasks(nextTasks);
    setVariantDrafts((prev) => {
      const next: Record<string, VariantDraftState> = {};
      for (const t of nextTasks) {
        next[t.id] = prev[t.id] ?? buildDraftFromTask(t);
      }
      return next;
    });
    setActiveTaskId((prev) => {
      if (prev && nextTasks.some((t) => t.id === prev)) return prev;
      return nextTasks[0]?.id ?? null;
    });
  }, []);

  const finalizeVariantJob = useCallback(
    async (job: GeoVariantJobDto, articleId: string, seq: number, signal?: AbortSignal) => {
      if (notifiedVariantJobIdsRef.current.has(job.id)) return;
      notifiedVariantJobIdsRef.current.add(job.id);
      lastVariantJobDoneCountRef.current = job.doneCount;

      try {
        const refreshed = await listArticleDistributions(articleId, {
          storage: window.sessionStorage,
          signal,
        });
        if (signal?.aborted || seq !== sessionSeqRef.current) return;
        bumpPollEpoch();
        syncTasksState(refreshed.items);
        if (job.taskIds[0]) {
          setActiveTaskId(job.taskIds[0]);
        }
      } catch {
        // Non-blocking fallback; user can still inspect existing list
      }

      if (signal?.aborted || seq !== sessionSeqRef.current) return;

      invalidateFreshness('distributions', 'points');
      void onRefreshWallet?.();

      const failCount = job.failCount || job.failures.length;
      if (job.status === 'FAILED' || (job.doneCount === 0 && failCount > 0)) {
        const refundNote = job.refundedPoints > 0 ? `（已自动退还 ${job.refundedPoints} 点）` : '';
        feedback.notifyError(job.lastError || `生成渠道变体失败${refundNote}`);
      } else if (failCount > 0) {
        feedback.notifyWarning(
          `已生成 ${job.doneCount} 个渠道变体，${failCount} 个失败${job.refundedPoints > 0 ? `（已自动退还 ${job.refundedPoints} 点）` : ''}`,
        );
      } else {
        feedback.notifySuccess(`已成功生成 ${job.doneCount} 个渠道变体`);
      }
    },
    [bumpPollEpoch, feedback, onRefreshWallet, syncTasksState],
  );

  const buildLocalPreflightFallback = useCallback((): DistributionPreflightResult | null => {
    if (!article) return null;
    return evaluateDistributionPreflight({
      market,
      targetLocale: effectiveArticleLocale,
      title: draftTitle || article.title,
      contentMarkdown: draftMarkdown || article.contentMarkdown,
      brandNames,
      complianceFlags: article.complianceFlags,
      geoScore: evaluation?.geoScore ?? article.geoScore,
      matchedFactCount,
    });
  }, [
    article,
    brandNames,
    draftMarkdown,
    draftTitle,
    effectiveArticleLocale,
    evaluation?.geoScore,
    market,
    matchedFactCount,
  ]);

  const reloadConnections = useCallback(async () => {
    if (!open || !articleMatchesContext || !brandId || !brandMarketId) return;
    const seq = sessionSeqRef.current;
    const ctrl = new AbortController();
    taskActionCtrlsRef.current.add(ctrl);
    try {
      const res = await listChannelConnections(brandId, market, {
        storage: window.sessionStorage,
        signal: ctrl.signal,
      });
      if (ctrl.signal.aborted || seq !== sessionSeqRef.current) return;
      setConnections(res.items);
    } catch {
      // Non-blocking silent refresh
    } finally {
      taskActionCtrlsRef.current.delete(ctrl);
    }
  }, [articleMatchesContext, brandId, brandMarketId, market, open]);

  // Ensure unmount always invalidates active session and aborts all in-flight work
  useEffect(() => {
    const publishingTasks = publishingTasksRef.current;
    const prActionTasks = prActionTasksRef.current;
    const savingTasks = savingTasksRef.current;
    const quickRegisteringTasks = quickRegisteringTasksRef.current;
    return () => {
      sessionSeqRef.current += 1;
      generatingRef.current = false;
      pendingVariantIdemKeyRef.current = null;
      publishingTasks.clear();
      prActionTasks.clear();
      savingTasks.clear();
      quickRegisteringTasks.clear();
      hydrateCtrlRef.current?.abort();
      hydrateCtrlRef.current = null;
      actionCtrlRef.current?.abort();
      actionCtrlRef.current = null;
      variantJobPollCtrlRef.current?.abort();
      variantJobPollCtrlRef.current = null;
      abortAllTaskActions();
      bumpPollEpoch();
    };
  }, [abortAllTaskActions, bumpPollEpoch]);

  // Full reset whenever context or article changes, or drawer closes
  useEffect(() => {
    if (
      !open ||
      !article ||
      article.market !== market ||
      (brandId && article.brandId !== brandId)
    ) {
      resetAllDrawerState();
      return undefined;
    }

    resetAllDrawerState();
    const seq = sessionSeqRef.current;
    const ctrl = new AbortController();
    hydrateCtrlRef.current = ctrl;
    setHydrating(true);
    setPreflightLoading(true);

    const effectiveTitle = draftTitle || article.title;
    const effectiveMarkdown = draftMarkdown || article.contentMarkdown;
    const reqOpts = { storage: window.sessionStorage, signal: ctrl.signal };

    setVariantTargetLocale(
      article.targetLocale && effectiveSupportedLocales.includes(article.targetLocale)
        ? article.targetLocale
        : defaultTargetLocale && effectiveSupportedLocales.includes(defaultTargetLocale)
          ? defaultTargetLocale
          : effectiveSupportedLocales[0],
    );

    const preflightPromise = readOnly
      ? Promise.resolve(buildLocalPreflightFallback())
      : runArticlePreflight(
          article.id,
          {
            title: effectiveTitle,
            contentMarkdown: effectiveMarkdown,
            ...(effectiveArticleLocale ? { targetLocale: effectiveArticleLocale } : {}),
          },
          reqOpts,
        ).catch(() => buildLocalPreflightFallback());

    const distributionsPromise = listArticleDistributions(article.id, reqOpts);

    const variantJobsPromise = listDistributionVariantJobs(article.id, reqOpts).catch(() => ({
      items: [] as GeoVariantJobDto[],
    }));

    const connectionsPromise =
      brandId && brandMarketId
        ? listChannelConnections(brandId, market, reqOpts)
        : Promise.resolve({ items: [] as ChannelConnectionDto[] });

    const briefPromise =
      article.briefId && linkedBrief?.id !== article.briefId
        ? getBrief(article.briefId, reqOpts).catch(() => null)
        : Promise.resolve(null);

    const pricingPromise = readOnly
      ? Promise.resolve(DEFAULT_GEO_VARIANT_UNIT_PRICE)
      : fetchLiveGeoVariantUnitPrice();

    const extTokensPromise =
      market === 'CN'
        ? listExtensionTokens(reqOpts).catch(() => ({ items: [] }))
        : Promise.resolve({ items: [] });

    void Promise.allSettled([
      preflightPromise,
      distributionsPromise,
      connectionsPromise,
      briefPromise,
      pricingPromise,
      variantJobsPromise,
      extTokensPromise,
    ]).then(([preflightRes, distRes, connRes, briefRes, priceRes, jobsRes, extRes]) => {
      if (ctrl.signal.aborted || seq !== sessionSeqRef.current) return;

      if (preflightRes.status === 'fulfilled' && preflightRes.value) {
        setPreflight(preflightRes.value);
      } else {
        setPreflight(buildLocalPreflightFallback());
      }
      setPreflightLoading(false);

      if (distRes.status === 'fulfilled') {
        bumpPollEpoch();
        syncTasksState(distRes.value.items);
        prevPublishingIdsRef.current = new Set(
          distRes.value.items.filter((t) => t.status === 'PUBLISHING').map((t) => t.id),
        );
      } else {
        setDrawerError(formatDrawerError(distRes.reason, '加载已有渠道变体失败'));
      }

      if (connRes.status === 'fulfilled') {
        setConnections(connRes.value.items);
      }

      if (briefRes.status === 'fulfilled' && briefRes.value) {
        setHydratedBrief(briefRes.value);
      }

      if (priceRes.status === 'fulfilled' && typeof priceRes.value === 'number') {
        setUnitPrice(priceRes.value);
      }

      if (jobsRes.status === 'fulfilled') {
        const runningJob = jobsRes.value.items.find(
          (j) => j.status === 'QUEUED' || j.status === 'RUNNING',
        );
        if (runningJob) {
          lastVariantJobDoneCountRef.current = runningJob.doneCount;
          setActiveVariantJob(runningJob);
        }
      }

      if (extRes.status === 'fulfilled') {
        setHasPairedExtension(extRes.value.items.some((t) => !t.revokedAt));
      }

      setHydrating(false);
    });

    return () => {
      sessionSeqRef.current += 1;
      ctrl.abort();
      actionCtrlRef.current?.abort();
      actionCtrlRef.current = null;
      variantJobPollCtrlRef.current?.abort();
      variantJobPollCtrlRef.current = null;
      abortAllTaskActions();
      bumpPollEpoch();
    };
    // Hydrate strictly when drawer opens or article/context identity changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    open,
    brandId,
    brandMarketId,
    market,
    contextEpoch,
    article?.id,
    article?.market,
    article?.brandId,
  ]);

  useTabFreshness({
    active: open && articleMatchesContext && Boolean(brandId && brandMarketId),
    domains: ['channel-connections'],
    refreshOnActivate: false,
    onRefresh: () => {
      if (skipNextSelfConnectionsRefreshRef.current) {
        skipNextSelfConnectionsRefreshRef.current = false;
        return;
      }
      void reloadConnections();
    },
  });

  // Poll active async variant generation job via useTaskPolling (NEVER raw setInterval)
  const isVariantJobRunning = Boolean(
    activeVariantJob &&
    (activeVariantJob.status === 'QUEUED' || activeVariantJob.status === 'RUNNING'),
  );

  useTaskPolling({
    enabled: open && articleMatchesContext && Boolean(article?.id) && isVariantJobRunning,
    active: open && articleMatchesContext,
    intervalMs: 1_500,
    onPoll: async () => {
      if (!article || !activeVariantJob) return;
      const seq = sessionSeqRef.current;
      variantJobPollCtrlRef.current?.abort();
      const pollCtrl = new AbortController();
      variantJobPollCtrlRef.current = pollCtrl;
      try {
        const latest = await getDistributionVariantJob(article.id, activeVariantJob.id, {
          storage: window.sessionStorage,
          signal: pollCtrl.signal,
        });
        if (pollCtrl.signal.aborted || seq !== sessionSeqRef.current) return;

        setActiveVariantJob(latest);
        const stillRunning = latest.status === 'QUEUED' || latest.status === 'RUNNING';
        if (stillRunning) {
          if (latest.doneCount > lastVariantJobDoneCountRef.current) {
            lastVariantJobDoneCountRef.current = latest.doneCount;
            try {
              const refreshed = await listArticleDistributions(article.id, {
                storage: window.sessionStorage,
                signal: pollCtrl.signal,
              });
              if (!pollCtrl.signal.aborted && seq === sessionSeqRef.current) {
                bumpPollEpoch();
                syncTasksState(refreshed.items);
              }
            } catch {
              // Silent retry on next poll tick
            }
          }
          return;
        }

        await finalizeVariantJob(latest, article.id, seq, pollCtrl.signal);
      } catch {
        // Silent retry on next polling tick
      } finally {
        if (variantJobPollCtrlRef.current === pollCtrl) {
          variantJobPollCtrlRef.current = null;
        }
      }
    },
  });

  // Poll PUBLISHING tasks via useTaskPolling (NEVER raw setInterval)
  const hasPublishingTask = useMemo(
    () => tasks.some((item) => item.status === 'PUBLISHING'),
    [tasks],
  );

  useTaskPolling({
    enabled: open && articleMatchesContext && Boolean(article?.id) && hasPublishingTask,
    active: open && articleMatchesContext,
    intervalMs: 2_500,
    onPoll: async () => {
      if (!article) return;
      const seq = sessionSeqRef.current;
      const pollEpoch = pollMutationEpochRef.current;
      pollCtrlRef.current?.abort();
      const pollCtrl = new AbortController();
      pollCtrlRef.current = pollCtrl;
      try {
        const res = await listArticleDistributions(article.id, {
          storage: window.sessionStorage,
          signal: pollCtrl.signal,
        });
        if (
          pollCtrl.signal.aborted ||
          seq !== sessionSeqRef.current ||
          pollEpoch !== pollMutationEpochRef.current
        ) {
          return;
        }

        const prevPublishing = prevPublishingIdsRef.current;
        let publishedJustCompleted = false;
        let draftPushCompleted = false;
        const failedMessages: string[] = [];

        for (const item of res.items) {
          if (prevPublishing.has(item.id) && item.status !== 'PUBLISHING') {
            if (item.status === 'PUBLISHED') {
              publishedJustCompleted = true;
            } else if (item.status === 'DRAFT_PUSHED') {
              draftPushCompleted = true;
            } else if (item.status === 'FAILED') {
              failedMessages.push(item.lastError || `「${item.channelLabel}」推送失败`);
            }
          }
        }

        prevPublishingIdsRef.current = new Set(
          res.items.filter((t) => t.status === 'PUBLISHING').map((t) => t.id),
        );
        syncTasksState(res.items);

        if (publishedJustCompleted) {
          feedback.notifySuccess('已上线发布，已自动同步至发布记录并开启定时复测');
          invalidateFreshness('publish-records', 'distributions', 'articles');
          void onPublishRecordsSynced?.(article.id);
          void onRefreshWallet?.();
        }
        if (draftPushCompleted) {
          feedback.notifySuccess('草稿已推送至目标站点后台，可点击管理页链接审核上线');
          if (!publishedJustCompleted) {
            invalidateFreshness('distributions');
          }
        }
        if (failedMessages.length > 0) {
          for (const msg of failedMessages) {
            feedback.notifyError(msg);
          }
          if (!publishedJustCompleted && !draftPushCompleted) {
            invalidateFreshness('distributions');
          }
        }
      } catch {
        // Silent retry on next polling tick
      } finally {
        if (pollCtrlRef.current === pollCtrl) {
          pollCtrlRef.current = null;
        }
      }
    },
  });

  const effectiveRecommendedChannels = useMemo<readonly GeoBriefChannelRecommendation[]>(() => {
    if (hydratedBrief?.recommendedChannels && hydratedBrief.recommendedChannels.length > 0) {
      return hydratedBrief.recommendedChannels;
    }
    if (linkedBrief?.recommendedChannels && linkedBrief.recommendedChannels.length > 0) {
      return linkedBrief.recommendedChannels;
    }
    if (evaluation?.recommendedChannels && evaluation.recommendedChannels.length > 0) {
      return evaluation.recommendedChannels;
    }
    return buildRecommendedChannelsForMarket(market);
  }, [
    evaluation?.recommendedChannels,
    hydratedBrief?.recommendedChannels,
    linkedBrief?.recommendedChannels,
    market,
  ]);

  const disabledConnectionsCount = useMemo(
    () => connections.filter((conn) => conn.status === 'DISABLED').length,
    [connections],
  );

  const targetOptions = useMemo(
    () => buildSelectableTargetOptions(connections, effectiveRecommendedChannels, market),
    [connections, effectiveRecommendedChannels, market],
  );

  const selectedTargets = useMemo(
    () => targetOptions.filter((opt) => selectedTargetKeys.includes(opt.key)),
    [selectedTargetKeys, targetOptions],
  );

  const toggleTargetKey = (key: string) => {
    pendingVariantIdemKeyRef.current = null;
    setSelectedTargetKeys((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key],
    );
  };

  return {
    articleMatchesContext,
    effectiveSupportedLocales,
    showVariantLocaleSelector,
    effectiveArticleLocale,
    hydrating,
    drawerError,
    setDrawerError,
    preflight,
    setPreflight,
    preflightLoading,
    setPreflightLoading,
    connections,
    setConnections,
    tasks,
    setTasks,
    unitPrice,
    setUnitPrice,
    selectedTargetKeys,
    setSelectedTargetKeys,
    variantTargetLocale,
    setVariantTargetLocale,
    activeTaskId,
    setActiveTaskId,
    ackWarnings,
    setAckWarnings,
    pointsConfirmOpen,
    setPointsConfirmOpen,
    inlineBindModalOpen,
    setInlineBindModalOpen,
    generating,
    setGenerating,
    activeVariantJob,
    setActiveVariantJob,
    isVariantJobRunning,
    savingTaskId,
    setSavingTaskId,
    publishingTaskId,
    setPublishingTaskId,
    publishBlockedNoticeByTask,
    setPublishBlockedNoticeByTask,
    prActionTaskId,
    setPrActionTaskId,
    quickRegisteringTaskId,
    setQuickRegisteringTaskId,
    variantDrafts,
    setVariantDrafts,
    generatedPrShareByTask,
    setGeneratedPrShareByTask,
    quickRegisterUrls,
    setQuickRegisterUrls,
    checkedChecklistByTask,
    setCheckedChecklistByTask,
    hasPairedExtension,
    showUnpairedL2,
    setShowUnpairedL2,
    expandedEngDetailsByTask,
    setExpandedEngDetailsByTask,
    primaryStage,
    disabledConnectionsCount,
    targetOptions,
    selectedTargets,
    toggleTargetKey,
    skipNextSelfConnectionsRefreshRef,
    sessionSeqRef,
    actionCtrlRef,
    taskActionCtrlsRef,
    lastVariantJobDoneCountRef,
    prevPublishingIdsRef,
    generatingRef,
    pendingVariantIdemKeyRef,
    publishingTasksRef,
    prActionTasksRef,
    savingTasksRef,
    quickRegisteringTasksRef,
    bumpPollEpoch,
    finalizeVariantJob,
    buildLocalPreflightFallback,
  };
}

export type DistributionSession = ReturnType<typeof useDistributionSession>;
