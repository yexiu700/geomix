'use client';

import {
  GEO_MARKET_LABELS,
  GEO_WRITE_DEFAULT_UNIT_POINTS,
  type BrandFactRecord,
  type BrandMediaAssetRecord,
  type GeoArticleRecord,
  type GeoArticleStatus,
  type GeoBatchJobRecord,
  type GeoBriefRecord,
  type GeoLengthPreset,
  type GeoMarket,
  type PreflightItemCode,
  type PromptPreferenceRecord,
  type SupportedLocale,
} from '@geomix/shared';
import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { getBrandFacts, listBrandMedia } from '../../lib/brands';
import { fetchBriefs, getBrief } from '../../lib/briefs';
import {
  createBatchJob,
  createStudioIdempotencyKey,
  fetchArticles,
  fetchBatchJobs,
  getArticle,
  getBatchJob,
  getPromptPreferences,
  savePromptPreferences,
} from '../../lib/studio';
import { invalidateFreshness, useTabFreshness } from '../../lib/tab-freshness';
import { useTaskPolling } from '../../lib/use-task-polling';
import type { UxFeedbackApi } from '../crud/ux-feedback';
import {
  EMPTY_PREF,
  formatStudioError,
  notifyInvalidDeepLinkArticle,
  readStudioUrlParams,
  replaceStudioUrlParam,
  resolveFetchedDeepLinkArticle,
} from './studio-workspace-helpers';

export interface UseStudioWorkspaceDataOptions {
  activeBrandId: string | null;
  activeBrandMarketId: string | null;
  activeMarket: GeoMarket;
  activeProductLineId: string | null;
  contextEpoch: number;
  urlSearch?: string;
  readOnly: boolean;
  streaming: boolean;
  showLocaleSelector: boolean;
  targetLocale: SupportedLocale;
  lengthPreset?: GeoLengthPreset;
  contextSeqRef: MutableRefObject<number>;
  activeArticleIdRef: MutableRefObject<string | null>;
  articlesRef: MutableRefObject<GeoArticleRecord[]>;
  pendingFixLocatorRef: MutableRefObject<{
    articleId: string;
    code?: PreflightItemCode;
    locateTerm?: string;
  } | null>;
  brandFactsRef: MutableRefObject<BrandFactRecord[]>;
  brandFactsLoadedRef: MutableRefObject<boolean>;
  brandFactsPromiseRef: MutableRefObject<{
    seq: number;
    promise: Promise<BrandFactRecord[] | null>;
  } | null>;
  skipNextSelfWorkspaceRefreshRef: MutableRefObject<boolean>;
  feedback: UxFeedbackApi;
  refreshWallet?: () => Promise<void> | void;
  setBriefs: Dispatch<SetStateAction<GeoBriefRecord[]>>;
  setArticles: Dispatch<SetStateAction<GeoArticleRecord[]>>;
  setBrandFacts: Dispatch<SetStateAction<BrandFactRecord[]>>;
  setBrandMedia: Dispatch<SetStateAction<BrandMediaAssetRecord[]>>;
  setBrandMediaLoading: Dispatch<SetStateAction<boolean>>;
  setActiveArticle: Dispatch<SetStateAction<GeoArticleRecord | null>>;
  setDraftTitle: Dispatch<SetStateAction<string>>;
  setDraftMarkdown: Dispatch<SetStateAction<string>>;
  applyBriefToPrewrite: (brief: GeoBriefRecord) => void;
  applyArticleToCanvas: (article: GeoArticleRecord) => void;
  resetActiveArticleContext: (nextArticleId: string | null) => void;
  onContextSwitchReset: () => void;
  onContextSwitchCleanup: () => void;
}

export function useStudioWorkspaceData({
  activeBrandId,
  activeBrandMarketId,
  activeMarket,
  activeProductLineId,
  contextEpoch,
  urlSearch,
  readOnly,
  streaming,
  showLocaleSelector,
  targetLocale,
  lengthPreset = 'STANDARD',
  contextSeqRef,
  activeArticleIdRef,
  articlesRef,
  pendingFixLocatorRef,
  brandFactsRef,
  brandFactsLoadedRef,
  brandFactsPromiseRef,
  skipNextSelfWorkspaceRefreshRef,
  feedback,
  refreshWallet,
  setBriefs,
  setArticles,
  setBrandFacts,
  setBrandMedia,
  setBrandMediaLoading,
  setActiveArticle,
  setDraftTitle,
  setDraftMarkdown,
  applyBriefToPrewrite,
  applyArticleToCanvas,
  resetActiveArticleContext,
  onContextSwitchReset,
  onContextSwitchCleanup,
}: UseStudioWorkspaceDataOptions) {
  const [briefsLoading, setBriefsLoading] = useState(false);
  const [briefStatusFilter, setBriefStatusFilter] = useState<'OPEN' | 'DONE'>('OPEN');
  const [selectedBriefIds, setSelectedBriefIds] = useState<string[]>([]);
  const [articlesLoading, setArticlesLoading] = useState(false);
  const [articleStatusFilter, setArticleStatusFilter] = useState<GeoArticleStatus | ''>('');
  const [articleTagFilter, setArticleTagFilter] = useState('');
  const [batchJobs, setBatchJobs] = useState<GeoBatchJobRecord[]>([]);
  const [highlightedBatchJobId, setHighlightedBatchJobId] = useState<string | null>(null);
  const [batchSubmitting, setBatchSubmitting] = useState(false);
  const [promptPreference, setPromptPreference] = useState<PromptPreferenceRecord>(EMPTY_PREF);
  const [prefsSaving, setPrefsSaving] = useState(false);

  const urlHydratedSeqRef = useRef(0);
  const loadCtrlRef = useRef<AbortController | null>(null);
  const briefsRefreshCtrlRef = useRef<AbortController | null>(null);
  const urlSyncCtrlRef = useRef<AbortController | null>(null);
  const hadActiveBatchRef = useRef(false);
  const lastLoadedBrandIdRef = useRef<string | null>(null);
  const briefStatusFilterRef = useRef<'OPEN' | 'DONE'>('OPEN');
  const lastBriefFilterFetchRef = useRef<{
    contextKey: string;
    status: 'OPEN' | 'DONE';
  } | null>(null);
  const pendingBriefFilterResetRef = useRef(false);
  const articleFiltersRef = useRef<{ status: GeoArticleStatus | ''; tag: string }>({
    status: '',
    tag: '',
  });
  const lastFilterFetchRef = useRef<{
    contextKey: string;
    status: GeoArticleStatus | '';
    tag: string;
  } | null>(null);
  const prevContextKeyRef = useRef<string | null>(null);
  const pendingFilterResetRef = useRef(false);
  const pendingAutoSwitchArticleIdRef = useRef<string | null>(null);
  const lastNotifiedInvalidArticleIdRef = useRef<string | null>(null);

  const feedbackRef = useRef(feedback);
  feedbackRef.current = feedback;
  briefStatusFilterRef.current = briefStatusFilter;
  articleFiltersRef.current = { status: articleStatusFilter, tag: articleTagFilter };

  const onContextSwitchResetRef = useRef(onContextSwitchReset);
  onContextSwitchResetRef.current = onContextSwitchReset;
  const onContextSwitchCleanupRef = useRef(onContextSwitchCleanup);
  onContextSwitchCleanupRef.current = onContextSwitchCleanup;

  const loadWorkspaceData = useCallback(
    async (
      brandId: string,
      market: GeoMarket,
      seq: number,
      options?: { preserveSelection?: boolean; productLineId?: string | null },
    ) => {
      loadCtrlRef.current?.abort();
      const ctrl = new AbortController();
      loadCtrlRef.current = ctrl;

      setBriefsLoading(true);
      setArticlesLoading(true);
      setBrandMediaLoading(true);

      const urlParams = readStudioUrlParams();
      const { status: currentStatus, tag: currentTag } = articleFiltersRef.current;
      const currentBriefStatus = briefStatusFilterRef.current;
      const productLineId = options?.productLineId ?? null;

      const factsReq = getBrandFacts(brandId, {
        signal: ctrl.signal,
        ...(productLineId ? { productLineId } : {}),
      });
      brandFactsPromiseRef.current = {
        seq,
        promise: factsReq.then((res) => res.items).catch(() => null),
      };

      const [briefsRes, articlesRes, batchRes, factsRes, prefRes, mediaRes] =
        await Promise.allSettled([
          fetchBriefs(
            brandId,
            market,
            {
              status: currentBriefStatus,
              pageSize: 50,
              ...(productLineId ? { productLineId } : {}),
            },
            { signal: ctrl.signal },
          ),
          fetchArticles(
            brandId,
            market,
            {
              status: currentStatus || undefined,
              tag: currentTag.trim() || undefined,
              ...(productLineId ? { productLineId } : {}),
              pageSize: 50,
            },
            { signal: ctrl.signal },
          ),
          fetchBatchJobs(brandId, market, { signal: ctrl.signal }),
          factsReq,
          getPromptPreferences({ signal: ctrl.signal }),
          listBrandMedia(brandId, { signal: ctrl.signal }),
        ]);

      if (seq !== contextSeqRef.current || ctrl.signal.aborted) return;

      const loadedBriefs = briefsRes.status === 'fulfilled' ? briefsRes.value.items : [];
      const loadedArticles = articlesRes.status === 'fulfilled' ? articlesRes.value.items : [];
      const loadedBatches = batchRes.status === 'fulfilled' ? batchRes.value.items : [];

      setBriefs(loadedBriefs);
      setArticles(loadedArticles);
      setBatchJobs(loadedBatches);
      if (factsRes.status === 'fulfilled') {
        setBrandFacts(factsRes.value.items);
        brandFactsRef.current = factsRes.value.items;
        brandFactsLoadedRef.current = true;
      } else {
        brandFactsLoadedRef.current = false;
        if (brandFactsPromiseRef.current?.seq === seq) {
          brandFactsPromiseRef.current = null;
        }
      }
      if (prefRes.status === 'fulfilled') {
        setPromptPreference(prefRes.value);
      }
      if (mediaRes.status === 'fulfilled') {
        setBrandMedia(mediaRes.value.items);
      }
      setBriefsLoading(false);
      setArticlesLoading(false);
      setBrandMediaLoading(false);

      const shouldHydrateUrl = !options?.preserveSelection || urlHydratedSeqRef.current !== seq;
      if (!shouldHydrateUrl) return;

      const hydrationTasks: Promise<void>[] = [];

      // Hydrate ?batchJobId=
      if (urlParams.batchJobId) {
        setHighlightedBatchJobId(urlParams.batchJobId);
        if (!loadedBatches.some((j) => j.id === urlParams.batchJobId)) {
          hydrationTasks.push(
            getBatchJob(brandId, urlParams.batchJobId, { signal: ctrl.signal })
              .then((job) => {
                if (seq !== contextSeqRef.current || ctrl.signal.aborted) return;
                if (job.market === market) {
                  setBatchJobs((prev) =>
                    prev.some((p) => p.id === job.id) ? prev : [job, ...prev],
                  );
                }
              })
              .catch(() => undefined),
          );
        }
      }

      // Hydrate ?briefId=
      if (urlParams.briefId) {
        const localMatch = loadedBriefs.find((b) => b.id === urlParams.briefId);
        if (localMatch) {
          applyBriefToPrewrite(localMatch);
        } else {
          hydrationTasks.push(
            getBrief(urlParams.briefId, { signal: ctrl.signal })
              .then((fetched) => {
                if (seq !== contextSeqRef.current || ctrl.signal.aborted) return;
                if (
                  fetched.brandId === brandId &&
                  fetched.market === market &&
                  (!productLineId || (fetched.productLineId ?? null) === productLineId)
                ) {
                  applyBriefToPrewrite(fetched);
                } else {
                  replaceStudioUrlParam('briefId', null);
                }
              })
              .catch(() => undefined),
          );
        }
      }

      // Hydrate ?articleId= (single source of truth for article selection across refresh & shared links)
      if (urlParams.articleId) {
        if (urlParams.fixCode || urlParams.locateTerm) {
          pendingFixLocatorRef.current = {
            articleId: urlParams.articleId,
            code: (urlParams.fixCode as PreflightItemCode) || undefined,
            locateTerm: urlParams.locateTerm || undefined,
          };
          replaceStudioUrlParam('fixCode', null);
          replaceStudioUrlParam('locateTerm', null);
        }
        const localArt = loadedArticles.find((a) => a.id === urlParams.articleId);
        if (localArt) {
          lastNotifiedInvalidArticleIdRef.current = null;
          applyArticleToCanvas(localArt);
        } else {
          const targetArticleId = urlParams.articleId;
          hydrationTasks.push(
            getArticle(targetArticleId, { signal: ctrl.signal })
              .then((fetched) => {
                if (seq !== contextSeqRef.current || ctrl.signal.aborted) return;
                resolveFetchedDeepLinkArticle({
                  fetched,
                  targetArticleId,
                  brandId,
                  market,
                  productLineId,
                  pendingAutoSwitchArticleIdRef,
                  lastNotifiedInvalidArticleIdRef,
                  feedback: feedbackRef.current,
                  onMatched: (matched) => {
                    setArticles((prev) =>
                      prev.some((a) => a.id === matched.id) ? prev : [matched, ...prev],
                    );
                    applyArticleToCanvas(matched);
                  },
                });
              })
              .catch(() => {
                if (seq !== contextSeqRef.current || ctrl.signal.aborted) return;
                notifyInvalidDeepLinkArticle({
                  targetArticleId,
                  lastNotifiedInvalidArticleIdRef,
                  feedback: feedbackRef.current,
                });
              }),
          );
        }
      }

      if (hydrationTasks.length === 0) {
        urlHydratedSeqRef.current = seq;
      } else {
        void Promise.allSettled(hydrationTasks).then(() => {
          if (seq === contextSeqRef.current && !ctrl.signal.aborted) {
            urlHydratedSeqRef.current = seq;
          }
        });
      }
    },
    [
      applyArticleToCanvas,
      applyBriefToPrewrite,
      brandFactsLoadedRef,
      brandFactsPromiseRef,
      brandFactsRef,
      contextSeqRef,
      pendingFixLocatorRef,
      setArticles,
      setBrandFacts,
      setBrandMedia,
      setBrandMediaLoading,
      setBriefs,
    ],
  );

  // Brand / Market / ContextEpoch Switch Reset + Reload (Anti-Race)
  useEffect(() => {
    loadCtrlRef.current?.abort();
    briefsRefreshCtrlRef.current?.abort();
    briefsRefreshCtrlRef.current = null;
    urlSyncCtrlRef.current?.abort();
    urlSyncCtrlRef.current = null;
    setBatchSubmitting(false);

    const seq = ++contextSeqRef.current;
    const contextKey = `${activeBrandId ?? ''}::${activeBrandMarketId ?? ''}::${activeMarket}::${activeProductLineId ?? ''}::${contextEpoch}`;
    const brandMarketKey =
      activeBrandId && activeBrandMarketId
        ? `${activeBrandId}::${activeBrandMarketId}::${activeMarket}::${activeProductLineId ?? ''}`
        : null;
    const contextChanged =
      prevContextKeyRef.current !== null &&
      brandMarketKey !== null &&
      prevContextKeyRef.current !== brandMarketKey;
    if (brandMarketKey !== null) {
      prevContextKeyRef.current = brandMarketKey;
    }
    if (contextChanged) {
      setHighlightedBatchJobId(null);
      const curParams = readStudioUrlParams();
      const isPreservedAutoSwitch = Boolean(
        pendingAutoSwitchArticleIdRef.current &&
        curParams.articleId === pendingAutoSwitchArticleIdRef.current,
      );
      if (isPreservedAutoSwitch) {
        pendingAutoSwitchArticleIdRef.current = null;
      }
      const curProductLineId = curParams.productLineId ?? null;
      const urlTargetsNewContext = Boolean(
        curParams.articleId &&
        (!curParams.brandId || curParams.brandId === activeBrandId) &&
        (!curParams.market || curParams.market === activeMarket) &&
        curProductLineId === (activeProductLineId ?? null),
      );
      if (!isPreservedAutoSwitch && !urlTargetsNewContext) {
        replaceStudioUrlParam('briefId', null);
        replaceStudioUrlParam('articleId', null);
        replaceStudioUrlParam('batchJobId', null);
      } else if (!isPreservedAutoSwitch) {
        replaceStudioUrlParam('briefId', null);
        replaceStudioUrlParam('batchJobId', null);
      }
    }

    // Reset queue & history filters on brand/market switch without triggering a duplicate filter fetch
    const hadNonDefaultBriefStatus = briefStatusFilterRef.current !== 'OPEN';
    briefStatusFilterRef.current = 'OPEN';
    lastBriefFilterFetchRef.current = { contextKey, status: 'OPEN' };
    pendingBriefFilterResetRef.current = hadNonDefaultBriefStatus;
    setBriefStatusFilter('OPEN');

    const hadNonEmptyFilters =
      articleFiltersRef.current.status !== '' || articleFiltersRef.current.tag !== '';
    articleFiltersRef.current = { status: '', tag: '' };
    lastFilterFetchRef.current = { contextKey, status: '', tag: '' };
    pendingFilterResetRef.current = hadNonEmptyFilters;
    setArticleStatusFilter('');
    setArticleTagFilter('');

    setBriefs([]);
    setArticles([]);
    setBatchJobs([]);
    setSelectedBriefIds([]);
    hadActiveBatchRef.current = false;
    brandFactsPromiseRef.current = null;

    onContextSwitchResetRef.current();

    const brandLineKey = activeBrandId ? `${activeBrandId}::${activeProductLineId ?? ''}` : null;
    if (lastLoadedBrandIdRef.current !== brandLineKey) {
      if (!lastLoadedBrandIdRef.current?.startsWith(`${activeBrandId ?? ''}::`)) {
        setBrandMedia([]);
      }
      setBrandFacts([]);
      brandFactsRef.current = [];
      brandFactsLoadedRef.current = false;
      lastLoadedBrandIdRef.current = brandLineKey;
    }

    if (!activeBrandId || !activeBrandMarketId) {
      setBriefsLoading(false);
      setArticlesLoading(false);
      setBrandMediaLoading(false);
      return;
    }

    void loadWorkspaceData(activeBrandId, activeMarket, seq, {
      productLineId: activeProductLineId,
    });

    return () => {
      loadCtrlRef.current?.abort();
      briefsRefreshCtrlRef.current?.abort();
      briefsRefreshCtrlRef.current = null;
      urlSyncCtrlRef.current?.abort();
      urlSyncCtrlRef.current = null;
      onContextSwitchCleanupRef.current();
    };
  }, [
    activeBrandId,
    activeBrandMarketId,
    activeMarket,
    activeProductLineId,
    brandFactsLoadedRef,
    brandFactsPromiseRef,
    brandFactsRef,
    contextEpoch,
    contextSeqRef,
    loadWorkspaceData,
    setArticles,
    setBrandFacts,
    setBrandMedia,
    setBrandMediaLoading,
    setBriefs,
  ]);

  // Reactive URL sync for ?articleId= (handles in-app navigation and browser Back/Forward)
  const syncArticleFromCurrentUrl = useCallback(() => {
    if (!activeBrandId || !activeBrandMarketId) return;
    const seq = contextSeqRef.current;
    if (urlHydratedSeqRef.current !== seq) return;

    const urlParams = readStudioUrlParams();
    if (!urlParams.articleId) {
      if (activeArticleIdRef.current !== null) {
        resetActiveArticleContext(null);
        setActiveArticle(null);
        setDraftTitle('');
        setDraftMarkdown('');
      }
      return;
    }

    if (urlParams.fixCode || urlParams.locateTerm) {
      pendingFixLocatorRef.current = {
        articleId: urlParams.articleId,
        code: (urlParams.fixCode as PreflightItemCode) || undefined,
        locateTerm: urlParams.locateTerm || undefined,
      };
      replaceStudioUrlParam('fixCode', null);
      replaceStudioUrlParam('locateTerm', null);
    }

    if (urlParams.articleId === activeArticleIdRef.current) {
      return;
    }

    const localArt = articlesRef.current.find((a) => a.id === urlParams.articleId);
    if (localArt) {
      lastNotifiedInvalidArticleIdRef.current = null;
      applyArticleToCanvas(localArt);
      return;
    }

    urlSyncCtrlRef.current?.abort();
    const ctrl = new AbortController();
    urlSyncCtrlRef.current = ctrl;
    const targetArticleId = urlParams.articleId;

    void getArticle(targetArticleId, { signal: ctrl.signal })
      .then((fetched) => {
        if (seq !== contextSeqRef.current || ctrl.signal.aborted) return;
        resolveFetchedDeepLinkArticle({
          fetched,
          targetArticleId,
          brandId: activeBrandId,
          market: activeMarket,
          productLineId: activeProductLineId,
          pendingAutoSwitchArticleIdRef,
          lastNotifiedInvalidArticleIdRef,
          feedback: feedbackRef.current,
          onMatched: (matched) => {
            setArticles((prev) =>
              prev.some((a) => a.id === matched.id) ? prev : [matched, ...prev],
            );
            applyArticleToCanvas(matched);
          },
        });
      })
      .catch(() => {
        if (seq !== contextSeqRef.current || ctrl.signal.aborted) return;
        notifyInvalidDeepLinkArticle({
          targetArticleId,
          lastNotifiedInvalidArticleIdRef,
          feedback: feedbackRef.current,
        });
      });
  }, [
    activeArticleIdRef,
    activeBrandId,
    activeBrandMarketId,
    activeMarket,
    activeProductLineId,
    applyArticleToCanvas,
    articlesRef,
    contextSeqRef,
    pendingFixLocatorRef,
    resetActiveArticleContext,
    setActiveArticle,
    setArticles,
    setDraftMarkdown,
    setDraftTitle,
  ]);

  useEffect(() => {
    if (urlSearch === undefined) return;
    syncArticleFromCurrentUrl();
  }, [urlSearch, syncArticleFromCurrentUrl]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onPopState = () => {
      syncArticleFromCurrentUrl();
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [syncArticleFromCurrentUrl]);

  // Refetch articles ONLY when status/tag filters actually change (never wipes editor or aborts stream)
  useEffect(() => {
    if (!activeBrandId || !activeBrandMarketId) return;
    const contextKey = `${activeBrandId}::${activeBrandMarketId}::${activeMarket}::${activeProductLineId ?? ''}::${contextEpoch}`;
    if (pendingFilterResetRef.current) {
      if (articleStatusFilter === '' && articleTagFilter === '') {
        pendingFilterResetRef.current = false;
      }
      return;
    }
    const prev = lastFilterFetchRef.current;
    if (
      prev &&
      prev.contextKey === contextKey &&
      prev.status === articleStatusFilter &&
      prev.tag === articleTagFilter
    ) {
      return;
    }
    lastFilterFetchRef.current = {
      contextKey,
      status: articleStatusFilter,
      tag: articleTagFilter,
    };

    const seq = contextSeqRef.current;
    const ctrl = new AbortController();
    setArticlesLoading(true);
    void fetchArticles(
      activeBrandId,
      activeMarket,
      {
        status: articleStatusFilter || undefined,
        tag: articleTagFilter.trim() || undefined,
        ...(activeProductLineId ? { productLineId: activeProductLineId } : {}),
        pageSize: 50,
      },
      { signal: ctrl.signal },
    )
      .then((res) => {
        if (seq !== contextSeqRef.current || ctrl.signal.aborted) return;
        setArticles(res.items);
      })
      .catch(() => undefined)
      .finally(() => {
        if (seq === contextSeqRef.current && !ctrl.signal.aborted) {
          setArticlesLoading(false);
        }
      });
    return () => ctrl.abort();
  }, [
    activeBrandId,
    activeBrandMarketId,
    activeMarket,
    activeProductLineId,
    contextEpoch,
    contextSeqRef,
    articleStatusFilter,
    articleTagFilter,
    setArticles,
  ]);

  const refreshBriefs = useCallback(async () => {
    if (!activeBrandId || !activeBrandMarketId) return;
    briefsRefreshCtrlRef.current?.abort();
    const ctrl = new AbortController();
    briefsRefreshCtrlRef.current = ctrl;
    const seq = contextSeqRef.current;
    const targetStatus = briefStatusFilterRef.current;
    setBriefsLoading(true);
    try {
      const res = await fetchBriefs(
        activeBrandId,
        activeMarket,
        {
          status: targetStatus,
          pageSize: 50,
          ...(activeProductLineId ? { productLineId: activeProductLineId } : {}),
        },
        { signal: ctrl.signal },
      );
      if (seq !== contextSeqRef.current || ctrl.signal.aborted) return;
      setBriefs(res.items);
    } catch {
      // Non-blocking refresh
    } finally {
      if (briefsRefreshCtrlRef.current === ctrl) {
        briefsRefreshCtrlRef.current = null;
      }
      if (seq === contextSeqRef.current && !ctrl.signal.aborted) {
        setBriefsLoading(false);
      }
    }
  }, [
    activeBrandId,
    activeBrandMarketId,
    activeMarket,
    activeProductLineId,
    contextSeqRef,
    setBriefs,
  ]);

  // Refetch briefs ONLY when briefStatusFilter (OPEN / DONE) actually changes (never wipes editor or aborts stream)
  useEffect(() => {
    if (!activeBrandId || !activeBrandMarketId) return;
    const contextKey = `${activeBrandId}::${activeBrandMarketId}::${activeMarket}::${activeProductLineId ?? ''}::${contextEpoch}`;
    if (pendingBriefFilterResetRef.current) {
      if (briefStatusFilter === 'OPEN') {
        pendingBriefFilterResetRef.current = false;
      }
      return;
    }
    const prev = lastBriefFilterFetchRef.current;
    if (prev && prev.contextKey === contextKey && prev.status === briefStatusFilter) {
      return;
    }
    lastBriefFilterFetchRef.current = {
      contextKey,
      status: briefStatusFilter,
    };

    setSelectedBriefIds([]);
    briefsRefreshCtrlRef.current?.abort();
    const ctrl = new AbortController();
    briefsRefreshCtrlRef.current = ctrl;
    const seq = contextSeqRef.current;
    setBriefsLoading(true);
    void fetchBriefs(
      activeBrandId,
      activeMarket,
      {
        status: briefStatusFilter,
        pageSize: 50,
        ...(activeProductLineId ? { productLineId: activeProductLineId } : {}),
      },
      { signal: ctrl.signal },
    )
      .then((res) => {
        if (seq !== contextSeqRef.current || ctrl.signal.aborted) return;
        setBriefs(res.items);
      })
      .catch(() => undefined)
      .finally(() => {
        if (briefsRefreshCtrlRef.current === ctrl) {
          briefsRefreshCtrlRef.current = null;
        }
        if (seq === contextSeqRef.current && !ctrl.signal.aborted) {
          setBriefsLoading(false);
        }
      });
    return () => {
      ctrl.abort();
      if (briefsRefreshCtrlRef.current === ctrl) {
        briefsRefreshCtrlRef.current = null;
      }
    };
  }, [
    activeBrandId,
    activeBrandMarketId,
    activeMarket,
    activeProductLineId,
    contextEpoch,
    contextSeqRef,
    briefStatusFilter,
    setBriefs,
  ]);

  // Active batch job polling
  const hasActiveBatchJob = useMemo(
    () => batchJobs.some((j) => j.status === 'QUEUED' || j.status === 'RUNNING'),
    [batchJobs],
  );

  useTaskPolling({
    enabled: Boolean(activeBrandId && activeBrandMarketId && hasActiveBatchJob),
    active: hasActiveBatchJob,
    intervalMs: 3_000,
    onPoll: async () => {
      if (!activeBrandId || !activeBrandMarketId) return;
      const seq = contextSeqRef.current;
      try {
        const res = await fetchBatchJobs(activeBrandId, activeMarket);
        if (seq !== contextSeqRef.current) return;
        setBatchJobs(res.items);
        const stillActive = res.items.some((j) => j.status === 'QUEUED' || j.status === 'RUNNING');
        if (hadActiveBatchRef.current && !stillActive) {
          hadActiveBatchRef.current = false;
          void loadWorkspaceData(activeBrandId, activeMarket, seq, {
            preserveSelection: true,
            productLineId: activeProductLineId,
          });
          void refreshWallet?.();
          invalidateFreshness('articles', 'briefs', 'points');
        } else if (stillActive) {
          hadActiveBatchRef.current = true;
        }
      } catch {
        // Silent retry on next poll tick
      }
    },
  });

  useEffect(() => {
    if (hasActiveBatchJob) {
      hadActiveBatchRef.current = true;
    }
  }, [hasActiveBatchJob]);

  // Cross-tab freshness sync (briefs/articles/brand-facts/brand-media/product-lines)
  useTabFreshness({
    domains: ['briefs', 'articles', 'brand-facts', 'brand-media', 'product-lines'],
    active: Boolean(activeBrandId && activeBrandMarketId && !streaming),
    refreshOnActivate: false,
    onRefresh: () => {
      if (skipNextSelfWorkspaceRefreshRef.current) {
        skipNextSelfWorkspaceRefreshRef.current = false;
        return;
      }
      if (!activeBrandId || !activeBrandMarketId || streaming) return;
      void loadWorkspaceData(activeBrandId, activeMarket, contextSeqRef.current, {
        preserveSelection: true,
        productLineId: activeProductLineId,
      });
    },
  });

  const handleSavePromptPreference = async (input: {
    customToneNote: string | null;
    customForbiddenWords: string[];
  }) => {
    if (readOnly) return;
    setPrefsSaving(true);
    try {
      const saved = await savePromptPreferences(input);
      setPromptPreference(saved);
      feedback.notifySuccess('已保存高级写作偏好');
    } catch (err) {
      feedback.notifyError(formatStudioError(err, '保存高级写作偏好失败'));
    } finally {
      setPrefsSaving(false);
    }
  };

  const executeLaunchBatch = async (briefIds: readonly string[]) => {
    if (!activeBrandId || !activeBrandMarketId || readOnly || batchSubmitting) return;
    if (briefIds.length < 2 || briefIds.length > 20) return;
    const seq = contextSeqRef.current;
    setBatchSubmitting(true);
    try {
      const idemKey = createStudioIdempotencyKey('batch');
      const job = await createBatchJob(
        activeBrandId,
        {
          market: activeMarket,
          briefIds: [...briefIds],
          ...(showLocaleSelector && targetLocale ? { targetLocale } : {}),
          ...(lengthPreset !== 'STANDARD' ? { lengthPreset } : {}),
        },
        idemKey,
      );
      invalidateFreshness('briefs', 'articles', 'points');
      void refreshWallet?.();
      if (seq !== contextSeqRef.current) return;
      setSelectedBriefIds([]);
      setBatchJobs((prev) => [job, ...prev.filter((j) => j.id !== job.id)]);
      setHighlightedBatchJobId(job.id);
      replaceStudioUrlParam('batchJobId', job.id);
      setBriefs((prev) => prev.filter((b) => !job.briefIds.includes(b.id)));
      hadActiveBatchRef.current = true;
      feedback.notifySuccess(`已启动 ${job.total} 篇批量写作任务`);
    } catch (err) {
      if (seq === contextSeqRef.current) {
        feedback.notifyError(formatStudioError(err, '启动批量写作失败'));
      }
    } finally {
      if (seq === contextSeqRef.current) {
        setBatchSubmitting(false);
      }
    }
  };

  const handleLaunchBatch = () => {
    if (!activeBrandId || !activeBrandMarketId || readOnly || batchSubmitting) return;
    if (selectedBriefIds.length < 2 || selectedBriefIds.length > 20) return;
    const ids = [...selectedBriefIds];
    const totalPoints = ids.length * GEO_WRITE_DEFAULT_UNIT_POINTS;
    feedback.confirm({
      title: '确认启动批量 GEO 写作？',
      content: `将在「${GEO_MARKET_LABELS[activeMarket]}」对已选 ${ids.length} 篇写作意见发起批量生成，预计冻结 ${totalPoints} 点（单篇失败自动退回该篇点数）。`,
      okText: `确认生成（${totalPoints} 点）`,
      cancelText: '取消',
      onOk: () => executeLaunchBatch(ids),
    });
  };

  return {
    briefsLoading,
    briefStatusFilter,
    setBriefStatusFilter,
    refreshBriefs,
    selectedBriefIds,
    setSelectedBriefIds,
    articlesLoading,
    articleStatusFilter,
    setArticleStatusFilter,
    articleTagFilter,
    setArticleTagFilter,
    batchJobs,
    highlightedBatchJobId,
    batchSubmitting,
    promptPreference,
    prefsSaving,
    handleSavePromptPreference,
    handleLaunchBatch,
  };
}
