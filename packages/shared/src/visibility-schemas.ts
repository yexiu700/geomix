// Portions adapted from elmohq/elmo (https://github.com/elmohq/elmo), Copyright (c) 2026 Blue Whale Software, LLC, MIT License.

import { z } from 'zod';
import { GEO_MARKETS, type GeoMarket } from './brands';
import type { ItemStatusName, TaskStatusName } from './task-status';
import { normalizeVisibilityDomain } from './visibility-citations';
import {
  type CitationSourceKind,
  type CompetitorHit,
  dedupeTrimmedStrings,
  type DiscoveredCompetitorHit,
  findDisallowedMarketEngines,
  findRetiredVisibilityEngines,
  VISIBILITY_BRAND_NAME_MAX,
  VISIBILITY_ENGINE_KEYS,
  VISIBILITY_ENGINE_LABELS,
  VISIBILITY_ID_PATTERN,
  VISIBILITY_MAX_COMPETITORS,
  VISIBILITY_PROFILE_NAME_MAX,
  VISIBILITY_RUN_NAME_MAX,
  VISIBILITY_TRIGGER_TYPES,
  type VisibilityCollectorKind,
  type VisibilityCompetitor,
  type VisibilityEngineKey,
  type VisibilityNoAnswerReason,
  type VisibilityObservationErrorCode,
  type VisibilitySentiment,
  type VisibilityTriggerType,
} from './visibility-constants';
import type { RecomputedRunMetrics, ShareOfVoiceSummary } from './visibility-metrics';

const domainListSchema = z
  .array(z.string().trim().min(1, '域名不能为空').max(255, '域名过长'))
  .max(20, '最多填写 20 个域名')
  .default([])
  .transform((items, ctx) => {
    const seen = new Set<string>();
    const out: string[] = [];
    items.forEach((raw, idx) => {
      const normalized = normalizeVisibilityDomain(raw);
      if (!normalized) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [idx],
          message: `无效的域名格式：${raw}`,
        });
        return;
      }
      if (!seen.has(normalized)) {
        seen.add(normalized);
        out.push(normalized);
      }
    });
    return out;
  });

const aliasListSchema = z
  .array(z.string().trim().min(1, '别名不能为空').max(80, '别名最多 80 字'))
  .max(20, '最多填写 20 个别名')
  .default([])
  .transform((items) => dedupeTrimmedStrings(items));

export const visibilityCompetitorSchema = z.object({
  name: z
    .string({ required_error: '请填写竞品名称' })
    .trim()
    .min(1, '请填写竞品名称')
    .max(VISIBILITY_BRAND_NAME_MAX, `竞品名称不超过 ${VISIBILITY_BRAND_NAME_MAX} 字`),
  aliases: aliasListSchema,
  domains: domainListSchema,
});

export const visibilityProfileCreateSchema = z.object({
  name: z
    .string({ required_error: '请填写档案名称' })
    .trim()
    .min(1, '请填写档案名称')
    .max(VISIBILITY_PROFILE_NAME_MAX, `档案名称不超过 ${VISIBILITY_PROFILE_NAME_MAX} 字`),
  brandName: z
    .string({ required_error: '请填写主品牌名称' })
    .trim()
    .min(1, '请填写主品牌名称')
    .max(VISIBILITY_BRAND_NAME_MAX, `主品牌名称不超过 ${VISIBILITY_BRAND_NAME_MAX} 字`),
  brandAliases: aliasListSchema,
  ownedDomains: domainListSchema,
  competitors: z
    .array(visibilityCompetitorSchema)
    .max(VISIBILITY_MAX_COMPETITORS, `最多配置 ${VISIBILITY_MAX_COMPETITORS} 个竞品`)
    .default([]),
});

export const visibilityProfileUpdateSchema = visibilityProfileCreateSchema
  .partial()
  .refine((body) => Object.keys(body).length > 0, '至少提供一个待修改字段');

export const visibilityProfileCreateWithPrefillSchema = z
  .object({
    name: z
      .string({ required_error: '请填写档案名称' })
      .trim()
      .min(1, '请填写档案名称')
      .max(VISIBILITY_PROFILE_NAME_MAX, `档案名称不超过 ${VISIBILITY_PROFILE_NAME_MAX} 字`),
    brandName: z
      .string()
      .trim()
      .max(VISIBILITY_BRAND_NAME_MAX, `主品牌名称不超过 ${VISIBILITY_BRAND_NAME_MAX} 字`)
      .optional(),
    brandAliases: aliasListSchema,
    ownedDomains: domainListSchema,
    competitors: z
      .array(visibilityCompetitorSchema)
      .max(VISIBILITY_MAX_COMPETITORS, `最多配置 ${VISIBILITY_MAX_COMPETITORS} 个竞品`)
      .default([]),
    importFromKeywordId: z
      .string()
      .trim()
      .regex(VISIBILITY_ID_PATTERN, '训练主词编号不合法')
      .optional(),
    importFromKbId: z
      .string()
      .trim()
      .regex(VISIBILITY_ID_PATTERN, '企业知识库编号不合法')
      .optional(),
  })
  .refine(
    (val) =>
      (typeof val.brandName === 'string' && val.brandName.length > 0) ||
      Boolean(val.importFromKeywordId) ||
      Boolean(val.importFromKbId),
    {
      path: ['brandName'],
      message: '请填写主品牌名称，或选择要导入品牌词的关键词/知识库',
    },
  );

export type VisibilityProfileCreateInput = z.input<typeof visibilityProfileCreateSchema>;

export type VisibilityProfileCreateWithPrefillInput = z.input<
  typeof visibilityProfileCreateWithPrefillSchema
>;

export type VisibilityProfileUpdateInput = z.input<typeof visibilityProfileUpdateSchema>;

export type VisibilityProfileRecord = {
  id: string;
  name: string;
  brandName: string;
  brandAliases: string[];
  ownedDomains: string[];
  competitors: VisibilityCompetitor[];
  runCount?: number;
  createdAt: string;
  updatedAt: string;
};

export type VisibilityPrefillSources = {
  keywords: Array<{
    id: string;
    main: string;
    brands: string[];
  }>;
  knowledgeBases: Array<{
    id: string;
    name: string;
    companyName: string | null;
    brandShort: string | null;
  }>;
};

export type VisibilityProfileListResponse = {
  items: VisibilityProfileRecord[];
  prefillSources?: VisibilityPrefillSources;
};

export const optionalVisibilityIdSchema = z
  .union([z.string().trim(), z.null(), z.undefined()])
  .transform((val) => {
    if (!val || val.length === 0) return undefined;
    return val;
  })
  .refine((val) => val === undefined || VISIBILITY_ID_PATTERN.test(val), '编号格式不正确');

export const visibilityRunCreateSchema = z
  .object({
    profileId: z
      .string({ required_error: '请选择监测档案' })
      .trim()
      .regex(VISIBILITY_ID_PATTERN, '监测档案编号不合法'),
    keywordId: optionalVisibilityIdSchema,
    name: z
      .string()
      .trim()
      .min(1, '任务名称不能为空')
      .max(VISIBILITY_RUN_NAME_MAX, `任务名称不超过 ${VISIBILITY_RUN_NAME_MAX} 字`)
      .optional(),
    engines: z
      .array(z.enum(VISIBILITY_ENGINE_KEYS))
      .min(1, '请至少选择一个 AI 引擎')
      .max(VISIBILITY_ENGINE_KEYS.length)
      .transform((items) => [...new Set(items)]),
    questionIds: z
      .array(z.string().trim().regex(VISIBILITY_ID_PATTERN, '问题编号不合法'))
      .max(200, '单次最多选择 200 个问题')
      .default([])
      .transform((items) => [...new Set(items)]),
    customPrompts: z
      .array(z.string().trim().min(2, '自定义问题至少 2 个字').max(300, '自定义问题最多 300 字'))
      .max(100, '单次最多输入 100 个自定义问题')
      .default([])
      .transform((items) => dedupeTrimmedStrings(items)),
  })
  .superRefine((data, ctx) => {
    if (data.questionIds.length === 0 && data.customPrompts.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['customPrompts'],
        message: '请至少选择一个已有问题或填写一条自定义监测问题',
      });
    }
    const retired = findRetiredVisibilityEngines(data.engines);
    if (retired.length > 0) {
      const labels = retired.map((key) => VISIBILITY_ENGINE_LABELS[key] ?? key).join('、');
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['engines'],
        message: `以下 AI 引擎已下线，不再支持新建监测：${labels}`,
      });
    }
  });

export type VisibilityRunCreateInput = z.input<typeof visibilityRunCreateSchema>;

export const visibilityRunV2CreateSchema = z
  .object({
    market: z.enum(GEO_MARKETS).optional(),
    productLineId: optionalVisibilityIdSchema,
    name: z
      .string()
      .trim()
      .min(1, '任务名称不能为空')
      .max(VISIBILITY_RUN_NAME_MAX, `任务名称不超过 ${VISIBILITY_RUN_NAME_MAX} 字`)
      .optional(),
    engines: z
      .array(z.enum(VISIBILITY_ENGINE_KEYS))
      .min(1, '请至少选择一个 AI 引擎')
      .max(VISIBILITY_ENGINE_KEYS.length)
      .transform((items) => [...new Set(items)]),
    prompts: z
      .array(z.string().trim().min(2, '监测问题至少 2 个字').max(300, '监测问题最多 300 字'))
      .max(100, '单次最多输入 100 个监测问题')
      .transform((items) => dedupeTrimmedStrings(items))
      .optional(),
    triggerType: z.enum(VISIBILITY_TRIGGER_TYPES).default('MANUAL'),
    retestArticleId: optionalVisibilityIdSchema,
  })
  .superRefine((data, ctx) => {
    if (!data.productLineId && (!data.prompts || data.prompts.length === 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['prompts'],
        message: '请至少填写一条监测问题',
      });
    }
    const retired = findRetiredVisibilityEngines(data.engines);
    if (retired.length > 0) {
      const labels = retired.map((key) => VISIBILITY_ENGINE_LABELS[key] ?? key).join('、');
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['engines'],
        message: `以下 AI 引擎已下线，不再支持新建监测：${labels}`,
      });
      return;
    }
    if (!data.market) return;
    const disallowed = findDisallowedMarketEngines(data.engines, data.market);
    if (disallowed.length > 0) {
      const labels = disallowed.map((key) => VISIBILITY_ENGINE_LABELS[key] ?? key).join('、');
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['engines'],
        message: `所选 AI 引擎不属于当前市场（${data.market}）：${labels}`,
      });
    }
  });

export type VisibilityRunV2CreateInput = z.input<typeof visibilityRunV2CreateSchema>;

export type ParsedVisibilityRunV2CreateInput = z.output<typeof visibilityRunV2CreateSchema>;

export const visibilityRunBulkDeleteSchema = z.object({
  ids: z
    .array(z.string().trim().regex(VISIBILITY_ID_PATTERN, '监测任务编号不合法'))
    .min(1, '请至少选择一条任务记录')
    .max(100, '单次最多删除 100 条记录'),
});

export const visibilityRunRetrySchema = z
  .object({
    observationIds: z
      .array(z.string().trim().regex(VISIBILITY_ID_PATTERN, '观测记录编号不合法'))
      .min(1, '请至少选择一条失败观测记录')
      .max(200, '单次最多重试 200 条观测记录')
      .transform((items) => [...new Set(items)])
      .optional(),
    engines: z
      .array(z.enum(VISIBILITY_ENGINE_KEYS))
      .min(1, '请至少选择一个 AI 引擎')
      .max(VISIBILITY_ENGINE_KEYS.length)
      .transform((items) => [...new Set(items)])
      .optional(),
  })
  .default({});

export type VisibilityRunRetryInput = z.input<typeof visibilityRunRetrySchema>;

export type ParsedVisibilityRunRetryInput = z.output<typeof visibilityRunRetrySchema>;

export type VisibilityCitationRecord = {
  id: string;
  url: string;
  domain: string;
  title: string | null;
  snippet: string | null;
  sourceKind: CitationSourceKind;
  position: number;
  createdAt: string;
};

export type VisibilityObservationRecord = {
  id: string;
  runId: string;
  profileId: string;
  brandId?: string;
  brandMarketId?: string;
  market?: GeoMarket;
  questionId: string | null;
  promptText: string;
  engine: VisibilityEngineKey | string;
  status: ItemStatusName;
  collectorKind: VisibilityCollectorKind | string;
  answerText: string | null;
  brandMentioned: boolean;
  brandPosition: number | null;
  brandSentiment: VisibilitySentiment | null;
  brandPassage: string | null;
  topicRelevant?: boolean;
  relevanceReason?: string | null;
  noAnswerReason?: VisibilityNoAnswerReason | null;
  competitorHits: CompetitorHit[];
  discoveredCompetitors?: DiscoveredCompetitorHit[];
  fanOutQueries: string[];
  judgeModel: string | null;
  tokensIn: number | null;
  tokensOut: number | null;
  error: string | null;
  errorCode?: VisibilityObservationErrorCode | null;
  retryCount?: number;
  checkedAt: string | null;
  createdAt: string;
  citations: VisibilityCitationRecord[];
};

export type VisibilityRunRecord = {
  id: string;
  profileId: string;
  profileName: string;
  brandId?: string;
  brandMarketId?: string;
  productLineId?: string | null;
  productLineName?: string | null;
  market?: GeoMarket;
  brandName: string;
  keywordId: string | null;
  keywordMain: string | null;
  name: string;
  engines: VisibilityEngineKey[];
  prompts?: string[];
  questionIds: string[];
  triggerType?: VisibilityTriggerType;
  retestArticleId?: string | null;
  briefsGeneratedAt?: string | null;
  totalChecks: number;
  doneCount: number;
  failCount: number;
  skipCount?: number;
  noAiOverviewCount?: number;
  unitPrice: number;
  frozenPoints?: number;
  settledPoints?: number;
  releasedPoints?: number;
  reservationId: string | null;
  status: TaskStatusName;
  lastError: string | null;
  visibilityPct?: number;
  createdAt: string;
  updatedAt: string;
  finishedAt: string | null;
};

export type VisibilityRunListResponse = {
  page: number;
  pageSize: number;
  total: number;
  items: VisibilityRunRecord[];
};

export type VisibilityRunDetailRecord = VisibilityRunRecord & {
  metrics: RecomputedRunMetrics;
  observations: VisibilityObservationRecord[];
};

export type VisibilityTrendPoint = {
  date: string;
  engine: VisibilityEngineKey | 'all';
  completedChecks: number;
  mentionedChecks: number;
  visibilityPct: number;
  shareOfVoicePct?: number | null;
};

export type VisibilityEngineBreakdownItem = {
  engine: VisibilityEngineKey;
  completedChecks: number;
  mentionedChecks: number;
  visibilityPct: number;
  avgPosition: number | null;
  top1RatePct?: number;
  top3RatePct?: number;
  mrrScore?: number;
  noAiOverviewChecks?: number;
  failedChecks?: number;
};

export type VisibilityProductLineBreakdownItem = {
  productLineId: string | null;
  productLineName: string;
  completedChecks: number;
  mentionedChecks: number;
  visibilityPct: number;
  avgPosition: number | null;
  top1RatePct: number;
  top3RatePct: number;
  mrrScore: number;
  shareOfVoice?: ShareOfVoiceSummary;
};

export type VisibilityBrandShareOfVoiceGroup = {
  brandName: string;
  completedChecks: number;
  mentionedChecks: number;
  visibilityPct: number;
  avgPosition?: number | null;
  top1RatePct?: number;
  top3RatePct?: number;
  mrrScore?: number;
  shareOfVoice: ShareOfVoiceSummary;
};

export type VisibilityRankedCitationUrlItem = {
  url: string;
  domain: string;
  title: string | null;
  sourceKind: CitationSourceKind;
  citationCount: number;
  questionCount: number;
  engines: VisibilityEngineKey[];
};

export type VisibilityOverviewResponse = {
  profileId: string | null;
  brandId?: string | null;
  brandMarketId?: string | null;
  productLineId?: string | null;
  market?: GeoMarket | null;
  metrics: RecomputedRunMetrics;
  trend: VisibilityTrendPoint[];
  trendTimezone?: 'UTC' | 'Asia/Shanghai';
  byEngine?: VisibilityEngineBreakdownItem[];
  byProductLine?: VisibilityProductLineBreakdownItem[];
  brandGroups?: VisibilityBrandShareOfVoiceGroup[];
  sourceBreakdown?: VisibilityCitationSourceBreakdown;
  topCitations?: VisibilityCitationSummaryItem[];
  topUrls?: VisibilityRankedCitationUrlItem[];
  fanOutQueries?: VisibilityFanOutItem[];
  gaps?: VisibilityOpportunityGapItem[];
};

export type VisibilityCitationSummaryItem = {
  domain: string;
  sourceKind: CitationSourceKind;
  citationCount: number;
  questionCount: number;
  topUrls: Array<{ url: string; title: string | null; count: number; questionCount?: number }>;
};

export type VisibilityCitationSourceBreakdown = Record<CitationSourceKind, number>;

export type VisibilityShoppingExposureItem = {
  productKey: string;
  productId: string | null;
  title: string;
  query: string | null;
  url: string;
  /** 出现该商品卡的独立观测数（每条观测按 productid 去重） */
  observationCount: number;
  /** 原始商品卡出现总次数（含单条回答内重复抽取） */
  rawAppearances: number;
  /** 关联监测问题数 */
  questionCount: number;
};

export type VisibilityShoppingExposureSummary = {
  /** 去重商品数（按 productKey 去重） */
  uniqueProducts: number;
  /** 单条回答内按 productid 去重后的跨观测总曝光次数 */
  dedupedExposures: number;
  /** 原始商品卡抽取总次数（未去重） */
  rawCardCount: number;
  /** 触发 Google Shopping 商品卡的观测数 */
  observationCount: number;
  items: VisibilityShoppingExposureItem[];
};

export type VisibilityCitationListResponse = {
  page: number;
  pageSize: number;
  total: number;
  totalCitations?: number;
  sourceBreakdown?: VisibilityCitationSourceBreakdown;
  items: VisibilityCitationSummaryItem[];
  /** Google Shopping 商品卡独立曝光维度（已从内容引用分母剔除并按 productid 去重，Issue #450） */
  shoppingExposure?: VisibilityShoppingExposureSummary;
};

export type VisibilityOpportunityGapItem = {
  promptText: string;
  questionId: string | null;
  competitors: string[];
  engines: VisibilityEngineKey[];
  observationCount: number;
  observationIds?: string[];
  mentionedChecks?: number;
  totalChecks?: number;
  latestCheckedAt?: string | null;
};

export type VisibilityFanOutItem = {
  query: string;
  frequency: number;
  sourcePrompts: string[];
  engines: VisibilityEngineKey[];
  brandMentionedPct?: number;
};

export type VisibilityOpportunitiesResponse = {
  gaps: VisibilityOpportunityGapItem[];
  fanOutQueries: VisibilityFanOutItem[];
};

export const importQuestionsInputSchema = z.object({
  profileId: optionalVisibilityIdSchema,
  keywordId: z
    .string({ required_error: '请选择目标主关键词' })
    .trim()
    .regex(VISIBILITY_ID_PATTERN, '主关键词编号不合法'),
  titles: z
    .array(z.string().trim().min(2, '标题至少 2 个字').max(200, '标题最多 200 字'))
    .min(1, '请至少勾选一条待导入标题')
    .max(200, '单次最多导入 200 条标题')
    .transform((items) => dedupeTrimmedStrings(items)),
});

export type ImportQuestionsInput = z.input<typeof importQuestionsInputSchema>;

export type ImportQuestionsResult = {
  insertedCount: number;
  skippedCount: number;
  keywordId?: string;
};
