// @vitest-environment jsdom
import type { GeoRoiReportRecordDto } from '@geomix/shared';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ModalFuncProps } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as reportsApi from '../../lib/reports';
import * as studioLib from '../../lib/studio';
import * as freshnessLib from '../../lib/tab-freshness';
import * as uxFoundation from '../../lib/ux-foundation';
import { HomeRoiReportModal } from './home-roi-report-modal';

const mockConfirm = vi.fn();
const mockNotifySuccess = vi.fn();
const mockNotifyWarning = vi.fn();
const mockNotifyError = vi.fn();

vi.mock('../crud/ux-feedback', () => ({
  useUxFeedback: () => ({
    confirm: mockConfirm,
    notifySuccess: mockNotifySuccess,
    notifyWarning: mockNotifyWarning,
    notifyError: mockNotifyError,
  }),
}));

function makeReport(overrides?: Partial<GeoRoiReportRecordDto>): GeoRoiReportRecordDto {
  return {
    id: 'rep_1',
    brandId: 'brand_1',
    brandMarketId: 'bm_global_1',
    market: 'GLOBAL',
    title: 'AstraVault Weekly GEO Report (2026-10-08 - 2026-10-14)',
    periodStart: '2026-10-08T00:00:00.000Z',
    periodEnd: '2026-10-14T23:59:59.999Z',
    locale: 'en-US',
    whiteLabelOrg: 'Acme Growth Agency',
    summary: {
      version: 1,
      overview: {
        totalObservations: 40,
        mentionHits: 28,
        mentionRate: 0.7,
        mentionWilson: {
          hits: 28,
          trials: 40,
          rate: 0.7,
          lower: 0.5457,
          upper: 0.8193,
          halfWidth: 0.1368,
          z: 1.96,
          confidenceLevel: 'HIGH',
        },
        citationHits: 36,
        citationRate: 0.9,
        ownedCitationHits: 10,
        ownedCitationRate: 0.25,
        top1Hits: 16,
        top1RatePct: 40,
        top3Hits: 24,
        top3RatePct: 60,
        confidenceLevel: 'HIGH',
        did: null,
      },
      ownedCitationShare: {
        ownedCitations: 12,
        totalCitations: 48,
        shareRate: 0.25,
      },
      previousPeriod: {
        periodStart: '2026-10-01T00:00:00.000Z',
        periodEnd: '2026-10-07T23:59:59.999Z',
        totalObservations: 35,
        mentionHits: 20,
        mentionRate: 0.5714,
        ownedCitationHits: 7,
        ownedCitationRate: 0.2,
        ownedCitationShare: 0.18,
        top1Hits: 12,
        top1RatePct: 34.3,
        top3Hits: 19,
        top3RatePct: 54.3,
        mentionRateDeltaPp: 12.9,
        ownedCitationRateDeltaPp: 5.0,
        top1RateDeltaPp: 5.7,
      },
      workSummary: {
        runsCompleted: 4,
        promptsCovered: 12,
        validObservations: 40,
        briefsCreatedOrUpdated: 6,
        articlesGenerated: 5,
        readyUnpublishedArticles: 2,
        highScoreReadyArticles: 2,
        publishedArticles: 3,
        completedRetests: 2,
        retestNewCitationHits: 2,
        articles: [],
        retestHits: [],
      },
      byEngine: [],
      nearMiss: {
        totalOpportunities: 12,
        boostBriefsCreated: 5,
        convertedToCited: 3,
        tierCounts: {
          OPENED_NOT_CITED: 4,
          RETRIEVED_NOT_CITED: 3,
          CRAWLED_NOT_CITED: 3,
          MENTIONED_NOT_OWNED: 2,
        },
      },
      funnel: {
        publishedTotal: 3,
        l1Count: 2,
        l2Count: 1,
        l3Count: 0,
        crawlCheckedCount: 3,
        crawlOkCount: 3,
        crawlOkRate: 1,
        indexNowAttemptedCount: 2,
        indexNowSuccessCount: 2,
        indexNowRate: 1,
      },
      channelRanking: [],
      milestoneTrend: [],
      pointsRoi: {
        totalPointsSpent: 480,
        articlesPublished: 3,
        citationHitsGained: 2,
        pointsPerPublishedArticle: 160,
        pointsPerCitationHit: 240,
      },
    },
    shareActive: false,
    shareExpiresAt: null,
    createdAt: '2026-10-15T02:00:00.000Z',
    updatedAt: '2026-10-15T02:00:00.000Z',
    ...overrides,
  };
}

describe('HomeRoiReportModal — Weekly GEO Report (#498)', () => {
  beforeEach(() => {
    window.localStorage.removeItem(reportsApi.ROI_REPORT_SHARE_CACHE_KEY);
    mockConfirm.mockReset();
    mockNotifySuccess.mockReset();
    mockNotifyWarning.mockReset();
    mockNotifyError.mockReset();
  });

  afterEach(() => {
    cleanup();
    window.localStorage.removeItem(reportsApi.ROI_REPORT_SHARE_CACHE_KEY);
    vi.restoreAllMocks();
  });

  it('defaults to 7-day weekly window, supports all 4 quick presets, validates date range, displays 4 weekly KPIs with real ratios/WoW, and hides points & jargon', async () => {
    const existing = makeReport();
    const created = makeReport({
      id: 'rep_2',
      title: 'Q4 Weekly GEO Brief',
      periodStart: '2026-11-01T00:00:00.000Z',
      periodEnd: '2026-11-07T23:59:59.999Z',
      whiteLabelOrg: 'Northstar Partners',
    });

    vi.spyOn(reportsApi, 'fetchGeoRoiReports').mockResolvedValueOnce({ items: [existing] });
    const createSpy = vi.spyOn(reportsApi, 'createGeoRoiReport').mockResolvedValueOnce(created);
    const invalidateSpy = vi.spyOn(freshnessLib, 'invalidateFreshness');

    render(
      <HomeRoiReportModal
        open
        brandId="brand_1"
        brandName="AstraVault"
        market="GLOBAL"
        readOnly={false}
        onClose={vi.fn()}
      />,
    );

    const detail = await screen.findByTestId('roi-report-detail-card');
    // Default period is 7 calendar days (matches buildDefaultRoiPeriod)
    const defaultWindow = reportsApi.buildDefaultRoiPeriod();
    expect((screen.getByTestId('roi-report-period-start') as HTMLInputElement).value).toBe(
      defaultWindow.periodStart,
    );
    expect((screen.getByTestId('roi-report-period-end') as HTMLInputElement).value).toBe(
      defaultWindow.periodEnd,
    );

    // Quick preset buttons switch date inputs accurately
    fireEvent.click(screen.getByTestId('roi-report-preset-last30'));
    const last30 = reportsApi.buildRoiPeriodPreset('last30');
    expect((screen.getByTestId('roi-report-period-start') as HTMLInputElement).value).toBe(
      last30.periodStart,
    );
    fireEvent.click(screen.getByTestId('roi-report-preset-prevWeek'));
    const prevWeek = reportsApi.buildRoiPeriodPreset('prevWeek');
    expect((screen.getByTestId('roi-report-period-start') as HTMLInputElement).value).toBe(
      prevWeek.periodStart,
    );
    expect((screen.getByTestId('roi-report-period-end') as HTMLInputElement).value).toBe(
      prevWeek.periodEnd,
    );
    fireEvent.click(screen.getByTestId('roi-report-preset-last14'));
    expect((screen.getByTestId('roi-report-period-start') as HTMLInputElement).value).toBe(
      reportsApi.buildRoiPeriodPreset('last14').periodStart,
    );
    fireEvent.click(screen.getByTestId('roi-report-preset-last7'));
    expect((screen.getByTestId('roi-report-period-start') as HTMLInputElement).value).toBe(
      defaultWindow.periodStart,
    );

    // UTC calendar date formatting without +8h shift + 4 weekly KPIs with numerator/denominator + WoW
    expect(detail.textContent).toContain('2026-10-08 至 2026-10-14');
    expect(detail.textContent).toContain('70.0%');
    expect(detail.textContent).toContain('28/40 观测');
    expect(detail.textContent).toContain('较上周 +12.9 pp');
    expect(detail.textContent).toContain('40.0%');
    expect(detail.textContent).toContain('16/40 观测 · Top-3 占比 60.0%');
    expect(detail.textContent).toContain('25.0%');
    expect(detail.textContent).toContain('自有引文占比 25.0% (12/48)');
    expect(screen.getByTestId('roi-report-kpi-delivery').textContent).toContain('新成稿');
    expect(screen.getByTestId('roi-report-kpi-delivery').textContent).toContain('已发布');
    expect(screen.getByTestId('roi-report-kpi-delivery').textContent).toContain('复测新命中');

    // Globally hidden points & removed metrics/jargon
    const modalText = document.body.textContent ?? '';
    expect(modalText).not.toContain('480');
    expect(modalText).not.toContain('消耗点数');
    expect(modalText).not.toContain('单篇成本');
    expect(modalText).not.toContain('总引用率');
    expect(modalText).not.toContain('Wilson');
    expect(modalText).not.toContain('可信区间');
    expect(modalText).not.toContain('顺位加权分');
    expect(modalText).not.toContain('MRR');
    expect(modalText).not.toContain('候补机会');
    expect(modalText).not.toContain('真实提升');
    expect(modalText).not.toContain('高置信');

    // Invalid date range shows inline error without hitting API
    fireEvent.change(screen.getByTestId('roi-report-period-start'), {
      target: { value: '2026-11-20' },
    });
    fireEvent.change(screen.getByTestId('roi-report-period-end'), {
      target: { value: '2026-11-01' },
    });
    fireEvent.click(screen.getByTestId('roi-report-generate-btn'));
    expect(screen.getByTestId('roi-report-form-error').textContent).toContain(
      '开始日期不能晚于结束日期',
    );
    expect(createSpy).not.toHaveBeenCalled();

    // Valid generate submission
    fireEvent.change(screen.getByTestId('roi-report-period-start'), {
      target: { value: '2026-11-01' },
    });
    fireEvent.change(screen.getByTestId('roi-report-period-end'), {
      target: { value: '2026-11-07' },
    });
    fireEvent.change(screen.getByTestId('roi-report-locale'), {
      target: { value: 'en-US' },
    });
    fireEvent.change(screen.getByTestId('roi-report-whitelabel'), {
      target: { value: 'Northstar Partners' },
    });
    fireEvent.change(screen.getByTestId('roi-report-title'), {
      target: { value: 'Q4 Weekly GEO Brief' },
    });
    fireEvent.click(screen.getByTestId('roi-report-generate-btn'));

    await waitFor(() => {
      expect(createSpy).toHaveBeenCalledWith('brand_1', {
        market: 'GLOBAL',
        periodStart: '2026-11-01',
        periodEnd: '2026-11-07',
        locale: 'en-US',
        whiteLabelOrg: 'Northstar Partners',
        title: 'Q4 Weekly GEO Brief',
      });
    });

    expect(invalidateSpy).toHaveBeenCalledWith('roi-reports');
    expect(screen.getByTestId('roi-report-item-rep_2')).toBeTruthy();
    expect(mockNotifySuccess).toHaveBeenCalledWith('GEO 周报已生成');
  });

  it('downloads standalone HTML via triggerBlobDownload, prints PDF, creates/copies share link, and revokes via useUxFeedback().confirm', async () => {
    const existing = makeReport();
    vi.spyOn(reportsApi, 'fetchGeoRoiReports').mockResolvedValueOnce({ items: [existing] });

    const htmlPayload = '<!DOCTYPE html><html><body>Weekly GEO Report</body></html>';
    const exportSpy = vi.spyOn(reportsApi, 'exportGeoRoiReportHtml').mockResolvedValue({
      blob: new Blob([htmlPayload], { type: 'text/html; charset=utf-8' }),
      html: htmlPayload,
      filename: 'astravault-weekly-2026-10.html',
      mime: 'text/html; charset=utf-8',
    });
    const downloadSpy = vi.spyOn(uxFoundation, 'triggerBlobDownload').mockReturnValue(true);
    const printSpy = vi.spyOn(reportsApi, 'printStandaloneReportHtml').mockReturnValue(true);
    const shareSpy = vi.spyOn(reportsApi, 'createGeoRoiReportShare').mockResolvedValue({
      reportId: 'rep_1',
      token: 'tok_live_share_999',
      sharePath: '/share/report/tok_live_share_999',
      shareUrl: 'https://app.geomix.example/share/report/tok_live_share_999',
      expiresAt: '2026-12-01T00:00:00.000Z',
    });
    const revokeSpy = vi.spyOn(reportsApi, 'revokeGeoRoiReportShare').mockResolvedValue({
      reportId: 'rep_1',
      revoked: true,
      revokedAt: '2026-11-24T12:00:00.000Z',
    });
    const copySpy = vi.spyOn(studioLib, 'copyTextToClipboard').mockResolvedValue(true);
    const invalidateSpy = vi.spyOn(freshnessLib, 'invalidateFreshness');

    render(
      <HomeRoiReportModal
        open
        brandId="brand_1"
        brandName="AstraVault"
        market="GLOBAL"
        readOnly={false}
        onClose={vi.fn()}
      />,
    );

    await screen.findByTestId('roi-report-detail-card');

    // 1. Download standalone HTML
    fireEvent.click(screen.getByTestId('roi-report-download-html-btn'));
    await waitFor(() => {
      expect(exportSpy).toHaveBeenCalledWith('rep_1');
      expect(downloadSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          filename: 'astravault-weekly-2026-10.html',
          mime: 'text/html; charset=utf-8',
        }),
      );
    });

    // 2. Print / Save PDF
    fireEvent.click(screen.getByTestId('roi-report-print-pdf-btn'));
    await waitFor(() => {
      expect(printSpy).toHaveBeenCalledWith(htmlPayload);
    });

    // 3. Create & copy share link
    fireEvent.click(screen.getByTestId('roi-report-share-btn'));
    await waitFor(() => {
      expect(shareSpy).toHaveBeenCalledWith('rep_1', { ttlDays: 30 });
      expect(screen.getByTestId('roi-report-share-box')).toBeTruthy();
    });
    const expectedUrl = `${window.location.origin}/share/report/tok_live_share_999`;
    expect(screen.getByTestId('roi-report-share-url').textContent).toBe(expectedUrl);
    expect(copySpy).toHaveBeenCalledWith(expectedUrl);
    expect(invalidateSpy).toHaveBeenCalledWith('roi-reports');

    // Copy button copies again
    fireEvent.click(screen.getByTestId('roi-report-copy-share-btn'));
    await waitFor(() => {
      expect(copySpy).toHaveBeenCalledTimes(2);
    });

    // 4. Revoke gated by useUxFeedback().confirm(...)
    fireEvent.click(screen.getByTestId('roi-report-revoke-share-btn'));
    expect(mockConfirm).toHaveBeenCalledTimes(1);
    expect(revokeSpy).not.toHaveBeenCalled();

    const confirmArgs = mockConfirm.mock.calls[0]?.[0] as ModalFuncProps;
    await confirmArgs.onOk?.();

    await waitFor(() => {
      expect(revokeSpy).toHaveBeenCalledWith('rep_1');
      expect(screen.queryByTestId('roi-report-share-box')).toBeNull();
    });
    expect(invalidateSpy).toHaveBeenCalledWith('roi-reports');
  });

  it('gates write actions in readOnly mode while still allowing HTML download and PDF print', async () => {
    vi.spyOn(reportsApi, 'fetchGeoRoiReports').mockResolvedValueOnce({
      items: [makeReport({ shareActive: true, shareExpiresAt: '2026-12-01T00:00:00.000Z' })],
    });

    render(
      <HomeRoiReportModal
        open
        brandId="brand_1"
        brandName="AstraVault"
        market="CN"
        readOnly
        onClose={vi.fn()}
      />,
    );

    await screen.findByTestId('roi-report-detail-card');
    expect((screen.getByTestId('roi-report-generate-btn') as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect((screen.getByTestId('roi-report-share-btn') as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId('roi-report-revoke-share-btn') as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect((screen.getByTestId('roi-report-download-html-btn') as HTMLButtonElement).disabled).toBe(
      false,
    );
    expect((screen.getByTestId('roi-report-print-pdf-btn') as HTMLButtonElement).disabled).toBe(
      false,
    );
    expect(screen.getByTestId('roi-report-share-active-notice')).toBeTruthy();
  });

  it('renders legacy v1 snapshot cleanly with 首周基准 and guards NaN/Infinity without ever rendering literal NaN or Infinity', async () => {
    const base = makeReport();
    const corruptedLegacy = makeReport({
      id: 'rep_legacy_nonfinite',
      title: 'Legacy Stress Report',
      summary: {
        ...base.summary,
        previousPeriod: undefined,
        ownedCitationShare: undefined,
        workSummary: undefined,
        overview: {
          ...base.summary.overview,
          totalObservations: Number.NaN,
          mentionHits: Number.NaN,
          mentionRate: Number.NaN,
          ownedCitationHits: Number.POSITIVE_INFINITY,
          ownedCitationRate: Number.POSITIVE_INFINITY,
          top1Hits: undefined,
          top1RatePct: undefined,
        },
        funnel: {
          ...base.summary.funnel,
          publishedTotal: Number.NaN,
        },
      },
    });
    vi.spyOn(reportsApi, 'fetchGeoRoiReports').mockResolvedValueOnce({ items: [corruptedLegacy] });

    render(
      <HomeRoiReportModal
        open
        brandId="brand_1"
        brandName="AstraVault"
        market="CN"
        readOnly={false}
        onClose={vi.fn()}
      />,
    );

    const detail = await screen.findByTestId('roi-report-detail-card');
    const modalText = document.body.textContent ?? '';
    expect(modalText).not.toContain('NaN');
    expect(modalText).not.toContain('Infinity');
    expect(detail.textContent).toContain('首周基准');
    expect(detail.textContent).toContain('—/— 观测');
  });

  it('recalls valid cached share URL on modal close/reopen, renders clean reissue banner when uncached, and resets in-flight generating lock on brandId/market switch (#509)', async () => {
    const futureExpiry = new Date(Date.now() + 30 * 86_400_000).toISOString();
    const baseRep = makeReport({ id: 'rep_secret_1', shareActive: false, shareExpiresAt: null });
    const sharedRep = makeReport({
      id: 'rep_secret_1',
      shareActive: true,
      shareExpiresAt: futureExpiry,
    });
    const uncachedSharedRep = makeReport({
      id: 'rep_other_device_2',
      title: 'Cross-Device Shared Report',
      shareActive: true,
      shareExpiresAt: futureExpiry,
    });

    const fetchSpy = vi
      .spyOn(reportsApi, 'fetchGeoRoiReports')
      .mockResolvedValueOnce({ items: [baseRep] })
      .mockResolvedValueOnce({ items: [sharedRep, uncachedSharedRep] })
      .mockResolvedValueOnce({ items: [] });

    vi.spyOn(reportsApi, 'createGeoRoiReportShare').mockResolvedValueOnce({
      reportId: 'rep_secret_1',
      token: 'tok_once_only_secret_999',
      sharePath: '/share/report/tok_once_only_secret_999',
      shareUrl: 'https://app.geomix.example/share/report/tok_once_only_secret_999',
      expiresAt: futureExpiry,
    });
    vi.spyOn(studioLib, 'copyTextToClipboard').mockResolvedValue(true);

    let resolvePendingCreate!: (val: GeoRoiReportRecordDto) => void;
    vi.spyOn(reportsApi, 'createGeoRoiReport').mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolvePendingCreate = resolve;
        }),
    );

    let resolvePendingExport!: (val: {
      filename: string;
      mime: string;
      html: string;
      blob: Blob;
    }) => void;
    vi.spyOn(reportsApi, 'exportGeoRoiReportHtml').mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolvePendingExport = resolve;
        }),
    );
    const downloadSpy = vi.spyOn(uxFoundation, 'triggerBlobDownload').mockReturnValue(true);

    const { rerender } = render(
      <HomeRoiReportModal
        open
        brandId="brand_1"
        brandName="AstraVault"
        market="GLOBAL"
        readOnly={false}
        onClose={vi.fn()}
      />,
    );

    await screen.findByTestId('roi-report-detail-card');

    fireEvent.click(screen.getByTestId('roi-report-share-btn'));
    expect(await screen.findByTestId('roi-report-share-url')).toBeTruthy();

    fireEvent.click(screen.getByTestId('roi-report-download-html-btn'));

    rerender(
      <HomeRoiReportModal
        open={false}
        brandId="brand_1"
        brandName="AstraVault"
        market="GLOBAL"
        readOnly={false}
        onClose={vi.fn()}
      />,
    );

    resolvePendingExport({
      filename: 'stale.html',
      mime: 'text/html; charset=utf-8',
      html: '<html>stale</html>',
      blob: new Blob(['<html>stale</html>']),
    });
    await Promise.resolve();
    expect(downloadSpy).not.toHaveBeenCalled();

    rerender(
      <HomeRoiReportModal
        open
        brandId="brand_1"
        brandName="AstraVault"
        market="GLOBAL"
        readOnly={false}
        onClose={vi.fn()}
      />,
    );

    // Issue #509 (P2): Reopening recalls cached share URL & copy button immediately
    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId('roi-report-share-box')).toBeTruthy();
    });
    expect(screen.getByTestId('roi-report-share-url').textContent).toContain(
      '/share/report/tok_once_only_secret_999',
    );
    expect(screen.getByTestId('roi-report-copy-share-btn')).toBeTruthy();

    // Selecting a historical shared report created on another device shows clean status + reissue button (no blank Antd Alert)
    fireEvent.click(screen.getByTestId('roi-report-item-rep_other_device_2'));
    const notice = await screen.findByTestId('roi-report-share-active-notice');
    expect(notice.textContent).toContain('已开启分享');
    expect(notice.querySelector('.ant-alert')).toBeNull();
    expect(screen.getByTestId('roi-report-reissue-share-btn')).toBeTruthy();

    fireEvent.click(screen.getByTestId('roi-report-generate-btn'));
    expect((screen.getByTestId('roi-report-generate-btn') as HTMLButtonElement).disabled).toBe(
      true,
    );

    rerender(
      <HomeRoiReportModal
        open
        brandId="brand_2"
        brandName="NordVault"
        market="GLOBAL"
        readOnly={false}
        onClose={vi.fn()}
      />,
    );

    resolvePendingCreate(makeReport({ id: 'rep_stale_brand1' }));

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledTimes(3);
      expect((screen.getByTestId('roi-report-generate-btn') as HTMLButtonElement).disabled).toBe(
        false,
      );
    });
    expect(screen.queryByTestId('roi-report-item-rep_stale_brand1')).toBeNull();
  });

  it('closes via window Escape shortcut and shows simulated badge + <20 low-sample note when applicable', async () => {
    const base = makeReport();
    const simulatedLowSample = makeReport({
      summary: {
        ...base.summary,
        overview: {
          ...base.summary.overview,
          totalObservations: 12,
          mentionHits: 6,
          mentionRate: 0.5,
          simulatedObservations: 8,
          hasSimulatedObservations: true,
        },
      },
    });
    vi.spyOn(reportsApi, 'fetchGeoRoiReports').mockResolvedValueOnce({
      items: [simulatedLowSample],
    });
    const onClose = vi.fn();

    render(
      <HomeRoiReportModal
        open
        brandId="brand_1"
        brandName="AstraVault"
        market="GLOBAL"
        readOnly={false}
        onClose={onClose}
      />,
    );

    const badge = await screen.findByTestId('roi-simulated-badge');
    expect(badge.textContent).toContain('含模拟采集数据');
    expect(screen.getByTestId('roi-report-detail-card').textContent).toContain(
      '样本较少，仅供参考',
    );

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
