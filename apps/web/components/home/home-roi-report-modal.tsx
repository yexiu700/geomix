'use client';

import {
  SUPPORTED_LOCALES,
  SUPPORTED_LOCALE_CODES,
  UX_GLOSSARY_TOOLTIPS,
  UX_TERMS,
  formatShanghaiDateTime,
  type GeoMarket,
  type GeoRoiReportRecordDto,
  type SupportedLocale,
} from '@geomix/shared';
import { Alert, Button, Input, Modal } from 'antd';
import type { JSX } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GatewayApiError } from '../../lib/envelope';
import {
  buildDefaultRoiPeriod,
  buildRoiPeriodPreset,
  createGeoRoiReport,
  createGeoRoiReportShare,
  exportGeoRoiReportHtml,
  fetchGeoRoiReports,
  formatUtcCalendarDate,
  printStandaloneReportHtml,
  readCachedRoiReportShares,
  removeCachedRoiReportShare,
  resolveShareAbsoluteUrl,
  revokeGeoRoiReportShare,
  saveCachedRoiReportShare,
  type GeoRoiReportShareCreatedDto,
  type RoiPeriodPreset,
} from '../../lib/reports';
import { copyTextToClipboard } from '../../lib/studio';
import { invalidateFreshness } from '../../lib/tab-freshness';
import { hasOpenFloatingOverlay, triggerBlobDownload } from '../../lib/ux-foundation';
import { isSafeHttpUrl } from '../../lib/visibility';
import { useUxFeedback } from '../crud/ux-feedback';
import { SignalError, SignalSkeleton } from '../geo/primitives';
import { EmptyState, Explain, StatusBadge, type StatusTone } from '../ui';

export type HomeRoiReportModalProps = {
  open: boolean;
  brandId: string;
  brandName: string;
  market: GeoMarket;
  readOnly: boolean;
  onClose: () => void;
};

const REPORT_LOCALE_OPTIONS: ReadonlyArray<{ value: SupportedLocale; label: string }> =
  SUPPORTED_LOCALE_CODES.map((code) => {
    const info = SUPPORTED_LOCALES[code];
    return {
      value: code,
      label:
        code === 'zh-CN'
          ? '中文报告（zh-CN）'
          : code === 'en-US'
            ? 'English Report（en-US）'
            : `${info.labelZh} / ${info.nativeLabel}（${code}）`,
    };
  });

const PERIOD_PRESETS: ReadonlyArray<{ key: RoiPeriodPreset; label: string }> = [
  { key: 'last7', label: '近 7 天' },
  { key: 'prevWeek', label: '上自然周' },
  { key: 'last14', label: '近 14 天' },
  { key: 'last30', label: '近 30 天' },
];

function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  return (err as { name?: string }).name === 'AbortError';
}

function formatErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof GatewayApiError && err.message.trim()) return err.message.trim();
  if (err instanceof Error && err.message.trim()) return err.message.trim();
  return fallback;
}

function formatRatioPct(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  const clamped = Math.min(1, Math.max(0, value));
  return `${(clamped * 100).toFixed(1)}%`;
}

function formatPct100(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  const clamped = Math.min(100, Math.max(0, value));
  return `${clamped.toFixed(1)}%`;
}

function formatSafeCount(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return String(Math.max(0, Math.round(value)));
}

function resolveDeltaBadge(deltaPp: number | null | undefined): {
  tone: StatusTone;
  label: string;
} {
  if (typeof deltaPp !== 'number' || !Number.isFinite(deltaPp)) {
    return { tone: 'neutral', label: '首周基准' };
  }
  const rounded = Math.round(Math.min(100, Math.max(-100, deltaPp)) * 10) / 10;
  const sign = rounded > 0 ? '+' : '';
  const tone: StatusTone = rounded > 0 ? 'success' : rounded < 0 ? 'danger' : 'neutral';
  return { tone, label: `较上周 ${sign}${rounded.toFixed(1)} pp` };
}

export function HomeRoiReportModal({
  open,
  brandId,
  brandName,
  market,
  readOnly,
  onClose,
}: HomeRoiReportModalProps): JSX.Element {
  const feedback = useUxFeedback();
  const defaultPeriod = useMemo(() => buildDefaultRoiPeriod(), []);
  const defaultLocale: SupportedLocale = market === 'GLOBAL' ? 'en-US' : 'zh-CN';

  const [activePreset, setActivePreset] = useState<RoiPeriodPreset | null>('last7');
  const [periodStart, setPeriodStart] = useState(defaultPeriod.periodStart);
  const [periodEnd, setPeriodEnd] = useState(defaultPeriod.periodEnd);
  const [locale, setLocale] = useState<SupportedLocale>(defaultLocale);
  const [whiteLabelOrg, setWhiteLabelOrg] = useState('');
  const [title, setTitle] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const [reports, setReports] = useState<GeoRoiReportRecordDto[]>([]);
  const [selectedReportId, setSelectedReportId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [generating, setGenerating] = useState(false);
  const [exportingKey, setExportingKey] = useState<string | null>(null);
  const [sharingReportId, setSharingReportId] = useState<string | null>(null);
  const [revokingReportId, setRevokingReportId] = useState<string | null>(null);
  const [cachedShares, setCachedShares] = useState<Record<string, GeoRoiReportShareCreatedDto>>(
    () => readCachedRoiReportShares(),
  );

  const seqRef = useRef(0);
  const openRef = useRef(open);
  openRef.current = open;
  const listCtrlRef = useRef<AbortController | null>(null);

  // Sync default locale and reset state when brandId / market changes
  useEffect(() => {
    seqRef.current += 1;
    listCtrlRef.current?.abort();
    const nextPeriod = buildDefaultRoiPeriod();
    setActivePreset('last7');
    setPeriodStart(nextPeriod.periodStart);
    setPeriodEnd(nextPeriod.periodEnd);
    setLocale(market === 'GLOBAL' ? 'en-US' : 'zh-CN');
    setWhiteLabelOrg('');
    setTitle('');
    setFormError(null);
    setReports([]);
    setSelectedReportId(null);
    setLoading(false);
    setLoadError(null);
    setGenerating(false);
    setExportingKey(null);
    setSharingReportId(null);
    setRevokingReportId(null);
    setCachedShares(readCachedRoiReportShares());
  }, [brandId, market]);

  const loadReports = useCallback(async () => {
    listCtrlRef.current?.abort();
    const ctrl = new AbortController();
    listCtrlRef.current = ctrl;
    const seq = seqRef.current;

    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetchGeoRoiReports(brandId, { market, limit: 20 }, { signal: ctrl.signal });
      if (ctrl.signal.aborted || seq !== seqRef.current) return;
      setReports(res.items);
      const hydrated = readCachedRoiReportShares();
      for (const item of res.items) {
        const cached = hydrated[item.id];
        if (!cached) continue;
        const mismatchExpiry =
          Boolean(item.shareExpiresAt) &&
          Boolean(cached.expiresAt) &&
          item.shareExpiresAt !== cached.expiresAt;
        if (!item.shareActive || mismatchExpiry) {
          delete hydrated[item.id];
          removeCachedRoiReportShare(item.id);
        }
      }
      setCachedShares(hydrated);
      setSelectedReportId((prev) => {
        if (prev && res.items.some((r) => r.id === prev)) return prev;
        return res.items[0]?.id ?? null;
      });
    } catch (err) {
      if (ctrl.signal.aborted || isAbortError(err) || seq !== seqRef.current) return;
      setLoadError(formatErrorMessage(err, '加载已生成周报失败'));
    } finally {
      if (!ctrl.signal.aborted && seq === seqRef.current) {
        setLoading(false);
      }
    }
  }, [brandId, market]);

  useEffect(() => {
    if (!open) {
      seqRef.current += 1;
      listCtrlRef.current?.abort();
      setGenerating(false);
      setSharingReportId(null);
      setRevokingReportId(null);
      setExportingKey(null);
      setLoading(false);
      setFormError(null);
      return;
    }
    setCachedShares(readCachedRoiReportShares());
    void loadReports();
    return () => {
      listCtrlRef.current?.abort();
    };
  }, [open, loadReports]);

  const selectedReport = useMemo(
    () => reports.find((item) => item.id === selectedReportId) ?? reports[0] ?? null,
    [reports, selectedReportId],
  );

  const handleSelectPreset = (preset: RoiPeriodPreset) => {
    const next = buildRoiPeriodPreset(preset);
    setActivePreset(preset);
    setPeriodStart(next.periodStart);
    setPeriodEnd(next.periodEnd);
    setFormError(null);
  };

  const handleGenerate = async () => {
    if (readOnly || generating) return;
    if (!periodStart || !periodEnd) {
      setFormError('请选择完整的起止统计日期');
      return;
    }
    if (periodStart > periodEnd) {
      setFormError('开始日期不能晚于结束日期');
      return;
    }

    const trimmedOrg = whiteLabelOrg.trim();
    const trimmedTitle = title.trim();
    if (trimmedOrg.length > 80) {
      setFormError('报告署名最多 80 字符');
      return;
    }
    if (trimmedTitle.length > 120) {
      setFormError('报告标题最多 120 字符');
      return;
    }

    setFormError(null);
    setGenerating(true);
    const seq = seqRef.current;
    try {
      const created = await createGeoRoiReport(brandId, {
        market,
        periodStart,
        periodEnd,
        locale,
        ...(trimmedTitle ? { title: trimmedTitle } : {}),
        ...(trimmedOrg ? { whiteLabelOrg: trimmedOrg } : {}),
      });
      if (seq !== seqRef.current) return;
      setReports((prev) => [created, ...prev.filter((item) => item.id !== created.id)]);
      setSelectedReportId(created.id);
      setTitle('');
      invalidateFreshness('roi-reports');
      feedback.notifySuccess('GEO 周报已生成');
    } catch (err) {
      if (seq !== seqRef.current) return;
      const msg = formatErrorMessage(err, '生成 GEO 周报失败');
      setFormError(msg);
      feedback.notifyError(msg);
    } finally {
      if (seq === seqRef.current) {
        setGenerating(false);
      }
    }
  };

  const handleDownloadHtml = async (report: GeoRoiReportRecordDto) => {
    if (exportingKey) return;
    const key = `dl:${report.id}`;
    const seq = seqRef.current;
    setExportingKey(key);
    try {
      const file = await exportGeoRoiReportHtml(report.id);
      if (seq !== seqRef.current || !openRef.current) return;
      const ok = triggerBlobDownload({
        filename: file.filename,
        mime: file.mime,
        body: file.blob,
      });
      if (ok) {
        feedback.notifySuccess(`已下载独立 HTML 报告：${file.filename}`);
      } else {
        feedback.notifyWarning('浏览器未允许自动下载，请稍后重试');
      }
    } catch (err) {
      if (seq !== seqRef.current || !openRef.current) return;
      feedback.notifyError(formatErrorMessage(err, '导出独立 HTML 报告失败'));
    } finally {
      if (seq === seqRef.current) {
        setExportingKey((curr) => (curr === key ? null : curr));
      }
    }
  };

  const handlePrintPdf = async (report: GeoRoiReportRecordDto) => {
    if (exportingKey) return;
    const key = `print:${report.id}`;
    const seq = seqRef.current;
    setExportingKey(key);
    try {
      const file = await exportGeoRoiReportHtml(report.id);
      if (seq !== seqRef.current || !openRef.current) return;
      const ok = printStandaloneReportHtml(file.html);
      if (ok) {
        feedback.notifySuccess('已打开打印预览，可在弹窗中选择「另存为 PDF」');
      } else {
        feedback.notifyWarning('打印窗口被浏览器拦截，请先下载 HTML 文件后使用浏览器打印保存 PDF');
      }
    } catch (err) {
      if (seq !== seqRef.current || !openRef.current) return;
      feedback.notifyError(formatErrorMessage(err, '加载打印视图失败'));
    } finally {
      if (seq === seqRef.current) {
        setExportingKey((curr) => (curr === key ? null : curr));
      }
    }
  };

  const handleCreateShare = async (report: GeoRoiReportRecordDto) => {
    if (readOnly || sharingReportId) return;
    setSharingReportId(report.id);
    const seq = seqRef.current;
    try {
      const share = await createGeoRoiReportShare(report.id, { ttlDays: 30 });
      if (seq !== seqRef.current || !openRef.current) return;
      saveCachedRoiReportShare(share);
      setCachedShares((prev) => ({ ...prev, [report.id]: share }));
      setReports((prev) =>
        prev.map((item) =>
          item.id === report.id
            ? { ...item, shareActive: true, shareExpiresAt: share.expiresAt }
            : item,
        ),
      );
      invalidateFreshness('roi-reports');
      const resolvedUrl = resolveShareAbsoluteUrl(share);
      const copied = await copyTextToClipboard(resolvedUrl);
      if (seq !== seqRef.current || !openRef.current) return;
      if (copied) {
        feedback.notifySuccess('已生成对外分享链接并复制到剪贴板（有效期 30 天）');
      } else {
        feedback.notifySuccess('已生成对外分享链接，请点击下方按钮复制或打开');
      }
    } catch (err) {
      if (seq !== seqRef.current || !openRef.current) return;
      feedback.notifyError(formatErrorMessage(err, '生成分享链接失败'));
    } finally {
      if (seq === seqRef.current) {
        setSharingReportId(null);
      }
    }
  };

  const handleCopyCachedShare = async (share: GeoRoiReportShareCreatedDto) => {
    const resolvedUrl = resolveShareAbsoluteUrl(share);
    const ok = await copyTextToClipboard(resolvedUrl);
    if (ok) {
      feedback.notifySuccess('分享链接已复制到剪贴板');
    } else {
      feedback.notifyWarning('复制失败，请手动选中链接文本复制');
    }
  };

  const handleRevokeShare = (report: GeoRoiReportRecordDto) => {
    if (readOnly || revokingReportId) return;
    feedback.confirm({
      title: '确认撤销该报告的公开分享链接？',
      content: '撤销后，原分享链接将立即失效并返回 404，已发送给外部客户或团队的链接无法再访问。',
      okText: '确认撤销',
      okButtonProps: { danger: true },
      onOk: async () => {
        setRevokingReportId(report.id);
        const seq = seqRef.current;
        try {
          await revokeGeoRoiReportShare(report.id);
          if (seq !== seqRef.current) return;
          removeCachedRoiReportShare(report.id);
          setCachedShares((prev) => {
            const next = { ...prev };
            delete next[report.id];
            return next;
          });
          setReports((prev) =>
            prev.map((item) =>
              item.id === report.id ? { ...item, shareActive: false, shareExpiresAt: null } : item,
            ),
          );
          invalidateFreshness('roi-reports');
          feedback.notifySuccess('分享链接已撤销失效');
        } catch (err) {
          if (seq !== seqRef.current) return;
          feedback.notifyError(formatErrorMessage(err, '撤销分享链接失败'));
        } finally {
          if (seq === seqRef.current) {
            setRevokingReportId(null);
          }
        }
      },
    });
  };

  const bodyRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const ownWrap = bodyRef.current?.closest('.ant-modal-wrap') ?? undefined;
      if (hasOpenFloatingOverlay(ownWrap)) return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const selectedShare = selectedReport ? (cachedShares[selectedReport.id] ?? null) : null;
  const selectedShareUrl = selectedShare ? resolveShareAbsoluteUrl(selectedShare) : null;

  const selectedPreview = useMemo(() => {
    if (!selectedReport) return null;
    const ov = selectedReport.summary.overview;
    const prev = selectedReport.summary.previousPeriod;
    const ownedShare = selectedReport.summary.ownedCitationShare;
    const work = selectedReport.summary.workSummary;

    const totalObs =
      typeof ov.totalObservations === 'number' && Number.isFinite(ov.totalObservations)
        ? Math.max(0, Math.round(ov.totalObservations))
        : null;
    const mentionHits =
      typeof ov.mentionHits === 'number' && Number.isFinite(ov.mentionHits)
        ? Math.max(0, Math.round(ov.mentionHits))
        : null;
    const ownedHits =
      typeof ov.ownedCitationHits === 'number' && Number.isFinite(ov.ownedCitationHits)
        ? Math.max(0, Math.round(ov.ownedCitationHits))
        : null;
    const top1Hits =
      typeof ov.top1Hits === 'number' && Number.isFinite(ov.top1Hits)
        ? Math.max(0, Math.round(ov.top1Hits))
        : typeof ov.top1RatePct === 'number' &&
            Number.isFinite(ov.top1RatePct) &&
            totalObs !== null &&
            totalObs > 0
          ? Math.round((Math.min(100, Math.max(0, ov.top1RatePct)) / 100) * totalObs)
          : null;

    const publishedTotal = work
      ? work.publishedArticles
      : selectedReport.summary.funnel.publishedTotal;
    const retestHits = work
      ? work.retestNewCitationHits
      : selectedReport.summary.channelRanking.reduce(
          (acc, ch) =>
            acc +
            (typeof ch.citationHitCount === 'number' && Number.isFinite(ch.citationHitCount)
              ? Math.max(0, Math.round(ch.citationHitCount))
              : 0),
          0,
        );

    return {
      ov,
      prev,
      ownedShare,
      work,
      totalObs,
      mentionHits,
      ownedHits,
      top1Hits,
      publishedTotal,
      retestHits,
      mentionDelta: resolveDeltaBadge(prev?.mentionRateDeltaPp),
      top1Delta: resolveDeltaBadge(prev?.top1RateDeltaPp),
      ownedDelta: resolveDeltaBadge(prev?.ownedCitationRateDeltaPp),
    };
  }, [selectedReport]);

  return (
    <Modal
      open={open}
      onCancel={onClose}
      keyboard
      footer={null}
      destroyOnHidden
      width="min(860px, calc(100vw - 32px))"
      styles={{ body: { overflowX: 'hidden', maxHeight: '72vh', overflowY: 'auto' } }}
      title={
        <div className="gm-roi-modal-title">
          <span>GEO 周报</span>
          <span className="gm-home-chip">
            {brandName} · {market === 'GLOBAL' ? '海外' : '国内'}
          </span>
        </div>
      }
    >
      <div ref={bodyRef} className="gm-roi-modal-body" data-testid="home-roi-report-modal">
        {/* 1. Create New Weekly Report Form */}
        <section className="gm-roi-card" data-testid="roi-report-create-form">
          <div className="gm-roi-card-head">
            <strong className="gm-roi-section-title">新建周报</strong>
            <Explain
              text="默认统计近 7 天核心大盘、较上周变化、产线与引擎拆解及本周工作产出，支持一键导出暗黑版 HTML 与对外分享。"
              label="新建周报说明"
            />
          </div>

          <div className="gm-roi-preset-bar" role="group" aria-label="周期快捷选项">
            {PERIOD_PRESETS.map((preset) => (
              <Button
                key={preset.key}
                size="small"
                autoInsertSpace={false}
                data-testid={`roi-report-preset-${preset.key}`}
                className={activePreset === preset.key ? 'gm-roi-preset-btn--active' : undefined}
                disabled={readOnly || generating}
                onClick={() => handleSelectPreset(preset.key)}
              >
                {preset.label}
              </Button>
            ))}
          </div>

          <div className="gm-roi-grid-3">
            <label className="gm-roi-field">
              <span className="gm-roi-field-label">统计开始日期</span>
              <input
                type="date"
                aria-label="统计开始日期"
                data-testid="roi-report-period-start"
                className="gm-roi-date-input"
                value={periodStart}
                onChange={(e) => {
                  setActivePreset(null);
                  setPeriodStart(e.target.value);
                }}
                disabled={readOnly || generating}
              />
            </label>

            <label className="gm-roi-field">
              <span className="gm-roi-field-label">统计结束日期</span>
              <input
                type="date"
                aria-label="统计结束日期"
                data-testid="roi-report-period-end"
                className="gm-roi-date-input"
                value={periodEnd}
                onChange={(e) => {
                  setActivePreset(null);
                  setPeriodEnd(e.target.value);
                }}
                disabled={readOnly || generating}
              />
            </label>

            <label className="gm-roi-field">
              <span className="gm-roi-field-label">报告语言</span>
              <select
                aria-label="报告语言"
                data-testid="roi-report-locale"
                className="gm-select gm-roi-select"
                value={locale}
                onChange={(e) => setLocale(e.target.value as SupportedLocale)}
                disabled={readOnly || generating}
              >
                {REPORT_LOCALE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="gm-roi-grid-2">
            <div className="gm-roi-field">
              <span className="gm-roi-field-label">
                {UX_TERMS.reportAttribution}（选填）{' '}
                <Explain text={UX_GLOSSARY_TOOLTIPS.reportAttribution} label="报告署名说明" />
              </span>
              <Input
                aria-label={UX_TERMS.reportAttribution}
                data-testid="roi-report-whitelabel"
                maxLength={80}
                placeholder="例如：Acme Growth Agency（留空则展示 GeoMix）"
                value={whiteLabelOrg}
                onChange={(e) => setWhiteLabelOrg(e.target.value)}
                disabled={readOnly || generating}
              />
            </div>

            <div className="gm-roi-field">
              <span className="gm-roi-field-label">自定义报告标题（选填）</span>
              <Input
                aria-label="自定义报告标题"
                data-testid="roi-report-title"
                maxLength={120}
                placeholder="留空则按品牌、语言与周期自动命名（默认 GEO 周报）"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                disabled={readOnly || generating}
              />
            </div>
          </div>

          {formError ? (
            <Alert type="error" showIcon message={formError} data-testid="roi-report-form-error" />
          ) : null}

          <div className="gm-roi-card-foot">
            <Explain
              text={
                readOnly
                  ? '当前为只读状态，仅可浏览或下载已有报告。'
                  : '生成后将冻结当期汇总快照与上一同等周期环比，不额外消耗模型额度。'
              }
              label="周报说明"
            />
            <Button
              type="primary"
              autoInsertSpace={false}
              data-testid="roi-report-generate-btn"
              loading={generating}
              disabled={readOnly || generating}
              onClick={() => void handleGenerate()}
            >
              生成报告
            </Button>
          </div>
        </section>

        {/* 2. Saved Reports History & Selected Preview */}
        <section className="gm-roi-section" aria-label="历史周报">
          <div className="gm-roi-card-head">
            <strong className="gm-roi-section-title">历史报告（{reports.length}）</strong>
            <Button
              size="small"
              autoInsertSpace={false}
              onClick={() => void loadReports()}
              loading={loading}
            >
              刷新列表
            </Button>
          </div>

          {loadError ? (
            <SignalError message={loadError} onRetry={() => void loadReports()} />
          ) : loading && reports.length === 0 ? (
            <SignalSkeleton variant="row" rows={3} />
          ) : reports.length === 0 ? (
            <EmptyState
              size="compact"
              title="暂无已生成的 GEO 周报"
              description="选择统计周期与报告语言，点击上方「生成报告」即可创建首份周度汇报。"
            />
          ) : (
            <>
              {/* Report selector list */}
              <div className="gm-roi-list" data-testid="roi-report-list">
                {reports.map((report) => {
                  const isSelected = selectedReport?.id === report.id;
                  const delta = resolveDeltaBadge(
                    report.summary.previousPeriod?.mentionRateDeltaPp,
                  );
                  return (
                    <div
                      key={report.id}
                      data-testid={`roi-report-item-${report.id}`}
                      onClick={() => setSelectedReportId(report.id)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedReportId(report.id);
                        }
                      }}
                      className={`gm-roi-item${isSelected ? ' gm-roi-item--selected' : ''}`}
                    >
                      <div className="gm-roi-item-main">
                        <div className="gm-roi-item-top">
                          <span className="gm-roi-item-title">{report.title}</span>
                          <span className="gm-home-chip">{report.locale}</span>
                          {report.whiteLabelOrg ? (
                            <span className="gm-home-chip">署名：{report.whiteLabelOrg}</span>
                          ) : null}
                          {report.shareActive ? (
                            <StatusBadge tone="success" label="已开启分享" />
                          ) : null}
                        </div>
                        <div className="gm-roi-item-meta">
                          <span className="gm-num">
                            周期：{formatUtcCalendarDate(report.periodStart)} ~{' '}
                            {formatUtcCalendarDate(report.periodEnd)}
                          </span>
                          <span className="gm-num">
                            生成于：{formatShanghaiDateTime(report.createdAt)}
                          </span>
                        </div>
                      </div>

                      <div className="gm-roi-item-right">
                        <span className="gm-num gm-roi-item-rate">
                          提及率 {formatRatioPct(report.summary.overview.mentionRate)} (
                          {formatSafeCount(report.summary.overview.mentionHits)}/
                          {formatSafeCount(report.summary.overview.totalObservations)})
                        </span>
                        <StatusBadge tone={delta.tone} label={delta.label} />
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Selected report 4-KPI weekly preview & actions */}
              {selectedReport && selectedPreview ? (
                <div className="gm-roi-detail-card" data-testid="roi-report-detail-card">
                  <div className="gm-roi-card-head">
                    <div className="gm-roi-detail-heading">
                      <div className="gm-roi-detail-title">{selectedReport.title}</div>
                      <div className="gm-num gm-roi-detail-sub">
                        统计周期：{formatUtcCalendarDate(selectedReport.periodStart)} 至{' '}
                        {formatUtcCalendarDate(selectedReport.periodEnd)} · 语言：
                        {selectedReport.locale}
                      </div>
                      {selectedReport.summary.overview.hasSimulatedObservations ? (
                        <StatusBadge
                          tone="warning"
                          data-testid="roi-simulated-badge"
                          label="含模拟采集数据"
                        />
                      ) : null}
                    </div>

                    <div className="gm-roi-detail-actions">
                      <Button
                        size="small"
                        autoInsertSpace={false}
                        data-testid="roi-report-download-html-btn"
                        loading={exportingKey === `dl:${selectedReport.id}`}
                        disabled={Boolean(exportingKey)}
                        onClick={() => void handleDownloadHtml(selectedReport)}
                      >
                        下载 HTML
                      </Button>
                      <Button
                        size="small"
                        autoInsertSpace={false}
                        data-testid="roi-report-print-pdf-btn"
                        loading={exportingKey === `print:${selectedReport.id}`}
                        disabled={Boolean(exportingKey)}
                        onClick={() => void handlePrintPdf(selectedReport)}
                      >
                        保存 PDF
                      </Button>
                      <Button
                        size="small"
                        autoInsertSpace={false}
                        data-testid="roi-report-share-btn"
                        loading={sharingReportId === selectedReport.id}
                        disabled={readOnly || Boolean(sharingReportId) || Boolean(revokingReportId)}
                        onClick={() => void handleCreateShare(selectedReport)}
                      >
                        {selectedReport.shareActive ? '重签链接' : '分享链接'}
                      </Button>
                      {selectedReport.shareActive ? (
                        <Button
                          size="small"
                          danger
                          autoInsertSpace={false}
                          data-testid="roi-report-revoke-share-btn"
                          loading={revokingReportId === selectedReport.id}
                          disabled={
                            readOnly || Boolean(sharingReportId) || Boolean(revokingReportId)
                          }
                          onClick={() => handleRevokeShare(selectedReport)}
                        >
                          撤销分享
                        </Button>
                      ) : null}
                    </div>
                  </div>

                  {/* Weekly 4 KPI tiles (zero points, zero Wilson/MRR/Near-Miss Tier) */}
                  <div className="gm-roi-kpi-grid">
                    <div className="gm-roi-kpi-tile">
                      <div className="gm-roi-kpi-label">AI 提及率</div>
                      <div className="gm-num gm-roi-kpi-value gm-roi-kpi-value--accent">
                        {formatRatioPct(selectedPreview.ov.mentionRate)}
                      </div>
                      <div className="gm-num gm-roi-kpi-sub">
                        {formatSafeCount(selectedPreview.mentionHits)}/
                        {formatSafeCount(selectedPreview.totalObs)} 观测
                      </div>
                      <div className="gm-roi-kpi-badge">
                        <StatusBadge
                          tone={selectedPreview.mentionDelta.tone}
                          label={selectedPreview.mentionDelta.label}
                        />
                      </div>
                    </div>

                    <div className="gm-roi-kpi-tile" data-testid="roi-report-kpi-top1">
                      <div className="gm-roi-kpi-label">Top-1 首推率</div>
                      <div className="gm-num gm-roi-kpi-value">
                        {selectedPreview.totalObs !== null &&
                        selectedPreview.totalObs > 0 &&
                        typeof selectedPreview.ov.top1RatePct === 'number'
                          ? formatPct100(selectedPreview.ov.top1RatePct)
                          : '—'}
                      </div>
                      <div className="gm-num gm-roi-kpi-sub">
                        {selectedPreview.totalObs !== null &&
                        selectedPreview.totalObs > 0 &&
                        selectedPreview.top1Hits !== null
                          ? `${formatSafeCount(selectedPreview.top1Hits)}/${formatSafeCount(selectedPreview.totalObs)} 观测${
                              typeof selectedPreview.ov.top3RatePct === 'number'
                                ? ` · Top-3 占比 ${formatPct100(selectedPreview.ov.top3RatePct)}`
                                : ''
                            }`
                          : '暂无有效观测'}
                      </div>
                      <div className="gm-roi-kpi-badge">
                        <StatusBadge
                          tone={selectedPreview.top1Delta.tone}
                          label={selectedPreview.top1Delta.label}
                        />
                      </div>
                    </div>

                    <div className="gm-roi-kpi-tile">
                      <div className="gm-roi-kpi-label">官网引用率</div>
                      <div className="gm-num gm-roi-kpi-value gm-roi-kpi-value--lift">
                        {formatRatioPct(selectedPreview.ov.ownedCitationRate)}
                      </div>
                      <div className="gm-num gm-roi-kpi-sub">
                        {formatSafeCount(selectedPreview.ownedHits)}/
                        {formatSafeCount(selectedPreview.totalObs)} 观测
                        {selectedPreview.ownedShare &&
                        selectedPreview.ownedShare.totalCitations > 0 &&
                        selectedPreview.ownedShare.shareRate !== null
                          ? ` · 自有引文占比 ${formatRatioPct(selectedPreview.ownedShare.shareRate)} (${formatSafeCount(selectedPreview.ownedShare.ownedCitations)}/${formatSafeCount(selectedPreview.ownedShare.totalCitations)})`
                          : ''}
                      </div>
                      <div className="gm-roi-kpi-badge">
                        <StatusBadge
                          tone={selectedPreview.ownedDelta.tone}
                          label={selectedPreview.ownedDelta.label}
                        />
                      </div>
                    </div>

                    <div className="gm-roi-kpi-tile" data-testid="roi-report-kpi-delivery">
                      <div className="gm-roi-kpi-label">本周内容交付</div>
                      <div className="gm-roi-delivery-row">
                        {selectedPreview.work ? (
                          <div className="gm-roi-delivery-item">
                            <span className="gm-num gm-roi-delivery-num">
                              {formatSafeCount(selectedPreview.work.articlesGenerated)}
                            </span>
                            <span className="gm-roi-delivery-lbl">新成稿</span>
                          </div>
                        ) : null}
                        <div className="gm-roi-delivery-item">
                          <span className="gm-num gm-roi-delivery-num">
                            {formatSafeCount(selectedPreview.publishedTotal)}
                          </span>
                          <span className="gm-roi-delivery-lbl">已发布</span>
                        </div>
                        <div className="gm-roi-delivery-item">
                          <span className="gm-num gm-roi-delivery-num gm-roi-delivery-num--lift">
                            {formatSafeCount(selectedPreview.retestHits)}
                          </span>
                          <span className="gm-roi-delivery-lbl">复测新命中</span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {selectedPreview.totalObs !== null && selectedPreview.totalObs < 20 ? (
                    <div className="gm-roi-low-sample-note">
                      注：本周有效观测不足 20 次（共 {selectedPreview.totalObs}{' '}
                      次），样本较少，仅供参考。
                    </div>
                  ) : null}

                  {/* Share URL banner */}
                  {selectedShare && selectedShareUrl ? (
                    <div className="gm-roi-share-box" data-testid="roi-report-share-box">
                      <div className="gm-roi-share-title">
                        公开免登录分享链接（仅本次展示明文，有效期至{' '}
                        {formatShanghaiDateTime(selectedShare.expiresAt)}）
                      </div>
                      <div className="gm-roi-share-row">
                        <code
                          data-testid="roi-report-share-url"
                          className="gm-mono gm-roi-share-code"
                        >
                          {selectedShareUrl}
                        </code>
                        <Button
                          size="small"
                          data-testid="roi-report-copy-share-btn"
                          onClick={() => void handleCopyCachedShare(selectedShare)}
                        >
                          复制链接
                        </Button>
                        {isSafeHttpUrl(selectedShareUrl) ? (
                          <a
                            href={selectedShareUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            data-testid="roi-report-open-share-link"
                            className="gm-roi-share-link"
                          >
                            打开分享页 ↗
                          </a>
                        ) : null}
                      </div>
                    </div>
                  ) : selectedReport.shareActive ? (
                    <div className="gm-roi-share-box" data-testid="roi-report-share-active-notice">
                      <div className="gm-roi-share-row gm-roi-share-row--between">
                        <div className="gm-roi-share-status">
                          <span className="gm-roi-share-title">已开启分享</span>
                          {selectedReport.shareExpiresAt ? (
                            <span className="gm-roi-share-meta">
                              有效期至 {formatShanghaiDateTime(selectedReport.shareExpiresAt)}
                            </span>
                          ) : null}
                          <Explain
                            text={
                              selectedReport.shareExpiresAt
                                ? `有效期至 ${formatShanghaiDateTime(selectedReport.shareExpiresAt)}。出于安全策略，明文分享链接仅保存在创建设备上；点击「重签链接」可生成新链接并替换原链接。`
                                : '出于安全策略，明文分享链接仅保存在创建设备上；点击「重签链接」可生成新链接并替换原链接。'
                            }
                            label="分享说明"
                          />
                        </div>
                        {!readOnly ? (
                          <Button
                            size="small"
                            data-testid="roi-report-reissue-share-btn"
                            loading={sharingReportId === selectedReport.id}
                            disabled={sharingReportId !== null}
                            onClick={() => void handleCreateShare(selectedReport)}
                          >
                            重签链接
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </>
          )}
        </section>
      </div>
    </Modal>
  );
}
