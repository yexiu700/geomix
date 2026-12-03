// @vitest-environment jsdom

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  SYSTEM_COLOR_SCHEME_QUERY,
  THEME_INIT_SCRIPT,
  THEME_STORAGE_KEY,
  applyDocumentTheme,
  parseThemePreference,
  readStoredThemePreference,
  resolveTheme,
  writeStoredThemePreference,
} from './theme';

describe('theme helper & anti-FOUC init script (#464)', () => {
  afterEach(() => {
    window.localStorage.removeItem(THEME_STORAGE_KEY);
    delete document.documentElement.dataset.theme;
    document.documentElement.style.colorScheme = '';
    vi.restoreAllMocks();
  });

  it('parses theme preferences safely and defaults unknown values to dark', () => {
    expect(parseThemePreference('dark')).toBe('dark');
    expect(parseThemePreference('light')).toBe('light');
    expect(parseThemePreference('system')).toBe('system');
    expect(parseThemePreference(null)).toBe('dark');
    expect(parseThemePreference('invalid')).toBe('dark');
  });

  it('resolves dark, light, and system preferences cleanly', () => {
    expect(resolveTheme('dark', true)).toBe('dark');
    expect(resolveTheme('light', false)).toBe('light');
    expect(resolveTheme('system', true)).toBe('light');
    expect(resolveTheme('system', false)).toBe('dark');
  });

  it('reads, writes, and applies theme state on documentElement', () => {
    expect(readStoredThemePreference(window.localStorage)).toBe('dark');
    writeStoredThemePreference('light', window.localStorage);
    expect(readStoredThemePreference(window.localStorage)).toBe('light');

    applyDocumentTheme('light', document);
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(document.documentElement.style.colorScheme).toBe('light');
  });

  it('executes THEME_INIT_SCRIPT synchronously for dark, light, and system modes', () => {
    const runInit = () => {
      new Function(THEME_INIT_SCRIPT)();
    };

    runInit();
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.documentElement.style.colorScheme).toBe('dark');

    window.localStorage.setItem(THEME_STORAGE_KEY, 'light');
    runInit();
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(document.documentElement.style.colorScheme).toBe('light');

    window.localStorage.setItem(THEME_STORAGE_KEY, 'system');
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query: string) =>
        ({
          matches: query === SYSTEM_COLOR_SCHEME_QUERY,
          media: query,
          onchange: null,
          addListener: () => undefined,
          removeListener: () => undefined,
          addEventListener: () => undefined,
          removeEventListener: () => undefined,
          dispatchEvent: () => false,
        }) as MediaQueryList,
    );
    runInit();
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(document.documentElement.style.colorScheme).toBe('light');
  });

  it('locks marketing layout root to data-theme="dark"', () => {
    const marketingLayout = readFileSync(
      resolve(__dirname, '../app/(marketing)/layout.tsx'),
      'utf8',
    );
    expect(marketingLayout).toContain('className="gm-mkt-root"');
    expect(marketingLayout).toContain('data-theme="dark"');
  });
});
