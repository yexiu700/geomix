import {
  BRAND_FACT_CORE_SLOTS,
  type BrandFactSlot,
  type CitationSourceKind,
  containsCjk,
  defaultRecipeForBriefSource,
  detectLocaleLeakage,
  filterRelevantFanOutQueries,
  GEO_RECIPES,
  GEO_TARGET_FORMATS,
  type GeoBriefChannelRecommendation,
  type GeoBriefSource,
  geoOutlineHeadingSchema,
  NEAR_MISS_TIER_LABELS,
  recommendBriefTargetFormat,
  resolveEffectiveLocale,
  targetFormatsForMarket,
} from '@geomix/shared';
import { z } from 'zod';
import {
  NEAR_MISS_GAP_HINTS,
  NEAR_MISS_GAP_LABELS,
  type NearMissPageDiagnosis,
} from './near-miss-diagnosis';
import {
  aggregateCitationDrivenChannels,
  buildCitationDrivenRecommendedChannels,
  inferProviderHintForChannel,
  sanitizeRecommendedChannels,
} from './briefs-channels';
import {
  buildChineseOutline,
  buildChineseTitle,
  buildEnglishOutline,
  buildEnglishTitle,
} from './briefs-outlines';
import {
  type BriefDraft,
  type BriefSynthesisContext,
  cleanPromptForDisplay,
  dedupeTrimmed,
  summarizeCitationKinds,
} from './briefs-types';

const CN_CHANNEL_FORBIDDEN_IN_GLOBAL = [
  '小红书',
  '什么值得买',
  '知乎',
  '字节头条',
  '抖音',
  '微信公众号',
  '微博',
  'b站',
  '官网',
] as const;

const CN_CHANNEL_ROMANIZED_FORBIDDEN_RE =
  /\b(?:zhihu|smzdm|xiaohongshu|bilibili|toutiao|douyin|wechat|weixin|weibo|baidu|36kr)\b/i;

export function buildMissingFactHints(
  presentSlots: ReadonlySet<BrandFactSlot>,
  sourceType: GeoBriefSource,
  category: string,
  nearMissDiagnosis?: NearMissPageDiagnosis,
): string[] {
  const hints: string[] = [];

  if (sourceType === 'NEAR_MISS_BOOST' && nearMissDiagnosis) {
    for (const gap of nearMissDiagnosis.missingGaps) {
      hints.push(NEAR_MISS_GAP_HINTS[gap]);
    }
    if (
      nearMissDiagnosis.fetchStatus === 'FETCH_FALLBACK' &&
      nearMissDiagnosis.fetchFallbackReason
    ) {
      hints.push(
        `目标页抓取受限（${nearMissDiagnosis.fetchFallbackReason}），请人工核对首段与对比表结构后补齐`,
      );
    }
  }

  const slotHintMap: Record<BrandFactSlot, string> = {
    PRODUCT_SPECS: `建议补充「核心产品与参数」实测数值（如${category}关键性能指标、功耗/噪音/响应时延与版本规格），可显著提升 AI 引用率`,
    DIFFERENTIATORS: '建议补充「差异化卖点」与竞品的客观对比边界及适用人群，避免回答沦为泛泛描述',
    CREDENTIALS:
      '建议补充「权威资质与背书」（认证编号、专利、权威媒体评测或行业奖项），增强可信度锚点',
    CASE_STUDIES: '建议补充「真实客户案例」与可量化落地效果数据，支撑场景化推荐结论',
    EXTRA_DOC: '可按需补充白皮书或长文档资料用于深度问答',
  };

  for (const slot of BRAND_FACT_CORE_SLOTS) {
    if (!presentSlots.has(slot)) {
      hints.push(slotHintMap[slot]);
    }
  }

  if (sourceType === 'SENTIMENT_RISK') {
    hints.push('建议补充针对高频争议点的实测复核数据、固件/版本改进记录及售后保障条款');
  } else if (sourceType === 'LOW_RANK') {
    hints.push('建议补充与头部竞品同工况下的横向实测参数表（价格带、核心规格、长期成本）');
  } else if (sourceType === 'CITATION_COUNTER') {
    hints.push('建议补充超越目标高引用页的新增维度实测结论与最新 2026 版本信息');
  } else if (sourceType === 'NEAR_MISS_BOOST' && hints.length === 0) {
    hints.push('建议补充 2026 最新批次量化实测对比数据与结构化 FAQPage JSON-LD，促成 AI 最终引用');
  }

  if (hints.length === 0) {
    hints.push(`建议补充 2026 最新批次${category}第三方实测数据与对比样张，进一步拉开事实密度优势`);
  }

  return dedupeTrimmed(hints, sourceType === 'NEAR_MISS_BOOST' ? 6 : 3);
}

function buildChineseDiagnosisSummary(
  ctx: BriefSynthesisContext,
  citationCounts: Record<CitationSourceKind, number>,
): string {
  const displayPrompt =
    cleanPromptForDisplay(ctx.targetPrompt).slice(0, 72) ||
    `${ctx.localBrandName || ctx.brandName}${ctx.category}`;
  const engines = dedupeTrimmed(
    ctx.observations.map((o) => o.engine),
    5,
  );
  const engineLabel =
    engines.length > 0
      ? engines.join('、')
      : ctx.market === 'GLOBAL'
        ? '海外主流 AI 引擎'
        : '国内主流 AI 引擎';
  const compLabel =
    ctx.competitorFocus.length > 0 ? ctx.competitorFocus.slice(0, 3).join('、') : '头部竞品';
  const totalCitations = ctx.citations.length;
  const citationNote =
    totalCitations === 0
      ? '本次引擎未返回外部引用链接，已基于回答正文、竞品露出差距与品牌事实卡生成可执行写作方案。'
      : citationCounts.OWNED === 0
        ? `当前共监测到 ${totalCitations} 条引用且自有官网引用为 0，AI 主要采信竞品页与第三方评测/社区信源。`
        : `当前共监测到 ${totalCitations} 条引用（含自有阵地 ${citationCounts.OWNED} 条），需进一步提升高权重评测与问答覆盖。`;

  switch (ctx.sourceType) {
    case 'AUTO_GAP': {
      const totalObs = ctx.observations.length;
      const mentionedObs = ctx.observations.filter((o) => o.brandMentioned === true).length;
      if (totalObs >= 2 && mentionedObs > 0 && mentionedObs < totalObs) {
        return `在「${displayPrompt}」问题下，仅 ${mentionedObs}/${totalObs} 个引擎提及 ${ctx.localBrandName}，其余 ${totalObs - mentionedObs} 个引擎空白，${compLabel} 占据了主要推荐席位。${citationNote}`;
      }
      return `在「${displayPrompt}」问题下，${engineLabel}未提及 ${ctx.localBrandName}，而 ${compLabel} 占据了主要推荐席位。${citationNote}`;
    }
    case 'SENTIMENT_RISK':
      return `在「${displayPrompt}」问答中，${engineLabel}对 ${ctx.localBrandName} 出现负面或褒贬参半评价，需立即用可核验实测事实澄清痛点。${citationNote}`;
    case 'LOW_RANK': {
      const positions = ctx.observations
        .map((o) => o.brandPosition)
        .filter((p): p is number => typeof p === 'number' && Number.isFinite(p));
      const avgPos =
        positions.length > 0
          ? (positions.reduce((a, b) => a + b, 0) / positions.length).toFixed(1)
          : '3+';
      return `在「${displayPrompt}」问题中，${ctx.localBrandName} 虽获提及但平均顺位仅排 #${avgPos}，落后于 ${compLabel} 的参数与场景背书。${citationNote}`;
    }
    case 'CITATION_COUNTER': {
      const citeHint = ctx.sourceCitationUrl
        ? `高引用来源（${safeHostFromUrl(ctx.sourceCitationUrl)}）`
        : '第三方高引用评测页';
      const sourceNote = ctx.usedPastedFallback ? '已基于粘贴参考正文' : '已解析目标页';
      const headingNote =
        ctx.sourceArticleHeadings && ctx.sourceArticleHeadings.length > 0
          ? `${sourceNote}提炼 ${ctx.sourceArticleHeadings.length} 个核心议题骨架，并匹配 ${ctx.matchedFacts.length} 项品牌真实事实卡用于超越式重写。`
          : ctx.matchedFacts.length > 0
            ? `${sourceNote}核心议题并匹配 ${ctx.matchedFacts.length} 项品牌事实卡用于结构化反制。`
            : '';
      return `${citeHint}在「${displayPrompt}」场景下被 AI 反复引用，我方自有阵地缺少可替代的结构化深度对照内容。${headingNote}${citationNote}`;
    }
    case 'FANOUT_CLUSTER': {
      const fanLabel = ctx.targetFanOuts.slice(0, 3).join('、') || displayPrompt;
      return `监测发现 AI 在回答时高频拆解「${fanLabel}」等长尾子词，当前缺少聚合覆盖这些细分意图的专题权威稿。${citationNote}`;
    }
    case 'NEAR_MISS_BOOST': {
      const tierLabel = ctx.nearMiss ? NEAR_MISS_TIER_LABELS[ctx.nearMiss.tier] : '差一步被引用';
      const targetHint = ctx.sourceCitationUrl
        ? `目标页面（${safeHostFromUrl(ctx.sourceCitationUrl)}）`
        : '候选相关内容';
      if (ctx.nearMiss?.actionKind === 'THIRD_PARTY_OUTREACH') {
        return `在「${displayPrompt}」问题下触发「${tierLabel}」信号，AI 提及品牌但优先引用了第三方页面 ${targetHint}（非自有可编辑网页）。建议双轨推进：同步输出品牌事实协作包外联补充权威评测，并在自有官网发布结构化对比承接页以沉淀稳定一手信源。${citationNote}`;
      }
      const diagnosis = ctx.nearMiss?.diagnosis;
      if (diagnosis?.fetched) {
        const factNote =
          diagnosis.totalFactCount > 0
            ? `品牌事实覆盖 ${diagnosis.coveredFactCount}/${diagnosis.totalFactCount} 项。`
            : '当前尚未配置品牌事实卡。';
        if (diagnosis.missingGaps.length > 0) {
          const gapLabels = diagnosis.missingGaps.map((g) => NEAR_MISS_GAP_LABELS[g]).join('、');
          return `在「${displayPrompt}」问题下触发「${tierLabel}」信号，已抓取 ${targetHint} 并检出 ${diagnosis.missingGaps.length} 项结构缺口：${gapLabels}。${factNote}${citationNote}`;
        }
        return `在「${displayPrompt}」问题下触发「${tierLabel}」信号，已抓取 ${targetHint} 且基础结构较完整，建议聚焦深化实测对比维度与品牌事实密度以促成 AI 最终引用。${factNote}${citationNote}`;
      }
      if (diagnosis?.fetchStatus === 'FETCH_FALLBACK') {
        return `在「${displayPrompt}」问题下触发「${tierLabel}」信号，${targetHint}受抓取限制或超时未能直连解析（${diagnosis.fetchFallbackReason ?? '远端暂不可达'}），已结合候补机会信号与品牌事实卡生成补强方案。${citationNote}`;
      }
      return `在「${displayPrompt}」问题下触发「${tierLabel}」信号，${engineLabel}已检索或提及相关线索但尚未稳定引用自有阵地，需围绕首段直答、量化对比表、FAQ/JSON-LD 与品牌事实密度完成临门一脚补强。${citationNote}`;
    }
    case 'MANUAL':
    default:
      return `围绕「${displayPrompt}」定向策划 ${ctx.localBrandName}（${ctx.category}）GEO 权威内容，强化首段直答与品牌事实密度。${citationNote}`;
  }
}

function safeHostFromUrl(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url.slice(0, 48);
  }
}

export function buildDeterministicBriefDraft(ctx: BriefSynthesisContext): BriefDraft {
  const citationCounts = summarizeCitationKinds(ctx.citations);
  const socialHeavy =
    citationCounts.SOCIAL > 0 && citationCounts.SOCIAL >= citationCounts.AUTHORITY;
  const recommendedRecipe = defaultRecipeForBriefSource(ctx.sourceType);
  const targetFormat = recommendBriefTargetFormat(ctx.market, ctx.sourceType, { socialHeavy });
  const targetFanOuts = filterRelevantFanOutQueries(ctx.targetFanOuts, ctx.targetPrompt, {
    brandName: ctx.localBrandName || ctx.brandName,
    competitorNames: ctx.competitorFocus,
    category: ctx.category,
  }).slice(0, 12);
  const competitorFocus = dedupeTrimmed(ctx.competitorFocus, 10);
  const matchedFactIds = dedupeTrimmed(
    ctx.matchedFacts.map((f) => f.factId),
    20,
  );
  const missingFactHints = buildMissingFactHints(
    ctx.presentFactSlots,
    ctx.sourceType,
    ctx.category,
    ctx.nearMiss?.diagnosis,
  );
  const diagnosisSummary = buildChineseDiagnosisSummary(ctx, citationCounts);
  const suggestedTitle =
    ctx.market === 'GLOBAL'
      ? buildEnglishTitle(ctx, recommendedRecipe)
      : buildChineseTitle(ctx, recommendedRecipe);
  const outlineH2 =
    ctx.market === 'GLOBAL'
      ? buildEnglishOutline(ctx, recommendedRecipe, targetFanOuts)
      : buildChineseOutline(ctx, recommendedRecipe, targetFanOuts);
  const recommendedChannels = sanitizeRecommendedChannels(
    buildCitationDrivenRecommendedChannels(ctx),
    ctx,
  );

  return {
    diagnosisSummary,
    recommendedRecipe,
    targetFormat,
    suggestedTitle,
    outlineH2,
    targetFanOuts,
    competitorFocus,
    matchedFactIds,
    missingFactHints,
    recommendedChannels,
  };
}

export const llmBriefOutputSchema = z.object({
  diagnosisSummary: z.string().trim().min(6).max(600),
  recommendedRecipe: z.enum(GEO_RECIPES).optional(),
  targetFormat: z.enum(GEO_TARGET_FORMATS).optional(),
  suggestedTitle: z.string().trim().min(4).max(120),
  outlineH2: z.array(geoOutlineHeadingSchema).min(3).max(15),
  missingFactHints: z.array(z.string().trim().min(2).max(200)).max(10).optional(),
  recommendedChannels: z
    .array(
      z.object({
        channel: z.string().trim().min(1).max(80),
        reason: z.string().trim().min(4).max(300),
      }),
    )
    .min(1)
    .max(5)
    .optional(),
});

export type LlmBriefOutput = z.infer<typeof llmBriefOutputSchema>;

export function extractJsonCandidate(rawText: string): unknown {
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1]!.trim() : trimmed;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start < 0 || end <= start) {
    throw new Error('llm_json_missing_braces');
  }
  return JSON.parse(candidate.slice(start, end + 1));
}

function hasForbiddenCnChannel(text: string): boolean {
  const lower = text.toLowerCase();
  if (CN_CHANNEL_FORBIDDEN_IN_GLOBAL.some((token) => lower.includes(token))) {
    return true;
  }
  return CN_CHANNEL_ROMANIZED_FORBIDDEN_RE.test(text);
}

/**
 * 将真实 LLM 返回的结构化 JSON 校验并标准化为严格符合双市场约束的 BriefDraft。
 * 若关键市场语种约束未满足（例如 GLOBAL 标题或大纲非英文、或诊断非中文），返回 null 供上层重试或报 502。
 */
export function finalizeRealLlmBriefDraft(
  parsed: LlmBriefOutput,
  ctx: BriefSynthesisContext,
): BriefDraft | null {
  const diagnosisSummary = cleanPromptForDisplay(parsed.diagnosisSummary);
  if (!/[\u4e00-\u9fa5]/.test(diagnosisSummary)) {
    return null;
  }

  const suggestedTitle = cleanPromptForDisplay(parsed.suggestedTitle).slice(0, 120);
  const effectiveLocale = resolveEffectiveLocale(ctx.targetLocale, ctx.market);
  const allowedBrandTerms = dedupeTrimmed(
    [ctx.brandName, ctx.localBrandName, ...(ctx.competitorNames ?? []), ...ctx.competitorFocus],
    40,
  );
  const titleAndHeadings = `${suggestedTitle}\n${parsed.outlineH2.map((item) => item.heading).join('\n')}`;

  if (effectiveLocale === 'zh-CN') {
    if (!/[\u4e00-\u9fa5]/.test(suggestedTitle)) return null;
    if (!/[\u4e00-\u9fa5]/.test(parsed.outlineH2[0]?.heading ?? '')) return null;
  } else if (effectiveLocale === 'ja-JP') {
    if (!/[\u3040-\u30ff\u4e00-\u9faf]/.test(suggestedTitle)) return null;
    if (parsed.outlineH2.some((item) => !/[\u3040-\u30ff\u4e00-\u9faf]/.test(item.heading))) {
      return null;
    }
    if (detectLocaleLeakage(titleAndHeadings, effectiveLocale, allowedBrandTerms).leaked) {
      return null;
    }
  } else {
    if (!/[A-Za-zÀ-ÿ]{3,}/.test(suggestedTitle)) return null;
    if (parsed.outlineH2.some((item) => !/[A-Za-zÀ-ÿ]{3,}/.test(item.heading))) return null;
    if (detectLocaleLeakage(titleAndHeadings, effectiveLocale, allowedBrandTerms).leaked) {
      return null;
    }
  }

  const citationCounts = summarizeCitationKinds(ctx.citations);
  const recommendedRecipe =
    ctx.sourceType === 'CITATION_COUNTER'
      ? 'CITATION_COUNTER'
      : (parsed.recommendedRecipe ?? defaultRecipeForBriefSource(ctx.sourceType));
  const allowedFormats = targetFormatsForMarket(ctx.market);
  const targetFormat =
    parsed.targetFormat && allowedFormats.includes(parsed.targetFormat)
      ? parsed.targetFormat
      : recommendBriefTargetFormat(ctx.market, ctx.sourceType, {
          socialHeavy: citationCounts.SOCIAL > 0,
        });

  const citationBacked = aggregateCitationDrivenChannels(ctx);
  const llmChannels: GeoBriefChannelRecommendation[] = [];
  for (const c of parsed.recommendedChannels ?? []) {
    const channel = c.channel.trim().slice(0, 80).trim();
    const reason = c.reason.trim().slice(0, 300).trim();
    if (!channel || !reason) continue;
    if (
      ctx.market === 'GLOBAL' &&
      (containsCjk(channel) ||
        containsCjk(reason) ||
        hasForbiddenCnChannel(channel) ||
        hasForbiddenCnChannel(reason))
    ) {
      continue;
    }
    llmChannels.push({
      channel,
      reason,
      providerHint: inferProviderHintForChannel(channel, ctx.market),
      priority: llmChannels.length === 0 && citationBacked.length === 0 ? 'HIGH' : 'MEDIUM',
    });
  }

  let channels: GeoBriefChannelRecommendation[];
  if (citationBacked.length > 0) {
    const merged: GeoBriefChannelRecommendation[] = [...citationBacked];
    const seen = new Set(merged.map((c) => c.channel.toLowerCase()));
    for (const item of llmChannels) {
      const key = item.channel.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(item);
      if (merged.length >= 5) break;
    }
    channels = merged;
  } else if (llmChannels.length > 0) {
    const deduped: GeoBriefChannelRecommendation[] = [];
    const seen = new Set<string>();
    for (const item of llmChannels) {
      const key = item.channel.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      deduped.push(item);
    }
    channels = deduped;
  } else {
    channels = buildCitationDrivenRecommendedChannels(ctx);
  }

  const targetFanOuts = filterRelevantFanOutQueries(ctx.targetFanOuts, ctx.targetPrompt, {
    brandName: ctx.localBrandName || ctx.brandName,
    competitorNames: ctx.competitorFocus,
    category: ctx.category,
  }).slice(0, 12);
  const competitorFocus = dedupeTrimmed(ctx.competitorFocus, 10);
  const matchedFactIds = dedupeTrimmed(
    ctx.matchedFacts.map((f) => f.factId),
    20,
  );
  const missingFactHints =
    parsed.missingFactHints && parsed.missingFactHints.length > 0
      ? dedupeTrimmed(parsed.missingFactHints, ctx.sourceType === 'NEAR_MISS_BOOST' ? 6 : 5)
      : buildMissingFactHints(
          ctx.presentFactSlots,
          ctx.sourceType,
          ctx.category,
          ctx.nearMiss?.diagnosis,
        );

  const safeChannels = sanitizeRecommendedChannels(channels, ctx).slice(0, 5);

  return {
    diagnosisSummary,
    recommendedRecipe,
    targetFormat,
    suggestedTitle,
    outlineH2: parsed.outlineH2.slice(0, 15),
    targetFanOuts,
    competitorFocus,
    matchedFactIds,
    missingFactHints,
    recommendedChannels: safeChannels,
  };
}
