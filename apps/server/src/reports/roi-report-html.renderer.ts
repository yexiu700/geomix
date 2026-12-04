import { Injectable } from '@nestjs/common';
import {
  VISIBILITY_ENGINE_LABELS,
  formatShanghaiDateTime,
  resolveEffectiveLocale,
  type GeoMarket,
  type GeoRoiReportArticleStatus,
  type GeoRoiReportEngineMetric,
  type GeoRoiReportSummaryDto,
  type PublicGeoRoiReportSummaryDto,
  type SupportedLocale,
} from '@geomix/shared';
import { formatUtcDate, localizeRoiReportChannelLabel } from './roi-report-aggregator';

export type RoiReportHtmlRenderInput = {
  title: string;
  brandName: string;
  category: string;
  market: GeoMarket;
  locale: SupportedLocale | string;
  whiteLabelOrg: string | null;
  periodStart: Date | string;
  periodEnd: Date | string;
  generatedAt: Date | string;
  summary: GeoRoiReportSummaryDto | PublicGeoRoiReportSummaryDto;
  /** Kept for caller signature compatibility; pointsRoi is ALWAYS hidden in weekly reports (#498). */
  includePointsRoi?: boolean;
};

type ReportLang = 'zh' | 'en';

const DAY_MS = 86_400_000;
const WEEKLY_SPAN_MAX_DAYS = 10;

const ENGINE_EN_LABELS: Readonly<Record<string, string>> = {
  deepseek: 'DeepSeek',
  doubao: 'Doubao',
  yuanbao: 'Tencent Yuanbao',
  tongyi: 'Qwen (Tongyi)',
  wenxin: 'ERNIE Bot',
  nami: 'Nami AI',
  kimi: 'Kimi',
  zhipu: 'Zhipu GLM',
  chatgpt: 'ChatGPT',
  perplexity: 'Perplexity',
  claude: 'Claude',
  gemini: 'Gemini',
  google_aio: 'Google AI Overviews',
};

const MARKET_LABELS: Record<ReportLang, Record<GeoMarket, string>> = {
  zh: {
    CN: '中国市场 (CN)',
    GLOBAL: '海外市场 (GLOBAL)',
  },
  en: {
    CN: 'China (CN)',
    GLOBAL: 'Global (GLOBAL)',
  },
};

const ARTICLE_STATUS_LABELS: Record<ReportLang, Record<GeoRoiReportArticleStatus, string>> = {
  zh: {
    DRAFT: '草稿',
    READY: '待发布',
    PUBLISHED: '已发布',
  },
  en: {
    DRAFT: 'Draft',
    READY: 'Ready',
    PUBLISHED: 'Published',
  },
};

type Dict = {
  poweredBy: string;
  weeklyTag: string;
  reviewTag: string;
  brandLabel: string;
  categoryLabel: string;
  marketLabel: string;
  periodLabel: string;
  generatedAtLabel: string;
  simulatedBanner: string;
  sectionOverviewTitle: string;
  kpiMentionRate: string;
  kpiTop1Rate: string;
  kpiTop3Prefix: string;
  kpiOwnedCitationRate: string;
  kpiOwnedSharePrefix: string;
  kpiDeliveryTitle: string;
  deliveryArticles: string;
  deliveryPublished: string;
  deliveryRetestHits: string;
  obsUnit: string;
  vsPrevPrefix: string;
  firstWeekBaseline: string;
  sectionBreakdownTitle: string;
  subProductLinesTitle: string;
  plColName: string;
  plColObs: string;
  plColMention: string;
  plColTop1: string;
  plColOwned: string;
  plColCompetitor: string;
  subEnginesTitle: string;
  engineChartAria: string;
  engineChartMentionLegend: string;
  engineChartOwnedLegend: string;
  engineColName: string;
  engineColObs: string;
  engineColMention: string;
  engineColTop1: string;
  engineColOwned: string;
  engineEmpty: string;
  subChangesTitle: string;
  gainsHeading: string;
  gapsHeading: string;
  retestCitedBadge: string;
  positionUpBadge: string;
  competitorLabel: string;
  topDomainsLabel: string;
  sectionWorkTitle: string;
  subMonitoringTitle: string;
  subContentTitle: string;
  articleColTitle: string;
  articleColLine: string;
  articleColScore: string;
  articleColStatus: string;
  articlesEmpty: string;
  subDistributionTitle: string;
  funnelPublished: string;
  funnelCrawlOk: string;
  funnelIndexNow: string;
  funnelTierLabel: string;
  channelColName: string;
  channelColPublished: string;
  channelColRetested: string;
  channelColHits: string;
  channelColDelta: string;
  retestColArticle: string;
  retestColLink: string;
  retestColMilestone: string;
  retestColDelta: string;
  retestColStatus: string;
  retestStatusHit: string;
  retestStatusMiss: string;
  sectionActionsTitle: string;
  footerGeneratedPrefix: string;
  na: string;
};

const DICTIONARIES: Record<ReportLang, Dict> = {
  zh: {
    poweredBy: '由 GeoMix 提供支持',
    weeklyTag: 'GEO 周报',
    reviewTag: 'GEO 复盘报告',
    brandLabel: '品牌',
    categoryLabel: '类目',
    marketLabel: '市场',
    periodLabel: '统计周期',
    generatedAtLabel: '生成时间',
    simulatedBanner:
      '数据口径提示：本报告统计周期内包含模拟采集观测，仅供演示与沙盒对比参考，不代表真实 AI 引擎线上表现。',
    sectionOverviewTitle: '1. 本周核心大盘',
    kpiMentionRate: 'AI 提及率',
    kpiTop1Rate: 'Top-1 首推率',
    kpiTop3Prefix: 'Top-3 占比',
    kpiOwnedCitationRate: '官网引用率',
    kpiOwnedSharePrefix: '自有引文占比',
    kpiDeliveryTitle: '本周内容交付',
    deliveryArticles: '新成稿',
    deliveryPublished: '已发布',
    deliveryRetestHits: '复测新命中',
    obsUnit: '观测',
    vsPrevPrefix: '较上周',
    firstWeekBaseline: '首周基准',
    sectionBreakdownTitle: '2. 哪些有提升 / 哪些在掉队？',
    subProductLinesTitle: '按产品线拆分',
    plColName: '产品线',
    plColObs: '观测数',
    plColMention: 'AI 提及率（较上周）',
    plColTop1: 'Top-1 首推率',
    plColOwned: '官网引用率',
    plColCompetitor: '头号竞品（提及率）',
    subEnginesTitle: '按 AI 引擎拆分',
    engineChartAria: '各 AI 引擎品牌提及率与官网引用率对比条形图',
    engineChartMentionLegend: 'AI 提及率',
    engineChartOwnedLegend: '官网引用率',
    engineColName: 'AI 引擎',
    engineColObs: '观测数',
    engineColMention: 'AI 提及率（较上周）',
    engineColTop1: 'Top-1 首推率',
    engineColOwned: '官网引用率（较上周）',
    engineEmpty: '本周期暂无有效 AI 引擎观测记录',
    subChangesTitle: '本周变化与高优缺口',
    gainsHeading: '本周提升',
    gapsHeading: '重点空白缺口（Top 5）',
    retestCitedBadge: '复测新进引用',
    positionUpBadge: '顺位前移',
    competitorLabel: '占据推荐位竞品',
    topDomainsLabel: '抢占引文域名',
    sectionWorkTitle: '3. 本周做了什么？',
    subMonitoringTitle: '监测与诊断',
    subContentTitle: '内容生产',
    articleColTitle: '文章标题',
    articleColLine: '产品线',
    articleColScore: 'GEO 评分',
    articleColStatus: '状态',
    articlesEmpty: '本周暂未新生成 GEO 稿件。',
    subDistributionTitle: '发布与复测成效',
    funnelPublished: '本周发布',
    funnelCrawlOk: '抓取可达率',
    funnelIndexNow: 'IndexNow 成功率',
    funnelTierLabel: '直发 / 插件 / 社区媒体',
    channelColName: '分发渠道',
    channelColPublished: '发布篇数',
    channelColRetested: '已复测',
    channelColHits: '引用命中',
    channelColDelta: '提及率变化',
    retestColArticle: '文章 / 渠道',
    retestColLink: '上线链接',
    retestColMilestone: '复测节点',
    retestColDelta: '前后提及率',
    retestColStatus: '引用命中',
    retestStatusHit: '已命中引用',
    retestStatusMiss: '暂未进引文',
    sectionActionsTitle: '4. 下周优先动作（Top 3）',
    footerGeneratedPrefix: '报告生成于',
    na: '—',
  },
  en: {
    poweredBy: 'Powered by GeoMix',
    weeklyTag: 'Weekly GEO Report',
    reviewTag: 'GEO Review Report',
    brandLabel: 'Brand',
    categoryLabel: 'Category',
    marketLabel: 'Market',
    periodLabel: 'Period',
    generatedAtLabel: 'Generated',
    simulatedBanner:
      'Notice: This reporting period includes simulated collector observations for demonstration reference only and does not represent live AI engine answers.',
    sectionOverviewTitle: '1. Weekly Executive Snapshot',
    kpiMentionRate: 'AI Mention Rate',
    kpiTop1Rate: 'Top-1 Share',
    kpiTop3Prefix: 'Top-3 Share',
    kpiOwnedCitationRate: 'Owned Citation Rate',
    kpiOwnedSharePrefix: 'Owned Citation Share',
    kpiDeliveryTitle: 'Weekly Content Delivery',
    deliveryArticles: 'Drafted',
    deliveryPublished: 'Published',
    deliveryRetestHits: 'New Citations',
    obsUnit: 'obs',
    vsPrevPrefix: 'WoW',
    firstWeekBaseline: 'First-Week Baseline',
    sectionBreakdownTitle: '2. Gains & Blind Spots Breakdown',
    subProductLinesTitle: 'By Product Line',
    plColName: 'Product Line',
    plColObs: 'Obs',
    plColMention: 'AI Mention Rate (WoW)',
    plColTop1: 'Top-1 Share',
    plColOwned: 'Owned Citation',
    plColCompetitor: 'Top Competitor (Rate)',
    subEnginesTitle: 'By AI Engine',
    engineChartAria:
      'Horizontal bar chart comparing AI mention rate and owned citation rate by engine',
    engineChartMentionLegend: 'AI Mention Rate',
    engineChartOwnedLegend: 'Owned Citation Rate',
    engineColName: 'AI Engine',
    engineColObs: 'Obs',
    engineColMention: 'AI Mention Rate (WoW)',
    engineColTop1: 'Top-1 Share',
    engineColOwned: 'Owned Citation (WoW)',
    engineEmpty: 'No valid AI engine observations recorded in this period.',
    subChangesTitle: 'Weekly Changes & Priority Gaps',
    gainsHeading: 'Weekly Gains',
    gapsHeading: 'Priority Blind Spots (Top 5)',
    retestCitedBadge: 'Retest Cited',
    positionUpBadge: 'Rank Up',
    competitorLabel: 'Competing Brands',
    topDomainsLabel: 'Top Cited Domains',
    sectionWorkTitle: '3. Work Delivered This Week',
    subMonitoringTitle: 'Monitoring & Diagnosis',
    subContentTitle: 'Content Produced',
    articleColTitle: 'Article Title',
    articleColLine: 'Product Line',
    articleColScore: 'GEO Score',
    articleColStatus: 'Status',
    articlesEmpty: 'No new GEO articles generated in this period.',
    subDistributionTitle: 'Publishing & Retest Impact',
    funnelPublished: 'Published',
    funnelCrawlOk: 'Crawl OK Rate',
    funnelIndexNow: 'IndexNow Rate',
    funnelTierLabel: 'L1 / L2 / L3 Split',
    channelColName: 'Channel',
    channelColPublished: 'Published',
    channelColRetested: 'Retested',
    channelColHits: 'Cited',
    channelColDelta: 'Mention Delta',
    retestColArticle: 'Article / Channel',
    retestColLink: 'Live URL',
    retestColMilestone: 'Milestone',
    retestColDelta: 'Before -> After',
    retestColStatus: 'Citation',
    retestStatusHit: 'Cited',
    retestStatusMiss: 'Not Cited',
    sectionActionsTitle: '4. Next Week Priority Actions (Top 3)',
    footerGeneratedPrefix: 'Generated at',
    na: '-',
  },
};

export function escapeHtml(raw: unknown): string {
  const text = raw === null || raw === undefined ? '' : String(raw);
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/`/g, '&#96;');
}

function safeNum(value: number, fallback = 0): number {
  return Number.isFinite(value) ? value : fallback;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, safeNum(value, min)));
}

function svgCoord(value: number): string {
  return clamp(value, -10_000, 10_000).toFixed(2);
}

function safeLookup<T>(
  dict: Readonly<Record<string, T>>,
  key: string | null | undefined,
): T | undefined {
  if (typeof key !== 'string' || !Object.hasOwn(dict, key)) {
    return undefined;
  }
  return dict[key];
}

function formatPct(rate01: number | null | undefined, na: string): string {
  if (typeof rate01 !== 'number' || !Number.isFinite(rate01)) return na;
  return `${(clamp(rate01, 0, 1) * 100).toFixed(1)}%`;
}

function formatPct100(pct: number | null | undefined, na: string): string {
  if (typeof pct !== 'number' || !Number.isFinite(pct)) return na;
  return `${clamp(pct, 0, 100).toFixed(1)}%`;
}

function formatInt(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '0';
  return String(Math.max(0, Math.round(value)));
}

function formatUtcTimestamp(value: Date | string, na: string): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return na;
  const ymd = formatUtcDate(date);
  if (!ymd) return na;
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const mm = String(date.getUTCMinutes()).padStart(2, '0');
  return `${ymd} ${hh}:${mm} UTC`;
}

function formatDeltaPpBadge(
  deltaPp: number | null | undefined,
  dict: Dict,
  opts?: { compact?: boolean },
): string {
  if (typeof deltaPp !== 'number' || !Number.isFinite(deltaPp)) {
    return opts?.compact
      ? ''
      : `<span class="delta-pill delta-pill--muted">${escapeHtml(dict.firstWeekBaseline)}</span>`;
  }
  const rounded = Math.round(clamp(deltaPp, -100, 100) * 10) / 10;
  const sign = rounded > 0 ? '+' : '';
  const text = `${sign}${rounded.toFixed(1)} pp`;
  const cls =
    rounded > 0
      ? 'delta-pill delta-pill--up'
      : rounded < 0
        ? 'delta-pill delta-pill--down'
        : 'delta-pill delta-pill--muted';
  const label = opts?.compact ? text : `${dict.vsPrevPrefix} ${text}`;
  return `<span class="${cls}">${escapeHtml(label)}</span>`;
}

function resolveEngineLabel(engineKey: string, lang: ReportLang): string {
  const normalized = engineKey.trim();
  if (lang === 'en') {
    return safeLookup(ENGINE_EN_LABELS, normalized) ?? normalized;
  }
  const zhLabels = VISIBILITY_ENGINE_LABELS as Readonly<Record<string, string>>;
  return safeLookup(zhLabels, normalized) ?? normalized;
}

function formatCleanDisplayUrl(rawUrl: string): string {
  const stripped = rawUrl.trim().replace(/^https?:\/\//i, '');
  return stripped.length > 64 ? `${stripped.slice(0, 61)}...` : stripped;
}

function isWeeklyPeriodSpan(periodStart: Date | string, periodEnd: Date | string): boolean {
  const start = periodStart instanceof Date ? periodStart : new Date(periodStart);
  const end = periodEnd instanceof Date ? periodEnd : new Date(periodEnd);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return true;
  const sUtc = Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate());
  const eUtc = Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate());
  const days = Math.max(1, Math.floor((eUtc - sUtc) / DAY_MS) + 1);
  return days <= WEEKLY_SPAN_MAX_DAYS;
}

function renderBrandPulseMarkSvg(): string {
  return `<svg class="pulse-mark" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
    <rect x="1.5" y="9.5" width="3" height="5" rx="1" fill="#3DE0C8"/>
    <rect x="6.5" y="5.5" width="3" height="9" rx="1" fill="#C5F04A"/>
    <rect x="11.5" y="2" width="3" height="12.5" rx="1" fill="#C5F04A"/>
  </svg>`;
}

function renderEngineBarsSvg(
  engines: readonly GeoRoiReportEngineMetric[],
  lang: ReportLang,
  dict: Dict,
): string {
  if (engines.length === 0) return '';
  const visible = engines.slice(0, 8);
  const rowH = 38;
  const padTop = 30;
  const padBottom = 10;
  const width = 680;
  const height = padTop + visible.length * rowH + padBottom;
  const labelW = 148;
  const barX = labelW + 10;
  const barW = 420;

  const rows = visible
    .map((item, idx) => {
      const y = padTop + idx * rowH;
      const label = resolveEngineLabel(item.engine, lang).slice(0, 20);
      const mRate = clamp(item.mentionRate, 0, 1);
      const oRate = clamp(item.ownedCitationRate, 0, 1);
      const mW = mRate * barW;
      const oW = oRate * barW;
      const valueText = `${(mRate * 100).toFixed(1)}% / ${(oRate * 100).toFixed(1)}%`;

      return `<text x="12" y="${svgCoord(y + 15)}" font-size="11.5" font-weight="600" fill="#EEF2F0">${escapeHtml(label)}</text>
  <rect x="${svgCoord(barX)}" y="${svgCoord(y + 3)}" width="${svgCoord(barW)}" height="9" rx="3" fill="#181D1B"/>
  ${mW > 0 ? `<rect x="${svgCoord(barX)}" y="${svgCoord(y + 3)}" width="${svgCoord(mW)}" height="9" rx="3" fill="#C5F04A"/>` : ''}
  <rect x="${svgCoord(barX)}" y="${svgCoord(y + 16)}" width="${svgCoord(barW)}" height="7" rx="3" fill="#181D1B"/>
  ${oW > 0 ? `<rect x="${svgCoord(barX)}" y="${svgCoord(y + 16)}" width="${svgCoord(oW)}" height="7" rx="3" fill="#3DE0C8"/>` : ''}
  <text x="${svgCoord(barX + barW + 10)}" y="${svgCoord(y + 16)}" font-size="10.5" fill="#ADB6B2">${escapeHtml(valueText)}</text>`;
    })
    .join('\n  ');

  return `<svg class="engine-bars-svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="${escapeHtml(dict.engineChartAria)}">
  <rect x="0" y="0" width="${width}" height="${height}" rx="8" fill="#111513"/>
  <rect x="${svgCoord(barX)}" y="10" width="10" height="6" rx="2" fill="#C5F04A"/>
  <text x="${svgCoord(barX + 15)}" y="16" font-size="10.5" fill="#ADB6B2">${escapeHtml(dict.engineChartMentionLegend)}</text>
  <rect x="${svgCoord(barX + 128)}" y="10" width="10" height="6" rx="2" fill="#3DE0C8"/>
  <text x="${svgCoord(barX + 143)}" y="16" font-size="10.5" fill="#ADB6B2">${escapeHtml(dict.engineChartOwnedLegend)}</text>
  ${rows}
</svg>`;
}

export function renderRoiReportHtml(input: RoiReportHtmlRenderInput): string {
  const market: GeoMarket = input.market === 'GLOBAL' ? 'GLOBAL' : 'CN';
  const effectiveLocale = resolveEffectiveLocale(input.locale, market);
  const lang: ReportLang = effectiveLocale === 'zh-CN' ? 'zh' : 'en';
  const dict = DICTIONARIES[lang];

  const periodStartText = formatUtcDate(input.periodStart) || dict.na;
  const periodEndText = formatUtcDate(input.periodEnd) || dict.na;
  const generatedAtText =
    lang === 'zh'
      ? formatShanghaiDateTime(input.generatedAt) || dict.na
      : formatUtcTimestamp(input.generatedAt, dict.na);
  const whiteLabelOrg = input.whiteLabelOrg?.trim() || null;
  const periodTag = isWeeklyPeriodSpan(input.periodStart, input.periodEnd)
    ? dict.weeklyTag
    : dict.reviewTag;

  const mastheadBadge = whiteLabelOrg
    ? `${renderBrandPulseMarkSvg()}<span>${escapeHtml(whiteLabelOrg)}</span>`
    : `${renderBrandPulseMarkSvg()}<span>${escapeHtml(input.brandName)} · ${escapeHtml(dict.poweredBy)}</span>`;
  const footerLine = whiteLabelOrg
    ? `${escapeHtml(whiteLabelOrg)} · ${escapeHtml(dict.footerGeneratedPrefix)} ${escapeHtml(generatedAtText)}`
    : `${escapeHtml(input.brandName)} · ${escapeHtml(dict.poweredBy)} · ${escapeHtml(dict.footerGeneratedPrefix)} ${escapeHtml(generatedAtText)}`;

  const fontStack =
    lang === 'zh'
      ? '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif'
      : 'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';

  const { summary } = input;
  const ov = summary.overview;
  const prev = summary.previousPeriod;
  const ownedShare = summary.ownedCitationShare;
  const work = summary.workSummary;
  const changes = summary.weeklyChanges;
  const productLines = summary.byProductLine ?? [];
  const nextActions = summary.nextActions ?? [];

  const totalObs = Math.max(0, Math.round(safeNum(ov.totalObservations)));
  const mentionHits = Math.max(0, Math.round(safeNum(ov.mentionHits)));
  const ownedHits = Math.max(0, Math.round(safeNum(ov.ownedCitationHits)));
  const top1Hits =
    typeof ov.top1Hits === 'number' && Number.isFinite(ov.top1Hits)
      ? Math.max(0, Math.round(ov.top1Hits))
      : typeof ov.top1RatePct === 'number' && Number.isFinite(ov.top1RatePct) && totalObs > 0
        ? Math.round((clamp(ov.top1RatePct, 0, 100) / 100) * totalObs)
        : null;

  const top1ValText =
    typeof ov.top1RatePct === 'number' && Number.isFinite(ov.top1RatePct) && totalObs > 0
      ? formatPct100(ov.top1RatePct, dict.na)
      : dict.na;
  const top1SubParts: string[] = [];
  if (top1Hits !== null && totalObs > 0) {
    top1SubParts.push(`${formatInt(top1Hits)}/${formatInt(totalObs)} ${dict.obsUnit}`);
  }
  if (typeof ov.top3RatePct === 'number' && Number.isFinite(ov.top3RatePct) && totalObs > 0) {
    top1SubParts.push(`${dict.kpiTop3Prefix} ${formatPct100(ov.top3RatePct, dict.na)}`);
  }
  const top1SubText = top1SubParts.length > 0 ? top1SubParts.join(' · ') : dict.na;

  const ownedSubParts: string[] = [
    `${formatInt(ownedHits)}/${formatInt(totalObs)} ${dict.obsUnit}`,
  ];
  if (ownedShare && ownedShare.totalCitations > 0 && ownedShare.shareRate !== null) {
    ownedSubParts.push(
      `${dict.kpiOwnedSharePrefix} ${formatPct(ownedShare.shareRate, dict.na)} (${formatInt(ownedShare.ownedCitations)}/${formatInt(ownedShare.totalCitations)})`,
    );
  }

  // KPI #4: Weekly content delivery
  const draftedCount = work ? work.articlesGenerated : 0;
  const publishedCount = work ? work.publishedArticles : summary.funnel.publishedTotal;
  const retestCitationHits = work
    ? work.retestNewCitationHits
    : summary.channelRanking.reduce(
        (acc, c) => acc + Math.max(0, Math.round(safeNum(c.citationHitCount))),
        0,
      );

  const deliveryItemsHtml = work
    ? `<div class="delivery-row">
        <div class="delivery-item"><span class="delivery-num">${escapeHtml(formatInt(draftedCount))}</span><span class="delivery-lbl">${escapeHtml(dict.deliveryArticles)}</span></div>
        <div class="delivery-item"><span class="delivery-num">${escapeHtml(formatInt(publishedCount))}</span><span class="delivery-lbl">${escapeHtml(dict.deliveryPublished)}</span></div>
        <div class="delivery-item"><span class="delivery-num delivery-num--lift">${escapeHtml(formatInt(retestCitationHits))}</span><span class="delivery-lbl">${escapeHtml(dict.deliveryRetestHits)}</span></div>
      </div>`
    : `<div class="delivery-row">
        <div class="delivery-item"><span class="delivery-num">${escapeHtml(formatInt(publishedCount))}</span><span class="delivery-lbl">${escapeHtml(dict.deliveryPublished)}</span></div>
        <div class="delivery-item"><span class="delivery-num delivery-num--lift">${escapeHtml(formatInt(retestCitationHits))}</span><span class="delivery-lbl">${escapeHtml(dict.deliveryRetestHits)}</span></div>
      </div>`;

  // Module 2A: Product Lines (conditional)
  const productLinesHtml =
    productLines.length > 0
      ? `<div class="sub-block">
          <h3>${escapeHtml(dict.subProductLinesTitle)}</h3>
          <table>
            <thead>
              <tr>
                <th>${escapeHtml(dict.plColName)}</th>
                <th class="num">${escapeHtml(dict.plColObs)}</th>
                <th class="num">${escapeHtml(dict.plColMention)}</th>
                <th class="num">${escapeHtml(dict.plColTop1)}</th>
                <th class="num">${escapeHtml(dict.plColOwned)}</th>
                <th>${escapeHtml(dict.plColCompetitor)}</th>
              </tr>
            </thead>
            <tbody>
              ${productLines
                .map((line) => {
                  const mCell = `${formatPct(line.mentionRate, dict.na)} (${formatInt(line.mentionHits)}/${formatInt(line.observations)})`;
                  const t1Cell = `${formatPct100(line.top1RatePct, dict.na)} (${formatInt(line.top1Hits)}/${formatInt(line.observations)})`;
                  const oCell = `${formatPct(line.ownedCitationRate, dict.na)} (${formatInt(line.ownedCitationHits)}/${formatInt(line.observations)})`;
                  const compCell = line.topCompetitor
                    ? `<span class="comp-tag">${escapeHtml(line.topCompetitor.name)}</span> <span class="muted num-inline">${escapeHtml(`${formatPct(line.topCompetitor.mentionRate, dict.na)} (${formatInt(line.topCompetitor.mentionHits)}/${formatInt(line.topCompetitor.observations)})`)}</span>`
                    : `<span class="muted">${escapeHtml(dict.na)}</span>`;
                  return `<tr>
                    <td><strong>${escapeHtml(line.productLineName)}</strong></td>
                    <td class="num">${escapeHtml(formatInt(line.observations))}</td>
                    <td class="num">${escapeHtml(mCell)} ${formatDeltaPpBadge(line.mentionRateDeltaPp, dict, { compact: true })}</td>
                    <td class="num">${escapeHtml(t1Cell)}</td>
                    <td class="num">${escapeHtml(oCell)}</td>
                    <td>${compCell}</td>
                  </tr>`;
                })
                .join('\n')}
            </tbody>
          </table>
        </div>`
      : '';

  // Module 2B: Engines (streamlined 5 columns + compact dark comparison SVG)
  const engineBarsSvg = renderEngineBarsSvg(summary.byEngine, lang, dict);
  const engineRowsHtml =
    summary.byEngine.length > 0
      ? summary.byEngine
          .map((item) => {
            const label = resolveEngineLabel(item.engine, lang);
            const obsCount = Math.max(0, Math.round(safeNum(item.observations)));
            const mHits =
              typeof item.mentionHits === 'number' && Number.isFinite(item.mentionHits)
                ? Math.max(0, Math.round(item.mentionHits))
                : Math.round(clamp(item.mentionRate, 0, 1) * obsCount);
            const oHits =
              typeof item.ownedCitationHits === 'number' && Number.isFinite(item.ownedCitationHits)
                ? Math.max(0, Math.round(item.ownedCitationHits))
                : Math.round(clamp(item.ownedCitationRate, 0, 1) * obsCount);
            const t1Hits =
              typeof item.top1Hits === 'number' && Number.isFinite(item.top1Hits)
                ? Math.max(0, Math.round(item.top1Hits))
                : typeof item.top1RatePct === 'number' && Number.isFinite(item.top1RatePct)
                  ? Math.round((clamp(item.top1RatePct, 0, 100) / 100) * obsCount)
                  : null;
            const mText = `${formatPct(item.mentionRate, dict.na)} (${formatInt(mHits)}/${formatInt(obsCount)})`;
            const t1Text =
              typeof item.top1RatePct === 'number' &&
              Number.isFinite(item.top1RatePct) &&
              t1Hits !== null
                ? `${formatPct100(item.top1RatePct, dict.na)} (${formatInt(t1Hits)}/${formatInt(obsCount)})`
                : dict.na;
            const oText = `${formatPct(item.ownedCitationRate, dict.na)} (${formatInt(oHits)}/${formatInt(obsCount)})`;

            return `<tr>
              <td><strong>${escapeHtml(label)}</strong></td>
              <td class="num">${escapeHtml(formatInt(obsCount))}</td>
              <td class="num">${escapeHtml(mText)} ${formatDeltaPpBadge(item.mentionRateDeltaPp, dict, { compact: true })}</td>
              <td class="num">${escapeHtml(t1Text)}</td>
              <td class="num">${escapeHtml(oText)} ${formatDeltaPpBadge(item.ownedCitationRateDeltaPp, dict, { compact: true })}</td>
            </tr>`;
          })
          .join('\n')
      : `<tr><td colspan="5" class="empty-cell">${escapeHtml(dict.engineEmpty)}</td></tr>`;

  // Module 2C: Weekly Gains & Priority Gaps
  const improvements = changes?.improvements ?? [];
  const gaps = changes?.gaps ?? [];
  const gainsHtml =
    improvements.length > 0
      ? `<div class="change-col">
          <h4>${escapeHtml(dict.gainsHeading)}</h4>
          <ul class="change-list">
            ${improvements
              .map((item) => {
                const detailParts: string[] = [];
                if (item.previousMentionRate !== null && item.currentMentionRate !== null) {
                  detailParts.push(
                    `${formatPct(item.previousMentionRate, dict.na)} -> ${formatPct(item.currentMentionRate, dict.na)}`,
                  );
                }
                if (
                  item.previousBestPosition !== null &&
                  item.currentBestPosition !== null &&
                  item.currentBestPosition < item.previousBestPosition
                ) {
                  detailParts.push(
                    `#${formatInt(item.previousBestPosition)} -> #${formatInt(item.currentBestPosition)}`,
                  );
                }
                if (item.publishedUrl) {
                  detailParts.push(formatCleanDisplayUrl(item.publishedUrl));
                }
                const tagHtml =
                  item.kind === 'RETEST_CITED'
                    ? `<span class="delta-pill delta-pill--up">${escapeHtml(dict.retestCitedBadge)}</span>`
                    : item.mentionRateDeltaPp !== null && item.mentionRateDeltaPp > 0
                      ? formatDeltaPpBadge(item.mentionRateDeltaPp, dict, { compact: true })
                      : `<span class="delta-pill delta-pill--up">${escapeHtml(dict.positionUpBadge)}</span>`;
                return `<li class="change-item">
                  <div class="change-item-top">
                    <span class="change-prompt">${escapeHtml(item.promptText)}</span>
                    ${tagHtml}
                  </div>
                  <div class="change-item-meta">${escapeHtml(detailParts.join(' · ') || dict.na)}</div>
                </li>`;
              })
              .join('\n')}
          </ul>
        </div>`
      : '';

  const gapsHtml =
    gaps.length > 0
      ? `<div class="change-col">
          <h4>${escapeHtml(dict.gapsHeading)}</h4>
          <ul class="change-list">
            ${gaps
              .map((gap) => {
                const rateText = `${formatPct(gap.mentionRate, dict.na)} (${formatInt(gap.mentionHits)}/${formatInt(gap.observations)})`;
                const compHtml =
                  gap.topCompetitors.length > 0
                    ? `<span class="meta-group"><span class="muted">${escapeHtml(dict.competitorLabel)}:</span> ${gap.topCompetitors
                        .map((c) => `<span class="comp-tag">${escapeHtml(c)}</span>`)
                        .join(' ')}</span>`
                    : '';
                const domHtml =
                  gap.topCitedDomains.length > 0
                    ? `<span class="meta-group"><span class="muted">${escapeHtml(dict.topDomainsLabel)}:</span> ${gap.topCitedDomains
                        .map(
                          (d) =>
                            `<span class="dom-tag">${escapeHtml(`${d.domain} (${formatInt(d.count)})`)}</span>`,
                        )
                        .join(' ')}</span>`
                    : '';
                return `<li class="change-item change-item--gap">
                  <div class="change-item-top">
                    <span class="change-prompt">${escapeHtml(gap.promptText)}</span>
                    <span class="delta-pill delta-pill--down">${escapeHtml(rateText)}</span>
                  </div>
                  ${compHtml || domHtml ? `<div class="change-item-meta">${compHtml}${compHtml && domHtml ? ' · ' : ''}${domHtml}</div>` : ''}
                </li>`;
              })
              .join('\n')}
          </ul>
        </div>`
      : '';

  const changesBlockHtml =
    gainsHtml || gapsHtml
      ? `<div class="sub-block">
          <h3>${escapeHtml(dict.subChangesTitle)}</h3>
          <div class="changes-grid">${gainsHtml}${gapsHtml}</div>
        </div>`
      : '';

  // Module 3: Work Done This Week
  const monitoringText = work
    ? lang === 'zh'
      ? `本周完成 ${formatInt(work.runsCompleted)} 轮监测（覆盖 ${formatInt(work.promptsCovered)} 个问句、${formatInt(work.validObservations)} 次有效观测），新增/更新 ${formatInt(work.briefsCreatedOrUpdated)} 条高优写作建议。`
      : `Completed ${formatInt(work.runsCompleted)} monitoring run(s) across ${formatInt(work.promptsCovered)} prompt(s) and ${formatInt(work.validObservations)} valid observation(s), with ${formatInt(work.briefsCreatedOrUpdated)} brief(s) created or updated.`
    : lang === 'zh'
      ? `本周期累计完成 ${formatInt(totalObs)} 次有效 AI 引擎观测。`
      : `Completed ${formatInt(totalObs)} valid AI engine observation(s) in this period.`;

  const articlesBlockHtml =
    work && work.articles.length > 0
      ? `<div class="sub-block">
          <h3>${escapeHtml(dict.subContentTitle)}</h3>
          <table>
            <thead>
              <tr>
                <th>${escapeHtml(dict.articleColTitle)}</th>
                <th>${escapeHtml(dict.articleColLine)}</th>
                <th class="num">${escapeHtml(dict.articleColScore)}</th>
                <th>${escapeHtml(dict.articleColStatus)}</th>
              </tr>
            </thead>
            <tbody>
              ${work.articles
                .map((art) => {
                  const statusLabel =
                    safeLookup(ARTICLE_STATUS_LABELS[lang], art.status) ?? art.status;
                  const statusClass =
                    art.status === 'PUBLISHED'
                      ? 'status-pill status-pill--published'
                      : art.status === 'READY'
                        ? 'status-pill status-pill--ready'
                        : 'status-pill status-pill--draft';
                  return `<tr>
                    <td><strong>${escapeHtml(art.title)}</strong></td>
                    <td class="muted">${escapeHtml(art.productLineName ?? dict.na)}</td>
                    <td class="num">${escapeHtml(formatInt(art.geoScore))}</td>
                    <td><span class="${statusClass}">${escapeHtml(statusLabel)}</span></td>
                  </tr>`;
                })
                .join('\n')}
            </tbody>
          </table>
          ${
            work.articlesGenerated > work.articles.length
              ? `<p class="table-footnote">${escapeHtml(
                  lang === 'zh'
                    ? `本周共生成 ${formatInt(work.articlesGenerated)} 篇稿件，此处展示最近 ${formatInt(work.articles.length)} 篇。`
                    : `${formatInt(work.articlesGenerated)} articles generated in total; showing latest ${formatInt(work.articles.length)}.`,
                )}</p>`
              : ''
          }
        </div>`
      : work
        ? `<div class="sub-block">
            <h3>${escapeHtml(dict.subContentTitle)}</h3>
            <p class="status-line">${escapeHtml(dict.articlesEmpty)}</p>
          </div>`
        : '';

  const retestHits = work?.retestHits ?? [];
  const hasPublishOrRetest =
    summary.funnel.publishedTotal > 0 ||
    (work?.completedRetests ?? 0) > 0 ||
    summary.channelRanking.length > 0 ||
    retestHits.length > 0;

  let distributionBlockHtml = '';
  if (hasPublishOrRetest) {
    const crawlRateText =
      summary.funnel.crawlOkRate !== null
        ? `${formatPct(summary.funnel.crawlOkRate, dict.na)} (${formatInt(summary.funnel.crawlOkCount)}/${formatInt(summary.funnel.crawlCheckedCount)})`
        : dict.na;
    const indexNowStatHtml =
      summary.funnel.indexNowAttemptedCount > 0 && summary.funnel.indexNowRate !== null
        ? `<div class="mini-stat">
            <div class="mini-label">${escapeHtml(dict.funnelIndexNow)}</div>
            <div class="mini-value">${escapeHtml(`${formatPct(summary.funnel.indexNowRate, dict.na)} (${formatInt(summary.funnel.indexNowSuccessCount)}/${formatInt(summary.funnel.indexNowAttemptedCount)})`)}</div>
          </div>`
        : '';

    const channelTableHtml =
      summary.channelRanking.length > 0
        ? `<table>
            <thead>
              <tr>
                <th>${escapeHtml(dict.channelColName)}</th>
                <th class="num">${escapeHtml(dict.channelColPublished)}</th>
                <th class="num">${escapeHtml(dict.channelColRetested)}</th>
                <th class="num">${escapeHtml(dict.channelColHits)}</th>
                <th class="num">${escapeHtml(dict.channelColDelta)}</th>
              </tr>
            </thead>
            <tbody>
              ${summary.channelRanking
                .map((ch) => {
                  const chLabel = localizeRoiReportChannelLabel(ch.channel, ch.provider, lang);
                  const deltaPp =
                    typeof ch.avgMentionRateDelta === 'number' &&
                    Number.isFinite(ch.avgMentionRateDelta)
                      ? ch.avgMentionRateDelta * 100
                      : null;
                  return `<tr>
                    <td><strong>${escapeHtml(chLabel)}</strong></td>
                    <td class="num">${escapeHtml(formatInt(ch.publishedCount))}</td>
                    <td class="num">${escapeHtml(formatInt(ch.completedRetestCount))}</td>
                    <td class="num">${escapeHtml(formatInt(ch.citationHitCount))}</td>
                    <td class="num">${deltaPp !== null ? formatDeltaPpBadge(deltaPp, dict, { compact: true }) : `<span class="muted">${escapeHtml(dict.na)}</span>`}</td>
                  </tr>`;
                })
                .join('\n')}
            </tbody>
          </table>`
        : '';

    const retestTableHtml =
      retestHits.length > 0
        ? `<table class="sub-table">
            <thead>
              <tr>
                <th>${escapeHtml(dict.retestColArticle)}</th>
                <th>${escapeHtml(dict.retestColLink)}</th>
                <th class="num">${escapeHtml(dict.retestColMilestone)}</th>
                <th class="num">${escapeHtml(dict.retestColDelta)}</th>
                <th>${escapeHtml(dict.retestColStatus)}</th>
              </tr>
            </thead>
            <tbody>
              ${retestHits
                .map((hit) => {
                  const chLabel = localizeRoiReportChannelLabel(hit.channel, hit.provider, lang);
                  const primaryName = hit.articleTitle
                    ? `${hit.articleTitle} (${chLabel})`
                    : chLabel;
                  const beforeAfter =
                    hit.beforeMentionRate !== null && hit.afterMentionRate !== null
                      ? `${formatPct(hit.beforeMentionRate, dict.na)} -> ${formatPct(hit.afterMentionRate, dict.na)}`
                      : hit.afterMentionRate !== null
                        ? formatPct(hit.afterMentionRate, dict.na)
                        : dict.na;
                  return `<tr>
                    <td><strong>${escapeHtml(primaryName)}</strong></td>
                    <td class="mono muted">${escapeHtml(formatCleanDisplayUrl(hit.publishedUrl))}</td>
                    <td class="num">T+${escapeHtml(formatInt(hit.milestoneDay))}</td>
                    <td class="num">${escapeHtml(beforeAfter)} ${formatDeltaPpBadge(hit.mentionRateDeltaPp, dict, { compact: true })}</td>
                    <td><span class="${hit.citationHit ? 'status-pill status-pill--published' : 'status-pill status-pill--draft'}">${escapeHtml(hit.citationHit ? dict.retestStatusHit : dict.retestStatusMiss)}</span></td>
                  </tr>`;
                })
                .join('\n')}
            </tbody>
          </table>`
        : '';

    distributionBlockHtml = `<div class="sub-block">
      <h3>${escapeHtml(dict.subDistributionTitle)}</h3>
      <div class="mini-grid">
        <div class="mini-stat">
          <div class="mini-label">${escapeHtml(dict.funnelPublished)}</div>
          <div class="mini-value">${escapeHtml(formatInt(summary.funnel.publishedTotal))}</div>
          <div class="mini-sub">${escapeHtml(`${dict.funnelTierLabel}: ${formatInt(summary.funnel.l1Count)} / ${formatInt(summary.funnel.l2Count)} / ${formatInt(summary.funnel.l3Count)}`)}</div>
        </div>
        <div class="mini-stat">
          <div class="mini-label">${escapeHtml(dict.funnelCrawlOk)}</div>
          <div class="mini-value mini-value--lift">${escapeHtml(crawlRateText)}</div>
        </div>
        ${indexNowStatHtml}
      </div>
      ${channelTableHtml}
      ${retestTableHtml}
    </div>`;
  } else {
    const highScoreReady = work?.highScoreReadyArticles ?? 0;
    const readyUnpub = work?.readyUnpublishedArticles ?? 0;
    const collapsedMsg =
      highScoreReady > 0
        ? lang === 'zh'
          ? `本周暂未对外发布，当前有 ${formatInt(highScoreReady)} 篇高分成稿待发布。`
          : `No external publishing yet this period; ${formatInt(highScoreReady)} high-score article(s) ready to publish.`
        : readyUnpub > 0
          ? lang === 'zh'
            ? `本周暂未对外发布，当前有 ${formatInt(readyUnpub)} 篇成稿待发布。`
            : `No external publishing yet this period; ${formatInt(readyUnpub)} draft(s) awaiting publish.`
          : lang === 'zh'
            ? '本周暂未对外发布，也暂无已完成复测记录。'
            : 'No external publishing or completed retests recorded in this period.';
    distributionBlockHtml = `<div class="sub-block">
      <h3>${escapeHtml(dict.subDistributionTitle)}</h3>
      <p class="status-line">${escapeHtml(collapsedMsg)}</p>
    </div>`;
  }

  // Module 4: Next Week Top 3 Actions
  const actionsSectionHtml =
    nextActions.length > 0
      ? `<section class="section-card">
          <h2>${escapeHtml(dict.sectionActionsTitle)}</h2>
          <ol class="action-list">
            ${nextActions
              .slice(0, 3)
              .map(
                (action) => `<li class="action-item">
                <span class="action-index">${escapeHtml(String(action.priority))}</span>
                <div class="action-body">
                  <div class="action-title">${escapeHtml(action.title)}</div>
                  <div class="action-detail">${escapeHtml(action.detail)}</div>
                </div>
              </li>`,
              )
              .join('\n')}
          </ol>
        </section>`
      : '';

  const lowSampleFootnoteHtml =
    totalObs < 20
      ? `<div class="low-sample-note">${escapeHtml(
          lang === 'zh'
            ? `注：本周有效观测不足 20 次（共 ${formatInt(totalObs)} 次），样本较少，仅供参考。`
            : `Note: Fewer than 20 valid observations this period (${formatInt(totalObs)} total); treat as directional reference.`,
        )}</div>`
      : '';

  return `<!DOCTYPE html>
<html lang="${escapeHtml(effectiveLocale)}">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1"/>
  <title>${escapeHtml(input.title)}</title>
  <style>
    @page {
      size: A4;
      margin: 12mm;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    html, body {
      margin: 0;
      padding: 0;
      background: #090B0A;
      color: #EEF2F0;
      font-family: ${fontStack};
      font-size: 13.5px;
      line-height: 1.55;
    }
    .report-shell {
      max-width: 920px;
      margin: 24px auto;
      padding: 28px;
      background: #111513;
      border: 1px solid rgba(255, 255, 255, 0.08);
      border-radius: 12px;
    }
    .report-header {
      border-bottom: 1px solid rgba(255, 255, 255, 0.08);
      padding-bottom: 18px;
      margin-bottom: 22px;
    }
    .header-top {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
      margin-bottom: 10px;
    }
    .brand-badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 12px;
      font-weight: 600;
      color: #C5F04A;
      background: rgba(197, 240, 74, 0.12);
      border: 1px solid rgba(197, 240, 74, 0.24);
      padding: 4px 10px;
      border-radius: 999px;
    }
    .pulse-mark {
      display: inline-block;
      flex-shrink: 0;
    }
    .period-tag {
      display: inline-block;
      font-size: 11.5px;
      font-weight: 600;
      color: #ADB6B2;
      background: #181D1B;
      border: 1px solid rgba(255, 255, 255, 0.08);
      padding: 3px 9px;
      border-radius: 999px;
    }
    h1 {
      margin: 0 0 10px 0;
      font-size: 22px;
      line-height: 1.3;
      font-weight: 700;
      color: #EEF2F0;
    }
    h2 {
      margin: 0 0 14px 0;
      font-size: 15.5px;
      font-weight: 700;
      color: #EEF2F0;
      border-left: 3px solid #C5F04A;
      padding-left: 10px;
    }
    h3 {
      margin: 0 0 10px 0;
      font-size: 13.5px;
      font-weight: 600;
      color: #EEF2F0;
    }
    h4 {
      margin: 0 0 8px 0;
      font-size: 12.5px;
      font-weight: 600;
      color: #ADB6B2;
    }
    .meta-row {
      display: flex;
      flex-wrap: wrap;
      gap: 8px 18px;
      font-size: 12px;
      color: #ADB6B2;
    }
    .meta-row strong {
      color: #EEF2F0;
      font-weight: 600;
    }
    .simulated-banner {
      margin-bottom: 18px;
      padding: 10px 14px;
      border-radius: 8px;
      border: 1px solid rgba(242, 184, 75, 0.35);
      background: rgba(242, 184, 75, 0.10);
      color: #F2B84B;
      font-size: 12px;
      font-weight: 500;
    }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(185px, 1fr));
      gap: 12px;
      margin-bottom: 20px;
    }
    .kpi-card {
      border: 1px solid rgba(255, 255, 255, 0.08);
      border-radius: 10px;
      padding: 14px;
      background: #181D1B;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .kpi-label {
      font-size: 12px;
      color: #ADB6B2;
    }
    .kpi-value {
      font-size: 24px;
      font-weight: 700;
      line-height: 1.15;
      color: #EEF2F0;
      font-variant-numeric: tabular-nums;
    }
    .kpi-value--accent {
      color: #C5F04A;
    }
    .kpi-value--lift {
      color: #3DE0C8;
    }
    .kpi-sub {
      font-size: 11.5px;
      color: #ADB6B2;
      font-variant-numeric: tabular-nums;
    }
    .kpi-delta-row {
      margin-top: auto;
      padding-top: 2px;
    }
    .delivery-row {
      display: flex;
      flex-wrap: wrap;
      gap: 12px;
      margin-top: 2px;
    }
    .delivery-item {
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .delivery-num {
      font-size: 20px;
      font-weight: 700;
      color: #EEF2F0;
      font-variant-numeric: tabular-nums;
    }
    .delivery-num--lift {
      color: #3DE0C8;
    }
    .delivery-lbl {
      font-size: 11px;
      color: #ADB6B2;
    }
    .delta-pill {
      display: inline-block;
      font-size: 11px;
      font-weight: 600;
      padding: 1px 7px;
      border-radius: 999px;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .delta-pill--up {
      color: #3DE0C8;
      background: rgba(61, 224, 200, 0.14);
    }
    .delta-pill--down {
      color: #FF7A59;
      background: rgba(255, 122, 89, 0.14);
    }
    .delta-pill--muted {
      color: #ADB6B2;
      background: rgba(255, 255, 255, 0.06);
    }
    .section-card {
      border: 1px solid rgba(255, 255, 255, 0.08);
      border-radius: 10px;
      padding: 18px;
      margin-bottom: 18px;
      background: #111513;
    }
    .sub-block {
      margin-top: 14px;
    }
    .sub-block:first-of-type {
      margin-top: 4px;
    }
    .engine-bars-svg {
      display: block;
      margin-bottom: 12px;
      border: 1px solid rgba(255, 255, 255, 0.06);
      border-radius: 8px;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 12.5px;
    }
    .sub-table {
      margin-top: 12px;
    }
    th, td {
      padding: 8px 9px;
      border-bottom: 1px solid rgba(255, 255, 255, 0.08);
      text-align: left;
      vertical-align: middle;
    }
    th {
      background: #181D1B;
      color: #ADB6B2;
      font-weight: 600;
      font-size: 11.5px;
    }
    td {
      color: #EEF2F0;
    }
    .num {
      text-align: right;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .num-inline {
      font-variant-numeric: tabular-nums;
    }
    .mono {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 11.5px;
      word-break: break-all;
    }
    .muted {
      color: #ADB6B2;
    }
    .empty-cell {
      text-align: center;
      color: #838D89;
      padding: 16px 10px;
    }
    .comp-tag {
      display: inline-block;
      font-size: 11px;
      font-weight: 600;
      color: #FF7A59;
      background: rgba(255, 122, 89, 0.14);
      padding: 1px 7px;
      border-radius: 4px;
    }
    .dom-tag {
      display: inline-block;
      font-size: 11px;
      color: #ADB6B2;
      background: #181D1B;
      border: 1px solid rgba(255, 255, 255, 0.08);
      padding: 1px 6px;
      border-radius: 4px;
    }
    .changes-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
      gap: 14px;
    }
    .change-col {
      background: #181D1B;
      border: 1px solid rgba(255, 255, 255, 0.08);
      border-radius: 8px;
      padding: 12px 14px;
    }
    .change-list {
      list-style: none;
      margin: 0;
      padding: 0;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .change-item {
      padding-bottom: 8px;
      border-bottom: 1px solid rgba(255, 255, 255, 0.06);
    }
    .change-item:last-child {
      padding-bottom: 0;
      border-bottom: none;
    }
    .change-item-top {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 8px;
    }
    .change-prompt {
      font-size: 12.5px;
      font-weight: 600;
      color: #EEF2F0;
      word-break: break-word;
    }
    .change-item-meta {
      margin-top: 4px;
      font-size: 11.5px;
      color: #ADB6B2;
      display: flex;
      flex-wrap: wrap;
      gap: 4px 8px;
      align-items: center;
    }
    .status-line {
      margin: 0;
      padding: 10px 12px;
      border-radius: 8px;
      background: #181D1B;
      color: #ADB6B2;
      font-size: 12.5px;
    }
    .mini-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
      gap: 10px;
      margin-bottom: 12px;
    }
    .mini-stat {
      border: 1px solid rgba(255, 255, 255, 0.08);
      border-radius: 8px;
      padding: 10px 12px;
      background: #181D1B;
    }
    .mini-label {
      font-size: 11.5px;
      color: #ADB6B2;
      margin-bottom: 3px;
    }
    .mini-value {
      font-size: 16px;
      font-weight: 700;
      color: #EEF2F0;
      font-variant-numeric: tabular-nums;
    }
    .mini-value--lift {
      color: #3DE0C8;
    }
    .mini-sub {
      font-size: 11px;
      color: #838D89;
      margin-top: 2px;
    }
    .status-pill {
      display: inline-block;
      font-size: 11px;
      font-weight: 600;
      padding: 2px 8px;
      border-radius: 999px;
    }
    .status-pill--published {
      color: #3DE0C8;
      background: rgba(61, 224, 200, 0.14);
    }
    .status-pill--ready {
      color: #C5F04A;
      background: rgba(197, 240, 74, 0.14);
    }
    .status-pill--draft {
      color: #ADB6B2;
      background: rgba(255, 255, 255, 0.08);
    }
    .action-list {
      list-style: none;
      margin: 0;
      padding: 0;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .action-item {
      display: flex;
      align-items: flex-start;
      gap: 12px;
      padding: 12px 14px;
      border-radius: 8px;
      background: #181D1B;
      border: 1px solid rgba(255, 255, 255, 0.08);
    }
    .action-index {
      width: 24px;
      height: 24px;
      border-radius: 999px;
      background: #C5F04A;
      color: #0A0C0B;
      font-size: 12px;
      font-weight: 700;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      margin-top: 1px;
    }
    .action-body {
      min-width: 0;
      flex: 1;
    }
    .action-title {
      font-size: 13.5px;
      font-weight: 700;
      color: #EEF2F0;
      margin-bottom: 3px;
    }
    .action-detail {
      font-size: 12px;
      color: #ADB6B2;
    }
    .table-footnote {
      margin: 8px 0 0 0;
      font-size: 11.5px;
      color: #838D89;
    }
    .report-footer {
      margin-top: 20px;
      padding-top: 14px;
      border-top: 1px solid rgba(255, 255, 255, 0.08);
      font-size: 11.5px;
      color: #838D89;
      display: flex;
      flex-direction: column;
      gap: 6px;
      text-align: center;
    }
    .low-sample-note {
      color: #ADB6B2;
      font-size: 11.5px;
    }
    @media print {
      html, body {
        background: #090B0A !important;
        color: #EEF2F0 !important;
        margin: 0;
        padding: 0;
        font-size: 10.5pt;
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
      }
      .report-shell {
        max-width: none;
        margin: 0;
        padding: 16px;
        background: #111513 !important;
        border: 1px solid rgba(255, 255, 255, 0.08);
      }
      .kpi-card,
      .action-item,
      .change-col,
      .mini-stat,
      tr {
        break-inside: avoid;
        page-break-inside: avoid;
      }
      h2, h3, h4 {
        break-after: avoid;
        page-break-after: avoid;
      }
      thead {
        display: table-header-group;
      }
    }
  </style>
</head>
<body>
  <main class="report-shell">
    <header class="report-header">
      <div class="header-top">
        <div class="brand-badge">${mastheadBadge}</div>
        <span class="period-tag">${escapeHtml(periodTag)}</span>
      </div>
      <h1>${escapeHtml(input.title)}</h1>
      <div class="meta-row">
        <span><strong>${escapeHtml(dict.brandLabel)}:</strong> ${escapeHtml(input.brandName)}</span>
        <span><strong>${escapeHtml(dict.categoryLabel)}:</strong> ${escapeHtml(input.category)}</span>
        <span><strong>${escapeHtml(dict.marketLabel)}:</strong> ${escapeHtml(safeLookup(MARKET_LABELS[lang], market) ?? market)}</span>
        <span><strong>${escapeHtml(dict.periodLabel)}:</strong> ${escapeHtml(periodStartText)} ~ ${escapeHtml(periodEndText)}</span>
        <span><strong>${escapeHtml(dict.generatedAtLabel)}:</strong> ${escapeHtml(generatedAtText)}</span>
      </div>
    </header>

    ${ov.hasSimulatedObservations ? `<div class="simulated-banner" role="note">${escapeHtml(dict.simulatedBanner)}</div>` : ''}

    <section class="section-card">
      <h2>${escapeHtml(dict.sectionOverviewTitle)}</h2>
      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">${escapeHtml(dict.kpiMentionRate)}</div>
          <div class="kpi-value kpi-value--accent">${escapeHtml(formatPct(ov.mentionRate, dict.na))}</div>
          <div class="kpi-sub">${escapeHtml(`${formatInt(mentionHits)}/${formatInt(totalObs)} ${dict.obsUnit}`)}</div>
          <div class="kpi-delta-row">${formatDeltaPpBadge(prev?.mentionRateDeltaPp, dict)}</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label">${escapeHtml(dict.kpiTop1Rate)}</div>
          <div class="kpi-value">${escapeHtml(top1ValText)}</div>
          <div class="kpi-sub">${escapeHtml(top1SubText)}</div>
          <div class="kpi-delta-row">${formatDeltaPpBadge(prev?.top1RateDeltaPp, dict)}</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label">${escapeHtml(dict.kpiOwnedCitationRate)}</div>
          <div class="kpi-value kpi-value--lift">${escapeHtml(formatPct(ov.ownedCitationRate, dict.na))}</div>
          <div class="kpi-sub">${escapeHtml(ownedSubParts.join(' · '))}</div>
          <div class="kpi-delta-row">${formatDeltaPpBadge(prev?.ownedCitationRateDeltaPp, dict)}</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label">${escapeHtml(dict.kpiDeliveryTitle)}</div>
          ${deliveryItemsHtml}
        </div>
      </div>
    </section>

    <section class="section-card">
      <h2>${escapeHtml(dict.sectionBreakdownTitle)}</h2>
      ${productLinesHtml}
      <div class="sub-block">
        <h3>${escapeHtml(dict.subEnginesTitle)}</h3>
        ${engineBarsSvg}
        <table>
          <thead>
            <tr>
              <th>${escapeHtml(dict.engineColName)}</th>
              <th class="num">${escapeHtml(dict.engineColObs)}</th>
              <th class="num">${escapeHtml(dict.engineColMention)}</th>
              <th class="num">${escapeHtml(dict.engineColTop1)}</th>
              <th class="num">${escapeHtml(dict.engineColOwned)}</th>
            </tr>
          </thead>
          <tbody>
            ${engineRowsHtml}
          </tbody>
        </table>
      </div>
      ${changesBlockHtml}
    </section>

    <section class="section-card">
      <h2>${escapeHtml(dict.sectionWorkTitle)}</h2>
      <div class="sub-block">
        <h3>${escapeHtml(dict.subMonitoringTitle)}</h3>
        <p class="status-line">${escapeHtml(monitoringText)}</p>
      </div>
      ${articlesBlockHtml}
      ${distributionBlockHtml}
    </section>

    ${actionsSectionHtml}

    <footer class="report-footer">
      ${lowSampleFootnoteHtml}
      <div>${footerLine}</div>
    </footer>
  </main>
</body>
</html>
`;
}

@Injectable()
export class RoiReportHtmlRenderer {
  render(input: RoiReportHtmlRenderInput): string {
    return renderRoiReportHtml(input);
  }
}
