import {
  EXCLUDE_DOMAINS_QUERY_KEY,
  parseExcludedDomainsParam,
  serializeExcludedDomainsParam,
} from './visibility-citations-helpers';

export type VisibilityTabKey = 'overview' | 'runs' | 'citations';

export const DAY_WINDOWS = [7, 14, 30] as const;

export function buildVisibilityContextKey(
  brandId: string | null,
  market: string,
  productLineId: string | null,
): string | null {
  return brandId ? `${brandId}::${market}::${productLineId ?? ''}` : null;
}

export function readInitialTab(): VisibilityTabKey {
  if (typeof window === 'undefined') return 'overview';
  const raw = new URLSearchParams(window.location.search).get('tab');
  if (raw === 'runs' || raw === 'citations' || raw === 'overview') return raw;
  return 'overview';
}

export function readInitialRunId(): string | null {
  if (typeof window === 'undefined') return null;
  const raw = new URLSearchParams(window.location.search).get('runId')?.trim();
  return raw || null;
}

export function readInitialExcludedDomains(): string[] {
  if (typeof window === 'undefined') return [];
  const raw = new URLSearchParams(window.location.search).get(EXCLUDE_DOMAINS_QUERY_KEY);
  return parseExcludedDomainsParam(raw);
}

export function readInitialObservationId(): string | null {
  if (typeof window === 'undefined') return null;
  const raw = new URLSearchParams(window.location.search).get('observationId')?.trim();
  return raw || null;
}

export function syncUrlParams(updates: {
  tab?: VisibilityTabKey;
  runId?: string | null;
  observationId?: string | null;
  excludeDomains?: readonly string[] | null;
}): void {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    if (updates.tab) {
      url.searchParams.set('tab', updates.tab);
    }
    if (updates.runId !== undefined) {
      if (updates.runId) url.searchParams.set('runId', updates.runId);
      else url.searchParams.delete('runId');
    }
    if (updates.observationId !== undefined) {
      if (updates.observationId) url.searchParams.set('observationId', updates.observationId);
      else url.searchParams.delete('observationId');
    }
    if (updates.excludeDomains !== undefined) {
      const serialized = updates.excludeDomains
        ? serializeExcludedDomainsParam(updates.excludeDomains)
        : null;
      if (serialized) url.searchParams.set(EXCLUDE_DOMAINS_QUERY_KEY, serialized);
      else url.searchParams.delete(EXCLUDE_DOMAINS_QUERY_KEY);
    }
    window.history.replaceState(
      window.history.state,
      '',
      `${url.pathname}${url.search}${url.hash}`,
    );
  } catch {
    // Ignore history errors in restricted environments
  }
}

export function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  return (err as { name?: string }).name === 'AbortError';
}

export function extractErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message.trim()) return err.message.trim();
  return fallback;
}
