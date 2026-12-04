// Portions adapted from elmohq/elmo (https://github.com/elmohq/elmo), Copyright (c) 2026 Blue Whale Software, LLC, MIT License.

import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  assessAnswerTopicRelevance,
  collapseDiscoveredCompetitorModels,
  extractDiscoveredStructuredCompetitors,
  extractEvidencePassages,
  extractStructuredRecommendationItems,
  findSubjectMentionOffsets,
  isVisibilitySentiment,
  matchesBrandOrCompetitorDomain,
  rankTrackedSubjects,
  resolveStructuredSubjectRanks,
  sanitizeDiscoveredCompetitorName,
  wholeWordPattern,
  type CompetitorHit,
  type DiscoveredCompetitorHit,
  type DiscoveredStructuredCompetitor,
  type TrackedSubject,
  type VisibilitySentiment,
} from '@geomix/shared';
import { z } from 'zod';
import { LlmService } from '../infra/llm';
import { PROVIDER_KIND, ProviderError } from '../infra/provider-error';

export const JUDGE_PORTRAYAL_VALUES = [
  'positive',
  'neutral',
  'mixed',
  'negative',
  'other_meaning',
  'other_company',
  'reference_only',
  'no_info',
] as const;

export type JudgePortrayal = (typeof JUDGE_PORTRAYAL_VALUES)[number];

const NON_MENTION_PORTRAYALS = new Set<JudgePortrayal>([
  'other_meaning',
  'other_company',
  'reference_only',
  'no_info',
]);

const POSITIVE_CUES = [
  '综合最优选',
  '最优选',
  '首选推荐',
  '第一推荐',
  '强烈推荐',
  '优先推荐',
  '值得优先',
  '体验极佳',
  '表现亮眼',
  '整体领先',
  '全面领先',
  '综合领先',
  '明显优势',
  '推荐',
  '首选',
  '出色',
  '优秀',
  '领先',
  '稳定',
  '高效',
  '优势',
  '好评',
  '青睐',
  '成熟',
  '值得',
  '性价比突出',
  '高性价比',
  '便捷',
  '突出',
  '标杆',
  '优先',
  '优异',
  '胜出',
  'top pick',
  'best overall',
  'overall winner',
  'highly recommended',
  'clear winner',
  'standout',
  'outperforms',
  'top',
  'best',
  'leading',
  'excellent',
  'recommended',
  'strong',
  'reliable',
] as const;

const NEGATIVE_CUES = [
  '相对劣势',
  '明显劣势',
  '处于劣势',
  '劣势明显',
  '并不推荐',
  '暂不推荐',
  '不推荐',
  '不建议',
  '并不值得',
  '未必值得',
  '未必推荐',
  '不值得买',
  '不值得',
  '算不上优秀',
  '算不上出色',
  '谈不上领先',
  '谈不上优势',
  '不够理想',
  '难言优秀',
  '难以推荐',
  '不够稳定',
  '不够出色',
  '不够优秀',
  '不够可靠',
  '不可靠',
  '表现偏弱',
  '落后于',
  '逊色于',
  '性价比偏低',
  '性价比不高',
  '不适合',
  '慎选',
  '缺陷',
  '故障',
  '投诉',
  '昂贵',
  '不稳定',
  '较差',
  '落后',
  '短板',
  '不足',
  '繁琐',
  '门槛高',
  '受限',
  '较慢',
  '局限',
  '劣势',
  '需结合业务规范配置',
  'poor',
  'bad',
  'avoid',
  'expensive',
  'unstable',
  'unreliable',
  'inferior',
  'disadvantage',
  'falls short',
  'lags behind',
  'underperforms',
  'hard to recommend',
  'not worth buying',
  'not recommended',
  'not reliable',
  'not worth',
  'not stable',
  'defect',
  'defects',
  'complaints',
  'lacks',
  'weakness',
  'weaknesses',
  'drawback',
  'drawbacks',
  'downside',
  'downsides',
  'shortcoming',
  'shortcomings',
  'weaker',
  'washed out',
  'glare',
  'reflective',
  'dimmer',
  'clunky',
  'sluggish',
  'buggy',
  'worse',
  'loses to',
  'beaten by',
  'outperformed by',
  'subpar',
  'mediocre',
  'overpriced',
  'not as good',
  'less accurate',
  'screen glare',
  '反光',
  '偏弱',
  '色彩偏弱',
  '画质不如',
  '体验不如',
  '不如竞品',
  '明显缺点',
  '槽点',
  '逊色',
] as const;

const CONTRAST_CUES = [
  '不过',
  '但是',
  '然而',
  '但部分',
  '只是',
  '缺点',
  '不足之处',
  '美中不足',
  'however',
  'although',
  'whereas',
  'trade-off',
  'tradeoff',
  'cons:',
] as const;

type CompiledCue = {
  cue: string;
  regex: RegExp | null;
};

function compileSentimentCues(cues: readonly string[]): CompiledCue[] {
  return cues.map((raw) => {
    const cue = raw.toLowerCase();
    if (/^[a-z0-9\s'-]+$/i.test(cue)) {
      const escaped = cue.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
      return { cue, regex: new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, 'i') };
    }
    return { cue, regex: null };
  });
}

const COMPILED_POSITIVE_CUES = compileSentimentCues(POSITIVE_CUES);
const COMPILED_NEGATIVE_CUES = compileSentimentCues(NEGATIVE_CUES);
const COMPILED_CONTRAST_CUES = compileSentimentCues(CONTRAST_CUES);

// 中文常见否定 + 正面词句式（涵盖「并不推荐 / 未必值得 / 算不上优秀 / 谈不上领先 / 不够理想 / 远不如…」）
const CN_NEGATED_POSITIVE_PATTERN =
  /(?:并?不|未必|绝非|并非|算不上|谈不上|难言|难以|不够|不再|毫无|缺乏|缺少|远不如|没有|没那么)(?:很|太|够|足够|算|特别|非常|那么|真正|过于)?(?:性价比突出|高性价比|优先推荐|强烈推荐|首选推荐|值得买|推荐|值得|稳定|出色|优秀|可靠|领先|优势|高效|便捷|突出|标杆|优异|理想|满意|成熟|划算|首选|最优|好评|青睐|优先)/gu;

// 中文中性复合名词（防止「推荐榜」「优先级」「优缺点」误触发正面词）
const CN_NEUTRAL_COMPOUND_SCRUB_PATTERN =
  /推荐榜单|推荐榜|推荐清单|推荐算法|推荐系统|推荐理由|优先级|优势与劣势|优劣对比|优缺点|稳定性测试|稳定版/gu;

const EN_NEGATED_POSITIVE_PATTERN =
  /\b(?:not|never|hardly|barely|rarely|no\s+longer|far\s+from|fails?\s+to\s+be)\s+(?:the\s+|a\s+|very\s+|particularly\s+|really\s+)?(?:highly\s+recommended|recommended|reliable|stable|strong|excellent|best|top|leading|worth|standout|superior)\b/gi;

const STRONG_CONCLUSION_PASSAGE_RE =
  /综合最优选|最优选|首选推荐|第一推荐|强烈推荐|最终(?:选购)?结论|相对劣势|明显劣势|处于劣势|并不推荐|暂不推荐|不建议|慎选|#1|top\s+pick|best\s+overall|overall\s+winner|final\s+verdict|disadvantage|inferior/iu;

const TABLE_PIPE_LINE_RE = /^\s*\|.+\|\s*$/;

function matchesCompiledCue(text: string, compiled: readonly CompiledCue[]): boolean {
  for (const entry of compiled) {
    if (entry.regex) {
      if (entry.regex.test(text)) return true;
    } else if (text.includes(entry.cue)) {
      return true;
    }
  }
  return false;
}

const llmJudgeVerdictSchema = z.object({
  topicRelevant: z.boolean().optional(),
  verdicts: z
    .array(
      z.object({
        subjectKey: z.string().min(1).max(64),
        portrayal: z.enum(JUDGE_PORTRAYAL_VALUES),
        recommendedRank: z.number().int().min(1).max(50).nullable().optional(),
        evidence: z.string().max(500).optional(),
      }),
    )
    .min(1)
    .max(60),
  discoveredCompetitors: z
    .array(
      z.object({
        name: z.string().trim().min(2).max(60),
        recommendedRank: z.number().int().min(1).max(50).nullable().optional(),
        portrayal: z.enum(['positive', 'neutral', 'mixed', 'negative']).optional(),
      }),
    )
    .max(20)
    .optional(),
});

export type VisibilityJudgeInput = {
  tenantId: string;
  promptText: string;
  engine: string;
  answerText: string;
  citations?: ReadonlyArray<{
    url: string;
    title?: string | null;
    snippet?: string | null;
  }>;
  profile: {
    brandName: string;
    brandAliases?: readonly string[];
    ownedDomains?: readonly string[];
    competitors?: ReadonlyArray<{
      name: string;
      aliases?: readonly string[];
      domains?: readonly string[];
    }>;
    /** 跨产品线已配置竞品（用于排除新发现竞品误报，不参与当前产品线 SoV 统计，#505） */
    excludeDiscoveredSubjects?: ReadonlyArray<{
      name: string;
      aliases?: readonly string[];
      domains?: readonly string[];
    }>;
  };
  idempotencyKey?: string;
  signal?: AbortSignal;
};

export type VisibilityJudgeResult = {
  brandMentioned: boolean;
  brandPosition: number | null;
  brandSentiment: VisibilitySentiment | null;
  brandPassage: string | null;
  topicRelevant: boolean;
  relevanceReason: string | null;
  competitorHits: CompetitorHit[];
  discoveredCompetitors: DiscoveredCompetitorHit[];
  judgeModel: string;
  tokensIn: number;
  tokensOut: number;
  skippedLlm: boolean;
};

type CandidateScan = {
  subjectKey: string;
  isBrand: boolean;
  subject: TrackedSubject;
  offsets: number[];
  textOffsets: number[];
  domainCited: boolean;
  passages: string[];
  structuredRank: number | null;
  structuredPassage: string | null;
};

@Injectable()
export class VisibilityJudgeService {
  private readonly logger = new Logger(VisibilityJudgeService.name);

  constructor(@Inject(LlmService) private readonly llm: LlmService) {}

  static fromEnv(
    env: Record<string, string | undefined>,
    overrides?: { llm?: LlmService },
  ): VisibilityJudgeService {
    return new VisibilityJudgeService(overrides?.llm ?? LlmService.fromEnv(env));
  }

  async evaluate(input: VisibilityJudgeInput): Promise<VisibilityJudgeResult> {
    const answerText = input.answerText ?? '';
    const citedUrls = (input.citations ?? []).map((item) => item.url);
    const relevance = assessAnswerTopicRelevance(input.promptText, answerText, {
      brandName: input.profile.brandName,
      brandAliases: input.profile.brandAliases,
      competitorNames: (input.profile.competitors ?? []).map((comp) => comp.name),
    });

    const brandCandidate = scanCandidate(
      'brand',
      true,
      {
        name: input.profile.brandName,
        aliases: input.profile.brandAliases ?? [],
        domains: input.profile.ownedDomains ?? [],
      },
      answerText,
      citedUrls,
      input.promptText,
    );

    const competitorCandidates = (input.profile.competitors ?? []).map((comp, idx) =>
      scanCandidate(
        `comp_${idx}`,
        false,
        {
          name: comp.name,
          aliases: comp.aliases ?? [],
          domains: comp.domains ?? [],
        },
        answerText,
        citedUrls,
        input.promptText,
      ),
    );

    const allCandidates = [brandCandidate, ...competitorCandidates];
    const structuredRanks = resolveStructuredSubjectRanks(
      answerText,
      allCandidates.map((cand) => ({ key: cand.subjectKey, subject: cand.subject })),
      { promptText: input.promptText },
    );
    for (const cand of allCandidates) {
      const structured = structuredRanks.get(cand.subjectKey);
      if (structured) {
        cand.structuredRank = structured.structuredRank;
        cand.structuredPassage = structured.matchedItemPassage;
      }
    }
    const matchedCandidates = allCandidates.filter((item) => item.offsets.length > 0);
    const excludeDiscoveredSubjects: TrackedSubject[] = [
      ...allCandidates.map((c) => c.subject),
      ...(input.profile.excludeDiscoveredSubjects ?? []).map((s) => ({
        name: s.name,
        aliases: s.aliases ?? [],
        domains: s.domains ?? [],
      })),
    ];
    const deterministicDiscovered = extractDiscoveredStructuredCompetitors(
      answerText,
      excludeDiscoveredSubjects,
      { promptText: input.promptText },
    );

    // Stage 1: 零命中快速短路，不消耗任何 LLM Token
    if (matchedCandidates.length === 0) {
      const cleanedStage1Discovered = collapseDiscoveredCompetitorModels(
        deterministicDiscovered.map((d) => ({
          name: d.name,
          position: d.position,
          sentiment: d.passage ? classifyPassageSentiment(d.passage) : ('neutral' as const),
        })),
        excludeDiscoveredSubjects,
      );
      return {
        brandMentioned: false,
        brandPosition: null,
        brandSentiment: null,
        brandPassage: null,
        topicRelevant: relevance.relevant,
        relevanceReason: relevance.reason,
        competitorHits: competitorCandidates.map((comp) => ({
          name: comp.subject.name,
          mentioned: false,
          position: null,
          sentiment: null,
        })),
        discoveredCompetitors: cleanedStage1Discovered,
        judgeModel: 'deterministic-skip',
        tokensIn: 0,
        tokensOut: 0,
        skippedLlm: true,
      };
    }

    const textMatchedCandidates = matchedCandidates.filter(
      (item) => item.textOffsets.length > 0 && item.passages.length > 0,
    );

    // 若全部命中仅来自引用域名（正文中无词面出现），直接确定性归因，无需调 LLM
    if (textMatchedCandidates.length === 0) {
      return finalizeVerdicts({
        brandCandidate,
        competitorCandidates,
        verdictMap: new Map(),
        deterministicDiscovered,
        excludeDiscoveredSubjects,
        answerText,
        useDeterministicFallback: true,
        topicRelevant: relevance.relevant,
        relevanceReason: relevance.reason,
        judgeModel: 'deterministic-domain',
        tokensIn: 0,
        tokensOut: 0,
        skippedLlm: true,
      });
    }

    // Stage 2: 仅对初筛命中的候选实体抽取证据片段调用 LLM Judge 消歧与情感分类
    const idempotencyKey =
      input.idempotencyKey && /^[A-Za-z0-9:_-]{8,128}$/.test(input.idempotencyKey)
        ? input.idempotencyKey
        : buildJudgeIdempotencyKey(
            input.tenantId,
            input.engine,
            input.promptText,
            answerText,
            textMatchedCandidates.map((c) => c.subject.name),
          );

    const userPromptContent = buildJudgeUserPrompt(
      input.promptText,
      textMatchedCandidates,
      answerText,
    );
    const judgeMaxTokens = textMatchedCandidates.length > 8 ? 2048 : 1024;

    const llmResult = await this.llm.complete({
      tenantId: input.tenantId,
      scene: 'distill',
      idempotencyKey,
      signal: input.signal,
      temperature: 0,
      maxTokens: judgeMaxTokens,
      messages: [
        {
          role: 'system',
          content: [
            '你是企业品牌可见性与声誉评测裁判（Mention, Rank & Sentiment Judge）。',
            '请根据用户问题、候选实体证据片段及整体选购结论，判断每个候选词是否确指目标品牌/公司，并给出情感倾向与语义推荐顺位：',
            '- positive：明确正面推荐、肯定核心优势、列为首选/综合最优选或强对比胜出（严禁将「综合最优选」「#1 首选推荐」「Top Pick」压平为 neutral；当某品牌本身就是明确 #1 首选推荐时，即使评测附带常规优缺点或适用场景提示，仍应判为 positive 而非 mixed）；',
            '- neutral：纯客观参数陈述、无明显褒贬倾向；',
            '- mixed：针对主力型号同时明确指出显著优点与实质缺陷；对比评测中若竞品被评为 Best overall / Winner 且该品牌被列为第 2 名或明确指出了具体缺点（如反光、偏色、软件卡顿、性价比弱等），最高只能判为 mixed，严禁判为 positive；若仅因对比表中顺带提到入门款的基础定位，而最终结论明确将该品牌旗舰列为首选推荐，仍应判为 positive 而非 mixed；',
            '- negative：负面批评、对比明显落败、明确指出当前场景相对劣势/短板、风险警示或不建议选择（严禁将「相对劣势」「不推荐」「慎选」压平为 neutral）；',
            '- reference_only：仅作为提问锚点、被替代参照物或对比基准出现（如 `X alternative`、`alternative to X`、`instead of X`、`replacing X`、`unlike X`、`平替/替代 X`），原文实际并未推荐该品牌；',
            '- other_meaning：同名普通词汇歧义（如水果“苹果”而非品牌）；',
            '- other_company：同名但明显指代另一家无关主体；',
            '- no_info：未真正提及该实体，或仅在复述/转述用户提问词时顺带出现而正文未对该品牌进行推荐、评价或对比。',
            '关于 recommendedRank（可选 1-50 整数，无明确推荐顺位时填 null）：必须保留原文推荐清单中的真实绝对顺位（例如清单为 #1 BrandA、#2 未配置竞品、#3 BrandB 时，BrandB 必须填 3，严禁前移篡改为 2）；严禁机械照搬按价格升序/字母顺序排列的参数对比表出现顺位。',
            '重要区分：在排障/设置/兼容性问题中，若原文仅是泛举适用或常见品牌示例（如 "For example: BrandA, CompX, CompY, etc." 或 "常见于 A、B、C 等品牌"），而非明确选购推荐榜单，所有对应主体的 recommendedRank 必须填 null（严禁按出现先后编造 #1/#2/#3 顺位），也不要在 discoveredCompetitors 中赋予虚构顺位。',
            '若原文主要推荐清单中出现了未在待判定列表中的其他真实竞品品牌（如第 2 名 Acer Nitro），请在 discoveredCompetitors 中补充其品牌级名称、绝对顺位与情感（最多 10 个）；严禁将 Markdown 章节标题、表格列名、价格、泛分类标签（如 Best Budget Pick / Top recommendations / $199）写入 discoveredCompetitors，同一品牌的多个尺寸/型号请合并为品牌名称。',
            '若候选片段明显跑题（未围绕用户提问的实际主题展开），请将 topicRelevant 设为 false。',
            '仅输出严格 JSON：{"topicRelevant":true,"verdicts":[{"subjectKey":"brand","portrayal":"positive","recommendedRank":1,"evidence":"原文关键句"}],"discoveredCompetitors":[{"name":"Acer Nitro","recommendedRank":2,"portrayal":"positive"}]}',
          ].join('\n'),
        },
        {
          role: 'user',
          content: userPromptContent,
        },
      ],
    });

    if (llmResult.fake) {
      const usesFakePrimary =
        typeof this.llm.usesFakePrimary === 'function' ? this.llm.usesFakePrimary('distill') : true;
      if (!usesFakePrimary) {
        this.logger.warn(
          `VisibilityJudge rejected unexpected fake fallback on real route (tenant=${input.tenantId}, engine=${input.engine})`,
        );
        throw new ProviderError(
          PROVIDER_KIND.UPSTREAM,
          '裁判模型调用失败，已禁止使用占位结果进行品牌判别',
          'fake_fallback_rejected',
        );
      }
      return finalizeVerdicts({
        brandCandidate,
        competitorCandidates,
        verdictMap: new Map(),
        deterministicDiscovered,
        answerText,
        useDeterministicFallback: true,
        topicRelevant: relevance.relevant,
        relevanceReason: relevance.reason,
        judgeModel: llmResult.model,
        tokensIn: llmResult.tokensIn,
        tokensOut: llmResult.tokensOut,
        skippedLlm: false,
      });
    }

    let finalLlmResult = llmResult;
    let totalTokensIn = llmResult.tokensIn;
    let totalTokensOut = llmResult.tokensOut;
    let parsedJson = extractJsonObject(finalLlmResult.text);
    let parsedVerdicts = parsedJson ? llmJudgeVerdictSchema.safeParse(parsedJson) : null;

    if (!parsedVerdicts?.success) {
      try {
        const retryResult = await this.llm.complete({
          tenantId: input.tenantId,
          scene: 'distill',
          idempotencyKey: `${idempotencyKey.slice(0, 114)}:json-retry1`,
          signal: input.signal,
          temperature: 0,
          maxTokens: judgeMaxTokens,
          disableThinking: true,
          messages: [
            {
              role: 'system',
              content:
                '你是严格的 JSON 裁判器。请仅返回一个合法的 JSON 对象（以 { 开头、以 } 结尾，禁止 Markdown 代码块或任何解释文字）。仅作替代参照锚点（alternative to X）判 reference_only；对比落败且列缺点最高 mixed、批评为主 negative；排障/兼容举例品牌枚举（非选购推荐榜）recommendedRank 必须为 null；保留原文绝对顺位不因未配置竞品而前移。格式：{"topicRelevant":true,"verdicts":[{"subjectKey":"brand","portrayal":"positive|neutral|mixed|negative|reference_only|other_meaning|other_company|no_info","recommendedRank":1,"evidence":"原文关键句"}],"discoveredCompetitors":[]}',
            },
            {
              role: 'user',
              content: userPromptContent,
            },
          ],
        });
        if (!retryResult.fake) {
          finalLlmResult = retryResult;
          totalTokensIn += retryResult.tokensIn;
          totalTokensOut += retryResult.tokensOut;
          parsedJson = extractJsonObject(retryResult.text);
          parsedVerdicts = parsedJson ? llmJudgeVerdictSchema.safeParse(parsedJson) : null;
        }
      } catch {
        // Ignore retry transport/contract error and fall through to deterministic fallback
      }
    }

    if (!parsedVerdicts?.success) {
      this.logger.warn(
        `VisibilityJudge fell back to deterministic-fallback after malformed JSON (tenant=${input.tenantId}, engine=${input.engine}, model=${finalLlmResult.model})`,
      );
      return finalizeVerdicts({
        brandCandidate,
        competitorCandidates,
        verdictMap: new Map(),
        deterministicDiscovered,
        excludeDiscoveredSubjects,
        answerText,
        useDeterministicFallback: true,
        topicRelevant: relevance.relevant,
        relevanceReason: relevance.reason,
        judgeModel: `${finalLlmResult.model}:deterministic-fallback`,
        tokensIn: totalTokensIn,
        tokensOut: totalTokensOut,
        skippedLlm: false,
      });
    }

    const llmSaysOffTopic = parsedVerdicts.data.topicRelevant === false;
    const finalTopicRelevant = relevance.relevant && !llmSaysOffTopic;
    const finalRelevanceReason =
      relevance.reason ??
      (llmSaysOffTopic ? '裁判模型判定回答正文未围绕监测问题核心主题展开' : null);

    const verdictMap = new Map<
      string,
      { portrayal: JudgePortrayal; recommendedRank?: number | null; evidence?: string }
    >();
    for (const row of parsedVerdicts.data.verdicts) {
      verdictMap.set(row.subjectKey, {
        portrayal: row.portrayal,
        ...(row.recommendedRank !== undefined ? { recommendedRank: row.recommendedRank } : {}),
        evidence: row.evidence?.trim(),
      });
    }

    return finalizeVerdicts({
      brandCandidate,
      competitorCandidates,
      verdictMap,
      deterministicDiscovered,
      llmDiscovered: parsedVerdicts.data.discoveredCompetitors,
      excludeDiscoveredSubjects,
      answerText,
      useDeterministicFallback: false,
      topicRelevant: finalTopicRelevant,
      relevanceReason: finalRelevanceReason,
      judgeModel: finalLlmResult.model,
      tokensIn: totalTokensIn,
      tokensOut: totalTokensOut,
      skippedLlm: false,
    });
  }
}

function scanCandidate(
  subjectKey: string,
  isBrand: boolean,
  subject: TrackedSubject,
  answerText: string,
  citedUrls: readonly string[],
  promptText?: string,
): CandidateScan {
  const mentionOptions = { promptText };
  const textOffsets = findSubjectMentionOffsets(answerText, subject, undefined, mentionOptions);
  const offsets =
    textOffsets.length > 0
      ? textOffsets
      : findSubjectMentionOffsets(answerText, subject, citedUrls, mentionOptions);
  const domainCited =
    subject.domains.length > 0 &&
    citedUrls.some((url) =>
      subject.domains.some((dom) => matchesBrandOrCompetitorDomain(url, dom)),
    );
  const passages =
    textOffsets.length > 0 ? extractEvidencePassages(answerText, subject, 4, mentionOptions) : [];

  return {
    subjectKey,
    isBrand,
    subject,
    offsets,
    textOffsets,
    domainCited,
    passages,
    structuredRank: null,
    structuredPassage: null,
  };
}

function selectDeterministicSentimentSource(cand: CandidateScan): string {
  const nonTablePassages = cand.passages.filter((p) => !TABLE_PIPE_LINE_RE.test(p));
  if (cand.structuredPassage) {
    const parts = [cand.structuredPassage];
    const normHead = cand.structuredPassage.slice(0, 32);
    for (const p of nonTablePassages) {
      if (!p.includes(normHead) && !cand.structuredPassage.includes(p.slice(0, 32))) {
        parts.push(p);
      }
    }
    return parts.join(' ');
  }
  if (cand.passages.length <= 1) {
    return cand.passages[0] ?? '';
  }
  // Prefer explicit non-table conclusion/verdict passages over price-table rows so an entry-level SKU
  // table remark does not flatten or contradict a flagship recommendation verdict.
  const verdictPassages = nonTablePassages.filter((p) => STRONG_CONCLUSION_PASSAGE_RE.test(p));
  if (verdictPassages.length > 0) {
    return verdictPassages.join(' ');
  }
  if (nonTablePassages.length > 0) {
    return nonTablePassages.join(' ');
  }
  return cand.passages.join(' ');
}

const EXPLICIT_WINNER_SENTENCE_RE =
  /(?:best\s+overall|overall\s+winner|clear\s+winner|winner\s*[:：]|takes?\s+(?:first|1st|#1)\s+place|综合最优选|综合胜出|首选推荐|最终胜出)/i;

const EXPLICIT_TOP_PICK_EVIDENCE_RE =
  /\b(?:my\s+top\s+pick|top\s+pick|best\s+overall|overall\s+winner|clear\s+winner|personally\s+choose|first\s+choice|#1\s+(?:pick|choice|recommendation))\b|综合最优选|首选推荐|第一推荐|最推荐/i;

const GENERIC_BEST_OVERALL_INTRO_RE =
  /\b(?:here\s+are|top|best)\s+(?:the\s+)?best\s+overall\s+[a-z0-9\s-]{2,40}s\b|^\s*(?:#{1,6}\s*)?(?:\*\*)?(?:best\s+overall|overall\s+winner|winner)\s*[:：]?(?:\*\*)?\s*$/i;

const EXPLICIT_CONS_CUE_RE =
  /(?:cons\s*[:：]|drawbacks?|weaknesses?|downsides?|weaker|weak\b|poor\b|bulky\b|(?<!no\s)(?<!without\s)(?<!anti[- ])glare|reflective|clunky|sluggish|inferior|missing\b|lacks?\b|falls?\s+short|loses?\s+to|beaten\s+by|outperformed\s+by|not\s+as\s+good|shortcomings?|缺点|短板|不足|劣势|反光|偏弱|不如)/i;

function enforceComparisonLossSentimentGuard(input: {
  cand: CandidateScan;
  sentiment: VisibilitySentiment;
  position: number | null;
  answerText: string;
  evidenceText: string | null;
}): VisibilitySentiment {
  if (input.sentiment !== 'positive') return input.sentiment;

  const combinedSubjectText = [
    input.evidenceText ?? '',
    input.cand.structuredPassage ?? '',
    ...input.cand.passages.filter((p) => !TABLE_PIPE_LINE_RE.test(p)),
  ]
    .filter(Boolean)
    .join(' ');

  // Protect explicit #1 top-pick recommendations from false downgrade to mixed (#505)
  if (
    input.position === 1 &&
    (input.cand.structuredRank === 1 || EXPLICIT_TOP_PICK_EVIDENCE_RE.test(combinedSubjectText))
  ) {
    return input.sentiment;
  }

  if (!EXPLICIT_CONS_CUE_RE.test(combinedSubjectText)) {
    return input.sentiment;
  }

  // If the subject itself has explicit cons/drawbacks AND either lost to rank #1 or another sentence declares a different winner
  const hasRankLoss = input.position !== null && input.position >= 2;
  const subjectNames = [input.cand.subject.name, ...input.cand.subject.aliases].filter(Boolean);
  const subjectPatterns = subjectNames.map((t) => wholeWordPattern(t));
  const sentences = input.answerText.split(/(?<=[。！？.!?\n])/u);
  const otherDeclaredWinner = sentences.some((sentence) => {
    const trimmed = sentence.trim();
    if (!trimmed || TABLE_PIPE_LINE_RE.test(trimmed)) return false;
    if (!EXPLICIT_WINNER_SENTENCE_RE.test(trimmed)) return false;
    if (GENERIC_BEST_OVERALL_INTRO_RE.test(trimmed)) return false;
    // Ignore bare Markdown headings without an entity body (e.g. "### Best Overall")
    if (/^#{1,6}\s+/.test(trimmed) && !/[:：—–-]/.test(trimmed) && trimmed.length < 40) {
      return false;
    }
    return !subjectPatterns.some((re) => {
      re.lastIndex = 0;
      return re.test(trimmed);
    });
  });

  if (!hasRankLoss && !otherDeclaredWinner) {
    return input.sentiment;
  }

  const passageClass = classifyPassageSentiment(combinedSubjectText);
  return passageClass === 'negative' ? 'negative' : 'mixed';
}

function finalizeVerdicts(input: {
  brandCandidate: CandidateScan;
  competitorCandidates: readonly CandidateScan[];
  verdictMap: ReadonlyMap<
    string,
    { portrayal: JudgePortrayal; recommendedRank?: number | null; evidence?: string }
  >;
  deterministicDiscovered?: readonly DiscoveredStructuredCompetitor[];
  llmDiscovered?: ReadonlyArray<{
    name: string;
    recommendedRank?: number | null;
    portrayal?: VisibilitySentiment;
  }>;
  excludeDiscoveredSubjects?: readonly TrackedSubject[];
  answerText?: string;
  useDeterministicFallback: boolean;
  topicRelevant: boolean;
  relevanceReason: string | null;
  judgeModel: string;
  tokensIn: number;
  tokensOut: number;
  skippedLlm: boolean;
}): VisibilityJudgeResult {
  const all = [input.brandCandidate, ...input.competitorCandidates];
  const excludeSubjects: TrackedSubject[] = input.excludeDiscoveredSubjects
    ? [...input.excludeDiscoveredSubjects]
    : all.map((c) => c.subject);

  // When LLM judge succeeded, trust sanitized LLM discoveredCompetitors ONLY — never pollute
  // user-facing discoveredCompetitors with regex deterministicDiscovered headings (#505).
  const rawDiscoveredForUsers: DiscoveredCompetitorHit[] = [];
  if (input.useDeterministicFallback) {
    for (const det of input.deterministicDiscovered ?? []) {
      const cleaned = sanitizeDiscoveredCompetitorName(det.name);
      if (!cleaned) continue;
      rawDiscoveredForUsers.push({
        name: cleaned,
        position: det.position,
        sentiment: det.passage ? classifyPassageSentiment(det.passage) : 'neutral',
      });
    }
  } else {
    for (const llmItem of input.llmDiscovered ?? []) {
      const cleaned = sanitizeDiscoveredCompetitorName(llmItem.name);
      if (!cleaned) continue;
      const llmPos =
        typeof llmItem.recommendedRank === 'number' &&
        Number.isInteger(llmItem.recommendedRank) &&
        llmItem.recommendedRank >= 1
          ? llmItem.recommendedRank
          : null;
      rawDiscoveredForUsers.push({
        name: cleaned,
        position: llmPos,
        sentiment: llmItem.portrayal ?? 'neutral',
      });
    }
  }

  const discoveredList = collapseDiscoveredCompetitorModels(
    rawDiscoveredForUsers,
    excludeSubjects,
    20,
  );
  const occupiedRanks = new Set<number>(
    discoveredList
      .map((d) => d.position)
      .filter((p): p is number => typeof p === 'number' && Number.isInteger(p) && p >= 1),
  );
  // Preserve occupied rank slots from sanitized deterministic structured list items if LLM omitted them
  if (occupiedRanks.size === 0) {
    for (const det of input.deterministicDiscovered ?? []) {
      if (sanitizeDiscoveredCompetitorName(det.name) && det.position >= 1) {
        occupiedRanks.add(det.position);
      }
    }
  }
  let maxStructuredRank = 0;
  for (const cand of all) {
    if (cand.structuredRank && cand.structuredRank > maxStructuredRank) {
      maxStructuredRank = cand.structuredRank;
    }
  }
  for (const r of occupiedRanks) {
    if (r > maxStructuredRank) maxStructuredRank = r;
  }

  const evaluated = all.map((cand) => {
    if (cand.offsets.length === 0) {
      return {
        subjectKey: cand.subjectKey,
        name: cand.subject.name,
        mentioned: false,
        firstMention: null as number | null,
        structuredRank: null as number | null,
        sentiment: null as VisibilitySentiment | null,
        passage: null as string | null,
        cand,
      };
    }

    const llmVerdict = input.verdictMap.get(cand.subjectKey);
    if (!input.useDeterministicFallback && llmVerdict) {
      if (NON_MENTION_PORTRAYALS.has(llmVerdict.portrayal)) {
        if (cand.domainCited && llmVerdict.portrayal !== 'reference_only') {
          return {
            subjectKey: cand.subjectKey,
            name: cand.subject.name,
            mentioned: true,
            firstMention: cand.offsets[0] ?? null,
            structuredRank: null as number | null,
            sentiment: 'neutral' as VisibilitySentiment,
            passage: cand.structuredPassage ?? cand.passages[0] ?? null,
            cand,
          };
        }
        return {
          subjectKey: cand.subjectKey,
          name: cand.subject.name,
          mentioned: false,
          firstMention: null,
          structuredRank: null as number | null,
          sentiment: null,
          passage: null,
          cand,
        };
      }

      const sentiment: VisibilitySentiment = isVisibilitySentiment(llmVerdict.portrayal)
        ? llmVerdict.portrayal
        : 'neutral';
      const evidence =
        llmVerdict.evidence && llmVerdict.evidence.length > 0
          ? llmVerdict.evidence
          : (cand.structuredPassage ?? cand.passages[0] ?? null);

      let effectiveRank =
        typeof llmVerdict.recommendedRank === 'number' &&
        Number.isInteger(llmVerdict.recommendedRank) &&
        llmVerdict.recommendedRank >= 1
          ? llmVerdict.recommendedRank
          : cand.structuredRank;

      // Prevent LLM from compressing away unconfigured slots (#456):
      // if structuredRank is higher and at least one discovered competitor occupies a smaller rank, keep cand.structuredRank.
      if (
        cand.structuredRank !== null &&
        effectiveRank !== null &&
        effectiveRank < cand.structuredRank &&
        [...occupiedRanks].some((occ) => occ < cand.structuredRank!)
      ) {
        effectiveRank = cand.structuredRank;
      }

      return {
        subjectKey: cand.subjectKey,
        name: cand.subject.name,
        mentioned: true,
        firstMention: cand.offsets[0] ?? null,
        structuredRank: effectiveRank,
        sentiment,
        passage: evidence,
        cand,
      };
    }

    // 确定性情感与提及兜底（离线 fake 模式或 LLM 未返回对应项）
    const sentimentSource = selectDeterministicSentimentSource(cand);
    const deterministicSentiment = sentimentSource
      ? classifyPassageSentiment(sentimentSource)
      : 'neutral';

    return {
      subjectKey: cand.subjectKey,
      name: cand.subject.name,
      mentioned: true,
      firstMention: cand.offsets[0] ?? null,
      structuredRank: cand.structuredRank,
      sentiment: deterministicSentiment,
      passage: cand.structuredPassage ?? cand.passages[0] ?? null,
      cand,
    };
  });

  const hasAnyStructuredOrLlmRank =
    maxStructuredRank > 0 ||
    evaluated.some((item) => item.mentioned && item.structuredRank !== null);
  const hasExplicitNullRankFromLlm = [...input.verdictMap.values()].some(
    (v) =>
      v.recommendedRank === null &&
      v.portrayal !== 'other_meaning' &&
      v.portrayal !== 'other_company' &&
      v.portrayal !== 'no_info' &&
      v.portrayal !== 'reference_only',
  );
  const allowOffsetFallback =
    input.useDeterministicFallback ||
    input.verdictMap.size === 0 ||
    hasAnyStructuredOrLlmRank ||
    !hasExplicitNullRankFromLlm;

  const ranked = rankTrackedSubjects(evaluated, {
    occupiedRanks,
    minUnrankedPosition: maxStructuredRank > 0 ? maxStructuredRank + 1 : 1,
    allowOffsetFallback,
  });

  const adjusted = ranked.map((item) => {
    if (!item.mentioned || !item.sentiment) return item;
    const guardedSentiment = enforceComparisonLossSentimentGuard({
      cand: item.cand,
      sentiment: item.sentiment,
      position: item.position,
      answerText: input.answerText ?? '',
      evidenceText: item.passage,
    });
    return guardedSentiment === item.sentiment ? item : { ...item, sentiment: guardedSentiment };
  });

  const brandRanked = adjusted[0];
  const compRanked = adjusted.slice(1);

  const allowBrandEvidence = input.topicRelevant;

  return {
    brandMentioned: allowBrandEvidence ? (brandRanked?.mentioned ?? false) : false,
    brandPosition: allowBrandEvidence ? (brandRanked?.position ?? null) : null,
    brandSentiment:
      allowBrandEvidence && brandRanked?.mentioned ? (brandRanked.sentiment ?? 'neutral') : null,
    brandPassage:
      allowBrandEvidence && brandRanked?.mentioned ? (brandRanked.passage ?? null) : null,
    topicRelevant: input.topicRelevant,
    relevanceReason: input.relevanceReason,
    competitorHits: compRanked.map((item) => ({
      name: item.name,
      mentioned: item.mentioned,
      position: item.position,
      sentiment: item.mentioned ? (item.sentiment ?? 'neutral') : null,
    })),
    discoveredCompetitors: discoveredList
      .sort(
        (a, b) =>
          (a.position ?? Number.MAX_SAFE_INTEGER) - (b.position ?? Number.MAX_SAFE_INTEGER) ||
          a.name.localeCompare(b.name),
      )
      .slice(0, 20),
    judgeModel: input.judgeModel,
    tokensIn: input.tokensIn,
    tokensOut: input.tokensOut,
    skippedLlm: input.skippedLlm,
  };
}

export function classifyPassageSentiment(passageText: string): VisibilitySentiment {
  const lower = passageText.toLowerCase();
  const hasNegatedPositive =
    CN_NEGATED_POSITIVE_PATTERN.test(lower) || EN_NEGATED_POSITIVE_PATTERN.test(lower);
  CN_NEGATED_POSITIVE_PATTERN.lastIndex = 0;
  EN_NEGATED_POSITIVE_PATTERN.lastIndex = 0;

  const hasNeg = hasNegatedPositive || matchesCompiledCue(lower, COMPILED_NEGATIVE_CUES);
  // 排除中英文否定表达（如“并不推荐 / 未必值得 / 算不上优秀 / 谈不上领先 / 不够稳定 / not recommended”）
  // 以及中性复合词（如“推荐榜 / 优先级 / 优缺点”）对正面词的误匹配干扰
  const scrubbedForPos = lower
    .replace(CN_NEGATED_POSITIVE_PATTERN, ' ')
    .replace(EN_NEGATED_POSITIVE_PATTERN, ' ')
    .replace(CN_NEUTRAL_COMPOUND_SCRUB_PATTERN, ' ');
  const hasPos = matchesCompiledCue(scrubbedForPos, COMPILED_POSITIVE_CUES);
  const hasContrast = matchesCompiledCue(lower, COMPILED_CONTRAST_CUES);

  if (hasPos && (hasNeg || hasContrast)) return 'mixed';
  if (hasPos) return 'positive';
  if (hasNeg) return 'negative';
  return 'neutral';
}

function buildJudgeUserPrompt(
  promptText: string,
  candidates: readonly CandidateScan[],
  answerText = '',
): string {
  const lines: string[] = [
    `【用户问题】\n${promptText.trim()}`,
    '',
    '【待判定候选实体与证据片段】',
  ];
  for (const cand of candidates) {
    const aliases =
      cand.subject.aliases.length > 0 ? `（别名：${cand.subject.aliases.join('、')}）` : '';
    const domains =
      cand.subject.domains.length > 0 ? `（域名：${cand.subject.domains.join(', ')}）` : '';
    lines.push(`- subjectKey="${cand.subjectKey}" 名称="${cand.subject.name}"${aliases}${domains}`);
    cand.passages.forEach((p, idx) => {
      lines.push(`  片段${idx + 1}：${p}`);
    });
  }
  const trimmedAnswer = answerText.trim();
  if (trimmedAnswer.length > 0) {
    const structuredItems = extractStructuredRecommendationItems(trimmedAnswer);
    const orderedItems = structuredItems
      .filter((item) => item.kind === 'ordered' && item.explicitRank !== null)
      .slice(0, 12);
    if (orderedItems.length >= 2) {
      lines.push(
        '',
        '【原文推荐清单绝对顺位参考（不可前移压缩）】',
        ...orderedItems.map((item) => `#${item.explicitRank ?? item.ordinal}: ${item.headerText}`),
      );
    }
    const tailExcerpt =
      trimmedAnswer.length > 900 ? `…${trimmedAnswer.slice(-900).trim()}` : trimmedAnswer;
    lines.push('', '【回答整体上下文与结论摘录】', tailExcerpt);
  }
  return lines.join('\n');
}

function extractJsonObject(raw: string): unknown {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1)) as unknown;
  } catch {
    return null;
  }
}

function buildJudgeIdempotencyKey(
  tenantId: string,
  engine: string,
  promptText: string,
  answerText: string,
  subjectNames: readonly string[],
): string {
  const hash = createHash('sha256')
    .update(`${tenantId}::${engine}::${promptText}::${subjectNames.join(',')}::${answerText}`)
    .digest('hex')
    .slice(0, 36);
  return `vis-jdg:${hash}`;
}
