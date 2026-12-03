import {
  type ChannelProvider,
  type CitationSourceKind,
  classifyCitationSource,
  containsCjk,
  type GeoBriefChannelRecommendation,
  type GeoMarket,
  isNoiseCitationUrl,
  isNonEditorialOutreachDomain,
  matchesDomain,
  NON_EDITORIAL_PR_OUTREACH_DOMAINS,
  recommendChannelsForMarket,
} from '@geomix/shared';
import {
  canonicalizeCitationUrlKey,
  cleanCitationExampleUrl,
  collectCompetitorNameTokens,
  collectNormalizedCompetitorDomains,
  domainMatchesCompetitorIdentity,
  hasPrivateOrInternalUrlHost,
  isCnOnlyDomain,
  isEcommerceDomain,
  isOwnedDomain,
  isSafePublicCitationHost,
  isSafePublicCitationUrl,
  safeNormalizeCitationDomain,
} from './briefs-citation-url';
import { type BriefSynthesisContext, summarizeCitationKinds } from './briefs-types';

const CN_OTHER_UGC_DOMAINS = [
  'bilibili.com',
  'b23.tv',
  'weibo.com',
  'weibo.cn',
  'tieba.baidu.com',
  'douban.com',
  'hupu.com',
  'v2ex.com',
  'juejin.cn',
  'csdn.net',
  'segmentfault.com',
  'oschina.net',
  'nga.cn',
  'ngabbs.com',
  'kuaishou.com',
  'jianshu.com',
  'cnblogs.com',
] as const;

const GLOBAL_SOCIAL_THREAD_DOMAINS = [
  'linkedin.com',
  'x.com',
  'twitter.com',
  'threads.net',
  'bsky.app',
] as const;

const GLOBAL_REVIEW_PLATFORM_DOMAINS = [
  'trustpilot.com',
  'g2.com',
  'capterra.com',
  'producthunt.com',
  'trustradius.com',
  'getapp.com',
] as const;

export function inferProviderHintForChannel(channel: string, market: GeoMarket): ChannelProvider {
  const lower = channel.trim().toLowerCase();
  if (lower.includes('reddit')) return 'REDDIT_ASSIST';
  if (lower.includes('quora')) return 'QUORA_ASSIST';
  if (
    lower.includes('linkedin') ||
    lower.includes('twitter') ||
    lower.includes('/ x') ||
    lower.includes('x /') ||
    lower.includes('social thread')
  ) {
    return 'SOCIAL_THREAD_ASSIST';
  }
  if (
    lower.includes('trustpilot') ||
    lower.includes('g2') ||
    lower.includes('review media') ||
    lower.includes('pr') ||
    lower.includes('kol') ||
    lower.includes('评测媒体') ||
    lower.includes('行业媒体')
  ) {
    return 'PR_PACKET';
  }
  if (
    lower.includes('blog') ||
    lower.includes('docs') ||
    lower.includes('官网') ||
    lower.includes('独立站')
  ) {
    return 'WORDPRESS';
  }
  if (
    lower.includes('知乎') ||
    lower.includes('什么值得买') ||
    lower.includes('小红书') ||
    lower.includes('字节头条') ||
    lower.includes('抖音') ||
    lower.includes('微信') ||
    lower.includes('中文社区')
  ) {
    return 'CN_COMMUNITY_ASSIST';
  }
  return market === 'GLOBAL' ? 'WORDPRESS' : 'CN_COMMUNITY_ASSIST';
}

type CitationChannelBucket = {
  channel: string;
  providerHint: ChannelProvider;
  kind: 'community' | 'social' | 'review' | 'media' | 'competitor';
  citationCount: number;
  bestPosition: number;
  containsSourceCitationUrl: boolean;
  domains: Set<string>;
  urlMap: Map<
    string,
    {
      url: string;
      count: number;
      bestPosition: number;
      isAuthority: number;
    }
  >;
};

function classifyCitationDomainToChannel(
  domain: string,
  sourceKind: CitationSourceKind,
  market: GeoMarket,
): { channel: string; providerHint: ChannelProvider; kind: CitationChannelBucket['kind'] } | null {
  if (isNonEditorialOutreachDomain(domain)) {
    return null;
  }

  if (market === 'GLOBAL') {
    if (isCnOnlyDomain(domain)) return null;
    if (matchesDomain(domain, 'reddit.com')) {
      return { channel: 'Reddit', providerHint: 'REDDIT_ASSIST', kind: 'community' };
    }
    if (matchesDomain(domain, 'quora.com')) {
      return { channel: 'Quora', providerHint: 'QUORA_ASSIST', kind: 'community' };
    }
    if (GLOBAL_SOCIAL_THREAD_DOMAINS.some((d) => matchesDomain(domain, d))) {
      return { channel: 'LinkedIn / X', providerHint: 'SOCIAL_THREAD_ASSIST', kind: 'social' };
    }
    if (GLOBAL_REVIEW_PLATFORM_DOMAINS.some((d) => matchesDomain(domain, d))) {
      return { channel: 'Trustpilot/G2', providerHint: 'PR_PACKET', kind: 'review' };
    }
    if (sourceKind === 'COMPETITOR') {
      return {
        channel: 'Independent Blog/Docs (llms.txt + JSON-LD)',
        providerHint: 'WORDPRESS',
        kind: 'competitor',
      };
    }
    if (sourceKind === 'AUTHORITY') {
      return { channel: 'Independent Review Media', providerHint: 'PR_PACKET', kind: 'media' };
    }
    return null;
  }

  // CN market
  if (matchesDomain(domain, 'zhihu.com')) {
    return { channel: '知乎', providerHint: 'CN_COMMUNITY_ASSIST', kind: 'community' };
  }
  if (matchesDomain(domain, 'smzdm.com')) {
    return { channel: '什么值得买', providerHint: 'CN_COMMUNITY_ASSIST', kind: 'community' };
  }
  if (matchesDomain(domain, 'xiaohongshu.com') || matchesDomain(domain, 'xhslink.com')) {
    return { channel: '小红书', providerHint: 'CN_COMMUNITY_ASSIST', kind: 'community' };
  }
  if (matchesDomain(domain, 'toutiao.com') || matchesDomain(domain, 'douyin.com')) {
    return { channel: '字节头条/抖音图文', providerHint: 'CN_COMMUNITY_ASSIST', kind: 'community' };
  }
  if (matchesDomain(domain, 'mp.weixin.qq.com') || matchesDomain(domain, 'weixin.qq.com')) {
    return { channel: '微信公众号', providerHint: 'CN_COMMUNITY_ASSIST', kind: 'community' };
  }
  if (matchesDomain(domain, 'reddit.com')) {
    return { channel: 'Reddit', providerHint: 'REDDIT_ASSIST', kind: 'community' };
  }
  if (matchesDomain(domain, 'quora.com')) {
    return { channel: 'Quora', providerHint: 'QUORA_ASSIST', kind: 'community' };
  }
  if (GLOBAL_SOCIAL_THREAD_DOMAINS.some((d) => matchesDomain(domain, d))) {
    return { channel: 'LinkedIn / X', providerHint: 'SOCIAL_THREAD_ASSIST', kind: 'social' };
  }
  if (CN_OTHER_UGC_DOMAINS.some((d) => matchesDomain(domain, d))) {
    return { channel: '中文社区问答', providerHint: 'CN_COMMUNITY_ASSIST', kind: 'community' };
  }
  if (sourceKind === 'COMPETITOR') {
    return { channel: '官网', providerHint: 'WORDPRESS', kind: 'competitor' };
  }
  if (sourceKind === 'AUTHORITY') {
    return { channel: '第三方评测媒体', providerHint: 'PR_PACKET', kind: 'media' };
  }
  return null;
}

function buildEvidenceBackedChannelReason(
  bucket: CitationChannelBucket,
  market: GeoMarket,
): string {
  const domainsSample = [...bucket.domains].slice(0, 3).join(', ');
  const count = bucket.citationCount;
  if (market === 'GLOBAL') {
    if (bucket.kind === 'competitor') {
      return `AI engines cited competitor domains ${count} ${count === 1 ? 'time' : 'times'} (${domainsSample}) for this prompt; publish a structured, JSON-LD backed comparison guide on your owned blog/docs.`;
    }
    if (bucket.kind === 'media' || bucket.kind === 'review') {
      return `AI engines cited ${bucket.channel} ${count} ${count === 1 ? 'time' : 'times'} (${domainsSample}) for this prompt; share a verified PR/KOL fact packet to earn objective editorial coverage.`;
    }
    return `AI engines cited ${bucket.channel} ${count} ${count === 1 ? 'time' : 'times'} (${domainsSample}) for this prompt; prioritize compliant, non-promotional participation targeting these cited discussions.`;
  }

  if (bucket.kind === 'competitor') {
    return `该问句下 AI 引擎共引用 ${count} 次竞品官网内容（${domainsSample}），建议优先在自有官网发布带结构化参数表与 JSON-LD 的深度对照页进行反制。`;
  }
  if (bucket.kind === 'media') {
    return `该问句下 AI 引擎共引用 ${count} 次第三方评测媒体（${domainsSample}），建议输出标准媒体/KOL 事实协作包切入高权重评测信源。`;
  }
  return `该问句下 AI 引擎共引用 ${count} 次 ${bucket.channel} 相关讨论/内容（${domainsSample}），建议优先产出合规实测内容切入高引用信源。`;
}

export function aggregateCitationDrivenChannels(
  ctx: BriefSynthesisContext,
): GeoBriefChannelRecommendation[] {
  const normalizedOwnedDomains = (ctx.ownedDomains ?? [])
    .map((d) => safeNormalizeCitationDomain(d))
    .filter((d): d is string => Boolean(d));
  const normalizedCompetitorDomains = collectNormalizedCompetitorDomains(ctx);
  const competitorNames = collectCompetitorNameTokens(ctx);
  const sourceCitationKey =
    ctx.sourceCitationUrl && isSafePublicCitationUrl(ctx.sourceCitationUrl)
      ? canonicalizeCitationUrlKey(cleanCitationExampleUrl(ctx.sourceCitationUrl))
      : null;

  const buckets = new Map<string, CitationChannelBucket>();

  for (const cite of ctx.citations) {
    if (cite.sourceKind === 'OWNED' || cite.sourceKind === 'ECOMMERCE') {
      continue;
    }
    const trimmedRawUrl = cite.url.trim();
    if (trimmedRawUrl && isNoiseCitationUrl(trimmedRawUrl)) {
      continue;
    }
    if (
      trimmedRawUrl &&
      /^[a-z][a-z0-9+.-]*:/i.test(trimmedRawUrl) &&
      !/^https?:/i.test(trimmedRawUrl)
    ) {
      continue;
    }
    const rawUrl = trimmedRawUrl ? cleanCitationExampleUrl(trimmedRawUrl) : '';
    if (rawUrl && (isNoiseCitationUrl(rawUrl) || hasPrivateOrInternalUrlHost(rawUrl))) {
      continue;
    }
    const urlDomain = rawUrl ? safeNormalizeCitationDomain(rawUrl) : '';
    if (urlDomain) {
      if (
        !isSafePublicCitationHost(urlDomain) ||
        isEcommerceDomain(urlDomain) ||
        (ctx.market === 'GLOBAL' && isCnOnlyDomain(urlDomain)) ||
        isOwnedDomain(urlDomain, normalizedOwnedDomains)
      ) {
        continue;
      }
    }
    const domain = urlDomain || safeNormalizeCitationDomain(cite.domain);
    if (!domain || !isSafePublicCitationHost(domain)) continue;
    if (isEcommerceDomain(domain) || isNonEditorialOutreachDomain(rawUrl || domain)) {
      continue;
    }
    if (isOwnedDomain(domain, normalizedOwnedDomains)) {
      continue;
    }

    const reclassifiedKind = classifyCitationSource(rawUrl || domain, {
      ownedDomains: normalizedOwnedDomains,
      competitorDomains: normalizedCompetitorDomains,
    });
    const baseKind = reclassifiedKind !== 'OTHER' ? reclassifiedKind : cite.sourceKind;
    if (baseKind === 'OWNED' || baseKind === 'ECOMMERCE') {
      continue;
    }
    const effectiveSourceKind: CitationSourceKind =
      domainMatchesCompetitorIdentity(domain, normalizedCompetitorDomains, competitorNames) ||
      baseKind === 'COMPETITOR'
        ? 'COMPETITOR'
        : baseKind;

    const mapped = classifyCitationDomainToChannel(domain, effectiveSourceKind, ctx.market);
    if (!mapped) continue;

    const bucketKey = mapped.channel.toLowerCase();
    let bucket = buckets.get(bucketKey);
    if (!bucket) {
      bucket = {
        channel: mapped.channel,
        providerHint: mapped.providerHint,
        kind: mapped.kind,
        citationCount: 0,
        bestPosition: Number.POSITIVE_INFINITY,
        containsSourceCitationUrl: false,
        domains: new Set<string>(),
        urlMap: new Map(),
      };
      buckets.set(bucketKey, bucket);
    }

    const pos =
      typeof cite.position === 'number' && Number.isFinite(cite.position) && cite.position > 0
        ? cite.position
        : 999;
    bucket.citationCount += 1;
    if (pos < bucket.bestPosition) {
      bucket.bestPosition = pos;
    }
    bucket.domains.add(domain);

    if (urlDomain && isSafePublicCitationUrl(rawUrl)) {
      const urlKey = canonicalizeCitationUrlKey(rawUrl);
      if (urlKey) {
        if (sourceCitationKey && urlKey === sourceCitationKey) {
          bucket.containsSourceCitationUrl = true;
        }
        const existingUrl = bucket.urlMap.get(urlKey);
        const isAuthority = cite.sourceKind === 'AUTHORITY' ? 1 : 0;
        if (existingUrl) {
          existingUrl.count += 1;
          if (pos < existingUrl.bestPosition) {
            existingUrl.bestPosition = pos;
          }
          if (isAuthority > existingUrl.isAuthority) {
            existingUrl.isAuthority = isAuthority;
          }
        } else {
          bucket.urlMap.set(urlKey, {
            url: rawUrl,
            count: 1,
            bestPosition: pos,
            isAuthority,
          });
        }
      }
    }
  }

  if (buckets.size === 0) {
    return [];
  }

  const boundProviders = new Set<ChannelProvider>(ctx.boundChannelProviders ?? []);
  const rankedBuckets = [...buckets.values()].sort((a, b) => {
    const aHigh = a.citationCount >= 2 || a.containsSourceCitationUrl ? 1 : 0;
    const bHigh = b.citationCount >= 2 || b.containsSourceCitationUrl ? 1 : 0;
    const aBound = boundProviders.has(a.providerHint) ? 1 : 0;
    const bBound = boundProviders.has(b.providerHint) ? 1 : 0;
    return (
      b.citationCount - a.citationCount ||
      bHigh - aHigh ||
      bBound - aBound ||
      a.bestPosition - b.bestPosition ||
      a.channel.localeCompare(b.channel)
    );
  });

  const result: GeoBriefChannelRecommendation[] = [];
  const seenChannels = new Set<string>();

  for (const bucket of rankedBuckets.slice(0, 3)) {
    const key = bucket.channel.toLowerCase();
    if (seenChannels.has(key)) continue;
    seenChannels.add(key);

    const priority: 'HIGH' | 'MEDIUM' =
      bucket.citationCount >= 2 || bucket.containsSourceCitationUrl ? 'HIGH' : 'MEDIUM';

    const topUrls = [...bucket.urlMap.values()]
      .sort(
        (a, b) =>
          b.count - a.count ||
          a.bestPosition - b.bestPosition ||
          b.isAuthority - a.isAuthority ||
          a.url.localeCompare(b.url),
      )
      .slice(0, 3)
      .map((u) => u.url);

    result.push({
      channel: bucket.channel,
      reason: buildEvidenceBackedChannelReason(bucket, ctx.market).slice(0, 300),
      providerHint: bucket.providerHint,
      priority,
      ...(topUrls.length > 0 ? { citedExampleUrls: topUrls } : {}),
    });
  }

  // 补充自有站点锚点渠道（若尚未包含且总数 < 4），确保商家始终拥有 L1 自有阵地承接选项
  const ownedChannelName =
    ctx.market === 'GLOBAL' ? 'Independent Blog/Docs (llms.txt + JSON-LD)' : '官网';
  if (!seenChannels.has(ownedChannelName.toLowerCase()) && result.length < 4) {
    seenChannels.add(ownedChannelName.toLowerCase());
    result.push({
      channel: ownedChannelName,
      reason:
        ctx.market === 'GLOBAL'
          ? 'Publish a canonical structured guide with JSON-LD and llms.txt on your owned site to anchor brand truth for AI crawlers.'
          : '在自有官网同步发布含结构化参数表与 FAQ 的权威长文，沉淀长期可控的 AI 抓取主阵地。',
      providerHint: 'WORDPRESS',
      priority: 'MEDIUM',
    });
  }

  return result;
}

export function buildCitationDrivenRecommendedChannels(
  ctx: BriefSynthesisContext,
): GeoBriefChannelRecommendation[] {
  const citationBacked = aggregateCitationDrivenChannels(ctx);
  if (citationBacked.length > 0) {
    return citationBacked;
  }

  const citationCounts = summarizeCitationKinds(ctx.citations);
  const fallback = recommendChannelsForMarket(ctx.market, {
    sourceType: ctx.sourceType,
    socialCitations: citationCounts.SOCIAL,
    authorityCitations: citationCounts.AUTHORITY,
    competitorCitations: citationCounts.COMPETITOR,
    ecommerceCitations: citationCounts.ECOMMERCE,
    citationsEmpty: ctx.citations.length === 0,
    ...(ctx.boundChannelProviders && ctx.boundChannelProviders.length > 0
      ? { boundChannelProviders: ctx.boundChannelProviders }
      : {}),
  });

  const seen = new Set<string>();
  const enriched: GeoBriefChannelRecommendation[] = [];
  for (let idx = 0; idx < fallback.length; idx += 1) {
    const item = fallback[idx]!;
    const key = item.channel.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    enriched.push({
      channel: item.channel,
      reason: item.reason,
      providerHint: item.providerHint ?? inferProviderHintForChannel(item.channel, ctx.market),
      priority: item.priority ?? (idx === 0 ? 'HIGH' : 'MEDIUM'),
    });
  }
  return enriched;
}

function textMentionsBlockedOutreachTarget(
  rec: GeoBriefChannelRecommendation,
  competitorDomains: readonly string[],
  competitorNames: readonly string[],
): boolean {
  if (rec.providerHint === 'WORDPRESS') {
    return false;
  }
  const combined = [rec.channel, rec.reason, ...(rec.citedExampleUrls ?? [])].join(' ');
  const combinedLower = combined.toLowerCase();

  for (const blocked of NON_EDITORIAL_PR_OUTREACH_DOMAINS) {
    if (combinedLower.includes(blocked)) {
      return true;
    }
  }
  for (const dom of competitorDomains) {
    if (combinedLower.includes(dom)) {
      return true;
    }
  }
  for (const url of rec.citedExampleUrls ?? []) {
    const dom = safeNormalizeCitationDomain(url);
    if (
      dom &&
      (isNonEditorialOutreachDomain(dom) ||
        domainMatchesCompetitorIdentity(dom, competitorDomains, competitorNames))
    ) {
      return true;
    }
  }

  const isEditorialOutreach =
    rec.providerHint === 'PR_PACKET' ||
    rec.channel.includes('Independent Review Media') ||
    rec.channel.includes('第三方评测媒体');
  if (isEditorialOutreach) {
    for (const name of competitorNames) {
      const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = containsCjk(name)
        ? new RegExp(escaped, 'i')
        : new RegExp(`(?:^|[^a-z0-9])${escaped}(?:[^a-z0-9]|$)`, 'i');
      if (re.test(combined)) {
        return true;
      }
    }
  }
  return false;
}

export function sanitizeRecommendedChannels(
  channels: readonly GeoBriefChannelRecommendation[],
  ctx: BriefSynthesisContext,
): GeoBriefChannelRecommendation[] {
  const competitorDomains = collectNormalizedCompetitorDomains(ctx);
  const competitorNames = collectCompetitorNameTokens(ctx);
  const filtered: GeoBriefChannelRecommendation[] = [];
  for (const rec of channels) {
    if (rec.providerHint === 'WORDPRESS') {
      filtered.push(rec);
      continue;
    }
    let candidate = rec;
    if (rec.citedExampleUrls && rec.citedExampleUrls.length > 0) {
      const cleanUrls = rec.citedExampleUrls.filter((url) => {
        if (isNonEditorialOutreachDomain(url)) return false;
        const dom = safeNormalizeCitationDomain(url);
        return Boolean(
          dom &&
          !isNonEditorialOutreachDomain(dom) &&
          !domainMatchesCompetitorIdentity(dom, competitorDomains, competitorNames),
        );
      });
      if (cleanUrls.length === 0) {
        continue;
      }
      candidate = { ...rec, citedExampleUrls: cleanUrls };
    }
    if (!textMentionsBlockedOutreachTarget(candidate, competitorDomains, competitorNames)) {
      filtered.push(candidate);
    }
  }
  if (filtered.length > 0) {
    return filtered;
  }
  const ownedChannelName =
    ctx.market === 'GLOBAL' ? 'Independent Blog/Docs (llms.txt + JSON-LD)' : '官网';
  return [
    {
      channel: ownedChannelName,
      reason:
        ctx.market === 'GLOBAL'
          ? 'Publish a canonical structured guide with JSON-LD and llms.txt on your owned site to anchor brand truth for AI crawlers.'
          : '在自有官网同步发布含结构化参数表与 FAQ 的权威长文，沉淀长期可控的 AI 抓取主阵地。',
      providerHint: 'WORDPRESS',
      priority: 'HIGH',
    },
  ];
}
