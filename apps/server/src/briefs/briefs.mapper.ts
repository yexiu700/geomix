import {
  CHANNEL_PROVIDERS,
  type ChannelProvider,
  defaultTargetFormatForMarket,
  GEO_BRIEF_SOURCES,
  GEO_BRIEF_STATUSES,
  GEO_RECIPES,
  GEO_TARGET_FORMATS,
  type GeoBriefChannelRecommendation,
  type GeoBriefRecord,
  type GeoBriefSource,
  type GeoBriefStatus,
  type GeoMarket,
  type GeoOutlineHeading,
  geoOutlineHeadingSchema,
  type GeoRecipe,
  type GeoTargetFormat,
  targetFormatsForMarket,
} from '@geomix/shared';
import type { Prisma } from '@prisma/client';
import { canonicalizeCitationUrlKey, isSafePublicCitationUrl } from './briefs-citation-url';
import type { GeoBriefRow } from './briefs-types';

export function parseStoredOutlineH2(raw: Prisma.JsonValue): GeoOutlineHeading[] {
  if (!Array.isArray(raw)) return [];
  const out: GeoOutlineHeading[] = [];
  for (const entry of raw) {
    const parsed = geoOutlineHeadingSchema.safeParse(entry);
    if (parsed.success) {
      out.push(parsed.data);
    }
  }
  return out;
}

const CHANNEL_PROVIDER_SET = new Set<string>(CHANNEL_PROVIDERS);

export function parseStoredChannels(raw: Prisma.JsonValue): GeoBriefChannelRecommendation[] {
  if (!Array.isArray(raw)) return [];
  const out: GeoBriefChannelRecommendation[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const rec = entry as Record<string, unknown>;
    const rawChannel = typeof rec.channel === 'string' ? rec.channel : '';
    const rawReason = typeof rec.reason === 'string' ? rec.reason : '';
    const channel = rawChannel.trim().slice(0, 80).trim();
    const reason = rawReason.trim().slice(0, 300).trim();
    if (!channel || !reason) continue;
    const key = channel.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const item: GeoBriefChannelRecommendation = {
      channel,
      reason,
    };
    if (typeof rec.providerHint === 'string' && CHANNEL_PROVIDER_SET.has(rec.providerHint)) {
      item.providerHint = rec.providerHint as ChannelProvider;
    }
    if (rec.priority === 'HIGH' || rec.priority === 'MEDIUM') {
      item.priority = rec.priority;
    }
    if (Array.isArray(rec.citedExampleUrls)) {
      const urlSet = new Set<string>();
      const urls: string[] = [];
      for (const rawUrl of rec.citedExampleUrls) {
        if (typeof rawUrl !== 'string') continue;
        const cleaned = rawUrl.trim();
        if (!cleaned || !isSafePublicCitationUrl(cleaned)) continue;
        const urlKey = canonicalizeCitationUrlKey(cleaned);
        if (!urlKey || urlSet.has(urlKey)) continue;
        urlSet.add(urlKey);
        urls.push(cleaned);
        if (urls.length >= 3) break;
      }
      if (urls.length > 0) {
        item.citedExampleUrls = urls;
      }
    }
    out.push(item);
  }
  return out;
}

function toMarket(raw?: string | null): GeoMarket {
  return raw === 'GLOBAL' ? 'GLOBAL' : 'CN';
}

function toBriefSource(raw: string): GeoBriefSource {
  return (GEO_BRIEF_SOURCES as readonly string[]).includes(raw)
    ? (raw as GeoBriefSource)
    : 'MANUAL';
}

function toBriefStatus(raw: string): GeoBriefStatus {
  return (GEO_BRIEF_STATUSES as readonly string[]).includes(raw) ? (raw as GeoBriefStatus) : 'OPEN';
}

function toRecipe(raw: string): GeoRecipe {
  return (GEO_RECIPES as readonly string[]).includes(raw) ? (raw as GeoRecipe) : 'AUTHORITY_GUIDE';
}

function toTargetFormat(raw: string, market: GeoMarket): GeoTargetFormat {
  if (
    (GEO_TARGET_FORMATS as readonly string[]).includes(raw) &&
    targetFormatsForMarket(market).includes(raw as GeoTargetFormat)
  ) {
    return raw as GeoTargetFormat;
  }
  return defaultTargetFormatForMarket(market);
}

export function presentBrief(row: GeoBriefRow, fallbackMarket?: GeoMarket): GeoBriefRecord {
  const market = toMarket(row.brandMarket?.market ?? fallbackMarket ?? 'CN');
  return {
    id: row.id,
    brandId: row.brandId,
    brandMarketId: row.brandMarketId,
    productLineId: row.productLineId ?? null,
    market,
    sourceType: toBriefSource(row.sourceType),
    sourceRunId: row.sourceRunId ?? null,
    sourceObservationIds: row.sourceObservationIds ?? [],
    sourceCitationUrl: row.sourceCitationUrl ?? null,
    targetPrompt: row.targetPrompt,
    priorityScore: row.priorityScore,
    diagnosisSummary: row.diagnosisSummary,
    recommendedRecipe: toRecipe(row.recommendedRecipe),
    targetFormat: toTargetFormat(row.targetFormat, market),
    suggestedTitle: row.suggestedTitle,
    outlineH2: parseStoredOutlineH2(row.outlineH2),
    targetFanOuts: row.targetFanOuts ?? [],
    competitorFocus: row.competitorFocus ?? [],
    matchedFactIds: row.matchedFactIds ?? [],
    missingFactHints: row.missingFactHints ?? [],
    recommendedChannels: parseStoredChannels(row.recommendedChannels),
    status: toBriefStatus(row.status),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

// Backward-compatible re-exports for callers and unit tests importing from briefs.mapper

export {
  cleanPromptForDisplay,
  dedupeTrimmed,
  collectObservedCompetitorFocus,
  parseObservationCompetitorHits,
} from './briefs-types';

export type {
  GeoBriefRow,
  ParsedCompetitorHit,
  BriefSignalCitation,
  BriefSignalObservation,
  BriefMatchedFact,
  BriefSynthesisContext,
  BriefDraft,
} from './briefs-types';

export {
  inferProviderHintForChannel,
  buildCitationDrivenRecommendedChannels,
  sanitizeRecommendedChannels,
} from './briefs-channels';

export {
  buildMissingFactHints,
  buildDeterministicBriefDraft,
  llmBriefOutputSchema,
  extractJsonCandidate,
  finalizeRealLlmBriefDraft,
} from './briefs-synthesis';

export type { LlmBriefOutput } from './briefs-synthesis';

export { CN_RECOMMENDED_CHANNELS } from '@geomix/shared';
