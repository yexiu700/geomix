import { z } from 'zod';
import { FAKE_MARK } from './adapters';
import {
  HUMANIZE_PRESETS,
  stripModelResidue,
  type AiTasteReport,
  type FactPreservationResult,
  type HumanizePreset,
} from './ai-taste';
import { BRAND_ID_PATTERN, GEO_MARKETS, normalizeBrandDomain, type GeoMarket } from './brands';
import type { GeoComplianceFlag } from './compliance';
import {
  SUPPORTED_LOCALE_CODES,
  getLocaleMeta,
  normalizeLatinFullwidthPunctuation,
  resolveEffectiveLocale,
  type SupportedLocale,
} from './locales';
import type { TaskStatusName } from './task-status';

/**
 * GeoMix 2.0 GEO 靶向写作台契约（Issue #326 / #331）。
 * 定义 4 大 GEO 配方、双市场目标阵地形态、SSE 流式写作协议、行内改写、2–20 篇批量队列、
 * 高级偏好，以及从 writing-tasks.ts 抽取复用的 Markdown→HTML 与正文后处理纯函数。
 */

export const GEO_RECIPES = [
  'AUTHORITY_GUIDE',
  'COMPARISON_MATRIX',
  'OBJECTION_FAQ',
  'CITATION_COUNTER',
] as const;
export type GeoRecipe = (typeof GEO_RECIPES)[number];

export const GEO_RECIPE_LABELS: Record<GeoRecipe, string> = {
  AUTHORITY_GUIDE: '权威选购指南',
  COMPARISON_MATRIX: '竞品公平对照评测',
  OBJECTION_FAQ: '痛点澄清与实测答疑',
  CITATION_COUNTER: '高引用信源超越稿',
};

export const GEO_TARGET_FORMATS = [
  'CN_DEEP_REVIEW',
  'CN_COMMUNITY_QA',
  'GLOBAL_AUTHORITY_GUIDE',
  'GLOBAL_COMMUNITY_DISCUSSION',
] as const;
export type GeoTargetFormat = (typeof GEO_TARGET_FORMATS)[number];

export const GEO_TARGET_FORMAT_LABELS: Record<GeoTargetFormat, string> = {
  CN_DEEP_REVIEW: '深度评测长文（头条/公众号/值得买）',
  CN_COMMUNITY_QA: '社区问答实测版（知乎/小红书）',
  GLOBAL_AUTHORITY_GUIDE: '独立站权威长文（含 Schema）',
  GLOBAL_COMMUNITY_DISCUSSION: '社区客观讨论版（Reddit/Quora 反硬广口吻）',
};

export function targetFormatsForMarket(market: GeoMarket): readonly GeoTargetFormat[] {
  return market === 'GLOBAL'
    ? (['GLOBAL_AUTHORITY_GUIDE', 'GLOBAL_COMMUNITY_DISCUSSION'] as const)
    : (['CN_DEEP_REVIEW', 'CN_COMMUNITY_QA'] as const);
}

export function defaultTargetFormatForMarket(market: GeoMarket): GeoTargetFormat {
  return market === 'GLOBAL' ? 'GLOBAL_AUTHORITY_GUIDE' : 'CN_DEEP_REVIEW';
}

export const GEO_WORD_COUNT_MIN = 400;
export const GEO_WORD_COUNT_MAX = 4000;

export const GEO_LENGTH_PRESETS = ['CONCISE', 'STANDARD', 'DEEP'] as const;
export type GeoLengthPreset = (typeof GEO_LENGTH_PRESETS)[number];

export const GEO_LENGTH_PRESET_LABELS: Record<GeoLengthPreset, string> = {
  CONCISE: '精炼',
  STANDARD: '标准',
  DEEP: '深度',
};

export type GeoWordCountUnit = 'words' | 'chars';

export type GeoWordCountTargetSpec = {
  target: number;
  min: number;
  max: number;
  unit: GeoWordCountUnit;
  preset: GeoLengthPreset;
};

type WordCountRange = { target: number; min: number; max: number };

const COMMUNITY_WORD_COUNTS: Record<GeoWordCountUnit, Record<GeoLengthPreset, WordCountRange>> = {
  words: {
    CONCISE: { target: 450, min: 400, max: 550 },
    STANDARD: { target: 550, min: 450, max: 700 },
    DEEP: { target: 750, min: 650, max: 900 },
  },
  chars: {
    CONCISE: { target: 700, min: 600, max: 800 },
    STANDARD: { target: 850, min: 700, max: 1000 },
    DEEP: { target: 1200, min: 1000, max: 1400 },
  },
};

const LONG_FORM_WORD_COUNTS: Record<
  GeoRecipe,
  Record<GeoWordCountUnit, Record<GeoLengthPreset, WordCountRange>>
> = {
  AUTHORITY_GUIDE: {
    words: {
      CONCISE: { target: 850, min: 750, max: 1000 },
      STANDARD: { target: 1500, min: 1400, max: 1800 },
      DEEP: { target: 1800, min: 1600, max: 2100 },
    },
    chars: {
      CONCISE: { target: 1300, min: 1100, max: 1500 },
      STANDARD: { target: 2400, min: 2200, max: 2800 },
      DEEP: { target: 2800, min: 2500, max: 3200 },
    },
  },
  CITATION_COUNTER: {
    words: {
      CONCISE: { target: 850, min: 750, max: 1000 },
      STANDARD: { target: 1500, min: 1400, max: 1800 },
      DEEP: { target: 1800, min: 1600, max: 2100 },
    },
    chars: {
      CONCISE: { target: 1300, min: 1100, max: 1500 },
      STANDARD: { target: 2400, min: 2200, max: 2800 },
      DEEP: { target: 2800, min: 2500, max: 3200 },
    },
  },
  COMPARISON_MATRIX: {
    words: {
      CONCISE: { target: 850, min: 750, max: 1000 },
      STANDARD: { target: 1350, min: 1200, max: 1500 },
      DEEP: { target: 1800, min: 1600, max: 2100 },
    },
    chars: {
      CONCISE: { target: 1300, min: 1100, max: 1500 },
      STANDARD: { target: 2100, min: 1800, max: 2400 },
      DEEP: { target: 2800, min: 2500, max: 3200 },
    },
  },
  OBJECTION_FAQ: {
    words: {
      CONCISE: { target: 850, min: 750, max: 950 },
      STANDARD: { target: 1000, min: 900, max: 1200 },
      DEEP: { target: 1450, min: 1300, max: 1700 },
    },
    chars: {
      CONCISE: { target: 1300, min: 1100, max: 1450 },
      STANDARD: { target: 1600, min: 1400, max: 1800 },
      DEEP: { target: 2300, min: 2000, max: 2600 },
    },
  },
};

export function isCommunityTargetFormat(targetFormat: GeoTargetFormat): boolean {
  return targetFormat === 'CN_COMMUNITY_QA' || targetFormat === 'GLOBAL_COMMUNITY_DISCUSSION';
}

/**
 * 解析目标写作语种对应的篇幅计量单位（Issue #512）：
 * - 拉丁语系（en-US / en-GB / de-DE / es-ES / fr-FR）按 words（词）计数；
 * - 中文及日文 CJK 语系（zh-CN / ja-JP）按 chars（字）计数。
 */
export function resolveWordCountUnit(
  locale?: SupportedLocale | string | null,
  targetFormat?: GeoTargetFormat,
): GeoWordCountUnit {
  const fallbackMarket: GeoMarket = targetFormat?.startsWith('CN_') ? 'CN' : 'GLOBAL';
  const effectiveLocale = resolveEffectiveLocale(locale, fallbackMarket);
  return getLocaleMeta(effectiveLocale).scriptFamily === 'LATIN' ? 'words' : 'chars';
}

/**
 * 按「阵地（targetFormat）× 文体（recipe）× 语种（locale）× 档位（preset）」解析推荐篇幅与区间（Issue #512）。
 */
export function resolveWordCountTargetSpec(
  targetFormat: GeoTargetFormat,
  recipe: GeoRecipe,
  locale?: SupportedLocale | string | null,
  preset: GeoLengthPreset = 'STANDARD',
): GeoWordCountTargetSpec {
  const unit = resolveWordCountUnit(locale, targetFormat);
  const range = isCommunityTargetFormat(targetFormat)
    ? COMMUNITY_WORD_COUNTS[unit][preset]
    : LONG_FORM_WORD_COUNTS[recipe][unit][preset];
  return {
    ...range,
    unit,
    preset,
  };
}

export function resolveDefaultWordCountTarget(
  targetFormat: GeoTargetFormat,
  recipe: GeoRecipe,
  locale?: SupportedLocale | string | null,
  preset: GeoLengthPreset = 'STANDARD',
): number {
  return resolveWordCountTargetSpec(targetFormat, recipe, locale, preset).target;
}

export function formatWordCountEstimate(target: number, unit: GeoWordCountUnit): string {
  const formatted = target.toLocaleString('en-US');
  return unit === 'chars' ? `约 ${formatted} 字` : `约 ${formatted} 词`;
}

/**
 * 根据目标篇幅与语种估算 LLM 生成请求的 maxTokens 上限（3500–8192），
 * 避免「标准 / 深度」长文在文末 FAQ 处因默认 3500 tokens 上限被截断（Issue #512）。
 */
export function resolveGeoWriteMaxTokens(
  wordCountTarget: number,
  locale?: SupportedLocale | string | null,
): number {
  const unit = resolveWordCountUnit(locale);
  const safeTarget = Number.isFinite(wordCountTarget)
    ? Math.max(GEO_WORD_COUNT_MIN, Math.min(GEO_WORD_COUNT_MAX, Math.round(wordCountTarget)))
    : 1500;
  const multiplier = unit === 'chars' ? 2.0 : 2.3;
  const estimated = Math.ceil(safeTarget * multiplier) + 1000;
  return Math.max(3500, Math.min(8192, estimated));
}

export const GEO_ARTICLE_STATUSES = ['DRAFT', 'READY', 'PUBLISHED'] as const;
export type GeoArticleStatus = (typeof GEO_ARTICLE_STATUSES)[number];

export const GEO_ARTICLE_STATUS_LABELS: Record<GeoArticleStatus, string> = {
  DRAFT: '草稿',
  READY: '可发布',
  PUBLISHED: '已发布',
};

export const GEO_ARTICLE_PUBLISH_FILTERS = [
  'ALL',
  'UNPUBLISHED',
  'PUBLISHED',
  'CRAWL_ALERT',
] as const;
export type GeoArticlePublishFilter = (typeof GEO_ARTICLE_PUBLISH_FILTERS)[number];

export const GEO_REWRITE_ACTIONS = [
  'DE_AD',
  'TO_TABLE',
  'ADD_EVIDENCE',
  'CONCISE_ANSWER',
  'HUMANIZE',
] as const;
export type GeoRewriteAction = (typeof GEO_REWRITE_ACTIONS)[number];

export const GEO_REWRITE_ACTION_LABELS: Record<GeoRewriteAction, string> = {
  DE_AD: '更客观去广告味',
  TO_TABLE: '转为对比表格',
  ADD_EVIDENCE: '补充数据论据',
  CONCISE_ANSWER: '精简直答',
  HUMANIZE: '去AI味拟人化',
};

export const GEO_BATCH_MIN = 2 as const;
export const GEO_BATCH_MAX = 20 as const;
export const GEO_WRITE_DEFAULT_UNIT_POINTS = 10 as const;
export const GEO_TITLE_MIN = 10 as const;
export const GEO_TITLE_MAX = 96 as const;

export type PromptAssemblyMessage = {
  role: 'system' | 'user';
  content: string;
};

// ==================== 标题清洗与 Markdown→HTML 后处理（从 writing-tasks.ts 抽取） ====================

const KB_PROMPT_WRAPPER_LINE_PATTERNS = [
  /^【企业背景资料】\s*$/,
  /^【资料片段\s*\d+】\s*$/,
  /^只能使用以下事实，不得编造参数、资质或案例[:：]?\s*$/,
  /^——\s*企业事实（只能使用以下内容，不得超范围编造）\s*——\s*$/,
  /^——\s*本篇写作参数\s*——\s*$/,
  /^——\s*输出要求\s*——\s*$/,
  /^企业主体[:：]\s*.*$/,
];

const KB_OPEN_TO_CLOSE: Record<string, string> = {
  '(': ')',
  '（': '）',
  '【': '】',
  '「': '」',
  '《': '》',
};
const KB_CLOSE_SET = new Set(Object.values(KB_OPEN_TO_CLOSE));

const TITLE_COMPOUND_WORDS = new Set([
  '指南',
  '攻略',
  '解析',
  '解读',
  '评测',
  '测评',
  '对比',
  '建议',
  '方案',
  '要点',
  '清单',
  '步骤',
  '方法',
  '技巧',
  '标准',
  '边界',
  '事项',
  '实操',
  '避坑',
  '选型',
  '选购',
  '科普',
  '介绍',
  '说明',
  '推荐',
  '总结',
  '手册',
  '教程',
  '分析',
  '策略',
  '维度',
  '区别',
  '优势',
  '原理',
  '参数',
  '配置',
  '表现',
  '体验',
  '场景',
  '品牌',
  '产品',
  '服务',
  '支持',
  '快充',
  '充电',
  '实用',
  '问题',
  '注意',
  '常见',
  '核心',
  '评估',
  '参考',
  '方式',
  '选择',
  '使用',
  '落地',
  '执行',
  '核对',
  '梳理',
]);

function isAsciiWordChar(ch: string | undefined): boolean {
  return Boolean(ch && /[A-Za-z0-9]/.test(ch));
}

function isPartOfAsciiToken(chars: readonly string[], index: number): boolean {
  const ch = chars[index];
  if (!ch) return false;
  if (isAsciiWordChar(ch)) return true;
  if (ch === '.' || ch === '_' || ch === '-') {
    return isAsciiWordChar(chars[index - 1]) && isAsciiWordChar(chars[index + 1]);
  }
  if (ch === ':') {
    return /\d/.test(chars[index - 1] ?? '') && /\d/.test(chars[index + 1] ?? '');
  }
  return false;
}

export function trimTitleAtCleanBoundary(
  raw: string,
  maxLen: number = GEO_TITLE_MAX,
  minLen: number = GEO_TITLE_MIN,
): string {
  const trimmed = raw.trim();
  const chars = Array.from(trimmed);
  if (chars.length <= maxLen) {
    return trimmed;
  }

  const minBreak = Math.max(4, Math.min(minLen, Math.floor(maxLen * 0.55)));
  let end = maxLen;

  if (isPartOfAsciiToken(chars, end - 1) && isPartOfAsciiToken(chars, end)) {
    let backed = end;
    while (backed > minBreak && isPartOfAsciiToken(chars, backed - 1)) {
      backed -= 1;
    }
    if (backed >= minBreak && (backed === 0 || !isPartOfAsciiToken(chars, backed - 1))) {
      end = backed;
    }
  }

  const sentenceMinBreak = Math.max(minBreak, Math.floor(maxLen * 0.7));
  const clauseMinBreak = Math.max(minBreak, Math.floor(maxLen * 0.78));
  let punctBreak: number | null = null;
  for (let i = Math.min(end, chars.length); i >= sentenceMinBreak; i -= 1) {
    const ch = chars[i - 1];
    if (!ch) continue;
    if (/[。！？]/.test(ch)) {
      punctBreak = i;
      break;
    }
    if (i >= clauseMinBreak && /[；;：:，,、|｜—]/.test(ch) && !isPartOfAsciiToken(chars, i - 1)) {
      punctBreak = i - 1;
      break;
    }
  }
  if (punctBreak !== null) {
    end = punctBreak;
  }

  while (end > minBreak && end < chars.length) {
    const prev = chars[end - 1] ?? '';
    const next = chars[end] ?? '';
    if (TITLE_COMPOUND_WORDS.has(`${prev}${next}`)) {
      end -= 1;
      continue;
    }
    const fourCharWindow = chars
      .slice(Math.max(0, end - 3), Math.min(chars.length, end + 3))
      .join('');
    if (
      (prev === '注' && next === '意') ||
      (fourCharWindow.includes('注意事项') &&
        ((chars[end - 2] === '注' && prev === '意' && next === '事') ||
          (prev === '事' && next === '项')))
    ) {
      end -= 1;
      continue;
    }
    break;
  }

  const openIdx: number[] = [];
  for (let i = 0; i < end; i += 1) {
    const ch = chars[i]!;
    if (KB_OPEN_TO_CLOSE[ch]) {
      openIdx.push(i);
    } else if (KB_CLOSE_SET.has(ch) && openIdx.length > 0) {
      openIdx.pop();
    }
  }
  if (openIdx.length > 0 && openIdx[0]! >= 4) {
    end = openIdx[0]!;
  }

  const candidate = chars
    .slice(0, end)
    .join('')
    .replace(/[，,、：:；;—\-\s的与和及并或]+$/u, '')
    .trim();

  if (candidate.length > 0) {
    return candidate;
  }
  return chars.slice(0, maxLen).join('').trim();
}

/** 清理模型产出的单行标题：去引号/书名号/换行，在完整词组或标点边界处收敛至 minLen..maxLen。 */
export function cleanTitleText(
  raw: string,
  fallbackQuestion: string,
  minLen: number = GEO_TITLE_MIN,
  maxLen: number = GEO_TITLE_MAX,
): string {
  const firstLine =
    raw
      .split(/\r\n?|\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? '';
  let cleaned = firstLine
    .replace(/^#+\s*/, '')
    .replace(/^(标题\s*[:：]\s*)/i, '')
    .replace(/["'“”‘’《》〈〉【】「」『』`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (Array.from(cleaned).length > maxLen) {
    cleaned = trimTitleAtCleanBoundary(cleaned, maxLen, minLen);
  }
  if (Array.from(cleaned).length === 0) {
    const fb = fallbackQuestion.replace(/["'“”‘’《》【】]/g, '').trim();
    return trimTitleAtCleanBoundary(fb, maxLen, minLen);
  }
  if (Array.from(cleaned).length < Math.min(6, minLen)) {
    const fb = fallbackQuestion.replace(/["'“”‘’《》【】]/g, '').trim();
    if (fb.length > cleaned.length) {
      return trimTitleAtCleanBoundary(fb, maxLen, minLen);
    }
  }
  return cleaned;
}

const PLEASANTRY_LINE =
  /^(好的|当然|没问题|收到|以下为您|以下是|下面为您|为您整理|这是一篇|根据您的要求)[^\n]*\n+/u;
const LEADING_H1 = /^#\s+[^\n]+\n+/u;
const MOBILE_PATTERN = /(?<!\d)1[3-9]\d{9}(?!\d)/g;
const LANDLINE_PATTERN = /(?<!\d)0\d{2,3}-\d{7,8}(?!\d)/g;
const WECHAT_PATTERN = /(?:微信号?|WeChat|wechat|VX|vx)\s*[:：]?\s*[A-Za-z][A-Za-z0-9_-]{4,23}/g;
const URL_PATTERN = /https?:\/\/[^\s)>"'】）]+/gi;

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isSafeMarkdownUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || /[\u0000-\u001f\u007f\s"'<>]/.test(trimmed)) return false;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//') && !trimmed.startsWith('/\\')) {
    return true;
  }
  if (/^https?:\/\//i.test(trimmed)) return true;
  return false;
}

function renderEmphasisOnEscaped(escaped: string): string {
  return escaped
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>');
}

function parseInlineMarkdownTarget(
  rawDest: string,
): { kind: 'safe'; url: string } | { kind: 'unsafe' } | { kind: 'literal' } {
  const trimmed = rawDest.trim();
  if (!trimmed) return { kind: 'literal' };

  // Angle-bracket destination: <url> optionally followed by quoted title
  if (trimmed.startsWith('<')) {
    const closeAngle = trimmed.indexOf('>');
    if (closeAngle < 0) return { kind: 'literal' };
    const innerUrl = trimmed.slice(1, closeAngle).trim();
    const trailing = trimmed.slice(closeAngle + 1).trim();
    if (trailing && !/^(?:"[^"\r\n]*"|'[^'\r\n]*')$/.test(trailing)) {
      return { kind: 'literal' };
    }
    return isSafeMarkdownUrl(innerUrl) ? { kind: 'safe', url: innerUrl } : { kind: 'unsafe' };
  }

  // No whitespace inside destination: direct URL token
  if (!/\s/.test(trimmed)) {
    return isSafeMarkdownUrl(trimmed) ? { kind: 'safe', url: trimmed } : { kind: 'unsafe' };
  }

  // Optional quoted title after URL: url "title" or url 'title'
  const titled = /^([^\s]+)[ \t]+(?:"[^"\r\n]*"|'[^'\r\n]*')$/.exec(trimmed);
  if (titled) {
    const urlPart = titled[1] ?? '';
    return isSafeMarkdownUrl(urlPart) ? { kind: 'safe', url: urlPart } : { kind: 'unsafe' };
  }

  // Explicit unsafe scheme with embedded spaces/control chars (e.g. javascript:alert("hi there"))
  const compact = trimmed.replace(/[\u0000-\u0020\u007f]+/g, '').toLowerCase();
  if (
    compact.startsWith('javascript:') ||
    compact.startsWith('vbscript:') ||
    compact.startsWith('data:')
  ) {
    return { kind: 'unsafe' };
  }

  return { kind: 'literal' };
}

function renderNonCodeInline(segment: string, recursionDepth = 0): string {
  // Linear O(N) scanner for Markdown images ![alt](url) and links [label](url)
  // with precomputed balanced bracket/parenthesis tables (zero backtracking / zero ReDoS).
  if (!segment.includes('[')) {
    return renderEmphasisOnEscaped(escapeHtml(segment));
  }

  const len = segment.length;
  const matchBracket = new Int32Array(len).fill(-1);
  const matchParen = new Int32Array(len).fill(-1);
  const bracketStack: number[] = [];
  const parenStack: number[] = [];

  for (let p = 0; p < len; p += 1) {
    const ch = segment[p];
    if (ch === '\\' && p + 1 < len) {
      p += 1;
      continue;
    }
    if (ch === '[') {
      bracketStack.push(p);
    } else if (ch === ']') {
      if (bracketStack.length > 0) {
        matchBracket[bracketStack.pop()!] = p;
      }
    } else if (ch === '(') {
      parenStack.push(p);
    } else if (ch === ')') {
      if (parenStack.length > 0) {
        matchParen[parenStack.pop()!] = p;
      }
    }
  }

  let out = '';
  let plainStart = 0;
  let i = 0;

  while (i < len) {
    const isImage = segment[i] === '!' && i + 1 < len && segment[i + 1] === '[';
    const isLink = !isImage && segment[i] === '[';
    if (!isImage && !isLink) {
      i += 1;
      continue;
    }

    const bracketPos = isImage ? i + 1 : i;
    const labelStart = bracketPos + 1;
    const closeBracket = matchBracket[bracketPos]!;
    if (closeBracket === -1 || (!isImage && closeBracket === labelStart)) {
      i += 1;
      continue;
    }

    const openParen = closeBracket + 1;
    if (openParen >= len || segment[openParen] !== '(') {
      i += 1;
      continue;
    }

    const closeParen = matchParen[openParen]!;
    if (closeParen === -1) {
      i += 1;
      continue;
    }

    const destStart = openParen + 1;
    const destLen = closeParen - destStart;
    let target: { kind: 'safe'; url: string } | { kind: 'unsafe' } | { kind: 'literal' };
    if (destLen > 2560) {
      const headCompact = segment
        .slice(destStart, destStart + 64)
        .replace(/[\u0000-\u0020\u007f]+/g, '')
        .toLowerCase();
      target =
        headCompact.startsWith('javascript:') ||
        headCompact.startsWith('vbscript:') ||
        headCompact.startsWith('data:') ||
        headCompact.startsWith('<javascript:') ||
        headCompact.startsWith('<vbscript:') ||
        headCompact.startsWith('<data:')
          ? { kind: 'unsafe' }
          : { kind: 'literal' };
    } else {
      target = parseInlineMarkdownTarget(segment.slice(destStart, closeParen));
    }
    if (target.kind === 'literal') {
      i += 1;
      continue;
    }

    const rawLabel = segment.slice(labelStart, closeBracket);

    if (i > plainStart) {
      out += renderEmphasisOnEscaped(escapeHtml(segment.slice(plainStart, i)));
    }

    if (isImage) {
      if (target.kind === 'safe') {
        out += `<img src="${escapeHtml(target.url)}" alt="${escapeHtml(rawLabel)}" style="max-width:100%" />`;
      } else {
        out += escapeHtml(rawLabel);
      }
    } else {
      const renderedLabel =
        recursionDepth < 2 && rawLabel.includes('![')
          ? renderNonCodeInline(rawLabel, recursionDepth + 1)
          : renderEmphasisOnEscaped(escapeHtml(rawLabel));
      if (target.kind === 'safe') {
        out += `<a href="${escapeHtml(target.url)}" target="_blank" rel="noopener noreferrer">${renderedLabel}</a>`;
      } else {
        out += renderedLabel;
      }
    }

    i = closeParen + 1;
    plainStart = i;
  }

  if (plainStart < len) {
    out += renderEmphasisOnEscaped(escapeHtml(segment.slice(plainStart)));
  }
  return out;
}

function renderInlineMarkdown(line: string): string {
  const codeRe = /`([^`\n]+)`/g;
  let out = '';
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = codeRe.exec(line)) !== null) {
    if (match.index > lastIndex) {
      out += renderNonCodeInline(line.slice(lastIndex, match.index));
    }
    out += `<code>${escapeHtml(match[1] ?? '')}</code>`;
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < line.length) {
    out += renderNonCodeInline(line.slice(lastIndex));
  }
  return out;
}

const GFM_TABLE_DELIMITER_RE = /^\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?$/;

function splitGfmTableCells(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1);
  return trimmed.split('|').map((cell) => cell.trim());
}

function isGfmTableHeaderPair(headerLine: string, delimiterLine: string | undefined): boolean {
  if (!delimiterLine) return false;
  if (!headerLine.includes('|')) return false;
  const delimTrimmed = delimiterLine.trim();
  if (!GFM_TABLE_DELIMITER_RE.test(delimTrimmed)) return false;
  const headerCells = splitGfmTableCells(headerLine);
  const delimCells = splitGfmTableCells(delimTrimmed);
  return headerCells.length >= 2 && headerCells.length === delimCells.length;
}

/**
 * 将清洗后的 Markdown 转为严格白名单 XSS 安全 HTML（支持 GFM table、代码块、标题、列表、引用、安全图片/链接与行内强调）。
 */
export function markdownToSanitizedHtml(markdown: string): string {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const blocks: string[] = [];
  let paragraphBuf: string[] = [];
  let listType: 'ul' | 'ol' | null = null;
  let listItems: string[] = [];

  const flushParagraph = () => {
    if (paragraphBuf.length === 0) return;
    blocks.push(`<p>${paragraphBuf.map(renderInlineMarkdown).join('<br>')}</p>`);
    paragraphBuf = [];
  };

  const flushList = () => {
    if (!listType || listItems.length === 0) {
      listType = null;
      listItems = [];
      return;
    }
    blocks.push(
      `<${listType}>${listItems.map((item) => `<li>${renderInlineMarkdown(item)}</li>`).join('')}</${listType}>`,
    );
    listType = null;
    listItems = [];
  };

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i] ?? '';
    const line = rawLine.trim();

    // Fenced code blocks ``` ... ```
    if (line.startsWith('```')) {
      flushParagraph();
      flushList();
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !(lines[i] ?? '').trim().startsWith('```')) {
        codeLines.push(lines[i] ?? '');
        i += 1;
      }
      blocks.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
      continue;
    }

    if (!line) {
      flushParagraph();
      flushList();
      continue;
    }

    // GFM Table: header row + delimiter row + 0..N body rows
    if (isGfmTableHeaderPair(line, lines[i + 1])) {
      flushParagraph();
      flushList();
      const headerCells = splitGfmTableCells(line);
      const colCount = headerCells.length;
      i += 2; // skip header & delimiter
      const bodyRows: string[][] = [];
      while (i < lines.length) {
        const candidate = (lines[i] ?? '').trim();
        if (!candidate || !candidate.includes('|')) break;
        if (
          /^#{1,6}\s+/.test(candidate) ||
          candidate.startsWith('```') ||
          candidate.startsWith('>')
        ) {
          break;
        }
        const cells = splitGfmTableCells(candidate);
        if (cells.length === 0) break;
        const normalized: string[] = [];
        for (let c = 0; c < colCount; c += 1) {
          normalized.push(cells[c] ?? '');
        }
        bodyRows.push(normalized);
        i += 1;
      }
      i -= 1; // outer loop will increment
      const theadHtml = `<thead><tr>${headerCells.map((cell) => `<th>${renderInlineMarkdown(cell)}</th>`).join('')}</tr></thead>`;
      const tbodyHtml =
        bodyRows.length > 0
          ? `<tbody>${bodyRows.map((row) => `<tr>${row.map((cell) => `<td>${renderInlineMarkdown(cell)}</td>`).join('')}</tr>`).join('')}</tbody>`
          : '<tbody></tbody>';
      blocks.push(`<table>${theadHtml}${tbodyHtml}</table>`);
      continue;
    }

    const h4 = /^####+\s+(.+)$/.exec(line);
    if (h4) {
      flushParagraph();
      flushList();
      blocks.push(`<h4>${renderInlineMarkdown(h4[1]!.trim())}</h4>`);
      continue;
    }
    const h3 = /^###\s+(.+)$/.exec(line);
    if (h3) {
      flushParagraph();
      flushList();
      blocks.push(`<h3>${renderInlineMarkdown(h3[1]!.trim())}</h3>`);
      continue;
    }
    const h2 = /^##\s+(.+)$/.exec(line);
    if (h2) {
      flushParagraph();
      flushList();
      blocks.push(`<h2>${renderInlineMarkdown(h2[1]!.trim())}</h2>`);
      continue;
    }
    const h1 = /^#\s+(.+)$/.exec(line);
    if (h1) {
      flushParagraph();
      flushList();
      blocks.push(`<h2>${renderInlineMarkdown(h1[1]!.trim())}</h2>`);
      continue;
    }
    const ul = /^[-*•]\s+(.+)$/.exec(line);
    if (ul) {
      flushParagraph();
      if (listType && listType !== 'ul') flushList();
      listType = 'ul';
      listItems.push(ul[1]!.trim());
      continue;
    }
    const ol = /^\d+[.、)]\s+(.+)$/.exec(line);
    if (ol) {
      flushParagraph();
      if (listType && listType !== 'ol') flushList();
      listType = 'ol';
      listItems.push(ol[1]!.trim());
      continue;
    }
    const quote = /^>\s*(.+)$/.exec(line);
    if (quote) {
      flushParagraph();
      flushList();
      blocks.push(`<blockquote><p>${renderInlineMarkdown(quote[1]!.trim())}</p></blockquote>`);
      continue;
    }
    flushList();
    paragraphBuf.push(line);
  }

  flushParagraph();
  flushList();
  return blocks.join('\n');
}

/**
 * Strictly linear O(N) replacement for `/<[^>]+>/g` (allowEmpty=false) and `/<[^>]*>/g` (allowEmpty=true).
 * Immediately terminates in O(1) once no closing `>` remains, eliminating O(N^2) ReDoS on runs of `<`.
 */
export function stripHtmlTagsLinear(input: string, replacement = '', allowEmpty = false): string {
  if (!input.includes('<')) return input;
  const len = input.length;
  let out = '';
  let lastEmit = 0;
  let i = 0;
  while (i < len) {
    const lt = input.indexOf('<', i);
    if (lt === -1) break;
    const gt = input.indexOf('>', lt + 1);
    if (gt === -1) break;
    if (!allowEmpty && gt === lt + 1) {
      i = lt + 1;
      continue;
    }
    out += input.slice(lastEmit, lt);
    if (replacement) out += replacement;
    i = gt + 1;
    lastEmit = i;
  }
  if (lastEmit === 0) return input;
  return out + input.slice(lastEmit);
}

function decodeValidHtmlCodePoint(codePoint: number): string | null {
  if (!Number.isFinite(codePoint) || codePoint < 0x0001 || codePoint > 0x10ffff) return null;
  if (codePoint >= 0xd800 && codePoint <= 0xdfff) return null;
  return String.fromCodePoint(codePoint);
}

const BASIC_HTML_ENTITIES: Readonly<Record<string, string>> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

export function decodeBasicHtmlEntities(input: string): string {
  if (!input.includes('&')) return input;
  return input.replace(
    /&(?:#x([0-9a-fA-F]{1,8})|#(\d{1,8})|(nbsp|amp|lt|gt|quot|apos));/gi,
    (match, hex: string | undefined, dec: string | undefined, named: string | undefined) => {
      if (hex) {
        return decodeValidHtmlCodePoint(Number.parseInt(hex, 16)) ?? match;
      }
      if (dec) {
        return decodeValidHtmlCodePoint(Number.parseInt(dec, 10)) ?? match;
      }
      if (named) {
        return BASIC_HTML_ENTITIES[named.toLowerCase()] ?? match;
      }
      return match;
    },
  );
}

export function stripHtmlToText(html: string): string {
  return decodeBasicHtmlEntities(
    stripHtmlTagsLinear(
      html
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(th|td)>/gi, ' ')
        .replace(/<\/(p|h2|h3|h4|li|blockquote|tr|pre)>/gi, '\n'),
    ),
  )
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// ==================== 缺失事实显式留槽解析与回填（F14 / #343） ====================

export const MISSING_FACT_CAPSULE_RE =
  /(?:\[(?:待补充|TBD|To be verified)(?:[:：]\s*([^\]\n]{1,500}))?\](?:\([^)\n]{1,200}\))?|【(?:待补充|TBD|To be verified)(?:[:：]\s*([^】\n]{1,500}))?】|［(?:待补充|TBD|To be verified)(?:[:：]\s*([^］\n]{1,500}))?］)/gi;

export function formatMissingFactPlaceholder(label: string, market: GeoMarket): string {
  const clean = label.trim() || (market === 'GLOBAL' ? 'verify specification' : '请补充真实参数');
  return market === 'GLOBAL' ? `[TBD: ${clean}]` : `[待补充：${clean}]`;
}

export function normalizeMissingFactPlaceholdersForMarket(
  markdown: string,
  market: GeoMarket,
): string {
  if (market !== 'GLOBAL') return markdown;
  return markdown.replace(
    /\[待补充[:：]\s*([^\]\n]{1,500})\](?:\([^)\n]{1,200}\))?/g,
    (_full, rawHint: string) => {
      const hint = rawHint.trim();
      const hasCjk = /[\u4e00-\u9fff]/.test(hint);
      if (!hint || hasCjk) {
        return '[TBD: verify specification]';
      }
      return `[TBD: ${hint}]`;
    },
  );
}

export type MissingFactSlot = {
  raw: string;
  hint: string;
  index: number;
  start: number;
  end: number;
};

export function extractMissingFactSlots(markdown: string): MissingFactSlot[] {
  const slots: MissingFactSlot[] = [];
  const re = new RegExp(MISSING_FACT_CAPSULE_RE.source, 'gi');
  let match: RegExpExecArray | null;
  let idx = 0;
  while ((match = re.exec(markdown)) !== null) {
    slots.push({
      raw: match[0],
      hint: (match[1] ?? match[2] ?? match[3] ?? '').trim(),
      index: idx,
      start: match.index,
      end: match.index + match[0].length,
    });
    idx += 1;
  }
  return slots;
}

export function replaceMissingFactSlot(
  markdown: string,
  target: { raw: string; index?: number },
  replacement: string,
): string {
  const cleanReplacement = replacement.trim();
  const slots = extractMissingFactSlots(markdown);
  const chosen =
    typeof target.index === 'number' &&
    slots[target.index] &&
    slots[target.index]!.raw === target.raw
      ? slots[target.index]!
      : slots.find((s) => s.raw === target.raw);
  if (!chosen) {
    const fallbackPos = markdown.indexOf(target.raw);
    if (fallbackPos < 0) return markdown;
    return (
      markdown.slice(0, fallbackPos) +
      cleanReplacement +
      markdown.slice(fallbackPos + target.raw.length)
    );
  }
  return markdown.slice(0, chosen.start) + cleanReplacement + markdown.slice(chosen.end);
}

function isJsonLdScriptMarker(snippet: string): boolean {
  const lower = snippet.toLowerCase();
  return lower.includes('application/ld+json') || lower.includes('ld+json');
}

function stripDelimitedJsonLdScripts(
  input: string,
  openToken: string,
  closeToken: string,
  closeTagEnd: string,
): string {
  let out = input;
  for (;;) {
    const lower = out.toLowerCase();
    const start = lower.indexOf(openToken);
    if (start === -1) break;
    const tagEnd = lower.indexOf(closeTagEnd, start + openToken.length);
    if (tagEnd === -1) {
      // Truncated unclosed <script ...application/ld+json... at tail
      if (isJsonLdScriptMarker(lower.slice(start))) {
        out = out.slice(0, start);
      }
      break;
    }
    const openTag = lower.slice(start, tagEnd + closeTagEnd.length);
    const closeStart = lower.indexOf(closeToken, tagEnd + closeTagEnd.length);
    if (!isJsonLdScriptMarker(openTag)) {
      // Check if body inside script is JSON-LD even when type attribute was omitted/malformed
      const bodyPreview =
        closeStart === -1
          ? lower.slice(tagEnd + closeTagEnd.length, tagEnd + closeTagEnd.length + 240)
          : lower.slice(tagEnd + closeTagEnd.length, closeStart);
      if (!(bodyPreview.includes('"@context"') && bodyPreview.includes('"@type"'))) {
        // Not a JSON-LD script block: advance past this occurrence by scanning suffix recursively
        const head = out.slice(0, tagEnd + closeTagEnd.length);
        const tail = stripDelimitedJsonLdScripts(
          out.slice(tagEnd + closeTagEnd.length),
          openToken,
          closeToken,
          closeTagEnd,
        );
        return head + tail;
      }
    }
    if (closeStart === -1) {
      out = out.slice(0, start);
      break;
    }
    const closeEnd = lower.indexOf(closeTagEnd, closeStart + closeToken.length);
    if (closeEnd === -1) {
      out = out.slice(0, start);
      break;
    }
    out = out.slice(0, start) + out.slice(closeEnd + closeTagEnd.length);
  }
  return out;
}

/**
 * 线性 O(N) 剥离模型在 Markdown 正文中误输出的 `<script type="application/ld+json">`、
 * HTML 实体转义脚本块，以及被 fenced code block 包裹的 JSON-LD 代码块（Issue #339）。
 */
export function stripInlineJsonLdBlocks(markdown: string): string {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const keptLines: string[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    const trimmed = line.trim();
    if (trimmed.startsWith('```')) {
      const info = trimmed.slice(3).trim().toLowerCase();
      const bodyLines: string[] = [];
      let j = i + 1;
      while (j < lines.length && !(lines[j] ?? '').trim().startsWith('```')) {
        bodyLines.push(lines[j] ?? '');
        j += 1;
      }
      const bodyJoined = bodyLines.join('\n');
      const bodyLower = bodyJoined.toLowerCase();
      const isJsonLdFence =
        info === 'json-ld' ||
        info === 'jsonld' ||
        info === 'ld+json' ||
        isJsonLdScriptMarker(bodyLower) ||
        ((info === 'json' || info === 'html' || info === '') &&
          bodyLower.includes('"@context"') &&
          (bodyLower.includes('"@type"') || bodyLower.includes('"@graph"')));

      if (isJsonLdFence) {
        i = j < lines.length ? j : lines.length - 1;
        continue;
      }
      keptLines.push(line);
      for (const bLine of bodyLines) keptLines.push(bLine);
      if (j < lines.length) keptLines.push(lines[j]!);
      i = j < lines.length ? j : lines.length - 1;
      continue;
    }
    keptLines.push(line);
  }

  let out = keptLines.join('\n');
  out = stripDelimitedJsonLdScripts(out, '<script', '</script', '>');
  out = stripDelimitedJsonLdScripts(out, '&lt;script', '&lt;/script', '&gt;');
  // Remove standalone orphaned heading right before stripped trailing JSON-LD block
  out = out.replace(/\n+(?:#{2,4}\s*(?:JSON-LD|Schema\.org|Structured Data)[^\n]*)\s*$/i, '');
  return out;
}

export type EmptyMarkdownLink = {
  raw: string;
  label: string;
  destination: string;
  line: number;
};

const EMPTY_LINK_PLACEHOLDER_DESTS = new Set([
  'url',
  'link',
  'href',
  'tbd',
  'todo',
  'placeholder',
  'insert-url',
  'insert-link',
  'insert-url-here',
  'your-link',
  'your-url',
  'add-link',
  'none',
  'n/a',
  'example',
]);

const MISSING_FACT_LINK_LABEL_RE = /^(?:待补充|TBD|To be verified)(?:[:：]\s*[^\n]{0,500})?$/i;

const VALID_HTTPS_LINK_URL_RE =
  /^https:\/\/[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+(?:[:/?#][^\s"'<>]*)?$/i;

const VALID_IMAGE_HTTP_URL_RE =
  /^https?:\/\/[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+|(?::\d+))(?:[:/?#][^\s"'<>]*)?$/i;

const VALID_INPAGE_ANCHOR_RE = /^#[a-z0-9\u4e00-\u9fff][a-z0-9\u4e00-\u9fff._-]{0,120}$/i;

function extractMarkdownDestinationUrl(rawDest: string): string {
  const trimmed = rawDest.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('<')) {
    const closeAngle = trimmed.indexOf('>');
    if (closeAngle >= 0) {
      return trimmed.slice(1, closeAngle).trim();
    }
  }
  const titled = /^([^\s]+)[ \t]+(?:"[^"\r\n]*"|'[^'\r\n]*')$/.exec(trimmed);
  if (titled) {
    return titled[1] ?? '';
  }
  return trimmed;
}

function isEmptyOrPlaceholderMarkdownDest(rawDest: string): boolean {
  const url = extractMarkdownDestinationUrl(rawDest).trim();
  if (!url) return true;
  if (url === '#') return true;
  const lower = url.toLowerCase();
  if (lower === 'http://' || lower === 'https://') return true;
  return EMPTY_LINK_PLACEHOLDER_DESTS.has(lower);
}

function isPreservableMarkdownLinkDest(rawDest: string): boolean {
  const url = extractMarkdownDestinationUrl(rawDest).trim();
  if (!url || url.length > 2048 || /[\u0000-\u001f\u007f\s"'<>]/.test(url)) return false;
  if (VALID_HTTPS_LINK_URL_RE.test(url)) return true;
  if (url.startsWith('/') && url.length >= 2 && !url.startsWith('//') && !url.startsWith('/\\')) {
    return true;
  }
  if (VALID_INPAGE_ANCHOR_RE.test(url)) return true;
  return false;
}

function isPreservableMarkdownImageDest(rawDest: string): boolean {
  const url = extractMarkdownDestinationUrl(rawDest).trim();
  if (!url || url.length > 2048 || /[\u0000-\u001f\u007f\s"'<>]/.test(url)) return false;
  if (VALID_IMAGE_HTTP_URL_RE.test(url)) return true;
  if (url.startsWith('/') && url.length >= 2 && !url.startsWith('//') && !url.startsWith('/\\')) {
    return true;
  }
  return false;
}

type ScannedMarkdownLinkToken = {
  isImage: boolean;
  start: number;
  end: number;
  raw: string;
  label: string;
  rawDest: string;
};

function scanNonCodeSegmentMarkdownLinks(segment: string): ScannedMarkdownLinkToken[] {
  if (!segment.includes('[') || !segment.includes('(')) return [];
  const len = segment.length;
  const matchBracket = new Int32Array(len).fill(-1);
  const matchParen = new Int32Array(len).fill(-1);
  const bracketStack: number[] = [];
  const parenStack: number[] = [];

  for (let p = 0; p < len; p += 1) {
    const ch = segment[p];
    if (ch === '\\' && p + 1 < len) {
      p += 1;
      continue;
    }
    if (ch === '[') {
      bracketStack.push(p);
    } else if (ch === ']') {
      if (bracketStack.length > 0) {
        matchBracket[bracketStack.pop()!] = p;
      }
    } else if (ch === '(') {
      parenStack.push(p);
    } else if (ch === ')') {
      if (parenStack.length > 0) {
        matchParen[parenStack.pop()!] = p;
      }
    }
  }

  const tokens: ScannedMarkdownLinkToken[] = [];
  let i = 0;
  while (i < len) {
    const isImage = segment[i] === '!' && i + 1 < len && segment[i + 1] === '[';
    const isLink = !isImage && segment[i] === '[';
    if (!isImage && !isLink) {
      i += 1;
      continue;
    }
    const bracketPos = isImage ? i + 1 : i;
    const closeBracket = matchBracket[bracketPos] ?? -1;
    if (closeBracket >= 0 && closeBracket + 1 < len && segment[closeBracket + 1] === '(') {
      const closeParen = matchParen[closeBracket + 1] ?? -1;
      if (closeParen >= 0) {
        tokens.push({
          isImage,
          start: i,
          end: closeParen + 1,
          raw: segment.slice(i, closeParen + 1),
          label: segment.slice(bracketPos + 1, closeBracket),
          rawDest: segment.slice(closeBracket + 2, closeParen),
        });
        i = closeParen + 1;
        continue;
      }
    }
    i += 1;
  }
  return tokens;
}

function splitInlineCodeSegments(line: string): Array<{ isCode: boolean; text: string }> {
  if (!line.includes('`')) return [{ isCode: false, text: line }];
  const out: Array<{ isCode: boolean; text: string }> = [];
  const len = line.length;
  let plainStart = 0;
  let i = 0;

  while (i < len) {
    if (line[i] !== '`') {
      i += 1;
      continue;
    }
    let tickCount = 1;
    while (i + tickCount < len && line[i + tickCount] === '`') {
      tickCount += 1;
    }
    const opener = '`'.repeat(tickCount);
    const closePos = line.indexOf(opener, i + tickCount);
    if (closePos < 0) {
      i += tickCount;
      continue;
    }
    if (i > plainStart) {
      out.push({ isCode: false, text: line.slice(plainStart, i) });
    }
    const endPos = closePos + tickCount;
    out.push({ isCode: true, text: line.slice(i, endPos) });
    i = endPos;
    plainStart = endPos;
  }
  if (plainStart < len) {
    out.push({ isCode: false, text: line.slice(plainStart) });
  }
  return out;
}

/**
 * 线性 O(N) 扫描 Markdown 正文中的空链接与占位死链（如 `[Apple guide]()`、`[ARZOPA](#)`、`[Guide](TBD)`、`![]()`），
 * 自动跳过围栏代码块与行内代码片段，避免 ReDoS 与误报。
 */
export function extractEmptyMarkdownLinks(markdown: string): EmptyMarkdownLink[] {
  if (!markdown || !markdown.includes('[')) return [];
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const results: EmptyMarkdownLink[] = [];
  let inFence = false;
  let fenceChar = '';

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
    const line = lines[lineIdx] ?? '';
    const trimmed = line.trim();
    if (!inFence && (trimmed.startsWith('```') || trimmed.startsWith('~~~'))) {
      inFence = true;
      fenceChar = trimmed.slice(0, 3);
      continue;
    }
    if (inFence) {
      if (trimmed.startsWith(fenceChar)) {
        inFence = false;
        fenceChar = '';
      }
      continue;
    }

    for (const seg of splitInlineCodeSegments(line)) {
      if (seg.isCode) continue;
      for (const tok of scanNonCodeSegmentMarkdownLinks(seg.text)) {
        if (isEmptyOrPlaceholderMarkdownDest(tok.rawDest)) {
          results.push({
            raw: tok.raw,
            label: tok.label.trim(),
            destination: tok.rawDest.trim(),
            line: lineIdx + 1,
          });
        }
      }
    }
  }
  return results;
}

export type UnreplacedVisualSlot = {
  raw: string;
  label: string;
  line: number;
};

const VISUAL_SLOT_OPEN_TO_CLOSE: Readonly<Record<string, string>> = {
  '[': ']',
  '【': '】',
  '［': '］',
};

const VISUAL_SLOT_PREFIX_RE = /^(?:visual\s+slot|配图位)(?:$|[\s·•\-–—:：/|｜#0-9])/i;
const VISUAL_SLOT_LABEL_STRIP_RE = /^(?:visual\s+slot|配图位)[\s·•\-–—:：/|｜]*/i;
const MAX_VISUAL_SLOT_BRACKET_LEN = 200;

function scanNonCodeSegmentVisualSlots(
  segment: string,
  line: number,
  results: UnreplacedVisualSlot[],
): void {
  if (!segment.includes('[') && !segment.includes('【') && !segment.includes('［')) {
    return;
  }
  const nextCloseByChar: Record<string, number> = { ']': -2, '】': -2, '］': -2 };
  let nextCloseParen = -2;
  const len = segment.length;
  let i = 0;

  while (i < len) {
    const ch = segment[i]!;
    const closeChar = VISUAL_SLOT_OPEN_TO_CLOSE[ch];
    if (!closeChar) {
      i += 1;
      continue;
    }

    let closeIdx = nextCloseByChar[closeChar]!;
    if (closeIdx === -1) {
      i += 1;
      continue;
    }
    if (closeIdx <= i) {
      closeIdx = segment.indexOf(closeChar, i + 1);
      nextCloseByChar[closeChar] = closeIdx;
      if (closeIdx === -1) {
        i += 1;
        continue;
      }
    }

    if (closeIdx - i > MAX_VISUAL_SLOT_BRACKET_LEN) {
      i += 1;
      continue;
    }

    const inner = segment.slice(i + 1, closeIdx);
    const trimmedInner = inner.replace(/\\+$/, '').trim();
    if (!VISUAL_SLOT_PREFIX_RE.test(trimmedInner)) {
      i += 1;
      continue;
    }

    // Do not flag an already-replaced Markdown image whose alt text happens to start with Visual Slot / 配图位
    if (
      ch === '[' &&
      i > 0 &&
      segment[i - 1] === '!' &&
      closeIdx + 1 < len &&
      segment[closeIdx + 1] === '('
    ) {
      if (nextCloseParen !== -1) {
        if (nextCloseParen <= closeIdx + 1) {
          nextCloseParen = segment.indexOf(')', closeIdx + 2);
        }
        if (nextCloseParen > closeIdx + 2 && nextCloseParen - closeIdx <= 2048) {
          const rawDest = segment.slice(closeIdx + 2, nextCloseParen);
          if (isPreservableMarkdownImageDest(rawDest)) {
            i = nextCloseParen + 1;
            continue;
          }
        }
      }
    }

    const raw = segment.slice(i, closeIdx + 1);
    const label = trimmedInner.replace(VISUAL_SLOT_LABEL_STRIP_RE, '').trim();
    results.push({ raw, label, line });
    i = closeIdx + 1;
  }
}

/**
 * 线性 O(N) 扫描 Markdown 正文中未替换的配图提示占位块（如 `> **[Visual Slot · Hero]**: ...`、
 * `> **[配图位 · 对比图]**: ...`），自动跳过围栏代码块与行内代码片段，避免 ReDoS 与误报（Issue #488）。
 */
export function extractUnreplacedVisualSlots(markdown: string): UnreplacedVisualSlot[] {
  if (
    !markdown ||
    (!markdown.includes('[') && !markdown.includes('【') && !markdown.includes('［'))
  ) {
    return [];
  }
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const results: UnreplacedVisualSlot[] = [];
  let inFence = false;
  let fenceChar = '';

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
    const line = lines[lineIdx] ?? '';
    const trimmed = line.trim();
    if (!inFence && (trimmed.startsWith('```') || trimmed.startsWith('~~~'))) {
      inFence = true;
      fenceChar = trimmed.slice(0, 3);
      continue;
    }
    if (inFence) {
      if (trimmed.startsWith(fenceChar)) {
        inFence = false;
        fenceChar = '';
      }
      continue;
    }

    for (const seg of splitInlineCodeSegments(line)) {
      if (seg.isCode) continue;
      scanNonCodeSegmentVisualSlots(seg.text, lineIdx + 1, results);
    }
  }
  return results;
}

function maskAndSanitizeArticleMarkdownLinks(markdown: string): {
  masked: string;
  sentinels: Array<{ key: string; value: string }>;
} {
  let sentinelPrefix = '__GM_MDTOK_';
  while (markdown.includes(sentinelPrefix)) {
    sentinelPrefix += 'X';
  }
  const sentinels: Array<{ key: string; value: string }> = [];
  const pushSentinel = (value: string): string => {
    const key = `${sentinelPrefix}${sentinels.length}__`;
    sentinels.push({ key, value });
    return key;
  };

  const lines = markdown.split('\n');
  const outLines: string[] = [];
  let inFence = false;
  let fenceChar = '';

  for (const line of lines) {
    const trimmed = line.trim();
    if (!inFence && (trimmed.startsWith('```') || trimmed.startsWith('~~~'))) {
      inFence = true;
      fenceChar = trimmed.slice(0, 3);
      outLines.push(pushSentinel(line));
      continue;
    }
    if (inFence) {
      outLines.push(pushSentinel(line));
      if (trimmed.startsWith(fenceChar)) {
        inFence = false;
        fenceChar = '';
      }
      continue;
    }

    const rebuiltSegs = splitInlineCodeSegments(line).map((seg) => {
      if (seg.isCode) {
        return pushSentinel(seg.text);
      }
      const tokens = scanNonCodeSegmentMarkdownLinks(seg.text);
      if (tokens.length === 0) return seg.text;

      let out = '';
      let cursor = 0;
      for (const tok of tokens) {
        out += seg.text.slice(cursor, tok.start);
        cursor = tok.end;

        if (tok.isImage) {
          if (isPreservableMarkdownImageDest(tok.rawDest)) {
            out += pushSentinel(tok.raw);
          }
          continue;
        }

        const trimmedLabel = tok.label.trim();
        if (MISSING_FACT_LINK_LABEL_RE.test(trimmedLabel)) {
          out += `[${trimmedLabel}]`;
          continue;
        }

        if (isPreservableMarkdownLinkDest(tok.rawDest)) {
          out += pushSentinel(tok.raw);
        } else {
          // Empty, placeholder, unsafe, or non-HTTPS link: downgrade cleanly to plain anchor text.
          // Preserve any valid nested image inside the downgraded anchor.
          const nestedImages = scanNonCodeSegmentMarkdownLinks(tok.label).filter(
            (n) => n.isImage && isPreservableMarkdownImageDest(n.rawDest),
          );
          if (nestedImages.length > 0) {
            let nestedOut = '';
            let nestedCursor = 0;
            for (const img of nestedImages) {
              nestedOut += tok.label.slice(nestedCursor, img.start);
              nestedOut += pushSentinel(img.raw);
              nestedCursor = img.end;
            }
            nestedOut += tok.label.slice(nestedCursor);
            out += nestedOut.trim();
          } else {
            out += trimmedLabel;
          }
        }
      }
      out += seg.text.slice(cursor);
      return out;
    });

    outLines.push(rebuiltSegs.join(''));
  }

  return { masked: outLines.join('\n'), sentinels };
}

/**
 * 正文后处理：去开头客套话与重复一级标题、去正文内联误输出的 JSON-LD 脚本块、
 * 保留合法 https/相对路径 Markdown 链接与图片（将空链/占位链/不安全链接降级为纯文本）、
 * 去手机号/固话/微信号/孤立裸网址、拉丁语系全角标点规整、按市场补齐二级标题与 FAQ、转白名单 HTML。
 */
export function postProcessArticleMarkdown(
  rawMarkdown: string,
  context?: {
    question?: string;
    mainKeyword?: string;
    brand?: string;
    market?: GeoMarket;
    locale?: SupportedLocale | string;
  },
): {
  cleanedMarkdown: string;
  contentHtml: string;
  contentText: string;
  charCount: number;
} {
  const market: GeoMarket = context?.market === 'GLOBAL' ? 'GLOBAL' : 'CN';
  const effectiveLocale = resolveEffectiveLocale(context?.locale, market);
  let md = rawMarkdown.replace(/\r\n?/g, '\n').trim();
  const fenced = /^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/i.exec(md);
  if (fenced) {
    md = fenced[1]!.trim();
  }
  md = stripInlineJsonLdBlocks(md).trim();
  for (let i = 0; i < 3; i += 1) {
    const next = md.replace(PLEASANTRY_LINE, '').replace(LEADING_H1, '').trim();
    if (next === md) break;
    md = next;
  }

  // Mask valid Markdown images, valid https/relative links, and code blocks before stripping bare URLs.
  // Empty/placeholder/unsafe Markdown links (e.g. [Apple guide](), [Brand](#)) are downgraded to plain text.
  const { masked, sentinels } = maskAndSanitizeArticleMarkdownLinks(md);

  md = masked
    .split('\n')
    .filter((line) => !KB_PROMPT_WRAPPER_LINE_PATTERNS.some((re) => re.test(line.trim())))
    .join('\n')
    .replaceAll(FAKE_MARK, '')
    .replace(/只能使用以下事实，不得编造参数、资质或案例[:：]?\s*/g, '')
    .replace(/——\s*企业事实（只能使用以下内容，不得超范围编造）\s*——\s*/g, '')
    .replace(/([（(][^（）()\n]{1,40}[）)])(?:\s*\1)+/g, '$1')
    .replace(URL_PATTERN, '')
    .replace(WECHAT_PATTERN, '')
    .replace(MOBILE_PATTERN, '')
    .replace(LANDLINE_PATTERN, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  for (let i = 0; i < sentinels.length; i += 1) {
    const entry = sentinels[i]!;
    md = md.replaceAll(entry.key, entry.value);
  }
  md = stripModelResidue(md);
  md = normalizeLatinFullwidthPunctuation(md, effectiveLocale);

  if (!/^##\s+/m.test(md)) {
    const heading =
      market === 'GLOBAL'
        ? context?.mainKeyword
          ? `## ${context.mainKeyword} Key Takeaways`
          : '## Key Takeaways'
        : context?.mainKeyword
          ? `## ${context.mainKeyword}核心要点解析`
          : '## 核心要点解析';
    md = `${heading}\n\n${md}`;
  }

  const faqProbeText = md.replace(URL_PATTERN, '');
  if (!/FAQ|常见问题|Frequently Asked Questions/i.test(faqProbeText)) {
    if (market === 'GLOBAL') {
      const q =
        context?.question?.trim() || 'What key metrics should buyers evaluate before deciding?';
      const brandLabel = context?.brand?.trim() || context?.mainKeyword?.trim() || 'this solution';
      md = `${md}\n\n## Frequently Asked Questions (FAQ)\n**Q: ${q}**\nA: Compare verified specifications, real-world test figures, and long-term maintenance costs for ${brandLabel} against your primary workload requirements.`;
    } else {
      const q = context?.question?.trim() || '实际选购与使用时应重点关注哪些指标？';
      const kw = context?.mainKeyword?.trim() || '当前方案';
      const brandNote = context?.brand?.trim()
        ? `可优先对照「${context.brand.trim()}」在文中所列核心材质、工艺参数与真实使用场景体验，结合预算与日常使用频率做取舍。`
        : `建议优先核对「${kw}」的核心参数、实际适配场景与长期维护成本，避免只看单一指标做决定。`;
      md = `${md}\n\n## 常见问题（FAQ）\n**问：${q}**\n答：${brandNote}`;
    }
  }

  const contentHtml = markdownToSanitizedHtml(md);
  const contentText = stripHtmlToText(contentHtml);
  return {
    cleanedMarkdown: md,
    contentHtml,
    contentText,
    charCount: Array.from(contentText.replace(/\s+/g, '')).length,
  };
}

// ==================== 词边界截断、SEO 元信息与不可发缺陷扫描（#480 / #481） ====================

const SENTENCE_END_PUNCT_RE = /[.!?。！？]/;
const CLAUSE_END_PUNCT_RE = /[,;:\-–—/|，；：、|｜]/;
const TRAILING_CLAUSE_PUNCT_RE = /[,;:\-–—/|，；：、|｜\s]+$/u;
const TRAILING_DANGLING_LATIN_STOPWORD_RE =
  /\s+(?:a|an|the|to|of|in|on|for|with|from|by|at|and|or|but|as|if|that|which|who|whom|whose|what|when|where|why|how|into|onto|upon|over|under|through|without|within|between|among|about|around|against|vs\.?|versus|your|our|their|its|his|her|my|this|these|those|some|any|every|each|is|are|was|were|be|been|being|am|do|does|did|have|has|had|can|could|will|would|shall|should|may|might|must|fits|fit|offers|offer|includes|include|supports|support|delivers|deliver|provides|provide|features|feature|matches|match|beats|beat|uses|use|needs|need|makes|make|gives|give|gets|get|keeps|keep|takes|take|brings|bring|helps|help|lets|let|shows|show|turns|turn|handles|handle|powers|power|runs|run|drives|drive|suits|suit|wins|win|tops|top|outperforms|outperform|compares|compare|replaces|replace|solves|solve|improves|improve|boosts|boost|enhances|enhance|maximizes|maximize|optimizes|optimize|targets|target|builds|build|creates|create|adds|add|picks|pick|chooses|choose|ranks|rank)$/i;

function stripTrailingDanglingLatinStopwords(text: string): string {
  let current = text.replace(TRAILING_CLAUSE_PUNCT_RE, '').trim();
  while (current) {
    const next = current
      .replace(TRAILING_DANGLING_LATIN_STOPWORD_RE, '')
      .replace(TRAILING_CLAUSE_PUNCT_RE, '')
      .trim();
    if (!next || next === current) break;
    current = next;
  }
  return current;
}

/**
 * 按词/句边界截断文本，严禁将英文单词劈成半截。
 */
export function truncateAtWordBoundary(text: string, maxLen: number): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned || maxLen <= 0) return '';
  const chars = Array.from(cleaned);
  if (chars.length <= maxLen) return cleaned;

  const minSentenceCut = Math.max(1, Math.floor(maxLen * 0.55));
  for (let i = maxLen; i >= minSentenceCut; i -= 1) {
    const ch = chars[i - 1];
    if (!ch || !SENTENCE_END_PUNCT_RE.test(ch)) continue;
    // Skip decimal dots like 18.5
    if (ch === '.' && /\d/.test(chars[i - 2] ?? '') && /\d/.test(chars[i] ?? '')) {
      continue;
    }
    const candidate = chars.slice(0, i).join('').trim();
    if (candidate.length > 0) return candidate;
  }

  let cut = maxLen;
  const minWordCut = Math.max(1, Math.floor(maxLen * 0.4));
  if (isPartOfAsciiToken(chars, cut - 1) && isPartOfAsciiToken(chars, cut)) {
    let backed = cut;
    while (backed > minWordCut && isPartOfAsciiToken(chars, backed - 1)) {
      backed -= 1;
    }
    if (backed >= minWordCut && (backed === 0 || !isPartOfAsciiToken(chars, backed - 1))) {
      cut = backed;
    }
  }

  for (let i = cut; i >= Math.max(minWordCut, Math.floor(maxLen * 0.65)); i -= 1) {
    const ch = chars[i - 1];
    if (ch && CLAUSE_END_PUNCT_RE.test(ch) && !isPartOfAsciiToken(chars, i - 1)) {
      cut = i - 1;
      break;
    }
  }

  const trimmed = stripTrailingDanglingLatinStopwords(chars.slice(0, cut).join(''));
  if (trimmed.length > 0) return trimmed;
  return chars.slice(0, maxLen).join('').trim();
}

/**
 * 按词段（`-`）边界生成干净小写 ASCII Slug，严禁半词截断。
 */
export function slugifyAtWordBoundary(text: string, maxLen = 56): string {
  const safeMax = Math.max(8, Math.floor(maxLen));
  const collapsed = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!collapsed) return 'geo-guide';
  if (collapsed.length <= safeMax) return collapsed;

  const segments = collapsed.split('-').filter(Boolean);
  let out = '';
  for (const seg of segments) {
    const next = out ? `${out}-${seg}` : seg;
    if (next.length > safeMax) break;
    out = next;
  }
  if (out) return out;
  return segments[0]!.slice(0, safeMax).replace(/-+$/g, '') || 'geo-guide';
}

const GFM_DIVIDER_ROW_RE = /^\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?$/;
const EMPTY_DISCLAIMER_CELL_RE =
  /^(?:not\s+(?:verified|established|confirmed|disclosed|specified|published|available)|unverified|no\s+dated\s+price(?:\s+available)?|no\s+verification\s+date(?:\s+available)?|price\s+not\s+(?:verified|available)|undated(?:\s+price)?|n\/a|tbd|待补充|未核验|无核验日期|无报价数据|暂无核验|未公开报价)(?:[\s.,;:—–()-].*)?$/i;
const TABLE_METRIC_VALUE_RE =
  /\d+(?:\.\d+)?\s*(?:wh|w|v|a|mah|gb|tb|mb\/s|gb\/s|hz|db|nits|fps|mm|cm|kg|g|usd|\$|€|£|¥)/i;

/**
 * 扫描 GFM 对比表中的空洞免责单元格（如 `not verified` / `No dated price available` / `未核验`）。
 */
export function extractEmptyDisclaimerTableCells(markdown: string): string[] {
  if (!markdown || !markdown.includes('|')) return [];
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const hits: string[] = [];
  let inFence = false;
  let fenceChar = '';
  let inTable = false;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    const trimmed = line.trim();
    if (!inFence && (trimmed.startsWith('```') || trimmed.startsWith('~~~'))) {
      inFence = true;
      fenceChar = trimmed.slice(0, 3);
      inTable = false;
      continue;
    }
    if (inFence) {
      if (trimmed.startsWith(fenceChar)) {
        inFence = false;
        fenceChar = '';
      }
      continue;
    }

    if (!trimmed.includes('|')) {
      inTable = false;
      continue;
    }

    const nextLine = (lines[i + 1] ?? '').trim();
    if (!inTable && GFM_DIVIDER_ROW_RE.test(nextLine)) {
      inTable = true;
      i += 1; // skip divider row
      continue;
    }
    if (!inTable) continue;

    const inner = trimmed.replace(/^\|/, '').replace(/\|$/, '');
    const cells = inner.split('|').map((c) => c.trim());
    for (const cell of cells) {
      if (!cell) continue;
      if (EMPTY_DISCLAIMER_CELL_RE.test(cell) && !TABLE_METRIC_VALUE_RE.test(cell)) {
        hits.push(cell.slice(0, 80));
      }
    }
  }
  return hits;
}

const INTERNAL_FACT_TAG_LEAK_RE =
  /\[Fact\s+\d+\s*[·•-]\s*(?:PRODUCT_SPECS|DIFFERENTIATORS|CREDENTIALS|CASE_STUDIES|EXTRA_DOC)[^\]]*\]/gi;
const INTERNAL_SLOT_ENUM_LEAK_RE =
  /\b(?:PRODUCT_SPECS|DIFFERENTIATORS|CREDENTIALS|CASE_STUDIES|EXTRA_DOC)\b/g;
const INTERNAL_AUDIT_PHRASE_LEAK_RE =
  /\b(?:neither\s+source\s+supplies\s+a\s+verification\s+date|no\s+verification\s+date\s+in\s+(?:the\s+)?(?:provided\s+)?records|internal\s+brand\s+fact\s+card)\b/gi;

const GENERIC_FACT_TITLE_SET = new Set([
  'product specs',
  'differentiators',
  'credentials',
  'case studies',
  'extra doc',
  'specifications',
  'overview',
  '核心产品与参数',
  '差异化卖点',
  '权威资质与背书',
  '真实客户案例',
  '补充长文档',
  '核心参数',
  '产品参数',
  '差异卖点',
  '权威资质',
  '资质背书',
  '客户案例',
]);

function stripFencedCodeBlocks(markdown: string): string {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const kept: string[] = [];
  let inFence = false;
  let fenceChar = '';
  for (const line of lines) {
    const trimmed = line.trim();
    if (!inFence && (trimmed.startsWith('```') || trimmed.startsWith('~~~'))) {
      inFence = true;
      fenceChar = trimmed.slice(0, 3);
      continue;
    }
    if (inFence) {
      if (trimmed.startsWith(fenceChar)) {
        inFence = false;
        fenceChar = '';
      }
      continue;
    }
    kept.push(line);
  }
  return kept.join('\n');
}

function escapeRegexLiteral(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 检测正文中是否泄露了内部事实卡标签、槽位枚举名、核验日志口径或特定事实卡标题。
 */
export function detectLeakedBrandFactTitles(
  markdown: string,
  brandFactTitles?: readonly string[],
): string[] {
  if (!markdown.trim()) return [];
  const prose = stripFencedCodeBlocks(markdown);
  const found: string[] = [];
  const seen = new Set<string>();
  const addHit = (label: string) => {
    const clean = label.trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    found.push(clean);
  };

  for (const match of prose.matchAll(INTERNAL_FACT_TAG_LEAK_RE)) {
    addHit(match[0]);
  }
  for (const match of prose.matchAll(INTERNAL_SLOT_ENUM_LEAK_RE)) {
    addHit(match[0]);
  }
  for (const match of prose.matchAll(INTERNAL_AUDIT_PHRASE_LEAK_RE)) {
    addHit(match[0]);
  }

  for (const rawTitle of brandFactTitles ?? []) {
    const title = rawTitle.replace(/\s+/g, ' ').trim();
    if (!title) continue;
    const lower = title.toLowerCase();
    if (GENERIC_FACT_TITLE_SET.has(lower)) continue;
    const hasCjk = /[\u4e00-\u9fff]/.test(title);
    if (hasCjk ? title.length < 5 : title.length < 8) continue;

    if (hasCjk) {
      if (prose.toLowerCase().includes(lower)) {
        addHit(title);
      }
    } else {
      const re = new RegExp(`\\b${escapeRegexLiteral(title)}\\b`, 'i');
      if (re.test(prose)) {
        addHit(title);
      }
    }
  }

  return found;
}

export type SelfUnderminingDisclaimerKind =
  'NO_HANDS_ON_EXPERIENCE' | 'CONVERSION_KILLER_DISCLAIMER';

export type SelfUnderminingDisclaimerHit = {
  kind: SelfUnderminingDisclaimerKind;
  matchedText: string;
  line: number;
};

type SelfUnderminingRule = {
  kind: SelfUnderminingDisclaimerKind;
  pattern: RegExp;
};

const SELF_UNDERMINING_DISCLAIMER_RULES: readonly SelfUnderminingRule[] = [
  // 1. Self-sabotaging non-hands-on / no-experience confessions (EN)
  {
    kind: 'NO_HANDS_ON_EXPERIENCE',
    pattern:
      /\bnot\s+(?:a\s+)?hands[- ]on\s+(?:measurements?|tests?|testing|results?|reviews?|experience)\b/gi,
  },
  {
    kind: 'NO_HANDS_ON_EXPERIENCE',
    pattern:
      /\bnot\s+(?:a\s+)?real[- ]world\s+(?:measurements?|tests?|testing|results?|benchmarks?)\b/gi,
  },
  {
    kind: 'NO_HANDS_ON_EXPERIENCE',
    pattern:
      /\bnot\s+(?:independent(?:ly)?\s+)?measured\s+(?:color|brightness|results?|performance|figures?|numbers?|data|specs?|benchmarks?)\b/gi,
  },
  {
    kind: 'NO_HANDS_ON_EXPERIENCE',
    pattern:
      /\b(?:purely|solely|strictly)\s+(?:based\s+on|derived\s+from)\s+(?:manufacturer|published|official|vendor)\s+(?:specs?|specifications?|data|claims?)\b/gi,
  },
  {
    kind: 'NO_HANDS_ON_EXPERIENCE',
    pattern:
      /\b(?:published|manufacturer)\s+specs?\s+rather\s+than\s+(?:hands[- ]on|real[- ]world|measured)\b/gi,
  },
  {
    kind: 'NO_HANDS_ON_EXPERIENCE',
    pattern:
      /\b(?:we\s+have\s+not|have\s+not|did\s+not|haven't|didn't)\s+(?:personally\s+|physically\s+)?(?:tested|measured|benchmarked)\s+(?:this|these|the)\s+(?:units?|models?|devices?|products?|monitors?|frames?)\b/gi,
  },
  // 2. Self-sabotaging non-hands-on confessions (ZH)
  {
    kind: 'NO_HANDS_ON_EXPERIENCE',
    pattern:
      /(?:本文|本篇|本评测|本指南|以下数据|上述数据)?(?:并非|不是)(?:真实|真机|上手|实际)?(?:实测|测试结果|测量结果|上手体验)/g,
  },
  {
    kind: 'NO_HANDS_ON_EXPERIENCE',
    pattern:
      /(?:仅|纯粹|完全)(?:基于|依据|来自)(?:厂商|官方|公开)(?:标称|参数|规格)(?:推演|整理|对比)?[，,]?(?:非|而非|并非)(?:实测|真机体验|实际测量)/g,
  },
  {
    kind: 'NO_HANDS_ON_EXPERIENCE',
    pattern: /(?:未经过|未经|并未进行|没有进行)(?:真实|真机|实际|上手)?(?:实测|真机体验|上手测试)/g,
  },
  // 3. Conversion-killing first-party disclaimers & "ask support before ordering" (EN)
  {
    kind: 'CONVERSION_KILLER_DISCLAIMER',
    pattern: /\bnot\s+a\s+(?:promise|guarantee)\s+that\s+[^.!?\n]{0,60}\bfree\s+forever\b/gi,
  },
  {
    kind: 'CONVERSION_KILLER_DISCLAIMER',
    pattern:
      /\b(?:confirm|verify|check)\b[^.!?\n]{0,40}\b(?:with\s+(?:customer\s+)?(?:support|service|sales|the\s+(?:brand|seller|vendor|merchant))|directly\s+with\s+(?:the\s+)?(?:brand|seller|vendor))\b[^.!?\n]{0,25}\bbefore\s+(?:ordering|buying|purchasing|checkout)\b/gi,
  },
  {
    kind: 'CONVERSION_KILLER_DISCLAIMER',
    pattern:
      /\b(?:contact|ask|reach\s+out\s+to)\s+(?:customer\s+)?(?:support|service|the\s+(?:brand|seller|vendor))\s+to\s+(?:confirm|verify|check)\b[^.!?\n]{0,45}\bbefore\s+(?:ordering|buying|purchasing)\b/gi,
  },
  {
    kind: 'CONVERSION_KILLER_DISCLAIMER',
    pattern:
      /\b(?:confirm|verify)\s+[^.!?\n]{0,35}\b(?:model|sku|variant|wall\s+mount|mounting\s+hardware|mount|box\s+contents|in[- ]box\s+accessories|accessories|packaging|regional|region|specs?|specifications?|warranty|subscription\s+terms|availability)\b[^.!?\n]{0,25}\bbefore\s+(?:ordering|buying|purchasing)\b/gi,
  },
  // 4. Conversion-killing disclaimers (ZH)
  {
    kind: 'CONVERSION_KILLER_DISCLAIMER',
    pattern:
      /(?:不|并不|并非)(?:承诺|保证)(?:未来|所有|全部|永久)[^。！？\n]{0,16}(?:永远免费|永久免费|一直免费)/g,
  },
  {
    kind: 'CONVERSION_KILLER_DISCLAIMER',
    pattern:
      /(?:下单前|购买前)(?:请)?(?:自行)?(?:联系客服|向客服|向商家|自行)?(?:核实|确认)[^。！？\n]{0,24}(?:型号|配置|配件|壁挂|包装|地区|版本|参数|是否包含)/g,
  },
  {
    kind: 'CONVERSION_KILLER_DISCLAIMER',
    pattern: /(?:联系客服|向客服|向商家)(?:核实|确认)[^。！？\n]{0,20}(?:后再下单|后再购买)/g,
  },
];

/**
 * 检测正文中会伤害第一方官网转化率或 E-E-A-T 可信度的自伤式免责声明与自曝非实测元表述（#500）。
 * 自动跳过围栏代码块与行内代码，线性扫描避免 ReDoS。
 */
export function detectSelfUnderminingDisclaimers(markdown: string): SelfUnderminingDisclaimerHit[] {
  if (!markdown || !markdown.trim()) return [];
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const results: SelfUnderminingDisclaimerHit[] = [];
  const seen = new Set<string>();
  let inFence = false;
  let fenceChar = '';

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
    const line = lines[lineIdx] ?? '';
    const trimmed = line.trim();
    if (!inFence && (trimmed.startsWith('```') || trimmed.startsWith('~~~'))) {
      inFence = true;
      fenceChar = trimmed.slice(0, 3);
      continue;
    }
    if (inFence) {
      if (trimmed.startsWith(fenceChar)) {
        inFence = false;
        fenceChar = '';
      }
      continue;
    }
    if (!trimmed) continue;

    for (const seg of splitInlineCodeSegments(line)) {
      if (seg.isCode || !seg.text.trim()) continue;
      for (const rule of SELF_UNDERMINING_DISCLAIMER_RULES) {
        const re = new RegExp(rule.pattern.source, rule.pattern.flags);
        for (const match of seg.text.matchAll(re)) {
          const matchedText = match[0].replace(/\s+/g, ' ').trim();
          if (!matchedText) continue;
          const dedupKey = `${lineIdx + 1}::${matchedText.toLowerCase()}`;
          if (seen.has(dedupKey)) continue;
          seen.add(dedupKey);
          results.push({
            kind: rule.kind,
            matchedText: matchedText.slice(0, 120),
            line: lineIdx + 1,
          });
        }
      }
    }
  }

  return results;
}

export type OwnedUrlRole = 'PRODUCT_PAGE' | 'HOMEPAGE_FALLBACK';

const OWNED_URL_LOCALE_SEGMENT_RE = /^[a-z]{2}(?:-[a-z]{2})?$/i;
const OWNED_URL_HOMEPAGE_SEGMENTS = new Set([
  'home',
  'index',
  'index.html',
  'index.htm',
  'default.aspx',
]);
const OWNED_URL_PDP_ROOT_RE = /^(?:products?|items?|models?|sku|pdp)$/i;
const OWNED_URL_COLLECTION_PAGE_ROOT_RE = /^(?:collections?|shop|store|series|pages?|compare)$/i;

function inspectOwnedUrlSpecificity(rawUrl: string): {
  role: OwnedUrlRole;
  tier: number;
  depth: number;
} {
  try {
    const parsed = new URL(rawUrl);
    const segments = parsed.pathname
      .split('/')
      .map((s) => s.trim())
      .filter(Boolean);
    if (segments.length === 0) {
      return { role: 'HOMEPAGE_FALLBACK', tier: 0, depth: 0 };
    }
    const firstLower = segments[0]!.toLowerCase();
    if (
      segments.length === 1 &&
      (OWNED_URL_HOMEPAGE_SEGMENTS.has(firstLower) || OWNED_URL_LOCALE_SEGMENT_RE.test(firstLower))
    ) {
      return { role: 'HOMEPAGE_FALLBACK', tier: 0, depth: 0 };
    }
    if (
      segments.length === 2 &&
      OWNED_URL_LOCALE_SEGMENT_RE.test(firstLower) &&
      OWNED_URL_HOMEPAGE_SEGMENTS.has(segments[1]!.toLowerCase())
    ) {
      return { role: 'HOMEPAGE_FALLBACK', tier: 0, depth: 0 };
    }

    const meaningful =
      segments.length >= 2 && OWNED_URL_LOCALE_SEGMENT_RE.test(firstLower)
        ? segments.slice(1)
        : segments;
    const head = meaningful[0] ?? '';

    if (meaningful.length >= 2 && OWNED_URL_PDP_ROOT_RE.test(head)) {
      return { role: 'PRODUCT_PAGE', tier: 4, depth: meaningful.length };
    }
    if (meaningful.length >= 2 && OWNED_URL_COLLECTION_PAGE_ROOT_RE.test(head)) {
      return { role: 'PRODUCT_PAGE', tier: 3, depth: meaningful.length };
    }
    if (
      meaningful.length >= 1 &&
      (OWNED_URL_PDP_ROOT_RE.test(head) || OWNED_URL_COLLECTION_PAGE_ROOT_RE.test(head))
    ) {
      return { role: 'PRODUCT_PAGE', tier: 2, depth: meaningful.length };
    }
    return { role: 'PRODUCT_PAGE', tier: 1, depth: meaningful.length };
  } catch {
    return { role: 'HOMEPAGE_FALLBACK', tier: 0, depth: 0 };
  }
}

/**
 * 判断自有官网白名单 URL 属于具体产品/专题落地页还是根域名首页兜底（#500）。
 */
export function classifyOwnedUrlRole(rawUrl: string): OwnedUrlRole {
  return inspectOwnedUrlSpecificity(rawUrl).role;
}

/**
 * 从品牌自有域名与事实卡文本中提取去重且合法的自有官网 https:// 白名单链接，
 * 并按具体度降序排序（单品 PDP / 集合页 / 专题页优先排在根域名首页之前，#500）。
 */
export function extractVerifiedOwnedUrls(
  ownedDomains: readonly string[],
  texts: readonly (string | null | undefined)[],
): string[] {
  const normalizedDomains: string[] = [];
  const seenDomains = new Set<string>();
  for (const raw of ownedDomains) {
    const norm = normalizeBrandDomain(raw);
    if (norm && !seenDomains.has(norm)) {
      seenDomains.add(norm);
      normalizedDomains.push(norm);
    }
  }
  if (normalizedDomains.length === 0) return [];

  const isOwnedHost = (host: string): boolean => {
    const cleanHost = normalizeBrandDomain(host);
    if (!cleanHost) return false;
    return normalizedDomains.some((d) => cleanHost === d || cleanHost.endsWith(`.${d}`));
  };

  const candidates: Array<{ url: string; tier: number; depth: number; order: number }> = [];
  const seenUrls = new Set<string>();
  const addUrl = (rawUrl: string) => {
    const cleaned = rawUrl.trim().replace(/[.,;:!?]+$/, '');
    if (!cleaned || cleaned.length > 512) return;
    try {
      const parsed = new URL(cleaned);
      if (parsed.protocol !== 'https:') return;
      if (!isOwnedHost(parsed.hostname)) return;
      const canonical = parsed.toString();
      if (!seenUrls.has(canonical)) {
        seenUrls.add(canonical);
        const spec = inspectOwnedUrlSpecificity(canonical);
        candidates.push({
          url: canonical,
          tier: spec.tier,
          depth: spec.depth,
          order: candidates.length,
        });
      }
    } catch {
      // ignore invalid URLs
    }
  };

  for (const text of texts) {
    if (!text) continue;
    const matches = text.match(/https:\/\/[^\s)>"'】）\]]+/gi) ?? [];
    for (const m of matches) {
      addUrl(m);
    }
  }

  for (const domain of normalizedDomains) {
    addUrl(`https://${domain}`);
  }

  candidates.sort((a, b) => b.tier - a.tier || b.depth - a.depth || a.order - b.order);

  return candidates.slice(0, 10).map((item) => item.url);
}

export type ArticleSeoMetadata = {
  seoTitle: string;
  metaDescription: string;
  slug: string;
};

function stripMarkdownForSeoDescription(markdown: string): string {
  const lines = stripFencedCodeBlocks(markdown).split('\n');
  const proseLines: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (
      trimmed.startsWith('#') ||
      trimmed.startsWith('|') ||
      trimmed.startsWith('>') ||
      /^[-*•]\s+/.test(trimmed) ||
      /^\d+[.、)]\s+/.test(trimmed) ||
      /^!\[/.test(trimmed)
    ) {
      continue;
    }
    const cleaned = trimmed
      .replace(/\[([^\]\n]+)\]\([^)\n]+\)/g, '$1')
      .replace(MISSING_FACT_CAPSULE_RE, '')
      .replace(/[*_`~]+/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleaned.length >= 20) {
      proseLines.push(cleaned);
    }
  }
  return proseLines.join(' ').replace(/\s+/g, ' ').trim();
}

export function fitCompleteSentenceMetaDescription(
  text: string,
  maxLen: number,
  isLatin: boolean,
): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  if (Array.from(cleaned).length <= maxLen) {
    const tail = cleaned.slice(-1);
    return /[.!?。！？]/.test(tail) ? cleaned : `${cleaned}${isLatin ? '.' : '。'}`;
  }

  const sentenceBoundaryRe = isLatin ? /(?<!\d)\.(?!\d)|[!?]/g : /[。！？.!?]/g;
  const sentences: string[] = [];
  let start = 0;
  let match: RegExpExecArray | null;
  while ((match = sentenceBoundaryRe.exec(cleaned)) !== null) {
    const end = match.index + match[0].length;
    const sentence = cleaned.slice(start, end).trim();
    if (sentence) sentences.push(sentence);
    start = end;
  }
  const rest = cleaned.slice(start).trim();
  if (rest) sentences.push(rest);

  let packed = '';
  const minComfort = maxLen > 160 ? Math.floor(maxLen * 0.72) : isLatin ? 120 : 60;
  for (const sentence of sentences) {
    const sep = packed ? (isLatin ? ' ' : '') : '';
    const candidate = `${packed}${sep}${sentence}`;
    if (Array.from(candidate).length <= maxLen) {
      packed = candidate;
      if (Array.from(packed).length >= minComfort) break;
    } else {
      break;
    }
  }

  if (packed) {
    const tail = packed.slice(-1);
    return /[.!?。！？]/.test(tail) ? packed : `${packed}${isLatin ? '.' : '。'}`;
  }

  const maxCut = Math.max(12, maxLen - 1);
  const minClauseCut = Math.max(12, Math.floor(maxLen * 0.5));
  const chars = Array.from(cleaned);
  const clauseBoundaryRe = isLatin ? /[,;:—–]/ : /[，；：、,;:—–]/;
  for (let i = Math.min(chars.length - 1, maxCut); i >= minClauseCut; i -= 1) {
    const ch = chars[i];
    if (!ch || !clauseBoundaryRe.test(ch)) continue;
    const prev = chars[i - 1] ?? '';
    const next = chars[i + 1] ?? '';
    if (ch === ':' && ((/\d/.test(prev) && /\d/.test(next)) || next === '/')) {
      continue;
    }
    if (ch === ',' && /\d/.test(prev) && /\d/.test(next)) {
      continue;
    }
    const rawClause = chars
      .slice(0, i)
      .join('')
      .replace(/[.!?。！？,，;；:：\s]+$/u, '')
      .trim();
    const clauseCandidate = isLatin ? stripTrailingDanglingLatinStopwords(rawClause) : rawClause;
    if (clauseCandidate) {
      return `${clauseCandidate}${isLatin ? '.' : '。'}`;
    }
  }

  const truncated = truncateAtWordBoundary(cleaned, maxCut).replace(
    /[.!?。！？,，;；:：…\s]+$/u,
    '',
  );
  return truncated ? `${truncated}…` : '';
}

const LATIN_QUESTION_INTRO_RE =
  /^(?:which|what|how|why|when|where|who|whom|whose|should|can|could|does|do|is|are|will|would)\b/i;

/**
 * 为写作台成稿生成独立 SEO 元信息（SEO Title / Meta Description / Slug）。
 */
export function buildArticleSeoMetadata(input: {
  market: GeoMarket;
  locale?: string | null;
  brandName?: string | null;
  title: string;
  targetPrompt?: string;
  contentMarkdown: string;
  seoTitle?: string | null;
  metaDescription?: string | null;
  slug?: string | null;
  year?: number;
}): ArticleSeoMetadata {
  const effectiveLocale = resolveEffectiveLocale(input.locale, input.market);
  const isLatin = getLocaleMeta(effectiveLocale).scriptFamily === 'LATIN';
  const titleMax = isLatin ? 60 : 30;
  const descMax = isLatin ? 155 : 85;
  const year = input.year ?? new Date().getUTCFullYear();

  const rawTitle = (
    input.seoTitle?.trim() ||
    input.title.trim() ||
    input.targetPrompt?.trim() ||
    'GEO Guide'
  )
    .replace(/\s+/g, ' ')
    .trim();

  let seoTitle = rawTitle;
  if (Array.from(seoTitle).length > titleMax) {
    const subtitleParts = seoTitle.split(/\s*(?:(?<!\d):|:(?!\d)|[：|｜—–]|\s-\s)\s*/);
    const mainHead = subtitleParts[0]?.trim() ?? '';
    const secondPart = subtitleParts[1]?.trim() ?? '';
    const yearTokenMatch = /\b(202\d)\b/.exec(seoTitle);
    const yearSuffix =
      yearTokenMatch && !mainHead.includes(yearTokenMatch[1]!) ? ` (${yearTokenMatch[1]})` : '';
    const mainHeadLen = Array.from(mainHead).length;
    const subtitleIsQuestionTail = Boolean(
      isLatin &&
      secondPart &&
      (LATIN_QUESTION_INTRO_RE.test(secondPart) || secondPart.includes('?')),
    );
    const minMainHeadLen = subtitleIsQuestionTail ? 12 : Math.floor(titleMax * 0.45);
    if (mainHead && mainHeadLen >= minMainHeadLen && mainHeadLen <= titleMax) {
      seoTitle =
        yearSuffix && Array.from(`${mainHead}${yearSuffix}`).length <= titleMax
          ? `${mainHead}${yearSuffix}`
          : mainHead;
    } else {
      const candidate = truncateAtWordBoundary(seoTitle, titleMax);
      const hasTruncatedQuestionAfterColon = Boolean(
        isLatin &&
        mainHead &&
        mainHeadLen >= 10 &&
        mainHeadLen <= titleMax &&
        !candidate.endsWith('?') &&
        /(?::|\s[-—–|]\s)\s*(?:which|what|how|why|when|where|who|should|can|does|do|is|are)\b/i.test(
          candidate,
        ),
      );
      seoTitle = hasTruncatedQuestionAfterColon
        ? yearSuffix && Array.from(`${mainHead}${yearSuffix}`).length <= titleMax
          ? `${mainHead}${yearSuffix}`
          : mainHead
        : candidate;
    }
  }

  const explicitDesc = input.metaDescription?.trim();
  const proseSource = explicitDesc || stripMarkdownForSeoDescription(input.contentMarkdown);
  const fallbackDesc = isLatin
    ? `${seoTitle} — verified specifications, comparison criteria, and practical buyer takeaways.`
    : `${seoTitle}：整理真实核心参数、竞品对比维度与实用选购避坑要点。`;
  const metaDescription = fitCompleteSentenceMetaDescription(
    proseSource || fallbackDesc,
    descMax,
    isLatin,
  );

  const explicitSlug = input.slug?.trim();
  let slugSource = explicitSlug || input.title;
  if (!explicitSlug && !/[a-zA-Z0-9]{2,}/.test(slugSource)) {
    const asciiTokens = [
      ...(input.brandName?.match(/[A-Za-z0-9]+/g) ?? []),
      ...(input.title.match(/[A-Za-z0-9]+/g) ?? []),
      String(year),
      'guide',
    ];
    slugSource = asciiTokens.join(' ');
  }
  const slug = slugifyAtWordBoundary(slugSource, 56);

  return { seoTitle, metaDescription, slug };
}

/**
 * 为导出 Markdown 附加标准 YAML Frontmatter（含 title / seoTitle / description / slug）。
 */
export function formatMarkdownWithFrontmatter(
  markdown: string,
  meta: {
    title: string;
    seoTitle?: string | null;
    metaDescription?: string | null;
    slug?: string | null;
    locale?: string | null;
  },
): string {
  const lines = [
    '---',
    `title: ${JSON.stringify(meta.title.trim())}`,
    ...(meta.seoTitle?.trim() ? [`seoTitle: ${JSON.stringify(meta.seoTitle.trim())}`] : []),
    ...(meta.metaDescription?.trim()
      ? [`description: ${JSON.stringify(meta.metaDescription.trim())}`]
      : []),
    ...(meta.slug?.trim() ? [`slug: ${JSON.stringify(meta.slug.trim())}`] : []),
    ...(meta.locale?.trim() ? [`locale: ${JSON.stringify(meta.locale.trim())}`] : []),
    '---',
    '',
  ];
  return `${lines.join('\n')}${markdown.trimStart()}`;
}

// ==================== Zod Schemas & DTOs ====================

export const geoOutlineHeadingSchema = z.object({
  heading: z.string().trim().min(1, '请填写小节标题').max(160),
  intent: z.string().trim().max(300).default(''),
  fanOutRef: z.string().trim().max(200).optional(),
});

export type GeoOutlineHeading = z.infer<typeof geoOutlineHeadingSchema>;

const optionalStudioProductLineBodySchema = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? null : value),
  z.string().trim().regex(BRAND_ID_PATTERN, '产品线编号不合法').nullable().optional(),
);

const optionalStudioProductLineQuerySchema = z.preprocess(
  (value) =>
    value === null || (typeof value === 'string' && value.trim() === '') ? undefined : value,
  z.string().trim().regex(BRAND_ID_PATTERN, '产品线编号不合法').optional(),
);

export const geoArticleStreamSchema = z
  .object({
    market: z.enum(GEO_MARKETS),
    productLineId: optionalStudioProductLineBodySchema,
    briefId: z.string().trim().min(1).max(64).optional(),
    recipe: z.enum(GEO_RECIPES),
    targetFormat: z.enum(GEO_TARGET_FORMATS).optional(),
    targetLocale: z.enum(SUPPORTED_LOCALE_CODES).optional(),
    targetPrompt: z.string().trim().min(2, '目标问题至少 2 字').max(300),
    title: z.string().trim().min(1).max(120).optional(),
    outlineH2: z.array(geoOutlineHeadingSchema).max(15).optional(),
    targetFanOuts: z.array(z.string().trim().min(1).max(200)).max(20).optional(),
    sourceCitationUrl: z.string().trim().url().max(2048).optional(),
    pastedReferenceText: z.string().trim().max(50_000).optional(),
    wordCountTarget: z.number().int().min(GEO_WORD_COUNT_MIN).max(GEO_WORD_COUNT_MAX).optional(),
    customToneNote: z.string().trim().max(500).optional(),
  })
  .refine(
    (val) => !val.targetFormat || targetFormatsForMarket(val.market).includes(val.targetFormat),
    {
      message: '目标阵地形态与所选市场不匹配',
      path: ['targetFormat'],
    },
  );

export type GeoArticleStreamInput = z.input<typeof geoArticleStreamSchema>;

export const geoArticleUpdateSchema = z
  .object({
    title: z.string().trim().min(1).max(120).optional(),
    seoTitle: z.string().trim().max(120).nullable().optional(),
    metaDescription: z.string().trim().max(320).nullable().optional(),
    slug: z.string().trim().max(100).nullable().optional(),
    contentMarkdown: z.string().max(100_000).optional(),
    contentHtml: z.string().max(150_000).optional(),
    outlineJson: z.array(geoOutlineHeadingSchema).max(15).optional(),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
    status: z.enum(GEO_ARTICLE_STATUSES).optional(),
    usedMediaIds: z.array(z.string().trim().min(1).max(64)).max(50).optional(),
  })
  .refine((val) => Object.keys(val).length > 0, '至少修改一项文章内容');

export type GeoArticleUpdateInput = z.infer<typeof geoArticleUpdateSchema>;

export const geoArticleListQuerySchema = z.object({
  market: z.enum(GEO_MARKETS).optional(),
  productLineId: optionalStudioProductLineQuerySchema,
  status: z.enum(GEO_ARTICLE_STATUSES).optional(),
  publishFilter: z.enum(GEO_ARTICLE_PUBLISH_FILTERS).optional(),
  tag: z.string().trim().min(1).max(40).optional(),
  briefId: z.string().trim().min(1).max(64).optional(),
  batchJobId: z.string().trim().min(1).max(64).optional(),
  keyword: z.string().trim().min(1).max(80).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
});

export type GeoArticleListQuery = z.infer<typeof geoArticleListQuerySchema>;

export const geoBatchListQuerySchema = z.object({
  market: z.enum(GEO_MARKETS).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export type GeoBatchListQuery = z.infer<typeof geoBatchListQuerySchema>;

export const geoRewriteSectionSchema = z.object({
  selectedText: z.string().trim().min(1, '请先选中需要改写的段落').max(4000),
  action: z.enum(GEO_REWRITE_ACTIONS),
  instruction: z.string().trim().max(300).optional(),
  surroundingContext: z.string().trim().max(2000).optional(),
});

export type GeoRewriteSectionInput = z.infer<typeof geoRewriteSectionSchema>;

export const geoHumanizeArticleSchema = z.object({
  preset: z.enum(HUMANIZE_PRESETS).optional(),
  scope: z.literal('FULL').default('FULL'),
});

export type GeoHumanizeArticleInput = z.input<typeof geoHumanizeArticleSchema>;
export type ParsedGeoHumanizeArticleInput = z.infer<typeof geoHumanizeArticleSchema>;

export const geoBatchCreateSchema = z
  .object({
    market: z.enum(GEO_MARKETS),
    briefIds: z
      .array(z.string().trim().min(1).max(64))
      .min(GEO_BATCH_MIN, `批量生成至少勾选 ${GEO_BATCH_MIN} 条意见卡`)
      .max(GEO_BATCH_MAX, `单次批量生成最多 ${GEO_BATCH_MAX} 篇`)
      .refine((ids) => new Set(ids).size === ids.length, '批量生成的意见卡不能重复'),
    recipe: z.enum(GEO_RECIPES).optional(),
    targetFormat: z.enum(GEO_TARGET_FORMATS).optional(),
    targetLocale: z.enum(SUPPORTED_LOCALE_CODES).optional(),
    wordCountTarget: z.number().int().min(GEO_WORD_COUNT_MIN).max(GEO_WORD_COUNT_MAX).optional(),
    lengthPreset: z.enum(GEO_LENGTH_PRESETS).optional(),
  })
  .refine(
    (val) => !val.targetFormat || targetFormatsForMarket(val.market).includes(val.targetFormat),
    {
      message: '目标阵地形态与所选市场不匹配',
      path: ['targetFormat'],
    },
  );

export type GeoBatchCreateInput = z.infer<typeof geoBatchCreateSchema>;

export const promptPreferenceSchema = z.object({
  customToneNote: z.string().trim().max(1000).nullable().optional(),
  customForbiddenWords: z.array(z.string().trim().min(1).max(60)).max(100).optional(),
  recipeOverrides: z.record(z.string(), z.string().max(2000)).nullable().optional(),
});

export type PromptPreferenceInput = z.infer<typeof promptPreferenceSchema>;

export type GeoArticleRecord = {
  id: string;
  brandId: string;
  brandMarketId: string;
  productLineId?: string | null;
  market: GeoMarket;
  briefId: string | null;
  batchJobId: string | null;
  recipe: GeoRecipe;
  targetFormat: GeoTargetFormat;
  targetLocale?: SupportedLocale | null;
  title: string;
  seoTitle?: string | null;
  metaDescription?: string | null;
  slug?: string | null;
  targetPrompt: string;
  outlineJson: GeoOutlineHeading[];
  contentMarkdown: string;
  contentHtml: string;
  schemaJsonLd: Record<string, unknown>;
  llmsTxtSnippet: string | null;
  geoScore: number;
  geoScoreDetail: Record<string, unknown>;
  tags: string[];
  status: GeoArticleStatus;
  model: string | null;
  tokensIn: number | null;
  tokensOut: number | null;
  complianceFlags: GeoComplianceFlag[];
  publishRecordCount?: number;
  hasCrawlAlert?: boolean;
  createdAt: string;
  updatedAt: string;
};

export type GeoArticleListResponse = {
  items: GeoArticleRecord[];
  total: number;
};

export type GeoRewriteSectionResponse = {
  rewrittenText: string;
  action: GeoRewriteAction;
  complianceFlags: GeoComplianceFlag[];
  model: string;
  tokensIn: number;
  tokensOut: number;
};

export type GeoHumanizeArticleResponse = {
  markdown: string;
  preset: HumanizePreset;
  before: AiTasteReport;
  after: AiTasteReport;
  factCheck: FactPreservationResult;
  revertedBlocks: number[];
  geoScoreProtected: boolean;
  complianceFlags: GeoComplianceFlag[];
  model: string;
  tokensIn: number;
  tokensOut: number;
};

export type GeoBatchJobRecord = {
  id: string;
  brandId: string;
  brandMarketId: string;
  market: GeoMarket;
  briefIds: string[];
  total: number;
  doneCount: number;
  failCount: number;
  unitPrice: number;
  reservationId: string | null;
  status: TaskStatusName;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
  finishedAt: string | null;
};

export type GeoBatchJobListResponse = {
  items: GeoBatchJobRecord[];
  total: number;
};

export type PromptPreferenceRecord = {
  customToneNote: string | null;
  customForbiddenWords: string[];
  recipeOverrides: Record<string, string> | null;
  updatedAt: string | null;
};

export type GeoStreamMetaEvent = {
  reservationId: string;
  unitPrice: number;
  billingMode: 'SHADOW' | 'STRICT';
  market: GeoMarket;
  recipe: GeoRecipe;
  targetFormat: GeoTargetFormat;
  productLineId?: string | null;
  matchedFactIds: string[];
};

export type GeoStreamDeltaEvent = {
  text: string;
};

export type GeoStreamCompleteEvent = {
  article: GeoArticleRecord;
  geoScore: number;
  geoScoreDetail: Record<string, unknown>;
  schemaJsonLd: Record<string, unknown>;
  llmsTxtSnippet: string | null;
};

export type GeoStreamErrorEvent = {
  code: number;
  msg: string;
  refunded: boolean;
};
