import { createHmac } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import {
  isAllowedFeishuWebhookUrl,
  type GeoMarket,
  type GeoRoiReportSummaryDto,
} from '@geomix/shared';

export type FeishuCardPayload = {
  config: {
    wide_screen_mode: boolean;
  };
  header: {
    template: string;
    title: {
      tag: 'plain_text';
      content: string;
    };
  };
  elements: Array<Record<string, unknown>>;
};

export type BuildFeishuWeeklyCardInput = {
  brandName: string;
  market: GeoMarket;
  titlePrefix?: string | null;
  periodStart: Date;
  periodEnd: Date;
  summary: GeoRoiReportSummaryDto;
  shareUrl: string;
  failedProductLines?: readonly string[];
};

export type BuildFeishuTestCardInput = {
  brandName: string;
  market: GeoMarket;
  titlePrefix?: string | null;
  shareUrl?: string | null;
};

export type FeishuSendResult = {
  ok: boolean;
  errorCode: number | null;
  message: string;
};

export type FeishuSendOptions = {
  webhookUrl: string;
  secret?: string | null;
  card: FeishuCardPayload;
  maxAttempts?: number;
  retryBaseDelayMs?: number;
  nowMs?: () => number;
  fetchImpl?: typeof fetch;
};

const FEISHU_TIMEOUT_MS = 10_000;
const NON_RETRYABLE_FEISHU_CODES = new Set([19001, 19002, 19021, 19022, 19024, 9499]);

/**
 * 飞书自定义机器人签名算法（官方文档）：
 * key = `${timestampSeconds}\n${secret}`, message = "" -> HMAC-SHA256 -> Base64
 */
export function signFeishuWebhook(timestampSeconds: number, secret: string): string {
  const stringToSign = `${timestampSeconds}\n${secret}`;
  return createHmac('sha256', stringToSign).update('').digest('base64');
}

function formatMonthDayShanghai(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${month}/${day}`;
}

function formatPct(pct: number): string {
  const safe = Number.isFinite(pct) ? pct : 0;
  return `${safe.toFixed(1)}%`;
}

function formatDeltaSuffix(deltaPp: number | null | undefined): string {
  if (typeof deltaPp !== 'number' || !Number.isFinite(deltaPp)) {
    return '（暂无上周基线）';
  }
  const sign = deltaPp > 0 ? '+' : '';
  return `（环比 ${sign}${deltaPp.toFixed(1)}pp）`;
}

export function resolveFeishuCardTitlePrefix(
  brandName: string,
  market: GeoMarket,
  customPrefix?: string | null,
): string {
  const trimmed = customPrefix?.trim();
  if (trimmed) return trimmed;
  const marketLabel = market === 'GLOBAL' ? '海外' : '国内';
  return `${brandName} ${marketLabel} GEO 观测`;
}

/**
 * 严格精简的中文老板直读飞书卡片：
 * 仅保留：1) 综合品牌提及率（含周环比）2) Top-1 首推率（含周环比）3) 各产品线简况 + 查看完整周报按钮。
 * 绝不包含点数消耗与本周新增内容/发布数。
 */
export function buildFeishuWeeklyReportCard(input: BuildFeishuWeeklyCardInput): FeishuCardPayload {
  const prefix = resolveFeishuCardTitlePrefix(input.brandName, input.market, input.titlePrefix);
  const periodLabel = `${formatMonthDayShanghai(input.periodStart)} ~ ${formatMonthDayShanghai(input.periodEnd)}`;
  const title = `${prefix}（${periodLabel}）`;

  const overallMentionPct = input.summary.overview.mentionRate * 100;
  const overallMentionDelta = input.summary.previousPeriod?.mentionRateDeltaPp ?? null;
  const overallTop1Pct = input.summary.overview.top1RatePct ?? 0;
  const overallTop1Delta = input.summary.previousPeriod?.top1RateDeltaPp ?? null;

  const productLines = input.summary.byProductLine ?? [];
  const lineRows =
    productLines.length > 0
      ? productLines.map((line) => {
          const mention = formatPct(line.mentionRate * 100);
          const delta = formatDeltaSuffix(line.mentionRateDeltaPp);
          const top1 = formatPct(line.top1RatePct);
          return `• **${line.productLineName}**：提及率 ${mention}${delta}｜Top-1 ${top1}`;
        })
      : [
          `• **品牌整体**：提及率 ${formatPct(overallMentionPct)}${formatDeltaSuffix(overallMentionDelta)}｜Top-1 ${formatPct(overallTop1Pct)}`,
        ];

  const elements: Array<Record<string, unknown>> = [
    {
      tag: 'div',
      fields: [
        {
          is_short: true,
          text: {
            tag: 'lark_md',
            content: `**综合品牌提及率**\n${formatPct(overallMentionPct)}${formatDeltaSuffix(overallMentionDelta)}`,
          },
        },
        {
          is_short: true,
          text: {
            tag: 'lark_md',
            content: `**Top-1 首推率**\n${formatPct(overallTop1Pct)}${formatDeltaSuffix(overallTop1Delta)}`,
          },
        },
      ],
    },
    { tag: 'hr' },
    {
      tag: 'div',
      text: {
        tag: 'lark_md',
        content: `**各产品线简况**\n${lineRows.join('\n')}`,
      },
    },
  ];

  const failedLines = (input.failedProductLines ?? []).map((s) => s.trim()).filter(Boolean);
  if (failedLines.length > 0) {
    elements.push({
      tag: 'note',
      elements: [
        {
          tag: 'plain_text',
          content: `异常备注：本轮部分产品线未完成或失败（${failedLines.join('、')}），建议回后台排查。`,
        },
      ],
    });
  }

  if (input.shareUrl.trim()) {
    elements.push({
      tag: 'action',
      actions: [
        {
          tag: 'button',
          type: 'primary',
          text: {
            tag: 'plain_text',
            content: '查看完整周报',
          },
          url: input.shareUrl.trim(),
        },
      ],
    });
  }

  return {
    config: { wide_screen_mode: true },
    header: {
      template: 'blue',
      title: {
        tag: 'plain_text',
        content: title,
      },
    },
    elements,
  };
}

export function buildFeishuTestCard(input: BuildFeishuTestCardInput): FeishuCardPayload {
  const prefix = resolveFeishuCardTitlePrefix(input.brandName, input.market, input.titlePrefix);
  const elements: Array<Record<string, unknown>> = [
    {
      tag: 'div',
      fields: [
        {
          is_short: true,
          text: {
            tag: 'lark_md',
            content: '**综合品牌提及率**\n38.5%（环比 +4.2pp）',
          },
        },
        {
          is_short: true,
          text: {
            tag: 'lark_md',
            content: '**Top-1 首推率**\n21.0%（环比 +2.0pp）',
          },
        },
      ],
    },
    { tag: 'hr' },
    {
      tag: 'div',
      text: {
        tag: 'lark_md',
        content:
          '**各产品线简况（示例）**\n• **示例产品线 A**：提及率 42.0%（环比 +5.0pp）｜Top-1 25.0%\n• **示例产品线 B**：提及率 35.0%（暂无上周基线）｜Top-1 17.0%',
      },
    },
    {
      tag: 'note',
      elements: [
        {
          tag: 'plain_text',
          content: '这是一条来自 GeoMix 的定时观测测试推送，用于验证飞书机器人连通性与签名校验。',
        },
      ],
    },
  ];

  if (input.shareUrl?.trim()) {
    elements.push({
      tag: 'action',
      actions: [
        {
          tag: 'button',
          type: 'primary',
          text: {
            tag: 'plain_text',
            content: '查看完整周报',
          },
          url: input.shareUrl.trim(),
        },
      ],
    });
  }

  return {
    config: { wide_screen_mode: true },
    header: {
      template: 'blue',
      title: {
        tag: 'plain_text',
        content: `${prefix}（测试推送）`,
      },
    },
    elements,
  };
}

function formatFeishuErrorHint(code: number | null, rawMsg: string): string {
  if (code === 19021) {
    return '飞书签名校验失败（19021），请检查签名密钥 Secret 是否与机器人配置一致';
  }
  if (code === 19024) {
    return '飞书自定义关键词校验未通过（19024），请调整标题前缀包含机器人关键词或改用签名校验';
  }
  if (code === 11232) {
    return '飞书机器人触发频控（11232），请稍后重试';
  }
  if (code !== null) {
    return `飞书返回错误（${code}）：${rawMsg || '推送失败'}`;
  }
  return rawMsg || '飞书推送失败';
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

@Injectable()
export class FeishuWebhookService {
  private readonly logger = new Logger(FeishuWebhookService.name);

  async sendCard(options: FeishuSendOptions): Promise<FeishuSendResult> {
    const webhookUrl = options.webhookUrl.trim();
    if (!isAllowedFeishuWebhookUrl(webhookUrl)) {
      return {
        ok: false,
        errorCode: null,
        message:
          '飞书 Webhook URL 不符合安全域名白名单（仅允许 open.feishu.cn / open.larksuite.com）',
      };
    }

    const secret = options.secret?.trim() || null;
    const maxAttempts = Math.max(1, Math.min(3, options.maxAttempts ?? 3));
    const retryBaseDelayMs = options.retryBaseDelayMs ?? 1_000;
    const nowFn = options.nowMs ?? (() => Date.now());
    const fetchFn = options.fetchImpl ?? fetch;

    let lastResult: FeishuSendResult = {
      ok: false,
      errorCode: null,
      message: '飞书推送失败',
    };

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const timestampSeconds = Math.floor(nowFn() / 1000);
      const body: Record<string, unknown> = {
        msg_type: 'interactive',
        card: options.card,
      };
      if (secret) {
        body.timestamp = String(timestampSeconds);
        body.sign = signFeishuWebhook(timestampSeconds, secret);
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), FEISHU_TIMEOUT_MS);

      try {
        const res = await fetchFn(webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          redirect: 'error',
          signal: controller.signal,
        });

        let parsed: Record<string, unknown> | null = null;
        try {
          parsed = (await res.json()) as Record<string, unknown>;
        } catch {
          parsed = null;
        }

        const rawCode =
          typeof parsed?.code === 'number'
            ? parsed.code
            : typeof parsed?.StatusCode === 'number'
              ? parsed.StatusCode
              : null;
        const rawMsg =
          typeof parsed?.msg === 'string'
            ? parsed.msg
            : typeof parsed?.StatusMessage === 'string'
              ? parsed.StatusMessage
              : '';

        if (res.ok && (rawCode === 0 || rawCode === null)) {
          return { ok: true, errorCode: 0, message: '飞书推送成功' };
        }

        lastResult = {
          ok: false,
          errorCode: rawCode,
          message: formatFeishuErrorHint(rawCode, rawMsg || `HTTP ${res.status}`),
        };

        if (
          (rawCode !== null && NON_RETRYABLE_FEISHU_CODES.has(rawCode)) ||
          (res.status >= 400 && res.status < 500 && res.status !== 429)
        ) {
          return lastResult;
        }
      } catch (err) {
        const isAbort = err instanceof Error && err.name === 'AbortError';
        lastResult = {
          ok: false,
          errorCode: null,
          message: isAbort ? '飞书推送超时（10s）' : '飞书推送网络请求异常',
        };
        this.logger.warn(
          `feishu webhook attempt ${attempt}/${maxAttempts} failed: ${lastResult.message}`,
        );
      } finally {
        clearTimeout(timer);
      }

      if (attempt < maxAttempts && retryBaseDelayMs > 0) {
        await sleep(retryBaseDelayMs * Math.pow(2, attempt - 1));
      }
    }

    return lastResult;
  }
}
