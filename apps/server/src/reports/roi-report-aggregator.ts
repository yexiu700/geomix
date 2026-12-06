import type { Prisma } from '@prisma/client';
import {
  CHANNEL_PROVIDERS,
  CHANNEL_PROVIDER_EN_LABELS,
  CHANNEL_PROVIDER_LABELS,
  DISTRIBUTION_MODES,
  FAKE_MARK,
  VISIBILITY_ENGINE_LABELS,
  classifyCitationSource,
  computeDifferenceInDifferences,
  computePositionMetrics,
  computeWilsonInterval,
  defaultDistributionModeForProvider,
  differenceInDifferencesSchema,
  isNoAiOverviewObservation,
  isNoiseCitationUrl,
  isRetiredVisibilityEngine,
  isSimulatedCollectorKind,
  localizePublicChannelLabel,
  normalizeCitationUrl,
  normalizeVisibilityDomain,
  parseEnv,
  readProductLineMarketString,
  resolveEffectiveLocale,
  resolveGlobalCategoryLabel,
  resolveProductLineLocalName,
  wilsonIntervalSchema,
  type ChannelProvider,
  type DifferenceInDifferencesResult,
  type DistributionMode,
  type GeoMarket,
  type GeoRoiReportArticleItem,
  type GeoRoiReportArticleStatus,
  type GeoRoiReportChannelRank,
  type GeoRoiReportDomainCount,
  type GeoRoiReportEngineMetric,
  type GeoRoiReportFunnelSummary,
  type GeoRoiReportGapItem,
  type GeoRoiReportImprovementItem,
  type GeoRoiReportImprovementKind,
  type GeoRoiReportMilestonePoint,
  type GeoRoiReportNearMissSummary,
  type GeoRoiReportNextAction,
  type GeoRoiReportNextActionCode,
  type GeoRoiReportOwnedCitationShare,
  type GeoRoiReportPointsSummary,
  type GeoRoiReportPreviousPeriodSummary,
  type GeoRoiReportProductLineMetric,
  type GeoRoiReportRecordDto,
  type GeoRoiReportRetestHitItem,
  type GeoRoiReportSummaryDto,
  type GeoRoiReportTopCompetitor,
  type GeoRoiReportWeeklyChanges,
  type GeoRoiReportWorkSummary,
  type NearMissTier,
  type PositionMetricObservation,
  type SupportedLocale,
  type VisibilityCompetitor,
  type WilsonInterval,
} from '@geomix/shared';
import {
  normalizeGeoRetestControlMetricsSnapshot,
  normalizeGeoRetestMetricsSnapshot,
  normalizeRetestMetricSnapshot,
} from '../studio/studio.mapper';
import {
  collectAllMarketCompetitorDomains,
  isEffectiveBrandMention,
  mergeAllProductLinesBrandAliases,
  mergeProductLineBrandAliases,
  parseProfileCompetitors,
  parseStoredCompetitorHits,
  parseStoredDiscoveredCompetitors,
  resolveEffectiveVisibilityCompetitors,
} from '../visibility/visibility.mapper';
import { canonicalizeNearMissUrl } from '../visibility/visibility-near-miss.service';

const CHANNEL_PROVIDER_SET = new Set<string>(CHANNEL_PROVIDERS);
const DISTRIBUTION_MODE_SET = new Set<string>(DISTRIBUTION_MODES);

const ENGINE_EN_LABELS: Readonly<Record<string, string>> = {
  deepseek: 'DeepSeek',
  doubao: 'Doubao',
  yuanbao: 'Tencent Yuanbao',
  tongyi: 'Qwen (Tongyi)',
  wenxin: 'ERNIE Bot',
  nami: 'Nami AI',
  kimi: 'Kimi',
  zhipu: 'Zhipu GLM',
  chatgpt: 'ChatGPT',
  perplexity: 'Perplexity',
  claude: 'Claude',
  gemini: 'Gemini',
  google_aio: 'Google AI Overviews',
};

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function roundDecimals(value: number, digits: number): number {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** digits;
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function round4(value: number): number {
  return roundDecimals(value, 4);
}

function round2(value: number): number {
  return roundDecimals(value, 2);
}

function round1(value: number): number {
  return roundDecimals(value, 1);
}

function normalizePromptKey(raw: string | null | undefined): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\s+/g, ' ').trim().toLowerCase();
}

const CJK_CHAR_RE = /[\u4e00-\u9fff]/;

const MANUAL_ZH_CHANNEL_TO_EN: Readonly<Record<string, string>> = {
  微信公众号草稿箱: 'WeChat Official Drafts',
  微信公众号: 'WeChat Official Drafts',
  知乎: 'Zhihu',
  今日头条: 'Toutiao',
  什么值得买: 'SMZDM',
  小红书: 'Xiaohongshu',
  官方博客: 'Official Blog',
  手动发布: 'Manual Channel',
  外部渠道: 'Manual Channel',
};

const PROVIDER_ZH_TO_EN_LABELS: Readonly<Record<string, string>> = Object.fromEntries(
  CHANNEL_PROVIDERS.map((provider) => [
    CHANNEL_PROVIDER_LABELS[provider],
    CHANNEL_PROVIDER_EN_LABELS[provider],
  ]),
);

/**
 * 将周期边界日期按 UTC 格式化为 YYYY-MM-DD（不使用字符串切片，也不叠加东八区偏移），
 * 避免 2026-10-31T23:59:59.999Z 被展示为 2026-11-01。
 */
export function formatUtcDate(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const year = String(date.getUTCFullYear()).padStart(4, '0');
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function isPrototypePropertyKey(key: string): boolean {
  if (!key) return false;
  return key in Object.prototype || key.toLowerCase() in Object.prototype;
}

function safeChannelRecordLookup(
  dict: Readonly<Record<string, string>>,
  key: string,
): string | undefined {
  if (!key || !Object.hasOwn(dict, key)) {
    return undefined;
  }
  const value = dict[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/**
 * 统一将报告渠道名按语言环境本地化（同时供 HTML 导出与公开分享 DTO 使用）：
 * - 非中文（en-US 等）：无论 provider 是否为 null，均保证输出零 CJK 字符；
 * - zh-CN：已知 provider 优先输出中文渠道名（如 SHOPIFY -> Shopify 博客）；
 * - 显式防御 Object.prototype 原型键（如 constructor / toString / __proto__ / valueOf），
 *   避免下游字典索引返回函数或原型对象。
 */
export function localizeRoiReportChannelLabel(
  channel: string,
  provider: ChannelProvider | null | undefined,
  locale: SupportedLocale | 'zh' | 'en',
): string {
  const trimmed = typeof channel === 'string' ? channel.trim() : '';
  const isZh = locale === 'zh-CN' || locale === 'zh';
  const validProvider =
    typeof provider === 'string' && Object.hasOwn(CHANNEL_PROVIDER_LABELS, provider)
      ? (provider as ChannelProvider)
      : null;
  const protoKey = isPrototypePropertyKey(trimmed);

  if (!isZh) {
    let candidate = trimmed;
    if (validProvider && !protoKey) {
      const localized = localizePublicChannelLabel(trimmed, 'GLOBAL', validProvider);
      if (typeof localized === 'string') {
        candidate = localized.trim();
      }
    }
    if (!candidate) {
      return (
        (validProvider
          ? safeChannelRecordLookup(CHANNEL_PROVIDER_EN_LABELS, validProvider)
          : undefined) ?? 'External Channel'
      );
    }
    if (!validProvider || CJK_CHAR_RE.test(candidate)) {
      const manualEn = safeChannelRecordLookup(MANUAL_ZH_CHANNEL_TO_EN, candidate);
      if (manualEn) {
        return manualEn;
      }
      const providerEn = safeChannelRecordLookup(PROVIDER_ZH_TO_EN_LABELS, candidate);
      if (providerEn) {
        return providerEn;
      }
      if (CJK_CHAR_RE.test(candidate)) {
        return 'External Channel';
      }
    }
    return candidate;
  }

  if (validProvider) {
    if (!protoKey) {
      const localized = localizePublicChannelLabel(trimmed, 'CN', validProvider);
      if (typeof localized === 'string' && localized.trim().length > 0 && localized !== trimmed) {
        return localized;
      }
    }
    if (!trimmed || !CJK_CHAR_RE.test(trimmed)) {
      return (
        safeChannelRecordLookup(CHANNEL_PROVIDER_LABELS, validProvider) ?? (trimmed || '外部渠道')
      );
    }
    return trimmed;
  }
  return trimmed || '外部渠道';
}

/**
 * 将生产快照中固定为 0..100 百分比标度的提及率（visibilityPct）确定性转换为 [0, 1] 比例（四位小数）。
 * 严禁使用 `> 1` 阈值猜测，确保 1%（1）恒为 0.01、0.5%（0.5）恒为 0.005。
 */
export function normalizePercentToRate01(raw: number): number {
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  return round4(clamp01(raw / 100));
}

export type RoiReportObservationInput = {
  id: string;
  runId?: string;
  engine: string;
  promptText: string;
  status?: string;
  collectorKind?: string | null;
  answerText: string | null;
  brandMentioned: boolean;
  brandPosition: number | null;
  competitorHits?: Prisma.JsonValue | unknown;
  rawMetaJson?: Prisma.JsonValue | null;
  checkedAt?: Date | null;
  createdAt: Date;
  run?: {
    productLineId?: string | null;
    triggerType?: string | null;
  } | null;
  citations: ReadonlyArray<{
    url: string;
    domain: string;
    sourceKind?: string | null;
    position?: number;
  }>;
};

export type RoiReportProductLineInput = {
  id: string;
  name: string;
  localNamesJson?: Prisma.JsonValue | unknown;
  category?: string | null;
  localCategoriesJson?: Prisma.JsonValue | unknown;
  competitorsJson?: Prisma.JsonValue | unknown;
};

export type RoiReportPeriodRunInput = {
  id: string;
  status?: string | null;
  productLineId?: string | null;
  triggerType?: string | null;
};

export type RoiReportPeriodBriefInput = {
  id: string;
  sourceType?: string | null;
  status?: string | null;
  priorityScore?: number | null;
};

export type RoiReportArticleInput = {
  id: string;
  title: string;
  productLineId?: string | null;
  geoScore?: number | null;
  status?: string | null;
  createdAt: Date;
};

export type RoiReportRetrievedSourceInput = {
  id: string;
  observationId: string;
  url: string;
  wasOpened: boolean;
  wasCited: boolean;
  observation?: { status?: string } | null;
};

export type RoiReportBoostBriefInput = {
  id: string;
  sourceCitationUrl: string | null;
  targetPrompt: string | null;
  createdAt: Date;
  articles?: ReadonlyArray<{
    id: string;
    publishRecords?: ReadonlyArray<{
      id: string;
      publishedUrl: string;
      afterMetrics?: Prisma.JsonValue | null;
      retestSchedules?: ReadonlyArray<{
        metricsSnapshotJson?: Prisma.JsonValue | null;
      }>;
    }>;
  }>;
};

export type RoiReportPublishRecordInput = {
  id: string;
  articleId: string;
  channel: string;
  publishedUrl: string;
  publishedAt: Date;
  crawlStatus?: string | null;
  crawlCheckedAt?: Date | null;
  indexNowSubmitted?: boolean | null;
  beforeMetrics?: Prisma.JsonValue | null;
  afterMetrics?: Prisma.JsonValue | null;
  article?: {
    id?: string;
    title?: string | null;
  } | null;
  distributionTask?: {
    id?: string;
    provider?: string | null;
    mode?: string | null;
    indexNowStatus?: string | null;
  } | null;
  retestSchedules?: ReadonlyArray<{
    id?: string;
    milestoneDay: number;
    status?: string;
    metricsSnapshotJson?: Prisma.JsonValue | null;
    controlMetricsJson?: Prisma.JsonValue | null;
    executedAt?: Date | null;
  }>;
};

export type RoiReportCompletedScheduleInput = {
  id: string;
  publishRecordId: string;
  milestoneDay: number;
  status?: string;
  metricsSnapshotJson?: Prisma.JsonValue | null;
  controlMetricsJson?: Prisma.JsonValue | null;
  executedAt?: Date | null;
  publishRecord?: {
    id: string;
    channel: string;
    publishedUrl: string;
    crawlStatus?: string | null;
    beforeMetrics?: Prisma.JsonValue | null;
    afterMetrics?: Prisma.JsonValue | null;
    article?: {
      id?: string;
      title?: string | null;
    } | null;
    distributionTask?: {
      provider?: string | null;
      mode?: string | null;
    } | null;
  } | null;
};

export type RoiReportPointLogInput = {
  action: string;
  unitKey?: string | null;
  delta: number;
  listPrice: number;
  detail?: Prisma.JsonValue | null;
  reservationId?: string | null;
};

export type RoiReportAttributionScope = {
  brandId: string;
  brandMarketId: string;
  reservationIds?: ReadonlySet<string>;
  runIds?: ReadonlySet<string>;
  observationIds?: ReadonlySet<string>;
  articleIds?: ReadonlySet<string>;
  taskIds?: ReadonlySet<string>;
};

export type BuildGeoRoiReportSummaryInput = {
  brandMarket: {
    localBrandName: string;
    aliases: readonly string[];
    ownedDomains: readonly string[];
    competitors: unknown;
  };
  market?: GeoMarket;
  locale?: SupportedLocale;
  allBrandOwnedDomains?: readonly string[];
  productLines?: readonly RoiReportProductLineInput[];
  observations: readonly RoiReportObservationInput[];
  previousPeriodBounds?: {
    periodStart: Date;
    periodEnd: Date;
  };
  previousObservations?: readonly RoiReportObservationInput[];
  periodRuns?: readonly RoiReportPeriodRunInput[];
  periodBriefs?: readonly RoiReportPeriodBriefInput[];
  periodArticles?: readonly RoiReportArticleInput[];
  allBrandArticles?: readonly RoiReportArticleInput[];
  uncitedRetrievedSources: readonly RoiReportRetrievedSourceInput[];
  nearMissBoostBriefs: readonly RoiReportBoostBriefInput[];
  periodPublishRecords: readonly RoiReportPublishRecordInput[];
  periodCompletedSchedules: readonly RoiReportCompletedScheduleInput[];
  pointLogs: readonly RoiReportPointLogInput[];
  attributionScope?: RoiReportAttributionScope;
};

function parseProvider(raw: string | null | undefined): ChannelProvider | null {
  if (typeof raw !== 'string') return null;
  return CHANNEL_PROVIDER_SET.has(raw) ? (raw as ChannelProvider) : null;
}

function parseDistributionMode(
  rawMode: string | null | undefined,
  provider: ChannelProvider | null,
): DistributionMode | null {
  if (typeof rawMode === 'string' && DISTRIBUTION_MODE_SET.has(rawMode)) {
    return rawMode as DistributionMode;
  }
  if (provider) {
    return defaultDistributionModeForProvider(provider);
  }
  return null;
}

function isIndexNowSuccessStatus(raw: string | null | undefined): boolean {
  if (typeof raw !== 'string') return false;
  const upper = raw.trim().toUpperCase();
  return (
    upper === 'OK' ||
    upper === 'SUCCESS' ||
    upper === 'SUBMITTED' ||
    upper === '200' ||
    upper === '202'
  );
}

function isIndexNowSkippedStatus(raw: string | null | undefined): boolean {
  if (typeof raw !== 'string') return false;
  const upper = raw.trim().toUpperCase();
  return upper === 'SKIPPED' || upper.startsWith('SKIPPED:');
}

function extractNormalizedSnapshotMentionRate01(
  snap: NonNullable<ReturnType<typeof normalizeGeoRetestMetricsSnapshot>>,
): number {
  if (snap.sampleCount !== undefined && snap.hitCount !== undefined && snap.sampleCount > 0) {
    return round4(clamp01(snap.hitCount / snap.sampleCount));
  }
  if (snap.wilson && snap.wilson.trials > 0) {
    return round4(clamp01(snap.wilson.rate));
  }
  return normalizePercentToRate01(snap.mentionRate);
}

function extractSnapshotMentionRate01(raw: Prisma.JsonValue | null | undefined): number | null {
  const snap = normalizeGeoRetestMetricsSnapshot(raw);
  if (!snap) return null;
  return extractNormalizedSnapshotMentionRate01(snap);
}

function extractControlRate01(
  ctrl: NonNullable<ReturnType<typeof normalizeGeoRetestControlMetricsSnapshot>>,
): number {
  if (ctrl.sampleCount > 0) {
    return round4(clamp01(ctrl.hitCount / ctrl.sampleCount));
  }
  if (ctrl.wilson && ctrl.wilson.trials > 0) {
    return round4(clamp01(ctrl.wilson.rate));
  }
  return normalizePercentToRate01(ctrl.currentMentionRate);
}

type DidSampleEntry = {
  weight: number;
  treatmentBaseline?: number;
  treatmentCurrent?: number;
  controlBaseline?: number;
  controlCurrent?: number;
  precomputed?: DifferenceInDifferencesResult;
};

function aggregateDidEntries(
  entries: readonly DidSampleEntry[],
): DifferenceInDifferencesResult | null {
  if (entries.length === 0) return null;

  const withRawRates = entries.filter(
    (
      e,
    ): e is DidSampleEntry & {
      treatmentBaseline: number;
      treatmentCurrent: number;
      controlBaseline: number;
      controlCurrent: number;
    } =>
      e.treatmentBaseline !== undefined &&
      e.treatmentCurrent !== undefined &&
      e.controlBaseline !== undefined &&
      e.controlCurrent !== undefined,
  );

  if (withRawRates.length > 0) {
    let totalWeight = 0;
    let sumTBase = 0;
    let sumTCurr = 0;
    let sumCBase = 0;
    let sumCCurr = 0;

    for (const entry of withRawRates) {
      const w = entry.weight > 0 ? entry.weight : 1;
      totalWeight += w;
      sumTBase += entry.treatmentBaseline * w;
      sumTCurr += entry.treatmentCurrent * w;
      sumCBase += entry.controlBaseline * w;
      sumCCurr += entry.controlCurrent * w;
    }

    return computeDifferenceInDifferences({
      treatmentBaseline: sumTBase / totalWeight,
      treatmentCurrent: sumTCurr / totalWeight,
      controlBaseline: sumCBase / totalWeight,
      controlCurrent: sumCCurr / totalWeight,
    });
  }

  const withPrecomputed = entries.filter(
    (e): e is DidSampleEntry & { precomputed: DifferenceInDifferencesResult } =>
      e.precomputed !== undefined,
  );
  if (withPrecomputed.length === 0) return null;

  let totalWeight = 0;
  let sumTDelta = 0;
  let sumCDelta = 0;
  let sumNetLift = 0;
  for (const entry of withPrecomputed) {
    const w = entry.weight > 0 ? entry.weight : 1;
    totalWeight += w;
    sumTDelta += entry.precomputed.treatmentDelta * w;
    sumCDelta += entry.precomputed.controlDelta * w;
    sumNetLift += entry.precomputed.netLift * w;
  }

  const treatmentDelta = round4(sumTDelta / totalWeight);
  const controlDelta = round4(sumCDelta / totalWeight);
  const netLift = round4(sumNetLift / totalWeight);
  const direction: DifferenceInDifferencesResult['direction'] =
    netLift > 1e-6 ? 'POSITIVE' : netLift < -1e-6 ? 'NEGATIVE' : 'NEUTRAL';

  return {
    treatmentDelta,
    controlDelta,
    netLift,
    direction,
  };
}

function pointLogMatchesScope(
  log: RoiReportPointLogInput,
  scope: RoiReportAttributionScope | undefined,
): boolean {
  if (!scope) return true;

  const reservationIds = scope.reservationIds ?? new Set<string>();
  const runIds = scope.runIds ?? new Set<string>();
  const observationIds = scope.observationIds ?? new Set<string>();
  const articleIds = scope.articleIds ?? new Set<string>();
  const taskIds = scope.taskIds ?? new Set<string>();

  if (log.reservationId && reservationIds.has(log.reservationId)) {
    return true;
  }

  let hasExplicitEntityRef = Boolean(log.reservationId);

  const detail =
    log.detail && typeof log.detail === 'object' && !Array.isArray(log.detail)
      ? (log.detail as Record<string, unknown>)
      : null;

  if (detail) {
    const detailBrandMarketId =
      typeof detail.brandMarketId === 'string' ? detail.brandMarketId.trim() : '';
    const detailBrandId = typeof detail.brandId === 'string' ? detail.brandId.trim() : '';
    const detailRunId = typeof detail.runId === 'string' ? detail.runId.trim() : '';
    const detailObsId = typeof detail.observationId === 'string' ? detail.observationId.trim() : '';
    const detailArticleId = typeof detail.articleId === 'string' ? detail.articleId.trim() : '';
    const detailTaskId = typeof detail.taskId === 'string' ? detail.taskId.trim() : '';

    if (detailBrandMarketId) {
      hasExplicitEntityRef = true;
      if (detailBrandMarketId === scope.brandMarketId) return true;
      return false;
    }
    if (detailBrandId) {
      hasExplicitEntityRef = true;
      if (detailBrandId !== scope.brandId) return false;
      return true;
    }
    if (detailRunId) {
      hasExplicitEntityRef = true;
      if (runIds.has(detailRunId)) return true;
    }
    if (detailObsId) {
      hasExplicitEntityRef = true;
      if (observationIds.has(detailObsId)) return true;
    }
    if (detailArticleId) {
      hasExplicitEntityRef = true;
      if (articleIds.has(detailArticleId)) return true;
    }
    if (detailTaskId) {
      hasExplicitEntityRef = true;
      if (taskIds.has(detailTaskId)) return true;
    }
  }

  const unitKey = typeof log.unitKey === 'string' ? log.unitKey.trim() : '';
  if (unitKey.startsWith('geo_article:')) {
    hasExplicitEntityRef = true;
    const id = unitKey.slice('geo_article:'.length).split(':')[0] ?? '';
    if (articleIds.has(id)) return true;
  } else if (unitKey.startsWith('visibility_obs:')) {
    hasExplicitEntityRef = true;
    const id = unitKey.slice('visibility_obs:'.length).split(':')[0] ?? '';
    if (observationIds.has(id)) return true;
  } else if (unitKey.startsWith('geo_dist_task:')) {
    hasExplicitEntityRef = true;
    const id = unitKey.slice('geo_dist_task:'.length).split(':')[0] ?? '';
    if (taskIds.has(id)) return true;
  }

  return !hasExplicitEntityRef;
}

function resolveEngineDisplayLabel(engineKey: string, isZh: boolean): string {
  const normalized = engineKey.trim();
  if (!isZh) {
    return Object.hasOwn(ENGINE_EN_LABELS, normalized)
      ? (ENGINE_EN_LABELS[normalized] ?? normalized)
      : normalized;
  }
  const zhMap = VISIBILITY_ENGINE_LABELS as Readonly<Record<string, string>>;
  return Object.hasOwn(zhMap, normalized) ? (zhMap[normalized] ?? normalized) : normalized;
}

const ENGLISH_TITLE_MINOR_WORDS = new Set([
  'a',
  'an',
  'and',
  'as',
  'at',
  'by',
  'for',
  'in',
  'of',
  'on',
  'or',
  'the',
  'to',
  'vs',
  'with',
]);

function toEnglishReportTitleCase(input: string): string {
  const cleaned = input.replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  return cleaned
    .split(' ')
    .map((word, idx) => {
      // Preserve intentional acronyms / mixed-case brand or tech tokens like USB-C, GaN, Wi-Fi, NAS, 4K, SaaS
      if (/[A-Z].*[A-Z]|[a-z][A-Z]|^[A-Z0-9-]+$/.test(word)) {
        return word;
      }
      const lower = word.toLowerCase();
      if (idx > 0 && ENGLISH_TITLE_MINOR_WORDS.has(lower)) {
        return lower;
      }
      return word.replace(/^[a-z]/, (ch) => ch.toUpperCase());
    })
    .join(' ');
}

function resolveTranslatedEnglishCategory(raw: string | null | undefined): string | null {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!trimmed) return null;
  const translated = resolveGlobalCategoryLabel(trimmed, null)?.trim() ?? '';
  if (!translated || CJK_CHAR_RE.test(translated)) return null;
  if (translated.toLowerCase() === 'brand') return null;
  return toEnglishReportTitleCase(translated);
}

function resolveProductLineLabelForReport(
  line: RoiReportProductLineInput | null | undefined,
  market: GeoMarket,
  isZh: boolean,
): string {
  if (!line) {
    return isZh ? '品牌通用' : 'General';
  }
  if (isZh) {
    const localized = resolveProductLineLocalName(line, market);
    if (localized) return localized;
    return line.name.trim() || '未命名产品线';
  }
  const globalLocal = resolveProductLineLocalName(line, 'GLOBAL');
  if (globalLocal && !CJK_CHAR_RE.test(globalLocal)) {
    return globalLocal;
  }
  const rawName = line.name.trim();
  if (rawName && !CJK_CHAR_RE.test(rawName)) {
    return rawName;
  }
  const globalCategory = readProductLineMarketString(line.localCategoriesJson, 'GLOBAL');
  if (globalCategory && !CJK_CHAR_RE.test(globalCategory)) {
    return toEnglishReportTitleCase(globalCategory);
  }
  const translatedCategory = resolveTranslatedEnglishCategory(line.category);
  if (translatedCategory) {
    return translatedCategory;
  }
  const translatedName = resolveTranslatedEnglishCategory(rawName);
  if (translatedName) {
    return translatedName;
  }
  // Never collapse distinct product lines into identical generic 'Product Line' when a real name exists
  return rawName || line.category?.trim() || 'Product Line';
}

function buildProductLineDisplayLabelMap(
  productLines: readonly RoiReportProductLineInput[],
  market: GeoMarket,
  isZh: boolean,
): Map<string, string> {
  const entries = productLines
    .filter((line) => Boolean(line.id))
    .map((line) => ({
      line,
      baseLabel: resolveProductLineLabelForReport(line, market, isZh),
    }));

  const countByLower = new Map<string, number>();
  for (const entry of entries) {
    const key = entry.baseLabel.toLowerCase();
    countByLower.set(key, (countByLower.get(key) ?? 0) + 1);
  }

  const usedLower = new Set<string>();
  const result = new Map<string, string>();
  const duplicateIndexByLower = new Map<string, number>();

  for (const entry of entries) {
    const lower = entry.baseLabel.toLowerCase();
    let label = entry.baseLabel;
    if ((countByLower.get(lower) ?? 0) > 1) {
      const rawName = entry.line.name.trim();
      const rawCategory = entry.line.category?.trim() ?? '';
      const qualifier =
        rawName && rawName.toLowerCase() !== lower
          ? rawName
          : rawCategory && rawCategory.toLowerCase() !== lower
            ? rawCategory
            : '';
      if (qualifier && !usedLower.has(`${label} (${qualifier})`.toLowerCase())) {
        label = `${label} (${qualifier})`;
      } else {
        const nextIdx = (duplicateIndexByLower.get(lower) ?? 0) + 1;
        duplicateIndexByLower.set(lower, nextIdx);
        label = `${label} #${nextIdx}`;
      }
    }
    usedLower.add(label.toLowerCase());
    result.set(entry.line.id, label);
  }

  return result;
}

function normalizeArticleStatus(raw: string | null | undefined): GeoRoiReportArticleStatus {
  const upper = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  if (upper === 'PUBLISHED') return 'PUBLISHED';
  if (upper === 'READY') return 'READY';
  return 'DRAFT';
}

function computeRateDeltaPp(
  currRate01: number,
  currObs: number,
  prevRate01: number,
  prevObs: number,
): number | null {
  if (currObs <= 0 || prevObs <= 0) return null;
  if (!Number.isFinite(currRate01) || !Number.isFinite(prevRate01)) return null;
  return round1((currRate01 - prevRate01) * 100);
}

function computePctDeltaPp(
  currPct100: number,
  currObs: number,
  prevPct100: number,
  prevObs: number,
): number | null {
  if (currObs <= 0 || prevObs <= 0) return null;
  if (!Number.isFinite(currPct100) || !Number.isFinite(prevPct100)) return null;
  return round1(currPct100 - prevPct100);
}

function escapeRegExpForMatch(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function answerMentionsToken(answerText: string, token: string): boolean {
  const cleaned = token.trim();
  if (cleaned.length < 2) return false;
  if (/^[A-Za-z0-9]{2,3}$/.test(cleaned)) {
    return new RegExp(`\\b${escapeRegExpForMatch(cleaned)}\\b`, 'i').test(answerText);
  }
  return answerText.toLowerCase().includes(cleaned.toLowerCase());
}

function extractObservationCompetitors(
  obs: RoiReportObservationInput,
  effectiveCompetitors: readonly VisibilityCompetitor[],
  brandExclusionLower: ReadonlySet<string>,
): string[] {
  const canonicalByLower = new Map<string, string>();
  for (const comp of effectiveCompetitors) {
    const cleanName = comp.name.replace(/\s+/g, ' ').trim();
    if (!cleanName) continue;
    canonicalByLower.set(cleanName.toLowerCase(), cleanName);
    for (const alias of comp.aliases) {
      const cleanAlias = alias.replace(/\s+/g, ' ').trim();
      if (cleanAlias) canonicalByLower.set(cleanAlias.toLowerCase(), cleanName);
    }
  }

  const found = new Map<string, string>();
  const addHit = (rawName: string) => {
    const cleaned = rawName.replace(/\s+/g, ' ').trim();
    if (!cleaned) return;
    const lower = cleaned.toLowerCase();
    if (brandExclusionLower.has(lower)) return;
    const canonical = canonicalByLower.get(lower) ?? cleaned;
    const canonicalLower = canonical.toLowerCase();
    if (brandExclusionLower.has(canonicalLower)) return;
    if (!found.has(canonicalLower)) {
      found.set(canonicalLower, canonical);
    }
  };

  const storedHits = parseStoredCompetitorHits(obs.competitorHits);
  for (const hit of storedHits) {
    if (hit.mentioned) addHit(hit.name);
  }

  const discovered = parseStoredDiscoveredCompetitors(obs.rawMetaJson);
  for (const disc of discovered) {
    addHit(disc.name);
  }

  if (found.size === 0 && typeof obs.answerText === 'string' && obs.answerText.length > 0) {
    for (const comp of effectiveCompetitors) {
      const tokens = [comp.name, ...comp.aliases];
      if (tokens.some((tok) => answerMentionsToken(obs.answerText!, tok))) {
        addHit(comp.name);
      }
    }
  }

  return [...found.values()];
}

type EvaluatedEngineBucket = {
  engine: string;
  observations: number;
  mentionHits: number;
  citationHits: number;
  ownedCitationHits: number;
  top1Hits: number;
  positions: number[];
  positionObs: PositionMetricObservation[];
};

type EvaluatedProductLineBucket = {
  bucketKey: string;
  productLineId: string | null;
  productLineName: string;
  observations: number;
  mentionHits: number;
  ownedCitationHits: number;
  top1Hits: number;
  top3Hits: number;
  positionObs: PositionMetricObservation[];
  competitorCounts: Map<string, number>;
};

type EvaluatedPromptBucket = {
  bucketKey: string;
  promptKey: string;
  promptText: string;
  productLineId: string | null;
  productLineName: string | null;
  observations: number;
  mentionHits: number;
  bestPosition: number | null;
  competitorCounts: Map<string, number>;
  nonOwnedDomainCounts: Map<string, number>;
};

type EvaluatedObservationBatch = {
  totalObservations: number;
  mentionHits: number;
  citationHits: number;
  ownedCitationHits: number;
  top1Hits: number;
  top3Hits: number;
  ownedDenoisedCitations: number;
  totalDenoisedCitations: number;
  simulatedObservations: number;
  overviewPosMetrics: ReturnType<typeof computePositionMetrics>;
  mentionWilson: WilsonInterval;
  mentionRate: number;
  citationRate: number;
  ownedCitationRate: number;
  ownedCitationShareRate: number | null;
  engineBuckets: Map<string, EvaluatedEngineBucket>;
  productLineBuckets: Map<string, EvaluatedProductLineBucket>;
  promptBuckets: Map<string, EvaluatedPromptBucket>;
  globalNonOwnedDomainCounts: Map<string, number>;
  promptAggMap: Map<
    string,
    { mentioned: boolean; ownedCitations: number; nonOwnedCitations: number }
  >;
  citedUrlLatestTime: Map<string, number>;
  ownedCitedPromptLatestTime: Map<string, number>;
  distinctRunIds: Set<string>;
};

function evaluateObservationBatch(params: {
  observations: readonly RoiReportObservationInput[];
  brandName: string;
  baseAliases: readonly string[];
  marketCompetitorsRaw: unknown;
  ownedDomains: readonly string[];
  allCompetitorDomains: readonly string[];
  productLines: readonly RoiReportProductLineInput[];
  productLineLabelById: ReadonlyMap<string, string>;
  market: GeoMarket;
  isZh: boolean;
}): EvaluatedObservationBatch {
  const {
    brandName,
    baseAliases,
    marketCompetitorsRaw,
    ownedDomains,
    allCompetitorDomains,
    productLines,
    productLineLabelById,
    market,
    isZh,
  } = params;

  const validObs = params.observations.filter(
    (obs) =>
      (obs.status === undefined || obs.status === 'SUCCESS') &&
      !isRetiredVisibilityEngine(obs.engine.trim()) &&
      !isNoAiOverviewObservation(obs),
  );

  const lineById = new Map<string, RoiReportProductLineInput>();
  for (const line of productLines) {
    if (line.id) lineById.set(line.id, line);
  }
  const hasProductLines = lineById.size > 0;

  const defaultCompetitors = parseProfileCompetitors(marketCompetitorsRaw);
  const allBrandAliases = mergeAllProductLinesBrandAliases(baseAliases, productLines, market);
  const brandExclusionLower = new Set<string>(
    [brandName, ...allBrandAliases]
      .map((s) => s.replace(/\s+/g, ' ').trim().toLowerCase())
      .filter(Boolean),
  );

  const engineBuckets = new Map<string, EvaluatedEngineBucket>();
  const productLineBuckets = new Map<string, EvaluatedProductLineBucket>();
  const promptBuckets = new Map<string, EvaluatedPromptBucket>();
  const globalNonOwnedDomainCounts = new Map<string, number>();
  const promptAggMap = new Map<
    string,
    { mentioned: boolean; ownedCitations: number; nonOwnedCitations: number }
  >();
  const citedUrlLatestTime = new Map<string, number>();
  const ownedCitedPromptLatestTime = new Map<string, number>();
  const distinctRunIds = new Set<string>();
  const overviewPositionObs: PositionMetricObservation[] = [];

  let mentionHits = 0;
  let citationHits = 0;
  let ownedCitationHits = 0;
  let top1Hits = 0;
  let top3Hits = 0;
  let ownedDenoisedCitations = 0;
  let totalDenoisedCitations = 0;
  let simulatedObservations = 0;

  for (const obs of validObs) {
    if (obs.runId?.trim()) {
      distinctRunIds.add(obs.runId.trim());
    }
    if (
      isSimulatedCollectorKind(obs.collectorKind) ||
      Boolean(obs.answerText?.trimStart().startsWith(FAKE_MARK))
    ) {
      simulatedObservations += 1;
    }

    const rawLineId = obs.run?.productLineId ?? null;
    const matchedLine = rawLineId ? (lineById.get(rawLineId) ?? null) : null;
    const lineAliases = matchedLine
      ? mergeProductLineBrandAliases(baseAliases, matchedLine, market)
      : baseAliases;
    const lineCompetitors = matchedLine
      ? resolveEffectiveVisibilityCompetitors(marketCompetitorsRaw, matchedLine, market)
      : defaultCompetitors;
    const lineCompetitorNames = lineCompetitors.map((c) => c.name);

    const effectiveMention = isEffectiveBrandMention(obs, {
      brandName,
      brandAliases: lineAliases,
      competitorNames: lineCompetitorNames,
    });
    const effectivePosition =
      effectiveMention &&
      typeof obs.brandPosition === 'number' &&
      Number.isFinite(obs.brandPosition) &&
      obs.brandPosition >= 1
        ? obs.brandPosition
        : null;

    const isTop1 = effectivePosition === 1;
    const isTop3 = effectivePosition !== null && effectivePosition <= 3;

    overviewPositionObs.push({
      mentioned: effectiveMention,
      position: effectivePosition,
    });

    const rawCitations = Array.isArray(obs.citations) ? obs.citations : [];
    const citations = rawCitations.filter((cite) => !isNoiseCitationUrl(cite.url));
    const hasCitation = citations.length > 0;

    let obsOwnedCount = 0;
    let obsNonOwnedCount = 0;
    const obsNonOwnedDomains: string[] = [];
    const obsTimeMs = (obs.checkedAt ?? obs.createdAt).getTime();

    for (const cite of citations) {
      const normalizedUrl = cite.url ? normalizeCitationUrl(cite.url) : '';
      if (normalizedUrl && isNoiseCitationUrl(normalizedUrl)) continue;
      const domain = normalizeVisibilityDomain(normalizedUrl || cite.domain || '');
      const kind = classifyCitationSource(normalizedUrl || cite.domain, {
        ownedDomains,
        competitorDomains: allCompetitorDomains,
      });
      totalDenoisedCitations += 1;
      if (kind === 'OWNED') {
        obsOwnedCount += 1;
        ownedDenoisedCitations += 1;
      } else {
        obsNonOwnedCount += 1;
        if (domain) {
          obsNonOwnedDomains.push(domain);
          globalNonOwnedDomainCounts.set(domain, (globalNonOwnedDomainCounts.get(domain) ?? 0) + 1);
        }
      }
      const canonical = canonicalizeNearMissUrl(normalizedUrl || cite.url);
      if (canonical) {
        const prev = citedUrlLatestTime.get(canonical) ?? -Infinity;
        if (obsTimeMs > prev) citedUrlLatestTime.set(canonical, obsTimeMs);
      }
    }

    const hasOwnedCitation = obsOwnedCount > 0;
    const obsCompetitors = extractObservationCompetitors(obs, lineCompetitors, brandExclusionLower);

    if (effectiveMention) mentionHits += 1;
    if (isTop1) top1Hits += 1;
    if (isTop3) top3Hits += 1;
    if (hasCitation) citationHits += 1;
    if (hasOwnedCitation) ownedCitationHits += 1;

    const productLineDisplayName = hasProductLines
      ? matchedLine
        ? (productLineLabelById.get(matchedLine.id) ??
          resolveProductLineLabelForReport(matchedLine, market, isZh))
        : resolveProductLineLabelForReport(null, market, isZh)
      : null;

    if (hasProductLines) {
      const plKey = matchedLine ? matchedLine.id : '__general__';
      let plBucket = productLineBuckets.get(plKey);
      if (!plBucket) {
        plBucket = {
          bucketKey: plKey,
          productLineId: matchedLine ? matchedLine.id : null,
          productLineName: productLineDisplayName!,
          observations: 0,
          mentionHits: 0,
          ownedCitationHits: 0,
          top1Hits: 0,
          top3Hits: 0,
          positionObs: [],
          competitorCounts: new Map<string, number>(),
        };
        productLineBuckets.set(plKey, plBucket);
      }
      plBucket.observations += 1;
      plBucket.positionObs.push({ mentioned: effectiveMention, position: effectivePosition });
      if (effectiveMention) plBucket.mentionHits += 1;
      if (isTop1) plBucket.top1Hits += 1;
      if (isTop3) plBucket.top3Hits += 1;
      if (hasOwnedCitation) plBucket.ownedCitationHits += 1;
      for (const compName of obsCompetitors) {
        plBucket.competitorCounts.set(compName, (plBucket.competitorCounts.get(compName) ?? 0) + 1);
      }
    }

    const promptKey = normalizePromptKey(obs.promptText);
    if (promptKey) {
      const agg = promptAggMap.get(promptKey) ?? {
        mentioned: false,
        ownedCitations: 0,
        nonOwnedCitations: 0,
      };
      if (effectiveMention) agg.mentioned = true;
      agg.ownedCitations += obsOwnedCount;
      agg.nonOwnedCitations += obsNonOwnedCount;
      promptAggMap.set(promptKey, agg);

      if (hasOwnedCitation) {
        const prev = ownedCitedPromptLatestTime.get(promptKey) ?? -Infinity;
        if (obsTimeMs > prev) ownedCitedPromptLatestTime.set(promptKey, obsTimeMs);
      }

      const bucketLineId = matchedLine ? matchedLine.id : null;
      const promptBucketKey = `${bucketLineId ?? '__general__'}::${promptKey}`;
      let pBucket = promptBuckets.get(promptBucketKey);
      if (!pBucket) {
        pBucket = {
          bucketKey: promptBucketKey,
          promptKey,
          promptText: obs.promptText.replace(/\s+/g, ' ').trim(),
          productLineId: bucketLineId,
          productLineName: matchedLine ? productLineDisplayName : null,
          observations: 0,
          mentionHits: 0,
          bestPosition: null,
          competitorCounts: new Map<string, number>(),
          nonOwnedDomainCounts: new Map<string, number>(),
        };
        promptBuckets.set(promptBucketKey, pBucket);
      }
      if (!pBucket.productLineName && matchedLine && productLineDisplayName) {
        pBucket.productLineName = productLineDisplayName;
      }
      pBucket.observations += 1;
      if (effectiveMention) {
        pBucket.mentionHits += 1;
        if (
          effectivePosition !== null &&
          (pBucket.bestPosition === null || effectivePosition < pBucket.bestPosition)
        ) {
          pBucket.bestPosition = effectivePosition;
        }
      }
      for (const compName of obsCompetitors) {
        pBucket.competitorCounts.set(compName, (pBucket.competitorCounts.get(compName) ?? 0) + 1);
      }
      for (const dom of obsNonOwnedDomains) {
        pBucket.nonOwnedDomainCounts.set(dom, (pBucket.nonOwnedDomainCounts.get(dom) ?? 0) + 1);
      }
    }

    const engineKey = obs.engine.trim();
    if (engineKey) {
      let bucket = engineBuckets.get(engineKey);
      if (!bucket) {
        bucket = {
          engine: engineKey,
          observations: 0,
          mentionHits: 0,
          citationHits: 0,
          ownedCitationHits: 0,
          top1Hits: 0,
          positions: [],
          positionObs: [],
        };
        engineBuckets.set(engineKey, bucket);
      }
      bucket.observations += 1;
      bucket.positionObs.push({
        mentioned: effectiveMention,
        position: effectivePosition,
      });
      if (effectiveMention) {
        bucket.mentionHits += 1;
        if (effectivePosition !== null) {
          bucket.positions.push(effectivePosition);
        }
      }
      if (isTop1) bucket.top1Hits += 1;
      if (hasCitation) bucket.citationHits += 1;
      if (hasOwnedCitation) bucket.ownedCitationHits += 1;
    }
  }

  const totalObservations = validObs.length;
  const overviewPosMetrics = computePositionMetrics(overviewPositionObs);
  const mentionWilson = computeWilsonInterval(mentionHits, totalObservations);
  const mentionRate = mentionWilson.rate;
  const citationRate = totalObservations > 0 ? round4(citationHits / totalObservations) : 0;
  const ownedCitationRate =
    totalObservations > 0 ? round4(ownedCitationHits / totalObservations) : 0;
  const ownedCitationShareRate =
    totalDenoisedCitations > 0 ? round4(ownedDenoisedCitations / totalDenoisedCitations) : null;

  return {
    totalObservations,
    mentionHits,
    citationHits,
    ownedCitationHits,
    top1Hits,
    top3Hits,
    ownedDenoisedCitations,
    totalDenoisedCitations,
    simulatedObservations,
    overviewPosMetrics,
    mentionWilson,
    mentionRate,
    citationRate,
    ownedCitationRate,
    ownedCitationShareRate,
    engineBuckets,
    productLineBuckets,
    promptBuckets,
    globalNonOwnedDomainCounts,
    promptAggMap,
    citedUrlLatestTime,
    ownedCitedPromptLatestTime,
    distinctRunIds,
  };
}

type PromptGapCandidate = GeoRoiReportGapItem & {
  productLineId: string | null;
};

function buildRuleBasedNextActions(params: {
  isZh: boolean;
  totalObservations: number;
  mentionRate: number;
  ownedCitationRate: number;
  byEngine: readonly GeoRoiReportEngineMetric[];
  byProductLine: readonly GeoRoiReportProductLineMetric[];
  gaps: readonly GeoRoiReportGapItem[];
  gapCandidates: readonly PromptGapCandidate[];
  topCompetingDomains: readonly GeoRoiReportDomainCount[];
  workSummary: GeoRoiReportWorkSummary;
}): GeoRoiReportNextAction[] {
  const {
    isZh,
    totalObservations,
    mentionRate,
    ownedCitationRate,
    byEngine,
    byProductLine,
    gaps,
    gapCandidates,
    topCompetingDomains,
    workSummary,
  } = params;

  const actions: Array<Omit<GeoRoiReportNextAction, 'priority'>> = [];

  // Rule 1: Ready / unpublished high-score articles waiting to publish
  const unpublishedCount = workSummary.readyUnpublishedArticles;
  const highScoreCount = workSummary.highScoreReadyArticles;
  if (highScoreCount > 0 || unpublishedCount > 0) {
    const targetCount = highScoreCount > 0 ? highScoreCount : unpublishedCount;
    actions.push({
      code: 'PUBLISH_READY_ARTICLES',
      title: isZh
        ? `优先发布 ${targetCount} 篇待发${highScoreCount > 0 ? '高分' : ''}成稿并开启 T+7 复测`
        : `Publish ${targetCount} ready article(s) and schedule D+7 retest`,
      detail: isZh
        ? `当前有 ${unpublishedCount} 篇未发布成稿${highScoreCount > 0 ? `（其中 ${highScoreCount} 篇已就绪/高分）` : ''}，建议优先通过官网直发或主力渠道上线，并在发布后 7 天自动复测验证引用命中。`
        : `${unpublishedCount} generated article(s) remain unpublished${highScoreCount > 0 ? ` (${highScoreCount} high-score/ready)` : ''}. Publish to owned or top channels first and enable D+7 retests to verify citation lift.`,
    });
  }

  // Rule 2: High mention rate but low owned citation rate on specific engines or overall
  const lowOwnedEngines = byEngine
    .filter(
      (eng) =>
        eng.observations >= 3 &&
        eng.mentionRate >= 0.3 &&
        eng.mentionRate - eng.ownedCitationRate >= 0.15,
    )
    .sort(
      (a, b) =>
        b.mentionRate - b.ownedCitationRate - (a.mentionRate - a.ownedCitationRate) ||
        b.observations - a.observations,
    );

  if (lowOwnedEngines.length > 0) {
    const focusEngines = lowOwnedEngines.slice(0, 2);
    const topEng = focusEngines[0]!;
    const engineLabels = focusEngines
      .map((e) => resolveEngineDisplayLabel(e.engine, isZh))
      .join(isZh ? '、' : ' & ');
    const gapPp = round1((topEng.mentionRate - topEng.ownedCitationRate) * 100).toFixed(1);
    const topDom = topCompetingDomains[0]?.domain;
    actions.push({
      code: 'BOOST_OWNED_CITATIONS',
      title: isZh
        ? `补强「${engineLabels}」官网结构化承接页`
        : `Strengthen owned landing pages for ${engineLabels}`,
      detail: isZh
        ? `${resolveEngineDisplayLabel(topEng.engine, true)} 品牌提及率达 ${(topEng.mentionRate * 100).toFixed(1)}%，但官网引用率仅 ${(topEng.ownedCitationRate * 100).toFixed(1)}%（相差 ${gapPp} pp）${topDom ? `，当前引文多流向 ${topDom}` : ''}；建议在官网补充参数对比表与 FAQ 承接页。`
        : `Brand mention rate on ${resolveEngineDisplayLabel(topEng.engine, false)} is ${(topEng.mentionRate * 100).toFixed(1)}% vs. ${(topEng.ownedCitationRate * 100).toFixed(1)}% owned citation (${gapPp} pp gap)${topDom ? `, with ${topDom} leading citations` : ''}. Add structured spec tables and FAQ pages on owned domains.`,
    });
  } else if (
    totalObservations >= 3 &&
    mentionRate >= 0.25 &&
    mentionRate - ownedCitationRate >= 0.15
  ) {
    const gapPp = round1((mentionRate - ownedCitationRate) * 100).toFixed(1);
    actions.push({
      code: 'BOOST_OWNED_CITATIONS',
      title: isZh
        ? '补强官网权威承接页，缩小提及与引用差'
        : 'Add structured owned pages to close the citation gap',
      detail: isZh
        ? `本周整体提及率 ${(mentionRate * 100).toFixed(1)}%，官网引用率 ${(ownedCitationRate * 100).toFixed(1)}%（相差 ${gapPp} pp）；建议为高频问句在官网补充结构化对比与实测数据页。`
        : `Overall mention rate is ${(mentionRate * 100).toFixed(1)}% vs. ${(ownedCitationRate * 100).toFixed(1)}% owned citation (${gapPp} pp gap). Publish structured benchmark and FAQ pages on owned domains.`,
    });
  }

  // Rule 3: Weakest product line & top competitor / Top blind-spot prompts (strictly scoped by productLineId)
  const weakestLine =
    byProductLine.length > 0
      ? [...byProductLine].sort(
          (a, b) =>
            a.mentionRate - b.mentionRate ||
            b.observations - a.observations ||
            a.productLineName.localeCompare(b.productLineName),
        )[0]
      : undefined;
  const weakestLineTopGap = weakestLine
    ? gapCandidates.find(
        (candidate) => (candidate.productLineId ?? null) === (weakestLine.productLineId ?? null),
      )
    : undefined;
  const topGap = gaps[0];

  if (weakestLine && (weakestLine.mentionRate < 0.85 || Boolean(weakestLineTopGap))) {
    const compText = weakestLine.topCompetitor
      ? isZh
        ? `头号竞品 ${weakestLine.topCompetitor.name}（${(weakestLine.topCompetitor.mentionRate * 100).toFixed(1)}%）`
        : `top competitor ${weakestLine.topCompetitor.name} (${(weakestLine.topCompetitor.mentionRate * 100).toFixed(1)}%)`
      : null;
    const gapSnippet = weakestLineTopGap ? weakestLineTopGap.promptText.slice(0, 48) : null;
    actions.push({
      code: 'ATTACK_WEAK_LINE_OR_GAPS',
      title: isZh
        ? `攻坚「${weakestLine.productLineName}」薄弱问句${weakestLine.topCompetitor ? `，直面 ${weakestLine.topCompetitor.name}` : ''}`
        : `Target weak prompts in ${weakestLine.productLineName}${weakestLine.topCompetitor ? ` vs. ${weakestLine.topCompetitor.name}` : ''}`,
      detail: isZh
        ? `「${weakestLine.productLineName}」本周提及率 ${(weakestLine.mentionRate * 100).toFixed(1)}%（${weakestLine.mentionHits}/${weakestLine.observations}）${compText ? `，落后于${compText}` : ''}${gapSnippet ? `；建议围绕缺口问句「${gapSnippet}」产出实测对比与权威指南。` : '；建议围绕空白问句产出对比与权威指南。'}`
        : `${weakestLine.productLineName} recorded ${(weakestLine.mentionRate * 100).toFixed(1)}% mention rate (${weakestLine.mentionHits}/${weakestLine.observations})${compText ? ` behind ${compText}` : ''}${gapSnippet ? `. Prioritize comparison and authority guides for "${gapSnippet}".` : '. Prioritize comparison and authority guides for blind-spot prompts.'}`,
    });
  } else if (topGap) {
    const topComp = topGap.topCompetitors[0];
    const gapSnippet = topGap.promptText.slice(0, 48);
    actions.push({
      code: 'ATTACK_WEAK_LINE_OR_GAPS',
      title: isZh
        ? `围绕 Top ${Math.min(5, gaps.length)} 空白问句攻坚对比与权威指南`
        : `Address Top ${Math.min(5, gaps.length)} blind-spot prompts with comparison guides`,
      detail: isZh
        ? `高优缺口问句「${gapSnippet}」本周提及率仅 ${(topGap.mentionRate * 100).toFixed(1)}%（${topGap.mentionHits}/${topGap.observations}）${topComp ? `，目前由 ${topComp} 占据推荐位` : ''}；建议优先生成深度评测或参数对比稿。`
        : `Priority gap prompt "${gapSnippet}" sits at ${(topGap.mentionRate * 100).toFixed(1)}% (${topGap.mentionHits}/${topGap.observations})${topComp ? ` with ${topComp} leading recommendations` : ''}. Create benchmark comparison guides targeting these gaps.`,
    });
  }

  // Fallback rules to ensure helpful guidance without fluff when data is sparse
  if (actions.length < 3 && totalObservations < 20) {
    actions.push({
      code: 'EXPAND_MONITORING_SAMPLE',
      title: isZh
        ? '补齐核心问句周度监测样本'
        : 'Complete full weekly monitoring baseline across core prompts',
      detail: isZh
        ? `本周累计有效观测 ${totalObservations} 次（少于 20 次），建议固定每周对核心选型问句执行一轮完整监测，以便下周形成稳定周环比基线。`
        : `Only ${totalObservations} valid observation(s) recorded this period (< 20). Run a consistent weekly check across core buyer prompts to establish a reliable WoW baseline.`,
    });
  }

  if (
    actions.length < 3 &&
    workSummary.articlesGenerated === 0 &&
    workSummary.readyUnpublishedArticles === 0 &&
    workSummary.briefsCreatedOrUpdated > 0
  ) {
    actions.push({
      code: 'GENERATE_FIRST_ARTICLES',
      title: isZh
        ? `将 ${workSummary.briefsCreatedOrUpdated} 条写作建议转化为首轮 GEO 成稿`
        : `Turn ${workSummary.briefsCreatedOrUpdated} open brief(s) into publish-ready drafts`,
      detail: isZh
        ? '本周已生成高优写作建议但尚未成稿，建议挑选优先级最高的 2–3 条进入写作台生成结构化内容。'
        : 'High-priority briefs are ready with no drafts created yet. Generate structured articles for the top 2-3 briefs in Studio.',
    });
  }

  return actions.slice(0, 3).map((item, idx) => ({
    priority: (idx + 1) as 1 | 2 | 3,
    ...item,
  }));
}

/**
 * 聚合构建周度 / 周期 GEO 不可变快照（GeoRoiReportSummaryDto）。
 * 所有比率严格统一在 [0, 1] 标度，所有百分比均可回溯真实分子/分母，零 NaN / Infinity。
 */
export function buildGeoRoiReportSummary(
  input: BuildGeoRoiReportSummaryInput,
): GeoRoiReportSummaryDto {
  const market: GeoMarket = input.market === 'GLOBAL' ? 'GLOBAL' : 'CN';
  const effectiveLocale = resolveEffectiveLocale(input.locale, market);
  const isZh = effectiveLocale === 'zh-CN';
  const productLines = input.productLines ?? [];
  const lineById = new Map<string, RoiReportProductLineInput>();
  for (const line of productLines) {
    if (line.id) lineById.set(line.id, line);
  }

  const ownedDomainSet = new Set<string>();
  for (const raw of [...(input.allBrandOwnedDomains ?? []), ...input.brandMarket.ownedDomains]) {
    const normalized = normalizeVisibilityDomain(raw);
    if (normalized) ownedDomainSet.add(normalized);
  }
  const ownedDomains = [...ownedDomainSet];

  const allCompetitorDomains = collectAllMarketCompetitorDomains(
    input.brandMarket.competitors,
    productLines,
    market,
  );
  const productLineLabelById = buildProductLineDisplayLabelMap(productLines, market, isZh);

  // ==================== 1. Current & Previous Period Observations ====================
  const currentEval = evaluateObservationBatch({
    observations: input.observations,
    brandName: input.brandMarket.localBrandName,
    baseAliases: input.brandMarket.aliases,
    marketCompetitorsRaw: input.brandMarket.competitors,
    ownedDomains,
    allCompetitorDomains,
    productLines,
    productLineLabelById,
    market,
    isZh,
  });

  const hasPreviousContext =
    input.previousPeriodBounds !== undefined || input.previousObservations !== undefined;
  const prevEval = hasPreviousContext
    ? evaluateObservationBatch({
        observations: input.previousObservations ?? [],
        brandName: input.brandMarket.localBrandName,
        baseAliases: input.brandMarket.aliases,
        marketCompetitorsRaw: input.brandMarket.competitors,
        ownedDomains,
        allCompetitorDomains,
        productLines,
        productLineLabelById,
        market,
        isZh,
      })
    : null;

  const {
    totalObservations,
    mentionHits,
    citationHits,
    ownedCitationHits,
    top1Hits,
    top3Hits,
    ownedDenoisedCitations,
    totalDenoisedCitations,
    simulatedObservations,
    overviewPosMetrics,
    mentionWilson,
    mentionRate,
    citationRate,
    ownedCitationRate,
    ownedCitationShareRate,
    promptAggMap,
    citedUrlLatestTime,
    ownedCitedPromptLatestTime,
  } = currentEval;

  const ownedCitationShare: GeoRoiReportOwnedCitationShare = {
    ownedCitations: ownedDenoisedCitations,
    totalCitations: totalDenoisedCitations,
    shareRate: ownedCitationShareRate,
  };

  const previousPeriod: GeoRoiReportPreviousPeriodSummary | undefined = prevEval
    ? {
        periodStart: input.previousPeriodBounds
          ? input.previousPeriodBounds.periodStart.toISOString()
          : '',
        periodEnd: input.previousPeriodBounds
          ? input.previousPeriodBounds.periodEnd.toISOString()
          : '',
        totalObservations: prevEval.totalObservations,
        mentionHits: prevEval.mentionHits,
        mentionRate: prevEval.mentionRate,
        top1Hits: prevEval.top1Hits,
        top1RatePct: prevEval.overviewPosMetrics.top1RatePct,
        top3Hits: prevEval.top3Hits,
        top3RatePct: prevEval.overviewPosMetrics.top3RatePct,
        ownedCitationHits: prevEval.ownedCitationHits,
        ownedCitationRate: prevEval.ownedCitationRate,
        ownedCitationShare: prevEval.ownedCitationShareRate,
        mentionRateDeltaPp: computeRateDeltaPp(
          mentionRate,
          totalObservations,
          prevEval.mentionRate,
          prevEval.totalObservations,
        ),
        top1RateDeltaPp: computePctDeltaPp(
          overviewPosMetrics.top1RatePct,
          totalObservations,
          prevEval.overviewPosMetrics.top1RatePct,
          prevEval.totalObservations,
        ),
        ownedCitationRateDeltaPp: computeRateDeltaPp(
          ownedCitationRate,
          totalObservations,
          prevEval.ownedCitationRate,
          prevEval.totalObservations,
        ),
      }
    : undefined;

  // ==================== 2. By Engine & By Product Line ====================
  const byEngine: GeoRoiReportEngineMetric[] = [...currentEval.engineBuckets.values()]
    .map((bucket) => {
      const wilson = computeWilsonInterval(bucket.mentionHits, bucket.observations);
      const posMetrics = computePositionMetrics(bucket.positionObs);
      const avgPosition =
        bucket.positions.length > 0
          ? round2(bucket.positions.reduce((acc, v) => acc + v, 0) / bucket.positions.length)
          : null;
      const ownedRate = round4(bucket.ownedCitationHits / bucket.observations);
      const prevBucket = prevEval?.engineBuckets.get(bucket.engine);
      const prevObs = prevBucket?.observations ?? 0;
      const prevMentionRate = prevObs > 0 ? prevBucket!.mentionHits / prevObs : 0;
      const prevOwnedRate = prevObs > 0 ? prevBucket!.ownedCitationHits / prevObs : 0;
      const prevTop1Pct =
        prevObs > 0 ? computePositionMetrics(prevBucket!.positionObs).top1RatePct : 0;

      return {
        engine: bucket.engine,
        observations: bucket.observations,
        mentionHits: bucket.mentionHits,
        mentionRate: wilson.rate,
        citationRate: round4(bucket.citationHits / bucket.observations),
        ownedCitationHits: bucket.ownedCitationHits,
        ownedCitationRate: ownedRate,
        avgPosition,
        top1Hits: bucket.top1Hits,
        top1RatePct: posMetrics.top1RatePct,
        top3RatePct: posMetrics.top3RatePct,
        mrrScore: posMetrics.mrrScore,
        mentionRateDeltaPp: computeRateDeltaPp(
          wilson.rate,
          bucket.observations,
          prevMentionRate,
          prevObs,
        ),
        ownedCitationRateDeltaPp: computeRateDeltaPp(
          ownedRate,
          bucket.observations,
          prevOwnedRate,
          prevObs,
        ),
        top1RateDeltaPp: computePctDeltaPp(
          posMetrics.top1RatePct,
          bucket.observations,
          prevTop1Pct,
          prevObs,
        ),
        mentionWilson: wilson,
      };
    })
    .sort(
      (a, b) =>
        b.observations - a.observations ||
        b.mentionRate - a.mentionRate ||
        a.engine.localeCompare(b.engine),
    );

  const byProductLine: GeoRoiReportProductLineMetric[] =
    productLines.length > 0 && totalObservations > 0
      ? [...currentEval.productLineBuckets.values()]
          .map((bucket) => {
            const mRate = round4(bucket.mentionHits / bucket.observations);
            const oRate = round4(bucket.ownedCitationHits / bucket.observations);
            const posMetrics = computePositionMetrics(bucket.positionObs);
            const prevBucket = prevEval?.productLineBuckets.get(bucket.bucketKey);
            const prevObs = prevBucket?.observations ?? 0;
            const prevMRate = prevObs > 0 ? prevBucket!.mentionHits / prevObs : 0;
            const prevORate = prevObs > 0 ? prevBucket!.ownedCitationHits / prevObs : 0;

            const sortedComps = [...bucket.competitorCounts.entries()].sort(
              (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
            );
            const topCompEntry = sortedComps[0];
            const topCompetitor: GeoRoiReportTopCompetitor | null =
              topCompEntry && topCompEntry[1] > 0
                ? {
                    name: topCompEntry[0],
                    mentionHits: topCompEntry[1],
                    observations: bucket.observations,
                    mentionRate: round4(topCompEntry[1] / bucket.observations),
                  }
                : null;

            return {
              productLineId: bucket.productLineId,
              productLineName: bucket.productLineName,
              observations: bucket.observations,
              mentionHits: bucket.mentionHits,
              mentionRate: mRate,
              mentionRateDeltaPp: computeRateDeltaPp(
                mRate,
                bucket.observations,
                prevMRate,
                prevObs,
              ),
              top1Hits: bucket.top1Hits,
              top1RatePct: posMetrics.top1RatePct,
              top3Hits: bucket.top3Hits,
              top3RatePct: posMetrics.top3RatePct,
              ownedCitationHits: bucket.ownedCitationHits,
              ownedCitationRate: oRate,
              ownedCitationRateDeltaPp: computeRateDeltaPp(
                oRate,
                bucket.observations,
                prevORate,
                prevObs,
              ),
              topCompetitor,
            };
          })
          .sort(
            (a, b) =>
              b.observations - a.observations ||
              b.mentionRate - a.mentionRate ||
              a.productLineName.localeCompare(b.productLineName),
          )
      : [];

  // ==================== 3. Funnel ====================
  let l1Count = 0;
  let l2Count = 0;
  let l3Count = 0;
  let crawlCheckedCount = 0;
  let crawlOkCount = 0;
  let indexNowAttemptedCount = 0;
  let indexNowSuccessCount = 0;

  for (const record of input.periodPublishRecords) {
    const provider = parseProvider(record.distributionTask?.provider);
    const mode =
      parseDistributionMode(record.distributionTask?.mode, provider) ?? 'L3_COMMUNITY_ASSIST';

    if (mode === 'L1_API') {
      l1Count += 1;
    } else if (mode === 'L2_EXTENSION') {
      l2Count += 1;
    } else {
      l3Count += 1;
    }

    const crawlStatus = (record.crawlStatus ?? 'PENDING').toUpperCase();
    if (crawlStatus !== 'PENDING' || record.crawlCheckedAt != null) {
      crawlCheckedCount += 1;
      if (crawlStatus === 'OK') {
        crawlOkCount += 1;
      }
    }

    const indexNowStatus = record.distributionTask?.indexNowStatus;
    const indexNowAttempted =
      Boolean(record.indexNowSubmitted) ||
      (typeof indexNowStatus === 'string' &&
        indexNowStatus.trim().length > 0 &&
        !isIndexNowSkippedStatus(indexNowStatus));
    if (indexNowAttempted) {
      indexNowAttemptedCount += 1;
      if (Boolean(record.indexNowSubmitted) || isIndexNowSuccessStatus(indexNowStatus)) {
        indexNowSuccessCount += 1;
      }
    }
  }

  const funnel: GeoRoiReportFunnelSummary = {
    publishedTotal: input.periodPublishRecords.length,
    l1Count,
    l2Count,
    l3Count,
    crawlCheckedCount,
    crawlOkCount,
    crawlOkRate: crawlCheckedCount > 0 ? round4(crawlOkCount / crawlCheckedCount) : null,
    indexNowAttemptedCount,
    indexNowSuccessCount,
    indexNowRate:
      indexNowAttemptedCount > 0 ? round4(indexNowSuccessCount / indexNowAttemptedCount) : null,
  };

  // ==================== 4. Channel Ranking & Retest Hit Details ====================
  type RecordAttributionState = {
    publishRecordId: string;
    articleTitle: string | null;
    channel: string;
    provider: ChannelProvider | null;
    mode: DistributionMode | null;
    publishedInPeriod: boolean;
    publishedUrl: string;
    crawlStatus: string;
    beforeMetricsRaw: Prisma.JsonValue | null;
    afterMetricsRaw: Prisma.JsonValue | null;
    completedSnapshots: Array<{
      executedAtMs: number;
      milestoneDay: number;
      snap: NonNullable<ReturnType<typeof normalizeGeoRetestMetricsSnapshot>>;
    }>;
  };

  const recordStates = new Map<string, RecordAttributionState>();

  for (const rec of input.periodPublishRecords) {
    const provider = parseProvider(rec.distributionTask?.provider);
    const mode = parseDistributionMode(rec.distributionTask?.mode, provider);
    const state: RecordAttributionState = {
      publishRecordId: rec.id,
      articleTitle: rec.article?.title?.trim() || null,
      channel: rec.channel.trim() || 'Unknown',
      provider,
      mode,
      publishedInPeriod: true,
      publishedUrl: rec.publishedUrl,
      crawlStatus: (rec.crawlStatus ?? 'PENDING').toUpperCase(),
      beforeMetricsRaw: rec.beforeMetrics ?? null,
      afterMetricsRaw: rec.afterMetrics ?? null,
      completedSnapshots: [],
    };
    for (const sched of rec.retestSchedules ?? []) {
      if (sched.status !== undefined && sched.status !== 'COMPLETED') continue;
      const snap = normalizeGeoRetestMetricsSnapshot(sched.metricsSnapshotJson);
      if (snap) {
        state.completedSnapshots.push({
          executedAtMs: sched.executedAt ? sched.executedAt.getTime() : 0,
          milestoneDay: sched.milestoneDay,
          snap,
        });
      }
    }
    recordStates.set(rec.id, state);
  }

  for (const sched of input.periodCompletedSchedules) {
    if (sched.status !== undefined && sched.status !== 'COMPLETED') continue;
    const pub = sched.publishRecord;
    if (!pub) continue;

    let state = recordStates.get(pub.id);
    if (!state) {
      const provider = parseProvider(pub.distributionTask?.provider);
      const mode = parseDistributionMode(pub.distributionTask?.mode, provider);
      state = {
        publishRecordId: pub.id,
        articleTitle: pub.article?.title?.trim() || null,
        channel: pub.channel.trim() || 'Unknown',
        provider,
        mode,
        publishedInPeriod: false,
        publishedUrl: pub.publishedUrl,
        crawlStatus: (pub.crawlStatus ?? 'PENDING').toUpperCase(),
        beforeMetricsRaw: pub.beforeMetrics ?? null,
        afterMetricsRaw: pub.afterMetrics ?? null,
        completedSnapshots: [],
      };
      recordStates.set(pub.id, state);
    } else if (!state.articleTitle && pub.article?.title?.trim()) {
      state.articleTitle = pub.article.title.trim();
    }

    const snap = normalizeGeoRetestMetricsSnapshot(sched.metricsSnapshotJson);
    if (snap) {
      state.completedSnapshots.push({
        executedAtMs: sched.executedAt ? sched.executedAt.getTime() : 0,
        milestoneDay: sched.milestoneDay,
        snap,
      });
    }
  }

  type ChannelBucket = {
    channel: string;
    provider: ChannelProvider | null;
    mode: DistributionMode | null;
    publishedCount: number;
    completedRetestCount: number;
    citationHitCount: number;
    mentionDeltas: number[];
  };
  const channelBuckets = new Map<string, ChannelBucket>();
  const retestHits: Array<GeoRoiReportRetestHitItem & { newlyCited: boolean }> = [];

  // Track Tier 3A CRAWLED_NOT_CITED unique keys at the same time
  const tier3aKeys = new Set<string>();

  for (const state of recordStates.values()) {
    let bucket = channelBuckets.get(state.channel);
    if (!bucket) {
      bucket = {
        channel: state.channel,
        provider: state.provider,
        mode: state.mode,
        publishedCount: 0,
        completedRetestCount: 0,
        citationHitCount: 0,
        mentionDeltas: [],
      };
      channelBuckets.set(state.channel, bucket);
    }
    if (!bucket.provider && state.provider) bucket.provider = state.provider;
    if (!bucket.mode && state.mode) bucket.mode = state.mode;
    if (state.publishedInPeriod) {
      bucket.publishedCount += 1;
    }

    state.completedSnapshots.sort(
      (a, b) => b.executedAtMs - a.executedAtMs || b.milestoneDay - a.milestoneDay,
    );

    const latestEntry = state.completedSnapshots[0] ?? null;
    const latestSnap = latestEntry?.snap ?? null;
    const afterSnap = latestSnap ?? normalizeRetestMetricSnapshot(state.afterMetricsRaw);

    const anyCitationHit =
      state.completedSnapshots.some((item) => item.snap.citationHit) ||
      Boolean(afterSnap?.citationHit);

    if (state.crawlStatus === 'OK' && state.completedSnapshots.length > 0 && !anyCitationHit) {
      const key = canonicalizeNearMissUrl(state.publishedUrl) || `publish:${state.publishRecordId}`;
      tier3aKeys.add(key);
    }

    if (!afterSnap) continue;

    bucket.completedRetestCount += 1;
    if (anyCitationHit) {
      bucket.citationHitCount += 1;
    }

    const beforeSnap = normalizeRetestMetricSnapshot(state.beforeMetricsRaw);
    const before01 =
      beforeSnap && Number.isFinite(beforeSnap.mentionRate)
        ? normalizePercentToRate01(beforeSnap.mentionRate)
        : null;
    const after01 = latestSnap
      ? extractNormalizedSnapshotMentionRate01(latestSnap)
      : Number.isFinite(afterSnap.mentionRate)
        ? normalizePercentToRate01(afterSnap.mentionRate)
        : null;

    if (before01 !== null && after01 !== null) {
      bucket.mentionDeltas.push(after01 - before01);
    }

    const deltaPp =
      before01 !== null && after01 !== null ? round1((after01 - before01) * 100) : null;
    const newlyCited = anyCitationHit && !Boolean(beforeSnap?.citationHit);

    retestHits.push({
      articleTitle: state.articleTitle,
      channel: state.channel,
      ...(state.provider ? { provider: state.provider } : {}),
      publishedUrl: state.publishedUrl,
      milestoneDay: latestEntry?.milestoneDay ?? 7,
      beforeMentionRate: before01,
      afterMentionRate: after01,
      mentionRateDeltaPp: deltaPp,
      citationHit: anyCitationHit,
      newlyCited,
    });
  }

  retestHits.sort(
    (a, b) =>
      (b.citationHit ? 1 : 0) - (a.citationHit ? 1 : 0) ||
      (b.mentionRateDeltaPp ?? -999) - (a.mentionRateDeltaPp ?? -999) ||
      b.milestoneDay - a.milestoneDay,
  );

  const channelRanking: GeoRoiReportChannelRank[] = [...channelBuckets.values()]
    .map((bucket) => {
      const citationHitRate =
        bucket.completedRetestCount > 0
          ? round4(bucket.citationHitCount / bucket.completedRetestCount)
          : null;
      const citationHitWilson =
        bucket.completedRetestCount > 0
          ? computeWilsonInterval(bucket.citationHitCount, bucket.completedRetestCount)
          : null;
      const avgMentionRateDelta =
        bucket.mentionDeltas.length > 0
          ? round4(
              bucket.mentionDeltas.reduce((acc, v) => acc + v, 0) / bucket.mentionDeltas.length,
            )
          : null;

      return {
        channel: bucket.channel,
        provider: bucket.provider,
        mode: bucket.mode,
        publishedCount: bucket.publishedCount,
        completedRetestCount: bucket.completedRetestCount,
        citationHitCount: bucket.citationHitCount,
        citationHitRate,
        citationHitWilson,
        avgMentionRateDelta,
      };
    })
    .sort((a, b) => {
      if (a.citationHitRate !== null && b.citationHitRate === null) return -1;
      if (a.citationHitRate === null && b.citationHitRate !== null) return 1;
      if (
        a.citationHitRate !== null &&
        b.citationHitRate !== null &&
        b.citationHitRate !== a.citationHitRate
      ) {
        return b.citationHitRate - a.citationHitRate;
      }
      if (b.citationHitCount !== a.citationHitCount) return b.citationHitCount - a.citationHitCount;
      if (b.publishedCount !== a.publishedCount) return b.publishedCount - a.publishedCount;
      return a.channel.localeCompare(b.channel);
    });

  // ==================== 5. Near-Miss 4-Tier & Boost Conversion ====================
  const retrievedUrlOpened = new Map<string, boolean>();
  for (const row of input.uncitedRetrievedSources) {
    if (row.wasCited) continue;
    if (row.observation?.status && row.observation.status !== 'SUCCESS') continue;
    if (isNoiseCitationUrl(row.url)) continue;
    const key = canonicalizeNearMissUrl(row.url);
    if (!key) continue;
    const prev = retrievedUrlOpened.get(key) ?? false;
    retrievedUrlOpened.set(key, prev || Boolean(row.wasOpened));
  }

  let openedNotCitedCount = 0;
  let retrievedNotCitedCount = 0;
  for (const wasOpened of retrievedUrlOpened.values()) {
    if (wasOpened) {
      openedNotCitedCount += 1;
    } else {
      retrievedNotCitedCount += 1;
    }
  }

  let mentionedNotOwnedCount = 0;
  for (const agg of promptAggMap.values()) {
    if (agg.mentioned && agg.ownedCitations === 0 && agg.nonOwnedCitations > 0) {
      mentionedNotOwnedCount += 1;
    }
  }

  const tierCounts: Record<NearMissTier, number> = {
    OPENED_NOT_CITED: openedNotCitedCount,
    RETRIEVED_NOT_CITED: retrievedNotCitedCount,
    CRAWLED_NOT_CITED: tier3aKeys.size,
    MENTIONED_NOT_OWNED: mentionedNotOwnedCount,
  };

  let convertedToCited = 0;
  for (const brief of input.nearMissBoostBriefs) {
    let converted = false;

    for (const article of brief.articles ?? []) {
      for (const pub of article.publishRecords ?? []) {
        const afterSnap = normalizeRetestMetricSnapshot(pub.afterMetrics);
        if (afterSnap?.citationHit) {
          converted = true;
          break;
        }
        for (const sched of pub.retestSchedules ?? []) {
          const snap = normalizeGeoRetestMetricsSnapshot(sched.metricsSnapshotJson);
          if (snap?.citationHit) {
            converted = true;
            break;
          }
        }
        if (converted) break;
      }
      if (converted) break;
    }

    if (!converted) {
      const briefTimeMs = brief.createdAt.getTime();
      const sourceCanonical = brief.sourceCitationUrl
        ? canonicalizeNearMissUrl(brief.sourceCitationUrl)
        : '';
      if (sourceCanonical) {
        const latestCiteMs = citedUrlLatestTime.get(sourceCanonical);
        if (latestCiteMs !== undefined && latestCiteMs >= briefTimeMs) {
          converted = true;
        }
      }
      if (!converted && brief.targetPrompt) {
        const promptKey = normalizePromptKey(brief.targetPrompt);
        const latestOwnedMs = ownedCitedPromptLatestTime.get(promptKey);
        if (latestOwnedMs !== undefined && latestOwnedMs >= briefTimeMs) {
          converted = true;
        }
      }
    }

    if (converted) {
      convertedToCited += 1;
    }
  }

  const nearMiss: GeoRoiReportNearMissSummary = {
    totalOpportunities:
      tierCounts.OPENED_NOT_CITED +
      tierCounts.RETRIEVED_NOT_CITED +
      tierCounts.CRAWLED_NOT_CITED +
      tierCounts.MENTIONED_NOT_OWNED,
    boostBriefsCreated: input.nearMissBoostBriefs.length,
    convertedToCited,
    tierCounts,
  };

  // ==================== 6. Milestone Trend & Overview DiD ====================
  const allDidEntries: DidSampleEntry[] = [];

  type MilestoneBucket = {
    milestoneDay: number;
    trials: number;
    hits: number;
    controlTrials: number;
    controlHits: number;
    controlRateSum: number;
    controlRateWeight: number;
    didEntries: DidSampleEntry[];
  };
  const milestoneBuckets = new Map<number, MilestoneBucket>();

  // Track T+0 baseline across unique publish records that have beforeMetrics
  const baselineRatesByRecord = new Map<string, number>();
  const baselineControlRates: number[] = [];

  for (const state of recordStates.values()) {
    const before = normalizeRetestMetricSnapshot(state.beforeMetricsRaw);
    if (before && Number.isFinite(before.mentionRate)) {
      baselineRatesByRecord.set(
        state.publishRecordId,
        normalizePercentToRate01(before.mentionRate),
      );
    }
  }

  for (const sched of input.periodCompletedSchedules) {
    if (sched.status !== undefined && sched.status !== 'COMPLETED') continue;
    const snap = normalizeGeoRetestMetricsSnapshot(sched.metricsSnapshotJson);
    if (!snap) continue;

    let mBucket = milestoneBuckets.get(sched.milestoneDay);
    if (!mBucket) {
      mBucket = {
        milestoneDay: sched.milestoneDay,
        trials: 0,
        hits: 0,
        controlTrials: 0,
        controlHits: 0,
        controlRateSum: 0,
        controlRateWeight: 0,
        didEntries: [],
      };
      milestoneBuckets.set(sched.milestoneDay, mBucket);
    }

    const trials = snap.sampleCount !== undefined && snap.sampleCount > 0 ? snap.sampleCount : 1;
    const currentRate01 = extractSnapshotMentionRate01(sched.metricsSnapshotJson) ?? 0;
    const hits =
      snap.hitCount !== undefined && snap.sampleCount !== undefined && snap.sampleCount > 0
        ? Math.min(trials, snap.hitCount)
        : Math.round(currentRate01 * trials);

    mBucket.trials += trials;
    mBucket.hits += hits;

    const beforeSnap = normalizeRetestMetricSnapshot(sched.publishRecord?.beforeMetrics);
    if (beforeSnap && Number.isFinite(beforeSnap.mentionRate) && sched.publishRecord) {
      if (!baselineRatesByRecord.has(sched.publishRecord.id)) {
        baselineRatesByRecord.set(
          sched.publishRecord.id,
          normalizePercentToRate01(beforeSnap.mentionRate),
        );
      }
    }

    const ctrl = normalizeGeoRetestControlMetricsSnapshot(sched.controlMetricsJson);
    if (ctrl) {
      const ctrlRate01 = extractControlRate01(ctrl);
      const ctrlWeight = ctrl.sampleCount > 0 ? ctrl.sampleCount : 1;
      if (ctrl.sampleCount > 0) {
        mBucket.controlTrials += ctrl.sampleCount;
        mBucket.controlHits += Math.min(ctrl.sampleCount, ctrl.hitCount);
      }
      mBucket.controlRateSum += ctrlRate01 * ctrlWeight;
      mBucket.controlRateWeight += ctrlWeight;

      if (ctrl.baselineMentionRate !== null && Number.isFinite(ctrl.baselineMentionRate)) {
        const ctrlBase01 = normalizePercentToRate01(ctrl.baselineMentionRate);
        baselineControlRates.push(ctrlBase01);

        if (beforeSnap && Number.isFinite(beforeSnap.mentionRate)) {
          const tBase01 = normalizePercentToRate01(beforeSnap.mentionRate);
          const tCurr01 = currentRate01;
          const didEntry: DidSampleEntry = {
            weight: trials,
            treatmentBaseline: tBase01,
            treatmentCurrent: tCurr01,
            controlBaseline: ctrlBase01,
            controlCurrent: ctrlRate01,
            ...(ctrl.did ? { precomputed: ctrl.did } : {}),
          };
          mBucket.didEntries.push(didEntry);
          allDidEntries.push(didEntry);
        } else if (ctrl.did) {
          const didEntry: DidSampleEntry = { weight: trials, precomputed: ctrl.did };
          mBucket.didEntries.push(didEntry);
          allDidEntries.push(didEntry);
        }
      } else if (ctrl.did) {
        const didEntry: DidSampleEntry = { weight: trials, precomputed: ctrl.did };
        mBucket.didEntries.push(didEntry);
        allDidEntries.push(didEntry);
      }
    }
  }

  const milestoneTrend: GeoRoiReportMilestonePoint[] = [];

  if (baselineRatesByRecord.size > 0) {
    const rates = [...baselineRatesByRecord.values()];
    const trials = rates.length;
    const avgRate = rates.reduce((acc, r) => acc + r, 0) / trials;
    const hits = Math.min(trials, Math.max(0, Math.round(avgRate * trials)));
    const wilson = computeWilsonInterval(hits, trials);
    const baselineControlMentionRate =
      baselineControlRates.length > 0
        ? round4(baselineControlRates.reduce((acc, r) => acc + r, 0) / baselineControlRates.length)
        : null;

    milestoneTrend.push({
      milestoneDay: 0,
      trials,
      hits,
      mentionRate: round4(avgRate),
      wilson,
      controlMentionRate: baselineControlMentionRate,
      did: null,
    });
  }

  const sortedMilestones = [...milestoneBuckets.values()].sort(
    (a, b) => a.milestoneDay - b.milestoneDay,
  );
  for (const mBucket of sortedMilestones) {
    const wilson = computeWilsonInterval(mBucket.hits, mBucket.trials);
    const controlMentionRate =
      mBucket.controlTrials > 0
        ? round4(clamp01(mBucket.controlHits / mBucket.controlTrials))
        : mBucket.controlRateWeight > 0
          ? round4(clamp01(mBucket.controlRateSum / mBucket.controlRateWeight))
          : null;
    const did = aggregateDidEntries(mBucket.didEntries);

    milestoneTrend.push({
      milestoneDay: mBucket.milestoneDay,
      trials: mBucket.trials,
      hits: mBucket.hits,
      mentionRate: wilson.rate,
      wilson,
      controlMentionRate,
      did,
    });
  }

  const overviewDid = aggregateDidEntries(allDidEntries);

  // ==================== 7. Weekly Changes (Improvements & Priority Gaps) ====================
  const improvements: GeoRoiReportImprovementItem[] = [];

  if (prevEval && prevEval.totalObservations > 0) {
    for (const currBucket of currentEval.promptBuckets.values()) {
      const prevBucket = prevEval.promptBuckets.get(currBucket.bucketKey);
      if (!prevBucket || prevBucket.observations <= 0) continue;

      const currRate = round4(currBucket.mentionHits / currBucket.observations);
      const prevRate = round4(prevBucket.mentionHits / prevBucket.observations);
      const deltaPp = round1((currRate - prevRate) * 100);
      const posImproved =
        currBucket.bestPosition !== null &&
        prevBucket.bestPosition !== null &&
        currBucket.bestPosition < prevBucket.bestPosition;

      if (deltaPp > 0 || (deltaPp >= 0 && posImproved)) {
        improvements.push({
          kind: deltaPp > 0 ? 'PROMPT_LIFT' : 'POSITION_UP',
          promptText: currBucket.promptText,
          ...(currBucket.productLineName ? { productLineName: currBucket.productLineName } : {}),
          previousMentionRate: prevRate,
          currentMentionRate: currRate,
          mentionRateDeltaPp: deltaPp,
          previousBestPosition: prevBucket.bestPosition,
          currentBestPosition: currBucket.bestPosition,
          previousHits: prevBucket.mentionHits,
          previousObservations: prevBucket.observations,
          currentHits: currBucket.mentionHits,
          currentObservations: currBucket.observations,
        });
      }
    }
  }

  for (const hit of retestHits) {
    if (!hit.newlyCited && !(hit.citationHit && (hit.mentionRateDeltaPp ?? 0) > 0)) {
      continue;
    }
    improvements.push({
      kind: 'RETEST_CITED',
      promptText:
        hit.articleTitle ||
        localizeRoiReportChannelLabel(hit.channel, hit.provider, isZh ? 'zh' : 'en'),
      publishedUrl: hit.publishedUrl,
      previousMentionRate: hit.beforeMentionRate,
      currentMentionRate: hit.afterMentionRate,
      mentionRateDeltaPp: hit.mentionRateDeltaPp,
      previousBestPosition: null,
      currentBestPosition: null,
    });
  }

  improvements.sort((a, b) => {
    const dDiff = (b.mentionRateDeltaPp ?? 0) - (a.mentionRateDeltaPp ?? 0);
    if (dDiff !== 0) return dDiff;
    const retestDiff = (b.kind === 'RETEST_CITED' ? 1 : 0) - (a.kind === 'RETEST_CITED' ? 1 : 0);
    if (retestDiff !== 0) return retestDiff;
    const aClimb =
      a.previousBestPosition !== null && a.currentBestPosition !== null
        ? a.previousBestPosition - a.currentBestPosition
        : 0;
    const bClimb =
      b.previousBestPosition !== null && b.currentBestPosition !== null
        ? b.previousBestPosition - b.currentBestPosition
        : 0;
    if (bClimb !== aClimb) return bClimb - aClimb;
    return a.promptText.localeCompare(b.promptText);
  });

  const allGapCandidates: PromptGapCandidate[] = [...currentEval.promptBuckets.values()]
    .map((bucket) => {
      const rate = round4(bucket.mentionHits / bucket.observations);
      const topCompetitors = [...bucket.competitorCounts.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, 3)
        .map(([name]) => name);
      const topCitedDomains: GeoRoiReportDomainCount[] = [...bucket.nonOwnedDomainCounts.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, 3)
        .map(([domain, count]) => ({ domain, count }));
      return {
        productLineId: bucket.productLineId,
        promptText: bucket.promptText,
        ...(bucket.productLineName ? { productLineName: bucket.productLineName } : {}),
        observations: bucket.observations,
        mentionHits: bucket.mentionHits,
        mentionRate: rate,
        topCompetitors,
        topCitedDomains,
      };
    })
    .filter((item) => item.mentionRate < 1)
    .sort(
      (a, b) =>
        a.mentionRate - b.mentionRate ||
        b.observations - a.observations ||
        b.topCompetitors.length - a.topCompetitors.length ||
        a.promptText.localeCompare(b.promptText),
    );

  const gaps: GeoRoiReportGapItem[] = allGapCandidates
    .slice(0, 5)
    .map(({ productLineId: _productLineId, ...rest }) => rest);

  const topCompetingDomains: GeoRoiReportDomainCount[] = [
    ...currentEval.globalNonOwnedDomainCounts.entries(),
  ]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 5)
    .map(([domain, count]) => ({ domain, count }));

  const weeklyChanges: GeoRoiReportWeeklyChanges = {
    improvements: improvements.slice(0, 5),
    gaps,
    topCompetingDomains,
  };

  // ==================== 8. Work Summary ====================
  const completedRunIds = new Set<string>(currentEval.distinctRunIds);
  for (const run of input.periodRuns ?? []) {
    const st = (run.status ?? 'COMPLETED').toUpperCase();
    if (st === 'COMPLETED' || st === 'PARTIAL') {
      completedRunIds.add(run.id);
    }
  }

  const periodArticlesSorted = [...(input.periodArticles ?? [])].sort(
    (a, b) => b.createdAt.getTime() - a.createdAt.getTime() || a.title.localeCompare(b.title),
  );
  const articleItems: GeoRoiReportArticleItem[] = periodArticlesSorted.slice(0, 10).map((art) => {
    const matchedLine = art.productLineId ? (lineById.get(art.productLineId) ?? null) : null;
    const rawScore =
      typeof art.geoScore === 'number' && Number.isFinite(art.geoScore)
        ? Math.min(100, Math.max(0, Math.round(art.geoScore)))
        : 0;
    return {
      title: art.title.trim() || (isZh ? '未命名稿件' : 'Untitled Article'),
      productLineName: matchedLine
        ? (productLineLabelById.get(matchedLine.id) ??
          resolveProductLineLabelForReport(matchedLine, market, isZh))
        : null,
      geoScore: rawScore,
      status: normalizeArticleStatus(art.status),
      createdAt: art.createdAt.toISOString(),
    };
  });

  const articlePool = input.allBrandArticles ?? input.periodArticles ?? [];
  let readyUnpublishedArticles = 0;
  let highScoreReadyArticles = 0;
  for (const art of articlePool) {
    const status = normalizeArticleStatus(art.status);
    if (status === 'PUBLISHED') continue;
    readyUnpublishedArticles += 1;
    const score =
      typeof art.geoScore === 'number' && Number.isFinite(art.geoScore) ? art.geoScore : 0;
    if (status === 'READY' || score >= 70) {
      highScoreReadyArticles += 1;
    }
  }

  const completedRetestsCount =
    input.periodCompletedSchedules.filter((s) => s.status === undefined || s.status === 'COMPLETED')
      .length || retestHits.length;
  const retestNewCitationHits = retestHits.filter((h) => h.newlyCited).length;
  const distinctCoveredPrompts = new Set(
    [...currentEval.promptBuckets.values()].map((b) => b.promptKey),
  ).size;

  const workSummary: GeoRoiReportWorkSummary = {
    runsCompleted: completedRunIds.size,
    promptsCovered: distinctCoveredPrompts,
    validObservations: totalObservations,
    briefsCreatedOrUpdated: (input.periodBriefs ?? []).length,
    articlesGenerated: periodArticlesSorted.length,
    readyUnpublishedArticles,
    highScoreReadyArticles,
    publishedArticles: funnel.publishedTotal,
    completedRetests: completedRetestsCount,
    retestNewCitationHits,
    articles: articleItems,
    retestHits: retestHits.slice(0, 10).map(({ newlyCited: _newlyCited, ...rest }) => rest),
  };

  // ==================== 9. Rule-Based Top 3 Next Actions ====================
  const nextActions = buildRuleBasedNextActions({
    isZh,
    totalObservations,
    mentionRate,
    ownedCitationRate,
    byEngine,
    byProductLine,
    gaps,
    gapCandidates: allGapCandidates,
    topCompetingDomains,
    workSummary,
  });

  // ==================== 10. Points ROI (persisted internally, hidden in UI/HTML/Public) ====================
  let totalPointsSpent = 0;
  for (const log of input.pointLogs) {
    if (!pointLogMatchesScope(log, input.attributionScope)) continue;
    const spend = log.delta < 0 ? -log.delta : Math.max(0, log.listPrice);
    if (Number.isFinite(spend) && spend > 0) {
      totalPointsSpent += Math.round(spend);
    }
  }

  const distinctPublishedArticleIds = new Set(
    input.periodPublishRecords.map((r) => r.articleId).filter(Boolean),
  );
  const articlesPublished = distinctPublishedArticleIds.size;
  const citationHitsGained = channelRanking.reduce((acc, item) => acc + item.citationHitCount, 0);

  const pointsRoi: GeoRoiReportPointsSummary = {
    totalPointsSpent,
    articlesPublished,
    citationHitsGained,
    pointsPerPublishedArticle:
      articlesPublished > 0 ? round2(totalPointsSpent / articlesPublished) : null,
    pointsPerCitationHit:
      citationHitsGained > 0 ? round2(totalPointsSpent / citationHitsGained) : null,
  };

  return {
    version: 1,
    overview: {
      totalObservations,
      mentionHits,
      mentionRate,
      mentionWilson,
      citationHits,
      citationRate,
      ownedCitationHits,
      ownedCitationRate,
      avgPosition: overviewPosMetrics.avgPosition,
      top1Hits,
      top1RatePct: overviewPosMetrics.top1RatePct,
      top3Hits,
      top3RatePct: overviewPosMetrics.top3RatePct,
      mrrScore: overviewPosMetrics.mrrScore,
      confidenceLevel: mentionWilson.confidenceLevel,
      did: overviewDid,
      ...(simulatedObservations > 0
        ? { simulatedObservations, hasSimulatedObservations: true }
        : {}),
    },
    ownedCitationShare,
    ...(previousPeriod ? { previousPeriod } : {}),
    ...(byProductLine.length > 0 ? { byProductLine } : {}),
    byEngine,
    weeklyChanges,
    workSummary,
    nextActions,
    nearMiss,
    funnel,
    channelRanking,
    milestoneTrend,
    pointsRoi,
  };
}

function safeInt(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : fallback;
}

function safeOptionalInt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : undefined;
}

function safeRate01(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? round4(clamp01(value)) : fallback;
}

function safeNullableRate01(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? round4(clamp01(value)) : null;
}

function safeNullableNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function safeNullableDeltaPp(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const clamped = Math.min(100, Math.max(-100, value));
  return round1(clamped);
}

function safeOptionalPct100(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  const clamped = Math.min(100, Math.max(0, value));
  return Math.round(clamped * 10) / 10;
}

function asRecord(raw: unknown): Record<string, unknown> | null {
  return raw && typeof raw === 'object' && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : null;
}

function parseDomainCounts(raw: unknown): GeoRoiReportDomainCount[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map(asRecord)
    .filter((item): item is Record<string, unknown> => Boolean(item))
    .map((item) => ({
      domain: typeof item.domain === 'string' ? item.domain : '',
      count: safeInt(item.count),
    }))
    .filter((item) => item.domain.length > 0);
}

const VALID_IMPROVEMENT_KINDS = new Set<GeoRoiReportImprovementKind>([
  'PROMPT_LIFT',
  'POSITION_UP',
  'RETEST_CITED',
]);

const VALID_NEXT_ACTION_CODES = new Set<GeoRoiReportNextActionCode>([
  'PUBLISH_READY_ARTICLES',
  'BOOST_OWNED_CITATIONS',
  'ATTACK_WEAK_LINE_OR_GAPS',
  'EXPAND_MONITORING_SAMPLE',
  'GENERATE_FIRST_ARTICLES',
]);

function parseWilsonOrFallback(raw: unknown, hits: number, trials: number): WilsonInterval {
  const parsed = wilsonIntervalSchema.safeParse(raw);
  if (parsed.success) return parsed.data;
  return computeWilsonInterval(hits, trials);
}

function parseDidOrNull(raw: unknown): DifferenceInDifferencesResult | null {
  if (raw === null || raw === undefined) return null;
  const parsed = differenceInDifferencesSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/**
 * 防御性反序列化持久化 `GeoRoiReport.summaryJson`，保证读路径绝不重算、绝不抛异常。
 */
export function parseStoredSummaryJson(raw: unknown): GeoRoiReportSummaryDto {
  const obj = asRecord(raw) ?? {};
  const rawOverview = asRecord(obj.overview) ?? {};

  const totalObservations = safeInt(rawOverview.totalObservations);
  const mentionHits = safeInt(rawOverview.mentionHits);
  const mentionWilson = parseWilsonOrFallback(
    rawOverview.mentionWilson,
    mentionHits,
    totalObservations,
  );
  const citationHits = safeInt(rawOverview.citationHits);
  const ownedCitationHits = safeInt(rawOverview.ownedCitationHits);
  const simulatedObservations = safeInt(rawOverview.simulatedObservations);
  const hasSimulatedObservations =
    rawOverview.hasSimulatedObservations === true || simulatedObservations > 0;
  const overviewTop1Hits = safeOptionalInt(rawOverview.top1Hits);
  const overviewTop1RatePct = safeOptionalPct100(rawOverview.top1RatePct);
  const overviewTop3Hits = safeOptionalInt(rawOverview.top3Hits);
  const overviewTop3RatePct = safeOptionalPct100(rawOverview.top3RatePct);
  const overviewMrrScore = safeOptionalPct100(rawOverview.mrrScore);

  const rawOwnedShare = asRecord(obj.ownedCitationShare);
  const ownedCitationShare: GeoRoiReportOwnedCitationShare | undefined = rawOwnedShare
    ? {
        ownedCitations: safeInt(rawOwnedShare.ownedCitations),
        totalCitations: safeInt(rawOwnedShare.totalCitations),
        shareRate: safeNullableRate01(rawOwnedShare.shareRate),
      }
    : undefined;

  const rawPrev = asRecord(obj.previousPeriod);
  const previousPeriod: GeoRoiReportPreviousPeriodSummary | undefined = rawPrev
    ? {
        periodStart: typeof rawPrev.periodStart === 'string' ? rawPrev.periodStart : '',
        periodEnd: typeof rawPrev.periodEnd === 'string' ? rawPrev.periodEnd : '',
        totalObservations: safeInt(rawPrev.totalObservations),
        mentionHits: safeInt(rawPrev.mentionHits),
        mentionRate: safeRate01(rawPrev.mentionRate),
        top1Hits: safeInt(rawPrev.top1Hits),
        top1RatePct: safeOptionalPct100(rawPrev.top1RatePct) ?? 0,
        top3Hits: safeInt(rawPrev.top3Hits),
        top3RatePct: safeOptionalPct100(rawPrev.top3RatePct) ?? 0,
        ownedCitationHits: safeInt(rawPrev.ownedCitationHits),
        ownedCitationRate: safeRate01(rawPrev.ownedCitationRate),
        ownedCitationShare: safeNullableRate01(rawPrev.ownedCitationShare),
        mentionRateDeltaPp: safeNullableDeltaPp(rawPrev.mentionRateDeltaPp),
        top1RateDeltaPp: safeNullableDeltaPp(rawPrev.top1RateDeltaPp),
        ownedCitationRateDeltaPp: safeNullableDeltaPp(rawPrev.ownedCitationRateDeltaPp),
      }
    : undefined;

  const byProductLine: GeoRoiReportProductLineMetric[] | undefined = Array.isArray(
    obj.byProductLine,
  )
    ? obj.byProductLine
        .map(asRecord)
        .filter((item): item is Record<string, unknown> => Boolean(item))
        .map((item) => {
          const rawComp = asRecord(item.topCompetitor);
          const topCompetitor: GeoRoiReportTopCompetitor | null =
            rawComp && typeof rawComp.name === 'string' && rawComp.name.trim()
              ? {
                  name: rawComp.name.trim(),
                  mentionHits: safeInt(rawComp.mentionHits),
                  observations: safeInt(rawComp.observations),
                  mentionRate: safeRate01(rawComp.mentionRate),
                }
              : null;
          return {
            productLineId: typeof item.productLineId === 'string' ? item.productLineId : null,
            productLineName:
              typeof item.productLineName === 'string' ? item.productLineName : 'General',
            observations: safeInt(item.observations),
            mentionHits: safeInt(item.mentionHits),
            mentionRate: safeRate01(item.mentionRate),
            mentionRateDeltaPp: safeNullableDeltaPp(item.mentionRateDeltaPp),
            top1Hits: safeInt(item.top1Hits),
            top1RatePct: safeOptionalPct100(item.top1RatePct) ?? 0,
            top3Hits: safeInt(item.top3Hits),
            top3RatePct: safeOptionalPct100(item.top3RatePct) ?? 0,
            ownedCitationHits: safeInt(item.ownedCitationHits),
            ownedCitationRate: safeRate01(item.ownedCitationRate),
            ownedCitationRateDeltaPp: safeNullableDeltaPp(item.ownedCitationRateDeltaPp),
            topCompetitor,
          };
        })
    : undefined;

  const byEngine: GeoRoiReportEngineMetric[] = Array.isArray(obj.byEngine)
    ? obj.byEngine
        .map(asRecord)
        .filter((item): item is Record<string, unknown> => Boolean(item))
        .map((item) => {
          const obs = safeInt(item.observations);
          const mRate = safeRate01(item.mentionRate);
          const wilson = parseWilsonOrFallback(item.mentionWilson, Math.round(mRate * obs), obs);
          const mentionHitsOpt = safeOptionalInt(item.mentionHits);
          const ownedCitationHitsOpt = safeOptionalInt(item.ownedCitationHits);
          const top1HitsOpt = safeOptionalInt(item.top1Hits);
          const top1RatePct = safeOptionalPct100(item.top1RatePct);
          const top3RatePct = safeOptionalPct100(item.top3RatePct);
          const mrrScore = safeOptionalPct100(item.mrrScore);
          return {
            engine: typeof item.engine === 'string' ? item.engine : 'unknown',
            observations: obs,
            ...(mentionHitsOpt !== undefined ? { mentionHits: mentionHitsOpt } : {}),
            mentionRate: mRate,
            citationRate: safeRate01(item.citationRate),
            ...(ownedCitationHitsOpt !== undefined
              ? { ownedCitationHits: ownedCitationHitsOpt }
              : {}),
            ownedCitationRate: safeRate01(item.ownedCitationRate),
            avgPosition: safeNullableNumber(item.avgPosition),
            ...(top1HitsOpt !== undefined ? { top1Hits: top1HitsOpt } : {}),
            ...(top1RatePct !== undefined ? { top1RatePct } : {}),
            ...(top3RatePct !== undefined ? { top3RatePct } : {}),
            ...(mrrScore !== undefined ? { mrrScore } : {}),
            ...(item.mentionRateDeltaPp !== undefined
              ? { mentionRateDeltaPp: safeNullableDeltaPp(item.mentionRateDeltaPp) }
              : {}),
            ...(item.ownedCitationRateDeltaPp !== undefined
              ? { ownedCitationRateDeltaPp: safeNullableDeltaPp(item.ownedCitationRateDeltaPp) }
              : {}),
            ...(item.top1RateDeltaPp !== undefined
              ? { top1RateDeltaPp: safeNullableDeltaPp(item.top1RateDeltaPp) }
              : {}),
            mentionWilson: wilson,
          };
        })
    : [];

  const rawChanges = asRecord(obj.weeklyChanges);
  const weeklyChanges: GeoRoiReportWeeklyChanges | undefined = rawChanges
    ? {
        improvements: Array.isArray(rawChanges.improvements)
          ? rawChanges.improvements
              .map(asRecord)
              .filter((item): item is Record<string, unknown> => Boolean(item))
              .map((item) => {
                const rawKind =
                  typeof item.kind === 'string' &&
                  VALID_IMPROVEMENT_KINDS.has(item.kind as GeoRoiReportImprovementKind)
                    ? (item.kind as GeoRoiReportImprovementKind)
                    : 'PROMPT_LIFT';
                const prevHits = safeOptionalInt(item.previousHits);
                const prevObs = safeOptionalInt(item.previousObservations);
                const currHits = safeOptionalInt(item.currentHits);
                const currObs = safeOptionalInt(item.currentObservations);
                return {
                  kind: rawKind,
                  promptText: typeof item.promptText === 'string' ? item.promptText : '',
                  ...(typeof item.productLineName === 'string'
                    ? { productLineName: item.productLineName }
                    : {}),
                  ...(typeof item.publishedUrl === 'string'
                    ? { publishedUrl: item.publishedUrl }
                    : {}),
                  previousMentionRate: safeNullableRate01(item.previousMentionRate),
                  currentMentionRate: safeNullableRate01(item.currentMentionRate),
                  mentionRateDeltaPp: safeNullableDeltaPp(item.mentionRateDeltaPp),
                  previousBestPosition: safeNullableNumber(item.previousBestPosition),
                  currentBestPosition: safeNullableNumber(item.currentBestPosition),
                  ...(prevHits !== undefined ? { previousHits: prevHits } : {}),
                  ...(prevObs !== undefined ? { previousObservations: prevObs } : {}),
                  ...(currHits !== undefined ? { currentHits: currHits } : {}),
                  ...(currObs !== undefined ? { currentObservations: currObs } : {}),
                };
              })
              .filter((item) => item.promptText.length > 0)
          : [],
        gaps: Array.isArray(rawChanges.gaps)
          ? rawChanges.gaps
              .map(asRecord)
              .filter((item): item is Record<string, unknown> => Boolean(item))
              .map((item) => ({
                promptText: typeof item.promptText === 'string' ? item.promptText : '',
                ...(typeof item.productLineName === 'string'
                  ? { productLineName: item.productLineName }
                  : {}),
                observations: safeInt(item.observations),
                mentionHits: safeInt(item.mentionHits),
                mentionRate: safeRate01(item.mentionRate),
                topCompetitors: Array.isArray(item.topCompetitors)
                  ? item.topCompetitors.filter((c): c is string => typeof c === 'string')
                  : [],
                topCitedDomains: parseDomainCounts(item.topCitedDomains),
              }))
              .filter((item) => item.promptText.length > 0)
          : [],
        topCompetingDomains: parseDomainCounts(rawChanges.topCompetingDomains),
      }
    : undefined;

  const rawWork = asRecord(obj.workSummary);
  const workSummary: GeoRoiReportWorkSummary | undefined = rawWork
    ? {
        runsCompleted: safeInt(rawWork.runsCompleted),
        promptsCovered: safeInt(rawWork.promptsCovered),
        validObservations: safeInt(rawWork.validObservations),
        briefsCreatedOrUpdated: safeInt(rawWork.briefsCreatedOrUpdated),
        articlesGenerated: safeInt(rawWork.articlesGenerated),
        readyUnpublishedArticles: safeInt(rawWork.readyUnpublishedArticles),
        highScoreReadyArticles: safeInt(rawWork.highScoreReadyArticles),
        publishedArticles: safeInt(rawWork.publishedArticles),
        completedRetests: safeInt(rawWork.completedRetests),
        retestNewCitationHits: safeInt(rawWork.retestNewCitationHits),
        articles: Array.isArray(rawWork.articles)
          ? rawWork.articles
              .map(asRecord)
              .filter((item): item is Record<string, unknown> => Boolean(item))
              .map((item) => ({
                title: typeof item.title === 'string' ? item.title : '',
                productLineName:
                  typeof item.productLineName === 'string' ? item.productLineName : null,
                geoScore: Math.min(100, safeInt(item.geoScore)),
                status: normalizeArticleStatus(
                  typeof item.status === 'string' ? item.status : null,
                ),
                createdAt: typeof item.createdAt === 'string' ? item.createdAt : '',
              }))
              .filter((item) => item.title.length > 0)
          : [],
        retestHits: Array.isArray(rawWork.retestHits)
          ? rawWork.retestHits
              .map(asRecord)
              .filter((item): item is Record<string, unknown> => Boolean(item))
              .map((item) => {
                const provider = parseProvider(
                  typeof item.provider === 'string' ? item.provider : null,
                );
                return {
                  articleTitle: typeof item.articleTitle === 'string' ? item.articleTitle : null,
                  channel: typeof item.channel === 'string' ? item.channel : 'Unknown',
                  ...(item.provider !== undefined ? { provider } : {}),
                  publishedUrl: typeof item.publishedUrl === 'string' ? item.publishedUrl : '',
                  milestoneDay: safeInt(item.milestoneDay, 7),
                  beforeMentionRate: safeNullableRate01(item.beforeMentionRate),
                  afterMentionRate: safeNullableRate01(item.afterMentionRate),
                  mentionRateDeltaPp: safeNullableDeltaPp(item.mentionRateDeltaPp),
                  citationHit: Boolean(item.citationHit),
                };
              })
          : [],
      }
    : undefined;

  const nextActions: GeoRoiReportNextAction[] | undefined = Array.isArray(obj.nextActions)
    ? obj.nextActions
        .map(asRecord)
        .filter((item): item is Record<string, unknown> => Boolean(item))
        .map((item, idx) => {
          const code =
            typeof item.code === 'string' &&
            VALID_NEXT_ACTION_CODES.has(item.code as GeoRoiReportNextActionCode)
              ? (item.code as GeoRoiReportNextActionCode)
              : 'ATTACK_WEAK_LINE_OR_GAPS';
          const rawPrio = safeInt(item.priority, idx + 1);
          const priority = (rawPrio >= 1 && rawPrio <= 3 ? rawPrio : Math.min(3, idx + 1)) as
            1 | 2 | 3;
          return {
            priority,
            code,
            title: typeof item.title === 'string' ? item.title : '',
            detail: typeof item.detail === 'string' ? item.detail : '',
          };
        })
        .filter((item) => item.title.length > 0)
        .slice(0, 3)
    : undefined;

  const rawNearMiss = asRecord(obj.nearMiss) ?? {};
  const rawTierCounts = asRecord(rawNearMiss.tierCounts) ?? {};
  const tierCounts: Record<NearMissTier, number> = {
    OPENED_NOT_CITED: safeInt(rawTierCounts.OPENED_NOT_CITED),
    RETRIEVED_NOT_CITED: safeInt(rawTierCounts.RETRIEVED_NOT_CITED),
    CRAWLED_NOT_CITED: safeInt(rawTierCounts.CRAWLED_NOT_CITED),
    MENTIONED_NOT_OWNED: safeInt(rawTierCounts.MENTIONED_NOT_OWNED),
  };

  const rawFunnel = asRecord(obj.funnel) ?? {};

  const channelRanking: GeoRoiReportChannelRank[] = Array.isArray(obj.channelRanking)
    ? obj.channelRanking
        .map(asRecord)
        .filter((item): item is Record<string, unknown> => Boolean(item))
        .map((item) => {
          const completedRetestCount = safeInt(item.completedRetestCount);
          const citationHitCount = safeInt(item.citationHitCount);
          const parsedW = wilsonIntervalSchema.safeParse(item.citationHitWilson);
          const provider = parseProvider(typeof item.provider === 'string' ? item.provider : null);
          const mode = parseDistributionMode(
            typeof item.mode === 'string' ? item.mode : null,
            provider,
          );
          return {
            channel: typeof item.channel === 'string' ? item.channel : 'Unknown',
            ...(item.provider !== undefined ? { provider } : {}),
            ...(item.mode !== undefined ? { mode } : {}),
            publishedCount: safeInt(item.publishedCount),
            completedRetestCount,
            citationHitCount,
            citationHitRate: safeNullableRate01(item.citationHitRate),
            citationHitWilson: parsedW.success ? parsedW.data : null,
            avgMentionRateDelta: safeNullableNumber(item.avgMentionRateDelta),
          };
        })
    : [];

  const milestoneTrend: GeoRoiReportMilestonePoint[] = Array.isArray(obj.milestoneTrend)
    ? obj.milestoneTrend
        .map(asRecord)
        .filter((item): item is Record<string, unknown> => Boolean(item))
        .map((item) => {
          const trials = safeInt(item.trials);
          const hits = safeInt(item.hits);
          const wilson = parseWilsonOrFallback(item.wilson, hits, trials);
          return {
            milestoneDay: safeInt(item.milestoneDay),
            trials,
            hits,
            mentionRate: safeRate01(item.mentionRate, wilson.rate),
            wilson,
            ...(item.controlMentionRate !== undefined
              ? { controlMentionRate: safeNullableRate01(item.controlMentionRate) }
              : {}),
            ...(item.did !== undefined ? { did: parseDidOrNull(item.did) } : {}),
          };
        })
    : [];

  const rawPoints = asRecord(obj.pointsRoi);
  const pointsRoi: GeoRoiReportPointsSummary | undefined = rawPoints
    ? {
        totalPointsSpent: safeInt(rawPoints.totalPointsSpent),
        articlesPublished: safeInt(rawPoints.articlesPublished),
        citationHitsGained: safeInt(rawPoints.citationHitsGained),
        pointsPerPublishedArticle: safeNullableNumber(rawPoints.pointsPerPublishedArticle),
        pointsPerCitationHit: safeNullableNumber(rawPoints.pointsPerCitationHit),
      }
    : undefined;

  return {
    version: 1,
    overview: {
      totalObservations,
      mentionHits,
      mentionRate: safeRate01(rawOverview.mentionRate, mentionWilson.rate),
      mentionWilson,
      citationHits,
      citationRate: safeRate01(rawOverview.citationRate),
      ownedCitationHits,
      ownedCitationRate: safeRate01(rawOverview.ownedCitationRate),
      ...(rawOverview.avgPosition !== undefined
        ? { avgPosition: safeNullableNumber(rawOverview.avgPosition) }
        : {}),
      ...(overviewTop1Hits !== undefined ? { top1Hits: overviewTop1Hits } : {}),
      ...(overviewTop1RatePct !== undefined ? { top1RatePct: overviewTop1RatePct } : {}),
      ...(overviewTop3Hits !== undefined ? { top3Hits: overviewTop3Hits } : {}),
      ...(overviewTop3RatePct !== undefined ? { top3RatePct: overviewTop3RatePct } : {}),
      ...(overviewMrrScore !== undefined ? { mrrScore: overviewMrrScore } : {}),
      confidenceLevel: mentionWilson.confidenceLevel,
      did: parseDidOrNull(rawOverview.did),
      ...(hasSimulatedObservations
        ? { simulatedObservations, hasSimulatedObservations: true }
        : {}),
    },
    ...(ownedCitationShare ? { ownedCitationShare } : {}),
    ...(previousPeriod ? { previousPeriod } : {}),
    ...(byProductLine !== undefined ? { byProductLine } : {}),
    byEngine,
    ...(weeklyChanges ? { weeklyChanges } : {}),
    ...(workSummary ? { workSummary } : {}),
    ...(nextActions ? { nextActions } : {}),
    nearMiss: {
      totalOpportunities: safeInt(
        rawNearMiss.totalOpportunities,
        tierCounts.OPENED_NOT_CITED +
          tierCounts.RETRIEVED_NOT_CITED +
          tierCounts.CRAWLED_NOT_CITED +
          tierCounts.MENTIONED_NOT_OWNED,
      ),
      boostBriefsCreated: safeInt(rawNearMiss.boostBriefsCreated),
      convertedToCited: safeInt(rawNearMiss.convertedToCited),
      tierCounts,
    },
    funnel: {
      publishedTotal: safeInt(rawFunnel.publishedTotal),
      l1Count: safeInt(rawFunnel.l1Count),
      l2Count: safeInt(rawFunnel.l2Count),
      l3Count: safeInt(rawFunnel.l3Count),
      crawlCheckedCount: safeInt(rawFunnel.crawlCheckedCount),
      crawlOkCount: safeInt(rawFunnel.crawlOkCount),
      crawlOkRate: safeNullableRate01(rawFunnel.crawlOkRate),
      indexNowAttemptedCount: safeInt(rawFunnel.indexNowAttemptedCount),
      indexNowSuccessCount: safeInt(rawFunnel.indexNowSuccessCount),
      indexNowRate: safeNullableRate01(rawFunnel.indexNowRate),
    },
    channelRanking,
    milestoneTrend,
    ...(pointsRoi ? { pointsRoi } : {}),
  };
}

export type GeoRoiReportRowForMapper = {
  id: string;
  brandId: string;
  brandMarketId: string;
  title: string;
  periodStart: Date;
  periodEnd: Date;
  locale: string;
  whiteLabelOrg: string | null;
  summaryJson: Prisma.JsonValue;
  shareTokenHash: string | null;
  shareExpiresAt: Date | null;
  shareRevokedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  brandMarket?: { market: string } | null;
};

/**
 * 格式化控制台已鉴权视角 DTO（绝不暴露 shareTokenHash）。
 */
export function presentGeoRoiReport(
  row: GeoRoiReportRowForMapper,
  fallbackMarket?: GeoMarket,
  now: Date = new Date(),
): GeoRoiReportRecordDto {
  const market: GeoMarket =
    row.brandMarket?.market === 'GLOBAL' || fallbackMarket === 'GLOBAL' ? 'GLOBAL' : 'CN';
  const locale: SupportedLocale = resolveEffectiveLocale(row.locale, market);
  const shareActive = Boolean(
    row.shareTokenHash &&
    !row.shareRevokedAt &&
    row.shareExpiresAt &&
    row.shareExpiresAt.getTime() > now.getTime(),
  );
  const shareExpiresAt =
    !row.shareRevokedAt && row.shareExpiresAt ? row.shareExpiresAt.toISOString() : null;

  return {
    id: row.id,
    brandId: row.brandId,
    brandMarketId: row.brandMarketId,
    market,
    title: row.title,
    periodStart: row.periodStart.toISOString(),
    periodEnd: row.periodEnd.toISOString(),
    locale,
    whiteLabelOrg: row.whiteLabelOrg ?? null,
    summary: parseStoredSummaryJson(row.summaryJson),
    shareActive,
    shareExpiresAt,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function buildSafeRoiReportExportFilename(
  title: string,
  id: string,
): {
  filename: string;
  contentDisposition: string;
} {
  const cleaned = title
    .trim()
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]+/g, '-')
    .replace(/\.{2,}/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 60)
    .replace(/^[-.]+|[-.]+$/g, '');
  const safeIdSuffix = id.replace(/[^A-Za-z0-9_-]/g, '').slice(-6) || 'report';
  const stem = cleaned || `geo-roi-report-${safeIdSuffix}`;
  const filename = `${stem}.html`;
  const asciiFallback =
    stem
      .replace(/[^\x20-\x7e]+/g, '')
      .replace(/["\\]/g, '')
      .replace(/\.{2,}/g, '-')
      .replace(/-+/g, '-')
      .replace(/^[-.]+|[-.]+$/g, '') || `geo-roi-report-${safeIdSuffix}`;
  const encodedFilename = encodeURIComponent(filename).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  const contentDisposition = `attachment; filename="${asciiFallback}.html"; filename*=UTF-8''${encodedFilename}`;
  return { filename, contentDisposition };
}

export function resolvePublicAppUrl(): string {
  try {
    const env = parseEnv();
    if (env.PUBLIC_APP_URL) return env.PUBLIC_APP_URL;
    const fallback = env.WEB_ORIGIN.split(',')[0]?.trim() || 'http://localhost:3000';
    return fallback.replace(/\/+$/, '');
  } catch {
    const rawPublic = process.env.PUBLIC_APP_URL?.trim();
    if (rawPublic) return rawPublic.replace(/\/+$/, '');
    const rawWebOrigin = process.env.WEB_ORIGIN?.split(',')[0]?.trim();
    if (rawWebOrigin) return rawWebOrigin.replace(/\/+$/, '');
    return 'http://localhost:3000';
  }
}
