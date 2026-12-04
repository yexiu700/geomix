// Portions adapted from elmohq/elmo (https://github.com/elmohq/elmo), Copyright (c) 2026 Blue Whale Software, LLC, MIT License.

import { isNoiseCitationUrl, normalizeCitationUrl } from './visibility-citation-urls';
import { classifyCitationSource, normalizeGroupedVisibilityDomain } from './visibility-citations';
import {
  type CitationSourceKind,
  isNoAiOverviewObservation,
  isVisibilitySentiment,
  type SubjectMentionOptions,
  type TrackedSubject,
  type VisibilityNoAnswerReason,
  type VisibilitySentiment,
} from './visibility-constants';
import { findSubjectMentionOffsets } from './visibility-mentions';
import { rankTrackedSubjects, resolveStructuredSubjectRanks } from './visibility-ranking';
import { assessAnswerTopicRelevance } from './visibility-topic-fanout';

function roundOneDecimal(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 10) / 10;
}

/**
 * 计算可见率百分比（0..100，保留 1 位小数；分母 <= 0 时返回 0）。
 */
export function computeVisibilityPct(mentionedCount: number, completedCount: number): number {
  if (!Number.isFinite(completedCount) || completedCount <= 0) return 0;
  if (!Number.isFinite(mentionedCount) || mentionedCount <= 0) return 0;
  const clamped = Math.min(mentionedCount, completedCount);
  return roundOneDecimal((clamped / completedCount) * 100);
}

export type ShareOfVoiceEntry = {
  name: string;
  isBrand: boolean;
  mentions: number;
  sharePct: number;
};

export type ShareOfVoiceSummary = {
  totalMentions: number;
  brandMentions: number;
  brandSharePct: number;
  entries: ShareOfVoiceEntry[];
};

/**
 * 计算声量占比（Share of Voice %）：本品牌提及次数 /（本品牌 + 全部竞品提及总次数）。
 * 分母为 0 时安全返回 brandSharePct: 0，entries 按提及次数降序排列。
 */
export function computeShareOfVoice(
  brand: { name: string; mentions: number },
  competitors: ReadonlyArray<{ name: string; mentions: number }>,
): ShareOfVoiceSummary {
  const brandMentions = Math.max(
    0,
    Number.isFinite(brand.mentions) ? Math.floor(brand.mentions) : 0,
  );
  const compRows = competitors.map((comp) => ({
    name: comp.name,
    isBrand: false,
    mentions: Math.max(0, Number.isFinite(comp.mentions) ? Math.floor(comp.mentions) : 0),
  }));

  const totalMentions = brandMentions + compRows.reduce((sum, item) => sum + item.mentions, 0);

  const rawEntries: ShareOfVoiceEntry[] = [
    {
      name: brand.name,
      isBrand: true,
      mentions: brandMentions,
      sharePct: totalMentions > 0 ? roundOneDecimal((brandMentions / totalMentions) * 100) : 0,
    },
    ...compRows.map((comp) => ({
      name: comp.name,
      isBrand: false,
      mentions: comp.mentions,
      sharePct: totalMentions > 0 ? roundOneDecimal((comp.mentions / totalMentions) * 100) : 0,
    })),
  ];

  rawEntries.sort((left, right) => {
    if (right.mentions !== left.mentions) return right.mentions - left.mentions;
    if (left.isBrand !== right.isBrand) return left.isBrand ? -1 : 1;
    return left.name.localeCompare(right.name, 'zh-CN');
  });

  return {
    totalMentions,
    brandMentions,
    brandSharePct: totalMentions > 0 ? roundOneDecimal((brandMentions / totalMentions) * 100) : 0,
    entries: rawEntries,
  };
}

/**
 * 计算命中时的平均推荐顺位（保留 1 位小数；无有效顺位时返回 null）。
 */
export function computeAvgPosition(
  positions: ReadonlyArray<number | null | undefined>,
): number | null {
  const valid = positions.filter(
    (pos): pos is number => typeof pos === 'number' && Number.isFinite(pos) && pos >= 1,
  );
  if (valid.length === 0) return null;
  const sum = valid.reduce((acc, pos) => acc + pos, 0);
  return roundOneDecimal(sum / valid.length);
}

/**
 * 正文提及但无清单位次时的 MRR 保守兜底得分（低于 #5 的 0.20，高于未提及的 0）。
 * 有明确位次时亦以该值为下限保底，避免 #7 起出现顺位得分倒挂。
 */
export const MRR_MENTIONED_NO_RANK_SCORE = 0.15 as const;

export const MRR_SCORE_TOOLTIP_ZH =
  '#1=100、#2=50、#3=33、正文提及无名次=15、未提及=0（有名次不低于 15），按全部有效监测平均' as const;

export const MRR_SCORE_TOOLTIP_EN =
  '#1=100, #2=50, #3=33, mentioned without rank=15, not mentioned=0 (ranked mentions floor at 15), averaged across all valid checks' as const;

export type PositionMetricObservation = {
  mentioned: boolean;
  position: number | null | undefined;
};

export type PositionMetricsSummary = {
  avgPosition: number | null;
  top1RatePct: number;
  top3RatePct: number;
  mrrScore: number;
};

/**
 * Top-1 首推率（0–100，保留 1 位小数）：
 * 以全部有效完成监测数 completedChecks 为分母，严格统计 mentioned === true && position === 1 的占比。
 */
export function computeTop1RatePct(observations: ReadonlyArray<PositionMetricObservation>): number {
  const completedChecks = observations.length;
  if (completedChecks === 0) return 0;
  let top1Count = 0;
  for (const obs of observations) {
    if (
      obs.mentioned === true &&
      typeof obs.position === 'number' &&
      Number.isFinite(obs.position) &&
      obs.position === 1
    ) {
      top1Count += 1;
    }
  }
  return roundOneDecimal((top1Count / completedChecks) * 100);
}

/**
 * Top-3 占比（0–100，保留 1 位小数）：
 * 以全部有效完成监测数 completedChecks 为分母，严格统计 mentioned === true && position >= 1 && position <= 3 的占比。
 */
export function computeTop3RatePct(observations: ReadonlyArray<PositionMetricObservation>): number {
  const completedChecks = observations.length;
  if (completedChecks === 0) return 0;
  let top3Count = 0;
  for (const obs of observations) {
    if (
      obs.mentioned === true &&
      typeof obs.position === 'number' &&
      Number.isFinite(obs.position) &&
      obs.position >= 1 &&
      obs.position <= 3
    ) {
      top3Count += 1;
    }
  }
  return roundOneDecimal((top3Count / completedChecks) * 100);
}

/**
 * 顺位加权分（MRR 百分制 0–100，保留 1 位小数）：
 * - mentioned && position >= 1: Math.max(1 / position, 0.15)（#1=100、#2=50、#3=33.3、#4=25、#5=20、#6=16.7、#7+=15）
 * - mentioned && position == null（正文提及无清单位次）: 0.15（15 分）
 * - !mentioned: 0 分
 * - completedChecks === 0 时返回 0
 */
export function computeMrrScore(observations: ReadonlyArray<PositionMetricObservation>): number {
  const completedChecks = observations.length;
  if (completedChecks === 0) return 0;
  let totalScore = 0;
  for (const obs of observations) {
    if (obs.mentioned !== true) continue;
    if (typeof obs.position === 'number' && Number.isFinite(obs.position) && obs.position >= 1) {
      totalScore += Math.max(1 / obs.position, MRR_MENTIONED_NO_RANK_SCORE);
    } else {
      totalScore += MRR_MENTIONED_NO_RANK_SCORE;
    }
  }
  return roundOneDecimal((totalScore / completedChecks) * 100);
}

/**
 * 一次性计算顺位四元组（保留原 avgPosition 口径并新增 top1RatePct / top3RatePct / mrrScore）。
 */
export function computePositionMetrics(
  observations: ReadonlyArray<PositionMetricObservation>,
): PositionMetricsSummary {
  const mentionedPositions: Array<number | null | undefined> = [];
  for (const obs of observations) {
    if (obs.mentioned === true) {
      mentionedPositions.push(obs.position);
    }
  }
  return {
    avgPosition: computeAvgPosition(mentionedPositions),
    top1RatePct: computeTop1RatePct(observations),
    top3RatePct: computeTop3RatePct(observations),
    mrrScore: computeMrrScore(observations),
  };
}

export type SentimentSummary = {
  positive: number;
  neutral: number;
  mixed: number;
  negative: number;
  total: number;
  positivePct: number;
  negativePct: number;
};

export function computeSentimentSummary(
  sentiments: ReadonlyArray<VisibilitySentiment | string | null | undefined>,
): SentimentSummary {
  let positive = 0;
  let neutral = 0;
  let mixed = 0;
  let negative = 0;

  for (const item of sentiments) {
    if (!item || typeof item !== 'string') continue;
    if (item === 'positive') positive += 1;
    else if (item === 'neutral') neutral += 1;
    else if (item === 'mixed') mixed += 1;
    else if (item === 'negative') negative += 1;
  }

  const total = positive + neutral + mixed + negative;
  return {
    positive,
    neutral,
    mixed,
    negative,
    total,
    positivePct: total > 0 ? roundOneDecimal((positive / total) * 100) : 0,
    negativePct: total > 0 ? roundOneDecimal((negative / total) * 100) : 0,
  };
}

export type RawCitationForMetrics = {
  url: string;
  domain?: string | null;
  sourceKind?: string | null;
};

export type RawObservationForMetrics = {
  id?: string;
  engine?: string | null;
  status?: string;
  promptText?: string | null;
  answerText?: string | null;
  brandMentioned?: boolean | null;
  brandPosition?: number | null;
  brandSentiment?: string | null;
  topicRelevant?: boolean | null;
  competitorHits?: unknown;
  rawMeta?: unknown;
  rawMetaJson?: unknown;
  noAnswerReason?: VisibilityNoAnswerReason | null;
  citations?: readonly RawCitationForMetrics[] | null;
};

export type ProfileForMetrics = {
  brandName: string;
  brandAliases?: readonly string[];
  ownedDomains?: readonly string[];
  competitors?: ReadonlyArray<{
    name: string;
    aliases?: readonly string[];
    domains?: readonly string[];
  }>;
};

export type DomainMetricItem = {
  domain: string;
  sourceKind: CitationSourceKind;
  count: number;
  observationCount: number;
};

export type RecomputedRunMetrics = {
  completedChecks: number;
  mentionedChecks: number;
  visibilityPct: number;
  shareOfVoice: ShareOfVoiceSummary;
  avgPosition: number | null;
  top1RatePct: number;
  top3RatePct: number;
  mrrScore: number;
  sentimentSummary: SentimentSummary;
  totalCitations: number;
  ownedCitations: number;
  ownedCitationChecks: number;
  ownedCitationRatePct: number;
  ownedCitationCheckRatePct: number;
  topDomains: DomainMetricItem[];
  noAiOverviewChecks?: number;
  simulatedChecks?: number;
  hasSimulatedObservations?: boolean;
};

function parseCompetitorHitsArray(raw: unknown): Array<{
  name: string;
  mentioned: boolean;
  position: number | null;
  sentiment: VisibilitySentiment | null;
}> | null {
  if (!Array.isArray(raw)) return null;
  const parsed: Array<{
    name: string;
    mentioned: boolean;
    position: number | null;
    sentiment: VisibilitySentiment | null;
  }> = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    if (typeof obj.name !== 'string') continue;
    parsed.push({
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
  return parsed;
}

/**
 * 纯函数审计重算：直接基于原始观测记录与引用明细幂等重算全部核心可见性指标。
 */
export function recomputeRunMetrics(
  observations: readonly RawObservationForMetrics[],
  profile: ProfileForMetrics,
): RecomputedRunMetrics {
  const successObservations = observations.filter(
    (obs) => obs.status === undefined || obs.status === 'SUCCESS',
  );
  let noAiOverviewChecks = 0;
  const completed: RawObservationForMetrics[] = [];
  for (const obs of successObservations) {
    if (isNoAiOverviewObservation(obs)) {
      noAiOverviewChecks += 1;
      continue;
    }
    completed.push(obs);
  }
  const completedChecks = completed.length;

  const ownedDomains = profile.ownedDomains ?? [];
  const competitors = profile.competitors ?? [];
  const competitorDomains = competitors.flatMap((comp) => comp.domains ?? []);
  const competitorNames = competitors.map((comp) => comp.name);
  const competitorMentionCounts = new Map<string, number>();
  const competitorNameByLower = new Map<string, string>();
  for (const comp of competitors) {
    competitorMentionCounts.set(comp.name, 0);
    const key = comp.name.replace(/\s+/g, ' ').trim().toLowerCase();
    if (key && !competitorNameByLower.has(key)) {
      competitorNameByLower.set(key, comp.name);
    }
    for (const alias of comp.aliases ?? []) {
      const aliasKey = alias.replace(/\s+/g, ' ').trim().toLowerCase();
      if (aliasKey && !competitorNameByLower.has(aliasKey)) {
        competitorNameByLower.set(aliasKey, comp.name);
      }
    }
  }

  let mentionedChecks = 0;
  const positionObs: PositionMetricObservation[] = [];
  const sentiments: Array<string | null> = [];
  let totalCitations = 0;
  let ownedCitations = 0;
  let ownedCitationChecks = 0;

  const domainAgg = new Map<
    string,
    { sourceKind: CitationSourceKind; count: number; obsIndices: Set<number> }
  >();

  completed.forEach((obs, obsIdx) => {
    const citations = (obs.citations ?? []).filter((item) => !isNoiseCitationUrl(item.url));
    const citedUrls = citations.map((item) => item.url);
    const mentionOptions: SubjectMentionOptions | undefined = obs.promptText
      ? { promptText: obs.promptText }
      : undefined;

    const isOffTopic =
      obs.topicRelevant === false ||
      (Boolean(obs.promptText) &&
        Boolean(obs.answerText) &&
        !assessAnswerTopicRelevance(obs.promptText ?? '', obs.answerText ?? '', {
          brandName: profile.brandName,
          brandAliases: profile.brandAliases,
          competitorNames,
        }).relevant);

    let brandMentioned: boolean;
    let brandPosition: number | null = obs.brandPosition ?? null;

    if (isOffTopic) {
      brandMentioned = false;
      brandPosition = null;
    } else if (typeof obs.brandMentioned === 'boolean') {
      brandMentioned = obs.brandMentioned;
    } else {
      const brandSubject: TrackedSubject = {
        name: profile.brandName,
        aliases: profile.brandAliases ?? [],
        domains: ownedDomains,
      };
      const brandOffsets = findSubjectMentionOffsets(
        obs.answerText ?? '',
        brandSubject,
        citedUrls,
        mentionOptions,
      );
      brandMentioned = brandOffsets.length > 0;
      if (brandMentioned && brandPosition === null) {
        const structuredRanks = resolveStructuredSubjectRanks(
          obs.answerText ?? '',
          [
            { key: 'brand', subject: brandSubject },
            ...competitors.map((comp, idx) => ({
              key: `comp:${idx}`,
              subject: {
                name: comp.name,
                aliases: comp.aliases ?? [],
                domains: comp.domains ?? [],
              },
            })),
          ],
          mentionOptions,
        );
        const ranked = rankTrackedSubjects([
          {
            name: profile.brandName,
            mentioned: true,
            firstMention: brandOffsets[0] ?? null,
            structuredRank: structuredRanks.get('brand')?.structuredRank ?? null,
          },
          ...competitors.map((comp, idx) => {
            const compOffsets = findSubjectMentionOffsets(
              obs.answerText ?? '',
              {
                name: comp.name,
                aliases: comp.aliases ?? [],
                domains: comp.domains ?? [],
              },
              citedUrls,
              mentionOptions,
            );
            return {
              name: comp.name,
              mentioned: compOffsets.length > 0,
              firstMention: compOffsets[0] ?? null,
              structuredRank: structuredRanks.get(`comp:${idx}`)?.structuredRank ?? null,
            };
          }),
        ]);
        brandPosition = ranked[0]?.position ?? null;
      }
    }

    positionObs.push({
      mentioned: brandMentioned,
      position: brandMentioned ? brandPosition : null,
    });

    if (brandMentioned) {
      mentionedChecks += 1;
      sentiments.push(obs.brandSentiment ?? null);
    }

    const storedHits = parseCompetitorHitsArray(obs.competitorHits);
    const evaluatedCanonical = new Set<string>();
    const countedInObs = new Set<string>();
    if (storedHits) {
      for (const hit of storedHits) {
        const canonicalName = competitorMentionCounts.has(hit.name)
          ? hit.name
          : competitorNameByLower.get(hit.name.replace(/\s+/g, ' ').trim().toLowerCase());
        if (!canonicalName) continue;
        evaluatedCanonical.add(canonicalName);
        if (hit.mentioned && !countedInObs.has(canonicalName)) {
          countedInObs.add(canonicalName);
          competitorMentionCounts.set(
            canonicalName,
            (competitorMentionCounts.get(canonicalName) ?? 0) + 1,
          );
        }
      }
    }
    if (typeof obs.answerText === 'string' && obs.answerText.length > 0) {
      for (const comp of competitors) {
        if (evaluatedCanonical.has(comp.name)) continue;
        // Reconcile unstored/newly-added configured competitors by explicit answerText mention only
        // (avoid domain-only citation fallback inflating SoV when storedHits already exists, #505/#435).
        const compOffsets = findSubjectMentionOffsets(
          obs.answerText,
          {
            name: comp.name,
            aliases: comp.aliases ?? [],
            domains: storedHits ? [] : (comp.domains ?? []),
          },
          storedHits ? undefined : citedUrls,
          mentionOptions,
        );
        if (compOffsets.length > 0 && !countedInObs.has(comp.name)) {
          countedInObs.add(comp.name);
          competitorMentionCounts.set(comp.name, (competitorMentionCounts.get(comp.name) ?? 0) + 1);
        }
      }
    }

    let hasOwnedInObs = false;
    for (const cite of citations) {
      const normalizedUrl = cite.url ? normalizeCitationUrl(cite.url) : '';
      if (normalizedUrl && isNoiseCitationUrl(normalizedUrl)) continue;
      const domain = normalizeGroupedVisibilityDomain(normalizedUrl || cite.domain || '');
      if (!domain) continue;
      const sourceKind = classifyCitationSource(normalizedUrl || domain, {
        ownedDomains,
        competitorDomains,
      });
      totalCitations += 1;
      if (sourceKind === 'OWNED') {
        ownedCitations += 1;
        hasOwnedInObs = true;
      }

      const existing = domainAgg.get(domain);
      if (existing) {
        existing.count += 1;
        existing.obsIndices.add(obsIdx);
      } else {
        domainAgg.set(domain, {
          sourceKind,
          count: 1,
          obsIndices: new Set([obsIdx]),
        });
      }
    }
    if (hasOwnedInObs) ownedCitationChecks += 1;
  });

  const topDomains: DomainMetricItem[] = [...domainAgg.entries()]
    .map(([domain, meta]) => ({
      domain,
      sourceKind: meta.sourceKind,
      count: meta.count,
      observationCount: meta.obsIndices.size,
    }))
    .sort((left, right) => {
      if (right.count !== left.count) return right.count - left.count;
      return left.domain.localeCompare(right.domain);
    });

  const posMetrics = computePositionMetrics(positionObs);

  return {
    completedChecks,
    mentionedChecks,
    visibilityPct: computeVisibilityPct(mentionedChecks, completedChecks),
    shareOfVoice: computeShareOfVoice(
      { name: profile.brandName, mentions: mentionedChecks },
      competitors.map((comp) => ({
        name: comp.name,
        mentions: competitorMentionCounts.get(comp.name) ?? 0,
      })),
    ),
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
  };
}
