import {
  CITATION_SOURCE_KINDS,
  formatShanghaiDateTime,
  normalizeVisibilityDomain,
  sanitizeEntityTitleSegment,
  type CitationSourceKind,
  type VisibilityCitationListResponse,
  type VisibilityCitationSourceBreakdown,
  type VisibilityCitationSummaryItem,
  type VisibilityObservationRecord,
} from '@geomix/shared';

export const EXCLUDE_DOMAINS_QUERY_KEY = 'excludeDomains';
export const MAX_EXCLUDED_DOMAINS = 50;

export type CitationDomainMeta = {
  sourceKind: CitationSourceKind;
  citationCount: number;
};

export type RankedCitationRow = {
  key: string;
  url: string;
  title: string | null;
  domain: string;
  sourceKind: CitationSourceKind;
  count: number;
  questionCount: number;
};

export type FilteredCitationsView = {
  excludedSet: ReadonlySet<string>;
  effectiveBreakdown: VisibilityCitationSourceBreakdown;
  totalAllSources: number;
  sourcePercentages: Record<CitationSourceKind, number>;
  visibleDomains: VisibilityCitationSummaryItem[];
  visibleUrlRows: RankedCitationRow[];
  domainOptions: Array<{ value: string; label: string }>;
};

export function normalizeExcludedDomainsList(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of values) {
    if (typeof raw !== 'string') continue;
    const normalized = normalizeVisibilityDomain(raw);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    result.push(normalized);
    if (result.length >= MAX_EXCLUDED_DOMAINS) break;
  }
  return result;
}

export function parseExcludedDomainsParam(raw: string | null | undefined): string[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  const tokens = raw.split(/[,\s]+/).filter(Boolean);
  return normalizeExcludedDomainsList(tokens);
}

export function serializeExcludedDomainsParam(domains: readonly string[]): string | null {
  const normalized = normalizeExcludedDomainsList(domains);
  return normalized.length > 0 ? normalized.join(',') : null;
}

export function mergeCitationDomainMeta(
  prev: ReadonlyMap<string, CitationDomainMeta>,
  items: readonly VisibilityCitationSummaryItem[],
): Map<string, CitationDomainMeta> {
  const next = new Map(prev);
  for (const item of items) {
    const domain = normalizeVisibilityDomain(item.domain) || item.domain.trim().toLowerCase();
    if (!domain) continue;
    next.set(domain, {
      sourceKind: item.sourceKind,
      citationCount: item.citationCount,
    });
  }
  return next;
}

function roundPct1(count: number, total: number): number {
  if (total <= 0 || count <= 0) return 0;
  return Math.round((count / total) * 1000) / 10;
}

export function computeFilteredCitationsView(input: {
  citations: VisibilityCitationListResponse | null;
  excludedDomains: readonly string[];
  domainMetaLookup?: ReadonlyMap<string, CitationDomainMeta>;
}): FilteredCitationsView {
  const normalizedExcluded = normalizeExcludedDomainsList(input.excludedDomains);
  const excludedSet = new Set<string>(normalizedExcluded);

  const rawBreakdown = input.citations?.sourceBreakdown;
  const effectiveBreakdown: VisibilityCitationSourceBreakdown = {
    OWNED: rawBreakdown?.OWNED ?? 0,
    COMPETITOR: rawBreakdown?.COMPETITOR ?? 0,
    AUTHORITY: rawBreakdown?.AUTHORITY ?? 0,
    SOCIAL: rawBreakdown?.SOCIAL ?? 0,
    ECOMMERCE: rawBreakdown?.ECOMMERCE ?? 0,
    OTHER: rawBreakdown?.OTHER ?? 0,
  };

  const liveDomainMap = new Map<string, CitationDomainMeta>();
  for (const item of input.citations?.items ?? []) {
    const domain = normalizeVisibilityDomain(item.domain) || item.domain.trim().toLowerCase();
    if (!domain) continue;
    liveDomainMap.set(domain, {
      sourceKind: item.sourceKind,
      citationCount: item.citationCount,
    });
  }

  for (const excludedDomain of excludedSet) {
    const meta = liveDomainMap.get(excludedDomain) ?? input.domainMetaLookup?.get(excludedDomain);
    if (!meta) continue;
    effectiveBreakdown[meta.sourceKind] = Math.max(
      0,
      effectiveBreakdown[meta.sourceKind] - meta.citationCount,
    );
  }

  const totalAllSources = CITATION_SOURCE_KINDS.reduce(
    (sum, kind) => sum + (effectiveBreakdown[kind] ?? 0),
    0,
  );

  const sourcePercentages = CITATION_SOURCE_KINDS.reduce(
    (acc, kind) => {
      acc[kind] = roundPct1(effectiveBreakdown[kind] ?? 0, totalAllSources);
      return acc;
    },
    {} as Record<CitationSourceKind, number>,
  );

  const visibleDomains: VisibilityCitationSummaryItem[] = [];
  const visibleUrlRows: RankedCitationRow[] = [];

  for (const item of input.citations?.items ?? []) {
    const normalizedDomain =
      normalizeVisibilityDomain(item.domain) || item.domain.trim().toLowerCase();
    if (normalizedDomain && excludedSet.has(normalizedDomain)) {
      continue;
    }
    visibleDomains.push(item);

    if (item.topUrls.length > 0) {
      for (const u of item.topUrls) {
        visibleUrlRows.push({
          key: `${item.domain}::${u.url}`,
          url: u.url,
          title: u.title,
          domain: item.domain,
          sourceKind: item.sourceKind,
          count: u.count,
          questionCount: u.questionCount ?? Math.min(item.questionCount, u.count),
        });
      }
    } else {
      visibleUrlRows.push({
        key: `domain::${item.domain}`,
        url: `https://${item.domain}`,
        title: item.domain,
        domain: item.domain,
        sourceKind: item.sourceKind,
        count: item.citationCount,
        questionCount: item.questionCount,
      });
    }
  }

  visibleUrlRows.sort((a, b) => b.count - a.count || a.url.localeCompare(b.url));

  const optionCountMap = new Map<string, number>();
  for (const [domain, meta] of input.domainMetaLookup?.entries() ?? []) {
    optionCountMap.set(domain, meta.citationCount);
  }
  for (const [domain, meta] of liveDomainMap.entries()) {
    optionCountMap.set(domain, meta.citationCount);
  }
  for (const domain of normalizedExcluded) {
    if (!optionCountMap.has(domain)) {
      optionCountMap.set(domain, 0);
    }
  }

  const domainOptions = [...optionCountMap.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([domain, count]) => ({
      value: domain,
      label: count > 0 ? `${domain} (${count})` : domain,
    }));

  return {
    excludedSet,
    effectiveBreakdown,
    totalAllSources,
    sourcePercentages,
    visibleDomains,
    visibleUrlRows,
    domainOptions,
  };
}

export function filterObservationsByExcludedDomains(
  observations: readonly VisibilityObservationRecord[],
  excludedDomains: readonly string[],
): VisibilityObservationRecord[] {
  const excludedSet = new Set<string>(normalizeExcludedDomainsList(excludedDomains));
  if (excludedSet.size === 0) return [...observations];
  return observations.map((obs) => ({
    ...obs,
    citations: obs.citations.filter((cite) => {
      const normalized =
        normalizeVisibilityDomain(cite.domain || cite.url) || cite.domain.trim().toLowerCase();
      return !normalized || !excludedSet.has(normalized);
    }),
  }));
}

/**
 * 信源拓扑任务下拉选项标签：优先展示产品线名称 + 月日时分，避免同产品线多轮监测难以区分（#462）。
 */
export function formatTraceRunOptionLabel(
  run: {
    name: string;
    createdAt: string;
    productLineName?: string | null;
    productLineId?: string | null;
  },
  productLineLabels?: ReadonlyMap<string, string>,
): string {
  const resolvedLine =
    run.productLineName?.trim() ||
    (run.productLineId ? productLineLabels?.get(run.productLineId)?.trim() : '') ||
    '';
  const baseLabel = resolvedLine || sanitizeEntityTitleSegment(run.name, '监测任务');
  const formatted = formatShanghaiDateTime(run.createdAt);
  const shortTime = formatted && formatted !== '—' ? formatted.slice(5, 16) : '';
  return shortTime ? `${baseLabel} · ${shortTime}` : baseLabel;
}
