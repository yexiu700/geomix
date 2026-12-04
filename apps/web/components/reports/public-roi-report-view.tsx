'use client';

import {
  SITE_NAME,
  VISIBILITY_ENGINE_LABELS,
  formatShanghaiDateTime,
  type GeoMarket,
  type GeoRoiReportArticleStatus,
  type GeoRoiReportEngineMetric,
  type PublicGeoRoiReportDto,
} from '@geomix/shared';
import { App, Button, ConfigProvider, Skeleton } from 'antd';
import enUS from 'antd/locale/en_US';
import zhCN from 'antd/locale/zh_CN';
import type { JSX } from 'react';
import { useEffect, useState } from 'react';
import { getGmAntdTheme } from '../../lib/design-tokens';
import { GatewayApiError } from '../../lib/envelope';
import { fetchPublicRoiReport, formatUtcCalendarDate, formatUtcDateTime } from '../../lib/reports';
import { StatusBadge, type StatusTone } from '../ui';

export type PublicRoiReportViewProps = {
  token: string;
};

type LoadErrorKind = 'not_found' | 'rate_limited' | 'generic';

const DAY_MS = 86_400_000;
const WEEKLY_SPAN_MAX_DAYS = 10;

type CopyDict = {
  weeklyBadge: string;
  reviewBadge: string;
  readOnlyNotice: string;
  poweredBy: string;
  printBtn: string;
  brandLabel: string;
  categoryLabel: string;
  periodLabel: string;
  generatedAtLabel: string;
  validThroughLabel: string;
  marketLabels: Record<GeoMarket, string>;
  articleStatusLabels: Record<GeoRoiReportArticleStatus, string>;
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
  footerReadOnly: string;
  na: string;
};

const EN_COPY: CopyDict = {
  weeklyBadge: 'Weekly GEO Report',
  reviewBadge: 'GEO Review Report',
  readOnlyNotice: 'Read-only executive snapshot - No sign-in required',
  poweredBy: `Powered by ${SITE_NAME}`,
  printBtn: 'Print / Save PDF',
  brandLabel: 'Brand',
  categoryLabel: 'Category',
  periodLabel: 'Period',
  generatedAtLabel: 'Generated',
  validThroughLabel: 'Valid Through',
  marketLabels: {
    CN: 'China (CN)',
    GLOBAL: 'Global (GLOBAL)',
  },
  articleStatusLabels: {
    DRAFT: 'Draft',
    READY: 'Ready',
    PUBLISHED: 'Published',
  },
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
  footerReadOnly: 'External read-only weekly GEO report',
  na: '-',
};

const ZH_COPY: CopyDict = {
  weeklyBadge: 'GEO 周报',
  reviewBadge: 'GEO 复盘报告',
  readOnlyNotice: '对外只读周报快照 · 无需登录账号',
  poweredBy: `由 ${SITE_NAME} 提供支持`,
  printBtn: '打印 / 保存 PDF',
  brandLabel: '品牌',
  categoryLabel: '类目',
  periodLabel: '统计周期',
  generatedAtLabel: '生成时间',
  validThroughLabel: '链接有效期至',
  marketLabels: {
    CN: '中国市场 (CN)',
    GLOBAL: '海外市场 (GLOBAL)',
  },
  articleStatusLabels: {
    DRAFT: '草稿',
    READY: '待发布',
    PUBLISHED: '已发布',
  },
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
  engineEmpty: '本周期暂无有效 AI 引擎观测记录。',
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
  footerReadOnly: '对外只读 GEO 周报',
  na: '—',
};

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

function classifyLoadError(err: unknown): LoadErrorKind {
  if (err instanceof GatewayApiError) {
    if (err.status === 404) return 'not_found';
    if (err.status === 429) return 'rate_limited';
  }
  return 'generic';
}

function clamp(value: number, min: number, max: number): number {
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : min;
}

function formatInt(value: number | null | undefined, isZh: boolean, na: string): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return na;
  return new Intl.NumberFormat(isZh ? 'zh-CN' : 'en-US').format(Math.max(0, Math.round(value)));
}

function formatPctRatio(value: number | null | undefined, na: string): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return na;
  return `${(clamp(value, 0, 1) * 100).toFixed(1)}%`;
}

function formatPct100(value: number | null | undefined, na: string): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return na;
  return `${clamp(value, 0, 100).toFixed(1)}%`;
}

function formatCleanDisplayUrl(rawUrl: string): string {
  const stripped = rawUrl.trim().replace(/^https?:\/\//i, '');
  return stripped.length > 64 ? `${stripped.slice(0, 61)}...` : stripped;
}

function isWeeklyPeriodSpan(periodStart: string, periodEnd: string): boolean {
  const start = new Date(periodStart);
  const end = new Date(periodEnd);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return true;
  const sUtc = Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate());
  const eUtc = Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate());
  const days = Math.max(1, Math.floor((eUtc - sUtc) / DAY_MS) + 1);
  return days <= WEEKLY_SPAN_MAX_DAYS;
}

function resolveEngineLabel(engineKey: string, isZh: boolean): string {
  if (isZh) {
    const zhMap = VISIBILITY_ENGINE_LABELS as Readonly<Record<string, string>>;
    return Object.hasOwn(zhMap, engineKey) ? (zhMap[engineKey] ?? engineKey) : engineKey;
  }
  return Object.hasOwn(ENGINE_EN_LABELS, engineKey)
    ? (ENGINE_EN_LABELS[engineKey] ?? engineKey)
    : engineKey;
}

function renderDeltaPill(
  deltaPp: number | null | undefined,
  copy: CopyDict,
  opts?: { compact?: boolean },
): JSX.Element | null {
  if (typeof deltaPp !== 'number' || !Number.isFinite(deltaPp)) {
    if (opts?.compact) return null;
    return (
      <span className="gm-roi-public-delta gm-roi-public-delta--muted">
        {copy.firstWeekBaseline}
      </span>
    );
  }
  const rounded = Math.round(clamp(deltaPp, -100, 100) * 10) / 10;
  const sign = rounded > 0 ? '+' : '';
  const text = `${sign}${rounded.toFixed(1)} pp`;
  const mod = rounded > 0 ? 'up' : rounded < 0 ? 'down' : 'muted';
  return (
    <span className={`gm-num gm-roi-public-delta gm-roi-public-delta--${mod}`}>
      {opts?.compact ? text : `${copy.vsPrevPrefix} ${text}`}
    </span>
  );
}

function articleStatusTone(status: GeoRoiReportArticleStatus): StatusTone {
  if (status === 'PUBLISHED') return 'success';
  if (status === 'READY') return 'active';
  return 'neutral';
}

function EngineComparisonChart({
  engines,
  isZh,
  copy,
}: {
  engines: readonly GeoRoiReportEngineMetric[];
  isZh: boolean;
  copy: CopyDict;
}): JSX.Element | null {
  if (engines.length === 0) return null;
  const visible = engines.slice(0, 8);
  const rowH = 38;
  const padTop = 30;
  const padBottom = 10;
  const width = 680;
  const height = padTop + visible.length * rowH + padBottom;
  const labelW = 148;
  const barX = labelW + 10;
  const barW = 410;

  return (
    <svg
      className="gm-roi-public-engine-chart"
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={copy.engineChartAria}
    >
      <rect x={0} y={0} width={width} height={height} rx={8} className="gm-roi-public-chart-bg" />
      <rect
        x={barX}
        y={10}
        width={10}
        height={6}
        rx={2}
        className="gm-roi-public-chart-bar-mention"
      />
      <text x={barX + 15} y={17} className="gm-roi-public-chart-legend">
        {copy.engineChartMentionLegend}
      </text>
      <rect
        x={barX + 140}
        y={10}
        width={10}
        height={6}
        rx={2}
        className="gm-roi-public-chart-bar-owned"
      />
      <text x={barX + 155} y={17} className="gm-roi-public-chart-legend">
        {copy.engineChartOwnedLegend}
      </text>
      {visible.map((item, idx) => {
        const y = padTop + idx * rowH;
        const label = resolveEngineLabel(item.engine, isZh).slice(0, 18);
        const mRate = clamp(item.mentionRate, 0, 1);
        const oRate = clamp(item.ownedCitationRate, 0, 1);
        const mW = mRate * barW;
        const oW = oRate * barW;
        return (
          <g key={item.engine}>
            <text x={12} y={y + 15} className="gm-roi-public-chart-label">
              {label}
            </text>
            <rect
              x={barX}
              y={y + 3}
              width={barW}
              height={9}
              rx={3}
              className="gm-roi-public-chart-track"
            />
            {mW > 0 ? (
              <rect
                x={barX}
                y={y + 3}
                width={mW}
                height={9}
                rx={3}
                className="gm-roi-public-chart-bar-mention"
              />
            ) : null}
            <rect
              x={barX}
              y={y + 16}
              width={barW}
              height={7}
              rx={3}
              className="gm-roi-public-chart-track"
            />
            {oW > 0 ? (
              <rect
                x={barX}
                y={y + 16}
                width={oW}
                height={7}
                rx={3}
                className="gm-roi-public-chart-bar-owned"
              />
            ) : null}
            <text x={barX + barW + 10} y={y + 17} className="gm-num gm-roi-public-chart-val">
              {(mRate * 100).toFixed(1)}% / {(oRate * 100).toFixed(1)}%
            </text>
          </g>
        );
      })}
    </svg>
  );
}

export function PublicRoiReportView({ token }: PublicRoiReportViewProps): JSX.Element {
  const [report, setReport] = useState<PublicGeoRoiReportDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<LoadErrorKind | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const isZh = report ? report.locale === 'zh-CN' : false;
  const copy = isZh ? ZH_COPY : EN_COPY;

  useEffect(() => {
    const ctrl = new AbortController();
    setLoading(true);
    setLoadError(null);

    void (async () => {
      try {
        const data = await fetchPublicRoiReport(token, { signal: ctrl.signal });
        if (ctrl.signal.aborted) return;
        setReport(data);
        setLoadError(null);
      } catch (err) {
        if (ctrl.signal.aborted) return;
        setReport(null);
        setLoadError(classifyLoadError(err));
      } finally {
        if (!ctrl.signal.aborted) {
          setLoading(false);
        }
      }
    })();

    return () => {
      ctrl.abort();
    };
  }, [token, reloadNonce]);

  useEffect(() => {
    if (!report || typeof document === 'undefined') return;
    const prevTitle = document.title;
    const prevLang = document.documentElement.lang;
    const org = report.whiteLabelOrg?.trim();
    document.documentElement.lang = report.locale;
    document.title = org ? `${report.title} - ${org}` : `${report.title} - ${SITE_NAME}`;
    return () => {
      document.title = prevTitle;
      document.documentElement.lang = prevLang;
    };
  }, [report]);

  const handlePrint = () => {
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
  };

  const orgLabel = report?.whiteLabelOrg?.trim() || null;
  const formatTimestamp = (iso: string) =>
    isZh ? formatShanghaiDateTime(iso) : formatUtcDateTime(iso, EN_COPY.na);

  const renderReportBody = (data: PublicGeoRoiReportDto) => {
    const { summary } = data;
    const ov = summary.overview;
    const prev = summary.previousPeriod;
    const ownedShare = summary.ownedCitationShare;
    const productLines = summary.byProductLine ?? [];
    const changes = summary.weeklyChanges;
    const work = summary.workSummary;
    const nextActions = summary.nextActions ?? [];

    const totalObs = Number.isFinite(ov.totalObservations)
      ? Math.max(0, Math.round(ov.totalObservations))
      : 0;
    const mentionHits = Number.isFinite(ov.mentionHits)
      ? Math.max(0, Math.round(ov.mentionHits))
      : 0;
    const ownedHits = Number.isFinite(ov.ownedCitationHits)
      ? Math.max(0, Math.round(ov.ownedCitationHits))
      : 0;
    const top1Hits =
      typeof ov.top1Hits === 'number' && Number.isFinite(ov.top1Hits)
        ? Math.max(0, Math.round(ov.top1Hits))
        : typeof ov.top1RatePct === 'number' && Number.isFinite(ov.top1RatePct) && totalObs > 0
          ? Math.round((clamp(ov.top1RatePct, 0, 100) / 100) * totalObs)
          : null;

    const top1SubParts: string[] = [];
    if (top1Hits !== null && totalObs > 0) {
      top1SubParts.push(
        `${formatInt(top1Hits, isZh, copy.na)}/${formatInt(totalObs, isZh, copy.na)} ${copy.obsUnit}`,
      );
    }
    if (typeof ov.top3RatePct === 'number' && Number.isFinite(ov.top3RatePct) && totalObs > 0) {
      top1SubParts.push(`${copy.kpiTop3Prefix} ${formatPct100(ov.top3RatePct, copy.na)}`);
    }

    const publishedTotal = work ? work.publishedArticles : summary.funnel.publishedTotal;
    const retestNewHits = work
      ? work.retestNewCitationHits
      : summary.channelRanking.reduce(
          (acc, ch) =>
            acc +
            (Number.isFinite(ch.citationHitCount)
              ? Math.max(0, Math.round(ch.citationHitCount))
              : 0),
          0,
        );

    const periodBadge = isWeeklyPeriodSpan(data.periodStart, data.periodEnd)
      ? copy.weeklyBadge
      : copy.reviewBadge;

    const improvements = changes?.improvements ?? [];
    const gaps = changes?.gaps ?? [];
    const retestHits = work?.retestHits ?? [];
    const hasPublishOrRetest =
      summary.funnel.publishedTotal > 0 ||
      (work?.completedRetests ?? 0) > 0 ||
      summary.channelRanking.length > 0 ||
      retestHits.length > 0;

    const monitoringLine = work
      ? isZh
        ? `本周完成 ${formatInt(work.runsCompleted, true, copy.na)} 轮监测（覆盖 ${formatInt(work.promptsCovered, true, copy.na)} 个问句、${formatInt(work.validObservations, true, copy.na)} 次有效观测），新增/更新 ${formatInt(work.briefsCreatedOrUpdated, true, copy.na)} 条高优写作建议。`
        : `Completed ${formatInt(work.runsCompleted, false, copy.na)} monitoring run(s) across ${formatInt(work.promptsCovered, false, copy.na)} prompt(s) and ${formatInt(work.validObservations, false, copy.na)} valid observation(s), with ${formatInt(work.briefsCreatedOrUpdated, false, copy.na)} brief(s) created or updated.`
      : isZh
        ? `本周期累计完成 ${formatInt(totalObs, true, copy.na)} 次有效 AI 引擎观测。`
        : `Completed ${formatInt(totalObs, false, copy.na)} valid AI engine observation(s) in this period.`;

    const collapsedDistributionMsg = (() => {
      const highScoreReady = work?.highScoreReadyArticles ?? 0;
      const readyUnpub = work?.readyUnpublishedArticles ?? 0;
      if (highScoreReady > 0) {
        return isZh
          ? `本周暂未对外发布，当前有 ${formatInt(highScoreReady, true, copy.na)} 篇高分成稿待发布。`
          : `No external publishing yet this period; ${formatInt(highScoreReady, false, copy.na)} high-score article(s) ready to publish.`;
      }
      if (readyUnpub > 0) {
        return isZh
          ? `本周暂未对外发布，当前有 ${formatInt(readyUnpub, true, copy.na)} 篇成稿待发布。`
          : `No external publishing yet this period; ${formatInt(readyUnpub, false, copy.na)} draft(s) awaiting publish.`;
      }
      return isZh
        ? '本周暂未对外发布，也暂无已完成复测记录。'
        : 'No external publishing or completed retests recorded in this period.';
    })();

    const lowSampleNote =
      totalObs < 20
        ? isZh
          ? `注：本周有效观测不足 20 次（共 ${formatInt(totalObs, true, copy.na)} 次），样本较少，仅供参考。`
          : `Note: Fewer than 20 valid observations this period (${formatInt(totalObs, false, copy.na)} total); treat as directional reference.`
        : null;

    return (
      <>
        {/* Header */}
        <header
          className="gm-panel gm-roi-print-section gm-roi-print-keep gm-roi-public-header"
          data-testid="public-roi-header"
        >
          <div className="gm-roi-public-header-top">
            <div className="gm-roi-public-badge-group">
              {orgLabel ? (
                <StatusBadge
                  tone="neutral"
                  data-testid="public-roi-whitelabel-badge"
                  className="gm-roi-public-org-badge"
                >
                  {orgLabel}
                </StatusBadge>
              ) : (
                <StatusBadge
                  tone="success"
                  data-testid="public-roi-powered-by-badge"
                  className="gm-roi-public-org-badge"
                >
                  {data.brandName} - {copy.poweredBy}
                </StatusBadge>
              )}
              <StatusBadge tone="active">{copy.marketLabels[data.market]}</StatusBadge>
              <span className="gm-roi-public-meta-badge">{periodBadge}</span>
            </div>

            <Button
              type="primary"
              size="small"
              className="gm-print-hide"
              data-testid="public-roi-print-btn"
              onClick={handlePrint}
            >
              {copy.printBtn}
            </Button>
          </div>

          <h1 data-testid="public-roi-title" className="gm-roi-public-title">
            {data.title}
          </h1>

          <div className="gm-roi-public-meta-list">
            <span>
              {copy.brandLabel}:{' '}
              <strong className="gm-roi-public-meta-strong">{data.brandName}</strong>
            </span>
            {data.category ? (
              <span>
                {copy.categoryLabel}:{' '}
                <strong className="gm-roi-public-meta-strong">{data.category}</strong>
              </span>
            ) : null}
            <span className="gm-num" data-testid="public-roi-period">
              {copy.periodLabel}: {formatUtcCalendarDate(data.periodStart, copy.na)} ~{' '}
              {formatUtcCalendarDate(data.periodEnd, copy.na)}
            </span>
            <span className="gm-num">
              {copy.generatedAtLabel}: {formatTimestamp(data.generatedAt)}
            </span>
            <span className="gm-num">
              {copy.validThroughLabel}: {formatTimestamp(data.expiresAt)}
            </span>
          </div>

          <div className="gm-roi-public-readonly">{copy.readOnlyNotice}</div>
        </header>

        {ov.hasSimulatedObservations ? (
          <div
            className="gm-roi-public-simulated-banner"
            role="note"
            data-testid="public-roi-simulated-banner"
          >
            {copy.simulatedBanner}
          </div>
        ) : null}

        {/* Module 1: Weekly Executive Snapshot (4 KPI cards + WoW) */}
        <section
          className="gm-panel gm-roi-print-section gm-roi-print-keep gm-roi-public-section gm-roi-public-section--spacious"
          data-testid="public-roi-overview"
        >
          <h2 className="gm-roi-public-section-title">{copy.sectionOverviewTitle}</h2>

          <div className="gm-roi-public-kpi-grid">
            <div className="gm-roi-print-card gm-roi-public-kpi-card">
              <div className="gm-roi-public-kpi-label">{copy.kpiMentionRate}</div>
              <div className="gm-num gm-roi-public-kpi-val gm-roi-public-kpi-val--accent">
                {formatPctRatio(ov.mentionRate, copy.na)}
              </div>
              <div className="gm-num gm-roi-public-kpi-sub">
                {formatInt(mentionHits, isZh, copy.na)}/{formatInt(totalObs, isZh, copy.na)}{' '}
                {copy.obsUnit}
              </div>
              <div className="gm-roi-public-kpi-delta-row">
                {renderDeltaPill(prev?.mentionRateDeltaPp, copy)}
              </div>
            </div>

            <div
              className="gm-roi-print-card gm-roi-public-kpi-card"
              data-testid="public-roi-kpi-top1"
            >
              <div className="gm-roi-public-kpi-label">{copy.kpiTop1Rate}</div>
              <div className="gm-num gm-roi-public-kpi-val">
                {typeof ov.top1RatePct === 'number' &&
                Number.isFinite(ov.top1RatePct) &&
                totalObs > 0
                  ? formatPct100(ov.top1RatePct, copy.na)
                  : copy.na}
              </div>
              <div className="gm-num gm-roi-public-kpi-sub">
                {top1SubParts.length > 0 ? top1SubParts.join(' · ') : copy.na}
              </div>
              <div className="gm-roi-public-kpi-delta-row">
                {renderDeltaPill(prev?.top1RateDeltaPp, copy)}
              </div>
            </div>

            <div className="gm-roi-print-card gm-roi-public-kpi-card">
              <div className="gm-roi-public-kpi-label">{copy.kpiOwnedCitationRate}</div>
              <div className="gm-num gm-roi-public-kpi-val gm-roi-public-kpi-val--cited">
                {formatPctRatio(ov.ownedCitationRate, copy.na)}
              </div>
              <div className="gm-num gm-roi-public-kpi-sub">
                {formatInt(ownedHits, isZh, copy.na)}/{formatInt(totalObs, isZh, copy.na)}{' '}
                {copy.obsUnit}
                {ownedShare && ownedShare.totalCitations > 0 && ownedShare.shareRate !== null
                  ? ` · ${copy.kpiOwnedSharePrefix} ${formatPctRatio(ownedShare.shareRate, copy.na)} (${formatInt(ownedShare.ownedCitations, isZh, copy.na)}/${formatInt(ownedShare.totalCitations, isZh, copy.na)})`
                  : ''}
              </div>
              <div className="gm-roi-public-kpi-delta-row">
                {renderDeltaPill(prev?.ownedCitationRateDeltaPp, copy)}
              </div>
            </div>

            <div
              className="gm-roi-print-card gm-roi-public-kpi-card"
              data-testid="public-roi-kpi-delivery"
            >
              <div className="gm-roi-public-kpi-label">{copy.kpiDeliveryTitle}</div>
              <div className="gm-roi-public-delivery-row">
                {work ? (
                  <div className="gm-roi-public-delivery-item">
                    <span className="gm-num gm-roi-public-delivery-num">
                      {formatInt(work.articlesGenerated, isZh, copy.na)}
                    </span>
                    <span className="gm-roi-public-delivery-lbl">{copy.deliveryArticles}</span>
                  </div>
                ) : null}
                <div className="gm-roi-public-delivery-item">
                  <span className="gm-num gm-roi-public-delivery-num">
                    {formatInt(publishedTotal, isZh, copy.na)}
                  </span>
                  <span className="gm-roi-public-delivery-lbl">{copy.deliveryPublished}</span>
                </div>
                <div className="gm-roi-public-delivery-item">
                  <span className="gm-num gm-roi-public-delivery-num gm-roi-public-delivery-num--lift">
                    {formatInt(retestNewHits, isZh, copy.na)}
                  </span>
                  <span className="gm-roi-public-delivery-lbl">{copy.deliveryRetestHits}</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Module 2: Gains & Blind Spots Breakdown */}
        <section
          className="gm-panel gm-roi-print-section gm-roi-print-table-section gm-roi-public-section"
          data-testid="public-roi-engines"
        >
          <h2 className="gm-roi-public-section-title">{copy.sectionBreakdownTitle}</h2>

          {productLines.length > 0 ? (
            <div className="gm-roi-public-sub-block" data-testid="public-roi-product-lines">
              <h3 className="gm-roi-public-sub-title">{copy.subProductLinesTitle}</h3>
              <div className="gm-roi-table-wrap">
                <table className="gm-roi-public-table">
                  <thead>
                    <tr>
                      <th>{copy.plColName}</th>
                      <th className="gm-roi-public-num-col">{copy.plColObs}</th>
                      <th className="gm-roi-public-num-col">{copy.plColMention}</th>
                      <th className="gm-roi-public-num-col">{copy.plColTop1}</th>
                      <th className="gm-roi-public-num-col">{copy.plColOwned}</th>
                      <th>{copy.plColCompetitor}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {productLines.map((line) => (
                      <tr key={line.productLineId ?? line.productLineName}>
                        <td className="gm-roi-public-td-primary">{line.productLineName}</td>
                        <td className="gm-num gm-roi-public-num-col">
                          {formatInt(line.observations, isZh, copy.na)}
                        </td>
                        <td className="gm-num gm-roi-public-num-col">
                          {formatPctRatio(line.mentionRate, copy.na)} (
                          {formatInt(line.mentionHits, isZh, copy.na)}/
                          {formatInt(line.observations, isZh, copy.na)}){' '}
                          {renderDeltaPill(line.mentionRateDeltaPp, copy, { compact: true })}
                        </td>
                        <td className="gm-num gm-roi-public-num-col">
                          {formatPct100(line.top1RatePct, copy.na)} (
                          {formatInt(line.top1Hits, isZh, copy.na)}/
                          {formatInt(line.observations, isZh, copy.na)})
                        </td>
                        <td className="gm-num gm-roi-public-num-col">
                          {formatPctRatio(line.ownedCitationRate, copy.na)} (
                          {formatInt(line.ownedCitationHits, isZh, copy.na)}/
                          {formatInt(line.observations, isZh, copy.na)})
                        </td>
                        <td>
                          {line.topCompetitor ? (
                            <>
                              <span className="gm-roi-public-comp-tag">
                                {line.topCompetitor.name}
                              </span>{' '}
                              <span className="gm-num gm-roi-public-td-secondary">
                                {formatPctRatio(line.topCompetitor.mentionRate, copy.na)} (
                                {formatInt(line.topCompetitor.mentionHits, isZh, copy.na)}/
                                {formatInt(line.topCompetitor.observations, isZh, copy.na)})
                              </span>
                            </>
                          ) : (
                            <span className="gm-roi-public-td-secondary">{copy.na}</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}

          <div className="gm-roi-public-sub-block">
            <h3 className="gm-roi-public-sub-title">{copy.subEnginesTitle}</h3>
            <EngineComparisonChart engines={summary.byEngine} isZh={isZh} copy={copy} />
            {summary.byEngine.length === 0 ? (
              <div className="gm-roi-public-empty">{copy.engineEmpty}</div>
            ) : (
              <div className="gm-roi-table-wrap">
                <table className="gm-roi-public-table">
                  <thead>
                    <tr>
                      <th>{copy.engineColName}</th>
                      <th className="gm-roi-public-num-col">{copy.engineColObs}</th>
                      <th className="gm-roi-public-num-col">{copy.engineColMention}</th>
                      <th className="gm-roi-public-num-col">{copy.engineColTop1}</th>
                      <th className="gm-roi-public-num-col">{copy.engineColOwned}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.byEngine.map((row) => {
                      const obs = Number.isFinite(row.observations)
                        ? Math.max(0, Math.round(row.observations))
                        : 0;
                      const mHits =
                        typeof row.mentionHits === 'number' && Number.isFinite(row.mentionHits)
                          ? Math.max(0, Math.round(row.mentionHits))
                          : Math.round(clamp(row.mentionRate, 0, 1) * obs);
                      const oHits =
                        typeof row.ownedCitationHits === 'number' &&
                        Number.isFinite(row.ownedCitationHits)
                          ? Math.max(0, Math.round(row.ownedCitationHits))
                          : Math.round(clamp(row.ownedCitationRate, 0, 1) * obs);
                      const t1Hits =
                        typeof row.top1Hits === 'number' && Number.isFinite(row.top1Hits)
                          ? Math.max(0, Math.round(row.top1Hits))
                          : typeof row.top1RatePct === 'number' && Number.isFinite(row.top1RatePct)
                            ? Math.round((clamp(row.top1RatePct, 0, 100) / 100) * obs)
                            : null;
                      return (
                        <tr key={row.engine}>
                          <td className="gm-roi-public-td-primary">
                            {resolveEngineLabel(row.engine, isZh)}
                          </td>
                          <td className="gm-num gm-roi-public-num-col">
                            {formatInt(obs, isZh, copy.na)}
                          </td>
                          <td className="gm-num gm-roi-public-num-col">
                            {formatPctRatio(row.mentionRate, copy.na)} (
                            {formatInt(mHits, isZh, copy.na)}/{formatInt(obs, isZh, copy.na)}){' '}
                            {renderDeltaPill(row.mentionRateDeltaPp, copy, { compact: true })}
                          </td>
                          <td className="gm-num gm-roi-public-num-col">
                            {typeof row.top1RatePct === 'number' &&
                            Number.isFinite(row.top1RatePct) &&
                            t1Hits !== null
                              ? `${formatPct100(row.top1RatePct, copy.na)} (${formatInt(t1Hits, isZh, copy.na)}/${formatInt(obs, isZh, copy.na)})`
                              : copy.na}
                          </td>
                          <td className="gm-num gm-roi-public-num-col">
                            {formatPctRatio(row.ownedCitationRate, copy.na)} (
                            {formatInt(oHits, isZh, copy.na)}/{formatInt(obs, isZh, copy.na)}){' '}
                            {renderDeltaPill(row.ownedCitationRateDeltaPp, copy, { compact: true })}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {improvements.length > 0 || gaps.length > 0 ? (
            <div className="gm-roi-public-sub-block" data-testid="public-roi-changes">
              <h3 className="gm-roi-public-sub-title">{copy.subChangesTitle}</h3>
              <div className="gm-roi-public-changes-grid">
                {improvements.length > 0 ? (
                  <div className="gm-roi-print-card gm-roi-public-change-col">
                    <h4 className="gm-roi-public-sub-col-title">{copy.gainsHeading}</h4>
                    <ul className="gm-roi-public-change-list">
                      {improvements.map((item, idx) => {
                        const metaParts: string[] = [];
                        if (item.previousMentionRate !== null && item.currentMentionRate !== null) {
                          metaParts.push(
                            `${formatPctRatio(item.previousMentionRate, copy.na)} → ${formatPctRatio(item.currentMentionRate, copy.na)}`,
                          );
                        }
                        if (
                          item.previousBestPosition !== null &&
                          item.currentBestPosition !== null &&
                          item.currentBestPosition < item.previousBestPosition
                        ) {
                          metaParts.push(
                            `#${formatInt(item.previousBestPosition, isZh, copy.na)} → #${formatInt(item.currentBestPosition, isZh, copy.na)}`,
                          );
                        }
                        if (item.publishedUrl) {
                          metaParts.push(formatCleanDisplayUrl(item.publishedUrl));
                        }
                        return (
                          <li
                            key={`${item.kind}-${idx}-${item.promptText}`}
                            className="gm-roi-public-change-item"
                          >
                            <div className="gm-roi-public-change-top">
                              <span className="gm-roi-public-change-prompt">{item.promptText}</span>
                              {item.kind === 'RETEST_CITED' ? (
                                <span className="gm-roi-public-delta gm-roi-public-delta--up">
                                  {copy.retestCitedBadge}
                                </span>
                              ) : item.mentionRateDeltaPp !== null &&
                                item.mentionRateDeltaPp > 0 ? (
                                renderDeltaPill(item.mentionRateDeltaPp, copy, { compact: true })
                              ) : (
                                <span className="gm-roi-public-delta gm-roi-public-delta--up">
                                  {copy.positionUpBadge}
                                </span>
                              )}
                            </div>
                            <div className="gm-num gm-roi-public-change-meta">
                              {metaParts.join(' · ') || copy.na}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ) : null}

                {gaps.length > 0 ? (
                  <div className="gm-roi-print-card gm-roi-public-change-col">
                    <h4 className="gm-roi-public-sub-col-title">{copy.gapsHeading}</h4>
                    <ul className="gm-roi-public-change-list">
                      {gaps.map((gap, idx) => (
                        <li key={`${idx}-${gap.promptText}`} className="gm-roi-public-change-item">
                          <div className="gm-roi-public-change-top">
                            <span className="gm-roi-public-change-prompt">{gap.promptText}</span>
                            <span className="gm-num gm-roi-public-delta gm-roi-public-delta--down">
                              {formatPctRatio(gap.mentionRate, copy.na)} (
                              {formatInt(gap.mentionHits, isZh, copy.na)}/
                              {formatInt(gap.observations, isZh, copy.na)})
                            </span>
                          </div>
                          {gap.topCompetitors.length > 0 || gap.topCitedDomains.length > 0 ? (
                            <div className="gm-roi-public-change-meta">
                              {gap.topCompetitors.length > 0 ? (
                                <>
                                  <span>{copy.competitorLabel}:</span>
                                  {gap.topCompetitors.map((comp) => (
                                    <span key={comp} className="gm-roi-public-comp-tag">
                                      {comp}
                                    </span>
                                  ))}
                                </>
                              ) : null}
                              {gap.topCitedDomains.length > 0 ? (
                                <>
                                  <span>{copy.topDomainsLabel}:</span>
                                  {gap.topCitedDomains.map((dom) => (
                                    <span key={dom.domain} className="gm-num gm-roi-public-dom-tag">
                                      {dom.domain} ({formatInt(dom.count, isZh, copy.na)})
                                    </span>
                                  ))}
                                </>
                              ) : null}
                            </div>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}
        </section>

        {/* Module 3: Work Delivered This Week */}
        <section
          className="gm-panel gm-roi-print-section gm-roi-print-table-section gm-roi-public-section"
          data-testid="public-roi-work"
        >
          <h2 className="gm-roi-public-section-title">{copy.sectionWorkTitle}</h2>

          <div className="gm-roi-public-sub-block">
            <h3 className="gm-roi-public-sub-title">{copy.subMonitoringTitle}</h3>
            <p className="gm-roi-public-status-line">{monitoringLine}</p>
          </div>

          {work ? (
            <div className="gm-roi-public-sub-block">
              <h3 className="gm-roi-public-sub-title">{copy.subContentTitle}</h3>
              {work.articles.length > 0 ? (
                <>
                  <div className="gm-roi-table-wrap">
                    <table className="gm-roi-public-table">
                      <thead>
                        <tr>
                          <th>{copy.articleColTitle}</th>
                          <th>{copy.articleColLine}</th>
                          <th className="gm-roi-public-num-col">{copy.articleColScore}</th>
                          <th>{copy.articleColStatus}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {work.articles.map((art, idx) => (
                          <tr key={`${art.createdAt}-${idx}-${art.title}`}>
                            <td className="gm-roi-public-td-primary gm-roi-public-td-wrap">
                              {art.title}
                            </td>
                            <td className="gm-roi-public-td-secondary">
                              {art.productLineName ?? copy.na}
                            </td>
                            <td className="gm-num gm-roi-public-num-col">
                              {formatInt(art.geoScore, isZh, copy.na)}
                            </td>
                            <td>
                              <StatusBadge
                                tone={articleStatusTone(art.status)}
                                label={copy.articleStatusLabels[art.status] ?? art.status}
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {work.articlesGenerated > work.articles.length ? (
                    <p className="gm-roi-public-table-footnote">
                      {isZh
                        ? `本周共生成 ${formatInt(work.articlesGenerated, true, copy.na)} 篇稿件，此处展示最近 ${formatInt(work.articles.length, true, copy.na)} 篇。`
                        : `${formatInt(work.articlesGenerated, false, copy.na)} articles generated in total; showing latest ${formatInt(work.articles.length, false, copy.na)}.`}
                    </p>
                  ) : null}
                </>
              ) : (
                <p className="gm-roi-public-status-line">{copy.articlesEmpty}</p>
              )}
            </div>
          ) : null}

          <div className="gm-roi-public-sub-block" data-testid="public-roi-distribution">
            <h3 className="gm-roi-public-sub-title">{copy.subDistributionTitle}</h3>
            {hasPublishOrRetest ? (
              <>
                <div className="gm-roi-public-mini-grid-3">
                  <div className="gm-roi-print-card gm-roi-public-mini-card">
                    <div className="gm-roi-public-mini-label">{copy.funnelPublished}</div>
                    <div className="gm-num gm-roi-public-mini-val">
                      {formatInt(summary.funnel.publishedTotal, isZh, copy.na)}
                    </div>
                    <div className="gm-num gm-roi-public-mini-sub">
                      {copy.funnelTierLabel}: {formatInt(summary.funnel.l1Count, isZh, copy.na)} /{' '}
                      {formatInt(summary.funnel.l2Count, isZh, copy.na)} /{' '}
                      {formatInt(summary.funnel.l3Count, isZh, copy.na)}
                    </div>
                  </div>
                  <div className="gm-roi-print-card gm-roi-public-mini-card">
                    <div className="gm-roi-public-mini-label">{copy.funnelCrawlOk}</div>
                    <div className="gm-num gm-roi-public-mini-val gm-roi-public-mini-val--lift">
                      {summary.funnel.crawlOkRate !== null
                        ? `${formatPctRatio(summary.funnel.crawlOkRate, copy.na)} (${formatInt(summary.funnel.crawlOkCount, isZh, copy.na)}/${formatInt(summary.funnel.crawlCheckedCount, isZh, copy.na)})`
                        : copy.na}
                    </div>
                  </div>
                  {summary.funnel.indexNowAttemptedCount > 0 &&
                  summary.funnel.indexNowRate !== null ? (
                    <div className="gm-roi-print-card gm-roi-public-mini-card">
                      <div className="gm-roi-public-mini-label">{copy.funnelIndexNow}</div>
                      <div className="gm-num gm-roi-public-mini-val">
                        {formatPctRatio(summary.funnel.indexNowRate, copy.na)} (
                        {formatInt(summary.funnel.indexNowSuccessCount, isZh, copy.na)}/
                        {formatInt(summary.funnel.indexNowAttemptedCount, isZh, copy.na)})
                      </div>
                    </div>
                  ) : null}
                </div>

                {summary.channelRanking.length > 0 ? (
                  <div className="gm-roi-table-wrap" data-testid="public-roi-channels">
                    <table className="gm-roi-public-table">
                      <thead>
                        <tr>
                          <th>{copy.channelColName}</th>
                          <th className="gm-roi-public-num-col">{copy.channelColPublished}</th>
                          <th className="gm-roi-public-num-col">{copy.channelColRetested}</th>
                          <th className="gm-roi-public-num-col">{copy.channelColHits}</th>
                          <th className="gm-roi-public-num-col">{copy.channelColDelta}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {summary.channelRanking.map((ch) => (
                          <tr key={`${ch.channel}-${ch.mode ?? 'none'}`}>
                            <td className="gm-roi-public-td-primary gm-roi-public-td-wrap">
                              {ch.channel}
                            </td>
                            <td className="gm-num gm-roi-public-num-col">
                              {formatInt(ch.publishedCount, isZh, copy.na)}
                            </td>
                            <td className="gm-num gm-roi-public-num-col">
                              {formatInt(ch.completedRetestCount, isZh, copy.na)}
                            </td>
                            <td className="gm-num gm-roi-public-num-col">
                              {formatInt(ch.citationHitCount, isZh, copy.na)}
                            </td>
                            <td className="gm-num gm-roi-public-num-col">
                              {typeof ch.avgMentionRateDelta === 'number' &&
                              Number.isFinite(ch.avgMentionRateDelta) ? (
                                renderDeltaPill(ch.avgMentionRateDelta * 100, copy, {
                                  compact: true,
                                })
                              ) : (
                                <span className="gm-roi-public-td-secondary">{copy.na}</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : null}

                {retestHits.length > 0 ? (
                  <div className="gm-roi-table-wrap" data-testid="public-roi-retests">
                    <table className="gm-roi-public-table">
                      <thead>
                        <tr>
                          <th>{copy.retestColArticle}</th>
                          <th>{copy.retestColLink}</th>
                          <th className="gm-roi-public-num-col">{copy.retestColMilestone}</th>
                          <th className="gm-roi-public-num-col">{copy.retestColDelta}</th>
                          <th>{copy.retestColStatus}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {retestHits.map((hit, idx) => {
                          const primary = hit.articleTitle
                            ? `${hit.articleTitle} (${hit.channel})`
                            : hit.channel;
                          const beforeAfter =
                            hit.beforeMentionRate !== null && hit.afterMentionRate !== null
                              ? `${formatPctRatio(hit.beforeMentionRate, copy.na)} → ${formatPctRatio(hit.afterMentionRate, copy.na)}`
                              : hit.afterMentionRate !== null
                                ? formatPctRatio(hit.afterMentionRate, copy.na)
                                : copy.na;
                          return (
                            <tr key={`${hit.publishedUrl}-${hit.milestoneDay}-${idx}`}>
                              <td className="gm-roi-public-td-primary gm-roi-public-td-wrap">
                                {primary}
                              </td>
                              <td className="gm-mono gm-roi-public-td-mono">
                                {formatCleanDisplayUrl(hit.publishedUrl)}
                              </td>
                              <td className="gm-num gm-roi-public-num-col">
                                {isZh ? `T+${hit.milestoneDay}` : `D+${hit.milestoneDay}`}
                              </td>
                              <td className="gm-num gm-roi-public-num-col">
                                {beforeAfter}{' '}
                                {renderDeltaPill(hit.mentionRateDeltaPp, copy, { compact: true })}
                              </td>
                              <td>
                                <StatusBadge
                                  tone={hit.citationHit ? 'success' : 'neutral'}
                                  label={
                                    hit.citationHit ? copy.retestStatusHit : copy.retestStatusMiss
                                  }
                                />
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                ) : null}
              </>
            ) : (
              <p
                className="gm-roi-public-status-line"
                data-testid="public-roi-distribution-collapsed"
              >
                {collapsedDistributionMsg}
              </p>
            )}
          </div>
        </section>

        {/* Module 4: Next Week Priority Actions (Top 3) */}
        {nextActions.length > 0 ? (
          <section
            className="gm-panel gm-roi-print-section gm-roi-print-keep gm-roi-public-section"
            data-testid="public-roi-actions"
          >
            <h2 className="gm-roi-public-section-title">{copy.sectionActionsTitle}</h2>
            <ol className="gm-roi-public-action-list">
              {nextActions.slice(0, 3).map((action) => (
                <li
                  key={`${action.priority}-${action.code}`}
                  className="gm-roi-print-card gm-roi-public-action-item"
                >
                  <span className="gm-num gm-roi-public-action-index">{action.priority}</span>
                  <div className="gm-roi-public-action-body">
                    <div className="gm-roi-public-action-title">{action.title}</div>
                    <div className="gm-roi-public-action-detail">{action.detail}</div>
                  </div>
                </li>
              ))}
            </ol>
          </section>
        ) : null}

        {/* Footer */}
        <footer className="gm-roi-public-footer" data-testid="public-roi-footer">
          {lowSampleNote ? (
            <div data-testid="public-roi-low-sample-hint" className="gm-roi-public-low-sample">
              {lowSampleNote}
            </div>
          ) : null}
          <div className="gm-roi-public-footer-row">
            <span>{orgLabel ? orgLabel : `${data.brandName} · ${copy.poweredBy}`}</span>
            <span>{copy.footerReadOnly}</span>
          </div>
        </footer>
      </>
    );
  };

  return (
    <ConfigProvider
      locale={isZh ? zhCN : enUS}
      theme={getGmAntdTheme('dark')}
      button={{ autoInsertSpace: false }}
    >
      <App>
        <main
          className="gm-public-roi-report gm-roi-public-page"
          data-testid="public-roi-report-page"
          data-theme="dark"
        >
          <div className="gm-roi-public-inner">
            {loading ? (
              <section
                className="gm-panel gm-roi-public-loading"
                aria-busy="true"
                data-testid="public-roi-report-loading"
              >
                <Skeleton active title={{ width: '44%' }} paragraph={{ rows: 2 }} />
                <Skeleton active title={{ width: '30%' }} paragraph={{ rows: 4 }} />
                <Skeleton active title={{ width: '36%' }} paragraph={{ rows: 5 }} />
              </section>
            ) : loadError || !report ? (
              <section
                className="gm-panel gm-roi-public-error"
                data-testid="public-roi-report-error"
              >
                <div className="gm-roi-public-eyebrow">Weekly GEO Report</div>

                {loadError === 'not_found' ? (
                  <>
                    <h1 className="gm-roi-public-error-title">Report Link Unavailable</h1>
                    <p className="gm-roi-public-error-copy">
                      This GEO report link is invalid, expired, or has been revoked. Please contact
                      the report owner to request a new share link.
                    </p>
                  </>
                ) : loadError === 'rate_limited' ? (
                  <>
                    <h1 className="gm-roi-public-error-title">Too Many Requests</h1>
                    <p className="gm-roi-public-error-copy">
                      We received too many requests in a short period. Please wait a moment and try
                      reloading this report.
                    </p>
                    <Button
                      type="primary"
                      data-testid="public-roi-retry-btn"
                      onClick={() => setReloadNonce((n) => n + 1)}
                      className="gm-roi-public-retry-btn"
                    >
                      Retry
                    </Button>
                  </>
                ) : (
                  <>
                    <h1 className="gm-roi-public-error-title">Unable to Load Report</h1>
                    <p className="gm-roi-public-error-copy">
                      We encountered a temporary issue while loading this report. Please check your
                      network connection and try again.
                    </p>
                    <Button
                      type="primary"
                      data-testid="public-roi-retry-btn"
                      onClick={() => setReloadNonce((n) => n + 1)}
                      className="gm-roi-public-retry-btn"
                    >
                      Retry
                    </Button>
                  </>
                )}
              </section>
            ) : (
              renderReportBody(report)
            )}
          </div>
        </main>
      </App>
    </ConfigProvider>
  );
}
