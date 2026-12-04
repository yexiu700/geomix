// Portions adapted from elmohq/elmo (https://github.com/elmohq/elmo), Copyright (c) 2026 Blue Whale Software, LLC, MIT License.

import { matchesDomain, normalizeVisibilityDomain } from './visibility-citations';
import {
  type SubjectMentionOptions,
  type TrackedSubject,
  wholeWordPattern,
} from './visibility-constants';
import {
  extractStructuredRecommendationItems,
  type StructuredListItem,
  type StructuredListItemKind,
} from './visibility-structured-parser';

const GENERIC_COMPETITOR_CATEGORY_SUFFIX_RE =
  /\s+(?:frames?|photo\s+frames?|digital\s+frames?|monitors?|displays?|screens?|calendars?|projectors?|speakers?|headphones?|earbuds?|drones?|cameras?|laptops?|tablets?|phones?|chargers?|adapters?|hubs?|docks?|cables?|stands?|accessories|electronics|technology|technologies|tech|official|store|shop|inc\.?|ltd\.?|llc\.?|co\.?|corp\.?)$/iu;

const GENERIC_ROOT_STOPWORDS = new Set([
  'smart',
  'digital',
  'portable',
  'wireless',
  'mini',
  'ultra',
  'super',
  'mega',
  'micro',
  'nano',
  'pro',
  'max',
  'plus',
  'lite',
  'home',
  'family',
  'office',
  'gaming',
  'travel',
  'studio',
  'cloud',
  'open',
  'free',
  'best',
  'top',
  'new',
  'real',
  'true',
  'pure',
  'easy',
  'fast',
  'blue',
  'black',
  'white',
  'gold',
  'silver',
  'green',
  'red',
  'amazon',
  'google',
  'apple',
  'walmart',
  'target',
  'bestbuy',
  'photo',
  'picture',
  'wall',
  'desk',
  'touch',
  'screen',
  'frame',
  'monitor',
  'calendar',
]);

export function collectSubjectTerms(subject: TrackedSubject): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  const push = (raw: string) => {
    const cleaned = raw.replace(/\s+/g, ' ').trim();
    if (!cleaned) return;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    result.push(cleaned);
  };

  const pushWithVariants = (raw: string) => {
    const cleaned = raw.replace(/\s+/g, ' ').trim();
    if (!cleaned) return;
    push(cleaned);
    // Strip trailing parenthetical e.g. "ASUS (华硕)" or "Aura (Digital Photo Frame)" -> "ASUS" / "Aura"
    const parenStripped = cleaned
      .replace(/\s*[（(][^）)]{1,60}[）)]\s*$/u, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (parenStripped.length >= 2 && parenStripped !== cleaned) {
      push(parenStripped);
    }
    // Derive distinctive brand root from "<Brand> <Category>" e.g. "Aura Frames" -> "Aura", "Skylight Calendar" -> "Skylight"
    const base = parenStripped || cleaned;
    const withoutCat = base.replace(GENERIC_COMPETITOR_CATEGORY_SUFFIX_RE, '').trim();
    if (
      withoutCat &&
      withoutCat !== base &&
      withoutCat.length >= 4 &&
      !withoutCat.includes(' ') &&
      /^[a-z0-9][a-z0-9\-&']+$/i.test(withoutCat) &&
      !GENERIC_ROOT_STOPWORDS.has(withoutCat.toLowerCase())
    ) {
      push(withoutCat);
    }
  };

  pushWithVariants(subject.name);
  for (const alias of subject.aliases) pushWithVariants(alias);
  for (const dom of subject.domains) {
    const normalized = normalizeVisibilityDomain(dom);
    if (normalized) push(normalized);
  }
  return result;
}

const INTRO_GREETING_PREFIX =
  /^(?:好的|您好|你好|当然|没问题|明白|收到|这里|首先|Sure|Certainly|Of course|Hello|Hi)[，,：:\s]+/iu;

const DIRECT_RECOMMENDATION_PREFIX =
  /^(?:首选推荐|强烈推荐|优先推荐|最推荐|推荐选择|值得推荐|首先推荐|1[.、)）]|[-*•]\s+|top\s+pick|best\s+choice|we\s+recommend)/iu;

const EXPLICIT_CN_QUESTION_ECHO_PREFIX =
  /^(?:针对|关于|围绕|对于|就|结合|根据|按照|在回答|在解答)?\s*(?:您|你)(?:所|正在)?(?:询问|咨询|提问|提出|提到|提及|关注|想了解|关心|了解|问|搜索|检索)(?:的|到|关于)?/u;

const EXPLICIT_CN_QUESTION_SUFFIX =
  /^(?:针对|关于|围绕|对于|在回答|在解答|就)\s*.{1,120}?(?:这个问题|这一问题|该问题|的提问|的询问|的咨询|的问题|这个话题|该话题)$/u;

const QUOTED_CN_PROMPT_ECHO =
  /^(?:针对|关于|围绕|对于|在回答|在解答|在讨论|在评估|在分析|在对比|在了解|在选购|就)\s*[「『“"《][^」』”"》\r\n]{1,140}[」』”"》](?:\s*(?:这个问题|这一问题|该问题|这一需求|这类产品|这个方向|的话题|等方面|的提问|的询问|问题|时|而言|来说|来看|方面|上))?$/u;

const ENGLISH_QUESTION_ECHO =
  /^(?:Regarding|Concerning|About|Addressing|In response to|In answer to|With respect to|When it comes to|For)\s+(?:(?:your|the)\s+(?:question|query|prompt|request|inquiry)\b|["'“‘][^"'”’\r\n]{1,140}["'”’])|^(?:You(?:'re| are)?\s+asking\s+about|You\s+asked\s+about)\b/iu;

const PROMPT_FRAMING_PREPOSITION = /^(?:针对|关于|围绕|对于|就)\s*/u;

const ANAPHORIC_BRAND_CONTINUATION =
  /^(?:其|它|它们|该品牌|该产品|这款|这系列|本品牌|它家|它本身|它主要|it\b|its\b|they\b)/iu;

const COMPETITOR_LIST_LEAD_IN =
  /(?:几款|以下|市面|目前|热门|主流|常见|值得|高性价比|同类|替代).{0,16}(?:品牌|产品|方案|工具|选择|平台|厂商|推荐|清单|榜单|型号)|(?:以下|如下|为您)(?:整理|推荐|盘点|汇总|介绍|列举|对比)|主要包括|top\s+(?:brands|picks|options|choices|alternatives|tools)|here\s+are\s+(?:some\s+)?(?:top|popular|recommended)/iu;

const ATTRIBUTE_ONLY_LEAD_IN =
  /^(?:以下|主要|核心)?(?:优势|优点|特点|缺点|亮点|参数|规格|核心特性)/u;

const ATTRIBUTE_ONLY_LEAD_IN_ANYWHERE =
  /(?:主要|核心|以下)?(?:优势|优点|特点|缺点|亮点|参数|规格|核心特性|特性|性能表现|使用体验)(?:如下|包括|有|为)?|(?:main|key|core)\s+(?:pros|cons|features|advantages|highlights|specs|specifications|benefits)\b/iu;

const MULTI_OPTION_LIST_LEAD_IN =
  /(?:几款|多款|市面|目前|热门|主流|常见|值得|高性价比|同类|替代).{0,16}(?:品牌|产品|方案|工具|选择|平台|厂商|推荐|清单|榜单|型号)|(?:以下|如下|为您)(?:整理|推荐|盘点|汇总|列举|对比|是.{0,12}(?:品牌|产品|方案|推荐|榜单|选择|型号|工具))|推荐(?:如下|榜单|清单)|值得关注|热门选择|主流(?:品牌|方案|产品|选择)|(?:here\s+are|below\s+are|the\s+following)\s+(?:some\s+)?(?:the\s+)?(?:top|best|popular|recommended|leading|main|key)?\s*(?:picks|recommendations|options|brands|models|alternatives|choices|tools|solutions)|(?:top|best)\s+(?:picks|recommendations|options|brands|models|alternatives|choices|tools)|worth\s+considering|alternatives\s+to/iu;

const UNFRAMED_QUESTION_ECHO =
  /^(?:想了解|很多人问|很多用户|如果你在找|在选购|在对比|对比.{0,30}时|关于|针对)|^(?:if\s+you(?:'re|\s+are)|when\s+(?:choosing|comparing|evaluating|looking)|looking\s+for|wondering|comparing|for\s+those\s+looking)\b/iu;

const BRACKETED_METADATA_TAG = /\[[A-Z][A-Z0-9_-]{1,31}\]/g;

export function stripBracketedMetadataTags(raw: string): string {
  return raw.replace(BRACKETED_METADATA_TAG, ' ');
}

export function normalizeForEchoCompare(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[\s"'“”‘’「」『』《》【】()（）[\].,!?，。！？：:；;、~`*_#-]/gu, '');
}

function sharesPromptEcho(clauseBody: string, promptText?: string): boolean {
  if (!promptText) return false;
  const normClause = normalizeForEchoCompare(clauseBody);
  const normPrompt = normalizeForEchoCompare(stripBracketedMetadataTags(promptText));
  if (normClause.length < 3 || normPrompt.length < 3) return false;
  if (normPrompt.includes(normClause) || normClause.includes(normPrompt)) {
    return true;
  }
  const clauseGrams = new Set<string>();
  for (let i = 0; i < normClause.length - 1; i += 1) {
    clauseGrams.add(normClause.slice(i, i + 2));
  }
  let shared = 0;
  for (let i = 0; i < normPrompt.length - 1; i += 1) {
    if (clauseGrams.has(normPrompt.slice(i, i + 2))) shared += 1;
  }
  const minLen = Math.min(normClause.length, normPrompt.length) - 1;
  return minLen > 0 && shared / minLen >= 0.5;
}

function scanOpeningClauseEnd(
  text: string,
  start: number,
): { clauseEnd: number; delimiter: string; afterDelimiter: number } | null {
  const limit = Math.min(text.length, start + 240);
  let quoteClose: string | null = null;
  let quoteOpenedAt = -1;

  for (let i = start; i < limit; i += 1) {
    const ch = text[i] ?? '';
    if (quoteClose) {
      if (ch === quoteClose || i - quoteOpenedAt > 140) {
        quoteClose = null;
      }
      continue;
    }

    if (ch === '「') {
      quoteClose = '」';
      quoteOpenedAt = i;
      continue;
    }
    if (ch === '『') {
      quoteClose = '』';
      quoteOpenedAt = i;
      continue;
    }
    if (ch === '“') {
      quoteClose = '”';
      quoteOpenedAt = i;
      continue;
    }
    if (ch === '《') {
      quoteClose = '》';
      quoteOpenedAt = i;
      continue;
    }
    if (ch === '"') {
      quoteClose = '"';
      quoteOpenedAt = i;
      continue;
    }

    if (/[，,：:；;。！？.!?\r\n]/u.test(ch)) {
      let after = i + 1;
      while (after < text.length && /[，,：:；;。！？.!?\s]/u.test(text[after] ?? '')) {
        after += 1;
      }
      return { clauseEnd: i, delimiter: ch, afterDelimiter: after };
    }
  }
  return null;
}

function findPrimaryPreListOffset(text: string): number {
  const items = extractStructuredRecommendationItems(text);
  if (items.length < 2) return 0;

  const blocks = new Map<number, StructuredListItem[]>();
  for (const item of items) {
    const arr = blocks.get(item.blockId);
    if (arr) arr.push(item);
    else blocks.set(item.blockId, [item]);
  }

  const kindWeight: Record<StructuredListItemKind, number> = {
    ordered: 3,
    heading: 2,
    bullet: 1,
  };

  // If the answer already begins with a structured block (e.g. "## Top recommendations" or "1. ..."),
  // there is no pre-list question-echo intro — do not skip the first section to reach a later bullet block.
  for (const block of blocks.values()) {
    if (block.length >= 2 && (block[0]?.startOffset ?? Infinity) <= 4) {
      return 0;
    }
  }

  let bestBlock: StructuredListItem[] | null = null;
  for (const block of blocks.values()) {
    if (block.length < 2) continue;
    const first = block[0];
    if (!first || first.startOffset <= 0 || first.startOffset > 360) continue;
    if (!bestBlock) {
      bestBlock = block;
      continue;
    }
    const prevFirst = bestBlock[0];
    if (!prevFirst) continue;
    const wNew = kindWeight[first.kind];
    const wOld = kindWeight[prevFirst.kind];
    if (wNew > wOld || (wNew === wOld && first.startOffset < prevFirst.startOffset)) {
      bestBlock = block;
    }
  }

  return bestBlock?.[0]?.startOffset ?? 0;
}

/**
 * 识别回答开头的“提问复述/导语”结束偏移量（返回 0 表示无此类导语）。
 * 用于排除诸如「针对您询问的 Anker 氮化镓充电器推荐，以下为您整理热门品牌：」或无前缀列表导语中的品牌词复述，
 * 避免正文仅推荐竞品时误判本品牌命中且顺位 #1。
 */
export function findQuestionEchoIntroEnd(text: string, promptText?: string): number {
  if (typeof text !== 'string' || !text.trim()) return 0;

  const leadingWs = text.match(/^\s*/)?.[0].length ?? 0;
  const candidateStarts = [leadingWs];
  const greetingMatch = text.slice(leadingWs, leadingWs + 80).match(INTRO_GREETING_PREFIX);
  if (greetingMatch?.[0]) {
    candidateStarts.push(leadingWs + greetingMatch[0].length);
  }

  for (const start of candidateStarts) {
    if (start >= text.length) continue;
    const scanned = scanOpeningClauseEnd(text, start);
    if (!scanned) continue;

    const clause = text.slice(start, scanned.clauseEnd).trim();
    if (!clause || clause.length > 200) continue;
    if (DIRECT_RECOMMENDATION_PREFIX.test(clause)) return 0;

    const nextRest = text.slice(scanned.afterDelimiter, scanned.afterDelimiter + 300);
    const nextSentence = nextRest.split(/[。！？.!?\r\n]/u, 1)[0]?.trim() ?? '';
    const isCommaDelimiter = scanned.delimiter === '，' || scanned.delimiter === ',';

    const isExplicitEcho =
      EXPLICIT_CN_QUESTION_ECHO_PREFIX.test(clause) ||
      EXPLICIT_CN_QUESTION_SUFFIX.test(clause) ||
      QUOTED_CN_PROMPT_ECHO.test(clause) ||
      ENGLISH_QUESTION_ECHO.test(clause);

    if (isExplicitEcho) {
      if (
        isCommaDelimiter &&
        ANAPHORIC_BRAND_CONTINUATION.test(nextSentence) &&
        !COMPETITOR_LIST_LEAD_IN.test(nextSentence)
      ) {
        return 0;
      }
      return scanned.afterDelimiter;
    }

    if (PROMPT_FRAMING_PREPOSITION.test(clause)) {
      const clauseBody = clause.replace(PROMPT_FRAMING_PREPOSITION, '').trim();
      if (
        sharesPromptEcho(clauseBody, promptText) &&
        COMPETITOR_LIST_LEAD_IN.test(nextSentence) &&
        !ATTRIBUTE_ONLY_LEAD_IN.test(nextSentence) &&
        !ANAPHORIC_BRAND_CONTINUATION.test(nextSentence)
      ) {
        return scanned.afterDelimiter;
      }
    }
  }

  // Fallback: unframed CN/EN multi-option list lead-in before an ordered/heading/bullet recommendation block.
  const listStartOffset = findPrimaryPreListOffset(text);
  if (listStartOffset > 0 && listStartOffset <= 360) {
    const preList = text.slice(0, listStartOffset).trim().slice(0, 360);
    if (!preList) return 0;

    const preListNoGreeting = preList.replace(INTRO_GREETING_PREFIX, '').trim();
    const preListWithoutColon = preListNoGreeting.replace(/[：:]\s*$/, '').trim();
    const finalClauseParts = preListWithoutColon
      .split(/[，,。！？.!?;；]/u)
      .map((part) => part.trim())
      .filter(Boolean);
    const finalClause = finalClauseParts[finalClauseParts.length - 1] ?? preListWithoutColon;
    const finalClauseIsMultiOption =
      MULTI_OPTION_LIST_LEAD_IN.test(finalClause) || COMPETITOR_LIST_LEAD_IN.test(finalClause);

    // If the clause immediately introducing the list describes attributes/pros of the subject
    // itself (e.g. "其主要特点如下：" or "Its main pros are:"), never suppress the intro as an echo
    // even if an earlier descriptive clause contained "热门产品" or "best options".
    if (
      !finalClauseIsMultiOption &&
      (ATTRIBUTE_ONLY_LEAD_IN_ANYWHERE.test(finalClause) ||
        (finalClauseParts.length >= 2 && ANAPHORIC_BRAND_CONTINUATION.test(finalClause)))
    ) {
      return 0;
    }

    const isMultiOptionLeadIn =
      MULTI_OPTION_LIST_LEAD_IN.test(preList) || COMPETITOR_LIST_LEAD_IN.test(preList);

    if (DIRECT_RECOMMENDATION_PREFIX.test(preListNoGreeting) && !isMultiOptionLeadIn) {
      return 0;
    }
    if (ATTRIBUTE_ONLY_LEAD_IN_ANYWHERE.test(preList) && !isMultiOptionLeadIn) {
      return 0;
    }

    const firstClause = scanOpeningClauseEnd(preList, 0);
    if (firstClause && !isMultiOptionLeadIn) {
      const followUp = preList.slice(firstClause.afterDelimiter).trim();
      if (ANAPHORIC_BRAND_CONTINUATION.test(followUp)) {
        return 0;
      }
    }

    if (isMultiOptionLeadIn) {
      return listStartOffset;
    }

    const endsWithColon = /[：:]$/.test(preList);
    if (
      endsWithColon &&
      (sharesPromptEcho(preListNoGreeting, promptText) ||
        UNFRAMED_QUESTION_ECHO.test(preListNoGreeting))
    ) {
      return listStartOffset;
    }
  }

  return 0;
}

const REF_ANCHOR_PROMPT_INTENT_RE =
  /\b(?:alternatives?|instead\s+of|replace|replacement|without\s+(?:a\s+)?(?:monthly\s+)?subscription|ditch|switch\s+from)\b|替代|平替|取代/iu;

const REF_ANCHOR_EN_BEFORE_RE =
  /\b(?:alternatives?|replacement|substitute)\s+(?:to|for)(?:\s+the)?$/i;

const REF_ANCHOR_EN_ACTION_BEFORE_RE =
  /\b(?:replacing|replaces|replace|instead\s+of|rather\s+than|unlike|ditch(?:ing)?|switch(?:ing)?\s+from|moving\s+(?:away\s+)?from|migrating\s+from|without\s+paying\s+for|skip(?:ping)?)(?:\s+the)?$/i;

const REF_ANCHOR_EN_SIMILAR_BEFORE_RE = /\b(?:similar\s+to|like)(?:\s+the)?$/i;

const REF_ANCHOR_EN_AFTER_RE = /^(?:['’]s)?\s+(?:alternatives?|replacements?|substitutes?)\b/i;

const REF_ANCHOR_EN_PAYWALL_AFTER_RE =
  /^(?:['’]s)?\s+(?:subscription|monthly\s+fee|paywall|membership)\b/i;

const REF_ANCHOR_EN_PAYWALL_BEFORE_RE =
  /\b(?:avoid(?:ing)?|without|no|skip(?:ping)?|unlike|than)\b/i;

const REF_ANCHOR_CN_BEFORE_RE = /(?:替代|平替|取代|替换|不同于|区别于|告别|放弃)$/u;

const REF_ANCHOR_CN_AFTER_RE = /^\s*(?:的?平替|的?替代(?:品|方案)?|同款平替)/u;

/**
 * 判断正文某处品牌/竞品命中是否仅作为「被替代锚点 / 提问参照物」（如 `alternative to X`、`X alternative`、`替代 X`），
 * 此时并非真正推荐或评价该品牌，应从有效推荐提及与顺位中排除（#455）。
 * 注意：`vs` / `versus` / `对比` 属于主动对比评测，不被视作参照锚点。
 */
export function isReferenceOnlyMentionContext(
  text: string,
  matchStart: number,
  matchEnd: number,
  promptText?: string,
): boolean {
  if (!text || matchStart < 0 || matchEnd <= matchStart) return false;

  const windowStart = Math.max(0, matchStart - 100);
  const windowEnd = Math.min(text.length, matchEnd + 100);
  let before = text.slice(windowStart, matchStart);
  let after = text.slice(matchEnd, windowEnd);

  const lastDelim = Math.max(
    before.lastIndexOf('.'),
    before.lastIndexOf('!'),
    before.lastIndexOf('?'),
    before.lastIndexOf('。'),
    before.lastIndexOf('！'),
    before.lastIndexOf('？'),
    before.lastIndexOf('\n'),
  );
  if (lastDelim >= 0) {
    before = before.slice(lastDelim + 1);
  }

  const nextDelimMatch = /[。！？.!?\r\n]/.exec(after);
  if (nextDelimMatch && typeof nextDelimMatch.index === 'number') {
    after = after.slice(0, nextDelimMatch.index);
  }

  const trimmedBefore = before.trimEnd();
  if (
    REF_ANCHOR_EN_BEFORE_RE.test(trimmedBefore) ||
    REF_ANCHOR_EN_ACTION_BEFORE_RE.test(trimmedBefore) ||
    REF_ANCHOR_CN_BEFORE_RE.test(trimmedBefore)
  ) {
    return true;
  }

  if (
    promptText &&
    REF_ANCHOR_PROMPT_INTENT_RE.test(promptText) &&
    REF_ANCHOR_EN_SIMILAR_BEFORE_RE.test(trimmedBefore)
  ) {
    return true;
  }

  if (REF_ANCHOR_EN_AFTER_RE.test(after) || REF_ANCHOR_CN_AFTER_RE.test(after)) {
    return true;
  }

  if (
    REF_ANCHOR_EN_PAYWALL_AFTER_RE.test(after) &&
    REF_ANCHOR_EN_PAYWALL_BEFORE_RE.test(trimmedBefore)
  ) {
    return true;
  }

  return false;
}

/**
 * 查找品牌/竞品在回答正文中的全部字符偏移（升序去重）。
 * 默认跳过开头“提问复述/导语”区域及仅作“被替代参照物”的提及；若正文未直接出现词条但 citedUrls 命中其域名，返回 [text.length + citationIndex] 作为兜底位置。
 */
export function findSubjectMentionOffsets(
  text: string,
  subject: { name: string; aliases: readonly string[]; domains: readonly string[] },
  citedUrls?: readonly string[],
  options?: SubjectMentionOptions,
): number[] {
  const safeText = typeof text === 'string' ? text : '';
  const terms = collectSubjectTerms(subject);
  const offsetSet = new Set<number>();
  const introEnd =
    options?.excludeQuestionEchoIntro === false
      ? 0
      : findQuestionEchoIntroEnd(safeText, options?.promptText);
  const excludeRefs = options?.excludeReferenceAnchors !== false;

  if (safeText.length > 0) {
    for (const term of terms) {
      const pattern = wholeWordPattern(term);
      for (const match of safeText.matchAll(pattern)) {
        if (typeof match.index !== 'number' || match.index < introEnd) continue;
        if (
          excludeRefs &&
          isReferenceOnlyMentionContext(
            safeText,
            match.index,
            match.index + match[0].length,
            options?.promptText,
          )
        ) {
          continue;
        }
        offsetSet.add(match.index);
      }
    }
  }

  if (offsetSet.size > 0) {
    return [...offsetSet].sort((a, b) => a - b);
  }

  if (citedUrls && citedUrls.length > 0 && subject.domains.length > 0) {
    for (let idx = 0; idx < citedUrls.length; idx += 1) {
      const url = citedUrls[idx] ?? '';
      if (subject.domains.some((dom) => matchesDomain(url, dom))) {
        return [safeText.length + idx];
      }
    }
  }

  return [];
}

const EVIDENCE_VERDICT_SIGNAL_RE =
  /综合最优选|最优选|首选推荐|第一推荐|强烈推荐|优先推荐|最终(?:结论|推荐|建议)|选购结论|相对劣势|明显劣势|处于劣势|并不推荐|暂不推荐|不推荐|慎选|不建议|未必值得|top\s+pick|best\s+overall|overall\s+winner|highly\s+recommended|verdict|conclusion|disadvantage|inferior|not\s+recommended/iu;

export const MARKDOWN_TABLE_ROW_RE = /^\s*\|.+\|\s*$/;

/**
 * 提取包含实体提及的原文证据片段（按段落/句子切分并裁剪窗口）。
 * 当同一实体在正文与总结中出现超过 maxPassages 次时，优先保留包含结论/推荐/对比评语的非表格段落，
 * 防止价格对比表前排提及挤掉文末最终选购结论。
 */
export function extractEvidencePassages(
  text: string,
  subject: { name: string; aliases: readonly string[]; domains: readonly string[] },
  maxPassages = 3,
  options?: SubjectMentionOptions,
): string[] {
  if (!text || !text.trim() || maxPassages <= 0) return [];
  const offsets = findSubjectMentionOffsets(text, subject, undefined, options);
  if (offsets.length === 0) return [];

  const introEnd =
    options?.excludeQuestionEchoIntro === false
      ? 0
      : findQuestionEchoIntroEnd(text, options?.promptText);
  const segments = splitSentenceSpans(text);
  const candidates: Array<{ text: string; order: number; score: number }> = [];
  const seen = new Set<string>();

  // Sample offsets safely (up to 32 total, always including head and tail) in O(N) time
  const sampledOffsets =
    offsets.length <= 32
      ? offsets
      : [...offsets.slice(0, 16), ...offsets.slice(offsets.length - 16)];

  for (let idx = 0; idx < sampledOffsets.length; idx += 1) {
    const offset = sampledOffsets[idx]!;
    const hitIdx = segments.findIndex((seg) => offset >= seg.start && offset < seg.end);
    let rawSnippet = '';
    if (hitIdx >= 0) {
      const current = segments[hitIdx];
      if (current) {
        const trimOffset =
          introEnd > current.start && introEnd < current.end ? introEnd - current.start : 0;
        rawSnippet = current.text.slice(trimOffset).trim();
        if (rawSnippet.length < 24 && segments[hitIdx + 1]) {
          rawSnippet = `${rawSnippet} ${segments[hitIdx + 1]?.text.trim() ?? ''}`.trim();
        }
      }
    }
    if (!rawSnippet || rawSnippet.length > 240) {
      const winStart = Math.max(introEnd, offset - 60);
      const winEnd = Math.min(text.length, offset + 140);
      const prefix = winStart > introEnd ? '…' : '';
      const suffix = winEnd < text.length ? '…' : '';
      rawSnippet = `${prefix}${text.slice(winStart, winEnd).replace(/\s+/g, ' ').trim()}${suffix}`;
    } else {
      rawSnippet = rawSnippet.replace(/\s+/g, ' ').trim();
    }

    if (rawSnippet && !seen.has(rawSnippet)) {
      seen.add(rawSnippet);
      const isTableRow = MARKDOWN_TABLE_ROW_RE.test(rawSnippet);
      const hasVerdictCue = EVIDENCE_VERDICT_SIGNAL_RE.test(rawSnippet);
      const isLast = idx === sampledOffsets.length - 1;
      let score = isTableRow ? 0 : 2;
      if (hasVerdictCue) score += 4;
      if (isLast && !isTableRow) score += 1;
      candidates.push({ text: rawSnippet, order: candidates.length, score });
    }
  }

  if (candidates.length <= maxPassages) {
    return candidates.map((item) => item.text);
  }

  // Always prefer verdict/non-table passages while preserving chronological document order
  const picked = [...candidates]
    .sort((left, right) => right.score - left.score || left.order - right.order)
    .slice(0, maxPassages)
    .sort((left, right) => left.order - right.order);

  return picked.map((item) => item.text);
}

export function splitSentenceSpans(
  text: string,
): Array<{ start: number; end: number; text: string }> {
  const spans: Array<{ start: number; end: number; text: string }> = [];
  const boundary = /[^。！？.!?\r\n]+[。！？.!?]?/gu;
  for (const match of text.matchAll(boundary)) {
    const start = match.index ?? 0;
    const chunk = match[0];
    if (chunk.trim().length > 0) {
      spans.push({ start, end: start + chunk.length, text: chunk });
    }
  }
  return spans;
}
