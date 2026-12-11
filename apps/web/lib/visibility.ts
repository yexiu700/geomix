import {
  enginesForMarket,
  type CitationSourceKind,
  type CrudPageSize,
  type GeoMarket,
  type NearMissListResponse,
  type NearMissOwnership,
  type NearMissTier,
  type TaskStatusName,
  type VisibilityCitationListResponse,
  type VisibilityEngineAvailabilityItem,
  type VisibilityEngineAvailabilityResponse,
  type VisibilityEngineKey,
  type VisibilityOpportunitiesResponse,
  type VisibilityOverviewResponse,
  type VisibilityRunDetailRecord,
  type VisibilityRunListResponse,
  type VisibilityRunRetryInput,
  type VisibilityRunV2CreateInput,
  type VisibilityScheduleRecord,
  type VisibilityScheduleTestWebhookInput,
  type VisibilityScheduleTestWebhookResponse,
  type VisibilityScheduleUpsertInput,
} from '@geomix/shared';
import { authorizedV2Request } from './api';
import type { SessionStorageLike } from './session';

export type VisibilityClientOptions = {
  storage?: SessionStorageLike;
  signal?: AbortSignal;
};

export type FetchVisibilityOverviewParams = {
  days?: number;
  engine?: VisibilityEngineKey;
  from?: string;
  to?: string;
  productLineId?: string | null;
};

export type FetchVisibilityRunsParams = {
  page?: number;
  pageSize?: CrudPageSize;
  status?: TaskStatusName;
  keyword?: string;
  productLineId?: string | null;
};

export type FetchVisibilityCitationsParams = {
  days?: number;
  sourceKind?: CitationSourceKind;
  engine?: VisibilityEngineKey;
  page?: number;
  pageSize?: CrudPageSize;
  productLineId?: string | null;
};

export type FetchVisibilityOpportunitiesParams = {
  days?: number;
  engine?: VisibilityEngineKey;
  limit?: number;
  productLineId?: string | null;
};

export type FetchVisibilityNearMissParams = {
  days?: number;
  tier?: NearMissTier;
  ownership?: NearMissOwnership;
  sourceKind?: CitationSourceKind;
  limit?: number;
  productLineId?: string | null;
};

function buildBrandVisPath(brandId: string, suffix: string, query?: URLSearchParams): string {
  const base = `/brands/${encodeURIComponent(brandId)}/visibility${suffix}`;
  const qs = query?.toString() ?? '';
  return qs ? `${base}?${qs}` : base;
}

export function fetchVisibilityOverview(
  brandId: string,
  market: GeoMarket,
  daysOrParams?: number | FetchVisibilityOverviewParams,
  options?: VisibilityClientOptions,
): Promise<VisibilityOverviewResponse> {
  const params: FetchVisibilityOverviewParams =
    typeof daysOrParams === 'number' ? { days: daysOrParams } : (daysOrParams ?? {});
  const query = new URLSearchParams({ market });
  if (params.days !== undefined) query.set('days', String(params.days));
  if (params.engine) query.set('engine', params.engine);
  if (params.from) query.set('from', params.from);
  if (params.to) query.set('to', params.to);
  if (params.productLineId?.trim()) query.set('productLineId', params.productLineId.trim());

  return authorizedV2Request<VisibilityOverviewResponse>(
    buildBrandVisPath(brandId, '/overview', query),
    {
      method: 'GET',
      storage: options?.storage,
      signal: options?.signal,
    },
  );
}

export function fetchVisibilityEngines(
  brandId: string,
  market: GeoMarket,
  options?: VisibilityClientOptions,
): Promise<VisibilityEngineAvailabilityResponse> {
  const query = new URLSearchParams({ market });
  return authorizedV2Request<VisibilityEngineAvailabilityResponse>(
    buildBrandVisPath(brandId, '/engines', query),
    {
      method: 'GET',
      storage: options?.storage,
      signal: options?.signal,
    },
  );
}

export function fetchVisibilityRuns(
  brandId: string,
  market: GeoMarket,
  params?: FetchVisibilityRunsParams,
  options?: VisibilityClientOptions,
): Promise<VisibilityRunListResponse> {
  const query = new URLSearchParams({ market });
  if (params?.page !== undefined) query.set('page', String(params.page));
  if (params?.pageSize !== undefined) query.set('pageSize', String(params.pageSize));
  if (params?.status) query.set('status', params.status);
  if (params?.keyword?.trim()) query.set('keyword', params.keyword.trim());
  if (params?.productLineId?.trim()) query.set('productLineId', params.productLineId.trim());

  return authorizedV2Request<VisibilityRunListResponse>(
    buildBrandVisPath(brandId, '/runs', query),
    {
      method: 'GET',
      storage: options?.storage,
      signal: options?.signal,
    },
  );
}

export function createVisibilityRun(
  brandId: string,
  payload: VisibilityRunV2CreateInput,
  idempotencyKey: string,
  options?: VisibilityClientOptions,
): Promise<VisibilityRunDetailRecord> {
  return authorizedV2Request<VisibilityRunDetailRecord>(buildBrandVisPath(brandId, '/runs'), {
    method: 'POST',
    body: payload,
    headers: { 'Idempotency-Key': idempotencyKey },
    storage: options?.storage,
    signal: options?.signal,
  });
}

export function fetchVisibilityRunDetail(
  brandId: string,
  runId: string,
  market?: GeoMarket,
  options?: VisibilityClientOptions,
): Promise<VisibilityRunDetailRecord> {
  const query = market ? new URLSearchParams({ market }) : undefined;
  return authorizedV2Request<VisibilityRunDetailRecord>(
    buildBrandVisPath(brandId, `/runs/${encodeURIComponent(runId)}`, query),
    {
      method: 'GET',
      storage: options?.storage,
      signal: options?.signal,
    },
  );
}

export function pauseVisibilityRun(
  brandId: string,
  runId: string,
  market: GeoMarket,
  options?: VisibilityClientOptions,
): Promise<VisibilityRunDetailRecord> {
  const query = new URLSearchParams({ market });
  return authorizedV2Request<VisibilityRunDetailRecord>(
    buildBrandVisPath(brandId, `/runs/${encodeURIComponent(runId)}/pause`, query),
    {
      method: 'POST',
      storage: options?.storage,
      signal: options?.signal,
    },
  );
}

export function resumeVisibilityRun(
  brandId: string,
  runId: string,
  market: GeoMarket,
  options?: VisibilityClientOptions,
): Promise<VisibilityRunDetailRecord> {
  const query = new URLSearchParams({ market });
  return authorizedV2Request<VisibilityRunDetailRecord>(
    buildBrandVisPath(brandId, `/runs/${encodeURIComponent(runId)}/resume`, query),
    {
      method: 'POST',
      storage: options?.storage,
      signal: options?.signal,
    },
  );
}

export function cancelVisibilityRun(
  brandId: string,
  runId: string,
  market: GeoMarket,
  options?: VisibilityClientOptions,
): Promise<VisibilityRunDetailRecord> {
  const query = new URLSearchParams({ market });
  return authorizedV2Request<VisibilityRunDetailRecord>(
    buildBrandVisPath(brandId, `/runs/${encodeURIComponent(runId)}/cancel`, query),
    {
      method: 'POST',
      storage: options?.storage,
      signal: options?.signal,
    },
  );
}

export function retryVisibilityRun(
  brandId: string,
  runId: string,
  market: GeoMarket,
  input?: VisibilityRunRetryInput,
  options?: VisibilityClientOptions & { idempotencyKey?: string },
): Promise<VisibilityRunDetailRecord> {
  const query = new URLSearchParams({ market });
  const headers: Record<string, string> = {};
  if (options?.idempotencyKey) {
    headers['Idempotency-Key'] = options.idempotencyKey;
  }
  return authorizedV2Request<VisibilityRunDetailRecord>(
    buildBrandVisPath(brandId, `/runs/${encodeURIComponent(runId)}/retry`, query),
    {
      method: 'POST',
      body: input ?? {},
      headers,
      storage: options?.storage,
      signal: options?.signal,
    },
  );
}

export function deleteVisibilityRun(
  brandId: string,
  runId: string,
  market: GeoMarket,
  options?: VisibilityClientOptions,
): Promise<{ deleted: number }> {
  const query = new URLSearchParams({ market });
  return authorizedV2Request<{ deleted: number }>(
    buildBrandVisPath(brandId, `/runs/${encodeURIComponent(runId)}`, query),
    {
      method: 'DELETE',
      storage: options?.storage,
      signal: options?.signal,
    },
  );
}

export function fetchVisibilityCitations(
  brandId: string,
  market: GeoMarket,
  params?: FetchVisibilityCitationsParams,
  options?: VisibilityClientOptions,
): Promise<VisibilityCitationListResponse> {
  const query = new URLSearchParams({ market });
  if (params?.days !== undefined) query.set('days', String(params.days));
  if (params?.sourceKind) query.set('sourceKind', params.sourceKind);
  if (params?.engine) query.set('engine', params.engine);
  if (params?.page !== undefined) query.set('page', String(params.page));
  if (params?.pageSize !== undefined) query.set('pageSize', String(params.pageSize));
  if (params?.productLineId?.trim()) query.set('productLineId', params.productLineId.trim());

  return authorizedV2Request<VisibilityCitationListResponse>(
    buildBrandVisPath(brandId, '/citations', query),
    {
      method: 'GET',
      storage: options?.storage,
      signal: options?.signal,
    },
  );
}

export function fetchVisibilityOpportunities(
  brandId: string,
  market: GeoMarket,
  params?: FetchVisibilityOpportunitiesParams,
  options?: VisibilityClientOptions,
): Promise<VisibilityOpportunitiesResponse> {
  const query = new URLSearchParams({ market });
  if (params?.days !== undefined) query.set('days', String(params.days));
  if (params?.engine) query.set('engine', params.engine);
  if (params?.limit !== undefined) query.set('limit', String(params.limit));
  if (params?.productLineId?.trim()) query.set('productLineId', params.productLineId.trim());

  return authorizedV2Request<VisibilityOpportunitiesResponse>(
    buildBrandVisPath(brandId, '/opportunities', query),
    {
      method: 'GET',
      storage: options?.storage,
      signal: options?.signal,
    },
  );
}

export function fetchVisibilityNearMiss(
  brandId: string,
  market: GeoMarket,
  params?: FetchVisibilityNearMissParams,
  options?: VisibilityClientOptions,
): Promise<NearMissListResponse> {
  const query = new URLSearchParams({ market });
  if (params?.days !== undefined) query.set('days', String(params.days));
  if (params?.tier) query.set('tier', params.tier);
  if (params?.ownership) query.set('ownership', params.ownership);
  if (params?.sourceKind) query.set('sourceKind', params.sourceKind);
  if (params?.limit !== undefined) query.set('limit', String(params.limit));
  if (params?.productLineId?.trim()) query.set('productLineId', params.productLineId.trim());

  return authorizedV2Request<NearMissListResponse>(
    buildBrandVisPath(brandId, '/near-miss', query),
    {
      method: 'GET',
      storage: options?.storage,
      signal: options?.signal,
    },
  );
}

export function fetchVisibilitySchedule(
  brandId: string,
  market: GeoMarket,
  options?: VisibilityClientOptions,
): Promise<VisibilityScheduleRecord> {
  const query = new URLSearchParams({ market });
  return authorizedV2Request<VisibilityScheduleRecord>(
    buildBrandVisPath(brandId, '/schedule', query),
    {
      method: 'GET',
      storage: options?.storage,
      signal: options?.signal,
    },
  );
}

export function updateVisibilitySchedule(
  brandId: string,
  market: GeoMarket,
  payload: VisibilityScheduleUpsertInput,
  options?: VisibilityClientOptions,
): Promise<VisibilityScheduleRecord> {
  const query = new URLSearchParams({ market });
  return authorizedV2Request<VisibilityScheduleRecord>(
    buildBrandVisPath(brandId, '/schedule', query),
    {
      method: 'PUT',
      body: payload,
      storage: options?.storage,
      signal: options?.signal,
    },
  );
}

export function testVisibilityScheduleWebhook(
  brandId: string,
  market: GeoMarket,
  payload: VisibilityScheduleTestWebhookInput,
  options?: VisibilityClientOptions,
): Promise<VisibilityScheduleTestWebhookResponse> {
  const query = new URLSearchParams({ market });
  return authorizedV2Request<VisibilityScheduleTestWebhookResponse>(
    buildBrandVisPath(brandId, '/schedule/test-webhook', query),
    {
      method: 'POST',
      body: payload,
      storage: options?.storage,
      signal: options?.signal,
    },
  );
}

export function createVisibilityIdempotencyKey(): string {
  const randomPart =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Math.random().toString(16).slice(2, 10)}${Math.random().toString(16).slice(2, 10)}`;
  return `vrun_${Date.now()}_${randomPart}`;
}

export function parsePromptLines(raw: string): string[] {
  const lines = raw.split(/\r?\n/);
  const seen = new Set<string>();
  const result: string[] = [];
  for (const line of lines) {
    const cleaned = line.replace(/\s+/g, ' ').trim();
    if (cleaned.length < 2) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(cleaned);
  }
  return result;
}

export function filterEnginesForMarket(
  engines: readonly VisibilityEngineAvailabilityItem[],
  market: GeoMarket,
): VisibilityEngineAvailabilityItem[] {
  const allowedOrder = enginesForMarket(market);
  const byKey = new Map<string, VisibilityEngineAvailabilityItem>();
  for (const eng of engines) {
    byKey.set(eng.key, eng);
  }
  const filtered: VisibilityEngineAvailabilityItem[] = [];
  for (const key of allowedOrder) {
    const found = byKey.get(key);
    if (found) filtered.push(found);
  }
  return filtered;
}

export function isSafeHttpUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}
