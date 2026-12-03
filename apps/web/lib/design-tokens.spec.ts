import {
  CITATION_SOURCE_KINDS,
  ITEM_STATUSES,
  TASK_STATUSES,
  VISIBILITY_SENTIMENTS,
} from '@geomix/shared';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  GM,
  GM_ANTD_THEME,
  GM_PALETTE,
  formatCompact,
  formatPct,
  truncateMiddle,
} from './design-tokens';

const WEB_ROOT = fileURLToPath(new URL('..', import.meta.url));

function collectStringLeaves(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (typeof value === 'object' && value !== null) {
    return Object.values(value).flatMap((v) => collectStringLeaves(v));
  }
  return [];
}

describe('design-tokens', () => {
  it('formats percentages with one decimal or em-dash for null/NaN', () => {
    expect(formatPct(null)).toBe('—');
    expect(formatPct(undefined)).toBe('—');
    expect(formatPct(Number.NaN)).toBe('—');
    expect(formatPct(42)).toBe('42.0%');
    expect(formatPct(0)).toBe('0.0%');
    expect(formatPct(66.66)).toBe('66.7%');
  });

  it('formats compact numbers for >= 10000 and keeps smaller numbers plain', () => {
    expect(formatCompact(9999)).toBe('9999');
    expect(formatCompact(0)).toBe('0');
    expect(formatCompact(10000)).toBe('1万');
    expect(formatCompact(12500)).toBe('1.3万');
    expect(formatCompact(Number.NaN)).toBe('—');
  });

  it('truncates middle of long strings to exact max length', () => {
    expect(truncateMiddle('short')).toBe('short');
    expect(truncateMiddle('a'.repeat(56))).toBe('a'.repeat(56));
    const truncated = truncateMiddle('a'.repeat(100));
    expect(truncated.length).toBe(56);
    expect(truncated).toBe(`${'a'.repeat(35)}…${'a'.repeat(20)}`);
  });

  it('maps all shared enum keys cleanly and points all GM colors to CSS custom properties', () => {
    expect(Object.keys(GM.sourceKind).sort()).toEqual([...CITATION_SOURCE_KINDS].sort());
    expect(GM.sourceKind.ECOMMERCE).toBe('var(--gm-src-ecommerce)');
    expect(GM_PALETTE.dark.sourceKind.ECOMMERCE).toBe('#B692F6');
    expect(Object.keys(GM.taskStatus).sort()).toEqual([...TASK_STATUSES].sort());
    expect(Object.keys(GM.itemStatus).sort()).toEqual([...ITEM_STATUSES].sort());
    expect(Object.keys(GM.sentiment).sort()).toEqual([...VISIBILITY_SENTIMENTS].sort());

    const globalsCss = readFileSync(join(WEB_ROOT, 'app/globals.css'), 'utf8');
    const tokenBlockMatch = globalsCss.match(/:root,\s*\[data-theme='dark'\]\s*\{([\s\S]*?)\n\}/);
    expect(tokenBlockMatch).not.toBeNull();
    const definedVars = new Set(
      Array.from(tokenBlockMatch![1]!.matchAll(/(--gm-[a-z0-9-]+)\s*:/g), (m) => m[1]!),
    );

    const colorLeaves = collectStringLeaves({ ...GM, container: undefined });
    expect(colorLeaves.length).toBeGreaterThan(40);
    for (const leaf of colorLeaves) {
      const m = leaf.match(/^var\((--gm-[a-z0-9-]+)\)$/);
      expect(m, `Expected CSS variable in GM.*, got "${leaf}"`).not.toBeNull();
      expect(definedVars.has(m![1]!), `Missing CSS variable ${m![1]} in globals.css`).toBe(true);
    }
  });

  it('configures AntD dark theme with Sonar Ink contrast tokens', () => {
    expect(GM_ANTD_THEME.token.colorPrimary).toBe('#C5F04A');
    expect(GM_ANTD_THEME.token.fontSizeSM).toBe(12);
    expect(GM_ANTD_THEME.components.Button.colorPrimary).toBe('#C5F04A');
    expect(GM_ANTD_THEME.components.Button.primaryColor).toBe('#0A0C0B');
    expect(GM_ANTD_THEME.components.Checkbox.colorWhite).toBe('#0A0C0B');
    expect(GM_ANTD_THEME.components.Tooltip.colorBgSpotlight).toBe('#1D2220');
    expect(GM_ANTD_THEME.components.Tooltip.colorTextLightSolid).toBe('#E8ECEA');
  });
});
