import { SPEC_METRIC_RE, extractSpecTokens } from './spec-metrics';

export const HUMANIZE_PRESETS = ['EDITORIAL', 'REVIEWER', 'COMMUNITY'] as const;
export type HumanizePreset = (typeof HUMANIZE_PRESETS)[number];

export const HUMANIZE_PRESET_LABELS: Record<HumanizePreset, string> = {
  EDITORIAL: '专业编辑',
  REVIEWER: '真实评测',
  COMMUNITY: '社区原生',
};

export function defaultHumanizePresetForFormat(targetFormat?: string | null): HumanizePreset {
  switch (targetFormat) {
    case 'CN_DEEP_REVIEW':
      return 'REVIEWER';
    case 'CN_COMMUNITY_QA':
    case 'GLOBAL_COMMUNITY_DISCUSSION':
      return 'COMMUNITY';
    case 'GLOBAL_AUTHORITY_GUIDE':
    default:
      return 'EDITORIAL';
  }
}

export const AI_TASTE_CATEGORIES = [
  'STAGING',
  'CONSULTANT_JARGON',
  'INFLATION',
  'RHYTHM_PUNCTUATION',
  'FORMATTING_TEMPLATE',
  'MODEL_RESIDUE',
] as const;

export type AiTasteCategory = (typeof AI_TASTE_CATEGORIES)[number];
export type AiTasteSeverity = 'high' | 'medium' | 'low';

export type AiTasteHit = {
  category: AiTasteCategory;
  label: string;
  excerpt: string;
  start: number;
  end: number;
  severity: AiTasteSeverity;
};

export type AiTasteStats = {
  unitCount: number;
  sentenceCount: number;
  burstinessScore: number;
  emDashCount: number;
  emDashPer300: number;
  boldLeadBulletRatio: number;
  hitsPerThousand: number;
};

export type AiTasteReport = {
  naturalness: number;
  hits: AiTasteHit[];
  stats: AiTasteStats;
  summaryTags: string[];
};

type PatternRule = {
  category: AiTasteCategory;
  label: string;
  severity: AiTasteSeverity;
  pattern: RegExp;
  lang: 'en' | 'zh' | 'all';
};

const STRONG_AI_TASTE_RULES: ReadonlyArray<PatternRule> = [
  // === English rules (inspired by blader/humanizer) ===
  {
    category: 'STAGING',
    label: '机械否定对立句式 (Not just X, but Y)',
    severity: 'high',
    lang: 'en',
    pattern:
      /\b(?:(?:it|this|that)(?:['’]s|\s+is)\s+)?not\s+(?:just|merely|simply|only)\s+[^.,;\n]{2,60}[,;—–-]\s*(?:(?:it|this)(?:['’]s|\s+is)|but(?:\s+also)?|rather)\b/gi,
  },
  {
    category: 'STAGING',
    label: 'AI 铺垫开场 / 煽情金句收尾',
    severity: 'high',
    lang: 'en',
    pattern:
      /\b(?:here['’]s the thing|let['’]s delve into|at its core|honestly,|let that sink in|the future looks bright|exciting times lie ahead|game[- ]changer)\b/gi,
  },
  {
    category: 'STAGING',
    label: '空气靶子预判辩护 (I’m not saying... but)',
    severity: 'medium',
    lang: 'en',
    pattern: /\bi['’]m not saying\b[^.\n]{2,60}\bbut\b/gi,
  },
  {
    category: 'INFLATION',
    label: '英文 AI 高频词与意义拔高',
    severity: 'high',
    lang: 'en',
    pattern:
      /\b(?:delve(?:s|d|ing)?|tapestry|testament to|ever-evolving landscape|pivotal moment|groundbreaking|seamless(?:ly)?|realm|beacon|intricate|underscore(?:s|d|ing)?|elevate(?:s|d|ing)?|unlock(?:s|ed|ing)?\s+(?:the\s+)?(?:full\s+)?potential)\b/gi,
  },
  {
    category: 'INFLATION',
    label: '英文空泛开篇/总结套话',
    severity: 'high',
    lang: 'en',
    pattern:
      /\b(?:in today['’]s fast-paced digital world|in conclusion,?\s*it is worth noting)\b/gi,
  },

  // === Chinese rules (inspired by weijt606/anti-vibe-writing) ===
  {
    category: 'CONSULTANT_JARGON',
    label: '大厂顾问黑话（赋能/抓手/闭环）',
    severity: 'high',
    lang: 'zh',
    pattern:
      /(?:深度赋能|全面赋能|赋能|核心抓手|抓手|生态闭环|商业闭环|全链路闭环|价值沉淀|拉通|颗粒度对齐|组合拳|底层逻辑|方法论|生态协同|全面重塑|价值洼地|降本增效)/g,
  },
  {
    category: 'STAGING',
    label: '中文机械“不仅是…更是…”结构',
    severity: 'high',
    lang: 'zh',
    pattern: /(?:这)?不仅仅?是[^，。；\n]{2,30}[，,]更是/g,
  },
  {
    category: 'STAGING',
    label: '虚假平衡（一方面…另一方面…）',
    severity: 'medium',
    lang: 'zh',
    pattern: /一方面[^。！？\n]{4,60}另一方面/g,
  },
  {
    category: 'STAGING',
    label: '中文套话开篇 / 空洞升华收尾',
    severity: 'high',
    lang: 'zh',
    pattern:
      /(?:综上所述|总而言之|不言而喻|毋庸置疑|众所周知|在数字化浪潮下|随着科技的飞速发展|随着人工智能的快速发展|让我们共同迎接)/g,
  },
  {
    category: 'RHYTHM_PUNCTUATION',
    label: '机械“首先/其次/最后”排比',
    severity: 'medium',
    lang: 'zh',
    pattern: /首先[，,][^。！？\n]{4,80}其次[，,][^。！？\n]{4,80}(?:最后|再次)[，,]/g,
  },

  // === Universal residue ===
  {
    category: 'MODEL_RESIDUE',
    label: '模型或检索残渣标记',
    severity: 'high',
    lang: 'all',
    pattern:
      /(?:oaicite|turn\d+search\d+|\[cite:\s*\d+\]|As an AI(?:\s+language model)?|I hope this helps!?|好的[，,]以下为您|以下为您整理)/gi,
  },
  {
    category: 'MODEL_RESIDUE',
    label: '标题装饰 Emoji',
    severity: 'medium',
    lang: 'all',
    pattern: /^(?:#{2,4}\s+)[🚀💡📌✨🔥🎯🌟⚡]+/gm,
  },
];

const MISSING_FACT_SLOT_RE =
  /(?:\[(?:待补充|TBD|To be verified)(?:[:：]\s*[^\]\n]{1,120})?\](?:\([^)\n]{1,200}\))?|【(?:待补充|TBD|To be verified)(?:[:：]\s*[^】\n]{1,120})?】|［(?:待补充|TBD|To be verified)(?:[:：]\s*[^］\n]{1,120})?］)/gi;

const GFM_TABLE_DELIM_RE = /^\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?$/;
const DECORATIVE_HEADING_EMOJI_RE = /^(#{2,4}\s+)[🚀💡📌✨🔥🎯🌟⚡]+\s*/gm;
const STANDALONE_RESIDUE_LINE_RE =
  /^\s*(?:As an AI(?:\s+language model)?[^.\n]*\.?|I hope this helps!?|Let me know if you have any other questions!?)\s*$/gim;
const INLINE_RESIDUE_TOKEN_RE =
  /(?:【\d+†[^】\n]{1,40}】|\[cite:\s*\d+\]|\bturn\d+search\d+\b|\boaicite\b)/gi;

function maskRange(chars: string[], start: number, end: number): void {
  for (let i = start; i < end; i += 1) {
    if (chars[i] !== '\n') {
      chars[i] = ' ';
    }
  }
}

/**
 * Produces a 1:1 character-aligned masked string where code blocks, inline code,
 * URLs, and link/image destinations are replaced with spaces so hit offsets stay exact
 * against the original markdown while avoiding false positives on technical payloads.
 */
function maskNonProseForScan(markdown: string): string {
  const normalized = markdown.replace(/\r\n?/g, '\n');
  const chars = Array.from(normalized);
  const len = normalized.length;

  // Mask fenced code blocks line-by-line
  let pos = 0;
  let inFence = false;
  while (pos < len) {
    const nl = normalized.indexOf('\n', pos);
    const lineEnd = nl === -1 ? len : nl;
    const trimmed = normalized.slice(pos, lineEnd).trim();
    if (trimmed.startsWith('```')) {
      maskRange(chars, pos, lineEnd);
      inFence = !inFence;
    } else if (inFence) {
      maskRange(chars, pos, lineEnd);
    }
    if (nl === -1) break;
    pos = nl + 1;
  }

  const reMasked = chars.join('');
  const chars2 = Array.from(reMasked);

  // Inline code spans
  const inlineCodeRe = /`[^`\n]+`/g;
  let m: RegExpExecArray | null;
  while ((m = inlineCodeRe.exec(reMasked)) !== null) {
    maskRange(chars2, m.index, m.index + m[0].length);
  }

  // Markdown links/images destination `(url)`
  const linkDestRe = /(!?\[[^\]\n]*\])(\([^)\n]+\))/g;
  while ((m = linkDestRe.exec(reMasked)) !== null) {
    const destStart = m.index + m[1]!.length;
    maskRange(chars2, destStart, destStart + m[2]!.length);
  }

  // Standalone raw URLs
  const rawUrlRe = /https?:\/\/[^\s)>"'】）]+/gi;
  while ((m = rawUrlRe.exec(reMasked)) !== null) {
    maskRange(chars2, m.index, m.index + m[0].length);
  }

  return chars2.join('');
}

function countLanguageUnits(text: string): number {
  const cjkChars = (text.match(/[\u4e00-\u9fff\u3040-\u30ff]/g) ?? []).length;
  const asciiWords = (text.match(/\b[A-Za-z0-9][A-Za-z0-9'’._-]*\b/g) ?? []).length;
  return Math.max(1, cjkChars + asciiWords);
}

function resolveLangScope(
  masked: string,
  locale?: string,
  market?: 'CN' | 'GLOBAL',
): 'en' | 'zh' | 'all' {
  if (locale?.toLowerCase().startsWith('zh') || market === 'CN') {
    const asciiLetters = (masked.match(/[A-Za-z]/g) ?? []).length;
    const cjkChars = (masked.match(/[\u4e00-\u9fff]/g) ?? []).length;
    return cjkChars > 0 || asciiLetters < 40 ? 'zh' : 'all';
  }
  if (locale?.toLowerCase().startsWith('en') || market === 'GLOBAL') {
    const cjkChars = (masked.match(/[\u4e00-\u9fff]/g) ?? []).length;
    return cjkChars === 0 ? 'en' : 'all';
  }
  return 'all';
}

function computeSentenceBurstiness(masked: string): {
  sentenceCount: number;
  burstinessScore: number;
} {
  const proseLines = masked
    .split('\n')
    .filter((line) => {
      const t = line.trim();
      if (!t) return false;
      if (
        t.startsWith('#') ||
        t.startsWith('|') ||
        t.startsWith('>') ||
        /^[-*•]\s+/.test(t) ||
        /^\d+[.、)]\s+/.test(t)
      ) {
        return false;
      }
      return true;
    })
    .join('\n');

  const sentences = proseLines
    .split(/[。！？!?\n]+|(?<!\d)\.(?!\d)/)
    .map((s) => s.trim())
    .filter((s) => countLanguageUnits(s) >= 4);

  if (sentences.length === 0) {
    return { sentenceCount: 0, burstinessScore: 1 };
  }
  if (sentences.length < 4) {
    return { sentenceCount: sentences.length, burstinessScore: 0.45 };
  }

  const lengths = sentences.map((s) => countLanguageUnits(s));
  const mean = lengths.reduce((sum, v) => sum + v, 0) / lengths.length;
  if (mean <= 0) {
    return { sentenceCount: sentences.length, burstinessScore: 0 };
  }
  const variance = lengths.reduce((sum, v) => sum + (v - mean) ** 2, 0) / lengths.length;
  const cv = Math.sqrt(variance) / mean;
  return {
    sentenceCount: sentences.length,
    burstinessScore: Math.round(cv * 100) / 100,
  };
}

/**
 * Evaluates AI-generation tells in EN/ZH Markdown without affecting the core
 * 0-100 GEO citation readiness score.
 */
export function analyzeAiTaste(
  markdown: string,
  options?: { locale?: string; market?: 'CN' | 'GLOBAL' },
): AiTasteReport {
  const normalized = markdown.replace(/\r\n?/g, '\n');
  if (!normalized.trim()) {
    return {
      naturalness: 100,
      hits: [],
      stats: {
        unitCount: 0,
        sentenceCount: 0,
        burstinessScore: 1,
        emDashCount: 0,
        emDashPer300: 0,
        boldLeadBulletRatio: 0,
        hitsPerThousand: 0,
      },
      summaryTags: [],
    };
  }

  const masked = maskNonProseForScan(normalized);
  const langScope = resolveLangScope(masked, options?.locale, options?.market);
  const unitCount = countLanguageUnits(masked);

  const hits: AiTasteHit[] = [];
  const seenSpans = new Set<string>();

  for (const rule of STRONG_AI_TASTE_RULES) {
    if (langScope !== 'all' && rule.lang !== 'all' && rule.lang !== langScope) {
      continue;
    }
    const re = new RegExp(rule.pattern.source, rule.pattern.flags);
    let m: RegExpExecArray | null;
    while ((m = re.exec(masked)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      const key = `${start}:${end}`;
      if (seenSpans.has(key)) continue;
      seenSpans.add(key);
      hits.push({
        category: rule.category,
        label: rule.label,
        excerpt: normalized.slice(start, end).trim() || m[0].trim(),
        start,
        end,
        severity: rule.severity,
      });
    }
  }

  // Density-gated em-dash check (avoids false positives on sparse editorial dashes)
  const emDashMatches: Array<{ start: number; end: number }> = [];
  const emDashRe = /(?:——|—)/g;
  let dashMatch: RegExpExecArray | null;
  while ((dashMatch = emDashRe.exec(masked)) !== null) {
    emDashMatches.push({ start: dashMatch.index, end: dashMatch.index + dashMatch[0].length });
  }
  const emDashCount = emDashMatches.length;
  const emDashPer300 = Math.round((emDashCount / Math.max(1, unitCount)) * 300 * 100) / 100;
  if (emDashCount >= 3 && emDashPer300 > 1.5) {
    for (const d of emDashMatches.slice(0, 5)) {
      const excerpt = normalized
        .slice(Math.max(0, d.start - 8), Math.min(normalized.length, d.end + 8))
        .trim();
      hits.push({
        category: 'RHYTHM_PUNCTUATION',
        label: '破折号高密度滥用',
        excerpt,
        start: d.start,
        end: d.end,
        severity: 'medium',
      });
    }
  }

  // Mechanical bold-lead bullet check (`- **Feature**: ...` >= 4 bullets and > 80%)
  const bulletOffsets: Array<{ start: number; end: number; boldLead: boolean; text: string }> = [];
  let lineOffset = 0;
  for (const rawLine of masked.split('\n')) {
    const origLine = normalized.slice(lineOffset, lineOffset + rawLine.length);
    if (/^\s*[-*•]\s+\S/.test(rawLine)) {
      const boldLead = /^\s*[-*•]\s+\*\*[^*\n]{1,28}\*\*\s*[:：]/.test(origLine);
      bulletOffsets.push({
        start: lineOffset,
        end: lineOffset + rawLine.length,
        boldLead,
        text: origLine.trim(),
      });
    }
    lineOffset += rawLine.length + 1;
  }
  const boldLeadCount = bulletOffsets.filter((b) => b.boldLead).length;
  const boldLeadBulletRatio =
    bulletOffsets.length > 0 ? Math.round((boldLeadCount / bulletOffsets.length) * 100) / 100 : 0;
  if (bulletOffsets.length >= 4 && boldLeadBulletRatio > 0.8) {
    const firstBold = bulletOffsets.find((b) => b.boldLead);
    if (firstBold) {
      hits.push({
        category: 'FORMATTING_TEMPLATE',
        label: '列表首词机械加粗模板',
        excerpt: firstBold.text.slice(0, 48),
        start: firstBold.start,
        end: firstBold.end,
        severity: 'medium',
      });
    }
  }

  // Monotonous sentence cadence check
  const { sentenceCount, burstinessScore } = computeSentenceBurstiness(masked);
  if (sentenceCount >= 6 && burstinessScore < 0.22) {
    hits.push({
      category: 'RHYTHM_PUNCTUATION',
      label: '句长过于均等缺少起伏',
      excerpt: `平均句长方差系数 ${burstinessScore.toFixed(2)}`,
      start: 0,
      end: 0,
      severity: 'low',
    });
  }

  hits.sort((a, b) => a.start - b.start || a.end - b.end);

  const penaltyBySeverity: Record<AiTasteSeverity, number> = {
    high: 10,
    medium: 6,
    low: 4,
  };
  const totalPenalty = hits.reduce((sum, h) => sum + penaltyBySeverity[h.severity], 0);
  const naturalness = Math.max(0, Math.min(100, 100 - totalPenalty));
  const hitsPerThousand = Math.round((hits.length / Math.max(1, unitCount)) * 1000 * 10) / 10;

  const summaryTags: string[] = [];
  for (const h of hits) {
    if (!summaryTags.includes(h.label)) {
      summaryTags.push(h.label);
      if (summaryTags.length >= 3) break;
    }
  }

  return {
    naturalness,
    hits,
    stats: {
      unitCount,
      sentenceCount,
      burstinessScore,
      emDashCount,
      emDashPer300,
      boldLeadBulletRatio,
      hitsPerThousand,
    },
    summaryTags,
  };
}

/**
 * Deterministic zero-cost cleaner that strips residual model/citation tokens
 * and decorative heading emojis while preserving code blocks, images, tables, and [TBD] slots.
 */
export function stripModelResidue(markdown: string): string {
  if (!markdown) return '';
  const normalized = markdown.replace(/\r\n?/g, '\n');

  // Preserve fenced code blocks untouched
  const lines = normalized.split('\n');
  const codeBlocks: string[] = [];
  const placeholderPrefix = '__GM_CODE_BLK_';
  const rebuilt: string[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (line.trim().startsWith('```')) {
      const buf = [line];
      i += 1;
      while (i < lines.length) {
        buf.push(lines[i]!);
        if (lines[i]!.trim().startsWith('```')) break;
        i += 1;
      }
      const idx = codeBlocks.length;
      codeBlocks.push(buf.join('\n'));
      rebuilt.push(`${placeholderPrefix}${idx}__`);
      continue;
    }
    rebuilt.push(line);
  }

  let out = rebuilt.join('\n');
  out = out
    .replace(DECORATIVE_HEADING_EMOJI_RE, '$1')
    .replace(INLINE_RESIDUE_TOKEN_RE, '')
    .replace(STANDALONE_RESIDUE_LINE_RE, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  for (let i = 0; i < codeBlocks.length; i += 1) {
    out = out.replaceAll(`${placeholderPrefix}${i}__`, codeBlocks[i]!);
  }
  return out;
}

/**
 * Compact anti-AI directive injected into writer/rewriter system prompts.
 */
export function buildAntiAiDirective(options: {
  locale?: string;
  market?: 'CN' | 'GLOBAL';
  preset?: HumanizePreset;
}): string {
  const isZh =
    options.locale?.toLowerCase().startsWith('zh') ||
    (!options.locale && options.market !== 'GLOBAL');
  const preset = options.preset ?? 'EDITORIAL';

  if (isZh) {
    const presetLine =
      preset === 'COMMUNITY'
        ? '语态：像真人玩家/长期用户的真实分享，短句为主，可用克制括号补充真实吐槽或前提，严禁广告口吻。'
        : preset === 'REVIEWER'
          ? '语态：像一线测评编辑，长短句错落有致，给出清晰取舍与“谁不适合买”的边界判断。'
          : '语态：像资深行业技术编辑，克制准确，少用修饰词，多给可核对的判断与边界。';

    return [
      '反 AI 味与真实表达规约：',
      '1. 严禁大厂顾问黑话（赋能、抓手、闭环、打通、沉淀、矩阵、拉通、底层逻辑、方法论、降本增效）。',
      '2. 严禁“这不仅仅是…更是…”、“一方面…另一方面…”伪平衡、以及“在数字化浪潮下/综上所述/让我们共同迎接”等套话；禁止“首先/其次/最后”机械排比。',
      '3. 严禁标题加 Emoji；列表项禁止千篇一律“**加粗词**：解释”；全文严格限制破折号（——）使用。',
      '4. 句长要有节奏起伏；禁止反复“请查阅说明书”类免责废话；给出“不适合谁”时优先承接同品牌更适配的机型。',
      presetLine,
    ].join('\n');
  }

  const presetLine =
    preset === 'COMMUNITY'
      ? 'Voice: experienced forum buyer; plain words, candid caveats, zero hype.'
      : preset === 'REVIEWER'
        ? 'Voice: hands-on reviewer; mix crisp verdicts with real test conditions and caveats.'
        : 'Voice: senior technical editor; direct, unsensational, grounded in measured specs.';

  return [
    'Anti-AI Prose Rules:',
    '1. Ban "not just X, but Y", filler openers ("Here\'s the thing", "Let\'s delve into"), and hype closers ("Let that sink in", "game-changer").',
    '2. Ban AI buzzwords (delve, tapestry, testament to, landscape, pivotal, seamless, realm, beacon, elevate).',
    '3. Keep em-dashes (—) < 1 per 300 words; avoid "**Bold**:" on every bullet or forced triplets.',
    '4. Vary sentence length, avoid "check the manual" hedging, and pair skip advice with a fitting sibling model if available.',
    presetLine,
  ].join('\n');
}

// ==================== Block-Level Fact-Lock & Restoration ====================

export type LockedBlockToken = {
  token: string;
  value: string;
};

export type LockedBlock = {
  index: number;
  kind: 'locked' | 'prose';
  separatorBefore: string;
  original: string;
  masked: string;
  tokens: LockedBlockToken[];
};

export type MarkdownLockSession = {
  blocks: LockedBlock[];
  tokenMap: Record<string, string>;
};

function isGfmDelimiterLine(line: string | undefined): boolean {
  if (!line || !line.includes('|') || !line.includes('---')) return false;
  return GFM_TABLE_DELIM_RE.test(line.trim());
}

function isStandaloneImageLine(line: string): boolean {
  return /^!\[[^\]]*\]\([^)\n]+\)\s*$/.test(line.trim());
}

function isFaqQuestionPrefixLine(line: string): boolean {
  return /^\s*(?:\*\*)?(?:Q|问)\s*\d*\s*[:：]/i.test(line);
}

type RawSegment = {
  kind: 'locked' | 'prose';
  separatorBefore: string;
  original: string;
};

function splitMarkdownIntoBlocks(markdown: string): RawSegment[] {
  const normalized = markdown.replace(/\r\n?/g, '\n');
  if (!normalized.trim()) return [];

  const lines = normalized.split('\n');
  const segments: RawSegment[] = [];
  let pendingNewlines = 0;

  const pushSegment = (kind: 'locked' | 'prose', text: string) => {
    const separatorBefore = segments.length === 0 ? '' : '\n'.repeat(Math.max(1, pendingNewlines));
    segments.push({ kind, separatorBefore, original: text });
    pendingNewlines = 0;
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    const trimmed = line.trim();

    if (!trimmed) {
      pendingNewlines += 1;
      i += 1;
      continue;
    }

    if (segments.length > 0 && pendingNewlines === 0) {
      pendingNewlines = 1;
    }

    // 1. Fenced code block
    if (trimmed.startsWith('```')) {
      const buf = [line];
      i += 1;
      while (i < lines.length) {
        buf.push(lines[i]!);
        if (lines[i]!.trim().startsWith('```')) {
          i += 1;
          break;
        }
        i += 1;
      }
      pushSegment('locked', buf.join('\n'));
      continue;
    }

    // 2. Headings (#..######)
    if (/^#{1,6}\s+/.test(trimmed)) {
      pushSegment('locked', line);
      i += 1;
      continue;
    }

    // 3. GFM table
    if (trimmed.includes('|') && isGfmDelimiterLine(lines[i + 1])) {
      const buf = [line, lines[i + 1]!];
      i += 2;
      while (i < lines.length) {
        const nextLine = lines[i]!;
        const nextTrim = nextLine.trim();
        if (
          !nextTrim ||
          !nextTrim.includes('|') ||
          /^#{1,6}\s+/.test(nextTrim) ||
          nextTrim.startsWith('```')
        ) {
          break;
        }
        buf.push(nextLine);
        i += 1;
      }
      pushSegment('locked', buf.join('\n'));
      continue;
    }

    // 4. Standalone image
    if (isStandaloneImageLine(trimmed)) {
      pushSegment('locked', line);
      i += 1;
      continue;
    }

    // 5. Blockquote block
    if (trimmed.startsWith('>')) {
      const buf = [line];
      i += 1;
      while (i < lines.length && lines[i]!.trim().startsWith('>')) {
        buf.push(lines[i]!);
        i += 1;
      }
      pushSegment('locked', buf.join('\n'));
      continue;
    }

    // 6. FAQ explicit Question line
    if (isFaqQuestionPrefixLine(trimmed)) {
      pushSegment('locked', line);
      i += 1;
      continue;
    }

    // 7. Prose / list paragraph block (stops on blank line or special block boundary)
    const buf = [line];
    i += 1;
    while (i < lines.length) {
      const nextLine = lines[i]!;
      const nextTrim = nextLine.trim();
      if (!nextTrim) break;
      if (
        nextTrim.startsWith('```') ||
        /^#{1,6}\s+/.test(nextTrim) ||
        nextTrim.startsWith('>') ||
        isStandaloneImageLine(nextTrim) ||
        isFaqQuestionPrefixLine(nextTrim) ||
        (nextTrim.includes('|') && isGfmDelimiterLine(lines[i + 1]))
      ) {
        break;
      }
      buf.push(nextLine);
      i += 1;
    }
    pushSegment('prose', buf.join('\n'));
  }

  return segments;
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function collectNonOverlappingMatches(
  text: string,
  patterns: ReadonlyArray<RegExp>,
): Array<{ start: number; end: number; value: string }> {
  const accepted: Array<{ start: number; end: number; value: string }> = [];

  const overlapsExisting = (start: number, end: number) =>
    accepted.some((item) => start < item.end && end > item.start);

  for (const rawRe of patterns) {
    const re = new RegExp(
      rawRe.source,
      rawRe.flags.includes('g') ? rawRe.flags : `${rawRe.flags}g`,
    );
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      if (m[0].length === 0) {
        re.lastIndex += 1;
        continue;
      }
      const start = m.index;
      const end = start + m[0].length;
      if (!overlapsExisting(start, end)) {
        accepted.push({ start, end, value: m[0] });
      }
    }
  }

  accepted.sort((a, b) => a.start - b.start);
  return accepted;
}

/**
 * Locks structural blocks (headings, tables, code blocks, images, blockquotes, FAQ questions)
 * and masks inline immutable atoms (links, `[TBD]`/`[待补充]` slots, metrics, entity names)
 * with monotonic `⟦L#⟧` sentinels before sending prose to the LLM.
 */
export function lockMarkdownForRewrite(
  markdown: string,
  context?: { brandNames?: readonly string[]; competitorNames?: readonly string[] },
): MarkdownLockSession {
  const rawSegments = splitMarkdownIntoBlocks(markdown);
  const entityTerms = Array.from(
    new Set(
      [...(context?.brandNames ?? []), ...(context?.competitorNames ?? [])]
        .map((t) => t.trim())
        .filter((t) => t.length >= 2),
    ),
  ).sort((a, b) => b.length - a.length);

  const entityPatterns: RegExp[] = entityTerms.map((term) => {
    const escaped = escapeRegExp(term);
    if (/^[A-Za-z0-9._-\s]+$/.test(term)) {
      return new RegExp(`(?<![A-Za-z0-9])${escaped}(?![A-Za-z0-9])`, 'g');
    }
    return new RegExp(escaped, 'g');
  });

  const blocks: LockedBlock[] = [];
  const tokenMap: Record<string, string> = {};
  let tokenCounter = 0;

  rawSegments.forEach((seg, index) => {
    if (seg.kind === 'locked') {
      blocks.push({
        index,
        kind: 'locked',
        separatorBefore: seg.separatorBefore,
        original: seg.original,
        masked: seg.original,
        tokens: [],
      });
      return;
    }

    const patterns: RegExp[] = [
      /`[^`\n]+`/g,
      /!\[[^\]]*\]\([^)\n]+\)/g,
      /\[[^\]\n]+\]\([^)\n]+\)/g,
      new RegExp(MISSING_FACT_SLOT_RE.source, 'gi'),
      /^(?:\*\*)?(?:A|答)\s*\d*\s*[:：](?:\*\*)?\s*/gm,
      new RegExp(SPEC_METRIC_RE.source, SPEC_METRIC_RE.flags),
      ...entityPatterns,
    ];

    const spans = collectNonOverlappingMatches(seg.original, patterns);
    let masked = '';
    let cursor = 0;
    const tokens: LockedBlockToken[] = [];

    for (const span of spans) {
      masked += seg.original.slice(cursor, span.start);
      tokenCounter += 1;
      const token = `⟦L${tokenCounter}⟧`;
      masked += token;
      tokens.push({ token, value: span.value });
      tokenMap[token] = span.value;
      cursor = span.end;
    }
    masked += seg.original.slice(cursor);

    blocks.push({
      index,
      kind: 'prose',
      separatorBefore: seg.separatorBefore,
      original: seg.original,
      masked,
      tokens,
    });
  });

  return { blocks, tokenMap };
}

function countLiteralOccurrences(haystack: string, needle: string): number {
  let count = 0;
  let pos = 0;
  while ((pos = haystack.indexOf(needle, pos)) !== -1) {
    count += 1;
    pos += needle.length;
  }
  return count;
}

/**
 * Restores masked tokens inside rewritten prose blocks.
 * If any prose block drops, duplicates, or fabricates a sentinel token (or returns empty),
 * ONLY that block reverts cleanly to its original text while valid blocks remain humanized.
 */
export function restoreLockedMarkdown(
  session: MarkdownLockSession,
  rewrittenProseByBlockIndex: ReadonlyMap<number, string>,
): { markdown: string; revertedBlocks: number[] } {
  const revertedBlocks: number[] = [];
  const pieces: string[] = [];
  const anySentinelRe = /⟦L\d+⟧/g;

  for (const block of session.blocks) {
    if (block.separatorBefore) {
      pieces.push(block.separatorBefore);
    }

    if (block.kind === 'locked') {
      pieces.push(block.original);
      continue;
    }

    const candidateRaw = rewrittenProseByBlockIndex.get(block.index);
    if (candidateRaw === undefined) {
      pieces.push(block.original);
      continue;
    }

    const candidate = candidateRaw.replace(/\r\n?/g, '\n').trim();
    if (!candidate) {
      revertedBlocks.push(block.index);
      pieces.push(block.original);
      continue;
    }

    const expectedSet = new Set(block.tokens.map((t) => t.token));
    let valid = true;

    for (const item of block.tokens) {
      if (countLiteralOccurrences(candidate, item.token) !== 1) {
        valid = false;
        break;
      }
    }

    if (valid) {
      const foundTokens = candidate.match(anySentinelRe) ?? [];
      if (
        foundTokens.length !== block.tokens.length ||
        foundTokens.some((t) => !expectedSet.has(t))
      ) {
        valid = false;
      }
    }

    if (!valid) {
      revertedBlocks.push(block.index);
      pieces.push(block.original);
      continue;
    }

    let restored = candidate;
    for (const item of block.tokens) {
      restored = restored.split(item.token).join(item.value);
    }
    pieces.push(restored);
  }

  return {
    markdown: pieces.join(''),
    revertedBlocks,
  };
}

export type FactPreservationResult = {
  passed: boolean;
  droppedSpecs: string[];
  inventedSpecs: string[];
  droppedSlots: string[];
  droppedImages: string[];
  droppedEntities: string[];
  tableCountChanged: boolean;
};

function extractMarkdownImageUrls(markdown: string): string[] {
  const re = /!\[[^\]]*\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/g;
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(markdown)) !== null) {
    if (m[1]) out.push(m[1].trim());
  }
  return out;
}

function extractSlotTokens(markdown: string): string[] {
  const re = new RegExp(MISSING_FACT_SLOT_RE.source, 'gi');
  return markdown.match(re) ?? [];
}

function countGfmTables(markdown: string): number {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  let tables = 0;
  for (let i = 0; i + 1 < lines.length; i += 1) {
    if (lines[i]!.includes('|') && isGfmDelimiterLine(lines[i + 1])) {
      tables += 1;
    }
  }
  return tables;
}

/**
 * Post-rewrite verification ensuring numbers/units, `[TBD]` slots, images,
 * brand/competitor entities, and Markdown tables were preserved intact.
 */
export function verifyFactPreservation(
  beforeMd: string,
  afterMd: string,
  context?: {
    brandNames?: readonly string[];
    competitorNames?: readonly string[];
    brandFactTexts?: readonly string[];
  },
): FactPreservationResult {
  const beforeSpecs = extractSpecTokens(beforeMd);
  const afterSpecs = extractSpecTokens(afterMd);
  const afterSpecSet = new Set(afterSpecs);
  const allowedSpecSet = new Set([
    ...beforeSpecs,
    ...extractSpecTokens((context?.brandFactTexts ?? []).join('\n')),
  ]);

  const droppedSpecs = beforeSpecs.filter((s) => !afterSpecSet.has(s));
  const inventedSpecs = afterSpecs.filter((s) => !allowedSpecSet.has(s));

  const beforeSlots = extractSlotTokens(beforeMd);
  const afterSlotCounts = new Map<string, number>();
  for (const s of extractSlotTokens(afterMd)) {
    afterSlotCounts.set(s, (afterSlotCounts.get(s) ?? 0) + 1);
  }
  const droppedSlots: string[] = [];
  const beforeSlotCounts = new Map<string, number>();
  for (const s of beforeSlots) {
    beforeSlotCounts.set(s, (beforeSlotCounts.get(s) ?? 0) + 1);
  }
  for (const [slot, cnt] of beforeSlotCounts.entries()) {
    if ((afterSlotCounts.get(slot) ?? 0) < cnt) {
      droppedSlots.push(slot);
    }
  }

  const afterImages = new Set(extractMarkdownImageUrls(afterMd));
  const droppedImages = extractMarkdownImageUrls(beforeMd).filter((url) => !afterImages.has(url));

  const entities = Array.from(
    new Set(
      [...(context?.brandNames ?? []), ...(context?.competitorNames ?? [])]
        .map((e) => e.trim())
        .filter((e) => e.length >= 2),
    ),
  );
  const beforeLower = beforeMd.toLowerCase();
  const afterLower = afterMd.toLowerCase();
  const droppedEntities = entities.filter(
    (ent) => beforeLower.includes(ent.toLowerCase()) && !afterLower.includes(ent.toLowerCase()),
  );

  const tableCountChanged = countGfmTables(beforeMd) !== countGfmTables(afterMd);

  const passed =
    droppedSpecs.length === 0 &&
    inventedSpecs.length === 0 &&
    droppedSlots.length === 0 &&
    droppedImages.length === 0 &&
    droppedEntities.length === 0 &&
    !tableCountChanged;

  return {
    passed,
    droppedSpecs,
    inventedSpecs,
    droppedSlots,
    droppedImages,
    droppedEntities,
    tableCountChanged,
  };
}
