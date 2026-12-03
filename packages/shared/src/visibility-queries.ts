// Portions adapted from elmohq/elmo (https://github.com/elmohq/elmo), Copyright (c) 2026 Blue Whale Software, LLC, MIT License.

import { z } from 'zod';
import { GEO_MARKETS, type GeoMarket } from './brands';
import { CRUD_PAGE_SIZES, type CrudPageSize } from './crud';
import { TASK_STATUSES, type TaskStatusName } from './task-status';
import {
  type CitationSourceKind,
  isCitationSourceKind,
  isVisibilityEngine,
  VISIBILITY_ID_PATTERN,
  type VisibilityEngineKey,
} from './visibility-constants';
import { optionalVisibilityIdSchema } from './visibility-schemas';

const optionalGeoMarketSchema = z
  .string()
  .trim()
  .optional()
  .transform((val) => (val && val.length > 0 ? val.toUpperCase() : undefined))
  .refine(
    (val): val is GeoMarket | undefined =>
      val === undefined || (GEO_MARKETS as readonly string[]).includes(val),
    '目标市场参数仅支持 CN 或 GLOBAL',
  );

export type VisibilityRunListQuery = {
  page: number;
  pageSize: CrudPageSize;
  profileId?: string;
  status?: TaskStatusName;
  keyword?: string;
};

export function parseVisibilityRunListQuery(raw: Record<string, unknown>): VisibilityRunListQuery {
  const rawPage = Number(raw.page ?? 1);
  const page = Number.isInteger(rawPage) && rawPage >= 1 && rawPage <= 10_000 ? rawPage : 1;

  const rawPageSize = Number(raw.pageSize ?? 25);
  const pageSize: CrudPageSize = (CRUD_PAGE_SIZES as readonly number[]).includes(rawPageSize)
    ? (rawPageSize as CrudPageSize)
    : 25;

  const profileId =
    typeof raw.profileId === 'string' && VISIBILITY_ID_PATTERN.test(raw.profileId.trim())
      ? raw.profileId.trim()
      : undefined;

  const status =
    typeof raw.status === 'string' && (TASK_STATUSES as readonly string[]).includes(raw.status)
      ? (raw.status as TaskStatusName)
      : undefined;

  const keyword =
    typeof raw.keyword === 'string' && raw.keyword.trim().length > 0
      ? raw.keyword.trim().slice(0, 100)
      : undefined;

  return { page, pageSize, profileId, status, keyword };
}

const isoDateString = z
  .string()
  .trim()
  .refine((val) => !Number.isNaN(new Date(val).getTime()), '时间格式不正确');

export const visibilityOverviewQuerySchema = z.object({
  profileId: optionalVisibilityIdSchema,
  engine: z
    .string()
    .trim()
    .optional()
    .transform((val) => (val && val.length > 0 ? val : undefined))
    .refine((val) => val === undefined || isVisibilityEngine(val), 'AI 引擎参数不合法'),
  days: z.coerce.number().int().min(1).max(365).default(14),
  from: isoDateString.optional(),
  to: isoDateString.optional(),
});

export type VisibilityOverviewQuery = {
  profileId?: string;
  engine?: VisibilityEngineKey;
  days: number;
  from?: string;
  to?: string;
};

export function parseVisibilityOverviewQuery(
  raw: Record<string, unknown>,
): VisibilityOverviewQuery {
  const parsed = visibilityOverviewQuerySchema.safeParse(raw);
  if (!parsed.success) {
    return { days: 14 };
  }
  return {
    profileId: parsed.data.profileId,
    engine: parsed.data.engine as VisibilityEngineKey | undefined,
    days: parsed.data.days,
    from: parsed.data.from,
    to: parsed.data.to,
  };
}

export const visibilityCitationQuerySchema = z.object({
  profileId: optionalVisibilityIdSchema,
  engine: z
    .string()
    .trim()
    .optional()
    .transform((val) => (val && val.length > 0 ? val : undefined))
    .refine((val) => val === undefined || isVisibilityEngine(val), 'AI 引擎参数不合法'),
  sourceKind: z
    .string()
    .trim()
    .optional()
    .transform((val) => (val && val.length > 0 ? val : undefined))
    .refine((val) => val === undefined || isCitationSourceKind(val), '来源分类参数不合法'),
  days: z.coerce.number().int().min(1).max(365).default(30),
  from: isoDateString.optional(),
  to: isoDateString.optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce
    .number()
    .int()
    .default(25)
    .transform((val): CrudPageSize =>
      (CRUD_PAGE_SIZES as readonly number[]).includes(val) ? (val as CrudPageSize) : 25,
    ),
});

export type VisibilityCitationQuery = {
  profileId?: string;
  engine?: VisibilityEngineKey;
  sourceKind?: CitationSourceKind;
  days: number;
  from?: string;
  to?: string;
  page: number;
  pageSize: CrudPageSize;
};

export function parseVisibilityCitationQuery(
  raw: Record<string, unknown>,
): VisibilityCitationQuery {
  const parsed = visibilityCitationQuerySchema.safeParse(raw);
  if (!parsed.success) {
    return { days: 30, page: 1, pageSize: 25 };
  }
  return {
    profileId: parsed.data.profileId,
    engine: parsed.data.engine as VisibilityEngineKey | undefined,
    sourceKind: parsed.data.sourceKind as CitationSourceKind | undefined,
    days: parsed.data.days,
    ...(parsed.data.from !== undefined ? { from: parsed.data.from } : {}),
    ...(parsed.data.to !== undefined ? { to: parsed.data.to } : {}),
    page: parsed.data.page,
    pageSize: parsed.data.pageSize,
  };
}

export const visibilityOpportunitiesQuerySchema = z.object({
  profileId: optionalVisibilityIdSchema,
  engine: z
    .string()
    .trim()
    .optional()
    .transform((val) => (val && val.length > 0 ? val : undefined))
    .refine((val) => val === undefined || isVisibilityEngine(val), 'AI 引擎参数不合法'),
  days: z.coerce.number().int().min(1).max(365).default(30),
  from: isoDateString.optional(),
  to: isoDateString.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export type VisibilityOpportunitiesQuery = {
  profileId?: string;
  engine?: VisibilityEngineKey;
  days: number;
  from?: string;
  to?: string;
  limit: number;
};

export function parseVisibilityOpportunitiesQuery(
  raw: Record<string, unknown>,
): VisibilityOpportunitiesQuery {
  const parsed = visibilityOpportunitiesQuerySchema.safeParse(raw);
  if (!parsed.success) {
    return { days: 30, limit: 50 };
  }
  return {
    profileId: parsed.data.profileId,
    engine: parsed.data.engine as VisibilityEngineKey | undefined,
    days: parsed.data.days,
    ...(parsed.data.from !== undefined ? { from: parsed.data.from } : {}),
    ...(parsed.data.to !== undefined ? { to: parsed.data.to } : {}),
    limit: parsed.data.limit,
  };
}

export const visibilityV2EnginesQuerySchema = z.object({
  market: optionalGeoMarketSchema,
});

export type VisibilityV2EnginesQuery = z.output<typeof visibilityV2EnginesQuerySchema>;

export const visibilityV2OverviewQuerySchema = z.object({
  market: optionalGeoMarketSchema,
  productLineId: optionalVisibilityIdSchema,
  engine: z
    .string()
    .trim()
    .optional()
    .transform((val) => (val && val.length > 0 ? val : undefined))
    .refine((val) => val === undefined || isVisibilityEngine(val), 'AI 引擎参数不合法'),
  days: z.coerce.number().int().min(1).max(365).default(14),
  from: isoDateString.optional(),
  to: isoDateString.optional(),
});

export type VisibilityV2OverviewQuery = {
  market?: GeoMarket;
  productLineId?: string;
  engine?: VisibilityEngineKey;
  days: number;
  from?: string;
  to?: string;
};

export function parseVisibilityV2OverviewQuery(
  raw: Record<string, unknown>,
): VisibilityV2OverviewQuery {
  const parsed = visibilityV2OverviewQuerySchema.safeParse(raw);
  if (!parsed.success) {
    return { days: 14 };
  }
  return {
    ...(parsed.data.market !== undefined ? { market: parsed.data.market } : {}),
    ...(parsed.data.productLineId !== undefined
      ? { productLineId: parsed.data.productLineId }
      : {}),
    engine: parsed.data.engine as VisibilityEngineKey | undefined,
    days: parsed.data.days,
    ...(parsed.data.from !== undefined ? { from: parsed.data.from } : {}),
    ...(parsed.data.to !== undefined ? { to: parsed.data.to } : {}),
  };
}

export const visibilityV2RunListQuerySchema = z.object({
  market: optionalGeoMarketSchema,
  productLineId: optionalVisibilityIdSchema,
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce
    .number()
    .int()
    .default(25)
    .transform((val): CrudPageSize =>
      (CRUD_PAGE_SIZES as readonly number[]).includes(val) ? (val as CrudPageSize) : 25,
    ),
  status: z
    .string()
    .trim()
    .optional()
    .transform((val) => (val && val.length > 0 ? val : undefined))
    .refine(
      (val): val is TaskStatusName | undefined =>
        val === undefined || (TASK_STATUSES as readonly string[]).includes(val),
      '任务状态参数不合法',
    ),
  keyword: z
    .string()
    .trim()
    .optional()
    .transform((val) => (val && val.length > 0 ? val.slice(0, 100) : undefined)),
});

export type VisibilityV2RunListQuery = {
  market?: GeoMarket;
  productLineId?: string;
  page: number;
  pageSize: CrudPageSize;
  status?: TaskStatusName;
  keyword?: string;
};

export function parseVisibilityV2RunListQuery(
  raw: Record<string, unknown>,
): VisibilityV2RunListQuery {
  const parsed = visibilityV2RunListQuerySchema.safeParse(raw);
  if (!parsed.success) {
    return { page: 1, pageSize: 25 };
  }
  return {
    ...(parsed.data.market !== undefined ? { market: parsed.data.market } : {}),
    ...(parsed.data.productLineId !== undefined
      ? { productLineId: parsed.data.productLineId }
      : {}),
    page: parsed.data.page,
    pageSize: parsed.data.pageSize,
    ...(parsed.data.status !== undefined ? { status: parsed.data.status } : {}),
    ...(parsed.data.keyword !== undefined ? { keyword: parsed.data.keyword } : {}),
  };
}

export const visibilityV2CitationQuerySchema = z.object({
  market: optionalGeoMarketSchema,
  productLineId: optionalVisibilityIdSchema,
  engine: z
    .string()
    .trim()
    .optional()
    .transform((val) => (val && val.length > 0 ? val : undefined))
    .refine((val) => val === undefined || isVisibilityEngine(val), 'AI 引擎参数不合法'),
  sourceKind: z
    .string()
    .trim()
    .optional()
    .transform((val) => (val && val.length > 0 ? val : undefined))
    .refine((val) => val === undefined || isCitationSourceKind(val), '来源分类参数不合法'),
  days: z.coerce.number().int().min(1).max(365).default(30),
  from: isoDateString.optional(),
  to: isoDateString.optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce
    .number()
    .int()
    .default(25)
    .transform((val): CrudPageSize =>
      (CRUD_PAGE_SIZES as readonly number[]).includes(val) ? (val as CrudPageSize) : 25,
    ),
});

export type VisibilityV2CitationQuery = {
  market?: GeoMarket;
  productLineId?: string;
  engine?: VisibilityEngineKey;
  sourceKind?: CitationSourceKind;
  days: number;
  from?: string;
  to?: string;
  page: number;
  pageSize: CrudPageSize;
};

export function parseVisibilityV2CitationQuery(
  raw: Record<string, unknown>,
): VisibilityV2CitationQuery {
  const parsed = visibilityV2CitationQuerySchema.safeParse(raw);
  if (!parsed.success) {
    return { days: 30, page: 1, pageSize: 25 };
  }
  return {
    ...(parsed.data.market !== undefined ? { market: parsed.data.market } : {}),
    ...(parsed.data.productLineId !== undefined
      ? { productLineId: parsed.data.productLineId }
      : {}),
    engine: parsed.data.engine as VisibilityEngineKey | undefined,
    sourceKind: parsed.data.sourceKind as CitationSourceKind | undefined,
    days: parsed.data.days,
    ...(parsed.data.from !== undefined ? { from: parsed.data.from } : {}),
    ...(parsed.data.to !== undefined ? { to: parsed.data.to } : {}),
    page: parsed.data.page,
    pageSize: parsed.data.pageSize,
  };
}

export const visibilityV2OpportunitiesQuerySchema = z.object({
  market: optionalGeoMarketSchema,
  productLineId: optionalVisibilityIdSchema,
  engine: z
    .string()
    .trim()
    .optional()
    .transform((val) => (val && val.length > 0 ? val : undefined))
    .refine((val) => val === undefined || isVisibilityEngine(val), 'AI 引擎参数不合法'),
  days: z.coerce.number().int().min(1).max(365).default(30),
  from: isoDateString.optional(),
  to: isoDateString.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export type VisibilityV2OpportunitiesQuery = {
  market?: GeoMarket;
  productLineId?: string;
  engine?: VisibilityEngineKey;
  days: number;
  from?: string;
  to?: string;
  limit: number;
};

export function parseVisibilityV2OpportunitiesQuery(
  raw: Record<string, unknown>,
): VisibilityV2OpportunitiesQuery {
  const parsed = visibilityV2OpportunitiesQuerySchema.safeParse(raw);
  if (!parsed.success) {
    return { days: 30, limit: 50 };
  }
  return {
    ...(parsed.data.market !== undefined ? { market: parsed.data.market } : {}),
    ...(parsed.data.productLineId !== undefined
      ? { productLineId: parsed.data.productLineId }
      : {}),
    engine: parsed.data.engine as VisibilityEngineKey | undefined,
    days: parsed.data.days,
    ...(parsed.data.from !== undefined ? { from: parsed.data.from } : {}),
    ...(parsed.data.to !== undefined ? { to: parsed.data.to } : {}),
    limit: parsed.data.limit,
  };
}
