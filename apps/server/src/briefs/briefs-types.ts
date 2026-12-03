import type {
  BrandFactSlot,
  ChannelProvider,
  CitationSourceKind,
  GeoBriefChannelRecommendation,
  GeoBriefSource,
  GeoMarket,
  GeoOutlineHeading,
  GeoRecipe,
  GeoTargetFormat,
  NearMissActionKind,
  NearMissTier,
  SupportedLocale,
} from '@geomix/shared';
import type { Prisma } from '@prisma/client';
import { parseStoredDiscoveredCompetitors } from '../visibility/visibility.mapper';
import type { NearMissPageDiagnosis } from './near-miss-diagnosis';

const BRACKETED_METADATA_TAG = /\[[A-Z][A-Z0-9_-]{1,31}\]/g;

export type GeoBriefRow = {
  id: string;
  brandId: string;
  brandMarketId: string;
  productLineId?: string | null;
  sourceType: string;
  sourceRunId: string | null;
  sourceObservationIds: string[];
  sourceCitationUrl: string | null;
  targetPrompt: string;
  priorityScore: number;
  diagnosisSummary: string;
  recommendedRecipe: string;
  targetFormat: string;
  suggestedTitle: string;
  outlineH2: Prisma.JsonValue;
  targetFanOuts: string[];
  competitorFocus: string[];
  matchedFactIds: string[];
  missingFactHints: string[];
  recommendedChannels: Prisma.JsonValue;
  status: string;
  createdAt: Date;
  updatedAt: Date;
  brandMarket?: { market: string } | null;
};

export type ParsedCompetitorHit = {
  name: string;
  mentioned: boolean;
  position: number | null;
};

export type BriefSignalCitation = {
  url: string;
  domain: string;
  title: string | null;
  sourceKind: CitationSourceKind;
  position?: number;
};

export type BriefSignalObservation = {
  id: string;
  runId: string;
  promptText: string;
  engine: string;
  answerText: string | null;
  brandMentioned: boolean | null;
  brandPosition: number | null;
  brandSentiment: string | null;
  brandPassage?: string | null;
  competitorHits: Prisma.JsonValue;
  rawMetaJson?: Prisma.JsonValue | null;
  fanOutQueries: string[];
  citations: BriefSignalCitation[];
};

export type BriefMatchedFact = {
  factId: string;
  slot: BrandFactSlot;
  title: string;
  content: string;
};

export type BriefSynthesisContext = {
  market: GeoMarket;
  targetLocale?: SupportedLocale;
  brandName: string;
  localBrandName: string;
  category: string;
  sourceType: GeoBriefSource;
  priorityScore: number;
  targetPrompt: string;
  sourceRunId: string | null;
  sourceObservationIds: string[];
  sourceCitationUrl: string | null;
  sourceCitationTitle?: string | null;
  sourceArticleHeadings?: readonly string[];
  sourceArticleExcerpt?: string | null;
  usedPastedFallback?: boolean;
  competitorFocus: string[];
  targetFanOuts: string[];
  observations: readonly BriefSignalObservation[];
  citations: readonly BriefSignalCitation[];
  ownedDomains?: readonly string[];
  competitorDomains?: readonly string[];
  competitorNames?: readonly string[];
  boundChannelProviders?: readonly ChannelProvider[];
  matchedFacts: readonly BriefMatchedFact[];
  presentFactSlots: ReadonlySet<BrandFactSlot>;
  nearMiss?: {
    tier: NearMissTier;
    actionKind?: NearMissActionKind;
    diagnosis?: NearMissPageDiagnosis;
  };
};

export type BriefDraft = {
  diagnosisSummary: string;
  recommendedRecipe: GeoRecipe;
  targetFormat: GeoTargetFormat;
  suggestedTitle: string;
  outlineH2: GeoOutlineHeading[];
  targetFanOuts: string[];
  competitorFocus: string[];
  matchedFactIds: string[];
  missingFactHints: string[];
  recommendedChannels: GeoBriefChannelRecommendation[];
};

export function cleanPromptForDisplay(raw: string): string {
  return raw.replace(BRACKETED_METADATA_TAG, ' ').replace(/\s+/g, ' ').trim();
}

export function dedupeTrimmed(values: readonly string[], maxItems = 20): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const cleaned = raw.trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= maxItems) break;
  }
  return out;
}

export function collectObservedCompetitorFocus(
  observations: readonly BriefSignalObservation[],
  fallbackCompetitors: readonly string[],
  maxItems = 6,
): string[] {
  const scores = new Map<string, { label: string; score: number }>();
  const addScore = (rawName: string, weight: number) => {
    const cleaned = rawName.trim();
    if (!cleaned) return;
    const key = cleaned.toLowerCase();
    const existing = scores.get(key);
    if (existing) {
      existing.score += weight;
    } else {
      scores.set(key, { label: cleaned, score: weight });
    }
  };

  for (const obs of observations) {
    const seenInObs = new Set<string>();
    for (const hit of parseObservationCompetitorHits(obs.competitorHits)) {
      if (!hit.mentioned) continue;
      const key = hit.name.trim().toLowerCase();
      if (!key || seenInObs.has(key)) continue;
      seenInObs.add(key);
      const weight =
        typeof hit.position === 'number' && Number.isFinite(hit.position) && hit.position >= 1
          ? 1 + 1 / hit.position
          : 0.6;
      addScore(hit.name, weight);
    }
    if (obs.rawMetaJson) {
      for (const disc of parseStoredDiscoveredCompetitors(obs.rawMetaJson)) {
        const key = disc.name.trim().toLowerCase();
        if (!key || seenInObs.has(key)) continue;
        seenInObs.add(key);
        const weight =
          typeof disc.position === 'number' && Number.isFinite(disc.position) && disc.position >= 1
            ? 1 + 1 / disc.position
            : 0.6;
        addScore(disc.name, weight);
      }
    }
  }

  const ranked = [...scores.values()]
    .sort((a, b) => b.score - a.score || a.label.localeCompare(b.label))
    .map((entry) => entry.label);
  if (ranked.length > 0) {
    return ranked.slice(0, maxItems);
  }
  return dedupeTrimmed(fallbackCompetitors, maxItems);
}

export function parseObservationCompetitorHits(raw: Prisma.JsonValue): ParsedCompetitorHit[] {
  if (!Array.isArray(raw)) return [];
  const out: ParsedCompetitorHit[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const rec = entry as Record<string, unknown>;
    const name = typeof rec.name === 'string' ? rec.name.trim() : '';
    if (!name) continue;
    const mentioned = rec.mentioned === true;
    const position =
      typeof rec.position === 'number' && Number.isFinite(rec.position) ? rec.position : null;
    out.push({ name, mentioned, position });
  }
  return out;
}

export function summarizeCitationKinds(citations: readonly BriefSignalCitation[]) {
  const counts: Record<CitationSourceKind, number> = {
    OWNED: 0,
    COMPETITOR: 0,
    SOCIAL: 0,
    AUTHORITY: 0,
    ECOMMERCE: 0,
    OTHER: 0,
  };
  for (const cite of citations) {
    counts[cite.sourceKind] = (counts[cite.sourceKind] ?? 0) + 1;
  }
  return counts;
}
