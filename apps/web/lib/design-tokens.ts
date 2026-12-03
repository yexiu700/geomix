import type { CitationSourceKind, ItemStatusName, TaskStatusName } from '@geomix/shared';
import { theme } from 'antd';

/**
 * Raw palette hex/rgba definitions used exclusively by Ant Design ConfigProvider
 * seed/component tokens and WCAG contrast regression tests.
 * UI components and inline SVGs must consume `GM.*` CSS variables instead.
 */
export const GM_PALETTE = {
  dark: {
    bg: {
      base: '#090B0A',
      surface: '#111513',
      elevated: '#181D1B',
      control: '#181D1B',
      sider: '#090B0A',
      overlay: '#202623',
      hover: 'rgba(255,255,255,0.035)',
      selected: 'rgba(255,255,255,0.07)',
      mask: 'rgba(4,6,5,0.72)',
    },
    surface: {
      s0: '#090B0A',
      s1: '#111513',
      s2: '#181D1B',
      s3: '#202623',
    },
    controlBg: '#181D1B',
    siderBg: '#090B0A',
    logoFg: '#FFFFFF',
    logoAccent: '#CEFA29',
    border: {
      outer: 'rgba(255, 255, 255, 0.065)',
      inner: 'rgba(255, 255, 255, 0.06)',
      specularTop: 'inset 0 1px 0 rgba(255, 255, 255, 0.045)',
    },
    selected: {
      bg: 'rgba(255, 255, 255, 0.07)',
      fg: '#EEF2F0',
    },
    line: {
      l1: 'rgba(255,255,255,0.06)',
      l2: 'rgba(255,255,255,0.10)',
      strong: 'rgba(255,255,255,0.16)',
    },
    fg: {
      f1: '#EEF2F0',
      f2: '#ADB6B2',
      f3: '#838D89',
      f4: '#5E6864',
    },
    phosphor: '#C5F04A',
    phosphorHover: '#D4F772',
    phosphorActive: '#A9D62F',
    onPhosphor: '#0A0C0B',
    sig: {
      cited: '#3DE0C8',
      mention: '#9AA6B2',
      competitor: '#FF7A59',
      absent: '#59625F',
    },
    sigSoft: {
      cited: 'rgba(61,224,200,0.14)',
      mention: 'rgba(154,166,178,0.14)',
      competitor: 'rgba(255,122,89,0.14)',
      absent: 'rgba(89,98,95,0.12)',
    },
    sentiment: {
      positive: '#3DE0C8',
      neutral: '#9AA6B2',
      mixed: '#F2B84B',
      negative: '#F0605D',
    },
    sourceKind: {
      OWNED: '#3DE0C8',
      COMPETITOR: '#FF7A59',
      SOCIAL: '#6FA8FF',
      AUTHORITY: '#E9C46A',
      ECOMMERCE: '#B692F6',
      OTHER: '#7C8683',
    } satisfies Record<CitationSourceKind, string>,
    taskStatus: {
      QUEUED: '#9AA6B2',
      RUNNING: '#6FA8FF',
      PAUSED: '#F2B84B',
      COMPLETED: '#3DE0C8',
      PARTIAL: '#E9C46A',
      FAILED: '#F0605D',
      CANCELLED: '#838D89',
    } satisfies Record<TaskStatusName, string>,
    itemStatus: {
      PENDING: '#9AA6B2',
      RUNNING: '#6FA8FF',
      SUCCESS: '#3DE0C8',
      FAILED: '#F0605D',
      SKIPPED: '#838D89',
    } satisfies Record<ItemStatusName, string>,
    status: {
      success: '#3DE0C8',
      info: '#6FA8FF',
      warning: '#F2B84B',
      danger: '#F0605D',
    },
    chart: {
      c1: '#8BD3FF',
      c2: '#F2B84B',
      c3: '#3DE0C8',
      grid: 'rgba(255,255,255,0.06)',
      axis: '#838D89',
    },
  },
  light: {
    bg: {
      base: '#F4F6F5',
      surface: '#FFFFFF',
      elevated: '#EDF1EF',
      control: '#FFFFFF',
      sider: '#EEF1EF',
      overlay: '#FFFFFF',
      hover: 'rgba(18, 28, 24, 0.04)',
      selected: 'rgba(18, 28, 24, 0.07)',
      mask: 'rgba(12, 18, 15, 0.32)',
    },
    surface: {
      s0: '#F4F6F5',
      s1: '#FFFFFF',
      s2: '#EDF1EF',
      s3: '#FFFFFF',
    },
    controlBg: '#FFFFFF',
    siderBg: '#EEF1EF',
    logoFg: '#141917',
    logoAccent: '#5B8C0A',
    border: {
      outer: 'rgba(18, 28, 24, 0.08)',
      inner: 'rgba(18, 28, 24, 0.08)',
      specularTop: 'none',
    },
    selected: {
      bg: 'rgba(18, 28, 24, 0.07)',
      fg: '#141917',
    },
    line: {
      l1: 'rgba(18, 28, 24, 0.08)',
      l2: 'rgba(18, 28, 24, 0.14)',
      strong: 'rgba(18, 28, 24, 0.22)',
    },
    fg: {
      f1: '#141917',
      f2: '#47524E',
      f3: '#596560',
      f4: '#8E9A95',
    },
    phosphor: '#3F6A08',
    phosphorHover: '#345A06',
    phosphorActive: '#2C4D05',
    onPhosphor: '#FFFFFF',
    sig: {
      cited: '#0D6E66',
      mention: '#475569',
      competitor: '#B53B0A',
      absent: '#5A6661',
    },
    sigSoft: {
      cited: 'rgba(13, 110, 102, 0.10)',
      mention: 'rgba(71, 85, 105, 0.10)',
      competitor: 'rgba(181, 59, 10, 0.10)',
      absent: 'rgba(90, 102, 97, 0.10)',
    },
    sentiment: {
      positive: '#0D6E66',
      neutral: '#475569',
      mixed: '#9A4406',
      negative: '#B91C1C',
    },
    sourceKind: {
      OWNED: '#0D6E66',
      COMPETITOR: '#B53B0A',
      SOCIAL: '#1D4ED8',
      AUTHORITY: '#925407',
      ECOMMERCE: '#6D28D9',
      OTHER: '#596560',
    } satisfies Record<CitationSourceKind, string>,
    taskStatus: {
      QUEUED: '#475569',
      RUNNING: '#1D4ED8',
      PAUSED: '#9A4406',
      COMPLETED: '#0D6E66',
      PARTIAL: '#925407',
      FAILED: '#B91C1C',
      CANCELLED: '#596560',
    } satisfies Record<TaskStatusName, string>,
    itemStatus: {
      PENDING: '#475569',
      RUNNING: '#1D4ED8',
      SUCCESS: '#0D6E66',
      FAILED: '#B91C1C',
      SKIPPED: '#596560',
    } satisfies Record<ItemStatusName, string>,
    status: {
      success: '#0D6E66',
      info: '#1D4ED8',
      warning: '#9A4406',
      danger: '#B91C1C',
    },
    chart: {
      c1: '#0369A1',
      c2: '#B45309',
      c3: '#0D6E66',
      grid: 'rgba(18, 28, 24, 0.06)',
      axis: '#596560',
    },
  },
} as const;

export type GmThemeMode = 'dark' | 'light';

export const GM = {
  bg: {
    base: 'var(--gm-bg-base)',
    surface: 'var(--gm-bg-surface)',
    elevated: 'var(--gm-bg-elevated)',
    control: 'var(--gm-control-bg)',
    overlay: 'var(--gm-bg-overlay)',
    hover: 'var(--gm-bg-hover)',
    selected: 'var(--gm-selected-bg)',
    mask: 'var(--gm-mask)',
  },
  surface: {
    s0: 'var(--gm-surface-0)',
    s1: 'var(--gm-surface-1)',
    s2: 'var(--gm-surface-2)',
    s3: 'var(--gm-surface-3)',
  },
  border: {
    outer: 'var(--gm-border-outer)',
    inner: 'var(--gm-border-inner)',
    specularTop: 'var(--gm-specular-top)',
  },
  selected: {
    bg: 'var(--gm-selected-bg)',
    fg: 'var(--gm-selected-fg)',
  },
  container: {
    wide: 1360,
    form: 1040,
    prose: 720,
  },
  line: {
    l1: 'var(--gm-line-1)',
    l2: 'var(--gm-line-2)',
    strong: 'var(--gm-line-strong)',
  },
  fg: {
    f1: 'var(--gm-fg-1)',
    f2: 'var(--gm-fg-2)',
    f3: 'var(--gm-fg-3)',
    f4: 'var(--gm-fg-4)',
  },
  phosphor: 'var(--gm-phosphor)',
  phosphorHover: 'var(--gm-phosphor-hover)',
  phosphorActive: 'var(--gm-phosphor-active)',
  onPhosphor: 'var(--gm-on-phosphor)',
  sig: {
    cited: 'var(--gm-sig-cited)',
    mention: 'var(--gm-sig-mention)',
    competitor: 'var(--gm-sig-competitor)',
    absent: 'var(--gm-sig-absent)',
  },
  sigSoft: {
    cited: 'var(--gm-sig-cited-soft)',
    mention: 'var(--gm-sig-mention-soft)',
    competitor: 'var(--gm-sig-competitor-soft)',
    absent: 'var(--gm-sig-absent-soft)',
  },
  sentiment: {
    positive: 'var(--gm-sentiment-positive)',
    neutral: 'var(--gm-sentiment-neutral)',
    mixed: 'var(--gm-sentiment-mixed)',
    negative: 'var(--gm-sentiment-negative)',
  },
  sourceKind: {
    OWNED: 'var(--gm-src-owned)',
    COMPETITOR: 'var(--gm-src-competitor)',
    SOCIAL: 'var(--gm-src-social)',
    AUTHORITY: 'var(--gm-src-authority)',
    ECOMMERCE: 'var(--gm-src-ecommerce)',
    OTHER: 'var(--gm-src-other)',
  } satisfies Record<CitationSourceKind, string>,
  taskStatus: {
    QUEUED: 'var(--gm-status-queued)',
    RUNNING: 'var(--gm-status-running)',
    PAUSED: 'var(--gm-status-paused)',
    COMPLETED: 'var(--gm-status-completed)',
    PARTIAL: 'var(--gm-status-partial)',
    FAILED: 'var(--gm-status-failed)',
    CANCELLED: 'var(--gm-status-cancelled)',
  } satisfies Record<TaskStatusName, string>,
  itemStatus: {
    PENDING: 'var(--gm-status-pending)',
    RUNNING: 'var(--gm-status-running)',
    SUCCESS: 'var(--gm-status-success)',
    FAILED: 'var(--gm-status-failed)',
    SKIPPED: 'var(--gm-status-skipped)',
  } satisfies Record<ItemStatusName, string>,
  status: {
    success: 'var(--gm-success)',
    info: 'var(--gm-info)',
    warning: 'var(--gm-warning)',
    danger: 'var(--gm-danger)',
  },
  chart: {
    c1: 'var(--gm-chart-1)',
    c2: 'var(--gm-chart-2)',
    c3: 'var(--gm-chart-3)',
    grid: 'var(--gm-chart-grid)',
    axis: 'var(--gm-chart-axis)',
    active: 'var(--gm-chart-active)',
    activeHalo: 'var(--gm-chart-active-halo)',
  },
} as const;

export const GM_ANTD_DARK_THEME = {
  algorithm: theme.darkAlgorithm,
  token: {
    colorPrimary: '#C5F04A',
    colorInfo: '#6FA8FF',
    colorSuccess: '#3DE0C8',
    colorWarning: '#F2B84B',
    colorError: '#F0605D',
    colorLink: '#6FA8FF',
    colorBgBase: '#090B0A',
    colorBgLayout: '#090B0A',
    colorBgContainer: '#111513',
    colorBgElevated: '#181D1B',
    colorBgMask: 'rgba(4,6,5,0.72)',
    colorBorder: 'rgba(255,255,255,0.10)',
    colorBorderSecondary: 'rgba(255,255,255,0.06)',
    colorSplit: 'rgba(255,255,255,0.06)',
    colorText: '#EEF2F0',
    colorTextSecondary: '#ADB6B2',
    colorTextTertiary: '#838D89',
    colorTextQuaternary: '#5E6864',
    fontFamily: 'var(--gm-font-sans)',
    fontFamilyCode: 'var(--gm-font-mono)',
    fontSize: 13,
    fontSizeSM: 12,
    borderRadius: 6,
    borderRadiusSM: 4,
    borderRadiusLG: 8,
    controlHeight: 32,
    controlHeightSM: 26,
    motionDurationFast: '0.12s',
    motionDurationMid: '0.18s',
    motionDurationSlow: '0.24s',
    motionEaseOut: 'cubic-bezier(0.16, 1, 0.3, 1)',
    boxShadow: '0 0 0 1px rgba(255,255,255,0.08), 0 12px 32px rgba(0,0,0,0.56)',
    boxShadowSecondary: '0 0 0 1px rgba(255,255,255,0.08), 0 12px 32px rgba(0,0,0,0.56)',
  },
  components: {
    Button: {
      colorPrimary: '#C5F04A',
      colorPrimaryHover: '#D4F772',
      colorPrimaryActive: '#A9D62F',
      primaryColor: '#0A0C0B',
      primaryShadow: 'none',
      defaultShadow: 'none',
      dangerShadow: 'none',
      defaultBg: '#181D1B',
      defaultBorderColor: 'rgba(255,255,255,0.10)',
      fontWeight: 500,
    },
    Checkbox: { colorWhite: '#0A0C0B' },
    Radio: { buttonSolidCheckedColor: '#0A0C0B' },
    Layout: {
      bodyBg: '#090B0A',
      headerBg: '#090B0A',
      siderBg: '#090B0A',
      headerHeight: 48,
      headerPadding: '0 16px',
    },
    Menu: {
      darkItemBg: '#090B0A',
      darkSubMenuItemBg: '#090B0A',
      darkItemColor: '#ADB6B2',
      darkItemHoverColor: '#EEF2F0',
      darkItemHoverBg: 'rgba(255,255,255,0.035)',
      darkItemSelectedBg: 'rgba(255, 255, 255, 0.07)',
      darkItemSelectedColor: '#EEF2F0',
      darkGroupTitleColor: '#838D89',
      itemHeight: 32,
      itemBorderRadius: 6,
      itemMarginInline: 8,
      iconSize: 14,
    },
    Segmented: {
      itemSelectedBg: 'rgba(255, 255, 255, 0.08)',
      itemSelectedColor: '#EEF2F0',
    },
    Table: {
      headerBg: '#181D1B',
      headerColor: '#838D89',
      headerSplitColor: 'transparent',
      borderColor: 'rgba(255,255,255,0.06)',
      rowHoverBg: 'rgba(255,255,255,0.035)',
      rowSelectedBg: 'rgba(255, 255, 255, 0.07)',
      rowSelectedHoverBg: 'rgba(255, 255, 255, 0.10)',
      cellPaddingBlock: 12,
      cellPaddingInline: 12,
      cellFontSize: 13,
    },
    Tabs: {
      inkBarColor: '#C5F04A',
      itemSelectedColor: '#EEF2F0',
      itemColor: '#838D89',
      itemHoverColor: '#ADB6B2',
    },
    Tooltip: {
      colorBgSpotlight: '#1D2220',
      colorTextLightSolid: '#E8ECEA',
    },
    Modal: {
      contentBg: '#181D1B',
      headerBg: '#181D1B',
      footerBg: '#181D1B',
    },
    Drawer: { colorBgElevated: '#111513' },
    Tag: {
      defaultBg: 'transparent',
      defaultColor: '#ADB6B2',
    },
    Select: {
      optionSelectedBg: 'rgba(255, 255, 255, 0.08)',
      optionActiveBg: 'rgba(255,255,255,0.05)',
    },
    Input: {
      activeShadow: '0 0 0 2px rgba(197,240,74,0.20)',
      hoverBorderColor: 'rgba(255,255,255,0.16)',
    },
    Pagination: { itemActiveBg: 'transparent' },
  },
} as const;

export const GM_ANTD_LIGHT_THEME = {
  algorithm: theme.defaultAlgorithm,
  token: {
    colorPrimary: '#3F6A08',
    colorInfo: '#1D4ED8',
    colorSuccess: '#0D6E66',
    colorWarning: '#9A4406',
    colorError: '#B91C1C',
    colorLink: '#1D4ED8',
    colorBgBase: '#F4F6F5',
    colorBgLayout: '#F4F6F5',
    colorBgContainer: '#FFFFFF',
    colorBgElevated: '#FFFFFF',
    colorBgMask: 'rgba(12, 18, 15, 0.32)',
    colorBorder: 'rgba(18, 28, 24, 0.14)',
    colorBorderSecondary: 'rgba(18, 28, 24, 0.08)',
    colorSplit: 'rgba(18, 28, 24, 0.08)',
    colorText: '#141917',
    colorTextSecondary: '#47524E',
    colorTextTertiary: '#596560',
    colorTextQuaternary: '#8E9A95',
    fontFamily: 'var(--gm-font-sans)',
    fontFamilyCode: 'var(--gm-font-mono)',
    fontSize: 13,
    fontSizeSM: 12,
    borderRadius: 6,
    borderRadiusSM: 4,
    borderRadiusLG: 8,
    controlHeight: 32,
    controlHeightSM: 26,
    motionDurationFast: '0.12s',
    motionDurationMid: '0.18s',
    motionDurationSlow: '0.24s',
    motionEaseOut: 'cubic-bezier(0.16, 1, 0.3, 1)',
    boxShadow: '0 0 0 1px rgba(18, 28, 24, 0.08), 0 8px 24px rgba(18, 28, 24, 0.08)',
    boxShadowSecondary: '0 0 0 1px rgba(18, 28, 24, 0.08), 0 8px 24px rgba(18, 28, 24, 0.08)',
  },
  components: {
    Button: {
      colorPrimary: '#141917',
      colorPrimaryHover: '#242E2A',
      colorPrimaryActive: '#090B0A',
      primaryColor: '#F4F6F5',
      primaryShadow: 'none',
      defaultShadow: 'none',
      dangerShadow: 'none',
      defaultBg: '#FFFFFF',
      defaultBorderColor: 'rgba(18, 28, 24, 0.14)',
      fontWeight: 500,
    },
    Checkbox: { colorWhite: '#FFFFFF' },
    Radio: { buttonSolidCheckedColor: '#FFFFFF' },
    Layout: {
      bodyBg: '#F4F6F5',
      headerBg: '#F4F6F5',
      siderBg: '#EEF1EF',
      headerHeight: 48,
      headerPadding: '0 16px',
    },
    Menu: {
      itemBg: '#EEF1EF',
      subMenuItemBg: '#EEF1EF',
      itemColor: '#47524E',
      itemHoverColor: '#141917',
      itemHoverBg: 'rgba(18, 28, 24, 0.04)',
      itemSelectedBg: 'rgba(18, 28, 24, 0.07)',
      itemSelectedColor: '#141917',
      groupTitleColor: '#596560',
      itemHeight: 32,
      itemBorderRadius: 6,
      itemMarginInline: 8,
      iconSize: 14,
    },
    Segmented: {
      trackBg: '#EDF1EF',
      itemColor: '#47524E',
      itemHoverColor: '#141917',
      itemHoverBg: 'rgba(18, 28, 24, 0.04)',
      itemSelectedBg: '#FFFFFF',
      itemSelectedColor: '#141917',
    },
    Table: {
      headerBg: '#EDF1EF',
      headerColor: '#596560',
      headerSplitColor: 'transparent',
      borderColor: 'rgba(18, 28, 24, 0.08)',
      rowHoverBg: 'rgba(18, 28, 24, 0.04)',
      rowSelectedBg: 'rgba(18, 28, 24, 0.07)',
      rowSelectedHoverBg: 'rgba(18, 28, 24, 0.10)',
      cellPaddingBlock: 12,
      cellPaddingInline: 12,
      cellFontSize: 13,
    },
    Tabs: {
      inkBarColor: '#3F6A08',
      itemSelectedColor: '#141917',
      itemColor: '#596560',
      itemHoverColor: '#47524E',
    },
    Tooltip: {
      colorBgSpotlight: '#1D2220',
      colorTextLightSolid: '#E8ECEA',
    },
    Modal: {
      contentBg: '#FFFFFF',
      headerBg: '#FFFFFF',
      footerBg: '#FFFFFF',
    },
    Drawer: { colorBgElevated: '#FFFFFF' },
    Tag: {
      defaultBg: 'transparent',
      defaultColor: '#47524E',
    },
    Select: {
      optionSelectedBg: 'rgba(18, 28, 24, 0.08)',
      optionActiveBg: 'rgba(18, 28, 24, 0.04)',
    },
    Input: {
      activeShadow: '0 0 0 2px rgba(63, 106, 8, 0.18)',
      hoverBorderColor: 'rgba(18, 28, 24, 0.22)',
    },
    Pagination: { itemActiveBg: 'transparent' },
  },
} as const;

export const GM_ANTD_THEME = GM_ANTD_DARK_THEME;

export function getGmAntdTheme(mode: GmThemeMode = 'dark') {
  return mode === 'light' ? GM_ANTD_LIGHT_THEME : GM_ANTD_DARK_THEME;
}

export function formatPct(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) {
    return '—';
  }
  return `${v.toFixed(1)}%`;
}

const compactFormatter = new Intl.NumberFormat('zh-CN', {
  notation: 'compact',
  maximumFractionDigits: 1,
});

export function formatCompact(n: number): string {
  if (!Number.isFinite(n)) {
    return '—';
  }
  if (Math.abs(n) >= 10000) {
    return compactFormatter.format(n);
  }
  return String(n);
}

export function truncateMiddle(s: string, max = 56): string {
  if (s.length <= max) {
    return s;
  }
  if (max <= 21) {
    return s.slice(0, Math.max(0, max));
  }
  return `${s.slice(0, max - 21)}…${s.slice(-20)}`;
}
