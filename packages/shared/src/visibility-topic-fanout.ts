// Portions adapted from elmohq/elmo (https://github.com/elmohq/elmo), Copyright (c) 2026 Blue Whale Software, LLC, MIT License.

import { FAKE_MARK } from './adapters';
import { wholeWordPattern } from './visibility-constants';
import {
  findQuestionEchoIntroEnd,
  normalizeForEchoCompare,
  stripBracketedMetadataTags,
} from './visibility-mentions';

const FANOUT_SPLIT_RE = /[;；\r\n]+/;

const FANOUT_CONTROL_RE = /[\u0000-\u001f\u007f]/g;

const FANOUT_WHITESPACE_RE = /\s+/g;

// Anchored at ^ with bounded quantifiers, disjoint from decimal/negative prefixes like "2.5G", "14.5W", "-10℃":
const FANOUT_LEADING_MARKER_RE =
  /^(?:[-*·–—]{1,3}(?:\s+|$)|[•▪▸●○◆◇➤►]{1,3}\s*|\d{1,2}[.)](?:\s+|$)|\d{1,2}[、）]\s*|[(（\[]\d{1,2}[)）\]]\s*|[一二三四五六七八九十]{1,2}[、.．]\s*)/u;

const FANOUT_HAS_ALNUM_RE = /[\p{L}\p{N}]/u;

/**
 * 清洗 Query Fan-Out 搜索拆解词：按分号/换行拆行、压缩空白、剥离行首项目符号或序号、过滤纯标点/空串及与原问题（不区分大小写）相同的词，保序去重。
 */
export function normalizeFanOutQueries(queries: readonly string[], promptText = ''): string[] {
  const normalizedPrompt =
    typeof promptText === 'string'
      ? promptText
          .replace(FANOUT_CONTROL_RE, ' ')
          .replace(FANOUT_WHITESPACE_RE, ' ')
          .trim()
          .toLowerCase()
      : '';

  const seen = new Set<string>();
  const cleaned: string[] = [];

  for (const raw of queries) {
    if (typeof raw !== 'string') continue;
    // Split on \r\n BEFORE stripping control characters (\u0000-\u001f includes \r and \n).
    const segments = raw.split(FANOUT_SPLIT_RE);
    for (const seg of segments) {
      let token = seg.replace(FANOUT_CONTROL_RE, ' ').replace(FANOUT_WHITESPACE_RE, ' ').trim();
      for (let pass = 0; pass < 2 && token.length > 0; pass += 1) {
        const stripped = token.replace(FANOUT_LEADING_MARKER_RE, '').trim();
        if (stripped === token) break;
        token = stripped;
      }
      if (!token || !FANOUT_HAS_ALNUM_RE.test(token)) continue;
      const key = token.toLowerCase();
      if (normalizedPrompt && key === normalizedPrompt) continue;
      if (seen.has(key)) continue;
      seen.add(key);
      cleaned.push(token);
    }
  }

  return cleaned;
}

export type TopicRelevanceContext = {
  brandName?: string;
  brandAliases?: readonly string[];
  competitorNames?: readonly string[];
};

export type TopicRelevanceResult = {
  relevant: boolean;
  reason: string | null;
  matchedTokens: string[];
  expectedTokens: string[];
};

const CN_STOP_PHRASES = [
  '怎么样',
  '怎么看',
  '怎么选',
  '怎么做',
  '好不好',
  '好用吗',
  '值得买吗',
  '值得选吗',
  '为什么',
  '有什么',
  '排行榜',
  '多少钱',
  '哪家好',
  '哪款好',
  '哪个好',
  '服务商',
  '怎么',
  '如何',
  '什么',
  '哪家',
  '哪款',
  '哪个',
  '哪些',
  '哪里',
  '值得',
  '推荐',
  '对比',
  '评测',
  '测评',
  '横评',
  '实测',
  '排行',
  '榜单',
  '排名',
  '价格',
  '费用',
  '成本',
  '效果',
  '优势',
  '缺点',
  '适合',
  '可以',
  '是否',
  '能否',
  '还是',
  '或者',
  '以及',
  '问题',
  '方案',
  '品牌',
  '产品',
  '工具',
  '系统',
  '平台',
  '公司',
  '企业',
  '行业',
  '市场',
  '目前',
  '当前',
  '近期',
  '现在',
  '好的',
  '吗',
  '呢',
  '啊',
  '吧',
  '的',
  '了',
  '和',
  '与',
  '及',
  '在',
  '是',
  '有',
  '用',
  '给',
  '把',
  '被',
  '对',
  '为',
  '等',
  '中',
  '上',
  '下',
];

const EN_STOP_WORDS = new Set([
  'what',
  'which',
  'how',
  'why',
  'who',
  'where',
  'when',
  'best',
  'top',
  'good',
  'better',
  'vs',
  'versus',
  'compare',
  'comparison',
  'review',
  'reviews',
  'recommend',
  'recommendation',
  'recommendations',
  'for',
  'with',
  'and',
  'or',
  'the',
  'is',
  'are',
  'to',
  'in',
  'on',
  'of',
  'a',
  'an',
  'worth',
  'tips',
  'about',
]);

const GEO_PROMPT_SIGNALS =
  /(?:geo|seo|可见性|可见度|声量|引用|溯源|蒸馏|内容运营|内容矩阵|营销工具|大模型|ai搜索|生成式引擎|词库|审计|合规|复盘)/iu;

const OFF_TOPIC_GEO_BOILERPLATE_CUES = [
  '数据可审计性',
  '合规边界',
  '长期运维成本',
  '中文语义理解',
  '引用溯源归类',
  '团队协作闭环',
  '词库与周度复盘',
  '生成式引擎优化',
  '可见率、声量占比',
  '多引擎可见性诊断',
  '内容矩阵协同',
  '多维度看板',
  '行业基准对比',
  '基础词条管理',
  '标准化报表模板',
] as const;

const GENERIC_CJK_BIGRAMS = new Set([
  '控制',
  '管理',
  '分析',
  '处理',
  '优化',
  '提升',
  '支持',
  '使用',
  '体验',
  '服务',
  '表现',
  '配置',
  '能力',
  '模式',
  '结构',
  '效率',
  '质量',
  '标准',
  '流程',
  '策略',
  '技术',
  '数据',
  '内容',
  '系统',
  '平台',
  '方案',
  '品牌',
  '产品',
  '工具',
  '行业',
  '市场',
  '用户',
  '企业',
  '团队',
  '人员',
  '操作',
  '功能',
  '性能',
  '情况',
  '方面',
  '问题',
  '方法',
  '方式',
  '条件',
  '要求',
  '需求',
  '应用',
  '场景',
  '环境',
  '状态',
  '结果',
  '影响',
  '作用',
  '价值',
  '优势',
  '特点',
  '基础',
  '核心',
  '关键',
  '主要',
  '综合',
  '整体',
  '日常',
  '长期',
  '稳定',
  '安全',
  '可靠',
  '成熟',
  '专业',
  '高效',
  '便捷',
  '灵活',
]);

function stripQuotedPromptEchoes(text: string, promptText: string): string {
  const normPrompt = normalizeForEchoCompare(promptText);
  if (normPrompt.length < 4) return text;
  return text.replace(/[「『“"《]([^」』”"》\r\n]{2,160})[」』”"》]/gu, (full, inner: string) => {
    const normInner = normalizeForEchoCompare(inner);
    if (
      normInner.length >= 4 &&
      (normInner.includes(normPrompt) || normPrompt.includes(normInner))
    ) {
      return ' ';
    }
    return full;
  });
}

function extractPromptTopicTokens(
  promptText: string,
  context: TopicRelevanceContext = {},
): string[] {
  // Strip generic bracketed uppercase metadata/tag prefixes (e.g. [TAG_NAME], [V2-TEST])
  // so operational/tracking tags do not act as required answer topic keywords.
  let cleaned = stripBracketedMetadataTags(promptText);
  const excludeTerms = [
    context.brandName ?? '',
    ...(context.brandAliases ?? []),
    ...(context.competitorNames ?? []),
  ]
    .map((t) => t.trim())
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);

  for (const term of excludeTerms) {
    cleaned = cleaned.replace(wholeWordPattern(term), ' ');
  }

  // Strip year tokens like 2025年 / 2026
  cleaned = cleaned.replace(/\b20\d{2}年?\b/gu, ' ');

  const seen = new Set<string>();
  const tokens: string[] = [];
  const pushToken = (raw: string) => {
    const t = raw.trim().toLowerCase();
    if (!t || t.length < 2) return;
    if (EN_STOP_WORDS.has(t)) return;
    if (seen.has(t)) return;
    seen.add(t);
    tokens.push(t);
  };

  for (const m of cleaned.matchAll(/[a-z0-9][a-z0-9._+-]{1,31}/giu)) {
    pushToken(m[0]);
  }

  // Split CJK runs and peel CN stop phrases
  let cjkSource = cleaned.replace(/[a-z0-9._+-]+/giu, ' ');
  for (const phrase of CN_STOP_PHRASES) {
    if (phrase.length >= 2) {
      cjkSource = cjkSource.split(phrase).join(' ');
    }
  }
  const singleCharStops = new Set(CN_STOP_PHRASES.filter((p) => p.length === 1));
  for (const run of cjkSource.matchAll(/[\p{Script=Han}]{2,}/gu)) {
    let segment = run[0];
    while (segment.length > 2 && singleCharStops.has(segment[0] ?? '')) {
      segment = segment.slice(1);
    }
    while (segment.length > 2 && singleCharStops.has(segment[segment.length - 1] ?? '')) {
      segment = segment.slice(0, -1);
    }
    if (segment.length >= 2) {
      pushToken(segment);
    }
  }

  return tokens;
}

function doesTokenMatchBody(token: string, bodyText: string, bodyLower: string): boolean {
  if (/^[a-z0-9._+-]+$/i.test(token)) {
    if (wholeWordPattern(token).test(bodyText)) return true;
    return token.length >= 3 && bodyLower.includes(token);
  }
  if (bodyLower.includes(token)) return true;
  if (token.length === 3) {
    for (let i = 0; i <= token.length - 2; i += 1) {
      const gram = token.slice(i, i + 2);
      if (!GENERIC_CJK_BIGRAMS.has(gram) && bodyLower.includes(gram)) {
        return true;
      }
    }
    return false;
  }
  if (token.length >= 4) {
    for (let i = 0; i <= token.length - 3; i += 1) {
      const trigram = token.slice(i, i + 3);
      if (bodyLower.includes(trigram)) return true;
    }
    let matchedBigrams = 0;
    const seenGrams = new Set<string>();
    for (let i = 0; i <= token.length - 2; i += 1) {
      const gram = token.slice(i, i + 2);
      if (seenGrams.has(gram) || GENERIC_CJK_BIGRAMS.has(gram)) continue;
      seenGrams.add(gram);
      if (bodyLower.includes(gram)) {
        matchedBigrams += 1;
        if (matchedBigrams >= 2) return true;
      }
    }
  }
  return false;
}

/**
 * 校验 AI 回答正文与监测问题的主题相关性（#217 跑题护栏）。
 * - 剥离首句提问复述与原题引号引用，防止"复述原题 + 无关模板正文"绕过校验；
 * - 识别开发占位标记（【FAKE】）及非 GEO 问题的通用 GEO/运维模板话术；
 * - 对长篇实质正文（>=60 字）若完全未覆盖任何非品牌核心主题词则判定为可能跑题。
 */
export function assessAnswerTopicRelevance(
  promptText: string,
  answerText: string,
  context: TopicRelevanceContext = {},
): TopicRelevanceResult {
  const safePrompt = typeof promptText === 'string' ? promptText.trim() : '';
  const safeAnswer = typeof answerText === 'string' ? answerText.trim() : '';
  if (!safePrompt || !safeAnswer) {
    return { relevant: true, reason: null, matchedTokens: [], expectedTokens: [] };
  }

  if (safeAnswer.startsWith(FAKE_MARK)) {
    return {
      relevant: false,
      reason: '回答内容为开发占位输出，非真实主题回答',
      matchedTokens: [],
      expectedTokens: [],
    };
  }

  const introEnd = findQuestionEchoIntroEnd(safeAnswer, safePrompt);
  const bodyWithoutIntro = safeAnswer.slice(introEnd).trim();
  const bodyText = stripQuotedPromptEchoes(bodyWithoutIntro || safeAnswer, safePrompt).trim();
  const bodyLower = bodyText.toLowerCase();

  const expectedTokens = extractPromptTopicTokens(safePrompt, context);
  const matchedTokens = expectedTokens.filter((tok) =>
    doesTokenMatchBody(tok, bodyText, bodyLower),
  );

  const isGeoPrompt = GEO_PROMPT_SIGNALS.test(safePrompt);
  if (!isGeoPrompt) {
    const boilerplateHits = OFF_TOPIC_GEO_BOILERPLATE_CUES.filter((cue) => bodyText.includes(cue));
    if (boilerplateHits.length >= 2 && matchedTokens.length === 0) {
      return {
        relevant: false,
        reason: '回答正文疑似通用 GEO/运维模板话术，未围绕监测问题核心主题展开',
        matchedTokens,
        expectedTokens,
      };
    }
  }

  const compactBodyLen = bodyText.replace(/\s+/g, '').length;
  if (compactBodyLen >= 60 && expectedTokens.length >= 1 && matchedTokens.length === 0) {
    return {
      relevant: false,
      reason: '回答正文未覆盖监测问题核心主题词，可能存在跑题',
      matchedTokens,
      expectedTokens,
    };
  }

  return {
    relevant: true,
    reason: null,
    matchedTokens,
    expectedTokens,
  };
}

export type FanOutRelevanceContext = TopicRelevanceContext & {
  category?: string;
};

const FANOUT_HOST_FAMILIES: ReadonlyArray<{ id: string; pattern: RegExp }> = [
  { id: 'iphone', pattern: /\b(?:iphones?|ios(?:\s+\d+)?)\b|苹果手机/i },
  { id: 'ipad', pattern: /\b(?:ipads?|ipados)\b/i },
  {
    id: 'android_phone',
    pattern: /\b(?:android|samsung\s+galaxy|google\s+pixel|oneplus)\b|安卓手机|华为手机|小米手机/i,
  },
  {
    id: 'laptop',
    pattern:
      /\b(?:laptops?|notebooks?|macbooks?|chromebooks?|thinkpads?|ultrabooks?)\b|笔记本电脑|笔记本/i,
  },
  {
    id: 'desktop',
    pattern:
      /\b(?:desktops?|desktop\s+pcs?|imacs?|mac\s+minis?|mac\s+studios?|workstations?)\b|台式机|台式电脑/i,
  },
  {
    id: 'console',
    pattern:
      /\b(?:ps5|ps4|playstation|xbox|nintendo\s+switch|steam\s+deck|rog\s+ally)\b|switch(?=便携屏|投屏|主机|底座)|游戏机|掌机/i,
  },
  { id: 'tv', pattern: /\b(?:smart\s+tvs?|apple\s+tv|roku|fire\s+tv)\b|电视机|智能电视/i },
];

const FULL_QUESTION_EN_PREFIX_RE =
  /^(?:what|how|why|can|does|do|will|is|are|should|which|where|when)\b/i;

function extractHostFamilies(text: string): Set<string> {
  const found = new Set<string>();
  for (const family of FANOUT_HOST_FAMILIES) {
    if (family.pattern.test(text)) {
      found.add(family.id);
    }
  }
  return found;
}

function isFullQuestionPaa(query: string): boolean {
  const trimmed = query.trim();
  const wordCount = trimmed.split(/\s+/).filter(Boolean).length;
  if (wordCount >= 6 && (trimmed.endsWith('?') || FULL_QUESTION_EN_PREFIX_RE.test(trimmed))) {
    return true;
  }
  const compactLen = trimmed.replace(/\s+/g, '').length;
  if (compactLen >= 10 && /[？?]$/.test(trimmed) && /[\u4e00-\u9fff]/.test(trimmed)) {
    return true;
  }
  return false;
}

const GENERAL_BUYING_TOPIC_PHRASE_RE =
  /\b(?:best|top|cheapest|review|reviews|guide|comparison|versus|vs|alternatives?)\b/i;

const TRAVEL_OR_WORK_SCENARIO_RE =
  /\b(?:travel|business|work|office|commute|productivity)\b|差旅|办公|出差/i;

const GAMING_SCENARIO_RE = /\b(?:gaming|gamers?|esports)\b|电竞|游戏本/i;

const FANOUT_BARE_SPEC_RE =
  /(?:\d|[-./]|usb|hdmi|hdr|oled|4k|8k|1080p|pd|dp|wifi|wi-fi|nas|ssd|nvme|pcie)/i;

const FANOUT_DEDUP_STOPWORDS = new Set([
  ...EN_STOP_WORDS,
  'can',
  'i',
  'my',
  'me',
  'you',
  'your',
  'do',
  'does',
  'will',
  'should',
  'with',
  'from',
  'that',
  'this',
  'it',
  'its',
]);

function extractFanOutComparisonTokens(query: string): string[] {
  const tokens: string[] = [];
  const seen = new Set<string>();
  const latin = query.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  for (let tok of latin) {
    if (FANOUT_DEDUP_STOPWORDS.has(tok)) continue;
    if (tok.length > 4 && tok.endsWith('s') && !tok.endsWith('ss')) {
      tok = tok.slice(0, -1);
    }
    if (tok.length < 2 || seen.has(tok)) continue;
    seen.add(tok);
    tokens.push(tok);
  }
  const cjk = query.match(/[\u4e00-\u9fff]{2,}/g) ?? [];
  for (const run of cjk) {
    if (!seen.has(run)) {
      seen.add(run);
      tokens.push(run);
    }
  }
  return tokens;
}

/**
 * 过滤偏离目标问题核心设备/主题的跑题 Fan-Out / PAA 追问词（如 iPhone 教程混入 laptop dongle 问题），
 * 拦截纯品牌/泛词噪音并合并高度近似重复追问词，同时保留合法短规格拆解词（#479）。
 */
export function filterRelevantFanOutQueries(
  queries: readonly string[],
  promptText: string,
  context: FanOutRelevanceContext = {},
): string[] {
  const normalized = normalizeFanOutQueries(queries, promptText);
  const safePrompt = typeof promptText === 'string' ? promptText.trim() : '';
  if (!safePrompt || normalized.length === 0) {
    return normalized;
  }

  const promptFamilies = extractHostFamilies(safePrompt);
  const promptTokens = extractPromptTopicTokens(safePrompt, context);
  const brandEntitySet = new Set(
    [context.brandName ?? '', ...(context.brandAliases ?? []), ...(context.competitorNames ?? [])]
      .map((t) => t.trim().toLowerCase())
      .filter((t) => t.length >= 2),
  );
  const extraTokens = [
    context.brandName ?? '',
    ...(context.brandAliases ?? []),
    ...(context.competitorNames ?? []),
    ...(context.category ? extractPromptTopicTokens(context.category) : []),
  ]
    .map((t) => t.trim().toLowerCase())
    .filter((t) => t.length >= 2);
  const relevanceTokens = [...new Set([...promptTokens, ...extraTokens])];
  const isTravelOrWorkPrompt =
    TRAVEL_OR_WORK_SCENARIO_RE.test(safePrompt) && !GAMING_SCENARIO_RE.test(safePrompt);

  const filtered = normalized.filter((query) => {
    const trimmed = query.trim();
    const lower = trimmed.toLowerCase();
    const words = trimmed.split(/\s+/).filter(Boolean);

    // 0. Reject bare entity-only or single generic English word noise without technical spec cues
    if (brandEntitySet.has(lower)) {
      return false;
    }
    if (
      words.length === 1 &&
      !/[\u4e00-\u9fff]/.test(trimmed) &&
      !FANOUT_BARE_SPEC_RE.test(trimmed)
    ) {
      return false;
    }

    // 1. Conflicting device/platform guard: when targetPrompt targets a specific host device (e.g. iPhone 16),
    // reject queries explicitly targeting a different host family (e.g. laptop, PS5) without mentioning the target host.
    if (promptFamilies.size > 0) {
      const qFamilies = extractHostFamilies(query);
      if (qFamilies.size > 0) {
        let overlapsPromptFamily = false;
        for (const fam of qFamilies) {
          if (promptFamilies.has(fam)) {
            overlapsPromptFamily = true;
            break;
          }
        }
        if (!overlapsPromptFamily) {
          return false;
        }
      }
    }

    // 1b. Conflicting scenario vertical guard (e.g., gaming queries on a business travel prompt)
    if (isTravelOrWorkPrompt && GAMING_SCENARIO_RE.test(trimmed)) {
      return false;
    }

    // 2. Off-topic full-sentence PAA or multi-word buying/topic query guard: require >= 1 topic/brand/category token match.
    const needsTopicOverlap =
      isFullQuestionPaa(query) ||
      (words.length >= 3 && GENERAL_BUYING_TOPIC_PHRASE_RE.test(trimmed));
    if (needsTopicOverlap && promptTokens.length >= 2 && relevanceTokens.length > 0) {
      const matched = relevanceTokens.some((tok) => doesTokenMatchBody(tok, query, lower));
      if (!matched) {
        return false;
      }
    }

    return true;
  });

  // 3. Deduplicate highly similar near-duplicate fan-out queries (token Jaccard / subset), preferring the more specific query.
  const kept: Array<{ query: string; tokens: Set<string> }> = [];
  for (const query of filtered) {
    const tokensArr = extractFanOutComparisonTokens(query);
    if (tokensArr.length < 2) {
      kept.push({ query, tokens: new Set(tokensArr) });
      continue;
    }
    const qTokens = new Set(tokensArr);
    let duplicateIdx = -1;
    for (let i = 0; i < kept.length; i += 1) {
      const existing = kept[i]!;
      if (existing.tokens.size < 2) continue;
      let intersection = 0;
      for (const tok of qTokens) {
        if (existing.tokens.has(tok)) intersection += 1;
      }
      if (intersection < 2) continue;
      const union = qTokens.size + existing.tokens.size - intersection;
      const jaccard = union > 0 ? intersection / union : 0;
      const minSize = Math.min(qTokens.size, existing.tokens.size);
      const maxSize = Math.max(qTokens.size, existing.tokens.size);
      const isTightSubset = intersection === minSize && maxSize - minSize <= 1;
      if (jaccard >= 0.75 || isTightSubset) {
        duplicateIdx = i;
        break;
      }
    }

    if (duplicateIdx >= 0) {
      const existing = kept[duplicateIdx]!;
      if (
        qTokens.size > existing.tokens.size ||
        (qTokens.size === existing.tokens.size && query.length > existing.query.length)
      ) {
        kept[duplicateIdx] = { query, tokens: qTokens };
      }
    } else {
      kept.push({ query, tokens: qTokens });
    }
  }

  return kept.map((entry) => entry.query);
}
