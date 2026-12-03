import {
  CITATION_SOURCE_KINDS,
  ITEM_STATUSES,
  TASK_STATUSES,
  VISIBILITY_SENTIMENTS,
} from '@geomix/shared';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { theme as antdTheme } from 'antd';
import { describe, expect, it } from 'vitest';
import {
  GM,
  GM_ANTD_THEME,
  GM_PALETTE,
  formatCompact,
  formatPct,
  getGmAntdTheme,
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

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16),
  ];
}

function alphaBlend(fgHex: string, bgHex: string, alpha: number): [number, number, number] {
  const [fr, fg, fb] = hexToRgb(fgHex);
  const [br, bg, bb] = hexToRgb(bgHex);
  return [
    Math.round(fr * alpha + br * (1 - alpha)),
    Math.round(fg * alpha + bg * (1 - alpha)),
    Math.round(fb * alpha + bb * (1 - alpha)),
  ];
}

function relativeLuminance(rgb: [number, number, number]): number {
  const channels = rgb.map((raw) => {
    const v = raw / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
}

function contrastRatio(
  a: string | [number, number, number],
  b: string | [number, number, number],
): number {
  const l1 = relativeLuminance(typeof a === 'string' ? hexToRgb(a) : a);
  const l2 = relativeLuminance(typeof b === 'string' ? hexToRgb(b) : b);
  const bright = Math.max(l1, l2);
  const dark = Math.min(l1, l2);
  return (bright + 0.05) / (dark + 0.05);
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
    const darkBlockMatch = globalsCss.match(/:root,\s*\[data-theme='dark'\]\s*\{([\s\S]*?)\n\}/);
    const lightBlockMatch = globalsCss.match(
      /:root\[data-theme='light'\],\s*\[data-theme='light'\]\s*\{([\s\S]*?)\n\}/,
    );
    expect(darkBlockMatch).not.toBeNull();
    expect(lightBlockMatch).not.toBeNull();
    const darkDefinedVars = new Set(
      Array.from(darkBlockMatch![1]!.matchAll(/(--gm-[a-z0-9-]+)\s*:/g), (m) => m[1]!),
    );
    const lightDefinedVars = new Set(
      Array.from(lightBlockMatch![1]!.matchAll(/(--gm-[a-z0-9-]+)\s*:/g), (m) => m[1]!),
    );

    const colorLeaves = collectStringLeaves({ ...GM, container: undefined });
    expect(colorLeaves.length).toBeGreaterThan(40);
    for (const leaf of colorLeaves) {
      const m = leaf.match(/^var\((--gm-[a-z0-9-]+)\)$/);
      expect(m, `Expected CSS variable in GM.*, got "${leaf}"`).not.toBeNull();
      expect(darkDefinedVars.has(m![1]!), `Missing dark CSS variable ${m![1]} in globals.css`).toBe(
        true,
      );
      expect(
        lightDefinedVars.has(m![1]!),
        `Missing light CSS variable ${m![1]} in globals.css`,
      ).toBe(true);
    }
  });

  it('configures AntD dark & Sonar Paper light themes cleanly', () => {
    expect(getGmAntdTheme('dark')).toBe(GM_ANTD_THEME);
    expect(GM_ANTD_THEME.token.colorPrimary).toBe('#C5F04A');
    expect(GM_ANTD_THEME.token.fontSizeSM).toBe(12);
    expect(GM_ANTD_THEME.components.Button.colorPrimary).toBe('#C5F04A');
    expect(GM_ANTD_THEME.components.Button.primaryColor).toBe('#0A0C0B');
    expect(GM_ANTD_THEME.components.Checkbox.colorWhite).toBe('#0A0C0B');
    expect(GM_ANTD_THEME.components.Tooltip.colorBgSpotlight).toBe('#1D2220');
    expect(GM_ANTD_THEME.components.Tooltip.colorTextLightSolid).toBe('#E8ECEA');

    const lightTheme = getGmAntdTheme('light');
    expect(lightTheme.algorithm).toBe(antdTheme.defaultAlgorithm);
    expect(lightTheme.token.colorPrimary).toBe('#3F6A08');
    expect(lightTheme.token.colorBgBase).toBe('#F4F6F5');
    expect(lightTheme.token.colorBgContainer).toBe('#FFFFFF');
    expect(lightTheme.token.colorBgElevated).toBe('#FFFFFF');
    expect(lightTheme.token.colorText).toBe('#141917');
    expect(lightTheme.token.colorTextTertiary).toBe('#596560');
    expect(lightTheme.components.Button.colorPrimary).toBe('#141917');
    expect(lightTheme.components.Button.primaryColor).toBe('#F4F6F5');
    expect(lightTheme.components.Layout.siderBg).toBe('#EEF1EF');
    expect(lightTheme.components.Table.headerBg).toBe('#EDF1EF');
    expect(lightTheme.components.Tooltip.colorBgSpotlight).toBe('#1D2220');
    expect(lightTheme.components.Tooltip.colorTextLightSolid).toBe('#E8ECEA');
  });

  it('passes WCAG AA contrast ratios across Sonar Ink (dark) and Sonar Paper (light) palettes (#464)', () => {
    for (const mode of ['dark', 'light'] as const) {
      const p = GM_PALETTE[mode];
      for (const fg of [p.fg.f1, p.fg.f2, p.fg.f3, p.phosphor]) {
        for (const bg of [p.surface.s0, p.surface.s1, p.surface.s2]) {
          expect(contrastRatio(fg, bg), `${mode} ${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
        }
      }
      expect(contrastRatio(p.onPhosphor, p.phosphor), `${mode} onPhosphor`).toBeGreaterThanOrEqual(
        4.5,
      );
      expect(contrastRatio(p.logoFg, p.siderBg), `${mode} logoFg on sider`).toBeGreaterThanOrEqual(
        4.5,
      );
      expect(
        contrastRatio(p.logoAccent, p.siderBg),
        `${mode} logoAccent on sider`,
      ).toBeGreaterThanOrEqual(3.0);

      for (const chartColor of [p.chart.c1, p.chart.c2, p.chart.c3]) {
        expect(contrastRatio(chartColor, p.surface.s1)).toBeGreaterThanOrEqual(5.0);
      }

      const activeSignals = [
        p.sig.cited,
        p.sig.mention,
        p.sig.competitor,
        p.status.info,
        p.status.warning,
        p.status.danger,
        p.sourceKind.AUTHORITY,
        p.sourceKind.ECOMMERCE,
      ];
      for (const sig of activeSignals) {
        expect(
          contrastRatio(sig, alphaBlend(sig, p.surface.s1, 0.1)),
          `${mode} ${sig} on 10% tint`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatio(sig, alphaBlend(sig, p.surface.s1, 0.14)),
          `${mode} ${sig} on 14% tint`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }

    // Sonar Paper light additionally guarantees WCAG AA for Absent & OTHER pills, dark primary CTA, and inverted Tooltip
    const light = GM_PALETTE.light;
    for (const sig of [light.sig.absent, light.sourceKind.OTHER]) {
      expect(contrastRatio(sig, alphaBlend(sig, light.surface.s1, 0.1))).toBeGreaterThanOrEqual(
        4.5,
      );
      expect(contrastRatio(sig, alphaBlend(sig, light.surface.s1, 0.14))).toBeGreaterThanOrEqual(
        4.5,
      );
    }
    const lightAntd = getGmAntdTheme('light');
    expect(
      contrastRatio(
        lightAntd.components.Button.primaryColor,
        lightAntd.components.Button.colorPrimary,
      ),
    ).toBeGreaterThanOrEqual(10.0);
    expect(
      contrastRatio(
        lightAntd.components.Button.primaryColor,
        lightAntd.components.Button.colorPrimaryHover,
      ),
    ).toBeGreaterThanOrEqual(10.0);
    expect(
      contrastRatio(
        lightAntd.components.Tooltip.colorTextLightSolid,
        lightAntd.components.Tooltip.colorBgSpotlight,
      ),
    ).toBeGreaterThanOrEqual(12.0);
  });
});
