'use client';

import type {
  CitationSourceKind,
  GeoMarket,
  NearMissListResponse,
  NearMissTier,
  VisibilityCitationListResponse,
  VisibilityEngineAvailabilityItem,
  VisibilityEngineKey,
  VisibilityOpportunitiesResponse,
  VisibilityOverviewResponse,
} from '@geomix/shared';
import { type MutableRefObject, useCallback, useRef, useState } from 'react';
import {
  fetchVisibilityCitations,
  fetchVisibilityEngines,
  fetchVisibilityNearMiss,
  fetchVisibilityOpportunities,
  fetchVisibilityOverview,
  filterEnginesForMarket,
} from '../../lib/visibility';
import {
  mergeCitationDomainMeta,
  normalizeExcludedDomainsList,
  type CitationDomainMeta,
} from './visibility-citations-helpers';
import type { NearMissOwnershipFilter } from './visibility-near-miss-panel';
import {
  extractErrorMessage,
  isAbortError,
  readInitialExcludedDomains,
  syncUrlParams,
} from './visibility-workspace-helpers';

export interface UseVisibilityTelemetryOptions {
  activeBrandId: string | null;
  activeMarket: GeoMarket;
  activeProductLineId: string | null;
  contextSeqRef: MutableRefObject<number>;
}

export function useVisibilityTelemetry({
  activeBrandId,
  activeMarket,
  activeProductLineId,
  contextSeqRef,
}: UseVisibilityTelemetryOptions) {
  const [days, setDays] = useState<number>(14);
  const [selectedEngine, setSelectedEngine] = useState<VisibilityEngineKey | undefined>(undefined);

  // Overview state
  const [overview, setOverview] = useState<VisibilityOverviewResponse | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [overviewError, setOverviewError] = useState<string | null>(null);

  // Engines state
  const [engines, setEngines] = useState<VisibilityEngineAvailabilityItem[]>([]);
  const [enginesLoading, setEnginesLoading] = useState(false);
  const [enginesError, setEnginesError] = useState<string | null>(null);
  const [checkedEngines, setCheckedEngines] = useState<VisibilityEngineKey[]>([]);

  // Citations & Fan-Out state
  const [citations, setCitations] = useState<VisibilityCitationListResponse | null>(null);
  const [citationsLoading, setCitationsLoading] = useState(false);
  const [citationsError, setCitationsError] = useState<string | null>(null);
  const [sourceFilter, setSourceFilter] = useState<CitationSourceKind | undefined>(undefined);
  const [excludedDomains, setExcludedDomains] = useState<string[]>(() =>
    readInitialExcludedDomains(),
  );
  const [citationDomainMeta, setCitationDomainMeta] = useState<Map<string, CitationDomainMeta>>(
    () => new Map(),
  );

  const [opportunities, setOpportunities] = useState<VisibilityOpportunitiesResponse | null>(null);
  const [opportunitiesLoading, setOpportunitiesLoading] = useState(false);
  const [opportunitiesError, setOpportunitiesError] = useState<string | null>(null);
  const [selectedFanOuts, setSelectedFanOuts] = useState<string[]>([]);

  // v2.2 Near-Miss state
  const [nearMiss, setNearMiss] = useState<NearMissListResponse | null>(null);
  const [nearMissLoading, setNearMissLoading] = useState(false);
  const [nearMissError, setNearMissError] = useState<string | null>(null);
  const [nearMissTierFilter, setNearMissTierFilter] = useState<NearMissTier | undefined>(undefined);
  const [nearMissOwnershipFilter, setNearMissOwnershipFilter] =
    useState<NearMissOwnershipFilter>('ALL');

  const overviewCtrlRef = useRef<AbortController | null>(null);
  const enginesCtrlRef = useRef<AbortController | null>(null);
  const citationsCtrlRef = useRef<AbortController | null>(null);
  const opportunitiesCtrlRef = useRef<AbortController | null>(null);
  const nearMissCtrlRef = useRef<AbortController | null>(null);

  const daysRef = useRef(days);
  daysRef.current = days;
  const nearMissFilterRef = useRef<{
    tier: NearMissTier | undefined;
    ownership: NearMissOwnershipFilter;
  }>({ tier: nearMissTierFilter, ownership: nearMissOwnershipFilter });
  nearMissFilterRef.current = { tier: nearMissTierFilter, ownership: nearMissOwnershipFilter };

  const abortTelemetry = useCallback(() => {
    overviewCtrlRef.current?.abort();
    enginesCtrlRef.current?.abort();
    citationsCtrlRef.current?.abort();
    opportunitiesCtrlRef.current?.abort();
    nearMissCtrlRef.current?.abort();
  }, []);

  const loadOverview = useCallback(
    async (
      brandId: string,
      market: GeoMarket,
      seq: number,
      windowDays: number,
      engine?: VisibilityEngineKey,
      productLineId?: string | null,
    ) => {
      overviewCtrlRef.current?.abort();
      const ctrl = new AbortController();
      overviewCtrlRef.current = ctrl;
      setOverviewLoading(true);
      setOverviewError(null);
      try {
        const data = await fetchVisibilityOverview(
          brandId,
          market,
          { days: windowDays, engine, ...(productLineId ? { productLineId } : {}) },
          { signal: ctrl.signal },
        );
        if (ctrl.signal.aborted || seq !== contextSeqRef.current) return;
        setOverview(data);
      } catch (err) {
        if (ctrl.signal.aborted || isAbortError(err) || seq !== contextSeqRef.current) return;
        setOverviewError(extractErrorMessage(err, '加载可见度总览失败'));
      } finally {
        if (!ctrl.signal.aborted && seq === contextSeqRef.current) {
          setOverviewLoading(false);
        }
      }
    },
    [contextSeqRef],
  );

  const loadEngines = useCallback(
    async (brandId: string, market: GeoMarket, seq: number) => {
      enginesCtrlRef.current?.abort();
      const ctrl = new AbortController();
      enginesCtrlRef.current = ctrl;
      setEnginesLoading(true);
      setEnginesError(null);
      try {
        const res = await fetchVisibilityEngines(brandId, market, { signal: ctrl.signal });
        if (ctrl.signal.aborted || seq !== contextSeqRef.current) return;
        const scoped = filterEnginesForMarket(res.engines, market);
        setEngines(scoped);
        // Pre-check ONLY online healthy engines allowed for default selection
        setCheckedEngines(
          scoped.filter((e) => e.available && e.defaultChecked !== false).map((e) => e.key),
        );
      } catch (err) {
        if (ctrl.signal.aborted || isAbortError(err) || seq !== contextSeqRef.current) return;
        setEnginesError(extractErrorMessage(err, '加载 AI 引擎列表失败'));
      } finally {
        if (!ctrl.signal.aborted && seq === contextSeqRef.current) {
          setEnginesLoading(false);
        }
      }
    },
    [contextSeqRef],
  );

  const loadCitations = useCallback(
    async (
      brandId: string,
      market: GeoMarket,
      seq: number,
      windowDays: number,
      kind?: CitationSourceKind,
      productLineId?: string | null,
    ) => {
      citationsCtrlRef.current?.abort();
      const ctrl = new AbortController();
      citationsCtrlRef.current = ctrl;
      setCitationsLoading(true);
      setCitationsError(null);
      try {
        const res = await fetchVisibilityCitations(
          brandId,
          market,
          {
            days: windowDays,
            pageSize: 50,
            ...(kind ? { sourceKind: kind } : {}),
            ...(productLineId ? { productLineId } : {}),
          },
          { signal: ctrl.signal },
        );
        if (ctrl.signal.aborted || seq !== contextSeqRef.current) return;
        setCitations(res);
        setCitationDomainMeta((prev) =>
          kind
            ? mergeCitationDomainMeta(prev, res.items)
            : mergeCitationDomainMeta(new Map(), res.items),
        );
      } catch (err) {
        if (ctrl.signal.aborted || isAbortError(err) || seq !== contextSeqRef.current) return;
        setCitationsError(extractErrorMessage(err, '加载引用信源失败'));
      } finally {
        if (!ctrl.signal.aborted && seq === contextSeqRef.current) {
          setCitationsLoading(false);
        }
      }
    },
    [contextSeqRef],
  );

  const loadOpportunities = useCallback(
    async (
      brandId: string,
      market: GeoMarket,
      seq: number,
      windowDays: number,
      productLineId?: string | null,
    ) => {
      opportunitiesCtrlRef.current?.abort();
      const ctrl = new AbortController();
      opportunitiesCtrlRef.current = ctrl;
      setOpportunitiesLoading(true);
      setOpportunitiesError(null);
      try {
        const res = await fetchVisibilityOpportunities(
          brandId,
          market,
          { days: windowDays, limit: 50, ...(productLineId ? { productLineId } : {}) },
          { signal: ctrl.signal },
        );
        if (ctrl.signal.aborted || seq !== contextSeqRef.current) return;
        setOpportunities(res);
      } catch (err) {
        if (ctrl.signal.aborted || isAbortError(err) || seq !== contextSeqRef.current) return;
        setOpportunitiesError(extractErrorMessage(err, '加载追问词与缺口失败'));
      } finally {
        if (!ctrl.signal.aborted && seq === contextSeqRef.current) {
          setOpportunitiesLoading(false);
        }
      }
    },
    [contextSeqRef],
  );

  const loadNearMiss = useCallback(
    async (
      brandId: string,
      market: GeoMarket,
      seq: number,
      windowDays: number,
      tier?: NearMissTier,
      ownership: NearMissOwnershipFilter = 'ALL',
      productLineId?: string | null,
    ) => {
      nearMissCtrlRef.current?.abort();
      const ctrl = new AbortController();
      nearMissCtrlRef.current = ctrl;
      setNearMissLoading(true);
      setNearMissError(null);
      try {
        const res = await fetchVisibilityNearMiss(
          brandId,
          market,
          {
            days: windowDays,
            ...(tier ? { tier } : {}),
            ...(ownership !== 'ALL' ? { ownership } : {}),
            ...(productLineId ? { productLineId } : {}),
            limit: 50,
          },
          { signal: ctrl.signal },
        );
        if (ctrl.signal.aborted || seq !== contextSeqRef.current) return;
        setNearMiss(res);
      } catch (err) {
        if (ctrl.signal.aborted || isAbortError(err) || seq !== contextSeqRef.current) return;
        setNearMissError(extractErrorMessage(err, '加载候补机会失败'));
      } finally {
        if (!ctrl.signal.aborted && seq === contextSeqRef.current) {
          setNearMissLoading(false);
        }
      }
    },
    [contextSeqRef],
  );

  const reloadAnalytics = useCallback(
    (
      brandId: string,
      market: GeoMarket,
      seq: number,
      options?: {
        windowDays?: number;
        engine?: VisibilityEngineKey;
        sourceKind?: CitationSourceKind;
        nearMissTier?: NearMissTier;
        nearMissOwnership?: NearMissOwnershipFilter;
        productLineId?: string | null;
      },
    ): Promise<void[]> => {
      const windowDays = options?.windowDays ?? days;
      const engine = options && 'engine' in options ? options.engine : selectedEngine;
      const sourceKind = options && 'sourceKind' in options ? options.sourceKind : sourceFilter;
      const tier =
        options && 'nearMissTier' in options
          ? options.nearMissTier
          : nearMissFilterRef.current.tier;
      const ownership =
        options && 'nearMissOwnership' in options
          ? (options.nearMissOwnership ?? 'ALL')
          : nearMissFilterRef.current.ownership;
      const lineId =
        options && 'productLineId' in options ? options.productLineId : activeProductLineId;

      return Promise.all([
        loadOverview(brandId, market, seq, windowDays, engine, lineId),
        loadCitations(brandId, market, seq, windowDays, sourceKind, lineId),
        loadOpportunities(brandId, market, seq, windowDays, lineId),
        loadNearMiss(brandId, market, seq, windowDays, tier, ownership, lineId),
      ]);
    },
    [
      activeProductLineId,
      days,
      loadCitations,
      loadNearMiss,
      loadOpportunities,
      loadOverview,
      selectedEngine,
      sourceFilter,
    ],
  );

  const resetTelemetry = useCallback((contextChanged: boolean) => {
    setOverview(null);
    setOverviewError(null);
    setSelectedEngine(undefined);

    setEngines([]);
    setEnginesError(null);
    setCheckedEngines([]);

    if (contextChanged) {
      setExcludedDomains([]);
    }

    setCitations(null);
    setCitationsError(null);
    setSourceFilter(undefined);
    setCitationDomainMeta(new Map());

    setOpportunities(null);
    setOpportunitiesError(null);
    setSelectedFanOuts([]);

    setNearMiss(null);
    setNearMissError(null);
    setNearMissTierFilter(undefined);
    setNearMissOwnershipFilter('ALL');
  }, []);

  const stopTelemetryLoading = useCallback(() => {
    setOverviewLoading(false);
    setEnginesLoading(false);
    setCitationsLoading(false);
    setOpportunitiesLoading(false);
    setNearMissLoading(false);
  }, []);

  const loadInitialTelemetry = useCallback(
    (brandId: string, market: GeoMarket, seq: number, productLineId: string | null) => {
      const windowDays = daysRef.current;
      void loadOverview(brandId, market, seq, windowDays, undefined, productLineId);
      void loadEngines(brandId, market, seq);
      void loadCitations(brandId, market, seq, windowDays, undefined, productLineId);
      void loadOpportunities(brandId, market, seq, windowDays, productLineId);
      void loadNearMiss(brandId, market, seq, windowDays, undefined, 'ALL', productLineId);
    },
    [loadCitations, loadEngines, loadNearMiss, loadOpportunities, loadOverview],
  );

  const handleDaysChange = (nextDays: number) => {
    setDays(nextDays);
    if (!activeBrandId) return;
    void reloadAnalytics(activeBrandId, activeMarket, contextSeqRef.current, {
      windowDays: nextDays,
      engine: selectedEngine,
      sourceKind: sourceFilter,
      nearMissTier: nearMissTierFilter,
      nearMissOwnership: nearMissOwnershipFilter,
      productLineId: activeProductLineId,
    });
  };

  const handleSelectEngine = (nextEngine: VisibilityEngineKey | undefined) => {
    setSelectedEngine(nextEngine);
    if (!activeBrandId) return;
    void loadOverview(
      activeBrandId,
      activeMarket,
      contextSeqRef.current,
      days,
      nextEngine,
      activeProductLineId,
    );
  };

  const handleSourceFilterChange = (nextKind: CitationSourceKind | undefined) => {
    setSourceFilter(nextKind);
    if (!activeBrandId) return;
    void loadCitations(
      activeBrandId,
      activeMarket,
      contextSeqRef.current,
      days,
      nextKind,
      activeProductLineId,
    );
  };

  const handleExcludedDomainsChange = useCallback((nextDomains: string[]) => {
    const normalized = normalizeExcludedDomainsList(nextDomains);
    setExcludedDomains(normalized);
    syncUrlParams({ excludeDomains: normalized });
  }, []);

  const handleNearMissTierChange = (nextTier: NearMissTier | undefined) => {
    const currentOwnership = nearMissFilterRef.current.ownership;
    nearMissFilterRef.current = { tier: nextTier, ownership: currentOwnership };
    setNearMissTierFilter(nextTier);
    if (!activeBrandId) return;
    void loadNearMiss(
      activeBrandId,
      activeMarket,
      contextSeqRef.current,
      days,
      nextTier,
      currentOwnership,
      activeProductLineId,
    );
  };

  const handleNearMissOwnershipChange = (nextOwnership: NearMissOwnershipFilter) => {
    const currentTier = nearMissFilterRef.current.tier;
    nearMissFilterRef.current = { tier: currentTier, ownership: nextOwnership };
    setNearMissOwnershipFilter(nextOwnership);
    if (!activeBrandId) return;
    void loadNearMiss(
      activeBrandId,
      activeMarket,
      contextSeqRef.current,
      days,
      currentTier,
      nextOwnership,
      activeProductLineId,
    );
  };

  const handleResetNearMissFilters = () => {
    nearMissFilterRef.current = { tier: undefined, ownership: 'ALL' };
    setNearMissTierFilter(undefined);
    setNearMissOwnershipFilter('ALL');
    if (!activeBrandId) return;
    void loadNearMiss(
      activeBrandId,
      activeMarket,
      contextSeqRef.current,
      days,
      undefined,
      'ALL',
      activeProductLineId,
    );
  };

  return {
    days,
    selectedEngine,
    overview,
    overviewLoading,
    overviewError,
    engines,
    enginesLoading,
    enginesError,
    checkedEngines,
    setCheckedEngines,
    citations,
    citationsLoading,
    citationsError,
    sourceFilter,
    excludedDomains,
    citationDomainMeta,
    opportunities,
    opportunitiesLoading,
    opportunitiesError,
    selectedFanOuts,
    setSelectedFanOuts,
    nearMiss,
    nearMissLoading,
    nearMissError,
    nearMissTierFilter,
    nearMissOwnershipFilter,
    nearMissFilterRef,
    abortTelemetry,
    resetTelemetry,
    stopTelemetryLoading,
    loadInitialTelemetry,
    loadOverview,
    loadEngines,
    loadCitations,
    loadOpportunities,
    loadNearMiss,
    reloadAnalytics,
    handleDaysChange,
    handleSelectEngine,
    handleSourceFilterChange,
    handleExcludedDomainsChange,
    handleNearMissTierChange,
    handleNearMissOwnershipChange,
    handleResetNearMissFilters,
  };
}
