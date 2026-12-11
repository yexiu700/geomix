// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { VisibilityScheduleRecord } from '@geomix/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UxFeedbackProvider } from '../crud/ux-feedback';
import { VisibilityScheduleDrawer } from './visibility-schedule-drawer';

const mockUpdateSchedule = vi.fn();
const mockTestWebhook = vi.fn();

vi.mock('../../lib/visibility', async () => {
  const actual =
    await vi.importActual<typeof import('../../lib/visibility')>('../../lib/visibility');
  return {
    ...actual,
    updateVisibilitySchedule: (...args: unknown[]) => mockUpdateSchedule(...args),
    testVisibilityScheduleWebhook: (...args: unknown[]) => mockTestWebhook(...args),
  };
});

afterEach(() => {
  cleanup();
  mockUpdateSchedule.mockReset();
  mockTestWebhook.mockReset();
});

const DEFAULT_SCHEDULE: VisibilityScheduleRecord = {
  id: null,
  configured: false,
  brandId: 'brand_1',
  brandMarketId: 'bm_global',
  market: 'GLOBAL',
  enabled: false,
  cadence: 'WEEKLY',
  dayOfWeek: 5,
  hour: 12,
  minute: 0,
  timezone: 'Asia/Shanghai',
  productLineIds: [],
  engines: [],
  nextRunAt: null,
  lastTriggeredAt: null,
  lastStatus: null,
  lastSkipReason: null,
  consecutiveSkips: 0,
  autoReportEnabled: false,
  reportTitlePrefix: null,
  feishuWebhookConfigured: false,
  feishuWebhookMasked: null,
  feishuSecretConfigured: false,
  lastReportBatchId: null,
  lastReportId: null,
  lastReportPushStatus: null,
  lastReportPushError: null,
  lastReportPushedAt: null,
  lastReportShareUrl: null,
  updatedAt: null,
};

describe('VisibilityScheduleDrawer', () => {
  it('saves enabled schedule with defaults and notifies onSaved', async () => {
    const saved: VisibilityScheduleRecord = {
      ...DEFAULT_SCHEDULE,
      id: 'sch_1',
      configured: true,
      enabled: true,
      nextRunAt: '2026-12-11T04:00:00.000Z',
      updatedAt: '2026-12-10T02:00:00.000Z',
    };
    mockUpdateSchedule.mockResolvedValueOnce(saved);
    const onSaved = vi.fn();
    const onClose = vi.fn();

    render(
      <UxFeedbackProvider>
        <VisibilityScheduleDrawer
          open={true}
          brandId="brand_1"
          market="GLOBAL"
          schedule={DEFAULT_SCHEDULE}
          loading={false}
          productLines={[]}
          engines={[
            {
              key: 'chatgpt',
              label: 'ChatGPT',
              domestic: false,
              market: 'GLOBAL',
              available: true,
              status: 'online',
              defaultChecked: true,
              unavailableReason: null,
            },
          ]}
          readOnly={false}
          onClose={onClose}
          onSaved={onSaved}
        />
      </UxFeedbackProvider>,
    );

    fireEvent.click(screen.getByTestId('visibility-schedule-enabled-switch'));
    fireEvent.click(screen.getByTestId('visibility-schedule-save-btn'));

    await waitFor(() => {
      expect(mockUpdateSchedule).toHaveBeenCalledWith('brand_1', 'GLOBAL', {
        enabled: true,
        cadence: 'WEEKLY',
        dayOfWeek: 5,
        hour: 12,
        minute: 0,
        timezone: 'Asia/Shanghai',
        productLineIds: [],
        engines: [],
        autoReportEnabled: false,
        reportTitlePrefix: null,
      });
    });

    expect(onSaved).toHaveBeenCalledWith(saved);
    expect(onClose).toHaveBeenCalled();
  });

  it('displays nextRunAt, lastStatus, skipReason, consecutive skip alert, and Feishu report push status/link', async () => {
    mockTestWebhook.mockResolvedValueOnce({
      ok: true,
      errorCode: 0,
      message: '飞书推送成功',
    });

    const skippingSchedule: VisibilityScheduleRecord = {
      ...DEFAULT_SCHEDULE,
      id: 'sch_2',
      configured: true,
      enabled: true,
      nextRunAt: '2026-12-18T04:00:00.000Z',
      lastTriggeredAt: '2026-12-11T04:01:00.000Z',
      lastStatus: 'SKIPPED_INSUFFICIENT_POINTS',
      lastSkipReason: 'Alpha Line：预计需 12 点，当前可用 2 点',
      consecutiveSkips: 2,
      autoReportEnabled: true,
      reportTitlePrefix: 'ARZOPA 海外 GEO 观测',
      feishuWebhookConfigured: true,
      feishuWebhookMasked: 'https://open.feishu.cn/open-apis/bot/v2/hook/****2517',
      feishuSecretConfigured: true,
      lastReportPushStatus: 'SENT',
      lastReportPushedAt: '2026-12-11T04:10:00.000Z',
      lastReportShareUrl: 'https://app.geomix.example/share/reports/tok_123',
      updatedAt: '2026-12-11T04:10:00.000Z',
    };

    render(
      <UxFeedbackProvider>
        <VisibilityScheduleDrawer
          open={true}
          brandId="brand_1"
          market="GLOBAL"
          schedule={skippingSchedule}
          loading={false}
          productLines={[]}
          engines={[]}
          readOnly={false}
          onClose={vi.fn()}
          onSaved={vi.fn()}
        />
      </UxFeedbackProvider>,
    );

    expect(screen.getByTestId('visibility-schedule-next-run').textContent).toContain('2026-12-18');
    expect(screen.getByTestId('visibility-schedule-last-status').textContent).toContain('点数不足');
    expect(screen.getByTestId('visibility-schedule-skip-reason').textContent).toContain(
      '预计需 12 点',
    );
    expect(screen.getByTestId('visibility-schedule-skip-alert').textContent).toContain('连续跳过');
    expect(screen.getByTestId('visibility-schedule-report-status').textContent).toContain('已推送');
    expect(screen.getByTestId('visibility-schedule-report-link').getAttribute('href')).toBe(
      'https://app.geomix.example/share/reports/tok_123',
    );

    fireEvent.click(screen.getByTestId('visibility-schedule-test-webhook-btn'));
    await waitFor(() => {
      expect(mockTestWebhook).toHaveBeenCalledWith('brand_1', 'GLOBAL', {
        reportTitlePrefix: 'ARZOPA 海外 GEO 观测',
      });
    });
    expect(screen.getByTestId('visibility-schedule-test-result').textContent).toContain(
      '飞书推送成功',
    );
  });
});
