import { z } from 'zod';
import type { GeoMarket } from './brands';
import {
  VISIBILITY_ENGINE_KEYS,
  VISIBILITY_ID_PATTERN,
  type VisibilityEngineKey,
} from './visibility-constants';

export const VISIBILITY_SCHEDULE_CADENCES = ['WEEKLY', 'BIWEEKLY', 'MONTHLY'] as const;
export type VisibilityScheduleCadence = (typeof VISIBILITY_SCHEDULE_CADENCES)[number];

export const VISIBILITY_SCHEDULE_CADENCE_LABELS: Record<VisibilityScheduleCadence, string> = {
  WEEKLY: '每周',
  BIWEEKLY: '每两周',
  MONTHLY: '每月',
};

export const VISIBILITY_SCHEDULE_STATUSES = [
  'TRIGGERED',
  'PARTIAL',
  'SKIPPED_RECENT_RUN',
  'SKIPPED_NO_ENGINE',
  'SKIPPED_INSUFFICIENT_POINTS',
  'SKIPPED_NO_PROMPTS',
  'SKIPPED_DRIFT',
  'SKIPPED_INACTIVE_TENANT',
  'FAILED',
] as const;

export type VisibilityScheduleStatus = (typeof VISIBILITY_SCHEDULE_STATUSES)[number];

export const VISIBILITY_SCHEDULE_STATUS_LABELS: Record<VisibilityScheduleStatus, string> = {
  TRIGGERED: '已触发',
  PARTIAL: '部分触发',
  SKIPPED_RECENT_RUN: '近期已有监测',
  SKIPPED_NO_ENGINE: '无可用引擎',
  SKIPPED_INSUFFICIENT_POINTS: '点数不足',
  SKIPPED_NO_PROMPTS: '未配置问句',
  SKIPPED_DRIFT: '窗口超时顺延',
  SKIPPED_INACTIVE_TENANT: '账号未激活',
  FAILED: '执行失败',
};

export const VISIBILITY_SCHEDULE_WEEKDAYS = [
  { value: 1, shortLabel: '一', label: '周一' },
  { value: 2, shortLabel: '二', label: '周二' },
  { value: 3, shortLabel: '三', label: '周三' },
  { value: 4, shortLabel: '四', label: '周四' },
  { value: 5, shortLabel: '五', label: '周五' },
  { value: 6, shortLabel: '六', label: '周六' },
  { value: 7, shortLabel: '日', label: '周日' },
] as const;

export const VISIBILITY_SCHEDULE_TIMEZONES = [
  { value: 'Asia/Shanghai', label: '中国标准时间 (Asia/Shanghai)' },
  { value: 'UTC', label: '协调世界时 (UTC)' },
  { value: 'America/New_York', label: '美东时间 (America/New_York)' },
  { value: 'America/Los_Angeles', label: '美西时间 (America/Los_Angeles)' },
  { value: 'Europe/London', label: '伦敦时间 (Europe/London)' },
  { value: 'Europe/Berlin', label: '柏林时间 (Europe/Berlin)' },
  { value: 'Asia/Tokyo', label: '东京时间 (Asia/Tokyo)' },
  { value: 'Asia/Singapore', label: '新加坡时间 (Asia/Singapore)' },
  { value: 'Australia/Sydney', label: '悉尼时间 (Australia/Sydney)' },
] as const;

export const VISIBILITY_SCHEDULE_DEFAULTS = {
  enabled: false,
  cadence: 'WEEKLY' as VisibilityScheduleCadence,
  dayOfWeek: 5,
  hour: 12,
  minute: 0,
  timezone: 'Asia/Shanghai',
  productLineIds: [] as string[],
  engines: [] as VisibilityEngineKey[],
} as const;

export const VISIBILITY_SCHEDULE_RECENT_RUN_WINDOW_MS = 6 * 60 * 60 * 1000;
export const VISIBILITY_SCHEDULE_DRIFT_WINDOW_MS = 6 * 60 * 60 * 1000;
export const VISIBILITY_SCHEDULE_CONSECUTIVE_SKIP_ALERT_THRESHOLD = 2;
export const VISIBILITY_SCHEDULE_REPORT_WAIT_TIMEOUT_MS = 45 * 60 * 1000;

export const VISIBILITY_SCHEDULE_REPORT_PUSH_STATUSES = [
  'SENT',
  'SKIPPED_ALL_FAILED',
  'SKIPPED_NO_WEBHOOK',
  'FAILED',
] as const;
export type VisibilityScheduleReportPushStatus =
  (typeof VISIBILITY_SCHEDULE_REPORT_PUSH_STATUSES)[number];

export const VISIBILITY_SCHEDULE_REPORT_PUSH_STATUS_LABELS: Record<
  VisibilityScheduleReportPushStatus,
  string
> = {
  SENT: '已推送',
  SKIPPED_ALL_FAILED: '全失败未推送',
  SKIPPED_NO_WEBHOOK: '未配置飞书 Webhook',
  FAILED: '推送失败',
};

const ALLOWED_FEISHU_WEBHOOK_HOSTS = new Set(['open.feishu.cn', 'open.larksuite.com']);
const FEISHU_WEBHOOK_PATH_RE = /^\/open-apis\/bot\/v2\/hook\/[A-Za-z0-9_-]{8,128}$/;

/**
 * 严格校验飞书 / Lark 机器人 Webhook URL（防 SSRF）：
 * 仅允许 HTTPS + open.feishu.cn / open.larksuite.com + /open-apis/bot/v2/hook/<token>，
 * 禁止端口、用户信息、查询参数、片段或任意第三方/内网地址。
 */
export function isAllowedFeishuWebhookUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512) return false;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password || parsed.port) return false;
  if (parsed.search || parsed.hash) return false;
  if (!ALLOWED_FEISHU_WEBHOOK_HOSTS.has(parsed.hostname.toLowerCase())) return false;
  return FEISHU_WEBHOOK_PATH_RE.test(parsed.pathname);
}

/**
 * 脱敏展示飞书 Webhook URL，例如 `https://open.feishu.cn/open-apis/bot/v2/hook/****2517`。
 */
export function maskFeishuWebhookUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!isAllowedFeishuWebhookUrl(trimmed)) {
    return 'https://open.feishu.cn/open-apis/bot/v2/hook/****';
  }
  const parsed = new URL(trimmed);
  const segments = parsed.pathname.split('/');
  const token = segments[segments.length - 1] ?? '';
  const tail = token.length >= 4 ? token.slice(-4) : '';
  return `${parsed.origin}/open-apis/bot/v2/hook/****${tail}`;
}

export function isValidIanaTimeZone(tz: string): boolean {
  const trimmed = tz.trim();
  if (!trimmed || trimmed.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: trimmed });
    return true;
  } catch {
    return false;
  }
}

export const visibilityScheduleUpsertSchema = z.object({
  enabled: z.boolean(),
  cadence: z.enum(VISIBILITY_SCHEDULE_CADENCES).default('WEEKLY'),
  dayOfWeek: z.number().int().min(1).max(7).default(5),
  hour: z.number().int().min(0).max(23).default(12),
  minute: z.number().int().min(0).max(59).default(0),
  timezone: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .refine((value) => isValidIanaTimeZone(value), { message: '时区格式不合法' })
    .default('Asia/Shanghai'),
  productLineIds: z
    .array(z.string().trim().regex(VISIBILITY_ID_PATTERN, '产品线编号格式不正确'))
    .max(50)
    .default([]),
  engines: z.array(z.enum(VISIBILITY_ENGINE_KEYS)).max(VISIBILITY_ENGINE_KEYS.length).default([]),
  autoReportEnabled: z.boolean().optional().default(false),
  reportTitlePrefix: z.string().trim().max(80).nullable().optional(),
  feishuWebhookUrl: z
    .string()
    .trim()
    .max(512)
    .refine((value) => value === '' || isAllowedFeishuWebhookUrl(value), {
      message:
        '飞书 Webhook URL 仅支持 https://open.feishu.cn/open-apis/bot/v2/hook/... 或 open.larksuite.com',
    })
    .optional(),
  feishuSecret: z.string().trim().max(256).optional(),
  clearFeishuWebhook: z.boolean().optional().default(false),
  clearFeishuSecret: z.boolean().optional().default(false),
});

export type VisibilityScheduleUpsertInput = z.input<typeof visibilityScheduleUpsertSchema>;
export type ParsedVisibilityScheduleUpsertInput = z.infer<typeof visibilityScheduleUpsertSchema>;

export const visibilityScheduleTestWebhookSchema = z.object({
  feishuWebhookUrl: z
    .string()
    .trim()
    .max(512)
    .refine((value) => value === '' || isAllowedFeishuWebhookUrl(value), {
      message:
        '飞书 Webhook URL 仅支持 https://open.feishu.cn/open-apis/bot/v2/hook/... 或 open.larksuite.com',
    })
    .optional(),
  feishuSecret: z.string().trim().max(256).optional(),
  reportTitlePrefix: z.string().trim().max(80).nullable().optional(),
});

export type VisibilityScheduleTestWebhookInput = z.input<
  typeof visibilityScheduleTestWebhookSchema
>;
export type ParsedVisibilityScheduleTestWebhookInput = z.infer<
  typeof visibilityScheduleTestWebhookSchema
>;

export type VisibilityScheduleTestWebhookResponse = {
  ok: boolean;
  errorCode: number | null;
  message: string;
};

export type VisibilityScheduleRecord = {
  id: string | null;
  configured: boolean;
  brandId: string;
  brandMarketId: string;
  market: GeoMarket;
  enabled: boolean;
  cadence: VisibilityScheduleCadence;
  dayOfWeek: number;
  hour: number;
  minute: number;
  timezone: string;
  productLineIds: string[];
  engines: VisibilityEngineKey[];
  nextRunAt: string | null;
  lastTriggeredAt: string | null;
  lastStatus: VisibilityScheduleStatus | string | null;
  lastSkipReason: string | null;
  consecutiveSkips: number;
  autoReportEnabled: boolean;
  reportTitlePrefix: string | null;
  feishuWebhookConfigured: boolean;
  feishuWebhookMasked: string | null;
  feishuSecretConfigured: boolean;
  lastReportBatchId: string | null;
  lastReportId: string | null;
  lastReportPushStatus: VisibilityScheduleReportPushStatus | string | null;
  lastReportPushError: string | null;
  lastReportPushedAt: string | null;
  lastReportShareUrl: string | null;
  updatedAt: string | null;
};

export type VisibilityScheduleTimingConfig = {
  cadence: VisibilityScheduleCadence;
  dayOfWeek: number;
  hour: number;
  minute: number;
  timezone: string;
};

type ZonedWallParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  dayOfWeek: number; // 1 = Mon .. 7 = Sun
};

const WEEKDAY_SHORT_MAP: Record<string, number> = {
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
  Sun: 7,
};

function getZonedWallParts(date: Date, timeZone: string): ZonedWallParts {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    weekday: 'short',
  });
  const parts = formatter.formatToParts(date);
  const pick = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((item) => item.type === type)?.value ?? '';

  const year = Number(pick('year'));
  const month = Number(pick('month'));
  const day = Number(pick('day'));
  const hour = Number(pick('hour')) % 24;
  const minute = Number(pick('minute'));
  const second = Number(pick('second'));
  const dayOfWeek = WEEKDAY_SHORT_MAP[pick('weekday')] ?? 1;

  return { year, month, day, hour, minute, second, dayOfWeek };
}

function zonedWallTimeToUtc(
  wall: { year: number; month: number; day: number; hour: number; minute: number },
  timeZone: string,
): Date {
  const targetAsUtc = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, 0, 0);

  const first = getZonedWallParts(new Date(targetAsUtc), timeZone);
  const firstAsUtc = Date.UTC(
    first.year,
    first.month - 1,
    first.day,
    first.hour,
    first.minute,
    first.second,
    0,
  );
  const guess = targetAsUtc - (firstAsUtc - targetAsUtc);

  const second = getZonedWallParts(new Date(guess), timeZone);
  const secondAsUtc = Date.UTC(
    second.year,
    second.month - 1,
    second.day,
    second.hour,
    second.minute,
    second.second,
    0,
  );
  return new Date(targetAsUtc - (secondAsUtc - guess));
}

function addCalendarDays(
  year: number,
  month: number,
  day: number,
  deltaDays: number,
): { year: number; month: number; day: number } {
  const d = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
  };
}

function isoDayOfWeekUtc(year: number, month: number, day: number): number {
  const jsDay = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return jsDay === 0 ? 7 : jsDay;
}

function daysInMonthUtc(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function advanceMonthlyWeekdayDate(
  year: number,
  month: number,
  day: number,
  targetDayOfWeek: number,
): { year: number; month: number; day: number } {
  const ordinal = Math.ceil(day / 7); // 1st..5th occurrence of weekday in month
  const nextMonth = month === 12 ? 1 : month + 1;
  const nextYear = month === 12 ? year + 1 : year;
  const firstDow = isoDayOfWeekUtc(nextYear, nextMonth, 1);
  const firstMatchDay = 1 + ((targetDayOfWeek - firstDow + 7) % 7);
  const maxDay = daysInMonthUtc(nextYear, nextMonth);
  let targetDay = firstMatchDay + (ordinal - 1) * 7;
  while (targetDay > maxDay) {
    targetDay -= 7;
  }
  return { year: nextYear, month: nextMonth, day: targetDay };
}

function advanceWallDateByCadence(
  date: { year: number; month: number; day: number },
  cadence: VisibilityScheduleCadence,
  targetDayOfWeek: number,
): { year: number; month: number; day: number } {
  if (cadence === 'WEEKLY') {
    return addCalendarDays(date.year, date.month, date.day, 7);
  }
  if (cadence === 'BIWEEKLY') {
    return addCalendarDays(date.year, date.month, date.day, 14);
  }
  return advanceMonthlyWeekdayDate(date.year, date.month, date.day, targetDayOfWeek);
}

/**
 * Computes the next scheduled UTC execution timestamp strictly after `fromDate`.
 */
export function computeNextVisibilityScheduleRunAt(
  config: VisibilityScheduleTimingConfig,
  fromDate: Date = new Date(),
): Date {
  const nowParts = getZonedWallParts(fromDate, config.timezone);
  const deltaDays = (config.dayOfWeek - nowParts.dayOfWeek + 7) % 7;
  let wallDate = addCalendarDays(nowParts.year, nowParts.month, nowParts.day, deltaDays);
  let candidate = zonedWallTimeToUtc(
    { ...wallDate, hour: config.hour, minute: config.minute },
    config.timezone,
  );
  if (candidate.getTime() <= fromDate.getTime()) {
    wallDate =
      config.cadence === 'MONTHLY'
        ? advanceMonthlyWeekdayDate(wallDate.year, wallDate.month, wallDate.day, config.dayOfWeek)
        : addCalendarDays(wallDate.year, wallDate.month, wallDate.day, 7);
    candidate = zonedWallTimeToUtc(
      { ...wallDate, hour: config.hour, minute: config.minute },
      config.timezone,
    );
  }
  return candidate;
}

/**
 * Advances a due schedule's `nextRunAt` by one or more cadence intervals until strictly after `now`.
 * Prevents catch-up bursts after long downtime while preserving BIWEEKLY / MONTHLY phase alignment.
 */
export function computeNextRunAfterExecution(
  config: VisibilityScheduleTimingConfig,
  previousScheduledAt: Date,
  now: Date = new Date(),
): Date {
  const prevParts = getZonedWallParts(previousScheduledAt, config.timezone);
  let wallDate = { year: prevParts.year, month: prevParts.month, day: prevParts.day };
  for (let guard = 0; guard < 120; guard += 1) {
    wallDate = advanceWallDateByCadence(wallDate, config.cadence, config.dayOfWeek);
    const candidate = zonedWallTimeToUtc(
      { ...wallDate, hour: config.hour, minute: config.minute },
      config.timezone,
    );
    if (candidate.getTime() > now.getTime()) {
      return candidate;
    }
  }
  return computeNextVisibilityScheduleRunAt(config, now);
}

/**
 * Formats a deterministic period key in the schedule's timezone for idempotency keys:
 * - WEEKLY / BIWEEKLY -> ISO week key, e.g. `2026-W50`
 * - MONTHLY -> `2026-12`
 */
export function formatVisibilitySchedulePeriodKey(
  scheduledAt: Date,
  cadence: VisibilityScheduleCadence,
  timezone: string,
): string {
  const parts = getZonedWallParts(scheduledAt, timezone);
  if (cadence === 'MONTHLY') {
    return `${parts.year}-${String(parts.month).padStart(2, '0')}`;
  }
  // ISO 8601 week calculation on local calendar date
  const dateUtc = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  const dayNum = dateUtc.getUTCDay() || 7; // 1 = Mon .. 7 = Sun
  dateUtc.setUTCDate(dateUtc.getUTCDate() + 4 - dayNum);
  const isoYear = dateUtc.getUTCFullYear();
  const yearStart = new Date(Date.UTC(isoYear, 0, 1));
  const isoWeek = Math.ceil(((dateUtc.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${isoYear}-W${String(isoWeek).padStart(2, '0')}`;
}

export function formatVisibilityScheduleSummary(
  config: Pick<VisibilityScheduleTimingConfig, 'cadence' | 'dayOfWeek' | 'hour' | 'minute'>,
): string {
  const weekday =
    VISIBILITY_SCHEDULE_WEEKDAYS.find((item) => item.value === config.dayOfWeek)?.shortLabel ??
    '五';
  const hh = String(config.hour).padStart(2, '0');
  const mm = String(config.minute).padStart(2, '0');
  if (config.cadence === 'BIWEEKLY') {
    return `每两周${weekday} ${hh}:${mm}`;
  }
  if (config.cadence === 'MONTHLY') {
    return `每月周${weekday} ${hh}:${mm}`;
  }
  return `每周${weekday} ${hh}:${mm}`;
}

export function buildVisibilityScheduleIdempotencyKey(
  scheduleId: string,
  periodKey: string,
  productLineId?: string | null,
): string {
  return `schedule:${scheduleId}:${periodKey}:${productLineId?.trim() || 'default'}`;
}

export function buildVisibilityScheduleBatchId(scheduleId: string, periodKey: string): string {
  return `schedbatch:${scheduleId}:${periodKey}`;
}
