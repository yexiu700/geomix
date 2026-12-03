import {
  CHANNEL_PROVIDER_LABELS,
  L2_EXTENSION_PROVIDERS,
  PRICING_DEFAULTS,
  extractMissingFactSlots,
  isSafeDistributionHttpUrl,
  type ChannelConnectionDto,
  type ChannelProvider,
  type DistributionTaskStatus,
  type GeoBriefChannelRecommendation,
  type GeoMarket,
  type SupportedLocale,
} from '@geomix/shared';
import { authorizedRequest } from '../../lib/api';
import type { ArticleDistributionTaskItem } from '../../lib/distribution';
import { GatewayApiError, unwrapEnvelope } from '../../lib/envelope';

export type DistributionPrimaryStage = 'preflight' | 'generate' | 'task';

export type SelectableTargetOption = {
  key: string;
  group: 'L1' | 'L2_EXTENSION' | 'L3_COMMUNITY' | 'L3_PR';
  provider: ChannelProvider;
  connectionId?: string;
  channelLabel: string;
  description: string;
  siteBaseUrl?: string;
  connectionStatus?: ChannelConnectionDto['status'];
  targetLocale?: SupportedLocale | null;
  targetUrlHint?: string;
  recommendedPriority?: 'HIGH' | 'MEDIUM';
};

export type VariantDraftState = {
  variantTitle: string;
  variantSlug: string;
  variantMetaDesc: string;
  variantMarkdown: string;
  connectionId: string | null;
};

export type GeneratedPrShareInfo = {
  shareUrl: string;
  expiresAt: string;
};

export type ParsedFactSheet = {
  brandName?: string;
  category?: string;
  targetPrompt?: string;
  keyAngles: string[];
  verifiedFacts: Array<{ title: string; summary: string }>;
  competitorComparisonAngles: string[];
};

export const DEFAULT_GEO_VARIANT_UNIT_PRICE =
  PRICING_DEFAULTS.find((item) => item.action === 'geo_variant')?.unitPoints ?? 2;

export function formatDrawerError(err: unknown, fallback: string): string {
  if (err instanceof GatewayApiError) {
    return err.message || fallback;
  }
  if (err instanceof Error && err.message.trim()) {
    return err.message;
  }
  return fallback;
}

export function taskStatusTone(
  status: DistributionTaskStatus,
): 'cited' | 'info' | 'warning' | 'danger' | 'neutral' {
  switch (status) {
    case 'PUBLISHED':
      return 'cited';
    case 'PUBLISHING':
      return 'info';
    case 'DRAFT_PUSHED':
    case 'READY_TO_PUBLISH':
      return 'warning';
    case 'FAILED':
      return 'danger';
    default:
      return 'neutral';
  }
}

function isBlockedIpv4(host: string): boolean {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!match) return false;
  const a = Number(match[1]);
  const b = Number(match[2]);
  const c = Number(match[3]);
  const d = Number(match[4]);
  if (a > 255 || b > 255 || c > 255 || d > 255) return true;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true;
  return false;
}

function parseIpv6Groups(raw: string): number[] | null {
  const addr = (raw.toLowerCase().split('%')[0] ?? '').trim();
  if (!addr || !/^[0-9a-f:]+$/.test(addr)) return null;
  const parts = addr.split('::');
  if (parts.length > 2) return null;
  const left = parts[0] ? parts[0].split(':') : [];
  const right = parts.length === 2 && parts[1] ? parts[1].split(':') : [];
  const parsePart = (tokens: string[]): number[] | null => {
    const out: number[] = [];
    for (const token of tokens) {
      if (!/^[0-9a-f]{1,4}$/.test(token)) return null;
      out.push(Number.parseInt(token, 16));
    }
    return out;
  };
  const leftNums = parsePart(left);
  const rightNums = parsePart(right);
  if (!leftNums || !rightNums) return null;
  if (parts.length === 1) {
    return leftNums.length === 8 ? leftNums : null;
  }
  const missing = 8 - (leftNums.length + rightNums.length);
  if (missing < 1) return null;
  return [...leftNums, ...Array<number>(missing).fill(0), ...rightNums];
}

function isBlockedIpv6(unbracketedHost: string): boolean {
  const groups = parseIpv6Groups(unbracketedHost);
  if (!groups) return true;
  const allZero = groups.every((g) => g === 0);
  if (allZero) return true;
  const isLoopback = groups.slice(0, 7).every((g) => g === 0) && groups[7] === 1;
  if (isLoopback) return true;
  // IPv4-mapped IPv6 (::ffff:0:0/96) & IPv4-compatible IPv6 (::/96)
  if (groups.slice(0, 5).every((g) => g === 0) && (groups[5] === 0xffff || groups[5] === 0)) {
    return true;
  }
  // Link-local fe80::/10, ULA fc00::/7 (fc00::/8 & fd00::/8), multicast ff00::/8
  const first = groups[0] ?? 0;
  if ((first & 0xffc0) === 0xfe80) return true;
  if ((first & 0xfe00) === 0xfc00) return true;
  if ((first & 0xff00) === 0xff00) return true;
  return false;
}

export function isSafePublicExternalHttpUrl(
  raw: string,
  options?: { requireHttps?: boolean },
): boolean {
  if (!isSafeDistributionHttpUrl(raw)) return false;
  const trimmed = raw.trim();
  const authorityMatch = /^https?:\/\/([^/?#]+)/i.exec(trimmed);
  if (!authorityMatch?.[1]) return false;
  const authority = authorityMatch[1];
  if (authority.includes('@')) return false;
  const rawHost = authority.startsWith('[')
    ? authority.slice(0, authority.indexOf(']') + 1).toLowerCase()
    : (authority.split(':')[0] ?? '').replace(/\.+$/, '').toLowerCase();
  if (!rawHost) return false;
  if (!rawHost.startsWith('[')) {
    if (!rawHost.includes('.')) return false;
    const labels = rawHost.split('.');
    const allNumericOrHex = labels.every((lbl) => /^(?:0x[0-9a-f]+|\d+)$/i.test(lbl));
    if (
      allNumericOrHex &&
      (labels.length !== 4 || labels.some((lbl) => !/^(?:0|[1-9]\d{0,2})$/.test(lbl)))
    ) {
      return false;
    }
  }

  try {
    const parsed = new URL(trimmed);
    if (options?.requireHttps && parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    const rawParsedHost = parsed.hostname.toLowerCase().replace(/\.+$/, '');
    if (!rawParsedHost) return false;

    if (rawParsedHost.startsWith('[') && rawParsedHost.endsWith(']')) {
      return !isBlockedIpv6(rawParsedHost.slice(1, -1));
    }
    if (rawParsedHost.includes(':')) {
      return !isBlockedIpv6(rawParsedHost);
    }
    if (
      rawParsedHost === 'localhost' ||
      rawParsedHost.endsWith('.localhost') ||
      rawParsedHost.endsWith('.local') ||
      rawParsedHost.endsWith('.internal') ||
      rawParsedHost.endsWith('.localdomain') ||
      rawParsedHost.endsWith('.home.arpa')
    ) {
      return false;
    }
    if (!rawParsedHost.includes('.')) return false;
    if (isBlockedIpv4(rawParsedHost)) return false;
    return true;
  } catch {
    return false;
  }
}

export function readStringArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
}

export function parseFactSheet(extras: Record<string, unknown>): ParsedFactSheet | null {
  const raw = extras.factSheet;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const verifiedFacts: Array<{ title: string; summary: string }> = [];
  if (Array.isArray(obj.verifiedFacts)) {
    for (const item of obj.verifiedFacts) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      if (typeof rec.title === 'string' && typeof rec.summary === 'string') {
        verifiedFacts.push({ title: rec.title, summary: rec.summary });
      }
    }
  }
  return {
    brandName: typeof obj.brandName === 'string' ? obj.brandName : undefined,
    category: typeof obj.category === 'string' ? obj.category : undefined,
    targetPrompt: typeof obj.targetPrompt === 'string' ? obj.targetPrompt : undefined,
    keyAngles: readStringArray(obj.keyAngles),
    verifiedFacts,
    competitorComparisonAngles: readStringArray(obj.competitorComparisonAngles),
  };
}

export function buildDraftFromTask(task: ArticleDistributionTaskItem): VariantDraftState {
  return {
    variantTitle: task.variantTitle,
    variantSlug: task.variantSlug ?? '',
    variantMetaDesc: task.variantMetaDesc ?? '',
    variantMarkdown: task.variantMarkdown,
    connectionId: task.connectionId,
  };
}

export function findMatchingRecommendation(
  provider: ChannelProvider,
  recommendations: readonly GeoBriefChannelRecommendation[],
): GeoBriefChannelRecommendation | undefined {
  const direct = recommendations.find((r) => r.providerHint === provider);
  if (direct) return direct;
  const lower = (s: string) => s.toLowerCase();
  if (provider === 'REDDIT_ASSIST') {
    return recommendations.find((r) => lower(r.channel).includes('reddit'));
  }
  if (provider === 'QUORA_ASSIST') {
    return recommendations.find((r) => lower(r.channel).includes('quora'));
  }
  if (provider === 'SOCIAL_THREAD_ASSIST') {
    return recommendations.find(
      (r) =>
        lower(r.channel).includes('linkedin') ||
        lower(r.channel).includes('x') ||
        lower(r.channel).includes('twitter') ||
        r.channel.includes('社媒'),
    );
  }
  if (provider === 'ZHIHU_EXT') {
    return recommendations.find((r) => r.channel.includes('知乎'));
  }
  if (provider === 'TOUTIAO_EXT') {
    return recommendations.find((r) => r.channel.includes('头条'));
  }
  if (provider === 'SMZDM_EXT') {
    return recommendations.find((r) => r.channel.includes('值得买'));
  }
  if (provider === 'CN_COMMUNITY_ASSIST') {
    return recommendations.find(
      (r) =>
        r.channel.includes('知乎') || r.channel.includes('值得买') || r.channel.includes('社区'),
    );
  }
  if (provider === 'PR_PACKET') {
    return recommendations.find(
      (r) =>
        lower(r.channel).includes('pr') ||
        lower(r.channel).includes('kol') ||
        r.channel.includes('媒体') ||
        r.channel.includes('评测'),
    );
  }
  return undefined;
}

export function buildSelectableTargetOptions(
  connections: readonly ChannelConnectionDto[],
  effectiveRecommendedChannels: readonly GeoBriefChannelRecommendation[],
  market: GeoMarket,
): SelectableTargetOption[] {
  const list: SelectableTargetOption[] = [];

  // Group 1: Connected L1 Official Sites
  for (const conn of connections) {
    if (conn.status === 'DISABLED') continue;
    list.push({
      key: `l1:${conn.id}`,
      group: 'L1',
      provider: conn.provider,
      connectionId: conn.id,
      channelLabel: conn.displayName,
      description: CHANNEL_PROVIDER_LABELS[conn.provider] ?? conn.provider,
      siteBaseUrl: conn.siteBaseUrl,
      connectionStatus: conn.status,
      targetLocale: conn.targetLocale ?? null,
    });
  }

  // Group 1.5 (CN Only): L2 Chrome Extension Draft Queue
  if (market === 'CN') {
    for (const provider of L2_EXTENSION_PROVIDERS) {
      const rec = findMatchingRecommendation(provider, effectiveRecommendedChannels);
      const firstSafeCitedUrl = rec?.citedExampleUrls?.find((u) => isSafePublicExternalHttpUrl(u));
      list.push({
        key: `l2:${provider}`,
        group: 'L2_EXTENSION',
        provider,
        channelLabel: CHANNEL_PROVIDER_LABELS[provider],
        description:
          '入队至 Chrome 扩展待发草稿队列，自动填充平台草稿箱，人工核对后手动发布并回传链接',
        targetUrlHint: firstSafeCitedUrl,
        recommendedPriority: rec?.priority,
      });
    }
  }

  // Group 2: L3 Community Assist (Market-specific, human-assist only)
  const communityProviders: ChannelProvider[] =
    market === 'GLOBAL'
      ? ['REDDIT_ASSIST', 'QUORA_ASSIST', 'SOCIAL_THREAD_ASSIST']
      : ['CN_COMMUNITY_ASSIST'];

  for (const provider of communityProviders) {
    const rec = findMatchingRecommendation(provider, effectiveRecommendedChannels);
    const firstSafeCitedUrl = rec?.citedExampleUrls?.find((u) => isSafePublicExternalHttpUrl(u));
    list.push({
      key: `l3:${provider}`,
      group: 'L3_COMMUNITY',
      provider,
      channelLabel: CHANNEL_PROVIDER_LABELS[provider],
      description:
        provider === 'CN_COMMUNITY_ASSIST'
          ? '生成知乎 / 什么值得买去广告评测讨论稿，人工合规辅发 · 不自动发帖'
          : '生成去营销高价值讨论稿与防封自检清单，人工合规辅发 · 不自动发帖',
      targetUrlHint: firstSafeCitedUrl,
      recommendedPriority: rec?.priority,
    });
  }

  // Group 3: L3 External PR / KOL Media Packet
  const prRec = findMatchingRecommendation('PR_PACKET', effectiveRecommendedChannels);
  list.push({
    key: 'l3:PR_PACKET',
    group: 'L3_PR',
    provider: 'PR_PACKET',
    channelLabel: CHANNEL_PROVIDER_LABELS.PR_PACKET,
    description: '生成结构化事实清单与 30 天免登录外部供稿页，支持媒体 / KOL 回传上线链接',
    recommendedPriority: prRec?.priority,
  });

  return list;
}

export async function fetchLiveGeoVariantUnitPrice(): Promise<number> {
  if (typeof window === 'undefined') return DEFAULT_GEO_VARIANT_UNIT_PRICE;
  try {
    const response = await authorizedRequest(window.sessionStorage, 'GET', '/pricing');
    const data = await unwrapEnvelope<{
      items: Array<{ action: string; unitPoints: number; enabled?: boolean }>;
    }>(response);
    const row = data.items.find((item) => item.action === 'geo_variant');
    if (
      row &&
      typeof row.unitPoints === 'number' &&
      Number.isFinite(row.unitPoints) &&
      row.unitPoints >= 0
    ) {
      return row.unitPoints;
    }
  } catch {
    // Fallback gracefully for expired/readOnly tenant (403) or network failure
  }
  return DEFAULT_GEO_VARIANT_UNIT_PRICE;
}

export function resolveQuickRegisterPlaceholder(
  market: GeoMarket,
  provider: ChannelProvider,
): string {
  switch (provider) {
    case 'ZHIHU_EXT':
      return '粘贴人工发帖后的公开链接，例如 https://www.zhihu.com/question/...';
    case 'TOUTIAO_EXT':
      return '粘贴人工发帖后的公开链接，例如 https://www.toutiao.com/article/...';
    case 'SMZDM_EXT':
      return '粘贴人工发帖后的公开链接，例如 https://post.smzdm.com/p/...';
    case 'WECHAT_OFFICIAL':
      return '粘贴公众号文章公开链接，例如 https://mp.weixin.qq.com/s/...';
    case 'CN_COMMUNITY_ASSIST':
      return '粘贴人工发帖后的公开链接，例如 https://www.zhihu.com/question/...';
    case 'REDDIT_ASSIST':
      return '粘贴人工发帖后的公开链接，例如 https://www.reddit.com/r/...';
    case 'QUORA_ASSIST':
      return '粘贴人工发帖后的公开链接，例如 https://www.quora.com/...';
    case 'SOCIAL_THREAD_ASSIST':
      return '粘贴人工发帖后的公开链接，例如 https://www.linkedin.com/posts/...';
    default:
      return market === 'CN'
        ? '粘贴人工发帖后的公开链接，例如 https://www.zhihu.com/question/...'
        : '粘贴人工发帖后的公开链接，例如 https://www.reddit.com/r/...';
  }
}

export function collectPrTaskMissingFactSlots(
  task: ArticleDistributionTaskItem,
  draft?: { variantTitle?: string; variantMarkdown?: string },
) {
  const parts: string[] = [
    draft?.variantTitle ?? task.variantTitle,
    draft?.variantMarkdown ?? task.variantMarkdown,
  ];
  const extras = task.variantExtrasJson;
  if (extras && typeof extras === 'object' && !Array.isArray(extras)) {
    const factSheetRaw = (extras as Record<string, unknown>).factSheet;
    if (factSheetRaw && typeof factSheetRaw === 'object' && !Array.isArray(factSheetRaw)) {
      const verifiedFacts = (factSheetRaw as Record<string, unknown>).verifiedFacts;
      if (Array.isArray(verifiedFacts)) {
        for (const item of verifiedFacts) {
          if (item && typeof item === 'object' && !Array.isArray(item)) {
            const summary = (item as Record<string, unknown>).summary;
            if (typeof summary === 'string' && summary.trim()) {
              parts.push(summary);
            }
          }
        }
      }
    }
  }
  return extractMissingFactSlots(parts.join('\n'));
}
