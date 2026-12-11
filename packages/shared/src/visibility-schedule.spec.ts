import { describe, expect, it } from 'vitest';
import {
  buildVisibilityScheduleBatchId,
  buildVisibilityScheduleIdempotencyKey,
  computeNextRunAfterExecution,
  computeNextVisibilityScheduleRunAt,
  formatVisibilitySchedulePeriodKey,
  formatVisibilityScheduleSummary,
  isAllowedFeishuWebhookUrl,
  isValidIanaTimeZone,
  maskFeishuWebhookUrl,
  visibilityScheduleUpsertSchema,
} from './visibility-schedule';

describe('visibility-schedule', () => {
  it('validates IANA timezones', () => {
    expect(isValidIanaTimeZone('Asia/Shanghai')).toBe(true);
    expect(isValidIanaTimeZone('America/New_York')).toBe(true);
    expect(isValidIanaTimeZone('UTC')).toBe(true);
    expect(isValidIanaTimeZone('Mars/Olympus')).toBe(false);
    expect(isValidIanaTimeZone('')).toBe(false);
  });

  it('strictly validates Feishu/Lark webhook URLs against SSRF and masks tokens', () => {
    expect(
      isAllowedFeishuWebhookUrl('https://open.feishu.cn/open-apis/bot/v2/hook/abc12345-6789-abcd'),
    ).toBe(true);
    expect(
      isAllowedFeishuWebhookUrl(
        'https://open.larksuite.com/open-apis/bot/v2/hook/abc12345-6789-abcd',
      ),
    ).toBe(true);
    // Reject HTTP, internal IPs, third-party domains, query strings, ports, path traversal
    expect(
      isAllowedFeishuWebhookUrl('http://open.feishu.cn/open-apis/bot/v2/hook/abc12345-6789'),
    ).toBe(false);
    expect(isAllowedFeishuWebhookUrl('https://127.0.0.1/open-apis/bot/v2/hook/abc12345')).toBe(
      false,
    );
    expect(
      isAllowedFeishuWebhookUrl('https://evil.example.com/open-apis/bot/v2/hook/abc12345'),
    ).toBe(false);
    expect(
      isAllowedFeishuWebhookUrl('https://open.feishu.cn/open-apis/bot/v2/hook/abc12345?foo=bar'),
    ).toBe(false);
    expect(
      isAllowedFeishuWebhookUrl('https://open.feishu.cn:8443/open-apis/bot/v2/hook/abc12345'),
    ).toBe(false);

    expect(
      maskFeishuWebhookUrl('https://open.feishu.cn/open-apis/bot/v2/hook/abc12345-6789-9999'),
    ).toBe('https://open.feishu.cn/open-apis/bot/v2/hook/****9999');
    expect(buildVisibilityScheduleBatchId('sch_1', '2026-W50')).toBe('schedbatch:sch_1:2026-W50');
  });

  it('parses schedule upsert schema with defaults', () => {
    const parsed = visibilityScheduleUpsertSchema.parse({ enabled: true });
    expect(parsed).toEqual({
      enabled: true,
      cadence: 'WEEKLY',
      dayOfWeek: 5,
      hour: 12,
      minute: 0,
      timezone: 'Asia/Shanghai',
      productLineIds: [],
      engines: [],
      autoReportEnabled: false,
      clearFeishuWebhook: false,
      clearFeishuSecret: false,
    });
  });

  it('rejects invalid timezone or out-of-range fields', () => {
    expect(() =>
      visibilityScheduleUpsertSchema.parse({ enabled: true, timezone: 'Invalid/Zone' }),
    ).toThrow();
    expect(() => visibilityScheduleUpsertSchema.parse({ enabled: true, dayOfWeek: 0 })).toThrow();
    expect(() => visibilityScheduleUpsertSchema.parse({ enabled: true, hour: 24 })).toThrow();
  });

  it('computes next Friday 12:00 Asia/Shanghai accurately', () => {
    // 2026-12-10 is Thursday. 10:00 Shanghai = 02:00 UTC.
    const thursday = new Date('2026-12-10T02:00:00.000Z');
    const next = computeNextVisibilityScheduleRunAt(
      { cadence: 'WEEKLY', dayOfWeek: 5, hour: 12, minute: 0, timezone: 'Asia/Shanghai' },
      thursday,
    );
    // 2026-12-11 (Friday) 12:00 Asia/Shanghai = 2026-12-11T04:00:00.000Z
    expect(next.toISOString()).toBe('2026-12-11T04:00:00.000Z');

    // Same Friday at 12:00:00 exact or 12:05 -> moves to next Friday (2026-12-18)
    const fridayAfter = new Date('2026-12-11T04:05:00.000Z');
    const nextWeek = computeNextVisibilityScheduleRunAt(
      { cadence: 'WEEKLY', dayOfWeek: 5, hour: 12, minute: 0, timezone: 'Asia/Shanghai' },
      fridayAfter,
    );
    expect(nextWeek.toISOString()).toBe('2026-12-18T04:00:00.000Z');
  });

  it('advances WEEKLY, BIWEEKLY, and MONTHLY schedules across execution and long downtime', () => {
    const fri1 = new Date('2026-12-11T04:00:00.000Z'); // 2026-12-11 12:00 CST (2nd Friday)
    const weeklyNext = computeNextRunAfterExecution(
      { cadence: 'WEEKLY', dayOfWeek: 5, hour: 12, minute: 0, timezone: 'Asia/Shanghai' },
      fri1,
      new Date('2026-12-11T04:01:00.000Z'),
    );
    expect(weeklyNext.toISOString()).toBe('2026-12-18T04:00:00.000Z');

    const biweeklyNext = computeNextRunAfterExecution(
      { cadence: 'BIWEEKLY', dayOfWeek: 5, hour: 12, minute: 0, timezone: 'Asia/Shanghai' },
      fri1,
      new Date('2026-12-11T04:01:00.000Z'),
    );
    expect(biweeklyNext.toISOString()).toBe('2026-12-25T04:00:00.000Z');

    const monthlyNext = computeNextRunAfterExecution(
      { cadence: 'MONTHLY', dayOfWeek: 5, hour: 12, minute: 0, timezone: 'Asia/Shanghai' },
      fri1,
      new Date('2026-12-11T04:01:00.000Z'),
    );
    // 2nd Friday of January 2027 is 2027-01-08
    expect(monthlyNext.toISOString()).toBe('2027-01-08T04:00:00.000Z');

    // Long downtime: 10 days late -> skips missed Friday (Dec 18) and lands on Dec 25
    const afterDowntime = computeNextRunAfterExecution(
      { cadence: 'WEEKLY', dayOfWeek: 5, hour: 12, minute: 0, timezone: 'Asia/Shanghai' },
      fri1,
      new Date('2026-12-21T04:00:00.000Z'),
    );
    expect(afterDowntime.toISOString()).toBe('2026-12-25T04:00:00.000Z');
  });

  it('formats period keys, summaries, and idempotency keys', () => {
    const fri = new Date('2026-12-11T04:00:00.000Z');
    expect(formatVisibilitySchedulePeriodKey(fri, 'WEEKLY', 'Asia/Shanghai')).toBe('2026-W50');
    expect(formatVisibilitySchedulePeriodKey(fri, 'MONTHLY', 'Asia/Shanghai')).toBe('2026-12');

    expect(
      formatVisibilityScheduleSummary({ cadence: 'WEEKLY', dayOfWeek: 5, hour: 12, minute: 0 }),
    ).toBe('每周五 12:00');
    expect(
      formatVisibilityScheduleSummary({ cadence: 'BIWEEKLY', dayOfWeek: 1, hour: 9, minute: 30 }),
    ).toBe('每两周一 09:30');
    expect(
      formatVisibilityScheduleSummary({ cadence: 'MONTHLY', dayOfWeek: 3, hour: 18, minute: 5 }),
    ).toBe('每月周三 18:05');

    expect(buildVisibilityScheduleIdempotencyKey('sch_1', '2026-W50', 'pl_1')).toBe(
      'schedule:sch_1:2026-W50:pl_1',
    );
    expect(buildVisibilityScheduleIdempotencyKey('sch_1', '2026-W50', null)).toBe(
      'schedule:sch_1:2026-W50:default',
    );
  });
});
