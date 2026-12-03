'use client';

import { usePathname } from 'next/navigation';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  DEFAULT_THEME_PREFERENCE,
  SYSTEM_COLOR_SCHEME_QUERY,
  THEME_STORAGE_KEY,
  applyDocumentTheme,
  getSystemPrefersLight,
  isShareRoutePath,
  parseThemePreference,
  readStoredThemePreference,
  resolveTheme,
  writeStoredThemePreference,
  type ResolvedTheme,
  type ThemePreference,
} from '../lib/theme';

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

export type ThemeContextValue = {
  preference: ThemePreference;
  resolvedTheme: ResolvedTheme;
  setPreference: (next: ThemePreference) => void;
  toggleTheme: () => void;
};

const DEFAULT_THEME_CONTEXT: ThemeContextValue = {
  preference: DEFAULT_THEME_PREFERENCE,
  resolvedTheme: 'dark',
  setPreference: () => undefined,
  toggleTheme: () => undefined,
};

const ThemeContext = createContext<ThemeContextValue>(DEFAULT_THEME_CONTEXT);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const activePathname =
    pathname ?? (typeof window !== 'undefined' ? window.location.pathname : null);
  const forceLight = isShareRoutePath(activePathname);
  const [preference, setPreferenceState] = useState<ThemePreference>(DEFAULT_THEME_PREFERENCE);
  const [systemPrefersLight, setSystemPrefersLight] = useState<boolean>(false);

  useIsomorphicLayoutEffect(() => {
    if (forceLight) {
      applyDocumentTheme('light');
      return;
    }
    const stored = readStoredThemePreference();
    const sysLight = getSystemPrefersLight();
    setPreferenceState(stored);
    setSystemPrefersLight(sysLight);
    applyDocumentTheme(resolveTheme(stored, sysLight));
  }, [forceLight]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;

    const onStorage = (event: StorageEvent) => {
      if (event.key !== THEME_STORAGE_KEY) return;
      const next = parseThemePreference(event.newValue);
      const sysLight = getSystemPrefersLight();
      setPreferenceState(next);
      setSystemPrefersLight(sysLight);
      applyDocumentTheme(forceLight ? 'light' : resolveTheme(next, sysLight));
    };
    window.addEventListener('storage', onStorage);

    if (typeof window.matchMedia !== 'function') {
      return () => window.removeEventListener('storage', onStorage);
    }

    const mq = window.matchMedia(SYSTEM_COLOR_SCHEME_QUERY);
    const onMediaChange = (event: MediaQueryListEvent) => {
      setSystemPrefersLight(event.matches);
      if (preference === 'system') {
        applyDocumentTheme(forceLight ? 'light' : resolveTheme('system', event.matches));
      }
    };

    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onMediaChange);
      return () => {
        window.removeEventListener('storage', onStorage);
        mq.removeEventListener('change', onMediaChange);
      };
    }

    if (typeof mq.addListener === 'function') {
      mq.addListener(onMediaChange);
      return () => {
        window.removeEventListener('storage', onStorage);
        mq.removeListener(onMediaChange);
      };
    }

    return () => window.removeEventListener('storage', onStorage);
  }, [preference, forceLight]);

  const resolvedTheme: ResolvedTheme = forceLight
    ? 'light'
    : resolveTheme(preference, systemPrefersLight);

  const setPreference = useCallback(
    (next: ThemePreference) => {
      const normalized = parseThemePreference(next);
      const sysLight = getSystemPrefersLight();
      writeStoredThemePreference(normalized);
      setPreferenceState(normalized);
      setSystemPrefersLight(sysLight);
      applyDocumentTheme(forceLight ? 'light' : resolveTheme(normalized, sysLight));
    },
    [forceLight],
  );

  const toggleTheme = useCallback(() => {
    const next: ResolvedTheme = resolvedTheme === 'dark' ? 'light' : 'dark';
    setPreference(next);
  }, [resolvedTheme, setPreference]);

  const value = useMemo<ThemeContextValue>(
    () => ({
      preference,
      resolvedTheme,
      setPreference,
      toggleTheme,
    }),
    [preference, resolvedTheme, setPreference, toggleTheme],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
