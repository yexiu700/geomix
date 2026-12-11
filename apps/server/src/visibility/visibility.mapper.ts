import { createHash } from 'node:crypto';
import {
  CITATION_SOURCE_PRIORITY,
  VISIBILITY_MAX_COMPETITORS,
  assessAnswerTopicRelevance,
  classifyCitationSource,
  cleanCitationTitle,
  cleanCollectedAnswerText,
  collapseDiscoveredCompetitorModels,
  computePositionMetrics,
  computeSentimentSummary,
  computeVisibilityPct,
  containsCjk,
  detectNoAiOverview,
  findSubjectMentionOffsets,
  inferVisibilityObservationErrorCode,
  isCitationSourceKind,
  isNoAiOverviewObservation,
  isNoiseCitationUrl,
  isVisibilityEngine,
  isVisibilityObservationErrorCode,
  isVisibilitySentiment,
  normalizeCitationUrl,
  normalizeFanOutQueries,
  normalizeVisibilityDomain,
  readProductLineMarketCompetitors,
  recomputeRunMetrics,
  resolveProductLineDisplayLabel,
  resolveProductLineLocalName,
  toShanghaiDateKey,
  toUtcDateKey,
  type CitationSourceKind,
  type CompetitorHit,
  type DiscoveredCompetitorHit,
  type DomainMetricItem,
  type GeoMarket,
  type ItemStatusName,
  type PositionMetricObservation,
  type ProfileForMetrics,
  type RawObservationForMetrics,
  type RecomputedRunMetrics,
  type ShareOfVoiceEntry,
  type TaskStatusName,
  type TrackedSubject,
  type VisibilityBrandShareOfVoiceGroup,
  type VisibilityCitationRecord,
  type VisibilityCompetitor,
  type VisibilityEngineBreakdownItem,
  type VisibilityEngineKey,
  type VisibilityObservationErrorCode,
  type VisibilityObservationRecord,
  type VisibilityProductLineBreakdownItem,
  type VisibilityRunRecord,
  type VisibilitySentiment,
  type VisibilityTrendPoint,
} from '@geomix/shared';

export const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;
export const DAY_MS = 24 * 60 * 60 * 1000;

export function deriveVisibilityRunId(tenantId: string, idempotencyKey: string): string {
  const digest = createHash('sha256')
    .update(`${tenantId}::visibility_run::${idempotencyKey}`)
    .digest('hex')
    .slice(0, 28);
  return `vrun_${digest}`;
}

export function dedupeStringsCaseInsensitive(
  items: readonly string[],
  excludeLower?: string,
): string[] {
  const seen = new Set<string>();
  if (excludeLower) seen.add(excludeLower.toLowerCase());
  const out: string[] = [];
  for (const raw of items) {
    const cleaned = raw.replace(/\s+/g, ' ').trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
  }
  return out;
}

export function normalizeOwnedDomainsList(domains: readonly string[], limit = 20): string[] {
  return [...new Set(domains.map((dom) => normalizeVisibilityDomain(dom)).filter(Boolean))].slice(
    0,
    limit,
  );
}

export function normalizeCompetitorsList(
  raw: ReadonlyArray<{
    name: string;
    aliases?: readonly string[];
    domains?: readonly string[];
  }>,
): VisibilityCompetitor[] {
  const seenNames = new Set<string>();
  const out: VisibilityCompetitor[] = [];
  for (const comp of raw) {
    if (out.length >= VISIBILITY_MAX_COMPETITORS) break;
    const name = comp.name.replace(/\s+/g, ' ').trim();
    if (!name) continue;
    const nameKey = name.toLowerCase();
    if (seenNames.has(nameKey)) continue;
    seenNames.add(nameKey);

    const aliases = dedupeStringsCaseInsensitive(comp.aliases ?? [], name).slice(0, 20);
    const domains = normalizeOwnedDomainsList(comp.domains ?? [], 20);
    out.push({ name, aliases, domains });
  }
  return out;
}

export function parseProfileCompetitors(raw: unknown): VisibilityCompetitor[] {
  if (!Array.isArray(raw)) return [];
  const out: VisibilityCompetitor[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const name = typeof rec.name === 'string' ? rec.name.trim() : '';
    if (!name) continue;
    const aliases = Array.isArray(rec.aliases)
      ? rec.aliases
          .filter((a): a is string => typeof a === 'string')
          .map((a) => a.trim())
          .filter(Boolean)
      : [];
    const domains = Array.isArray(rec.domains)
      ? rec.domains
          .filter((d): d is string => typeof d === 'string')
          .map((d) => normalizeVisibilityDomain(d))
          .filter(Boolean)
      : [];
    out.push({ name, aliases, domains });
  }
  return out;
}

export function parseStoredCompetitorHits(raw: unknown): CompetitorHit[] {
  if (!Array.isArray(raw)) return [];
  const out: CompetitorHit[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    if (typeof obj.name !== 'string') continue;
    out.push({
      name: obj.name,
      mentioned: Boolean(obj.mentioned),
      position:
        typeof obj.position === 'number' && Number.isFinite(obj.position) && obj.position >= 1
          ? obj.position
          : null,
      sentiment:
        typeof obj.sentiment === 'string' && isVisibilitySentiment(obj.sentiment)
          ? obj.sentiment
          : null,
    });
  }
  return out;
}

export function parseStoredDiscoveredCompetitors(
  rawMeta: unknown,
  excludeSubjects?: readonly TrackedSubject[],
): DiscoveredCompetitorHit[] {
  if (!rawMeta || typeof rawMeta !== 'object' || Array.isArray(rawMeta)) return [];
  const rawList = (rawMeta as Record<string, unknown>).discoveredCompetitors;
  if (!Array.isArray(rawList)) return [];
  const candidates: DiscoveredCompetitorHit[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    if (typeof obj.name !== 'string') continue;
    const name = obj.name.replace(/\s+/g, ' ').trim().slice(0, 80);
    if (!name) continue;
    const pos =
      typeof obj.position === 'number' && Number.isFinite(obj.position) && obj.position >= 1
        ? Math.min(50, Math.round(obj.position))
        : null;
    const sentiment =
      typeof obj.sentiment === 'string' && isVisibilitySentiment(obj.sentiment)
        ? obj.sentiment
        : null;
    candidates.push({ name, position: pos, sentiment });
  }
  return collapseDiscoveredCompetitorModels(candidates, excludeSubjects, 20);
}

export type MarketTimeWindow = {
  keys: string[];
  startUtc: Date;
  endUtc: Date;
  timezone: 'UTC' | 'Asia/Shanghai';
};

export type ShanghaiTimeWindow = { keys: string[]; startUtc: Date; endUtc: Date };

export function marketTimeWindowFromQuery(input: {
  days: number;
  from?: string;
  to?: string;
  market?: GeoMarket;
  now?: Date;
}): MarketTimeWindow {
  const now = input.now ?? new Date();
  const isUtc = input.market === 'GLOBAL';
  const timezone: 'UTC' | 'Asia/Shanghai' = isUtc ? 'UTC' : 'Asia/Shanghai';
  const offsetMs = isUtc ? 0 : SHANGHAI_OFFSET_MS;
  const formatDateKey = isUtc ? toUtcDateKey : toShanghaiDateKey;

  if (input.from || input.to) {
    const endUtc = input.to ? new Date(input.to) : now;
    const startUtc = input.from
      ? new Date(input.from)
      : new Date(endUtc.getTime() - Math.max(1, input.days - 1) * DAY_MS);

    const keys: string[] = [];
    const safeStart = startUtc.getTime() <= endUtc.getTime() ? startUtc : endUtc;
    const safeEnd = startUtc.getTime() <= endUtc.getTime() ? endUtc : startUtc;
    const startShifted = new Date(safeStart.getTime() + offsetMs);
    const endShifted = new Date(safeEnd.getTime() + offsetMs);
    let cursorMs = Date.UTC(
      startShifted.getUTCFullYear(),
      startShifted.getUTCMonth(),
      startShifted.getUTCDate(),
    );
    const lastMs = Date.UTC(
      endShifted.getUTCFullYear(),
      endShifted.getUTCMonth(),
      endShifted.getUTCDate(),
    );
    while (cursorMs <= lastMs && keys.length < 366) {
      const d = new Date(cursorMs);
      const y = d.getUTCFullYear();
      const m = String(d.getUTCMonth() + 1).padStart(2, '0');
      const day = String(d.getUTCDate()).padStart(2, '0');
      keys.push(`${y}-${m}-${day}`);
      cursorMs += DAY_MS;
    }
    return { keys, startUtc: safeStart, endUtc: safeEnd, timezone };
  }

  const safeDays = Math.min(365, Math.max(1, Math.floor(input.days)));
  const shiftedNow = new Date(now.getTime() + offsetMs);
  const todayMidnightInMarketAsUtcMs =
    Date.UTC(shiftedNow.getUTCFullYear(), shiftedNow.getUTCMonth(), shiftedNow.getUTCDate()) -
    offsetMs;

  const startUtcMs = todayMidnightInMarketAsUtcMs - (safeDays - 1) * DAY_MS;
  const endUtcMs = todayMidnightInMarketAsUtcMs + DAY_MS - 1;

  const keys: string[] = [];
  for (let i = 0; i < safeDays; i += 1) {
    keys.push(formatDateKey(new Date(startUtcMs + i * DAY_MS)));
  }

  return { keys, startUtc: new Date(startUtcMs), endUtc: new Date(endUtcMs), timezone };
}

export function shanghaiWindowFromQuery(input: {
  days: number;
  from?: string;
  to?: string;
  now?: Date;
}): ShanghaiTimeWindow {
  const { keys, startUtc, endUtc } = marketTimeWindowFromQuery({ ...input, market: 'CN' });
  return { keys, startUtc, endUtc };
}

export type RelevanceBrandContext = {
  brandName: string;
  brandAliases?: readonly string[];
  competitorNames?: readonly string[];
};

export function evaluateObservationRelevance(
  obs: { status?: string; promptText?: string | null; answerText?: string | null },
  ctx: RelevanceBrandContext,
): { relevant: boolean; reason: string | null } {
  if (
    (obs.status !== undefined && obs.status !== 'SUCCESS') ||
    !obs.promptText ||
    !obs.answerText
  ) {
    return { relevant: true, reason: null };
  }
  const result = assessAnswerTopicRelevance(obs.promptText, obs.answerText, {
    brandName: ctx.brandName,
    brandAliases: ctx.brandAliases,
    competitorNames: ctx.competitorNames,
  });
  return { relevant: result.relevant, reason: result.reason };
}

export function isEffectiveBrandMention(
  obs: {
    status?: string;
    brandMentioned: boolean;
    promptText?: string | null;
    answerText?: string | null;
  },
  ctx: RelevanceBrandContext,
): boolean {
  if ((obs.status !== undefined && obs.status !== 'SUCCESS') || !obs.brandMentioned) {
    return false;
  }
  return evaluateObservationRelevance(obs, ctx).relevant;
}

export type ReservationPointsSnapshot = { frozen: number; settled: number; released: number };

export type ProductLineVisibilityContext = {
  id?: string;
  name?: string | null;
  category?: string | null;
  localNamesJson?: unknown;
  localCategoriesJson?: unknown;
  competitorsJson?: unknown;
};

export function mergeProductLineBrandAliases(
  baseAliases: readonly string[],
  productLine: ProductLineVisibilityContext | null | undefined,
  market: GeoMarket,
): string[] {
  const extra: string[] = [];
  if (productLine) {
    const rawName = typeof productLine.name === 'string' ? productLine.name.trim() : '';
    if (rawName && (market === 'CN' || !containsCjk(rawName))) {
      extra.push(rawName);
    }
    const localName = resolveProductLineLocalName(productLine, market);
    if (localName) extra.push(localName);
  }
  return dedupeStringsCaseInsensitive([...baseAliases, ...extra]);
}

export function resolveEffectiveVisibilityCompetitors(
  marketCompetitorsRaw: unknown,
  productLine: ProductLineVisibilityContext | null | undefined,
  market: GeoMarket,
): VisibilityCompetitor[] {
  const marketComps = parseProfileCompetitors(marketCompetitorsRaw);
  if (productLine) {
    const lineComps = parseProfileCompetitors(
      readProductLineMarketCompetitors(productLine.competitorsJson, market),
    );
    if (lineComps.length > 0) {
      const marketByLower = new Map(marketComps.map((c) => [c.name.toLowerCase(), c]));
      return lineComps.map((comp) => {
        const matchedMarket = marketByLower.get(comp.name.toLowerCase());
        if (!matchedMarket) return comp;
        return {
          name: comp.name,
          aliases: dedupeStringsCaseInsensitive(
            [...comp.aliases, ...matchedMarket.aliases],
            comp.name,
          ),
          domains: Array.from(new Set([...comp.domains, ...matchedMarket.domains])),
        };
      });
    }
  }
  return marketComps;
}

/**
 * 「全部产品线」聚合视角：按市场合并去重 brandMarket.competitors 与所有产品线的 competitorsJson，
 * 避免仅配置在单条产品线的竞品域名被误判为 OTHER 或从总 SoV 分母中丢失（#435）。
 */
export function mergeVisibilityCompetitorsForAllLines(
  marketCompetitorsRaw: unknown,
  productLines: readonly ProductLineVisibilityContext[],
  market: GeoMarket,
): VisibilityCompetitor[] {
  const byNameKey = new Map<string, VisibilityCompetitor>();
  const ordered: VisibilityCompetitor[] = [];

  const absorb = (list: readonly VisibilityCompetitor[]) => {
    for (const comp of list) {
      const name = comp.name.replace(/\s+/g, ' ').trim();
      if (!name) continue;
      const key = name.toLowerCase();
      const existing = byNameKey.get(key);
      if (existing) {
        existing.aliases = dedupeStringsCaseInsensitive(
          [...existing.aliases, ...comp.aliases],
          existing.name,
        ).slice(0, 40);
        existing.domains = normalizeOwnedDomainsList([...existing.domains, ...comp.domains], 40);
      } else {
        const entry: VisibilityCompetitor = {
          name,
          aliases: dedupeStringsCaseInsensitive(comp.aliases, name).slice(0, 40),
          domains: normalizeOwnedDomainsList(comp.domains, 40),
        };
        byNameKey.set(key, entry);
        ordered.push(entry);
      }
    }
  };

  absorb(parseProfileCompetitors(marketCompetitorsRaw));
  for (const line of productLines) {
    const lineComps = readProductLineMarketCompetitors(line.competitorsJson, market);
    if (lineComps.length > 0) {
      absorb(parseProfileCompetitors(lineComps));
    }
  }

  return ordered;
}

/**
 * 汇总品牌市场级 + 全部产品线级竞品域名（Issue #458：即使按单条产品线查看/监测，信源归类也识别同品牌全产品线竞品）。
 */
export function collectAllMarketCompetitorDomains(
  marketCompetitorsRaw: unknown,
  productLines: readonly ProductLineVisibilityContext[],
  market: GeoMarket,
): string[] {
  return dedupeStringsCaseInsensitive(
    mergeVisibilityCompetitorsForAllLines(marketCompetitorsRaw, productLines, market).flatMap(
      (comp) => comp.domains ?? [],
    ),
  );
}

/**
 * 「全部产品线」聚合视角：合并市场层品牌别名与全部产品线名称/本地化名称（遵守 GLOBAL 禁中文隔离）。
 */
export function mergeAllProductLinesBrandAliases(
  baseAliases: readonly string[],
  productLines: readonly ProductLineVisibilityContext[],
  market: GeoMarket,
): string[] {
  let merged = [...baseAliases];
  for (const line of productLines) {
    merged = mergeProductLineBrandAliases(merged, line, market);
  }
  return dedupeStringsCaseInsensitive(merged);
}

export type RunRowForMapper = {
  id: string;
  brandId: string;
  brandMarketId: string;
  productLineId?: string | null;
  productLine?: ProductLineVisibilityContext | null;
  name: string;
  engines: string[];
  prompts: string[];
  triggerType?: 'MANUAL' | 'RETEST' | 'SCHEDULED';
  retestArticleId?: string | null;
  briefsGeneratedAt?: Date | null;
  totalChecks: number;
  doneCount: number;
  failCount: number;
  unitPrice: number;
  reservationId: string | null;
  status: TaskStatusName;
  lastError: string | null;
  createdAt: Date;
  updatedAt: Date;
  finishedAt: Date | null;
  brandMarket: {
    id: string;
    market: 'CN' | 'GLOBAL';
    localBrandName: string;
    aliases: string[];
    competitors: unknown;
    brand: { name: string };
  };
  observations: ReadonlyArray<{
    engine?: string | null;
    status: string;
    brandMentioned: boolean;
    promptText: string | null;
    answerText: string | null;
    rawMetaJson?: unknown;
  }>;
};

export function presentRunRecord(
  row: RunRowForMapper,
  reservation?: ReservationPointsSnapshot,
): VisibilityRunRecord {
  const effectiveCompetitors = resolveEffectiveVisibilityCompetitors(
    row.brandMarket.competitors,
    row.productLine,
    row.brandMarket.market,
  );
  const competitorNames = effectiveCompetitors.map((c) => c.name);
  const brandAliases = mergeProductLineBrandAliases(
    row.brandMarket.aliases ?? [],
    row.productLine,
    row.brandMarket.market,
  );
  const relevanceCtx: RelevanceBrandContext = {
    brandName: row.brandMarket.localBrandName,
    brandAliases,
    competitorNames,
  };
  const successObs = row.observations.filter((obs) => obs.status === 'SUCCESS');
  const noAiOverviewCount = successObs.filter((obs) => isNoAiOverviewObservation(obs)).length;
  const completedObs = successObs.filter((obs) => !isNoAiOverviewObservation(obs));
  const mentionedObs = completedObs.filter((obs) => isEffectiveBrandMention(obs, relevanceCtx));
  const skipCount = row.observations.filter((obs) => obs.status === 'SKIPPED').length;
  const productLineName = row.productLine
    ? resolveProductLineDisplayLabel(row.productLine, row.brandMarket.market)
    : undefined;

  return {
    id: row.id,
    profileId: row.brandMarketId,
    profileName: `${row.brandMarket.brand.name} (${row.brandMarket.market})`,
    brandId: row.brandId,
    brandMarketId: row.brandMarketId,
    productLineId: row.productLineId ?? null,
    ...(productLineName ? { productLineName } : {}),
    market: row.brandMarket.market,
    brandName: row.brandMarket.localBrandName,
    keywordId: null,
    keywordMain: null,
    name: row.name,
    engines: row.engines.filter((e): e is VisibilityEngineKey => isVisibilityEngine(e)),
    prompts: row.prompts,
    questionIds: [],
    triggerType: row.triggerType,
    retestArticleId: row.retestArticleId ?? null,
    briefsGeneratedAt: row.briefsGeneratedAt ? row.briefsGeneratedAt.toISOString() : null,
    totalChecks: row.totalChecks,
    doneCount: row.doneCount,
    failCount: row.failCount,
    skipCount,
    ...(noAiOverviewCount > 0 ? { noAiOverviewCount } : {}),
    unitPrice: row.unitPrice,
    frozenPoints: reservation?.frozen ?? row.totalChecks * row.unitPrice,
    settledPoints: reservation?.settled ?? 0,
    releasedPoints: reservation?.released ?? 0,
    reservationId: row.reservationId,
    status: row.status,
    lastError: row.lastError,
    visibilityPct: computeVisibilityPct(mentionedObs.length, completedObs.length),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    finishedAt: row.finishedAt ? row.finishedAt.toISOString() : null,
  };
}

export type CitationRowForMapper = {
  id: string;
  url: string;
  domain: string;
  title: string | null;
  snippet: string | null;
  sourceKind: string;
  position: number;
  createdAt: Date;
};

export type ObservationRowForMapper = {
  id: string;
  runId: string;
  brandId: string;
  brandMarketId: string;
  promptText: string;
  engine: string;
  status: ItemStatusName;
  collectorKind: string;
  answerText: string | null;
  brandMentioned: boolean;
  brandPosition: number | null;
  brandSentiment: string | null;
  brandPassage: string | null;
  competitorHits: unknown;
  rawMetaJson?: unknown;
  fanOutQueries: string[];
  judgeModel: string | null;
  tokensIn: number | null;
  tokensOut: number | null;
  error: string | null;
  checkedAt: Date | null;
  createdAt: Date;
  citations: readonly CitationRowForMapper[];
};

export type CitationClassificationContext = {
  ownedDomains?: readonly string[];
  competitorDomains?: readonly string[];
};

export function presentCitationRecord(
  cite: CitationRowForMapper,
  citationContext?: CitationClassificationContext,
): VisibilityCitationRecord {
  const normalizedUrl = cite.url ? normalizeCitationUrl(cite.url) : cite.url;
  const domain = normalizeVisibilityDomain(normalizedUrl || cite.domain) || cite.domain;
  const sourceKind: CitationSourceKind = citationContext
    ? classifyCitationSource(normalizedUrl || domain, citationContext)
    : isCitationSourceKind(cite.sourceKind)
      ? cite.sourceKind
      : 'OTHER';

  return {
    id: cite.id,
    url: normalizedUrl,
    domain,
    title: cleanCitationTitle(cite.title),
    snippet: cite.snippet,
    sourceKind,
    position: cite.position,
    createdAt: cite.createdAt.toISOString(),
  };
}

export function presentObservationRecord(
  obs: ObservationRowForMapper,
  ctx: RelevanceBrandContext,
  options?: {
    market?: GeoMarket;
    citationContext?: CitationClassificationContext;
    configuredCompetitors?: readonly VisibilityCompetitor[];
    excludeDiscoveredSubjects?: readonly TrackedSubject[];
  },
): VisibilityObservationRecord {
  const cleanedAnswerText =
    typeof obs.answerText === 'string' ? cleanCollectedAnswerText(obs.answerText) : obs.answerText;
  const cleanedBrandPassage =
    typeof obs.brandPassage === 'string'
      ? cleanCollectedAnswerText(obs.brandPassage)
      : obs.brandPassage;

  const noAnswerReason =
    obs.status === 'SUCCESS'
      ? detectNoAiOverview({
          engine: obs.engine,
          answerText: cleanedAnswerText,
          rawMetaJson: obs.rawMetaJson,
        })
      : null;

  if (noAnswerReason === 'no_ai_overview') {
    return {
      id: obs.id,
      runId: obs.runId,
      profileId: obs.brandMarketId,
      brandId: obs.brandId,
      brandMarketId: obs.brandMarketId,
      ...(options?.market ? { market: options.market } : {}),
      questionId: null,
      promptText: obs.promptText,
      engine: isVisibilityEngine(obs.engine) ? obs.engine : obs.engine,
      status: obs.status,
      collectorKind: obs.collectorKind,
      answerText: cleanedAnswerText,
      brandMentioned: false,
      brandPosition: null,
      brandSentiment: null,
      brandPassage: null,
      topicRelevant: true,
      relevanceReason: null,
      noAnswerReason: 'no_ai_overview',
      competitorHits: [],
      fanOutQueries: [],
      judgeModel: obs.judgeModel,
      tokensIn: obs.tokensIn,
      tokensOut: obs.tokensOut,
      error: obs.error,
      checkedAt: obs.checkedAt ? obs.checkedAt.toISOString() : null,
      createdAt: obs.createdAt.toISOString(),
      citations: [],
    };
  }

  const relevance = evaluateObservationRelevance(obs, ctx);
  const allowBrand = relevance.relevant;
  const excludeSubjects: TrackedSubject[] = options?.excludeDiscoveredSubjects
    ? [...options.excludeDiscoveredSubjects]
    : [
        {
          name: ctx.brandName,
          aliases: ctx.brandAliases ?? [],
          domains: [],
        },
        ...(options?.configuredCompetitors ?? []),
      ];
  const discoveredCompetitors: DiscoveredCompetitorHit[] = parseStoredDiscoveredCompetitors(
    obs.rawMetaJson,
    excludeSubjects,
  );
  const presentedCitations = obs.citations
    .filter((cite) => !isNoiseCitationUrl(cite.url))
    .map((cite) => presentCitationRecord(cite, options?.citationContext));

  const storedHits = parseStoredCompetitorHits(obs.competitorHits);
  let competitorHits: CompetitorHit[] = storedHits;
  if (
    obs.status === 'SUCCESS' &&
    options?.configuredCompetitors &&
    options.configuredCompetitors.length > 0 &&
    typeof cleanedAnswerText === 'string' &&
    cleanedAnswerText.length > 0
  ) {
    const hitByLower = new Map<string, CompetitorHit>();
    for (const hit of storedHits) {
      hitByLower.set(hit.name.replace(/\s+/g, ' ').trim().toLowerCase(), hit);
    }
    const reconciled: CompetitorHit[] = [...storedHits];
    for (const comp of options.configuredCompetitors) {
      const compKeys = [comp.name, ...comp.aliases]
        .map((k) => k.replace(/\s+/g, ' ').trim().toLowerCase())
        .filter(Boolean);
      const alreadyEvaluated = compKeys.some((k) => hitByLower.has(k));
      if (alreadyEvaluated) continue;
      const offsets = findSubjectMentionOffsets(
        cleanedAnswerText,
        {
          name: comp.name,
          aliases: comp.aliases,
          domains: [],
        },
        undefined,
        {
          promptText: obs.promptText,
        },
      );
      if (offsets.length > 0) {
        reconciled.push({
          name: comp.name,
          mentioned: true,
          position: null,
          sentiment: 'neutral',
        });
      }
    }
    competitorHits = reconciled;
  }

  const rawMetaObj =
    obs.rawMetaJson && typeof obs.rawMetaJson === 'object' && !Array.isArray(obs.rawMetaJson)
      ? (obs.rawMetaJson as Record<string, unknown>)
      : null;
  const rawErrorCode = rawMetaObj?.errorCode;
  const errorCode: VisibilityObservationErrorCode | null =
    obs.status === 'FAILED'
      ? isVisibilityObservationErrorCode(rawErrorCode)
        ? rawErrorCode
        : inferVisibilityObservationErrorCode(obs.error)
      : null;
  const rawRetryCount = rawMetaObj?.retryCount;
  const retryCount =
    typeof rawRetryCount === 'number' && Number.isInteger(rawRetryCount) && rawRetryCount > 0
      ? rawRetryCount
      : undefined;

  return {
    id: obs.id,
    runId: obs.runId,
    profileId: obs.brandMarketId,
    brandId: obs.brandId,
    brandMarketId: obs.brandMarketId,
    ...(options?.market ? { market: options.market } : {}),
    questionId: null,
    promptText: obs.promptText,
    engine: isVisibilityEngine(obs.engine) ? obs.engine : obs.engine,
    status: obs.status,
    collectorKind: obs.collectorKind,
    answerText: cleanedAnswerText,
    brandMentioned: allowBrand ? obs.brandMentioned : false,
    brandPosition: allowBrand ? obs.brandPosition : null,
    brandSentiment:
      allowBrand && obs.brandSentiment && isVisibilitySentiment(obs.brandSentiment)
        ? obs.brandSentiment
        : null,
    brandPassage: allowBrand ? cleanedBrandPassage : null,
    topicRelevant: relevance.relevant,
    relevanceReason: relevance.reason,
    competitorHits,
    ...(discoveredCompetitors.length > 0 ? { discoveredCompetitors } : {}),
    fanOutQueries: normalizeFanOutQueries(obs.fanOutQueries ?? [], obs.promptText),
    judgeModel: obs.judgeModel,
    tokensIn: obs.tokensIn,
    tokensOut: obs.tokensOut,
    error: obs.error,
    ...(errorCode ? { errorCode } : {}),
    ...(retryCount !== undefined ? { retryCount } : {}),
    checkedAt: obs.checkedAt ? obs.checkedAt.toISOString() : null,
    createdAt: obs.createdAt.toISOString(),
    citations: presentedCitations,
  };
}

export type ProfileContext = {
  resolvedProfileId: string | null;
  profileForMetrics: ProfileForMetrics;
};

export type OverviewBrandEntry = {
  brandName: string;
  profileIds: string[];
  profileForMetrics: ProfileForMetrics;
};

export type OverviewProfileContext = {
  resolvedProfileId: string | null;
  profilesById: Map<string, ProfileForMetrics>;
  brandEntries: OverviewBrandEntry[];
  fallbackProfileForMetrics: ProfileForMetrics;
};

export type OverviewObservationRow = {
  id: string;
  brandMarketId: string;
  engine: string;
  status: string;
  promptText?: string | null;
  answerText: string | null;
  brandMentioned: boolean;
  brandPosition: number | null;
  brandSentiment: string | null;
  competitorHits: unknown;
  rawMetaJson?: unknown;
  checkedAt: Date | null;
  createdAt: Date;
  citations: ReadonlyArray<{ url: string; domain: string; sourceKind: string }>;
  run?: { productLineId?: string | null } | null;
};

export function toMetricObservation(obs: OverviewObservationRow): RawObservationForMetrics {
  return {
    id: obs.id,
    engine: obs.engine,
    status: obs.status,
    promptText: obs.promptText,
    answerText: obs.answerText,
    brandMentioned: obs.brandMentioned,
    brandPosition: obs.brandPosition,
    brandSentiment: obs.brandSentiment,
    competitorHits: obs.competitorHits,
    rawMetaJson: obs.rawMetaJson,
    citations: obs.citations
      .filter((cite) => !isNoiseCitationUrl(cite.url))
      .map(({ url, domain, sourceKind }) => ({ url, domain, sourceKind })),
  };
}

export function higherPrioritySourceKind(
  left: CitationSourceKind,
  right: CitationSourceKind,
): CitationSourceKind {
  const order: readonly CitationSourceKind[] = CITATION_SOURCE_PRIORITY;
  const leftIdx = order.indexOf(left);
  const rightIdx = order.indexOf(right);
  if (leftIdx < 0) return right;
  if (rightIdx < 0) return left;
  return leftIdx <= rightIdx ? left : right;
}

function roundOverviewPct(num: number, den: number): number {
  return den > 0 ? Math.round((num / den) * 1000) / 10 : 0;
}

function compareSovEntries(a: ShareOfVoiceEntry, b: ShareOfVoiceEntry): number {
  if (b.mentions !== a.mentions) return b.mentions - a.mentions;
  if (a.isBrand !== b.isBrand) return a.isBrand ? -1 : 1;
  return a.name.localeCompare(b.name);
}

export function computeOverviewMetricsAndGroups(
  observations: ReadonlyArray<OverviewObservationRow>,
  ctx: OverviewProfileContext,
): { metrics: RecomputedRunMetrics; brandGroups: VisibilityBrandShareOfVoiceGroup[] } {
  if (ctx.brandEntries.length === 0) {
    const metrics = recomputeRunMetrics(
      observations.map(toMetricObservation),
      ctx.fallbackProfileForMetrics,
    );
    return { metrics, brandGroups: [] };
  }

  if (ctx.brandEntries.length === 1) {
    const single = ctx.brandEntries[0]!;
    const metrics = recomputeRunMetrics(
      observations.map(toMetricObservation),
      single.profileForMetrics,
    );
    return {
      metrics,
      brandGroups: [
        {
          brandName: single.brandName,
          completedChecks: metrics.completedChecks,
          mentionedChecks: metrics.mentionedChecks,
          visibilityPct: metrics.visibilityPct,
          avgPosition: metrics.avgPosition,
          top1RatePct: metrics.top1RatePct,
          top3RatePct: metrics.top3RatePct,
          mrrScore: metrics.mrrScore,
          shareOfVoice: metrics.shareOfVoice,
        },
      ],
    };
  }

  const obsByProfileId = new Map<string, OverviewObservationRow[]>();
  const orphanObs: OverviewObservationRow[] = [];
  for (const obs of observations) {
    if (ctx.profilesById.has(obs.brandMarketId)) {
      const list = obsByProfileId.get(obs.brandMarketId);
      if (list) list.push(obs);
      else obsByProfileId.set(obs.brandMarketId, [obs]);
    } else {
      orphanObs.push(obs);
    }
  }

  const perProfileMetrics = new Map<string, RecomputedRunMetrics>();
  for (const [profId, profMetricsConfig] of ctx.profilesById.entries()) {
    const profObs = obsByProfileId.get(profId) ?? [];
    perProfileMetrics.set(
      profId,
      recomputeRunMetrics(profObs.map(toMetricObservation), profMetricsConfig),
    );
  }

  const brandGroups: VisibilityBrandShareOfVoiceGroup[] = ctx.brandEntries.map((entry) => {
    let completedChecks = 0;
    let mentionedChecks = 0;
    let brandMentions = 0;
    const compMentionsMap = new Map<string, number>();
    const groupPosObs: PositionMetricObservation[] = [];

    for (const comp of entry.profileForMetrics.competitors ?? []) {
      compMentionsMap.set(comp.name, 0);
    }

    for (const pid of entry.profileIds) {
      const pm = perProfileMetrics.get(pid);
      if (!pm) continue;
      completedChecks += pm.completedChecks;
      mentionedChecks += pm.mentionedChecks;
      brandMentions += pm.shareOfVoice.brandMentions;
      for (const item of pm.shareOfVoice.entries) {
        if (item.isBrand) continue;
        compMentionsMap.set(item.name, (compMentionsMap.get(item.name) ?? 0) + item.mentions);
      }
      const profCtx = ctx.profilesById.get(pid) ?? entry.profileForMetrics;
      for (const obs of obsByProfileId.get(pid) ?? []) {
        if (isNoAiOverviewObservation(obs)) continue;
        const relevant = isEffectiveBrandMention(obs, {
          brandName: profCtx.brandName,
          brandAliases: profCtx.brandAliases,
          competitorNames: (profCtx.competitors ?? []).map((c) => c.name),
        });
        groupPosObs.push({
          mentioned: relevant,
          position: relevant ? obs.brandPosition : null,
        });
      }
    }

    const compTotal = [...compMentionsMap.values()].reduce((acc, v) => acc + v, 0);
    const totalMentions = brandMentions + compTotal;

    const entries: ShareOfVoiceEntry[] = [
      {
        name: entry.brandName,
        isBrand: true,
        mentions: brandMentions,
        sharePct: roundOverviewPct(brandMentions, totalMentions),
      },
      ...[...compMentionsMap.entries()].map(([name, mentions]) => ({
        name,
        isBrand: false,
        mentions,
        sharePct: roundOverviewPct(mentions, totalMentions),
      })),
    ].sort(compareSovEntries);

    const groupPos = computePositionMetrics(groupPosObs);

    return {
      brandName: entry.brandName,
      completedChecks,
      mentionedChecks,
      visibilityPct: computeVisibilityPct(mentionedChecks, completedChecks),
      avgPosition: groupPos.avgPosition,
      top1RatePct: groupPos.top1RatePct,
      top3RatePct: groupPos.top3RatePct,
      mrrScore: groupPos.mrrScore,
      shareOfVoice: {
        totalMentions,
        brandMentions,
        brandSharePct: roundOverviewPct(brandMentions, totalMentions),
        entries,
      },
    };
  });

  brandGroups.sort(
    (a, b) =>
      b.shareOfVoice.brandMentions - a.shareOfVoice.brandMentions ||
      b.completedChecks - a.completedChecks ||
      a.brandName.localeCompare(b.brandName),
  );

  const allProfileMetricList = [...perProfileMetrics.values()];
  if (orphanObs.length > 0) {
    allProfileMetricList.push(
      recomputeRunMetrics(orphanObs.map(toMetricObservation), ctx.fallbackProfileForMetrics),
    );
  }

  let completedChecks = 0;
  let mentionedChecks = 0;
  let totalCitations = 0;
  let ownedCitations = 0;
  let ownedCitationChecks = 0;
  let noAiOverviewChecks = 0;
  const domainAgg = new Map<string, DomainMetricItem>();

  for (const pm of allProfileMetricList) {
    completedChecks += pm.completedChecks;
    mentionedChecks += pm.mentionedChecks;
    totalCitations += pm.totalCitations;
    ownedCitations += pm.ownedCitations;
    ownedCitationChecks += pm.ownedCitationChecks;
    noAiOverviewChecks += pm.noAiOverviewChecks ?? 0;
    for (const dom of pm.topDomains) {
      const prev = domainAgg.get(dom.domain);
      if (prev) {
        prev.count += dom.count;
        prev.observationCount += dom.observationCount;
        prev.sourceKind = higherPrioritySourceKind(prev.sourceKind, dom.sourceKind);
      } else {
        domainAgg.set(dom.domain, { ...dom });
      }
    }
  }

  const topDomains = [...domainAgg.values()].sort(
    (left, right) => right.count - left.count || left.domain.localeCompare(right.domain),
  );

  const positionObs: PositionMetricObservation[] = [];
  const sentiments: Array<VisibilitySentiment | null> = [];
  for (const obs of observations) {
    if (isNoAiOverviewObservation(obs)) continue;
    const profCtx = ctx.profilesById.get(obs.brandMarketId) ?? ctx.fallbackProfileForMetrics;
    const relevant = isEffectiveBrandMention(obs, {
      brandName: profCtx.brandName,
      brandAliases: profCtx.brandAliases,
      competitorNames: (profCtx.competitors ?? []).map((c) => c.name),
    });
    positionObs.push({
      mentioned: relevant,
      position: relevant ? obs.brandPosition : null,
    });
    if (!relevant) continue;
    sentiments.push(
      isVisibilitySentiment(obs.brandSentiment ?? '')
        ? (obs.brandSentiment as VisibilitySentiment)
        : null,
    );
  }

  const posMetrics = computePositionMetrics(positionObs);

  const totalBrandMentions = brandGroups.reduce((acc, g) => acc + g.shareOfVoice.brandMentions, 0);
  const totalAllMentions = brandGroups.reduce((acc, g) => acc + g.shareOfVoice.totalMentions, 0);

  const mergedCompetitorMentions = new Map<string, number>();
  for (const group of brandGroups) {
    for (const item of group.shareOfVoice.entries) {
      if (item.isBrand) continue;
      mergedCompetitorMentions.set(
        item.name,
        (mergedCompetitorMentions.get(item.name) ?? 0) + item.mentions,
      );
    }
  }

  const combinedEntries: ShareOfVoiceEntry[] = [
    ...brandGroups.map((group) => ({
      name: group.brandName,
      isBrand: true,
      mentions: group.shareOfVoice.brandMentions,
      sharePct: roundOverviewPct(group.shareOfVoice.brandMentions, totalAllMentions),
    })),
    ...[...mergedCompetitorMentions.entries()].map(([name, mentions]) => ({
      name,
      isBrand: false,
      mentions,
      sharePct: roundOverviewPct(mentions, totalAllMentions),
    })),
  ].sort(compareSovEntries);

  return {
    metrics: {
      completedChecks,
      mentionedChecks,
      visibilityPct: computeVisibilityPct(mentionedChecks, completedChecks),
      shareOfVoice: {
        totalMentions: totalAllMentions,
        brandMentions: totalBrandMentions,
        brandSharePct: roundOverviewPct(totalBrandMentions, totalAllMentions),
        entries: combinedEntries,
      },
      avgPosition: posMetrics.avgPosition,
      top1RatePct: posMetrics.top1RatePct,
      top3RatePct: posMetrics.top3RatePct,
      mrrScore: posMetrics.mrrScore,
      sentimentSummary: computeSentimentSummary(sentiments),
      totalCitations,
      ownedCitations,
      ownedCitationChecks,
      ownedCitationRatePct: computeVisibilityPct(ownedCitations, totalCitations),
      ownedCitationCheckRatePct: computeVisibilityPct(ownedCitationChecks, completedChecks),
      topDomains,
      ...(noAiOverviewChecks > 0 ? { noAiOverviewChecks } : {}),
    },
    brandGroups,
  };
}

export function buildDailyTrend(
  observations: ReadonlyArray<OverviewObservationRow>,
  dateKeys: readonly string[],
  ctx: OverviewProfileContext,
  selectedEngine?: VisibilityEngineKey,
  options?: { market?: GeoMarket },
): VisibilityTrendPoint[] {
  const allByDate = new Map<string, OverviewObservationRow[]>();
  const byEngineDate = new Map<string, Map<string, OverviewObservationRow[]>>();
  for (const key of dateKeys) allByDate.set(key, []);
  const formatDateKey = options?.market === 'GLOBAL' ? toUtcDateKey : toShanghaiDateKey;

  for (const obs of observations) {
    const dateKey = formatDateKey(obs.checkedAt ?? obs.createdAt);
    allByDate.get(dateKey)?.push(obs);

    if (isVisibilityEngine(obs.engine)) {
      let engMap = byEngineDate.get(obs.engine);
      if (!engMap) {
        engMap = new Map(dateKeys.map((k) => [k, []]));
        byEngineDate.set(obs.engine, engMap);
      }
      engMap.get(dateKey)?.push(obs);
    }
  }

  const toTrendPoint = (
    date: string,
    engine: VisibilityEngineKey | 'all',
    dayObs: readonly OverviewObservationRow[],
  ): VisibilityTrendPoint => {
    const effectiveObs = dayObs.filter((obs) => !isNoAiOverviewObservation(obs));
    const completedChecks = effectiveObs.length;
    if (completedChecks === 0) {
      return {
        date,
        engine,
        completedChecks: 0,
        mentionedChecks: 0,
        visibilityPct: 0,
        shareOfVoicePct: null,
      };
    }

    const { metrics } = computeOverviewMetricsAndGroups(effectiveObs, ctx);
    return {
      date,
      engine,
      completedChecks: metrics.completedChecks,
      mentionedChecks: metrics.mentionedChecks,
      visibilityPct: metrics.visibilityPct,
      shareOfVoicePct: metrics.shareOfVoice.brandSharePct,
    };
  };

  if (selectedEngine) {
    const engMap = byEngineDate.get(selectedEngine);
    return dateKeys.map((date) => toTrendPoint(date, selectedEngine, engMap?.get(date) ?? []));
  }

  const points: VisibilityTrendPoint[] = [];
  for (const date of dateKeys) points.push(toTrendPoint(date, 'all', allByDate.get(date) ?? []));

  for (const [engineKey, engMap] of byEngineDate.entries()) {
    if (!isVisibilityEngine(engineKey)) continue;
    for (const date of dateKeys) {
      points.push(toTrendPoint(date, engineKey, engMap.get(date) ?? []));
    }
  }

  return points;
}

export function buildEngineBreakdown(
  observations: ReadonlyArray<OverviewObservationRow>,
  overviewCtx: OverviewProfileContext,
  failedCountsByEngine?: ReadonlyMap<VisibilityEngineKey, number>,
): VisibilityEngineBreakdownItem[] {
  const engineBucket = new Map<
    VisibilityEngineKey,
    {
      completed: number;
      mentioned: number;
      noAiOverview: number;
      failed: number;
      positionObs: PositionMetricObservation[];
    }
  >();
  for (const obs of observations) {
    if (!isVisibilityEngine(obs.engine)) continue;
    let cell = engineBucket.get(obs.engine);
    if (!cell) {
      cell = { completed: 0, mentioned: 0, noAiOverview: 0, failed: 0, positionObs: [] };
      engineBucket.set(obs.engine, cell);
    }
    if (isNoAiOverviewObservation(obs)) {
      cell.noAiOverview += 1;
      continue;
    }
    cell.completed += 1;
    const profCtx =
      overviewCtx.profilesById.get(obs.brandMarketId) ?? overviewCtx.fallbackProfileForMetrics;
    const relevant = isEffectiveBrandMention(obs, {
      brandName: profCtx.brandName,
      brandAliases: profCtx.brandAliases,
      competitorNames: (profCtx.competitors ?? []).map((c) => c.name),
    });
    cell.positionObs.push({
      mentioned: relevant,
      position: relevant ? obs.brandPosition : null,
    });
    if (relevant) {
      cell.mentioned += 1;
    }
  }
  if (failedCountsByEngine) {
    for (const [engine, count] of failedCountsByEngine.entries()) {
      if (count <= 0) continue;
      let cell = engineBucket.get(engine);
      if (!cell) {
        cell = { completed: 0, mentioned: 0, noAiOverview: 0, failed: 0, positionObs: [] };
        engineBucket.set(engine, cell);
      }
      cell.failed += count;
    }
  }
  return [...engineBucket.entries()]
    .map(([engine, cell]) => {
      const posMetrics = computePositionMetrics(cell.positionObs);
      return {
        engine,
        completedChecks: cell.completed,
        mentionedChecks: cell.mentioned,
        visibilityPct: computeVisibilityPct(cell.mentioned, cell.completed),
        avgPosition: posMetrics.avgPosition,
        top1RatePct: posMetrics.top1RatePct,
        top3RatePct: posMetrics.top3RatePct,
        mrrScore: posMetrics.mrrScore,
        ...(cell.noAiOverview > 0 ? { noAiOverviewChecks: cell.noAiOverview } : {}),
        ...(cell.failed > 0 ? { failedChecks: cell.failed } : {}),
      };
    })
    .sort((a, b) => b.visibilityPct - a.visibilityPct || b.completedChecks - a.completedChecks);
}

/**
 * 按产品线维度聚合可见度、顺位与同品类竞品声量指标（Issue #443 / #457），零 DB 迁移直接由历史观测实时计算。
 */
export function buildProductLineBreakdown(
  observations: ReadonlyArray<OverviewObservationRow>,
  productLines: ReadonlyArray<ProductLineVisibilityContext>,
  market: GeoMarket,
  baseMarketContext: {
    localBrandName: string;
    aliases: readonly string[];
    competitors: unknown;
    ownedDomains?: readonly string[];
  },
): VisibilityProductLineBreakdownItem[] {
  if (productLines.length === 0 || observations.length === 0) return [];

  const lineById = new Map<string, ProductLineVisibilityContext & { id: string }>();
  for (const line of productLines) {
    if (line.id) {
      lineById.set(line.id, { ...line, id: line.id });
    }
  }
  if (lineById.size === 0) return [];

  type LineBucket = {
    productLineId: string | null;
    productLineName: string;
    matchedLine: (ProductLineVisibilityContext & { id: string }) | null;
    observations: OverviewObservationRow[];
  };

  const buckets = new Map<string, LineBucket>();
  const generalKey = '__general__';
  const generalLabel = '品牌通用';

  for (const obs of observations) {
    if (isNoAiOverviewObservation(obs)) continue;
    const rawLineId = obs.run?.productLineId ?? null;
    const matchedLine = rawLineId ? (lineById.get(rawLineId) ?? null) : null;
    const bucketKey = matchedLine ? matchedLine.id : generalKey;

    let cell = buckets.get(bucketKey);
    if (!cell) {
      const productLineName = matchedLine
        ? resolveProductLineLocalName(matchedLine, market) ||
          (typeof matchedLine.name === 'string' && matchedLine.name.trim()
            ? matchedLine.name.trim()
            : matchedLine.id)
        : generalLabel;
      cell = {
        productLineId: matchedLine ? matchedLine.id : null,
        productLineName,
        matchedLine,
        observations: [],
      };
      buckets.set(bucketKey, cell);
    }

    cell.observations.push(obs);
  }

  return [...buckets.values()]
    .filter((cell) => cell.observations.length > 0)
    .map((cell) => {
      const lineAliases = mergeProductLineBrandAliases(
        baseMarketContext.aliases,
        cell.matchedLine,
        market,
      );
      const lineCompetitors = resolveEffectiveVisibilityCompetitors(
        baseMarketContext.competitors,
        cell.matchedLine,
        market,
      );
      const lineMetrics = recomputeRunMetrics(cell.observations.map(toMetricObservation), {
        brandName: baseMarketContext.localBrandName,
        brandAliases: lineAliases,
        ownedDomains: baseMarketContext.ownedDomains ?? [],
        competitors: lineCompetitors,
      });
      return {
        productLineId: cell.productLineId,
        productLineName: cell.productLineName,
        completedChecks: lineMetrics.completedChecks,
        mentionedChecks: lineMetrics.mentionedChecks,
        visibilityPct: lineMetrics.visibilityPct,
        avgPosition: lineMetrics.avgPosition,
        top1RatePct: lineMetrics.top1RatePct,
        top3RatePct: lineMetrics.top3RatePct,
        mrrScore: lineMetrics.mrrScore,
        shareOfVoice: lineMetrics.shareOfVoice,
      };
    })
    .filter((item) => item.completedChecks > 0)
    .sort(
      (a, b) =>
        b.mrrScore - a.mrrScore ||
        b.top1RatePct - a.top1RatePct ||
        b.completedChecks - a.completedChecks ||
        a.productLineName.localeCompare(b.productLineName),
    );
}
