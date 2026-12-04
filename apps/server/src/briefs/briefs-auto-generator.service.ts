import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  API_ERROR,
  BRAND_FACT_TOP_K_CHUNKS,
  CHANNEL_PROVIDERS,
  GEO_BRIEF_SOURCE_LABELS,
  NEAR_MISS_TIER_LABELS,
  classifyCitationSource,
  compareGeoBriefPriority,
  computeGeoBriefPriorityScore,
  extractArticleFromHtml,
  extractSourceHeadingsFromHtml,
  filterRelevantFanOutQueries,
  isHowToTroubleshootPrompt,
  isNoAiOverviewObservation,
  isNoiseCitationUrl,
  isNonCounterableCitationUrl,
  readProductLineMarketCompetitors,
  resolveEffectiveCategory,
  resolveEffectiveLocale,
  resolveLocaleWritingDirective,
  stripHtmlToText,
  type BrandFactSlot,
  type ChannelProvider,
  type CitationSourceKind,
  type GeoBriefSource,
  type GeoMarket,
} from '@geomix/shared';
import { TX_OPTIONS } from '../billing/billing.sql';
import { BrandFactIndexRunner } from '../brands/brand-fact-index.runner';
import { ApiError } from '../common/api-error';
import { PublicFetchService } from '../infra/adapters.module';
import { LlmService, assertCompletionAllowed, type LlmMessage } from '../infra/llm';
import { ProviderError } from '../infra/provider-error';
import { PrismaService } from '../prisma/prisma.service';
import type {
  OnVisibilityRunCompleteHook,
  VisibilityRunCompleteEvent,
} from '../visibility/visibility-run.runner';
import {
  collectAllMarketCompetitorDomains,
  mergeVisibilityCompetitorsForAllLines,
  type ProductLineVisibilityContext,
} from '../visibility/visibility.mapper';
import {
  buildDeterministicBriefDraft,
  extractJsonCandidate,
  finalizeRealLlmBriefDraft,
  llmBriefOutputSchema,
} from './briefs-synthesis';
import {
  cleanPromptForDisplay,
  collectObservedCompetitorFocus,
  dedupeTrimmed,
  parseObservationCompetitorHits,
  type BriefDraft,
  type BriefMatchedFact,
  type BriefSignalCitation,
  type BriefSignalObservation,
  type BriefSynthesisContext,
} from './briefs-types';
import { NEAR_MISS_GAP_LABELS } from './near-miss-diagnosis';

const MAX_AUTO_BRIEFS_PER_RUN = 5;

const SEVERE_DEFECT_CUE_RE =
  /(?:不推荐|慎选|差评|严重缺陷|明显短板|故障|黑屏|闪屏|烧屏|断联|not\s+recommended|avoid\b|deal-?breaker|major\s+flaw|serious\s+(?:issue|flaw|problem)|severe\s+(?:issue|defect)|reliability\s+(?:issue|problem)|defective|broken|unusable)/i;

function buildObservationContextExcerpt(
  answerText: string | null | undefined,
  targetTerms: readonly string[],
  maxChars = 700,
): string {
  const cleaned = (answerText ?? '').replace(/\s+/g, ' ').trim();
  if (!cleaned || cleaned.length <= maxChars) {
    return cleaned;
  }

  const lower = cleaned.toLowerCase();
  let hitIdx = -1;
  for (const term of targetTerms) {
    const trimmed = term.trim().toLowerCase();
    if (trimmed.length < 2) continue;
    const idx = lower.indexOf(trimmed, 200);
    if (idx >= 200 && (hitIdx < 0 || idx < hitIdx)) {
      hitIdx = idx;
    }
  }

  if (hitIdx >= 200) {
    const head = cleaned.slice(0, 220).trimEnd();
    const winStart = Math.max(220, hitIdx - 120);
    const window = cleaned.slice(winStart, hitIdx + 340).trim();
    return `${head} ... ${window}`.slice(0, maxChars);
  }

  const head = cleaned.slice(0, 380).trimEnd();
  const tail = cleaned.slice(-280).trimStart();
  return `${head} ... ${tail}`.slice(0, maxChars);
}

export type AutoBriefCandidate = {
  sourceType: GeoBriefSource;
  priorityScore: number;
  targetPrompt: string;
  sourceObservationIds: string[];
  sourceCitationUrl: string | null;
  sourceCitationTitle: string | null;
  competitorFocus: string[];
  targetFanOuts: string[];
  observations: BriefSignalObservation[];
  citations: BriefSignalCitation[];
};

function toCitationSourceKind(raw: string): CitationSourceKind {
  switch (raw) {
    case 'OWNED':
    case 'COMPETITOR':
    case 'SOCIAL':
    case 'AUTHORITY':
    case 'ECOMMERCE':
    case 'OTHER':
      return raw;
    default:
      return 'OTHER';
  }
}

function toBrandFactSlot(raw: string): BrandFactSlot {
  switch (raw) {
    case 'PRODUCT_SPECS':
    case 'DIFFERENTIATORS':
    case 'CREDENTIALS':
    case 'CASE_STUDIES':
    case 'EXTRA_DOC':
      return raw;
    default:
      return 'EXTRA_DOC';
  }
}

function normalizePromptKey(promptText: string): string {
  return promptText.trim().toLowerCase().replace(/\s+/g, ' ');
}

function collectCompetitorFocus(
  observations: readonly BriefSignalObservation[],
  fallbackCompetitors: readonly string[],
): string[] {
  return collectObservedCompetitorFocus(observations, fallbackCompetitors, 6);
}

/**
 * 纯函数：将单次 VisibilityRun 的有效观测记录聚类为 P1–P5 优先级候选列表（Top 1–5）。
 * 保持严格 PRD §4.3 优先级：P1 AUTO_GAP (90-100) > P2 SENTIMENT_RISK (80-89) >
 * P3 LOW_RANK (70-79) > P5 CITATION_COUNTER (60-75) / P4 FANOUT_CLUSTER (60-69) > fallback (55)。
 */
export function clusterVisibilityRunCandidates(input: {
  observations: readonly BriefSignalObservation[];
  fallbackCompetitors?: readonly string[];
  brandName?: string;
  category?: string;
  maxCandidates?: number;
}): AutoBriefCandidate[] {
  const maxCandidates = Math.max(1, Math.min(10, input.maxCandidates ?? MAX_AUTO_BRIEFS_PER_RUN));
  const fallbackCompetitors = input.fallbackCompetitors ?? [];
  const effectiveObservations = input.observations.filter((obs) => !isNoAiOverviewObservation(obs));
  if (effectiveObservations.length === 0) return [];

  const groups = new Map<string, BriefSignalObservation[]>();
  for (const obs of effectiveObservations) {
    const key = normalizePromptKey(obs.promptText);
    const list = groups.get(key) ?? [];
    list.push(obs);
    groups.set(key, list);
  }

  const candidates: AutoBriefCandidate[] = [];
  const promptGroupsList: Array<{
    targetPrompt: string;
    obsList: BriefSignalObservation[];
    competitorFocus: string[];
    groupFanOuts: string[];
    groupCitations: BriefSignalCitation[];
  }> = [];

  for (const [, obsList] of groups.entries()) {
    const targetPrompt = obsList[0]!.promptText.trim();
    const obsIds = obsList.map((o) => o.id);
    const groupCitations = obsList.flatMap((o) => o.citations);

    const brandMentionedObs = obsList.filter((o) => o.brandMentioned === true);
    const brandMentionedCount = brandMentionedObs.length;

    let competitorEngineHits = 0;
    for (const obs of obsList) {
      const hits = parseObservationCompetitorHits(obs.competitorHits);
      if (hits.some((h) => h.mentioned)) {
        competitorEngineHits += 1;
      }
    }
    const competitorFocus = collectCompetitorFocus(obsList, fallbackCompetitors);
    const groupFanOuts = filterRelevantFanOutQueries(
      obsList.flatMap((o) => o.fanOutQueries),
      targetPrompt,
      {
        brandName: input.brandName,
        competitorNames: competitorFocus,
        category: input.category,
      },
    );
    promptGroupsList.push({
      targetPrompt,
      obsList,
      competitorFocus,
      groupFanOuts,
      groupCitations,
    });

    const negativeObs = brandMentionedObs.filter((o) => o.brandSentiment === 'negative');
    const mixedObs = brandMentionedObs.filter((o) => o.brandSentiment === 'mixed');
    const negativeCount = negativeObs.length;
    const mixedCount = mixedObs.length;
    const positions = brandMentionedObs
      .map((o) => o.brandPosition)
      .filter((p): p is number => typeof p === 'number' && Number.isFinite(p));
    const avgPosition =
      positions.length > 0 ? positions.reduce((a, b) => a + b, 0) / positions.length : null;

    // P1: AUTO_GAP (90-100)
    if (brandMentionedCount === 0) {
      candidates.push({
        sourceType: 'AUTO_GAP',
        priorityScore: computeGeoBriefPriorityScore({
          sourceType: 'AUTO_GAP',
          competitorEngineHits,
          competitorCount: competitorFocus.length,
        }),
        targetPrompt,
        sourceObservationIds: obsIds,
        sourceCitationUrl: null,
        sourceCitationTitle: null,
        competitorFocus,
        targetFanOuts: groupFanOuts.slice(0, 8),
        observations: obsList,
        citations: groupCitations,
      });
      continue;
    }

    // P2: SENTIMENT_RISK (80-89)
    const shouldTriggerSentimentRisk =
      negativeCount > 0 ||
      (mixedCount > 0 &&
        (mixedCount >= 2 ||
          mixedObs.some((o) => o.brandPosition === null || o.brandPosition >= 2) ||
          (brandMentionedCount > 0 &&
            mixedCount / brandMentionedCount >= 0.5 &&
            mixedObs.some(
              (o) =>
                SEVERE_DEFECT_CUE_RE.test(o.brandPassage ?? '') ||
                SEVERE_DEFECT_CUE_RE.test(o.answerText ?? ''),
            ))));

    if (shouldTriggerSentimentRisk) {
      candidates.push({
        sourceType: 'SENTIMENT_RISK',
        priorityScore: computeGeoBriefPriorityScore({
          sourceType: 'SENTIMENT_RISK',
          negativeCount,
          mixedCount,
        }),
        targetPrompt,
        sourceObservationIds: obsIds,
        sourceCitationUrl: null,
        sourceCitationTitle: null,
        competitorFocus,
        targetFanOuts: groupFanOuts.slice(0, 8),
        observations: obsList,
        citations: groupCitations,
      });
      continue;
    }

    // Partial visibility blindspot (78-88): >50% of engines omitted the brand
    if (obsList.length >= 2 && brandMentionedCount / obsList.length < 0.5) {
      candidates.push({
        sourceType: 'AUTO_GAP',
        priorityScore: computeGeoBriefPriorityScore({
          sourceType: 'AUTO_GAP',
          partialMentionedCount: brandMentionedCount,
          totalEngineChecks: obsList.length,
          competitorEngineHits,
          competitorCount: competitorFocus.length,
        }),
        targetPrompt,
        sourceObservationIds: obsIds,
        sourceCitationUrl: null,
        sourceCitationTitle: null,
        competitorFocus,
        targetFanOuts: groupFanOuts.slice(0, 8),
        observations: obsList,
        citations: groupCitations,
      });
      continue;
    }

    // P3: LOW_RANK (70-79) — include unranked body mentions (position = null) as effective rank 5+
    const effectiveAvgPosition =
      avgPosition !== null
        ? avgPosition
        : brandMentionedCount > 0 && positions.length === 0
          ? 5
          : null;
    if (effectiveAvgPosition !== null && effectiveAvgPosition >= 3) {
      candidates.push({
        sourceType: 'LOW_RANK',
        priorityScore: computeGeoBriefPriorityScore({
          sourceType: 'LOW_RANK',
          avgPosition: effectiveAvgPosition,
          competitorEngineHits,
        }),
        targetPrompt,
        sourceObservationIds: obsIds,
        sourceCitationUrl: null,
        sourceCitationTitle: null,
        competitorFocus,
        targetFanOuts: groupFanOuts.slice(0, 8),
        observations: obsList,
        citations: groupCitations,
      });
      continue;
    }

    // P4 (per-prompt): FANOUT_CLUSTER (60-69)
    if (groupFanOuts.length >= 3) {
      candidates.push({
        sourceType: 'FANOUT_CLUSTER',
        priorityScore: computeGeoBriefPriorityScore({
          sourceType: 'FANOUT_CLUSTER',
          fanOutCount: groupFanOuts.length,
        }),
        targetPrompt,
        sourceObservationIds: obsIds,
        sourceCitationUrl: null,
        sourceCitationTitle: null,
        competitorFocus,
        targetFanOuts: groupFanOuts.slice(0, 8),
        observations: obsList,
        citations: groupCitations,
      });
    }
  }

  // P5: CITATION_COUNTER (60-75) — evaluated per prompt group when that prompt has 0 owned citations
  for (const group of promptGroupsList) {
    const validGroupCites = group.groupCitations.filter(
      (cite) => !(cite.url && isNoiseCitationUrl(cite.url)),
    );
    if (validGroupCites.length === 0) continue;
    const groupOwnedCount = validGroupCites.filter((c) => c.sourceKind === 'OWNED').length;
    if (groupOwnedCount > 0) continue;

    const urlBuckets = new Map<
      string,
      {
        citation: BriefSignalCitation;
        count: number;
        obsMap: Map<string, BriefSignalObservation>;
      }
    >();
    for (const obs of group.obsList) {
      for (const citation of obs.citations) {
        if (citation.sourceKind === 'OWNED') continue;
        const key = citation.url.trim();
        if (!key || isNoiseCitationUrl(key) || isNonCounterableCitationUrl(key)) continue;
        const existing = urlBuckets.get(key);
        if (existing) {
          existing.count += 1;
          existing.obsMap.set(obs.id, obs);
        } else {
          urlBuckets.set(key, {
            citation,
            count: 1,
            obsMap: new Map([[obs.id, obs]]),
          });
        }
      }
    }

    const topCounter = [...urlBuckets.values()]
      .filter((entry) => entry.count >= 2 || entry.citation.sourceKind === 'COMPETITOR')
      .sort((a, b) => {
        const compDiff =
          (b.citation.sourceKind === 'COMPETITOR' ? 1 : 0) -
          (a.citation.sourceKind === 'COMPETITOR' ? 1 : 0);
        if (compDiff !== 0) return compDiff;
        return b.count - a.count;
      })[0];

    if (topCounter) {
      const counterObsList = [...topCounter.obsMap.values()];
      const counterCompetitors = collectCompetitorFocus(counterObsList, fallbackCompetitors);
      candidates.push({
        sourceType: 'CITATION_COUNTER',
        priorityScore: computeGeoBriefPriorityScore({
          sourceType: 'CITATION_COUNTER',
          citationCount: topCounter.count,
          ownedCitationCount: 0,
          isCompetitorSource: topCounter.citation.sourceKind === 'COMPETITOR',
        }),
        targetPrompt: group.targetPrompt,
        sourceObservationIds: counterObsList.map((o) => o.id),
        sourceCitationUrl: topCounter.citation.url,
        sourceCitationTitle: topCounter.citation.title,
        competitorFocus: counterCompetitors,
        targetFanOuts: filterRelevantFanOutQueries(
          counterObsList.flatMap((o) => o.fanOutQueries),
          group.targetPrompt,
          {
            brandName: input.brandName,
            competitorNames: counterCompetitors,
            category: input.category,
          },
        ).slice(0, 8),
        observations: counterObsList,
        citations: counterObsList.flatMap((o) => o.citations),
      });
    }
  }

  // Fallback consolidation brief (strictly scoped to the first prompt group; never mix cross-prompt fanOuts)
  if (candidates.length === 0) {
    const firstGroup = promptGroupsList[0]!;
    const sourceType: GeoBriefSource =
      firstGroup.groupFanOuts.length >= 2 ? 'FANOUT_CLUSTER' : 'MANUAL';
    candidates.push({
      sourceType,
      priorityScore: computeGeoBriefPriorityScore({
        sourceType,
        fanOutCount: firstGroup.groupFanOuts.length,
      }),
      targetPrompt: firstGroup.targetPrompt,
      sourceObservationIds: firstGroup.obsList.map((o) => o.id),
      sourceCitationUrl: null,
      sourceCitationTitle: null,
      competitorFocus: firstGroup.competitorFocus,
      targetFanOuts: firstGroup.groupFanOuts.slice(0, 8),
      observations: [...firstGroup.obsList],
      citations: [...firstGroup.groupCitations],
    });
  }

  return candidates.sort(compareGeoBriefPriority).slice(0, maxCandidates);
}

export function buildBriefSynthesisMessages(
  ctx: BriefSynthesisContext,
  strictRetry: boolean,
): LlmMessage[] {
  const isGlobal = ctx.market === 'GLOBAL';
  const effectiveLocale = resolveEffectiveLocale(ctx.targetLocale, ctx.market);
  const directive = resolveLocaleWritingDirective(effectiveLocale);
  const isHowToPrompt =
    ctx.sourceType !== 'CITATION_COUNTER' && isHowToTroubleshootPrompt(ctx.targetPrompt);
  const languageRules = isGlobal
    ? [
        '- market=GLOBAL: diagnosisSummary MUST be concise Chinese (2-3 sentences for the Chinese operator).',
        `- suggestedTitle MUST be written in natural ${directive.nativeLabel} (${directive.locale}) (FTC-compliant; natural terms like Best/Top are allowed).`,
        `- EVERY outlineH2[i].heading MUST be written in natural ${directive.nativeLabel} (${directive.locale}).`,
        '- targetFormat MUST be "GLOBAL_AUTHORITY_GUIDE" or "GLOBAL_COMMUNITY_DISCUSSION".',
        '- recommendedChannels MUST ONLY include global channels (Independent Blog/Docs (llms.txt + JSON-LD), Reddit, Quora, Trustpilot/G2, Independent Review Media) and NEVER Chinese platforms.',
      ]
    : [
        '- market=CN: diagnosisSummary、suggestedTitle、outlineH2 全部输出简体中文。',
        '- targetFormat 必须为 "CN_DEEP_REVIEW" 或 "CN_COMMUNITY_QA"。',
        '- recommendedChannels 推荐国内高权阵地（字节头条/抖音图文、知乎、什么值得买、微信公众号、小红书、官网）。',
      ];

  const systemContent = [
    '你是 GeoMix Diagnosis-to-Brief 写作诊断引擎，负责将 AI 可见度观测信号转化为高引用 GEO 写作意见卡。',
    '请仅输出严格合法的 JSON 对象（不要输出 Markdown 解释），结构如下：',
    '{"diagnosisSummary":"2-3句中文归因","recommendedRecipe":"AUTHORITY_GUIDE|COMPARISON_MATRIX|OBJECTION_FAQ|CITATION_COUNTER","targetFormat":"...","suggestedTitle":"标题","outlineH2":[{"heading":"H2标题","intent":"写作意图","fanOutRef":"可选拆解词"}],"missingFactHints":["缺失事实补强建议"],"recommendedChannels":[{"channel":"渠道名","reason":"推荐理由"}]}',
    '强制约束：',
    '- outlineH2 至少包含 3–5 个清晰 H2 小节。',
    '- 若引用源列表为空，请基于回答正文、竞品露出差距与品牌事实卡生成高质量意见，严禁输出空大纲或报错。',
    '- 标题、诊断摘要与大纲中严禁出现系统内部全大写下划线英文枚举代号，请全部使用自然业务表达。',
    '- 大纲、fanOutRef 与建议议题必须严格贴合目标问题的核心设备与用户意图，自动忽略任何跨设备或跑题追问词（如手机连接教程中不得混入笔记本电脑问题）。',
    '- 严禁将直接竞品品牌、竞品官网域名、OEM 站或说明书/手册聚合站（如 manuals.plus、manualzz.com 等非独立编辑媒体）作为 Independent Review Media / 第三方评测媒体外联建议；遇到竞品域名高引用时应建议在自有官网/博客发布对比反制内容。',
    ...(ctx.sourceType === 'CITATION_COUNTER'
      ? [
          ctx.sourceArticleHeadings?.length || ctx.sourceArticleExcerpt
            ? '- 当前信号来源为「引用反制」时，recommendedRecipe 必须固定为 "CITATION_COUNTER"，outlineH2 须覆盖并超越竞品高引用页议题骨架，强制注入我方已匹配品牌事实卡的实测参数与对比表。'
            : '- 当前信号来源为「引用反制」时，recommendedRecipe 必须固定为 "CITATION_COUNTER"。注意：目标参考页未能抓取正文，严禁编造或猜测目标页章节结构，请严格基于观测回答、引文标题与我方已匹配品牌事实卡规划反制大纲。',
        ]
      : []),
    ...(ctx.sourceType === 'NEAR_MISS_BOOST'
      ? [
          ctx.nearMiss?.actionKind === 'THIRD_PARTY_OUTREACH'
            ? '- 当前信号为「第三方评测/社区拓展」：目标链接属于第三方媒体或社区，用户无权直接编辑该网页。严禁建议修改目标网页的 HTML、首段或 JSON-LD，必须输出「自有官网承接对比页 + PR 媒体事实协作包 / 社区合规互动」双轨建议。'
            : '- 当前信号来源为「高潜页补强」时，须针对已诊断出的页面结构缺口（首段直答、参数对比表、FAQ/JSON-LD、核心品牌事实覆盖）给出可直接落地的补强修改大纲，并优先注入已匹配的品牌事实卡数据。',
        ]
      : []),
    ...(isHowToPrompt
      ? [
          '- 当前问题属于实操教程 / 连接排查 / 故障修复（How-to / Troubleshooting）意图：outlineH2 必须采用「首段直答与前置条件 → 分步排查与线材/供电/协议检查表 → 常见报错对照 FAQ → 同品牌适配机型推荐」实操排查骨架，严禁强塞竞品参数选购横评表。',
        ]
      : []),
    ...languageRules,
    ...(strictRetry
      ? [
          '上一次输出不符合 JSON 或双市场语种要求，本次务必返回纯 JSON 对象并严格满足上述语种与字段约束。',
        ]
      : []),
  ].join('\n');

  const obsLines = ctx.observations.slice(0, 6).map((obs, idx) => {
    const mentionedCompHits = parseObservationCompetitorHits(obs.competitorHits).filter(
      (h) => h.mentioned,
    );
    const compNames = mentionedCompHits.map((h) =>
      h.position ? `${h.name}(#${h.position})` : h.name,
    );
    const targetTerms = [
      ctx.localBrandName,
      ctx.brandName,
      ...mentionedCompHits.map((h) => h.name),
      ...ctx.competitorFocus,
    ];
    const passage = (obs.brandPassage ?? '').replace(/\s+/g, ' ').trim().slice(0, 500);
    const snippet = buildObservationContextExcerpt(obs.answerText, targetTerms, 700);
    return `#${idx + 1} [${obs.engine}] mentioned=${String(obs.brandMentioned)} pos=${obs.brandPosition ?? 'null'} sentiment=${obs.brandSentiment ?? 'none'} competitors=${compNames.join(',') || 'none'} citations=${obs.citations.length}${passage ? ` passage=${passage}` : ''} snippet=${snippet}`;
  });

  const factLines = ctx.matchedFacts
    .slice(0, 6)
    .map((f) => `[${f.slot}] ${f.title}: ${f.content.slice(0, 700)}`);
  const citeLines = ctx.citations
    .slice(0, 8)
    .map((c) => `[${c.sourceKind}] ${c.domain} ${c.title ?? ''} ${c.url}`);
  const sourceHeadingLines = (ctx.sourceArticleHeadings ?? [])
    .slice(0, 8)
    .map((heading, idx) => `${idx + 1}. ${heading}`);
  const sourceExcerpt = ctx.sourceArticleExcerpt?.trim().slice(0, 4000) ?? '';

  const nearMissBlock = ctx.nearMiss
    ? [
        '--- 高潜候补机会层级与页面缺口诊断 ---',
        `层级：${NEAR_MISS_TIER_LABELS[ctx.nearMiss.tier] ?? '高潜候补页'}`,
        ...(ctx.nearMiss.actionKind
          ? [
              `动作模式：${ctx.nearMiss.actionKind === 'THIRD_PARTY_OUTREACH' ? '第三方拓展与自有承接' : '自有页结构补强'}`,
            ]
          : []),
        ...(ctx.nearMiss.diagnosis
          ? ctx.nearMiss.diagnosis.fetchStatus === 'OK'
            ? [
                `抓取状态：OK`,
                `已检出结构缺口：${
                  ctx.nearMiss.diagnosis.missingGaps.length > 0
                    ? ctx.nearMiss.diagnosis.missingGaps
                        .map((g) => NEAR_MISS_GAP_LABELS[g])
                        .join('、')
                    : '无明显基础结构缺口'
                }`,
                `已检测 JSON-LD 类型：${ctx.nearMiss.diagnosis.jsonLdTypes.join(', ') || '无'}`,
                `品牌事实覆盖：${ctx.nearMiss.diagnosis.coveredFactCount}/${ctx.nearMiss.diagnosis.totalFactCount}（正文提及品牌=${String(ctx.nearMiss.diagnosis.brandMentionedOnPage)}）`,
              ]
            : [
                `抓取状态：${ctx.nearMiss.diagnosis.fetchStatus}${ctx.nearMiss.diagnosis.fetchFallbackReason ? `（${ctx.nearMiss.diagnosis.fetchFallbackReason}）` : ''}`,
                '说明：目标页未能抓取，未检出页面结构缺口，严禁伪造缺口，仅基于观测信号与品牌事实卡生成建议。',
              ]
          : []),
      ].join('\n')
    : '';

  const sourceLabel = GEO_BRIEF_SOURCE_LABELS[ctx.sourceType] ?? '重点选题机会';
  const userContent = [
    `品牌：${ctx.brandName}（当地品牌名：${ctx.localBrandName}，品类：${ctx.category}，市场：${ctx.market}）`,
    `信号来源：${sourceLabel}（优先级：${ctx.priorityScore}）`,
    `目标问题：${cleanPromptForDisplay(ctx.targetPrompt) || `${ctx.localBrandName} ${ctx.category}`}`,
    ctx.sourceCitationUrl ? `目标高引用链接：${ctx.sourceCitationUrl}` : '',
    ctx.sourceCitationTitle ? `目标页标题：${ctx.sourceCitationTitle}` : '',
    ctx.competitorFocus.length > 0 ? `重点竞品：${ctx.competitorFocus.join('、')}` : '',
    ctx.targetFanOuts.length > 0 ? `高频追问词：${ctx.targetFanOuts.join('、')}` : '',
    nearMissBlock,
    sourceHeadingLines.length > 0
      ? `--- 目标参考页议题骨架 ---\n${sourceHeadingLines.join('\n')}`
      : '',
    sourceExcerpt ? `--- 目标参考页正文摘录 ---\n${sourceExcerpt}` : '',
    obsLines.length > 0 ? `--- AI 回答观测摘要 ---\n${obsLines.join('\n')}` : '',
    citeLines.length > 0
      ? `--- 引用来源（共 ${ctx.citations.length} 条）---\n${citeLines.join('\n')}`
      : '--- 引用来源：无外部引用（D16 回答与事实降级） ---',
    factLines.length > 0
      ? `--- 已匹配品牌事实卡 ---\n${factLines.join('\n')}`
      : '--- 已匹配品牌事实卡：暂无 ---',
  ]
    .filter(Boolean)
    .join('\n');

  return [
    { role: 'system', content: systemContent },
    { role: 'user', content: userContent },
  ];
}

function parseCompetitorNamesFromJson(raw: Prisma.JsonValue): string[] {
  if (!Array.isArray(raw)) return [];
  const names: string[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const name = (item as Record<string, unknown>).name;
    if (typeof name === 'string' && name.trim()) {
      names.push(name.trim());
    }
  }
  return dedupeTrimmed(names, 50);
}

@Injectable()
export class BriefsAutoGeneratorService implements OnVisibilityRunCompleteHook {
  readonly name = 'geo-brief-auto-generator';

  private readonly logger = new Logger(BriefsAutoGeneratorService.name);
  private readonly inflightRuns = new Set<string>();

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(LlmService) private readonly llm: LlmService,
    @Inject(BrandFactIndexRunner) private readonly factIndexRunner: BrandFactIndexRunner,
    @Optional() @Inject(PublicFetchService) private readonly publicFetch?: PublicFetchService,
  ) {}

  async onVisibilityRunComplete(event: VisibilityRunCompleteEvent): Promise<void> {
    if (
      event.triggerType === 'RETEST' ||
      event.status === 'FAILED' ||
      event.status === 'CANCELLED' ||
      event.successCount <= 0
    ) {
      return;
    }

    const inflightKey = `${event.tenantId}:${event.runId}`;
    if (this.inflightRuns.has(inflightKey)) {
      return;
    }
    this.inflightRuns.add(inflightKey);

    try {
      const run = await this.prisma.base.visibilityRun.findFirst({
        where: { id: event.runId, tenantId: event.tenantId },
        include: {
          productLine: true,
          brand: {
            select: {
              id: true,
              name: true,
              category: true,
              facts: {
                select: { slot: true, content: true, productLineId: true },
              },
              markets: {
                select: { ownedDomains: true },
              },
              productLines: {
                select: { competitorsJson: true },
              },
            },
          },
          brandMarket: {
            select: {
              id: true,
              market: true,
              locale: true,
              localBrandName: true,
              localCategory: true,
              competitors: true,
              ownedDomains: true,
              channelConnections: {
                where: { status: 'ACTIVE' },
                select: { provider: true },
              },
            },
          },
          observations: {
            where: { status: 'SUCCESS' },
            include: {
              citations: {
                orderBy: { position: 'asc' },
              },
            },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          },
          _count: {
            select: { geoBriefs: true },
          },
        },
      });

      if (
        !run ||
        run.triggerType === 'RETEST' ||
        run.briefsGeneratedAt !== null ||
        run._count.geoBriefs > 0 ||
        run.observations.length === 0
      ) {
        return;
      }

      const market: GeoMarket = run.brandMarket.market === 'GLOBAL' ? 'GLOBAL' : 'CN';
      const targetLocale = resolveEffectiveLocale(
        (run.brandMarket as { locale?: string | null }).locale,
        market,
      );
      const effectiveProductLineId = run.productLineId ?? null;
      const effectiveCategory = resolveEffectiveCategory(
        run.brand,
        { market, localCategory: run.brandMarket.localCategory ?? null },
        run.productLine ?? null,
      );
      const siblingProductLines =
        (run.brand as { productLines?: readonly ProductLineVisibilityContext[] }).productLines ??
        [];
      const lineCompetitors = run.productLine
        ? readProductLineMarketCompetitors(run.productLine.competitorsJson, market)
        : [];
      const fallbackCompetitors =
        lineCompetitors.length > 0
          ? lineCompetitors.map((c) => c.name)
          : parseCompetitorNamesFromJson(run.brandMarket.competitors);
      const allMarketCompetitors = mergeVisibilityCompetitorsForAllLines(
        run.brandMarket.competitors,
        siblingProductLines,
        market,
      );
      const ownedDomains = dedupeTrimmed(
        [
          ...(Array.isArray(run.brandMarket.ownedDomains) ? run.brandMarket.ownedDomains : []),
          ...(Array.isArray(run.brand.markets)
            ? run.brand.markets.flatMap((m) =>
                Array.isArray(m.ownedDomains) ? m.ownedDomains : [],
              )
            : []),
        ],
        30,
      );
      const allCompetitorDomains = collectAllMarketCompetitorDomains(
        run.brandMarket.competitors,
        siblingProductLines,
        market,
      );
      const allCompetitorNames = dedupeTrimmed(
        [...fallbackCompetitors, ...allMarketCompetitors.map((c) => c.name)],
        50,
      );
      const validProviderSet = new Set<string>(CHANNEL_PROVIDERS);
      const rawBoundConns = (
        run.brandMarket as { channelConnections?: ReadonlyArray<{ provider?: string }> }
      ).channelConnections;
      const boundChannelProviders: ChannelProvider[] = Array.isArray(rawBoundConns)
        ? Array.from(
            new Set(
              rawBoundConns
                .map((c) => c.provider)
                .filter(
                  (p): p is ChannelProvider => typeof p === 'string' && validProviderSet.has(p),
                ),
            ),
          )
        : [];
      const scopedBrandFacts = effectiveProductLineId
        ? run.brand.facts.filter(
            (f) => f.productLineId == null || f.productLineId === effectiveProductLineId,
          )
        : run.brand.facts;
      const presentFactSlots = new Set<BrandFactSlot>(
        scopedBrandFacts
          .filter((f) => typeof f.content === 'string' && f.content.trim().length > 0)
          .map((f) => toBrandFactSlot(f.slot)),
      );

      const signalObservations: BriefSignalObservation[] = run.observations.map((obs) => ({
        id: obs.id,
        runId: obs.runId,
        promptText: obs.promptText,
        engine: obs.engine,
        answerText: obs.answerText,
        brandMentioned: obs.brandMentioned,
        brandPosition: obs.brandPosition,
        brandSentiment: obs.brandSentiment,
        brandPassage: obs.brandPassage ?? null,
        competitorHits: obs.competitorHits,
        rawMetaJson: obs.rawMetaJson ?? null,
        fanOutQueries: obs.fanOutQueries,
        citations: obs.citations.map((c) => {
          const reclassified = classifyCitationSource(c.url || c.domain, {
            ownedDomains,
            competitorDomains: allCompetitorDomains,
          });
          const stored = toCitationSourceKind(c.sourceKind);
          const sourceKind =
            reclassified === 'OWNED' ||
            reclassified === 'COMPETITOR' ||
            reclassified === 'ECOMMERCE'
              ? reclassified
              : reclassified !== 'OTHER'
                ? reclassified
                : stored;
          return {
            url: c.url,
            domain: c.domain,
            title: c.title,
            sourceKind,
            ...(typeof c.position === 'number' ? { position: c.position } : {}),
          };
        }),
      }));

      const candidates = clusterVisibilityRunCandidates({
        observations: signalObservations,
        fallbackCompetitors,
        brandName: run.brandMarket.localBrandName || run.brand.name,
        category: effectiveCategory,
        maxCandidates: MAX_AUTO_BRIEFS_PER_RUN,
      });
      if (candidates.length === 0) {
        return;
      }

      const preparedRows: Array<{ candidate: AutoBriefCandidate; draft: BriefDraft }> = [];
      for (const candidate of candidates) {
        const queryText = [
          cleanPromptForDisplay(candidate.targetPrompt),
          ...candidate.targetFanOuts.slice(0, 4),
          ...candidate.competitorFocus.slice(0, 3),
        ]
          .filter(Boolean)
          .join(' ');

        const retrieved = await this.factIndexRunner.retrieveRelevantBrandFacts(
          event.tenantId,
          run.brandId,
          queryText,
          BRAND_FACT_TOP_K_CHUNKS,
          effectiveProductLineId,
        );
        const matchedFacts: BriefMatchedFact[] = retrieved.map((r) => ({
          factId: r.factId,
          slot: r.slot,
          title: r.title,
          content: r.content,
        }));

        let sourceArticleHeadings: string[] | undefined;
        let sourceArticleExcerpt: string | undefined;
        if (
          candidate.sourceType === 'CITATION_COUNTER' &&
          candidate.sourceCitationUrl &&
          this.publicFetch
        ) {
          try {
            const page = await this.publicFetch.fetch(
              candidate.sourceCitationUrl,
              AbortSignal.timeout(4_000),
            );
            const extracted = extractArticleFromHtml(page.body, page.url);
            const plain =
              extracted.charCount >= 20 ? extracted.contentText : stripHtmlToText(page.body).trim();
            const headings = extractSourceHeadingsFromHtml(page.body);
            if (headings.length > 0) {
              sourceArticleHeadings = headings;
            }
            if (plain.length >= 20) {
              sourceArticleExcerpt = plain.slice(0, 4000);
            }
          } catch {
            // Best-effort skeleton fetch only; gracefully degrade when unreachable
          }
        }

        const synthCtx: BriefSynthesisContext = {
          market,
          targetLocale,
          brandName: run.brand.name,
          localBrandName: run.brandMarket.localBrandName || run.brand.name,
          category: effectiveCategory,
          sourceType: candidate.sourceType,
          priorityScore: candidate.priorityScore,
          targetPrompt: candidate.targetPrompt,
          sourceRunId: run.id,
          sourceObservationIds: candidate.sourceObservationIds,
          sourceCitationUrl: candidate.sourceCitationUrl,
          sourceCitationTitle: candidate.sourceCitationTitle,
          ...(sourceArticleHeadings ? { sourceArticleHeadings } : {}),
          ...(sourceArticleExcerpt ? { sourceArticleExcerpt } : {}),
          competitorFocus: candidate.competitorFocus,
          targetFanOuts: candidate.targetFanOuts,
          observations: candidate.observations,
          citations: candidate.citations,
          ownedDomains,
          competitorDomains: allCompetitorDomains,
          competitorNames: allCompetitorNames,
          ...(boundChannelProviders.length > 0 ? { boundChannelProviders } : {}),
          matchedFacts,
          presentFactSlots,
        };

        const observationFingerprint = candidate.observations
          .map(
            (obs) =>
              `${obs.id}:${obs.brandMentioned ? 1 : 0}:${obs.brandPosition ?? ''}:${obs.brandSentiment ?? ''}:${obs.answerText?.length ?? 0}`,
          )
          .sort()
          .join('|');
        const digest = createHash('sha256')
          .update(
            `${run.id}:${candidate.sourceType}:${candidate.targetPrompt}:${candidate.sourceCitationUrl ?? ''}:${observationFingerprint}`,
          )
          .digest('hex')
          .slice(0, 16);
        const idempotencyKey = `geo_brief_run:${run.id.slice(0, 24)}:${digest}`;
        const draft = await this.synthesizeSingleBrief(event.tenantId, synthCtx, idempotencyKey);
        preparedRows.push({ candidate, draft });
      }

      const now = new Date();
      await this.prisma.base.$transaction(async (tx) => {
        const stamped = await tx.visibilityRun.updateMany({
          where: {
            id: run.id,
            tenantId: event.tenantId,
            briefsGeneratedAt: null,
          },
          data: {
            briefsGeneratedAt: now,
          },
        });
        if (stamped.count !== 1) {
          return;
        }

        const existingCount = await tx.geoBrief.count({
          where: { tenantId: event.tenantId, sourceRunId: run.id },
        });
        if (existingCount > 0) {
          return;
        }

        const existingActiveBriefs =
          typeof tx.geoBrief.findMany === 'function'
            ? await tx.geoBrief.findMany({
                where: {
                  tenantId: event.tenantId,
                  brandId: run.brandId,
                  brandMarketId: run.brandMarketId,
                  productLineId: effectiveProductLineId,
                  status: { in: ['OPEN', 'WRITING'] },
                },
                select: {
                  id: true,
                  status: true,
                  targetPrompt: true,
                  sourceCitationUrl: true,
                },
                orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
              })
            : [];

        const activeBriefByKey = new Map<string, { id: string; status: string }>();
        for (const row of existingActiveBriefs) {
          const key = `${normalizePromptKey(row.targetPrompt)}::${row.sourceCitationUrl ?? ''}`;
          if (!activeBriefByKey.has(key)) {
            activeBriefByKey.set(key, { id: row.id, status: row.status });
          }
        }

        for (const { candidate, draft } of preparedRows) {
          const dedupKey = `${normalizePromptKey(candidate.targetPrompt)}::${candidate.sourceCitationUrl ?? ''}`;
          const existingActive = activeBriefByKey.get(dedupKey);
          if (existingActive) {
            if (existingActive.status === 'WRITING') {
              continue;
            }
            if (existingActive.status === 'OPEN' && typeof tx.geoBrief.update === 'function') {
              await tx.geoBrief.update({
                where: { id: existingActive.id },
                data: {
                  sourceType: candidate.sourceType,
                  sourceRunId: run.id,
                  sourceObservationIds: candidate.sourceObservationIds,
                  priorityScore: candidate.priorityScore,
                  diagnosisSummary: draft.diagnosisSummary,
                  recommendedRecipe: draft.recommendedRecipe,
                  targetFormat: draft.targetFormat,
                  suggestedTitle: draft.suggestedTitle,
                  outlineH2: draft.outlineH2 as unknown as Prisma.InputJsonValue,
                  targetFanOuts: draft.targetFanOuts,
                  competitorFocus: draft.competitorFocus,
                  matchedFactIds: draft.matchedFactIds,
                  missingFactHints: draft.missingFactHints,
                  recommendedChannels:
                    draft.recommendedChannels as unknown as Prisma.InputJsonValue,
                },
              });
              continue;
            }
          }

          await tx.geoBrief.create({
            data: {
              tenantId: event.tenantId,
              brandId: run.brandId,
              brandMarketId: run.brandMarketId,
              productLineId: effectiveProductLineId,
              sourceType: candidate.sourceType,
              sourceRunId: run.id,
              sourceObservationIds: candidate.sourceObservationIds,
              sourceCitationUrl: candidate.sourceCitationUrl,
              targetPrompt: candidate.targetPrompt,
              priorityScore: candidate.priorityScore,
              diagnosisSummary: draft.diagnosisSummary,
              recommendedRecipe: draft.recommendedRecipe,
              targetFormat: draft.targetFormat,
              suggestedTitle: draft.suggestedTitle,
              outlineH2: draft.outlineH2 as unknown as Prisma.InputJsonValue,
              targetFanOuts: draft.targetFanOuts,
              competitorFocus: draft.competitorFocus,
              matchedFactIds: draft.matchedFactIds,
              missingFactHints: draft.missingFactHints,
              recommendedChannels: draft.recommendedChannels as unknown as Prisma.InputJsonValue,
              status: 'OPEN',
            },
          });
        }
      }, TX_OPTIONS);
    } catch (error) {
      this.logger.warn(
        `auto-brief generation aborted for run=${event.runId}: ${
          error instanceof Error ? error.message : 'unknown'
        }`,
      );
      throw error;
    } finally {
      this.inflightRuns.delete(inflightKey);
    }
  }

  /**
   * 复用单条意见卡综合能力（供自动 Hook 与 HTTP on-demand `POST /briefs/generate` 共享）：
   * - 严格执行 #321 `assertCompletionAllowed`，禁止在全局 STRICT 或真实模型失败时静默退回假模板；
   * - 真实模型返回非法 JSON / 违背双市场语种要求时最多重试 1 次，仍失败抛 502；
   * - 仅在允许 fake 模式的开发/单测/E2E 环境执行确定性有据综合（含 D16 空引用降级）。
   */
  async synthesizeSingleBrief(
    tenantId: string,
    ctx: BriefSynthesisContext,
    idempotencyKey?: string,
  ): Promise<BriefDraft> {
    const baseKey =
      idempotencyKey ??
      `geo_brief:${ctx.market}:${createHash('sha256')
        .update(`${ctx.targetPrompt}:${ctx.sourceType}:${ctx.sourceCitationUrl ?? ''}`)
        .digest('hex')
        .slice(0, 16)}:${randomBytes(4).toString('hex')}`;

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const attemptKey = attempt === 0 ? baseKey : `${baseKey.slice(0, 118)}:r1`;
      let completion;
      try {
        completion = await this.llm.complete({
          tenantId,
          scene: 'geo_brief',
          messages: buildBriefSynthesisMessages(ctx, attempt > 0),
          idempotencyKey: attemptKey,
          temperature: 0.2,
          maxTokens: 2048,
          disableThinking: true,
        });

        assertCompletionAllowed({
          completion,
          llm: this.llm,
          scene: 'geo_brief',
        });
      } catch (error) {
        if (error instanceof ApiError) throw error;
        if (error instanceof ProviderError) {
          if (error.reason === 'fake_fallback_rejected') {
            throw new ApiError(503, API_ERROR.UPSTREAM_UNAVAILABLE, error.message);
          }
          throw new ApiError(
            502,
            API_ERROR.UPSTREAM_UNAVAILABLE,
            error.message || 'GEO 写作意见生成服务暂时不可用，请稍后重试',
          );
        }
        throw new ApiError(502, API_ERROR.UPSTREAM_UNAVAILABLE, 'GEO 写作意见生成失败，请稍后重试');
      }

      if (completion.fake) {
        return buildDeterministicBriefDraft(ctx);
      }

      try {
        const jsonObj = extractJsonCandidate(completion.text);
        const parsed = llmBriefOutputSchema.safeParse(jsonObj);
        if (parsed.success) {
          const finalized = finalizeRealLlmBriefDraft(parsed.data, ctx);
          if (finalized) {
            return finalized;
          }
        }
      } catch {
        // retry once on malformed JSON
      }
    }

    throw new ApiError(
      502,
      API_ERROR.UPSTREAM_UNAVAILABLE,
      '大模型返回的写作意见格式异常，未降级假模板，请稍后重试',
    );
  }
}
