// Portions adapted from elmohq/elmo (https://github.com/elmohq/elmo), Copyright (c) 2026 Blue Whale Software, LLC, MIT License.

import type { GeoMarket } from './brands';

export const VISIBILITY_ENGINES = [
  { key: 'deepseek', label: 'DeepSeek', domestic: true },
  { key: 'doubao', label: '豆包', domestic: true },
  { key: 'yuanbao', label: '腾讯元宝', domestic: true },
  { key: 'tongyi', label: '通义千问', domestic: true },
  { key: 'wenxin', label: '文心一言', domestic: true },
  { key: 'nami', label: '纳米', domestic: true },
  { key: 'kimi', label: 'Kimi', domestic: true },
  { key: 'zhipu', label: '智谱', domestic: true },
  { key: 'chatgpt', label: 'ChatGPT', domestic: false },
  { key: 'perplexity', label: 'Perplexity', domestic: false },
  { key: 'claude', label: 'Claude', domestic: false },
  { key: 'gemini', label: 'Gemini', domestic: false },
  { key: 'google_aio', label: 'Google AI Overviews', domestic: false },
] as const;

export type VisibilityEngineItem = (typeof VISIBILITY_ENGINES)[number];

export type VisibilityEngineKey = VisibilityEngineItem['key'];

export const VISIBILITY_ENGINE_KEYS = VISIBILITY_ENGINES.map((item) => item.key) as [
  VisibilityEngineKey,
  ...VisibilityEngineKey[],
];

export const RETIRED_VISIBILITY_ENGINE_KEYS = ['wenxin', 'nami', 'kimi', 'zhipu'] as const;

export type RetiredVisibilityEngineKey = (typeof RETIRED_VISIBILITY_ENGINE_KEYS)[number];

const RETIRED_ENGINE_SET = new Set<string>(RETIRED_VISIBILITY_ENGINE_KEYS);

export function isRetiredVisibilityEngine(value: string): value is RetiredVisibilityEngineKey {
  return RETIRED_ENGINE_SET.has(value);
}

/**
 * 现役国内核心 AI 引擎（Issue #411：聚焦高市占率 4 引擎）。
 * 已下线引擎（wenxin / nami / kimi / zhipu）保留在 VISIBILITY_ENGINES 与 VISIBILITY_ENGINE_LABELS 中用于历史数据读取与渲染兜底。
 */
export const DOMESTIC_VISIBILITY_ENGINE_KEYS = ['deepseek', 'doubao', 'yuanbao', 'tongyi'] as const;

export type DomesticVisibilityEngineKey = (typeof DOMESTIC_VISIBILITY_ENGINE_KEYS)[number];

export const GLOBAL_VISIBILITY_ENGINE_KEYS = [
  'chatgpt',
  'perplexity',
  'claude',
  'gemini',
  'google_aio',
] as const;

export type GlobalVisibilityEngineKey = (typeof GLOBAL_VISIBILITY_ENGINE_KEYS)[number];

export const ACTIVE_VISIBILITY_ENGINE_KEYS = [
  ...DOMESTIC_VISIBILITY_ENGINE_KEYS,
  ...GLOBAL_VISIBILITY_ENGINE_KEYS,
] as const;

export type ActiveVisibilityEngineKey = (typeof ACTIVE_VISIBILITY_ENGINE_KEYS)[number];

const ACTIVE_ENGINE_SET = new Set<string>(ACTIVE_VISIBILITY_ENGINE_KEYS);

export const ACTIVE_VISIBILITY_ENGINES: readonly VisibilityEngineItem[] = VISIBILITY_ENGINES.filter(
  (item) => !RETIRED_ENGINE_SET.has(item.key),
);

export function isActiveVisibilityEngine(value: string): value is ActiveVisibilityEngineKey {
  return ACTIVE_ENGINE_SET.has(value);
}

export function findRetiredVisibilityEngines(
  engines: readonly VisibilityEngineKey[],
): RetiredVisibilityEngineKey[] {
  return engines.filter((engine): engine is RetiredVisibilityEngineKey =>
    RETIRED_ENGINE_SET.has(engine),
  );
}

export function enginesForMarket(market: GeoMarket): readonly VisibilityEngineKey[] {
  return market === 'GLOBAL' ? GLOBAL_VISIBILITY_ENGINE_KEYS : DOMESTIC_VISIBILITY_ENGINE_KEYS;
}

export const VISIBILITY_ENGINES_BY_MARKET: Record<GeoMarket, readonly VisibilityEngineItem[]> = {
  CN: ACTIVE_VISIBILITY_ENGINES.filter((item) => item.domestic),
  GLOBAL: ACTIVE_VISIBILITY_ENGINES.filter((item) => !item.domestic),
};

export function enginesMetaForMarket(market: GeoMarket): readonly VisibilityEngineItem[] {
  return VISIBILITY_ENGINES_BY_MARKET[market];
}

export function isEngineAllowedForMarket(engine: VisibilityEngineKey, market: GeoMarket): boolean {
  return (enginesForMarket(market) as readonly string[]).includes(engine);
}

export function findDisallowedMarketEngines(
  engines: readonly VisibilityEngineKey[],
  market: GeoMarket,
): VisibilityEngineKey[] {
  return engines.filter((engine) => !isEngineAllowedForMarket(engine, market));
}

export const VISIBILITY_TRIGGER_TYPES = ['MANUAL', 'RETEST', 'SCHEDULED'] as const;

export type VisibilityTriggerType = (typeof VISIBILITY_TRIGGER_TYPES)[number];

export const VISIBILITY_ENGINE_LABELS: Record<VisibilityEngineKey, string> = {
  deepseek: 'DeepSeek',
  doubao: '豆包',
  yuanbao: '腾讯元宝',
  tongyi: '通义千问',
  wenxin: '文心一言',
  nami: '纳米',
  kimi: 'Kimi',
  zhipu: '智谱',
  chatgpt: 'ChatGPT',
  perplexity: 'Perplexity',
  claude: 'Claude',
  gemini: 'Gemini',
  google_aio: 'Google AI Overviews',
};

export const VISIBILITY_SENTIMENTS = ['positive', 'neutral', 'mixed', 'negative'] as const;

export type VisibilitySentiment = (typeof VISIBILITY_SENTIMENTS)[number];

export const VISIBILITY_SENTIMENT_LABELS: Record<VisibilitySentiment, string> = {
  positive: '正面',
  neutral: '中性',
  mixed: '褒贬参半',
  negative: '负面',
};

export const CITATION_SOURCE_KINDS = [
  'OWNED',
  'COMPETITOR',
  'SOCIAL',
  'AUTHORITY',
  'ECOMMERCE',
  'OTHER',
] as const;

export type CitationSourceKind = (typeof CITATION_SOURCE_KINDS)[number];

/**
 * 引用来源分类优先级：OWNED > COMPETITOR > ECOMMERCE > SOCIAL > AUTHORITY > OTHER。
 */
export const CITATION_SOURCE_PRIORITY: readonly CitationSourceKind[] = [
  'OWNED',
  'COMPETITOR',
  'ECOMMERCE',
  'SOCIAL',
  'AUTHORITY',
  'OTHER',
] as const;

export const CITATION_SOURCE_LABELS: Record<CitationSourceKind, string> = {
  OWNED: '自有阵地',
  COMPETITOR: '竞品官网',
  SOCIAL: '社媒社区',
  AUTHORITY: '权威信源',
  ECOMMERCE: '电商平台',
  OTHER: '其他来源',
};

export const VISIBILITY_COLLECTOR_KINDS = ['fake', 'llm_api', 'remote_scraper'] as const;

export type VisibilityCollectorKind = (typeof VISIBILITY_COLLECTOR_KINDS)[number];

export const VISIBILITY_DEFAULT_UNIT_POINTS = 2;

export const VISIBILITY_MAX_COMPETITORS = 50;

export const VISIBILITY_PROFILE_NAME_MAX = 80;

export const VISIBILITY_BRAND_NAME_MAX = 80;

export const VISIBILITY_RUN_NAME_MAX = 80;

export const VISIBILITY_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

const ENGINE_SET = new Set<string>(VISIBILITY_ENGINE_KEYS);

const SENTIMENT_SET = new Set<string>(VISIBILITY_SENTIMENTS);

const SOURCE_KIND_SET = new Set<string>(CITATION_SOURCE_KINDS);

const COLLECTOR_KIND_SET = new Set<string>(VISIBILITY_COLLECTOR_KINDS);

export const IPV4_DOTTED = /^\d{1,3}(?:\.\d{1,3}){3}$/;

export const ALNUM_WORD_CHAR = /[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{Nd}]/u;

const ALNUM_WORD_CLASS = '[\\p{Script=Latin}\\p{Script=Cyrillic}\\p{Script=Greek}\\p{Nd}]';

export function isVisibilityEngine(value: string): value is VisibilityEngineKey {
  return ENGINE_SET.has(value);
}

export function isVisibilitySentiment(value: string): value is VisibilitySentiment {
  return SENTIMENT_SET.has(value);
}

export function isCitationSourceKind(value: string): value is CitationSourceKind {
  return SOURCE_KIND_SET.has(value);
}

export function isVisibilityCollectorKind(value: string): value is VisibilityCollectorKind {
  return COLLECTOR_KIND_SET.has(value);
}

export type TrackedSubject = {
  name: string;
  aliases: readonly string[];
  domains: readonly string[];
};

export type VisibilityCompetitor = {
  name: string;
  aliases: string[];
  domains: string[];
};

export type CompetitorHit = {
  name: string;
  mentioned: boolean;
  position: number | null;
  sentiment: VisibilitySentiment | null;
};

export type DiscoveredCompetitorHit = {
  name: string;
  position: number | null;
  sentiment: VisibilitySentiment | null;
};

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 构造支持中英混排的品牌词边界正则：
 * - 拉丁字母/数字词两端要求非拉丁字母数字边界（避免 "ace" 误伤 "place"）；
 * - 中文/日韩字符与拉丁词紧邻（如 "GeoMix是一款..."、"极米投影..."）正常命中。
 */
export function wholeWordPattern(term: string): RegExp {
  const collapsed = term.replace(/\s+/g, ' ').trim();
  if (!collapsed) return /(?!)/giu;

  const chars = [...collapsed];
  const firstChar = chars[0] ?? '';
  const lastChar = chars[chars.length - 1] ?? '';

  const body = collapsed
    .split(/[\s-]+/u)
    .filter(Boolean)
    .map((token) => escapeRegExp(token).replace(/['’]/g, "['’]"))
    .join('[\\s\\-]+');

  if (!body) return /(?!)/giu;

  const prefix = ALNUM_WORD_CHAR.test(firstChar) ? `(?<!${ALNUM_WORD_CLASS})` : '';
  const suffix = ALNUM_WORD_CHAR.test(lastChar) ? `(?!${ALNUM_WORD_CLASS})` : '';

  return new RegExp(`${prefix}${body}${suffix}`, 'giu');
}

export type SubjectMentionOptions = {
  promptText?: string;
  excludeQuestionEchoIntro?: boolean;
  excludeReferenceAnchors?: boolean;
};

export const NO_AI_OVERVIEW_MARKER = '[NO_AI_OVERVIEW]' as const;

export type VisibilityNoAnswerReason = 'no_ai_overview';

export type NoAiOverviewDetectInput = {
  engine?: string | null;
  answerText?: string | null;
  rawMeta?: unknown;
  rawMetaJson?: unknown;
  noAnswerReason?: VisibilityNoAnswerReason | null;
};

function readAiOverviewTriggeredFlag(meta: unknown): boolean | null {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return null;
  const value = (meta as Record<string, unknown>).aiOverviewTriggered;
  return typeof value === 'boolean' ? value : null;
}

/**
 * 识别 Google AI Overviews 未触发场景（Issue #359）：
 * - 当 engine 明确传入且不是 `google_aio` 时恒返回 null（避免误伤其他引擎）；
 * - 命中 `rawMeta.aiOverviewTriggered === false` 或 `answerText` 去空白后以 `[NO_AI_OVERVIEW]` 开头时返回 `'no_ai_overview'`；
 * - 零 DB 迁移，新旧观测读取时均可一致判定。
 */
export function detectNoAiOverview(
  input: NoAiOverviewDetectInput | null | undefined,
): VisibilityNoAnswerReason | null {
  if (!input) return null;
  if (input.noAnswerReason === 'no_ai_overview') {
    return 'no_ai_overview';
  }
  const normalizedEngine =
    typeof input.engine === 'string' ? input.engine.trim().toLowerCase() : '';
  if (normalizedEngine && normalizedEngine !== 'google_aio') {
    return null;
  }
  const flag =
    readAiOverviewTriggeredFlag(input.rawMeta) ?? readAiOverviewTriggeredFlag(input.rawMetaJson);
  if (flag === false) {
    return 'no_ai_overview';
  }
  if (typeof input.answerText === 'string') {
    const trimmed = input.answerText.trimStart();
    if (trimmed.toUpperCase().startsWith(NO_AI_OVERVIEW_MARKER)) {
      return 'no_ai_overview';
    }
  }
  return null;
}

export function isNoAiOverviewObservation(
  input: NoAiOverviewDetectInput | null | undefined,
): boolean {
  return detectNoAiOverview(input) === 'no_ai_overview';
}

export function quoteVisibilityRunPoints(
  totalChecks: number,
  unitPoints = VISIBILITY_DEFAULT_UNIT_POINTS,
): {
  totalChecks: number;
  unitPoints: number;
  totalPoints: number;
} {
  const safeChecks = Number.isInteger(totalChecks) && totalChecks > 0 ? totalChecks : 1;
  const safeUnit =
    Number.isInteger(unitPoints) && unitPoints > 0 ? unitPoints : VISIBILITY_DEFAULT_UNIT_POINTS;
  return {
    totalChecks: safeChecks,
    unitPoints: safeUnit,
    totalPoints: safeChecks * safeUnit,
  };
}

export function formatVisibilityRunSubmitLabel(totalChecks: number, unitPoints: number): string {
  const quote = quoteVisibilityRunPoints(totalChecks, unitPoints);
  return `开始监测（${quote.unitPoints}点数/次，共 ${quote.totalChecks} 次检查，冻结 ${quote.totalPoints} 点）`;
}

// ===================== Zod Schemas & DTO Types =====================

export function dedupeTrimmedStrings(items: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const cleaned = raw.replace(/\s+/g, ' ').trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
  }
  return out;
}

export const VISIBILITY_ENGINE_HEALTH_STATUSES = ['online', 'offline'] as const;

export type VisibilityEngineHealthStatus = (typeof VISIBILITY_ENGINE_HEALTH_STATUSES)[number];

export const VISIBILITY_OBSERVATION_ERROR_CODES = [
  'timeout',
  'upstream_5xx',
  'status',
  'rate_limit',
  'auth',
  'engine_not_available',
  'schema',
  'offline_no_search',
  'watchdog_timeout',
  'billing_closed',
  'unknown',
] as const;

export type VisibilityObservationErrorCode = (typeof VISIBILITY_OBSERVATION_ERROR_CODES)[number];

export const VISIBILITY_OBSERVATION_ERROR_LABELS: Readonly<
  Record<VisibilityObservationErrorCode, string>
> = {
  timeout: '请求超时',
  upstream_5xx: '上游 5xx 不可用',
  status: '上游状态码异常',
  rate_limit: '上游限流',
  auth: '鉴权失败',
  engine_not_available: '通道维护中',
  schema: '响应结构异常',
  offline_no_search: '未联网检索',
  watchdog_timeout: '任务滞留超时',
  billing_closed: '冻结单已结单',
  unknown: '采集异常',
};

export function isVisibilityObservationErrorCode(
  value: unknown,
): value is VisibilityObservationErrorCode {
  return (
    typeof value === 'string' &&
    (VISIBILITY_OBSERVATION_ERROR_CODES as readonly string[]).includes(value)
  );
}

export function inferVisibilityObservationErrorCode(
  message: string | null | undefined,
): VisibilityObservationErrorCode | null {
  if (!message || !message.trim()) return null;
  const text = message.trim();
  if (/冻结单已结单|冻结单不存在|billing_closed/i.test(text)) return 'billing_closed';
  if (/滞留|无响应|watchdog/i.test(text)) return 'watchdog_timeout';
  if (/超时|timeout/i.test(text)) return 'timeout';
  if (/维护中|暂未上线|未开通/i.test(text)) return 'engine_not_available';
  if (/繁忙|限流|429|rate/i.test(text)) return 'rate_limit';
  if (/密钥|鉴权|401|403/i.test(text)) return 'auth';
  if (/状态码/i.test(text)) return 'status';
  if (/JSON|契约|结构/i.test(text)) return 'schema';
  if (/联网|实时搜索/i.test(text)) return 'offline_no_search';
  if (/暂时不可用|5xx|502|503|504/i.test(text)) return 'upstream_5xx';
  return 'unknown';
}

export type VisibilityEngineAvailabilityItem = {
  key: VisibilityEngineKey;
  label: string;
  domestic: boolean;
  market?: GeoMarket;
  available: boolean;
  status: VisibilityEngineHealthStatus;
  defaultChecked?: boolean;
  unavailableReason?: string | null;
};

export type VisibilityEngineAvailabilityResponse = {
  collector: VisibilityCollectorKind;
  market?: GeoMarket;
  checkedAt: string | null;
  refreshIntervalMs: number;
  engines: VisibilityEngineAvailabilityItem[];
  /** Number of market engines hidden via remote status=disabled or VISIBILITY_HIDDEN_ENGINES (#360). */
  hiddenCount?: number;
};

export function formatVisibilityEngineDisplayLabel(
  label: string,
  available: boolean,
  unavailableReason?: string | null,
): string {
  if (available) return label;
  const reason = unavailableReason?.trim() || '暂未上线';
  return `${label}（${reason}）`;
}
