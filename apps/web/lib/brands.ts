import {
  requiresBrandFactVectorIndex,
  type AutoTagBrandMediaBatchInput,
  type BrandDeleteResponse,
  type BrandFactsResponse,
  type BrandListResponse,
  type BrandMarketAiSuggestInput,
  type BrandMarketAiSuggestResponse,
  type BrandMediaAssetRecord,
  type BrandMediaAutoTagBatchResponse,
  type BrandMediaDeleteResponse,
  type BrandMediaListQuery,
  type BrandMediaListResponse,
  type BrandMediaMatchResponse,
  type BrandMediaUploadResponse,
  type BrandProductLineDeleteResponse,
  type BrandProductLineDto,
  type BrandProductLineListResponse,
  type BrandRecord,
  type CreateBrandInput,
  type CreateProductLineInput,
  type ExtractBrandFactsInput,
  type ExtractBrandFactsResponse,
  type GeoMarket,
  type InlineAiImageGenInput,
  type MatchBrandMediaInput,
  type UpdateBrandInput,
  type UpdateBrandMarketInput,
  type UpdateBrandMediaInput,
  type UpdateProductLineInput,
  type UpsertBrandFactsInput,
  type UpsertBrandMarketInput,
} from '@geomix/shared';
import { authorizedV2Request } from './api';
import { apiBase, type SessionStorageLike } from './session';

export type {
  AutoTagBrandMediaBatchInput,
  BrandDeleteResponse,
  BrandFactsResponse,
  BrandMarketAiSuggestInput,
  BrandMarketAiSuggestResponse,
  BrandMediaAutoTagBatchResponse,
  BrandMediaDeleteResponse,
  BrandMediaListQuery,
  BrandMediaListResponse,
  BrandMediaMatchResponse,
  BrandMediaUploadResponse,
  BrandProductLineDeleteResponse,
  BrandProductLineDto,
  BrandProductLineListResponse,
  ExtractBrandFactsResponse,
  MatchBrandMediaInput,
};

export type BrandClientOptions = {
  storage?: SessionStorageLike;
  signal?: AbortSignal;
};

export type ExtractBrandFactsRequest =
  ExtractBrandFactsInput | { file: File; sourceType?: 'DOC_UPLOAD'; market?: GeoMarket };

function normalizeFactsResponse(brandId: string, raw: BrandFactsResponse): BrandFactsResponse {
  const items = Array.isArray(raw.items) ? raw.items : [];
  const totalChars =
    typeof raw.totalChars === 'number'
      ? raw.totalChars
      : items.reduce((sum, item) => sum + item.content.length, 0);
  const maxSingle = items.reduce((max, item) => Math.max(max, item.content.length), 0);
  const vectorIndexRequired =
    typeof raw.vectorIndexRequired === 'boolean'
      ? raw.vectorIndexRequired
      : requiresBrandFactVectorIndex(totalChars) || requiresBrandFactVectorIndex(maxSingle);
  const vectorIndexed =
    typeof raw.vectorIndexed === 'boolean'
      ? raw.vectorIndexed
      : items.some((item) => item.indexStatus === 'READY');

  return {
    brandId: raw.brandId || brandId,
    truthAgreementSignedAt: raw.truthAgreementSignedAt ?? null,
    totalChars,
    vectorIndexRequired,
    vectorIndexed,
    ...(raw.indexError !== undefined ? { indexError: raw.indexError } : {}),
    items,
  };
}

export function listBrands(options?: BrandClientOptions): Promise<BrandListResponse> {
  return authorizedV2Request<BrandListResponse>('/brands', {
    method: 'GET',
    storage: options?.storage,
    signal: options?.signal,
  });
}

export function getBrand(brandId: string, options?: BrandClientOptions): Promise<BrandRecord> {
  return authorizedV2Request<BrandRecord>(`/brands/${encodeURIComponent(brandId)}`, {
    method: 'GET',
    storage: options?.storage,
    signal: options?.signal,
  });
}

export function createBrand(
  input: CreateBrandInput,
  options?: BrandClientOptions,
): Promise<BrandRecord> {
  return authorizedV2Request<BrandRecord>('/brands', {
    method: 'POST',
    body: input,
    storage: options?.storage,
    signal: options?.signal,
  });
}

export function updateBrand(
  brandId: string,
  input: UpdateBrandInput,
  options?: BrandClientOptions,
): Promise<BrandRecord> {
  return authorizedV2Request<BrandRecord>(`/brands/${encodeURIComponent(brandId)}`, {
    method: 'PATCH',
    body: input,
    storage: options?.storage,
    signal: options?.signal,
  });
}

export function deleteBrand(
  brandId: string,
  options?: BrandClientOptions,
): Promise<BrandDeleteResponse> {
  return authorizedV2Request<BrandDeleteResponse>(`/brands/${encodeURIComponent(brandId)}`, {
    method: 'DELETE',
    storage: options?.storage,
    signal: options?.signal,
  });
}

export function enableBrandMarket(
  brandId: string,
  market: GeoMarket,
  input: UpsertBrandMarketInput = {},
  options?: BrandClientOptions,
): Promise<BrandRecord> {
  return authorizedV2Request<BrandRecord>(
    `/brands/${encodeURIComponent(brandId)}/markets/${encodeURIComponent(market)}`,
    {
      method: 'POST',
      body: input,
      storage: options?.storage,
      signal: options?.signal,
    },
  );
}

export function updateBrandMarket(
  brandId: string,
  market: GeoMarket,
  input: UpdateBrandMarketInput,
  options?: BrandClientOptions,
): Promise<BrandRecord> {
  return authorizedV2Request<BrandRecord>(
    `/brands/${encodeURIComponent(brandId)}/markets/${encodeURIComponent(market)}`,
    {
      method: 'PATCH',
      body: input,
      storage: options?.storage,
      signal: options?.signal,
    },
  );
}

export function suggestBrandMarketConfig(
  brandId: string,
  market: GeoMarket,
  input: BrandMarketAiSuggestInput = {},
  options?: BrandClientOptions,
): Promise<BrandMarketAiSuggestResponse> {
  return authorizedV2Request<BrandMarketAiSuggestResponse>(
    `/brands/${encodeURIComponent(brandId)}/markets/${encodeURIComponent(market)}/ai-suggest`,
    {
      method: 'POST',
      body: input,
      storage: options?.storage,
      signal: options?.signal,
    },
  );
}

export function listBrandProductLines(
  brandId: string,
  options?: BrandClientOptions,
): Promise<BrandProductLineListResponse> {
  return authorizedV2Request<BrandProductLineListResponse>(
    `/brands/${encodeURIComponent(brandId)}/product-lines`,
    {
      method: 'GET',
      storage: options?.storage,
      signal: options?.signal,
    },
  );
}

export function createBrandProductLine(
  brandId: string,
  input: CreateProductLineInput,
  options?: BrandClientOptions,
): Promise<BrandProductLineDto> {
  return authorizedV2Request<BrandProductLineDto>(
    `/brands/${encodeURIComponent(brandId)}/product-lines`,
    {
      method: 'POST',
      body: input,
      storage: options?.storage,
      signal: options?.signal,
    },
  );
}

export function updateBrandProductLine(
  brandId: string,
  lineId: string,
  input: UpdateProductLineInput,
  options?: BrandClientOptions,
): Promise<BrandProductLineDto> {
  return authorizedV2Request<BrandProductLineDto>(
    `/brands/${encodeURIComponent(brandId)}/product-lines/${encodeURIComponent(lineId)}`,
    {
      method: 'PATCH',
      body: input,
      storage: options?.storage,
      signal: options?.signal,
    },
  );
}

export function deleteBrandProductLine(
  brandId: string,
  lineId: string,
  options?: BrandClientOptions,
): Promise<BrandProductLineDeleteResponse> {
  return authorizedV2Request<BrandProductLineDeleteResponse>(
    `/brands/${encodeURIComponent(brandId)}/product-lines/${encodeURIComponent(lineId)}`,
    {
      method: 'DELETE',
      storage: options?.storage,
      signal: options?.signal,
    },
  );
}

export async function getBrandFacts(
  brandId: string,
  options?: BrandClientOptions & { productLineId?: string | null },
): Promise<BrandFactsResponse> {
  const qs = new URLSearchParams();
  const trimmedLineId = options?.productLineId?.trim();
  if (trimmedLineId) {
    qs.set('productLineId', trimmedLineId);
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  const res = await authorizedV2Request<BrandFactsResponse>(
    `/brands/${encodeURIComponent(brandId)}/facts${suffix}`,
    {
      method: 'GET',
      storage: options?.storage,
      signal: options?.signal,
    },
  );
  return normalizeFactsResponse(brandId, res);
}

export async function saveBrandFacts(
  brandId: string,
  input: UpsertBrandFactsInput,
  options?: BrandClientOptions,
): Promise<BrandFactsResponse> {
  const res = await authorizedV2Request<BrandFactsResponse>(
    `/brands/${encodeURIComponent(brandId)}/facts`,
    {
      method: 'PUT',
      body: input,
      storage: options?.storage,
      signal: options?.signal,
    },
  );
  return normalizeFactsResponse(brandId, res);
}

export async function reindexBrandFacts(
  brandId: string,
  options?: BrandClientOptions,
): Promise<BrandFactsResponse> {
  const res = await authorizedV2Request<BrandFactsResponse>(
    `/brands/${encodeURIComponent(brandId)}/facts/reindex`,
    {
      method: 'POST',
      storage: options?.storage,
      signal: options?.signal,
    },
  );
  return normalizeFactsResponse(brandId, res);
}

export function extractBrandFacts(
  brandId: string,
  input: ExtractBrandFactsRequest,
  options?: BrandClientOptions,
): Promise<ExtractBrandFactsResponse> {
  const path = `/brands/${encodeURIComponent(brandId)}/facts/extract`;
  if ('file' in input) {
    const formData = new FormData();
    formData.append('file', input.file);
    formData.append('sourceType', input.sourceType ?? 'DOC_UPLOAD');
    if (input.market) {
      formData.append('market', input.market);
    }
    return authorizedV2Request<ExtractBrandFactsResponse>(path, {
      method: 'POST',
      body: formData,
      storage: options?.storage,
      signal: options?.signal,
    });
  }
  return authorizedV2Request<ExtractBrandFactsResponse>(path, {
    method: 'POST',
    body: input,
    storage: options?.storage,
    signal: options?.signal,
  });
}

export function listBrandMedia(
  brandId: string,
  options?: BrandClientOptions & Partial<BrandMediaListQuery>,
): Promise<BrandMediaListResponse> {
  const qs = new URLSearchParams();
  if (options?.productLineId?.trim()) qs.set('productLineId', options.productLineId.trim());
  if (options?.shotType) qs.set('shotType', options.shotType);
  if (options?.tag?.trim()) qs.set('tag', options.tag.trim());
  if (options?.q?.trim()) qs.set('q', options.q.trim());
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return authorizedV2Request<BrandMediaListResponse>(
    `/brands/${encodeURIComponent(brandId)}/media${suffix}`,
    {
      method: 'GET',
      storage: options?.storage,
      signal: options?.signal,
    },
  );
}

export function uploadBrandMedia(
  brandId: string,
  input: { file: File; title?: string; productLineId?: string | null; autoTag?: boolean },
  options?: BrandClientOptions,
): Promise<BrandMediaUploadResponse> {
  const formData = new FormData();
  formData.append('file', input.file);
  if (input.title && input.title.trim()) {
    formData.append('title', input.title.trim());
  }
  if (input.productLineId && input.productLineId.trim()) {
    formData.append('productLineId', input.productLineId.trim());
  }
  if (input.autoTag === false) {
    formData.append('autoTag', 'false');
  }
  return authorizedV2Request<BrandMediaUploadResponse>(
    `/brands/${encodeURIComponent(brandId)}/media`,
    {
      method: 'POST',
      body: formData,
      storage: options?.storage,
      signal: options?.signal,
    },
  );
}

export function updateBrandMediaAlt(
  brandId: string,
  mediaId: string,
  input: UpdateBrandMediaInput,
  options?: BrandClientOptions,
): Promise<BrandMediaAssetRecord> {
  return authorizedV2Request<BrandMediaAssetRecord>(
    `/brands/${encodeURIComponent(brandId)}/media/${encodeURIComponent(mediaId)}`,
    {
      method: 'PATCH',
      body: input,
      storage: options?.storage,
      signal: options?.signal,
    },
  );
}

export function autoTagBrandMedia(
  brandId: string,
  mediaId: string,
  options?: BrandClientOptions & { forceTitle?: boolean },
): Promise<BrandMediaAssetRecord> {
  return authorizedV2Request<BrandMediaAssetRecord>(
    `/brands/${encodeURIComponent(brandId)}/media/${encodeURIComponent(mediaId)}/auto-tag`,
    {
      method: 'POST',
      body: options?.forceTitle ? { forceTitle: true } : {},
      storage: options?.storage,
      signal: options?.signal,
    },
  );
}

export function autoTagBrandMediaBatch(
  brandId: string,
  input: AutoTagBrandMediaBatchInput = {},
  options?: BrandClientOptions,
): Promise<BrandMediaAutoTagBatchResponse> {
  return authorizedV2Request<BrandMediaAutoTagBatchResponse>(
    `/brands/${encodeURIComponent(brandId)}/media/auto-tag-batch`,
    {
      method: 'POST',
      body: input,
      storage: options?.storage,
      signal: options?.signal,
    },
  );
}

export function matchBrandMedia(
  brandId: string,
  input: MatchBrandMediaInput,
  options?: BrandClientOptions,
): Promise<BrandMediaMatchResponse> {
  return authorizedV2Request<BrandMediaMatchResponse>(
    `/brands/${encodeURIComponent(brandId)}/media/match`,
    {
      method: 'POST',
      body: input,
      storage: options?.storage,
      signal: options?.signal,
    },
  );
}

export function deleteBrandMedia(
  brandId: string,
  mediaId: string,
  options?: BrandClientOptions,
): Promise<BrandMediaDeleteResponse> {
  return authorizedV2Request<BrandMediaDeleteResponse>(
    `/brands/${encodeURIComponent(brandId)}/media/${encodeURIComponent(mediaId)}`,
    {
      method: 'DELETE',
      storage: options?.storage,
      signal: options?.signal,
    },
  );
}

export function generateBrandAiImage(
  brandId: string,
  input: InlineAiImageGenInput,
  idempotencyKey: string,
  options?: BrandClientOptions,
): Promise<BrandMediaAssetRecord> {
  return authorizedV2Request<BrandMediaAssetRecord>(
    `/brands/${encodeURIComponent(brandId)}/media/ai-gen`,
    {
      method: 'POST',
      body: input,
      headers: {
        'Idempotency-Key': idempotencyKey,
      },
      storage: options?.storage,
      signal: options?.signal,
    },
  );
}

export function resolveMediaUrl(pathOrUrl: string | null | undefined): string {
  const raw = (pathOrUrl ?? '').trim();
  if (!raw) return '';
  if (/^(?:https?:\/\/|data:|blob:)/i.test(raw)) {
    return raw;
  }
  const origin = apiBase().replace(/\/api(?:\/v\d+)?\/?$/i, '');
  if (!origin) return raw;
  return raw.startsWith('/') ? `${origin}${raw}` : `${origin}/${raw}`;
}

export function resolveAbsoluteMediaUrl(pathOrUrl: string | null | undefined): string {
  const raw = (pathOrUrl ?? '').trim();
  if (!raw) return '';
  if (/^(?:https?:\/\/|data:|blob:)/i.test(raw)) {
    return raw;
  }
  const apiOrigin = apiBase()
    .replace(/\/api(?:\/v\d+)?\/?$/i, '')
    .replace(/\/+$/, '');
  const fallbackOrigin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin.replace(/\/+$/, '')
      : '';
  const origin = /^https?:\/\//i.test(apiOrigin) ? apiOrigin : fallbackOrigin;
  if (!origin) return raw;
  return raw.startsWith('/') ? `${origin}${raw}` : `${origin}/${raw}`;
}

const RELATIVE_BRAND_MEDIA_HTML_ATTR_RE =
  /\b(src|href)(\s*=\s*)(["'])(\/api\/v2\/brands\/[^"'<>\s]+)\3/gi;

const RELATIVE_BRAND_MEDIA_MD_URL_RE =
  /\/api\/v2\/brands\/[A-Za-z0-9_%-]{1,80}\/media\/[A-Za-z0-9_-]{1,64}\/(?:file|thumb)(?:\?[^\s)"'<>]*)?/g;

export function resolveBrandMediaUrlsInHtmlForExport(html: string): string {
  if (!html || !html.includes('/api/v2/brands/')) return html;
  return html.replace(
    RELATIVE_BRAND_MEDIA_HTML_ATTR_RE,
    (fullMatch, attrName: string, eq: string, quote: string, relUrl: string) => {
      const abs = resolveAbsoluteMediaUrl(relUrl);
      if (!abs || abs === relUrl) return fullMatch;
      return `${attrName}${eq}${quote}${abs}${quote}`;
    },
  );
}

export function resolveBrandMediaUrlsInMarkdownForExport(markdown: string): string {
  if (!markdown || !markdown.includes('/api/v2/brands/')) return markdown;
  return markdown.replace(RELATIVE_BRAND_MEDIA_MD_URL_RE, (relUrl: string, offset: number) => {
    const prevChar = offset > 0 ? markdown[offset - 1] : '';
    // Skip URLs that are already prefixed with http(s)://host or a path segment
    if (prevChar && /[A-Za-z0-9._~:/-]/.test(prevChar)) return relUrl;
    return resolveAbsoluteMediaUrl(relUrl);
  });
}
