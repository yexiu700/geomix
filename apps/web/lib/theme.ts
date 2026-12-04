export type ThemePreference = 'dark' | 'light' | 'system';
export type ResolvedTheme = 'dark' | 'light';

export const THEME_STORAGE_KEY = 'gm_theme';
export const DEFAULT_THEME_PREFERENCE: ThemePreference = 'dark';
export const SYSTEM_COLOR_SCHEME_QUERY = '(prefers-color-scheme: light)';

export function parseThemePreference(raw: string | null | undefined): ThemePreference {
  if (raw === 'light' || raw === 'dark' || raw === 'system') {
    return raw;
  }
  return DEFAULT_THEME_PREFERENCE;
}

export function resolveTheme(
  preference: ThemePreference,
  systemPrefersLight: boolean,
): ResolvedTheme {
  if (preference === 'light') return 'light';
  if (preference === 'dark') return 'dark';
  return systemPrefersLight ? 'light' : 'dark';
}

export function getSystemPrefersLight(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  try {
    return window.matchMedia(SYSTEM_COLOR_SCHEME_QUERY).matches;
  } catch {
    return false;
  }
}

export function readStoredThemePreference(
  storage?: Pick<Storage, 'getItem'> | null,
): ThemePreference {
  const target = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
  if (!target) return DEFAULT_THEME_PREFERENCE;
  try {
    return parseThemePreference(target.getItem(THEME_STORAGE_KEY));
  } catch {
    return DEFAULT_THEME_PREFERENCE;
  }
}

export function writeStoredThemePreference(
  preference: ThemePreference,
  storage?: Pick<Storage, 'setItem'> | null,
): void {
  const target = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
  if (!target) return;
  try {
    target.setItem(THEME_STORAGE_KEY, preference);
  } catch {
    // Ignore storage quota or private-browsing failures.
  }
}

export function isShareRoutePath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  return pathname === '/share' || pathname.startsWith('/share/');
}

export function isReportShareRoutePath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  return pathname === '/share/report' || pathname.startsWith('/share/report/');
}

export function getForcedThemeForPath(pathname: string | null | undefined): ResolvedTheme | null {
  if (isReportShareRoutePath(pathname)) return 'dark';
  if (isShareRoutePath(pathname)) return 'light';
  return null;
}

export function applyDocumentTheme(resolved: ResolvedTheme, doc?: Document | null): void {
  const targetDoc = doc ?? (typeof document !== 'undefined' ? document : null);
  if (!targetDoc) return;
  const root = targetDoc.documentElement;
  if (!root) return;
  root.dataset.theme = resolved;
  root.style.colorScheme = resolved;
}

/**
 * Synchronous pre-paint script injected into RootLayout <head> to prevent
 * first-frame CSS variable flash before React hydration completes.
 */
export const THEME_INIT_SCRIPT = `(function(){try{var p=window.location&&window.location.pathname||'';var forceDark=/^\\/share\\/report(\\/|$)/.test(p);var forceLight=!forceDark&&/^\\/share(\\/|$)/.test(p);var t='dark';if(forceDark){t='dark';}else if(forceLight){t='light';}else{var k='${THEME_STORAGE_KEY}';var raw=window.localStorage.getItem(k);var pref=raw==='light'||raw==='dark'||raw==='system'?raw:'${DEFAULT_THEME_PREFERENCE}';var light=pref==='light'||(pref==='system'&&typeof window.matchMedia==='function'&&window.matchMedia('${SYSTEM_COLOR_SCHEME_QUERY}').matches);t=light?'light':'dark';}var el=document.documentElement;el.dataset.theme=t;el.style.colorScheme=t;}catch(_){}})();`;
