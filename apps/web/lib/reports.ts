'use client';

import {
  API_ERROR,
  type CreateGeoRoiReportInput,
  type CreateGeoRoiReportShareInput,
  type GeoMarket,
  type GeoRoiReportRecordDto,
  type GeoRoiReportShareResultDto,
  type PublicGeoRoiReportDto,
} from '@geomix/shared';
import { authorizedV2RawRequest, authorizedV2Request } from './api';
import { GatewayApiError, unwrapEnvelope } from './envelope';
import { apiV2Base, type SessionStorageLike } from './session';
import { parseExportFilename } from './studio';

export type ReportsClientOptions = {
  storage?: SessionStorageLike;
  signal?: AbortSignal;
};

export type FetchGeoRoiReportsParams = {
  market?: GeoMarket;
  limit?: number;
};

export type GeoRoiReportListResponse = {
  items: GeoRoiReportRecordDto[];
};

export type GeoRoiReportShareCreatedDto = GeoRoiReportShareResultDto & {
  token: string;
};

export type GeoRoiReportRevokeShareResultDto = {
  reportId: string;
  revoked: true;
  revokedAt: string;
};

export type ExportedRoiReportHtml = {
  blob: Blob;
  html: string;
  filename: string;
  mime: string;
};

export function createGeoRoiReport(
  brandId: string,
  input: CreateGeoRoiReportInput,
  options?: ReportsClientOptions,
): Promise<GeoRoiReportRecordDto> {
  return authorizedV2Request<GeoRoiReportRecordDto>(
    `/brands/${encodeURIComponent(brandId)}/roi-reports`,
    {
      method: 'POST',
      body: input,
      storage: options?.storage,
      signal: options?.signal,
    },
  );
}

export function fetchGeoRoiReports(
  brandId: string,
  params?: FetchGeoRoiReportsParams,
  options?: ReportsClientOptions,
): Promise<GeoRoiReportListResponse> {
  const query = new URLSearchParams();
  if (params?.market) query.set('market', params.market);
  if (params?.limit !== undefined) query.set('limit', String(params.limit));
  const qs = query.toString();
  const path = `/brands/${encodeURIComponent(brandId)}/roi-reports${qs ? `?${qs}` : ''}`;

  return authorizedV2Request<GeoRoiReportListResponse>(path, {
    method: 'GET',
    storage: options?.storage,
    signal: options?.signal,
  });
}

export function fetchGeoRoiReport(
  reportId: string,
  options?: ReportsClientOptions,
): Promise<GeoRoiReportRecordDto> {
  return authorizedV2Request<GeoRoiReportRecordDto>(
    `/roi-reports/${encodeURIComponent(reportId)}`,
    {
      method: 'GET',
      storage: options?.storage,
      signal: options?.signal,
    },
  );
}

export async function exportGeoRoiReportHtml(
  reportId: string,
  options?: ReportsClientOptions,
): Promise<ExportedRoiReportHtml> {
  const response = await authorizedV2RawRequest(
    `/roi-reports/${encodeURIComponent(reportId)}/export.html`,
    {
      method: 'GET',
      storage: options?.storage,
      signal: options?.signal,
    },
  );

  if (!response.ok) {
    const contentType = response.headers.get('content-type') ?? '';
    if (contentType.includes('application/json')) {
      await unwrapEnvelope(response);
    }
    throw new GatewayApiError(response.status, API_ERROR.BAD_REQUEST, '导出 ROI 报告失败');
  }

  const html = await response.text();
  const mime = response.headers.get('content-type') || 'text/html; charset=utf-8';
  const blob = new Blob([html], { type: mime });
  const fallbackSuffix = reportId.slice(-6) || 'export';
  const filename = parseExportFilename(
    response.headers.get('content-disposition'),
    `geo-roi-report-${fallbackSuffix}.html`,
  );
  return { blob, html, filename, mime };
}

export function createGeoRoiReportShare(
  reportId: string,
  input?: CreateGeoRoiReportShareInput,
  options?: ReportsClientOptions,
): Promise<GeoRoiReportShareCreatedDto> {
  return authorizedV2Request<GeoRoiReportShareCreatedDto>(
    `/roi-reports/${encodeURIComponent(reportId)}/share`,
    {
      method: 'POST',
      body: input ?? {},
      storage: options?.storage,
      signal: options?.signal,
    },
  );
}

export function revokeGeoRoiReportShare(
  reportId: string,
  options?: ReportsClientOptions,
): Promise<GeoRoiReportRevokeShareResultDto> {
  return authorizedV2Request<GeoRoiReportRevokeShareResultDto>(
    `/roi-reports/${encodeURIComponent(reportId)}/share`,
    {
      method: 'DELETE',
      storage: options?.storage,
      signal: options?.signal,
    },
  );
}

/**
 * Unauthenticated public share fetch — NEVER reads console sessionStorage or sends Authorization headers.
 */
export async function fetchPublicRoiReport(
  token: string,
  options?: { signal?: AbortSignal; apiBaseUrl?: string },
): Promise<PublicGeoRoiReportDto> {
  const base = (options?.apiBaseUrl?.trim() || apiV2Base()).replace(/\/+$/, '');
  const response = await fetch(`${base}/public/roi-reports/${encodeURIComponent(token)}`, {
    method: 'GET',
    headers: { accept: 'application/json' },
    credentials: 'omit',
    cache: 'no-store',
    signal: options?.signal,
  });
  return unwrapEnvelope<PublicGeoRoiReportDto>(response);
}

/**
 * Pure UTC calendar date formatter (YYYY-MM-DD).
 * Avoids +08:00 next-day shift on UTC end-of-day timestamps like YYYY-MM-DDT23:59:59.999Z.
 */
export function formatUtcCalendarDate(
  input: string | Date | number | null | undefined,
  fallback = '—',
): string {
  if (input === null || input === undefined || input === '') return fallback;
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) return fallback;
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Pure UTC date-time formatter (YYYY-MM-DD HH:mm UTC) for English public reports (zero CJK).
 */
export function formatUtcDateTime(
  input: string | Date | number | null | undefined,
  fallback = '—',
): string {
  if (input === null || input === undefined || input === '') return fallback;
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) return fallback;
  const calendar = formatUtcCalendarDate(date, fallback);
  if (calendar === fallback) return fallback;
  const hours = String(date.getUTCHours()).padStart(2, '0');
  const minutes = String(date.getUTCMinutes()).padStart(2, '0');
  return `${calendar} ${hours}:${minutes} UTC`;
}

export type RoiPeriodPreset = 'last7' | 'prevWeek' | 'last14' | 'last30';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Build a UTC reporting window for quick weekly / custom presets:
 * - last7 (default): [today - 6d, today]
 * - prevWeek: previous natural calendar week [Mon, Sun]
 * - last14: [today - 13d, today]
 * - last30: [today - 29d, today]
 */
export function buildRoiPeriodPreset(
  preset: RoiPeriodPreset,
  referenceDate: Date = new Date(),
): {
  periodStart: string;
  periodEnd: string;
} {
  const endUtc = new Date(
    Date.UTC(
      referenceDate.getUTCFullYear(),
      referenceDate.getUTCMonth(),
      referenceDate.getUTCDate(),
    ),
  );

  if (preset === 'prevWeek') {
    const mondayOffset = (endUtc.getUTCDay() + 6) % 7;
    const prevMonday = new Date(endUtc.getTime() - (mondayOffset + 7) * DAY_MS);
    const prevSunday = new Date(prevMonday.getTime() + 6 * DAY_MS);
    return {
      periodStart: formatUtcCalendarDate(prevMonday),
      periodEnd: formatUtcCalendarDate(prevSunday),
    };
  }

  const daysBack = preset === 'last30' ? 29 : preset === 'last14' ? 13 : 6;
  const startUtc = new Date(endUtc.getTime() - daysBack * DAY_MS);
  return {
    periodStart: formatUtcCalendarDate(startUtc),
    periodEnd: formatUtcCalendarDate(endUtc),
  };
}

/**
 * Build default 7-day UTC weekly reporting window [today - 6d, today].
 */
export function buildDefaultRoiPeriod(referenceDate: Date = new Date()): {
  periodStart: string;
  periodEnd: string;
} {
  return buildRoiPeriodPreset('last7', referenceDate);
}

/**
 * Prefer current browser origin + sharePath when available so local dev / dynamic ports resolve cleanly.
 */
export function resolveShareAbsoluteUrl(
  share: Pick<GeoRoiReportShareResultDto, 'sharePath' | 'shareUrl'>,
): string {
  if (
    typeof window !== 'undefined' &&
    window.location?.origin &&
    share.sharePath &&
    share.sharePath.startsWith('/') &&
    !share.sharePath.startsWith('//')
  ) {
    return `${window.location.origin}${share.sharePath}`;
  }
  return share.shareUrl;
}

export const ROI_REPORT_SHARE_CACHE_KEY = 'gm:roi-report-shares:v1';

function isValidCachedShareEntry(
  value: unknown,
  nowMs: number,
): value is GeoRoiReportShareCreatedDto {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<GeoRoiReportShareCreatedDto>;
  if (
    typeof candidate.reportId !== 'string' ||
    !candidate.reportId.trim() ||
    typeof candidate.token !== 'string' ||
    !candidate.token.trim() ||
    typeof candidate.sharePath !== 'string' ||
    !candidate.sharePath.startsWith('/share/report/') ||
    typeof candidate.shareUrl !== 'string' ||
    typeof candidate.expiresAt !== 'string'
  ) {
    return false;
  }
  const expMs = Date.parse(candidate.expiresAt);
  return Number.isFinite(expMs) && expMs > nowMs;
}

export function readCachedRoiReportShares(
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
  nowMs: number = Date.now(),
): Record<string, GeoRoiReportShareCreatedDto> {
  const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
  if (!store) return {};
  try {
    const raw = store.getItem(ROI_REPORT_SHARE_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const next: Record<string, GeoRoiReportShareCreatedDto> = {};
    let mutated = false;
    for (const [key, entry] of Object.entries(parsed as Record<string, unknown>)) {
      if (isValidCachedShareEntry(entry, nowMs) && entry.reportId === key) {
        next[key] = entry;
      } else {
        mutated = true;
      }
    }
    if (mutated) {
      if (Object.keys(next).length > 0) {
        store.setItem(ROI_REPORT_SHARE_CACHE_KEY, JSON.stringify(next));
      } else {
        store.removeItem(ROI_REPORT_SHARE_CACHE_KEY);
      }
    }
    return next;
  } catch {
    return {};
  }
}

export function saveCachedRoiReportShare(
  share: GeoRoiReportShareCreatedDto,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
): void {
  const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
  if (!store) return;
  try {
    const current = readCachedRoiReportShares(store);
    current[share.reportId] = share;
    store.setItem(ROI_REPORT_SHARE_CACHE_KEY, JSON.stringify(current));
  } catch {
    // Ignore storage quota or privacy-mode errors
  }
}

export function removeCachedRoiReportShare(
  reportId: string,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
): void {
  const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
  if (!store) return;
  try {
    const current = readCachedRoiReportShares(store);
    if (!(reportId in current)) return;
    delete current[reportId];
    if (Object.keys(current).length > 0) {
      store.setItem(ROI_REPORT_SHARE_CACHE_KEY, JSON.stringify(current));
    } else {
      store.removeItem(ROI_REPORT_SHARE_CACHE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

/**
 * Print standalone self-contained ROI HTML report without creating Blob URLs (zero URL.revokeObjectURL).
 */
export function printStandaloneReportHtml(html: string): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;

  try {
    const popup = window.open('', '_blank');
    if (popup && popup.document) {
      popup.document.open();
      popup.document.write(html);
      popup.document.close();
      try {
        popup.opener = null;
      } catch {
        // Ignore read-only opener in restricted environments
      }
      popup.focus();
      popup.print();
      return true;
    }
  } catch {
    // Fall through to hidden iframe printing when pop-up is blocked
  }

  try {
    const iframe = document.createElement('iframe');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.position = 'fixed';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.style.opacity = '0';
    iframe.style.pointerEvents = 'none';

    const cleanup = () => {
      if (iframe.parentNode) {
        iframe.parentNode.removeChild(iframe);
      }
    };

    iframe.onload = () => {
      try {
        const win = iframe.contentWindow;
        if (win) {
          win.addEventListener?.('afterprint', cleanup, { once: true });
          win.focus();
          win.print();
        }
      } finally {
        window.setTimeout(cleanup, 3000);
      }
    };

    iframe.srcdoc = html;
    document.body.appendChild(iframe);
    return true;
  } catch {
    return false;
  }
}
