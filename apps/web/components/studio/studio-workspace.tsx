'use client';

import {
  GLOBAL_SUPPORTED_LOCALES,
  analyzeAiTaste,
  defaultTargetFormatForMarket,
  resolveEffectiveLocale,
  resolveProductLineDisplayLabel,
  targetFormatsForMarket,
  type BrandFactRecord,
  type BrandMediaAssetRecord,
  type GeoArticleRecord,
  type GeoBriefRecord,
  type GeoLengthPreset,
  type GeoOutlineHeading,
  type GeoRecipe,
  type GeoTargetFormat,
  type PreflightItemCode,
  type SupportedLocale,
} from '@geomix/shared';
import { Button, Drawer, Skeleton } from 'antd';
import type { JSX, ReactNode } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  selectActiveBrand,
  selectActiveBrandMarket,
  selectActiveProductLine,
  useWorkspaceStore,
} from '../../lib/workspace-store';
import { ProductLineSelectorPill } from '../brands/product-line-selector-pill';
import { QuickFactExtractModal } from '../brands/quick-fact-extract-modal';
import { useUxFeedback } from '../crud/ux-feedback';
import { SignalError, SignalSkeleton } from '../geo/primitives';
import { useConsoleContext } from '../shell/console-context';
import { EmptyState } from '../ui';
import { StudioBatchTbdDrawer } from './studio-batch-tbd-drawer';
import { groupMissingFactSlots } from './studio-batch-tbd-helpers';
import { StudioEditorCanvas } from './studio-editor-canvas';
import { StudioGeoEvaluator } from './studio-geo-evaluator';
import { StudioHumanizeModal } from './studio-humanize-modal';
import { StudioLeftPane } from './studio-left-pane';
import { StudioMediaPopover } from './studio-media-popover';
import { StudioPrewriteBar } from './studio-prewrite-bar';
import { StudioRightPane } from './studio-right-pane';
import { focusStudioEditorForFix, replaceStudioUrlParam } from './studio-workspace-helpers';
import { useStudioArticleActions } from './use-studio-article-actions';
import { useStudioHumanize } from './use-studio-humanize';
import { useStudioStream } from './use-studio-stream';
import { useStudioViewport } from './use-studio-viewport';
import { useStudioWorkspaceData } from './use-studio-workspace-data';

export type StudioWorkspaceExtensionSlots = {
  mediaToolbarSlot?: ReactNode;
  evaluatorSlot?: ReactNode;
};

export function StudioWorkspace(slots?: StudioWorkspaceExtensionSlots): JSX.Element {
  const state = useWorkspaceStore();
  const activeBrand = selectActiveBrand(state);
  const activeBrandMarket = selectActiveBrandMarket(state);
  const activeProductLine = selectActiveProductLine(state);
  const activeBrandId = activeBrand?.id ?? null;
  const activeBrandMarketId = activeBrandMarket?.id ?? null;
  const activeMarket = state.activeMarket;
  const activeProductLineId = state.activeProductLineId;
  const consoleCtx = useConsoleContext();
  const readOnly = consoleCtx?.readOnly ?? false;
  const feedback = useUxFeedback();

  // Shared list & brand asset state
  const [briefs, setBriefs] = useState<GeoBriefRecord[]>([]);
  const [articles, setArticles] = useState<GeoArticleRecord[]>([]);
  const [brandFacts, setBrandFacts] = useState<BrandFactRecord[]>([]);
  const [brandMedia, setBrandMedia] = useState<BrandMediaAssetRecord[]>([]);
  const [brandMediaLoading, setBrandMediaLoading] = useState(false);

  // Active article & editor draft state
  const [activeArticle, setActiveArticle] = useState<GeoArticleRecord | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftMarkdown, setDraftMarkdown] = useState('');
  const [matchedFactIds, setMatchedFactIds] = useState<string[]>([]);

  // Multi-locale derivation (primitive key preserves unsaved draft across background brand refresh)
  const supportedLocalesKey = (activeBrandMarket?.supportedLocales ?? []).join(',');
  const availableLocales = useMemo<SupportedLocale[]>(() => {
    if (activeMarket === 'CN') return ['zh-CN'];
    const raw = supportedLocalesKey ? supportedLocalesKey.split(',') : [];
    const validGlobal = raw.filter((code): code is SupportedLocale =>
      (GLOBAL_SUPPORTED_LOCALES as readonly string[]).includes(code),
    );
    if (validGlobal.length > 0) return [...new Set(validGlobal)];
    return [resolveEffectiveLocale(activeBrandMarket?.locale, 'GLOBAL')];
  }, [activeBrandMarket?.locale, activeMarket, supportedLocalesKey]);

  const defaultTargetLocale = useMemo<SupportedLocale>(() => {
    const preferred = resolveEffectiveLocale(activeBrandMarket?.locale, activeMarket);
    return availableLocales.includes(preferred) ? preferred : (availableLocales[0] ?? 'en-US');
  }, [activeBrandMarket?.locale, activeMarket, availableLocales]);

  const availableLocalesRef = useRef(availableLocales);
  availableLocalesRef.current = availableLocales;
  const defaultTargetLocaleRef = useRef(defaultTargetLocale);
  defaultTargetLocaleRef.current = defaultTargetLocale;

  const showLocaleSelector = activeMarket === 'GLOBAL' && availableLocales.length > 1;

  // Pre-Write Form State
  const [linkedBrief, setLinkedBrief] = useState<GeoBriefRecord | null>(null);
  const [targetPrompt, setTargetPrompt] = useState('');
  const [outlineH2, setOutlineH2] = useState<GeoOutlineHeading[]>([]);
  const [targetFanOuts, setTargetFanOuts] = useState<string[]>([]);
  const [recipe, setRecipe] = useState<GeoRecipe>('AUTHORITY_GUIDE');
  const [targetFormat, setTargetFormat] = useState<GeoTargetFormat>(() =>
    defaultTargetFormatForMarket(activeMarket),
  );
  const [lengthPreset, setLengthPreset] = useState<GeoLengthPreset>('STANDARD');
  const [targetLocale, setTargetLocale] = useState<SupportedLocale>(() => defaultTargetLocale);

  useEffect(() => {
    setTargetLocale((prev) => (availableLocales.includes(prev) ? prev : defaultTargetLocale));
  }, [availableLocales, defaultTargetLocale]);

  // Shared anti-race refs
  const contextSeqRef = useRef(0);
  const articleSeqRef = useRef(0);
  const activeArticleIdRef = useRef<string | null>(null);
  const articlesRef = useRef<GeoArticleRecord[]>(articles);
  articlesRef.current = articles;
  const brandFactsRef = useRef<BrandFactRecord[]>([]);
  const brandFactsLoadedRef = useRef(false);
  const brandFactsPromiseRef = useRef<{
    seq: number;
    promise: Promise<BrandFactRecord[] | null>;
  } | null>(null);
  const skipNextSelfWorkspaceRefreshRef = useRef(false);
  const centerPaneRef = useRef<HTMLElement | null>(null);
  const returnFocusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const editorFocusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingFixLocatorRef = useRef<{
    articleId: string;
    code?: PreflightItemCode;
    locateTerm?: string;
  } | null>(null);

  const viewport = useStudioViewport(activeArticle !== null);
  const { setPrewriteExpanded, setMobileLeftDrawerOpen, setMobileRightDrawerOpen } = viewport;

  // Bridge refs populated synchronously after sub-hooks so canvas helpers stay referentially stable
  const resetArticleSubstatesRef = useRef<() => void>(() => {});
  const clearStreamOnCanvasApplyRef = useRef<() => void>(() => {});
  const refreshBriefsRef = useRef<() => Promise<void>>(async () => {});

  const resetActiveArticleContext = useCallback(
    (nextArticleId: string | null) => {
      if (activeArticleIdRef.current === nextArticleId) return;
      activeArticleIdRef.current = nextArticleId;
      articleSeqRef.current += 1;
      resetArticleSubstatesRef.current();
      if (nextArticleId !== null) {
        setPrewriteExpanded(false);
      }
    },
    [setPrewriteExpanded],
  );

  const applyArticleToCanvas = useCallback(
    (article: GeoArticleRecord) => {
      resetActiveArticleContext(article.id);
      setActiveArticle(article);
      setDraftTitle(article.title);
      setDraftMarkdown(article.contentMarkdown);
      if (article.targetLocale && availableLocalesRef.current.includes(article.targetLocale)) {
        setTargetLocale(article.targetLocale);
      }
      clearStreamOnCanvasApplyRef.current();
      setMobileLeftDrawerOpen(false);
      replaceStudioUrlParam('articleId', article.id);
    },
    [resetActiveArticleContext, setMobileLeftDrawerOpen],
  );

  const applyBriefToPrewrite = useCallback(
    (brief: GeoBriefRecord) => {
      setLinkedBrief(brief);
      setTargetPrompt(brief.targetPrompt);
      setRecipe(brief.recommendedRecipe);
      const validFormats = targetFormatsForMarket(activeMarket);
      setTargetFormat(
        validFormats.includes(brief.targetFormat)
          ? brief.targetFormat
          : defaultTargetFormatForMarket(activeMarket),
      );
      setOutlineH2(brief.outlineH2 ?? []);
      setTargetFanOuts(brief.targetFanOuts ?? []);
      setMatchedFactIds(brief.matchedFactIds ?? []);
      setPrewriteExpanded(true);
      setMobileLeftDrawerOpen(false);
      replaceStudioUrlParam('briefId', brief.id);
    },
    [activeMarket, setMobileLeftDrawerOpen, setPrewriteExpanded],
  );

  const isDirty = Boolean(
    activeArticle &&
    (draftTitle !== activeArticle.title || draftMarkdown !== activeArticle.contentMarkdown),
  );

  const stream = useStudioStream({
    activeBrandId,
    hasActiveBrandMarket: Boolean(activeBrandMarket),
    activeMarket,
    activeProductLineId,
    readOnly,
    linkedBrief,
    activeArticle,
    targetPrompt,
    outlineH2,
    targetFanOuts,
    recipe,
    targetFormat,
    lengthPreset,
    targetLocale,
    showLocaleSelector,
    contextSeqRef,
    activeArticleIdRef,
    brandFactsRef,
    brandFactsLoadedRef,
    brandFactsPromiseRef,
    skipNextSelfWorkspaceRefreshRef,
    feedback,
    refreshWallet: consoleCtx?.refreshWallet,
    setBrandFacts,
    setMatchedFactIds,
    setDraftMarkdown,
    setPrewriteExpanded,
    applyArticleToCanvas,
    setArticles,
    setBriefs,
    setLinkedBrief,
  });

  const articleActions = useStudioArticleActions({
    activeBrandId,
    truthAgreementSignedAt: activeBrand?.truthAgreementSignedAt,
    activeMarket,
    activeLocale: activeArticle?.targetLocale ?? targetLocale,
    localBrandName: activeBrandMarket?.localBrandName ?? null,
    productLines: state.productLines,
    activeProductLineId,
    activeArticle,
    draftTitle,
    draftMarkdown,
    streaming: stream.streaming,
    readOnly,
    isDirty,
    brandFacts,
    contextSeqRef,
    articleSeqRef,
    activeArticleIdRef,
    brandFactsRef,
    brandFactsLoadedRef,
    skipNextSelfWorkspaceRefreshRef,
    feedback,
    navigateWorkspace: consoleCtx?.navigateWorkspace,
    refreshWallet: consoleCtx?.refreshWallet,
    applyArticleToCanvas,
    resetActiveArticleContext,
    setActiveArticle,
    setDraftTitle,
    setDraftMarkdown,
    setArticles,
    setBrandFacts,
    setBrandMedia,
    setBrandMediaLoading,
    setMobileRightDrawerOpen,
    onRefreshBriefs: () => refreshBriefsRef.current(),
  });

  const humanize = useStudioHumanize({
    activeArticle,
    draftTitle,
    draftMarkdown,
    streaming: stream.streaming,
    readOnly,
    isDirty,
    contextSeqRef,
    articleSeqRef,
    articlesRef,
    feedback,
    persistDraftChanges: articleActions.persistDraftChanges,
    applyArticleToCanvas,
    setArticles,
  });

  resetArticleSubstatesRef.current = () => {
    articleActions.resetOnArticleSwitch();
    humanize.abortHumanize();
    humanize.resetHumanizeState();
  };
  clearStreamOnCanvasApplyRef.current = () => {
    stream.setStreamError(null);
    stream.setPartialDraft(null);
  };

  const clearFocusTimers = () => {
    if (returnFocusTimerRef.current) {
      clearTimeout(returnFocusTimerRef.current);
      returnFocusTimerRef.current = null;
    }
    if (editorFocusTimerRef.current) {
      clearTimeout(editorFocusTimerRef.current);
      editorFocusTimerRef.current = null;
    }
  };

  const workspaceData = useStudioWorkspaceData({
    activeBrandId,
    activeBrandMarketId,
    activeMarket,
    activeProductLineId,
    contextEpoch: state.contextEpoch,
    urlSearch: consoleCtx?.urlSearch,
    readOnly,
    streaming: stream.streaming,
    showLocaleSelector,
    targetLocale,
    lengthPreset,
    contextSeqRef,
    activeArticleIdRef,
    articlesRef,
    pendingFixLocatorRef,
    brandFactsRef,
    brandFactsLoadedRef,
    brandFactsPromiseRef,
    skipNextSelfWorkspaceRefreshRef,
    feedback,
    refreshWallet: consoleCtx?.refreshWallet,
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
    onContextSwitchReset: () => {
      stream.abortStreamResources();
      articleActions.resetOnContextSwitch();
      humanize.abortHumanize();
      humanize.resetHumanizeState();
      pendingFixLocatorRef.current = null;
      activeArticleIdRef.current = null;
      articleSeqRef.current += 1;
      clearFocusTimers();

      setLinkedBrief(null);
      setTargetPrompt('');
      setOutlineH2([]);
      setTargetFanOuts([]);
      setActiveArticle(null);
      viewport.resetViewportOnContextSwitch();
      setDraftTitle('');
      setDraftMarkdown('');
      stream.resetStreamOnContextSwitch();
      setMatchedFactIds([]);
      setTargetFormat(defaultTargetFormatForMarket(activeMarket));
      setLengthPreset('STANDARD');
      setTargetLocale(defaultTargetLocaleRef.current);
    },
    onContextSwitchCleanup: () => {
      stream.abortStreamResources();
      articleActions.abortMediaRefresh();
      articleActions.abortArticleActionControllers();
      humanize.abortHumanize();
      clearFocusTimers();
    },
  });

  refreshBriefsRef.current = workspaceData.refreshBriefs;

  const handleStartFreeTopic = () => {
    resetActiveArticleContext(null);
    setLinkedBrief(null);
    setActiveArticle(null);
    setPrewriteExpanded(true);
    setMobileLeftDrawerOpen(false);
    setDraftTitle('');
    setDraftMarkdown('');
    setOutlineH2([]);
    setTargetFanOuts([]);
    setMatchedFactIds([]);
    stream.setStreamError(null);
    stream.setPartialDraft(null);
    replaceStudioUrlParam('briefId', null);
    replaceStudioUrlParam('articleId', null);
  };

  const focusEditorForFix = useCallback(
    (code?: PreflightItemCode, locateTerm?: string) => {
      focusStudioEditorForFix({
        centerPaneRef,
        returnFocusTimerRef,
        editorFocusTimerRef,
        feedback,
        code,
        locateTerm,
      });
    },
    [feedback],
  );

  const activeArticleId = activeArticle?.id ?? null;

  useEffect(() => {
    if (!activeArticleId || stream.streaming) return;
    const pending = pendingFixLocatorRef.current;
    if (!pending || pending.articleId !== activeArticleId) return;
    pendingFixLocatorRef.current = null;
    focusEditorForFix(pending.code, pending.locateTerm);
  }, [activeArticleId, stream.streaming, focusEditorForFix]);

  const missingSlotGroups = useMemo(
    () => (stream.streaming || !activeArticle ? [] : groupMissingFactSlots(draftMarkdown)),
    [stream.streaming, activeArticle, draftMarkdown],
  );
  const missingSlotCount = missingSlotGroups.length;

  const liveAiTasteReport = useMemo(
    () =>
      activeArticle && !stream.streaming
        ? analyzeAiTaste(draftMarkdown, {
            locale: activeArticle.targetLocale ?? undefined,
            market: activeMarket,
          })
        : null,
    [activeArticle, stream.streaming, draftMarkdown, activeMarket],
  );

  const signedMediaUrlByPath = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of brandMedia) {
      const canonicalFile = `/api/v2/brands/${encodeURIComponent(item.brandId)}/media/${encodeURIComponent(item.id)}/file`;
      if (item.url) {
        map.set(canonicalFile, item.url);
      }
      if (item.thumbUrl) {
        const canonicalThumb = `/api/v2/brands/${encodeURIComponent(item.brandId)}/media/${encodeURIComponent(item.id)}/thumb`;
        map.set(canonicalThumb, item.thumbUrl);
      }
    }
    return map;
  }, [brandMedia]);

  const { batchTbdDrawerOpen, setBatchTbdDrawerOpen } = articleActions;
  useEffect(() => {
    if (batchTbdDrawerOpen && missingSlotGroups.length === 0) {
      setBatchTbdDrawerOpen(false);
    }
  }, [batchTbdDrawerOpen, missingSlotGroups.length, setBatchTbdDrawerOpen]);

  // Cold-load Skeleton (ZERO 0 点 / 免费体验期 / ¥0.00 flash!)
  if (state.brandsLoading) {
    return (
      <section
        className="gm-studio-page"
        aria-label="GEO 写作台"
        aria-busy="true"
        data-testid="studio-loading"
      >
        <div className="gm-studio-grid">
          <div className="gm-studio-pane">
            <div className="gm-studio-pane-body">
              <Skeleton active paragraph={{ rows: 5 }} />
            </div>
          </div>
          <div className="gm-studio-pane">
            <div className="gm-studio-pane-body">
              <SignalSkeleton variant="block" height={340} />
            </div>
          </div>
          <div className="gm-studio-pane">
            <div className="gm-studio-pane-body">
              <Skeleton active paragraph={{ rows: 6 }} />
            </div>
          </div>
        </div>
      </section>
    );
  }

  if (state.brandsError) {
    return (
      <section className="gm-studio-page gm-studio-page--empty" aria-label="GEO 写作台">
        <SignalError
          message={state.brandsError}
          onRetry={() =>
            void useWorkspaceStore.getState().loadBrands({
              storage: window.sessionStorage,
              persistStorage: window.localStorage,
            })
          }
        />
      </section>
    );
  }

  // Zero-brand onboarding state
  if (!activeBrand || !activeBrandMarket) {
    return (
      <section className="gm-studio-page gm-studio-page--empty" aria-label="GEO 写作台">
        <div className="gm-panel">
          <EmptyState
            title="暂无品牌"
            description="先用 60 秒完成品牌与事实卡建档，即可在 GEO 写作台开启实时流式精写与双轨合规交付。"
            action={
              readOnly ? undefined : (
                <Button type="primary" onClick={() => consoleCtx?.openCreateBrandModal()}>
                  新建品牌
                </Button>
              )
            }
          />
        </div>
      </section>
    );
  }

  const isPrewriteCollapsed =
    Boolean(activeArticle) && !stream.streaming && !viewport.prewriteExpanded;

  const renderLeftPane = (inDrawer: boolean) => (
    <StudioLeftPane
      collapsed={inDrawer ? false : viewport.leftCollapsed}
      hideCollapseToggle={inDrawer}
      onToggleCollapse={viewport.toggleLeftCollapse}
      briefs={briefs}
      briefsLoading={workspaceData.briefsLoading}
      briefStatusFilter={workspaceData.briefStatusFilter}
      onBriefStatusFilterChange={workspaceData.setBriefStatusFilter}
      activeBriefId={linkedBrief?.id ?? null}
      selectedBriefIds={workspaceData.selectedBriefIds}
      onSelectedBriefIdsChange={workspaceData.setSelectedBriefIds}
      onSelectBrief={applyBriefToPrewrite}
      onStartFreeTopic={handleStartFreeTopic}
      onLaunchBatch={workspaceData.handleLaunchBatch}
      batchSubmitting={workspaceData.batchSubmitting}
      batchJobs={workspaceData.batchJobs}
      highlightedBatchJobId={workspaceData.highlightedBatchJobId}
      articles={articles}
      articlesLoading={workspaceData.articlesLoading}
      activeArticleId={activeArticle?.id ?? null}
      articleStatusFilter={workspaceData.articleStatusFilter}
      onArticleStatusFilterChange={workspaceData.setArticleStatusFilter}
      articleTagFilter={workspaceData.articleTagFilter}
      onArticleTagFilterChange={workspaceData.setArticleTagFilter}
      onSelectArticle={applyArticleToCanvas}
      onDeleteArticle={articleActions.handleDeleteArticle}
      readOnly={readOnly}
    />
  );

  const renderRightPane = () => (
    <StudioRightPane
      activeMarket={activeMarket}
      article={activeArticle}
      localBrandName={activeBrandMarket?.localBrandName}
      draftTitle={draftTitle}
      streaming={stream.streaming}
      prewriteExpanded={!isPrewriteCollapsed}
      brandFacts={brandFacts}
      matchedFactIds={matchedFactIds}
      missingSlotCount={missingSlotCount}
      navigatingPublish={articleActions.navigatingPublish}
      onFocusMissingFacts={() => {
        setMobileRightDrawerOpen(false);
        setBatchTbdDrawerOpen(true);
      }}
      onNavigatePublish={() => void articleActions.handleNavigatePublish()}
      draftMarkdown={draftMarkdown}
      aiTasteReport={liveAiTasteReport}
      onOpenHumanize={() => void humanize.handleOpenHumanize()}
      onSaveSeoMeta={articleActions.handleSaveSeoMeta}
      readOnly={readOnly}
      evaluatorSlot={
        slots?.evaluatorSlot ?? (
          <StudioGeoEvaluator
            article={activeArticle}
            evaluation={articleActions.evaluation}
            evaluating={articleActions.evaluating}
            supplementingTerm={articleActions.supplementingTerm}
            readOnly={readOnly}
            streaming={stream.streaming}
            onRefreshEvaluate={articleActions.handleRefreshEvaluate}
            onSupplementFanOut={articleActions.handleSupplementFanOut}
          />
        )
      }
    />
  );

  const gridClassName = [
    'gm-studio-grid',
    viewport.focusMode
      ? 'gm-studio-grid-focus'
      : viewport.isNarrowDrawerViewport
        ? 'gm-studio-grid-narrow'
        : viewport.leftCollapsed
          ? 'gm-studio-grid-left-collapsed'
          : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <section className="gm-studio-page" aria-label="GEO 写作台" data-testid="studio-workspace">
      <ProductLineSelectorPill compact className="gm-studio-pl-bar" disabled={stream.streaming} />
      <div className={gridClassName}>
        {/* Left Pane: Pending Briefs + Batch Queue + History Articles */}
        {!viewport.focusMode && !viewport.isNarrowDrawerViewport ? renderLeftPane(false) : null}

        {/* Center Pane: Collapsible Prewrite Bar + Live SSE Editor & Preview */}
        <section
          ref={centerPaneRef}
          className="gm-studio-pane gm-studio-pane--center"
          aria-label="GEO 流式精写画布"
          data-testid="studio-center-pane"
        >
          <StudioPrewriteBar
            activeMarket={activeMarket}
            targetPrompt={targetPrompt}
            onTargetPromptChange={setTargetPrompt}
            linkedBrief={linkedBrief}
            onClearLinkedBrief={() => {
              setLinkedBrief(null);
              replaceStudioUrlParam('briefId', null);
            }}
            outlineH2={outlineH2}
            recipe={recipe}
            onRecipeChange={setRecipe}
            targetFormat={targetFormat}
            onTargetFormatChange={setTargetFormat}
            lengthPreset={lengthPreset}
            onLengthPresetChange={setLengthPreset}
            promptPreference={workspaceData.promptPreference}
            prefsSaving={workspaceData.prefsSaving}
            onSavePromptPreference={workspaceData.handleSavePromptPreference}
            streaming={stream.streaming}
            streamError={stream.streamError}
            onDismissStreamError={() => stream.setStreamError(null)}
            onStartStream={() => void stream.handleRequestStartStream()}
            onAbortStream={stream.handleAbortStream}
            readOnly={readOnly}
            availableLocales={availableLocales}
            targetLocale={targetLocale}
            onTargetLocaleChange={setTargetLocale}
            collapsed={isPrewriteCollapsed}
            canCollapse={Boolean(activeArticle)}
            onToggleCollapsed={() => setPrewriteExpanded((prev) => !prev)}
            activeProductLineName={activeProductLine?.name ?? null}
            articleSummary={
              activeArticle
                ? {
                    targetPrompt: activeArticle.targetPrompt,
                    recipe: activeArticle.recipe,
                    targetFormat: activeArticle.targetFormat,
                    targetLocale: activeArticle.targetLocale ?? targetLocale,
                  }
                : null
            }
          />

          <StudioEditorCanvas
            article={activeArticle}
            streaming={stream.streaming}
            streamMarkdown={stream.streamMarkdown}
            partialDraft={stream.partialDraft}
            onCopyPartialDraft={() => void stream.handleCopyPartialDraft()}
            onRetryPartialDraft={() => void stream.executeStartStream()}
            onDismissPartialDraft={stream.handleDismissPartialDraft}
            draftTitle={draftTitle}
            draftMarkdown={draftMarkdown}
            dirty={isDirty}
            saving={articleActions.savingArticle}
            onDraftTitleChange={setDraftTitle}
            onDraftMarkdownChange={setDraftMarkdown}
            onSaveArticle={articleActions.handleSaveArticle}
            onBackfillMissingFact={articleActions.handleBackfillMissingFact}
            onOpenBatchMissingFact={() => setBatchTbdDrawerOpen(true)}
            onRewriteSection={articleActions.handleRewriteSection}
            onApplyRewrittenText={articleActions.handleApplyRewrittenText}
            onCursorChange={articleActions.handleEditorCursorChange}
            aiTasteReport={liveAiTasteReport}
            onOpenHumanize={() => void humanize.handleOpenHumanize()}
            readOnly={readOnly}
            focusMode={viewport.focusMode}
            onToggleFocusMode={() => viewport.setFocusMode((v) => !v)}
            isNarrowDrawerViewport={viewport.isNarrowDrawerViewport}
            onOpenLeftDrawer={() => setMobileLeftDrawerOpen(true)}
            onOpenRightDrawer={() => setMobileRightDrawerOpen(true)}
            signedMediaUrlByPath={signedMediaUrlByPath}
            mediaToolbarSlot={
              slots?.mediaToolbarSlot ?? (
                <StudioMediaPopover
                  brandId={activeBrand.id}
                  market={activeMarket}
                  hasArticle={Boolean(activeArticle)}
                  articleTitle={draftTitle || activeArticle?.title}
                  targetPrompt={activeArticle?.targetPrompt || targetPrompt}
                  productLineId={activeArticle?.productLineId ?? activeProductLineId}
                  mediaItems={brandMedia}
                  mediaLoading={brandMediaLoading}
                  readOnly={readOnly}
                  streaming={stream.streaming}
                  onRefreshMedia={articleActions.handleRefreshBrandMedia}
                  onInsertMedia={articleActions.handleInsertMedia}
                  onAiImageGenerated={articleActions.handleAiImageGenerated}
                  onAiImageError={() => {
                    void consoleCtx?.refreshWallet();
                  }}
                />
              )
            }
          />
        </section>

        {/* Right Pane: GEO Checkup & Compliance + Publish Handoff CTA */}
        {!viewport.focusMode && !viewport.isNarrowDrawerViewport ? renderRightPane() : null}
      </div>

      {/* Narrow Viewport Drawers (<= 920px) */}
      {viewport.isNarrowDrawerViewport ? (
        <>
          <Drawer
            placement="left"
            open={viewport.mobileLeftDrawerOpen}
            onClose={() => setMobileLeftDrawerOpen(false)}
            keyboard
            destroyOnHidden
            width={320}
            title="队列"
            classNames={{ body: 'gm-studio-drawer-body' }}
          >
            {renderLeftPane(true)}
          </Drawer>
          <Drawer
            placement="right"
            open={viewport.mobileRightDrawerOpen}
            onClose={() => setMobileRightDrawerOpen(false)}
            keyboard
            destroyOnHidden
            width={340}
            title="体检"
            classNames={{ body: 'gm-studio-drawer-body' }}
          >
            {renderRightPane()}
          </Drawer>
        </>
      ) : null}

      <QuickFactExtractModal
        open={stream.quickExtractModalOpen}
        brandId={activeBrand.id}
        brandName={activeBrand.name}
        market={activeMarket}
        productLineId={activeProductLineId}
        productLineName={activeProductLine?.name ?? null}
        defaultDomain={activeBrandMarket.ownedDomains[0] ?? null}
        truthSignedAt={activeBrand.truthAgreementSignedAt}
        readOnly={readOnly}
        onClose={() => stream.setQuickExtractModalOpen(false)}
        onSkipAndGenerate={() => {
          stream.setQuickExtractModalOpen(false);
          void stream.executeStartStream();
        }}
        onSaved={stream.handleQuickFactsSaved}
      />

      <StudioBatchTbdDrawer
        open={batchTbdDrawerOpen}
        articleId={activeArticle?.id ?? null}
        groups={missingSlotGroups}
        readOnly={readOnly}
        productLines={state.productLines.map((line) => ({
          id: line.id,
          name: resolveProductLineDisplayLabel(line, activeMarket),
        }))}
        defaultProductLineId={activeArticle?.productLineId ?? activeProductLineId ?? null}
        onClose={() => setBatchTbdDrawerOpen(false)}
        onSubmit={articleActions.handleBatchBackfillMissingFacts}
      />

      <StudioHumanizeModal
        open={humanize.humanizeOpen}
        preset={humanize.humanizePreset}
        originalMarkdown={humanize.humanizeBaselineMarkdown}
        loading={humanize.humanizeLoading}
        applying={humanize.humanizeApplying}
        result={humanize.humanizeResult}
        error={humanize.humanizeError}
        readOnly={readOnly}
        onPresetChange={humanize.handlePresetChange}
        onRerun={humanize.handleRerunHumanize}
        onApply={humanize.handleApplyHumanize}
        onClose={humanize.closeHumanize}
      />
    </section>
  );
}
