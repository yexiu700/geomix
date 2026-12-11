// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { VisibilityScheduleRecord } from '@geomix/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UxFeedbackProvider } from '../crud/ux-feedback';
import { VisibilityScheduleDrawer } from './visibility-schedule-drawer';

const mockUpdateSchedule = vi.fn();

vi.mock('../../lib/visibility', async () => {
  const actual =
    await vi.importActual<typeof import('../../lib/visibility')>('../../lib/visibility');
  return {
    ...actual,
    updateVisibilitySchedule: (...args: unknown[]) => mockUpdateSchedule(...args),
  };
});

afterEach(() => {
  cleanup();
  mockUpdateSchedule.mockReset();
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

    const toggle = screen.getByTestId('visibility-schedule-enabled-switch');
    fireEvent.click(toggle);

    const saveBtn = screen.getByTestId('visibility-schedule-save-btn');
    fireEvent.click(saveBtn);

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
      });
    });

    expect(onSaved).toHaveBeenCalledWith(saved);
    expect(onClose).toHaveBeenCalled();
  });

  it('displays nextRunAt, lastStatus, skipReason, and consecutive skip alert when >= 2', () => {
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
      updatedAt: '2026-12-11T04:01:00.000Z',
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
  });
});
