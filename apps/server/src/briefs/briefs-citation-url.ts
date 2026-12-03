import {
  ECOMMERCE_CITATION_DOMAINS,
  isPrivateOrReservedHostLiteral,
  isSafeDistributionHttpUrl,
  matchesBrandOrCompetitorDomain,
  matchesDomain,
  normalizeCitationUrl,
  normalizeVisibilityDomain,
  unwrapSearchRedirectUrl,
} from '@geomix/shared';

const GLOBAL_EXCLUDED_CN_DOMAINS = [
  'zhihu.com',
  'smzdm.com',
  'xiaohongshu.com',
  'xhslink.com',
  'toutiao.com',
  'douyin.com',
  'mp.weixin.qq.com',
  'weixin.qq.com',
  'weibo.com',
  'weibo.cn',
  'bilibili.com',
  'b23.tv',
  'tieba.baidu.com',
  'baike.baidu.com',
  'baidu.com',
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
  '36kr.com',
  'huxiu.com',
  'tmtpost.com',
  'ifanr.com',
  'infoq.cn',
  'sspai.com',
  'ithome.com',
  'pconline.com.cn',
  'zol.com.cn',
  'chiphell.com',
  'mydrivers.com',
  'leiphone.com',
  'geekpark.net',
  'pingwest.com',
  'chongdiantou.com',
  'zealer.com',
  '163.com',
  'qq.com',
  'sohu.com',
  'sina.com.cn',
  'jd.com',
  'tmall.com',
  'taobao.com',
  'pinduoduo.com',
  'yangkeduo.com',
  'suning.com',
  'vip.com',
  '1688.com',
  'xinhuanet.com',
  'caixin.com',
  'cctv.com',
] as const;

export function isCnOnlyDomain(domain: string): boolean {
  if (domain.endsWith('.cn')) return true;
  return GLOBAL_EXCLUDED_CN_DOMAINS.some((cnDomain) => matchesDomain(domain, cnDomain));
}

export function isEcommerceDomain(domain: string): boolean {
  return ECOMMERCE_CITATION_DOMAINS.some((ecDomain) => matchesDomain(domain, ecDomain));
}

const MAX_CITATION_HOST_LENGTH = 255;

const MAX_CITATION_URL_LENGTH = 2048;

function stripTrailingChar(value: string, ch: string): string {
  let end = value.length;
  while (end > 0 && value[end - 1] === ch) {
    end -= 1;
  }
  return end === value.length ? value : value.slice(0, end);
}

export function isOwnedDomain(domain: string, ownedDomains: readonly string[]): boolean {
  return ownedDomains.some((owned) => matchesDomain(domain, owned));
}

export function safeNormalizeCitationDomain(raw: string): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_CITATION_URL_LENGTH) return '';
  if (/[\s\u0000-\u001f\u007f]/.test(trimmed)) return '';

  let candidateUrl: string;
  if (/^https?:/i.test(trimmed)) {
    candidateUrl = trimmed;
  } else if (trimmed.startsWith('//')) {
    candidateUrl = `https:${trimmed}`;
  } else {
    if (trimmed.includes('://')) return '';
    if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
      const colonIdx = trimmed.indexOf(':');
      const afterColon = trimmed.slice(colonIdx + 1);
      const portPart = afterColon.split(/[/?#\\]/)[0] ?? '';
      if (!/^\d+$/.test(portPart)) {
        return '';
      }
    }

    let delimIdx = trimmed.length;
    for (let i = 0; i < trimmed.length; i += 1) {
      const ch = trimmed[i];
      if (ch === '/' || ch === '\\' || ch === '?' || ch === '#') {
        delimIdx = i;
        break;
      }
    }
    const authority = trimmed.slice(0, delimIdx);
    const rest = trimmed.slice(delimIdx);
    if (!authority.includes('@') && !authority.startsWith('[')) {
      const colonIdx = authority.indexOf(':');
      const hostPart = colonIdx >= 0 ? authority.slice(0, colonIdx) : authority;
      const portAndRest = (colonIdx >= 0 ? authority.slice(colonIdx) : '') + rest;
      const normalizedHost = stripTrailingChar(hostPart, '.');
      if (
        !normalizedHost ||
        normalizedHost.length > MAX_CITATION_HOST_LENGTH ||
        normalizedHost.startsWith('.') ||
        normalizedHost.includes('..')
      ) {
        return '';
      }
      candidateUrl = `https://${normalizedHost}${portAndRest}`;
    } else {
      candidateUrl = `https://${trimmed}`;
    }
  }

  let parsed: URL;
  try {
    parsed = new URL(candidateUrl);
  } catch {
    return '';
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';

  const hostname = parsed.hostname;
  if (!hostname || hostname.length > MAX_CITATION_HOST_LENGTH || hostname.startsWith('[')) {
    return '';
  }
  const strippedHost = stripTrailingChar(hostname, '.');
  if (
    !strippedHost ||
    strippedHost.length > MAX_CITATION_HOST_LENGTH ||
    strippedHost.startsWith('.') ||
    strippedHost.includes('..')
  ) {
    return '';
  }

  return normalizeVisibilityDomain(strippedHost);
}

export function isSafePublicCitationHost(hostname: string): boolean {
  const trimmed = hostname.trim();
  if (!trimmed || trimmed.length > MAX_CITATION_HOST_LENGTH) return false;
  const unbracketed = trimmed.toLowerCase().replace(/^\[|\]$/g, '');
  const normalized = stripTrailingChar(unbracketed, '.');
  if (
    !normalized ||
    normalized.length > MAX_CITATION_HOST_LENGTH ||
    normalized.startsWith('.') ||
    normalized.includes('..')
  ) {
    return false;
  }
  if (isPrivateOrReservedHostLiteral(normalized)) return false;
  if (!normalized.includes('.')) return false;
  return true;
}

export function isSafePublicCitationUrl(rawUrl: string): boolean {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_CITATION_URL_LENGTH || trimmed.includes('\\')) {
    return false;
  }
  if (!isSafeDistributionHttpUrl(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return isSafePublicCitationHost(parsed.hostname);
  } catch {
    return false;
  }
}

export function hasPrivateOrInternalUrlHost(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  if (trimmed.length > MAX_CITATION_URL_LENGTH) return true;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    return !isSafePublicCitationHost(parsed.hostname);
  } catch {
    return false;
  }
}

export function canonicalizeCitationUrlKey(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_CITATION_URL_LENGTH) {
    return '';
  }
  try {
    const parsed = new URL(trimmed);
    parsed.hash = '';
    const keepParams = new URLSearchParams();
    for (const [k, v] of parsed.searchParams.entries()) {
      if (!/^utm_/i.test(k) && k.toLowerCase() !== 'fbclid' && k.toLowerCase() !== 'gclid') {
        keepParams.append(k, v);
      }
    }
    keepParams.sort();
    const qs = keepParams.toString();
    const hostname = stripTrailingChar(parsed.hostname.toLowerCase(), '.').replace(/^www\./, '');
    const pathname = stripTrailingChar(parsed.pathname, '/') || '/';
    return `${parsed.protocol}//${hostname}${pathname}${qs ? `?${qs}` : ''}`;
  } catch {
    return trimmed.toLowerCase();
  }
}

export function cleanCitationExampleUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  // If this is a known search/platform redirect, unwrap & normalize the target URL completely
  const unwrapped = unwrapSearchRedirectUrl(trimmed);
  if (unwrapped && unwrapped !== trimmed) {
    return normalizeCitationUrl(unwrapped);
  }
  const hashIdx = trimmed.indexOf('#');
  if (hashIdx < 0) {
    return trimmed;
  }
  const base = trimmed.slice(0, hashIdx);
  let hash = trimmed.slice(hashIdx);
  const textFragIdx = hash.indexOf(':~:text=');
  if (textFragIdx >= 0) {
    hash = hash.slice(0, textFragIdx);
  }
  hash = hash.replace(/(?:#\d+)+$/g, '');
  if (
    !hash ||
    hash === '#' ||
    /^#(?:respond|comments?|reply|leave-a-reply|disqus_thread|top|back-to-top|header|footer|nav|content|main)(?:[-_]\d+)?$/i.test(
      hash,
    )
  ) {
    return base;
  }
  return `${base}${hash}`;
}

export function collectNormalizedCompetitorDomains(ctx: {
  competitorDomains?: readonly string[];
}): string[] {
  return Array.from(
    new Set(
      (ctx.competitorDomains ?? [])
        .map((d) => safeNormalizeCitationDomain(d))
        .filter((d): d is string => Boolean(d)),
    ),
  );
}

export function collectCompetitorNameTokens(ctx: {
  competitorNames?: readonly string[];
  competitorFocus?: readonly string[];
}): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const entry of [...(ctx.competitorNames ?? []), ...(ctx.competitorFocus ?? [])]) {
    const cleaned = entry.replace(/\s+/g, ' ').trim();
    if (!cleaned || cleaned.length < 3) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
  }
  return out;
}

export function domainMatchesCompetitorIdentity(
  domain: string,
  competitorDomains: readonly string[],
  competitorNames: readonly string[],
): boolean {
  if (competitorDomains.some((comp) => matchesBrandOrCompetitorDomain(domain, comp))) {
    return true;
  }
  const labels = domain.toLowerCase().split('.').filter(Boolean);
  const compactHost = domain.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]/g, '');
  for (const name of competitorNames) {
    const compactName = name.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]/g, '');
    if (compactName.length < 3) continue;
    if (
      labels.some(
        (lbl) => lbl === compactName || (lbl.startsWith(compactName) && compactName.length >= 4),
      )
    ) {
      return true;
    }
    if (compactName.length >= 5 && compactHost.includes(compactName)) {
      return true;
    }
  }
  return false;
}
