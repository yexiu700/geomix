'use client';

import type { GeoMarket, VisibilityScheduleRecord } from '@geomix/shared';
import {
  BRAND_MAX_COMPETITORS,
  formatVisibilityScheduleSummary,
  isNoAiOverviewObservation,
  isNonCounterableCitationUrl,
  readProductLineMarketCompetitors,
} from '@geomix/shared';
import { Button, Skeleton, Tabs, Tooltip } from 'antd';
import type { JSX } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { updateBrandMarket, updateBrandProductLine } from '../../lib/brands';
import { GEO_MARKET_SHORT } from '../../lib/short-labels';
import { invalidateFreshness, useTabFreshness } from '../../lib/tab-freshness';
import {
  fetchVisibilitySchedule,
  filterEnginesForMarket,
  isSafeHttpUrl,
} from '../../lib/visibility';
import {
  selectActiveBrand,
  selectActiveBrandMarket,
  selectActiveProductLine,
  useWorkspaceStore,
} from '../../lib/workspace-store';
import { ProductLineSelectorPill } from '../brands/product-line-selector-pill';
import { BriefListPanel } from '../briefs/brief-list-panel';
import { CitationCounterModal } from '../briefs/citation-counter-modal';
import { GeoBriefDrawer } from '../briefs/geo-brief-drawer';
import { useUxFeedback } from '../crud/ux-feedback';
import { SignalError, SignalSkeleton } from '../geo/primitives';
import { useConsoleContext } from '../shell/console-context';
import { EmptyState, KpiStrip, PageHeader } from '../ui';
import { useVisibilityBriefs } from './use-visibility-briefs';
import { useVisibilityRuns } from './use-visibility-runs';
import { useVisibilityTelemetry } from './use-visibility-telemetry';
import { VisibilityCitationsTab } from './visibility-citations-tab';
import { VisibilityNearMissPanel } from './visibility-near-miss-panel';
import { VisibilityOverviewTab } from './visibility-overview-tab';
import { VisibilityRunsTab } from './visibility-runs-tab';
import { VisibilityScheduleDrawer } from './visibility-schedule-drawer';
import {
  DAY_WINDOWS,
  buildVisibilityContextKey,
  extractErrorMessage,
  readInitialTab,
  syncUrlParams,
  type VisibilityTabKey,
} from './visibility-workspace-helpers';

export function VisibilityWorkspace(): JSX.Element {
  const consoleCtx = useConsoleContext();
  const feedback = useUxFeedback();
  const state = useWorkspaceStore();
  const activeBrand = selectActiveBrand(state);
  const activeBrandMarket = selectActiveBrandMarket(state);
  const activeProductLine = selectActiveProductLine(state);
  const activeBrandId = activeBrand?.id ?? null;
  const activeMarket: GeoMarket = activeBrandMarket?.market ?? state.activeMarket;
  const activeProductLineId = state.activeProductLineId;
  const readOnly = Boolean(consoleCtx?.readOnly);

  const [activeTab, setActiveTab] = useState<VisibilityTabKey>(() => readInitialTab());
  const [schedule, setSchedule] = useState<VisibilityScheduleRecord | null>(null);
  const [scheduleLoading, setScheduleLoading] = useState(false);
  const [scheduleDrawerOpen, setScheduleDrawerOpen] = useState(false);

  useEffect(() => {
    if (!activeBrandId || !activeBrandMarket?.id) {
      setSchedule(null);
      setScheduleLoading(false);
      return;
    }
    const controller = new AbortController();
    setScheduleLoading(true);
    fetchVisibilitySchedule(activeBrandId, activeMarket, { signal: controller.signal })
      .then((res) => {
        if (!controller.signal.aborted) {
          setSchedule(res);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setSchedule(null);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setScheduleLoading(false);
        }
      });
    return () => {
      controller.abort();
    };
  }, [activeBrandId, activeBrandMarket?.id, activeMarket, state.contextEpoch]);

  const currentContextKey = buildVisibilityContextKey(
    activeBrandId,
    activeMarket,
    activeProductLineId,
  );
  const contextSeqRef = useRef(0);
  const prevContextKeyRef = useRef<string | null>(null);

  const telemetry = useVisibilityTelemetry({
    activeBrandId,
    activeMarket,
    activeProductLineId,
    contextSeqRef,
  });

  const briefs = useVisibilityBriefs({
    activeBrandId,
    activeMarket,
    activeProductLineId,
    readOnly,
    contextSeqRef,
    feedback,
    navigateWorkspace: consoleCtx?.navigateWorkspace,
    refreshWallet: consoleCtx?.refreshWallet,
    onClearFanOuts: () => telemetry.setSelectedFanOuts([]),
  });

  const runs = useVisibilityRuns({
    activeBrandId,
    activeMarket,
    activeProductLineId,
    currentContextKey,
    readOnly,
    contextSeqRef,
    engines: telemetry.engines,
    checkedEngines: telemetry.checkedEngines,
    feedback,
    refreshWallet: consoleCtx?.refreshWallet,
    onRunsSettled: (seq) => {
      if (!activeBrandId) return;
      void telemetry.reloadAnalytics(activeBrandId, activeMarket, seq);
      briefs.schedulePostRunBriefRefresh(activeBrandId, activeMarket, seq, activeProductLineId);
      void consoleCtx?.refreshWallet();
    },
    onRunDeleted: (seq) => {
      if (!activeBrandId) return;
      void telemetry.reloadAnalytics(activeBrandId, activeMarket, seq);
    },
  });

  // Destructure stable callbacks so unmount & master context effects depend only on stable refs/context keys
  const { abortTelemetry, resetTelemetry, stopTelemetryLoading, loadInitialTelemetry } = telemetry;
  const {
    abortRuns,
    abortRunDetail,
    clearRunDetail,
    resetRuns,
    stopRunsLoading,
    loadRuns,
    loadRunDetail,
  } = runs;
  const { abortBriefs, resetBriefs, stopBriefsLoading, loadBriefs } = briefs;

  const abortAllControllers = useCallback(() => {
    abortTelemetry();
    abortRuns();
    abortBriefs();
  }, [abortBriefs, abortRuns, abortTelemetry]);

  // Cleanup on unmount
  useEffect(() => () => abortAllControllers(), [abortAllControllers]);

  // Synchronous reset + fresh load on global brand/market/productLine/epoch switch
  useEffect(() => {
    abortAllControllers();
    contextSeqRef.current += 1;
    const seq = contextSeqRef.current;

    const nextContextKey = buildVisibilityContextKey(
      activeBrandId,
      activeMarket,
      activeProductLineId,
    );
    const contextChanged =
      prevContextKeyRef.current !== null && prevContextKeyRef.current !== nextContextKey;
    prevContextKeyRef.current = nextContextKey;

    resetTelemetry(contextChanged);
    resetRuns(contextChanged, nextContextKey);
    resetBriefs();

    if (contextChanged) {
      syncUrlParams({ runId: null, observationId: null, excludeDomains: null });
    }

    const activeBrandMarketId = activeBrandMarket?.id ?? null;
    if (!activeBrandId || !activeBrandMarketId) {
      stopTelemetryLoading();
      stopRunsLoading();
      stopBriefsLoading();
      return;
    }

    loadInitialTelemetry(activeBrandId, activeMarket, seq, activeProductLineId);
    void loadRuns(
      activeBrandId,
      activeMarket,
      seq,
      { page: 1, status: '', keyword: '' },
      false,
      activeProductLineId,
    );
    void loadBriefs(
      activeBrandId,
      activeMarket,
      seq,
      { status: 'OPEN', sourceType: '' },
      false,
      activeProductLineId,
    );
  }, [
    abortAllControllers,
    activeBrandId,
    activeBrandMarket?.id,
    activeMarket,
    activeProductLineId,
    loadBriefs,
    loadInitialTelemetry,
    loadRuns,
    resetBriefs,
    resetRuns,
    resetTelemetry,
    state.contextEpoch,
    stopBriefsLoading,
    stopRunsLoading,
    stopTelemetryLoading,
  ]);

  // Load selected run detail AFTER master context reset/seq bump so initial ?runId= deep links use the current seq
  useEffect(() => {
    if (!activeBrandId || !runs.activeRunId) {
      clearRunDetail();
      return;
    }
    const seq = contextSeqRef.current;
    void loadRunDetail(activeBrandId, runs.activeRunId, activeMarket, seq, false);
    return () => {
      abortRunDetail();
    };
  }, [
    abortRunDetail,
    activeBrandId,
    activeMarket,
    clearRunDetail,
    loadRunDetail,
    runs.activeRunId,
  ]);

  useTabFreshness({
    active: true,
    domains: ['visibility-runs', 'brands', 'product-lines', 'briefs', 'publish-records'],
    onRefresh: async () => {
      if (!activeBrandId) return;
      const seq = contextSeqRef.current;
      await Promise.all([
        telemetry.reloadAnalytics(activeBrandId, activeMarket, seq),
        runs.loadRuns(
          activeBrandId,
          activeMarket,
          seq,
          { page: runs.runsPage, status: runs.statusFilter, keyword: runs.keywordFilter },
          true,
          activeProductLineId,
        ),
        briefs.loadBriefs(
          activeBrandId,
          activeMarket,
          seq,
          briefs.briefFilterRef.current,
          true,
          activeProductLineId,
        ),
      ]);
    },
  });

  const handleTabChange = (nextKey: string) => {
    const tab = (
      nextKey === 'runs' || nextKey === 'citations' ? nextKey : 'overview'
    ) as VisibilityTabKey;
    const prevTab = activeTab;
    setActiveTab(tab);
    syncUrlParams({ tab });
    if (tab === 'overview' && prevTab !== 'overview' && activeBrandId && activeBrandMarket?.id) {
      void briefs.loadBriefs(
        activeBrandId,
        activeMarket,
        contextSeqRef.current,
        { status: briefs.briefStatusFilter, sourceType: briefs.briefSourceFilter },
        true,
        activeProductLineId,
      );
    }
  };

  const handleNavigateToObservation = ({
    runId,
    observationId,
  }: {
    runId: string;
    observationId: string;
  }) => {
    briefs.setActiveBrief(null);
    setActiveTab('runs');
    runs.selectRunAndObservation(runId, observationId);
    syncUrlParams({ tab: 'runs', runId, observationId });
  };

  const userPickedTraceRunRef = useRef(false);

  // In "信源拓扑" tab, auto-select the latest run with successful observations (doneCount > 0)
  // so a newly queued 0/50 run does not turn the topology graph into a misleading empty state (#506).
  useEffect(() => {
    if (activeTab !== 'citations' || userPickedTraceRunRef.current) return;
    if (runs.runs.length === 0) return;
    const currentRun = runs.runs.find((r) => r.id === runs.activeRunId);
    if (currentRun && currentRun.doneCount > 0) return;
    const bestTraceRun = runs.runs.find((r) => r.doneCount > 0);
    if (bestTraceRun && bestTraceRun.id !== runs.activeRunId) {
      runs.handleSelectRun(bestTraceRun.id);
    }
  }, [activeTab, runs]);

  const handleJumpToRunsCreate = () => {
    setActiveTab('runs');
    syncUrlParams({ tab: 'runs' });
    if (typeof document !== 'undefined') {
      window.setTimeout(() => {
        document.getElementById('vis-prompts-textarea')?.focus();
      }, 60);
    }
  };

  const brandProductLines = useMemo(
    () => (state.productLinesBrandId === activeBrandId ? state.productLines : []),
    [activeBrandId, state.productLines, state.productLinesBrandId],
  );

  const configuredCompetitorNames = useMemo(() => {
    const names = new Set<string>();
    const addComp = (comp: { name: string; aliases?: readonly string[] }) => {
      if (comp.name?.trim()) names.add(comp.name.trim());
      for (const alias of comp.aliases ?? []) {
        if (alias?.trim()) names.add(alias.trim());
      }
    };
    for (const comp of activeBrandMarket?.competitors ?? []) {
      addComp(comp);
    }
    for (const line of brandProductLines) {
      const lineComps = readProductLineMarketCompetitors(line.competitorsJson, activeMarket);
      for (const comp of lineComps) {
        addComp(comp);
      }
    }
    return [...names];
  }, [activeBrandMarket?.competitors, activeMarket, brandProductLines]);

  const handleAddDiscoveredCompetitor = useCallback(
    async (rawName: string) => {
      const trimmed = rawName.replace(/\s+/g, ' ').trim();
      if (!trimmed || !activeBrandId || !activeBrandMarket || readOnly) return;
      if (configuredCompetitorNames.some((n) => n.trim().toLowerCase() === trimmed.toLowerCase())) {
        feedback.notifySuccess('该竞品已在监控列表中');
        return;
      }
      try {
        if (activeProductLine) {
          const lineComps = readProductLineMarketCompetitors(
            activeProductLine.competitorsJson,
            activeMarket,
          );
          const baseList = lineComps.length > 0 ? lineComps : (activeBrandMarket.competitors ?? []);
          if (baseList.length >= BRAND_MAX_COMPETITORS) {
            feedback.notifyError(`单产品线竞品数量上限为 ${BRAND_MAX_COMPETITORS} 个`);
            return;
          }
          const nextComps = [...baseList, { name: trimmed, aliases: [], domains: [] }];
          await updateBrandProductLine(activeBrandId, activeProductLine.id, {
            competitorsJson: {
              ...(activeProductLine.competitorsJson ?? {}),
              [activeMarket]: nextComps,
            },
          });
        } else {
          const baseList = activeBrandMarket.competitors ?? [];
          if (baseList.length >= BRAND_MAX_COMPETITORS) {
            feedback.notifyError(`品牌竞品数量上限为 ${BRAND_MAX_COMPETITORS} 个`);
            return;
          }
          await updateBrandMarket(activeBrandId, activeMarket, {
            competitors: [...baseList, { name: trimmed, aliases: [], domains: [] }],
          });
        }
        await Promise.all([
          useWorkspaceStore.getState().loadBrands({
            storage: window.sessionStorage,
            persistStorage: window.localStorage,
          }),
          useWorkspaceStore
            .getState()
            .loadProductLines?.(activeBrandId, { storage: window.sessionStorage }),
        ]);
        invalidateFreshness('brands', 'product-lines', 'visibility-runs');
        feedback.notifySuccess(`已加入竞品「${trimmed}」`);
      } catch (err) {
        feedback.notifyError(extractErrorMessage(err, '加入竞品失败，请稍后重试'));
      }
    },
    [
      activeBrandId,
      activeBrandMarket,
      activeMarket,
      activeProductLine,
      configuredCompetitorNames,
      feedback,
      readOnly,
    ],
  );

  // Cold-load skeleton (ZERO 0% / 0 点 / 免费体验期 flash!)
  if (state.brandsLoading) {
    return (
      <section
        className="gm-vis-page"
        aria-label="可见度诊断"
        aria-busy="true"
        data-testid="visibility-loading"
      >
        <div className="gm-panel">
          <Skeleton active title={{ width: '28%' }} paragraph={{ rows: 1 }} />
        </div>
        <KpiStrip items={[]} loading skeletonCount={4} aria-label="可见度核心指标加载中" />
        <div className="gm-panel">
          <SignalSkeleton variant="block" height={300} />
        </div>
      </section>
    );
  }

  if (state.brandsError) {
    return (
      <section className="gm-vis-page" aria-label="可见度诊断">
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
      <section className="gm-vis-page" aria-label="可见度诊断">
        <EmptyState
          size="full"
          title="暂无品牌"
          description="先用 60 秒完成品牌与竞品配置，即可开启国内 4 引擎与海外 5 引擎 AI 可见度诊断。"
          action={
            readOnly ? undefined : (
              <Button type="primary" onClick={() => consoleCtx?.openCreateBrandModal()}>
                新建品牌
              </Button>
            )
          }
        />
      </section>
    );
  }

  const missingMarket: GeoMarket | null =
    activeBrand.markets.length < 2 ? (activeMarket === 'CN' ? 'GLOBAL' : 'CN') : null;

  const nearMissPanelNode = (
    <VisibilityNearMissPanel
      data={telemetry.nearMiss}
      loading={telemetry.nearMissLoading}
      error={telemetry.nearMissError}
      tierFilter={telemetry.nearMissTierFilter}
      onTierFilterChange={telemetry.handleNearMissTierChange}
      ownershipFilter={telemetry.nearMissOwnershipFilter}
      onOwnershipFilterChange={telemetry.handleNearMissOwnershipChange}
      onResetFilters={telemetry.handleResetNearMissFilters}
      onRetry={() => {
        if (!activeBrandId) return;
        void telemetry.loadNearMiss(
          activeBrandId,
          activeMarket,
          contextSeqRef.current,
          telemetry.days,
          telemetry.nearMissFilterRef.current.tier,
          telemetry.nearMissFilterRef.current.ownership,
          activeProductLineId,
        );
      }}
      readOnly={readOnly}
      boostingItemId={
        briefs.generatingBriefKey?.startsWith('near-miss:')
          ? briefs.generatingBriefKey.slice(10)
          : null
      }
      onBoostItem={(item) => void briefs.handleBoostFromNearMiss(item)}
    />
  );

  const activeMarketEngines = filterEnginesForMarket(telemetry.engines, activeMarket);

  const tabItems = [
    {
      key: 'overview',
      label: <span data-testid="visibility-tab-overview">总览</span>,
      children: (
        <VisibilityOverviewTab
          activeMarket={activeMarket}
          days={telemetry.days}
          overview={telemetry.overview}
          opportunities={telemetry.opportunities}
          loading={telemetry.overviewLoading}
          error={telemetry.overviewError}
          selectedEngine={telemetry.selectedEngine}
          marketEngines={activeMarketEngines}
          productLines={brandProductLines}
          activeProductLineId={activeProductLineId}
          onSelectProductLine={(lineId) =>
            useWorkspaceStore.getState().setActiveProductLine(lineId)
          }
          onSelectEngine={telemetry.handleSelectEngine}
          onInspectRuns={(engine) => {
            setActiveTab('runs');
            const targetRun =
              runs.runs.find((r) => r.status === 'COMPLETED' && r.doneCount > 0) ??
              runs.runs.find((r) => r.status === 'PARTIAL' && r.doneCount > 0) ??
              runs.runs.find((r) => r.doneCount > 0) ??
              runs.runs[0];
            if (targetRun) {
              runs.handleSelectRun(targetRun.id);
              runs.setObsEngineFilter(engine ?? '');
              syncUrlParams({ tab: 'runs', runId: targetRun.id, observationId: null });
            } else {
              runs.setObsEngineFilter(engine ?? '');
              syncUrlParams({ tab: 'runs' });
            }
          }}
          onRetry={() => {
            if (!activeBrandId) return;
            void telemetry.loadOverview(
              activeBrandId,
              activeMarket,
              contextSeqRef.current,
              telemetry.days,
              telemetry.selectedEngine,
              activeProductLineId,
            );
          }}
          onSwitchToRuns={handleJumpToRunsCreate}
          readOnly={readOnly}
          briefsSlot={
            <BriefListPanel
              briefs={briefs.briefs}
              total={briefs.briefsTotal}
              loading={briefs.briefsLoading}
              error={briefs.briefsError}
              onRetry={() => {
                if (!activeBrandId) return;
                void briefs.loadBriefs(
                  activeBrandId,
                  activeMarket,
                  contextSeqRef.current,
                  briefs.briefFilterRef.current,
                  false,
                  activeProductLineId,
                );
              }}
              sourceFilter={briefs.briefSourceFilter}
              onSourceFilterChange={briefs.handleBriefSourceFilterChange}
              statusFilter={briefs.briefStatusFilter}
              onStatusFilterChange={briefs.handleBriefStatusFilterChange}
              selectedBriefIds={briefs.selectedBriefIds}
              onSelectedBriefIdsChange={briefs.setSelectedBriefIds}
              gaps={telemetry.opportunities?.gaps ?? []}
              generatingGapPrompt={
                briefs.generatingBriefKey?.startsWith('gap:')
                  ? briefs.generatingBriefKey.slice(4)
                  : null
              }
              onGenerateFromGap={briefs.handleGenerateFromGap}
              readOnly={readOnly}
              completedChecks={telemetry.overview?.metrics?.completedChecks ?? 0}
              onOpenBrief={(brief) => briefs.setActiveBrief(brief)}
              onWriteBrief={briefs.handleNavigateToStudioWithBrief}
              onDismissBrief={briefs.handleDismissBrief}
              onBatchWrite={(ids) => {
                void briefs.handleBatchWriteBriefs(ids);
              }}
              batchSubmitting={briefs.batchSubmitting}
              onSwitchToRuns={handleJumpToRunsCreate}
              onRefresh={() => {
                if (!activeBrandId) return;
                void briefs.loadBriefs(
                  activeBrandId,
                  activeMarket,
                  contextSeqRef.current,
                  briefs.briefFilterRef.current,
                  false,
                  activeProductLineId,
                );
              }}
            />
          }
          nearMissSlot={activeTab === 'overview' ? nearMissPanelNode : null}
        />
      ),
    },
    {
      key: 'runs',
      label: <span data-testid="visibility-tab-runs">监测</span>,
      children: (
        <VisibilityRunsTab
          activeMarket={activeMarket}
          activeBrandMarket={activeBrandMarket}
          activeProductLine={activeProductLine}
          readOnly={readOnly}
          runName={runs.runName}
          onRunNameChange={runs.setRunName}
          promptsText={runs.promptsText}
          onPromptsTextChange={runs.setPromptsText}
          engines={telemetry.engines}
          enginesLoading={telemetry.enginesLoading}
          enginesError={telemetry.enginesError}
          onRetryEngines={() => {
            if (!activeBrandId) return;
            void telemetry.loadEngines(activeBrandId, activeMarket, contextSeqRef.current);
          }}
          checkedEngines={telemetry.checkedEngines}
          onCheckedEnginesChange={telemetry.setCheckedEngines}
          submitting={runs.submitting}
          submitError={runs.submitError}
          onSubmitRun={() => void runs.handleSubmitRun()}
          runs={runs.runs}
          runsTotal={runs.runsTotal}
          runsPage={runs.runsPage}
          runsPageSize={runs.runsPageSize}
          runsLoading={runs.runsLoading}
          runsError={runs.runsError}
          statusFilter={runs.statusFilter}
          keywordFilter={runs.keywordFilter}
          onStatusFilterChange={(next) => runs.handleRunsFilterChange({ page: 1, status: next })}
          onKeywordFilterChange={(next) => runs.handleRunsFilterChange({ page: 1, keyword: next })}
          onPageChange={(page) => runs.handleRunsFilterChange({ page })}
          onRefreshRuns={() => {
            if (!activeBrandId) return;
            void runs.loadRuns(
              activeBrandId,
              activeMarket,
              contextSeqRef.current,
              { page: runs.runsPage, status: runs.statusFilter, keyword: runs.keywordFilter },
              false,
              activeProductLineId,
            );
          }}
          activeRunId={runs.activeRunId}
          activeRunDetail={runs.activeRunDetail}
          runDetailLoading={runs.runDetailLoading}
          runDetailError={runs.runDetailError}
          onSelectRun={runs.handleSelectRun}
          onPauseRun={(run) => void runs.handlePauseRun(run)}
          onResumeRun={(run) => void runs.handleResumeRun(run)}
          onRetryRun={(run, input) => void runs.handleRetryRun(run, input)}
          onCancelRun={runs.handleCancelRun}
          onDeleteRun={runs.handleDeleteRun}
          actionLoadingRunId={runs.actionLoadingRunId}
          obsEngineFilter={runs.obsEngineFilter}
          onObsEngineFilterChange={runs.setObsEngineFilter}
          obsMentionFilter={runs.obsMentionFilter}
          onObsMentionFilterChange={runs.setObsMentionFilter}
          obsSentimentFilter={runs.obsSentimentFilter}
          onObsSentimentFilterChange={runs.setObsSentimentFilter}
          onResetObsFilters={runs.resetObsFilters}
          selectedObservationId={runs.targetObservationId}
          onSelectObservation={runs.handleSelectObservation}
          configuredCompetitorNames={configuredCompetitorNames}
          onAddDiscoveredCompetitor={readOnly ? undefined : handleAddDiscoveredCompetitor}
          renderObservationAction={(obs) => {
            const notSuccess = obs.status !== 'SUCCESS';
            const isNoAiOverview = isNoAiOverviewObservation(obs);
            const emptyAnswer = !obs.answerText?.trim();
            const unavailableReason = notSuccess
              ? '该条观测未采集成功，无法基于其生成写作意见'
              : isNoAiOverview
                ? '该问句未触发 Google AI Overview，无需生成缺失写作意见'
                : emptyAnswer
                  ? '该条观测暂无有效 AI 回答正文，无法生成写作意见'
                  : null;
            const disabled =
              readOnly || briefs.generatingBriefKey !== null || unavailableReason !== null;
            const btn = (
              <Button
                size="small"
                data-testid="answer-brief-btn"
                disabled={disabled}
                loading={briefs.generatingBriefKey === `obs:${obs.id}`}
                onClick={() => briefs.handleGenerateFromObservation(obs)}
              >
                生成意见
              </Button>
            );
            return unavailableReason ? (
              <Tooltip title={unavailableReason}>
                <span className="gm-inline-tooltip-wrap">{btn}</span>
              </Tooltip>
            ) : (
              btn
            );
          }}
        />
      ),
    },
    {
      key: 'citations',
      label: <span data-testid="visibility-tab-citations">信源</span>,
      children: (
        <VisibilityCitationsTab
          citations={telemetry.citations}
          citationsLoading={telemetry.citationsLoading}
          citationsError={telemetry.citationsError}
          sourceFilter={telemetry.sourceFilter}
          onSourceFilterChange={telemetry.handleSourceFilterChange}
          onRetryCitations={() => {
            if (!activeBrandId) return;
            void telemetry.loadCitations(
              activeBrandId,
              activeMarket,
              contextSeqRef.current,
              telemetry.days,
              telemetry.sourceFilter,
              activeProductLineId,
            );
          }}
          excludedDomains={telemetry.excludedDomains}
          onExcludedDomainsChange={telemetry.handleExcludedDomainsChange}
          domainMetaLookup={telemetry.citationDomainMeta}
          runs={runs.runs}
          productLines={brandProductLines}
          activeMarket={activeMarket}
          traceRunId={runs.activeRunId}
          onTraceRunChange={(runId) => {
            userPickedTraceRunRef.current = true;
            runs.handleSelectRun(runId);
          }}
          traceObservations={
            runs.activeRunDetail?.id === runs.activeRunId ? runs.activeRunDetail.observations : []
          }
          traceLoading={runs.runDetailLoading}
          onInspectObservationInRunsTab={() => {
            setActiveTab('runs');
            syncUrlParams({ tab: 'runs' });
          }}
          opportunities={telemetry.opportunities}
          opportunitiesLoading={telemetry.opportunitiesLoading}
          opportunitiesError={telemetry.opportunitiesError}
          onRetryOpportunities={() => {
            if (!activeBrandId) return;
            void telemetry.loadOpportunities(
              activeBrandId,
              activeMarket,
              contextSeqRef.current,
              telemetry.days,
              activeProductLineId,
            );
          }}
          selectedFanOuts={telemetry.selectedFanOuts}
          onSelectedFanOutsChange={telemetry.setSelectedFanOuts}
          renderCitationAction={(row) =>
            row.sourceKind !== 'OWNED' &&
            isSafeHttpUrl(row.url) &&
            !isNonCounterableCitationUrl(row.url) ? (
              <Button
                size="small"
                data-testid="citation-counter-btn"
                disabled={readOnly || briefs.generatingBriefKey !== null}
                loading={briefs.generatingBriefKey === `cite:${row.key}`}
                onClick={() => void briefs.handleGenerateFromCitation(row)}
              >
                反制重写
              </Button>
            ) : null
          }
          renderFanOutBatchAction={(selectedQueries) => (
            <Button
              size="small"
              data-testid="fanout-cluster-btn"
              disabled={
                readOnly || selectedQueries.length === 0 || briefs.generatingBriefKey !== null
              }
              loading={briefs.generatingBriefKey === 'fanout:cluster'}
              onClick={() => briefs.handleGenerateFromFanOuts(selectedQueries)}
            >
              合并意见
            </Button>
          )}
        />
      ),
    },
  ];

  const scheduleButtonLabel = schedule?.enabled
    ? formatVisibilityScheduleSummary(schedule)
    : '定时观测';

  return (
    <section
      className="gm-vis-page"
      aria-label="可见度诊断"
      data-testid="visibility-workspace"
      data-brand-id={activeBrand.id}
      data-market={activeMarket}
    >
      <PageHeader
        title="诊断"
        tags={
          <>
            <span className="gm-vis-context-chip">
              {activeBrandMarket.localBrandName || activeBrand.name}
            </span>
            <span className="gm-vis-context-chip gm-vis-context-chip--muted">
              {GEO_MARKET_SHORT[activeMarket]} · {activeBrandMarket.locale}
            </span>
          </>
        }
        extra={
          <>
            <div className="gm-vis-day-group" role="group" aria-label="统计时间窗口">
              {DAY_WINDOWS.map((d) => (
                <button
                  key={d}
                  type="button"
                  className={`gm-day-pill${telemetry.days === d ? ' gm-day-pill-active' : ''}`}
                  onClick={() => telemetry.handleDaysChange(d)}
                >
                  {d} 天
                </button>
              ))}
            </div>
            <Button
              size="small"
              data-testid="visibility-schedule-btn"
              className={
                schedule?.enabled
                  ? 'gm-vis-schedule-btn gm-vis-schedule-btn--active'
                  : 'gm-vis-schedule-btn'
              }
              onClick={() => setScheduleDrawerOpen(true)}
            >
              {schedule?.enabled ? (
                <span className="gm-vis-schedule-dot" aria-hidden="true" />
              ) : null}
              {scheduleButtonLabel}
            </Button>
            {missingMarket && !readOnly ? (
              <Button size="small" onClick={() => consoleCtx?.openEnableMarketModal(missingMarket)}>
                {missingMarket === 'GLOBAL' ? '开启海外' : '开启国内'}
              </Button>
            ) : null}
          </>
        }
        action={
          activeTab === 'runs' ? undefined : (
            <Button
              type={
                activeTab === 'overview' && briefs.selectedBriefIds.length >= 2
                  ? 'default'
                  : 'primary'
              }
              disabled={readOnly}
              onClick={handleJumpToRunsCreate}
            >
              发起监测
            </Button>
          )
        }
      />

      {/* Progressive Multi-Product-Line Switcher (renders null for single-category brands) */}
      <ProductLineSelectorPill />

      {/* 3-Tab Workspace */}
      <Tabs
        activeKey={activeTab}
        onChange={handleTabChange}
        items={tabItems}
        className="gm-vis-tabs"
      />

      {/* Scheduled Visibility Configuration Drawer */}
      {activeBrandId ? (
        <VisibilityScheduleDrawer
          open={scheduleDrawerOpen}
          brandId={activeBrandId}
          market={activeMarket}
          schedule={schedule}
          loading={scheduleLoading}
          productLines={brandProductLines}
          engines={telemetry.engines}
          readOnly={readOnly}
          onClose={() => setScheduleDrawerOpen(false)}
          onSaved={(saved) => setSchedule(saved)}
        />
      ) : null}

      {/* M3 Diagnosis-to-Brief Drawer */}
      <GeoBriefDrawer
        open={Boolean(briefs.activeBrief)}
        brief={briefs.activeBrief}
        brandFacts={briefs.brandFacts}
        brandFactsLoading={briefs.brandFactsLoading}
        readOnly={readOnly}
        onClose={() => briefs.setActiveBrief(null)}
        onSave={briefs.handleSaveBrief}
        onDismiss={briefs.handleDismissBrief}
        onWrite={briefs.handleNavigateToStudioWithBrief}
        onNavigateToObservation={handleNavigateToObservation}
      />

      {/* M4-B Anti-Scrape Pasted-Content Fallback Modal */}
      {activeBrandId ? (
        <CitationCounterModal
          open={Boolean(briefs.citationFallback)}
          brandId={activeBrandId}
          market={activeMarket}
          productLineId={activeProductLineId}
          readOnly={readOnly}
          mode="fallback"
          initialUrl={briefs.citationFallback?.url ?? ''}
          initialTitle={briefs.citationFallback?.title ?? ''}
          initialTargetPrompt={briefs.citationFallback?.title ?? ''}
          initialErrorMessage={briefs.citationFallback?.errorMessage ?? null}
          onClose={() => briefs.setCitationFallback(null)}
          onCreated={briefs.handleFallbackBriefCreated}
        />
      ) : null}
    </section>
  );
}
