// Portions adapted from elmohq/elmo (https://github.com/elmohq/elmo), Copyright (c) 2026 Blue Whale Software, LLC, MIT License.

function decodeBase64UrlBytes(raw: string): Uint8Array | null {
  const cleaned = raw.trim();
  if (!cleaned || cleaned.length > 4096 || !/^[A-Za-z0-9+/_-]+={0,2}$/.test(cleaned)) {
    return null;
  }
  const padded = cleaned.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const b64 = padded + '='.repeat(padLen);
  try {
    if (typeof globalThis.atob !== 'function') return null;
    const binary = globalThis.atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function decodeBase64UrlUtf8(raw: string): string | null {
  if (raw.trim().length > 2048) return null;
  const bytes = decodeBase64UrlBytes(raw);
  if (!bytes) return null;
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes).trim();
}

function isSafeRedirectUnwrapHost(hostname: string): boolean {
  const lower = hostname
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '');
  if (!lower || !lower.includes('.')) return false;
  if (lower === 'localhost' || lower.endsWith('.localhost') || lower.endsWith('.local')) {
    return false;
  }
  if (/^(?:127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(lower)) return false;
  const m172 = /^172\.(\d{1,3})\./.exec(lower);
  if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return false;
  return true;
}

function isGoogleMainHost(host: string): boolean {
  return host === 'google.com' || /^google\.[a-z]{2,3}(?:\.[a-z]{2})?$/.test(host);
}

function isGoogleShoppingHost(host: string): boolean {
  return (
    host === 'shopping.google.com' || /^shopping\.google\.[a-z]{2,3}(?:\.[a-z]{2})?$/.test(host)
  );
}

function readProtobufVarint(
  bytes: Uint8Array,
  start: number,
  end: number,
): { value: number; next: number } | null {
  let value = 0;
  let shift = 0;
  let pos = start;
  while (pos < end && shift < 53) {
    const byte = bytes[pos]!;
    pos += 1;
    value += (byte & 0x7f) * 2 ** shift;
    if ((byte & 0x80) === 0) {
      return { value, next: pos };
    }
    shift += 7;
  }
  return null;
}

function validateDecodedGotoUrl(rawCandidate: string): string | null {
  const trimmed = rawCandidate.trim();
  if (!trimmed || trimmed.length > 2048 || /[\s\u0000-\u001f\u007f]/.test(trimmed)) {
    return null;
  }
  if (!/^https?:\/\//i.test(trimmed)) return null;
  try {
    const target = new URL(trimmed);
    if (target.protocol !== 'http:' && target.protocol !== 'https:') return null;
    if (target.username || target.password) return null;
    if (!isSafeRedirectUnwrapHost(target.hostname)) return null;
    const host = target.hostname.toLowerCase().replace(/^www\./, '');
    if (
      isGoogleMainHost(host) ||
      isGoogleShoppingHost(host) ||
      host === 'vertexaisearch.cloud.google.com'
    ) {
      return null;
    }
    return target.toString();
  } catch {
    return null;
  }
}

function extractUrlFromProtobufSlice(
  bytes: Uint8Array,
  start: number,
  end: number,
  depth: number,
): string | null {
  let pos = start;
  let fields = 0;
  while (pos < end && fields < 128) {
    fields += 1;
    const tag = readProtobufVarint(bytes, pos, end);
    if (!tag || tag.value <= 0) break;
    pos = tag.next;
    const wireType = tag.value & 0x07;
    if (wireType === 0) {
      const varint = readProtobufVarint(bytes, pos, end);
      if (!varint) break;
      pos = varint.next;
    } else if (wireType === 1) {
      if (pos + 8 > end) break;
      pos += 8;
    } else if (wireType === 5) {
      if (pos + 4 > end) break;
      pos += 4;
    } else if (wireType === 2) {
      const len = readProtobufVarint(bytes, pos, end);
      if (!len || len.value < 0 || len.next + len.value > end) break;
      const fieldStart = len.next;
      const fieldEnd = fieldStart + len.value;
      pos = fieldEnd;

      if (len.value >= 10 && len.value <= 2048) {
        const slice = bytes.subarray(fieldStart, fieldEnd);
        const decoded = new TextDecoder('utf-8', { fatal: false }).decode(slice);
        const directUrl = validateDecodedGotoUrl(decoded);
        if (directUrl) return directUrl;

        if (depth < 3) {
          const nested = extractUrlFromProtobufSlice(bytes, fieldStart, fieldEnd, depth + 1);
          if (nested) return nested;
        }
      }
    } else {
      break;
    }
  }
  return null;
}

function scanAsciiHttpUrlInBytes(bytes: Uint8Array): string | null {
  const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  const match = /https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+/i.exec(text);
  if (!match) return null;
  return validateDecodedGotoUrl(match[0]);
}

/**
 * 离线解包 Google AI Overviews / DataForSEO 常见跳转壳 `google.com/goto?url=CAES...` 中的 Base64url Protobuf 载荷（Issue #450）：
 * - 按 Protobuf wire format 递归解析 0–3 层 length-delimited 字段，提取真实公网 `http(s)` 目标链接；
 * - 若外层含非标准前缀/尾缀，安全回退扫描解码字节流中的 ASCII `https?://` 链接并做同级公网/防循环校验；
 * - 真正加密/不透明的 Token 无法还原时返回 null（仍由 isNoiseCitationUrl 过滤，不误归因到 google.com）。
 */
export function decodeGoogleGotoProtobufUrl(rawParam: string | null | undefined): string | null {
  if (typeof rawParam !== 'string') return null;
  const trimmed = rawParam.trim();
  if (!trimmed || /^https?:\/\//i.test(trimmed)) return null;
  const bytes = decodeBase64UrlBytes(trimmed);
  if (!bytes || bytes.length < 10) return null;
  return extractUrlFromProtobufSlice(bytes, 0, bytes.length, 0) ?? scanAsciiHttpUrlInBytes(bytes);
}

function extractRedirectTargetFromUrl(parsed: URL): string | null {
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  const path = parsed.pathname.toLowerCase();

  let candidates: string[] = [];
  if (
    isGoogleMainHost(host) &&
    (matchesPathSegmentPrefix(path, '/url') ||
      matchesPathSegmentPrefix(path, '/goto') ||
      matchesPathSegmentPrefix(path, '/imgres') ||
      matchesPathSegmentPrefix(path, '/amp/s'))
  ) {
    const rawQ = parsed.searchParams.get('q') ?? '';
    const rawUrl = parsed.searchParams.get('url') ?? '';
    const rawImg = parsed.searchParams.get('imgrefurl') ?? '';
    candidates = [rawQ, rawUrl, rawImg];
    if (matchesPathSegmentPrefix(path, '/goto') || matchesPathSegmentPrefix(path, '/url')) {
      for (const encoded of [rawUrl, rawQ]) {
        if (encoded && !/^https?:\/\//i.test(encoded.trim())) {
          const decoded = decodeGoogleGotoProtobufUrl(encoded);
          if (decoded) {
            candidates.push(decoded);
          }
        }
      }
    }
  } else if (host === 'bing.com' || host.endsWith('.bing.com')) {
    if (path.startsWith('/ck/a')) {
      const u = parsed.searchParams.get('u') ?? '';
      if (u.startsWith('a1') && u.length > 2) {
        const decoded = decodeBase64UrlUtf8(u.slice(2));
        if (decoded) candidates.push(decoded);
      }
      candidates.push(u, parsed.searchParams.get('url') ?? '');
    } else if (path.startsWith('/aclick') || host === 'r.bing.com') {
      candidates = [parsed.searchParams.get('u') ?? '', parsed.searchParams.get('url') ?? ''];
    }
  } else if (host === 'link.zhihu.com' || host === 'link.juejin.cn' || host === 'link.csdn.net') {
    candidates = [parsed.searchParams.get('target') ?? '', parsed.searchParams.get('url') ?? ''];
  } else if (host === 'c.pc.qq.com') {
    candidates = [parsed.searchParams.get('pfurl') ?? '', parsed.searchParams.get('url') ?? ''];
  } else if (host === 'duckduckgo.com' && (path === '/l/' || path === '/l')) {
    candidates = [parsed.searchParams.get('uddg') ?? ''];
  } else if (host === 'l.facebook.com' && path.startsWith('/l.php')) {
    candidates = [parsed.searchParams.get('u') ?? ''];
  } else if (host === 'out.reddit.com') {
    candidates = [parsed.searchParams.get('url') ?? ''];
  } else if (
    (host === 'baidu.com' ||
      host.endsWith('.baidu.com') ||
      host === 'sogou.com' ||
      host.endsWith('.sogou.com') ||
      host === 'so.com' ||
      host.endsWith('.so.com') ||
      host === 'search.quark.cn') &&
    (path.includes('/link') || path.includes('/s') || path.includes('/from='))
  ) {
    candidates = [
      parsed.searchParams.get('url') ?? '',
      parsed.searchParams.get('target') ?? '',
      parsed.searchParams.get('u') ?? '',
    ];
  }

  for (const rawCandidate of candidates) {
    const trimmed = rawCandidate.trim();
    if (!trimmed || !/^https?:\/\//i.test(trimmed)) continue;
    try {
      const target = new URL(trimmed);
      if (
        (target.protocol === 'http:' || target.protocol === 'https:') &&
        isSafeRedirectUnwrapHost(target.hostname)
      ) {
        return target.toString();
      }
    } catch {
      continue;
    }
  }
  return null;
}

export function unwrapSearchRedirectUrlObject(parsed: URL): URL {
  let current = parsed;
  for (let hop = 0; hop < 2; hop += 1) {
    const nextStr = extractRedirectTargetFromUrl(current);
    if (!nextStr || nextStr === current.toString()) break;
    try {
      current = new URL(nextStr);
    } catch {
      break;
    }
  }
  return current;
}

/**
 * 解包常见搜索引擎/社区外链中转重定向（Google / Bing / 知乎 / 掘金 / CSDN / DuckDuckGo / QQ 等）。
 * 仅解包公网 http(s) 目标；命中内网/私网主机或非中转链接时安全返回原值。
 */
export function unwrapSearchRedirectUrl(rawUrl: string): string {
  if (typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return trimmed;
    const unwrapped = unwrapSearchRedirectUrlObject(parsed);
    return unwrapped === parsed ? trimmed : unwrapped.toString();
  } catch {
    return trimmed;
  }
}

function matchesPathSegmentPrefix(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`);
}

/**
 * 判定引文 URL 是否为非内容噪音链接（Issue #442）：
 * - 先执行零外部请求的静态解包（unwrapSearchRedirectUrlObject），普通明文公网重定向还原为真实目标页后不被误杀；
 * - 命中以下非内容/噪音模式返回 true：
 *   1. Google Shopping 商品卡与搜索查询壳（google.* /search、/shopping、shopping.google.*、ibp=oshop、tbm=shop、prds=...）；
 *   2. 静态解包后仍滞留在未还原中转壳（google.* /goto、/url、/imgres、/aclk、/pagead、vertexaisearch.cloud.google.com/grounding-api-redirect/... 等）；
 *   3. 其他主流搜索引擎搜索结果页与未解包外链跳转壳（Bing / DuckDuckGo / Baidu 主搜索域 / Sogou / 360 / Quark / Yahoo / Yandex / 社区外链壳）。
 * 注意：绝不误杀 baike.baidu.com、baijiahao.baidu.com、cloud.google.com、support.google.com、store.google.com 等真实内容站。
 */
export function isNoiseCitationUrl(rawUrl: string | null | undefined): boolean {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }

  const unwrapped = unwrapSearchRedirectUrlObject(parsed);
  const host = unwrapped.hostname.toLowerCase().replace(/^www\./, '');
  const path = unwrapped.pathname.toLowerCase();
  const params = unwrapped.searchParams;

  // 1. Google Shopping host & Google main search/shopping/redirect shells
  if (isGoogleShoppingHost(host)) {
    return true;
  }
  if (isGoogleMainHost(host)) {
    if (
      matchesPathSegmentPrefix(path, '/search') ||
      matchesPathSegmentPrefix(path, '/goto') ||
      matchesPathSegmentPrefix(path, '/url') ||
      matchesPathSegmentPrefix(path, '/shopping') ||
      matchesPathSegmentPrefix(path, '/imgres') ||
      matchesPathSegmentPrefix(path, '/aclk') ||
      matchesPathSegmentPrefix(path, '/pagead')
    ) {
      return true;
    }
    const ibp = params.get('ibp')?.toLowerCase() ?? '';
    const tbm = params.get('tbm')?.toLowerCase() ?? '';
    if (ibp.includes('oshop') || tbm === 'shop' || params.has('prds')) {
      return true;
    }
    return false;
  }

  // 2. Google Vertex AI / Gemini Grounding opaque redirect shell
  if (
    host === 'vertexaisearch.cloud.google.com' &&
    matchesPathSegmentPrefix(path, '/grounding-api-redirect')
  ) {
    return true;
  }

  // 3. Bing search / shopping / opaque redirect shells
  if (host === 'r.bing.com') {
    return true;
  }
  if (host === 'bing.com' || host === 'm.bing.com' || host === 'cn.bing.com') {
    return (
      matchesPathSegmentPrefix(path, '/ck/a') ||
      matchesPathSegmentPrefix(path, '/aclick') ||
      matchesPathSegmentPrefix(path, '/search') ||
      matchesPathSegmentPrefix(path, '/shop')
    );
  }

  // 4. DuckDuckGo opaque redirect / search results shell
  if (host === 'duckduckgo.com') {
    return (
      matchesPathSegmentPrefix(path, '/l') ||
      path === '/y.js' ||
      ((path === '/' || path === '') && params.has('q'))
    );
  }

  // 5. CN search engines main-host search & redirect shells (never matching baike/baijiahao/tieba)
  if (host === 'baidu.com' || host === 'm.baidu.com') {
    return (
      matchesPathSegmentPrefix(path, '/link') ||
      matchesPathSegmentPrefix(path, '/s') ||
      path.startsWith('/from=')
    );
  }
  if (host === 'sogou.com' || host === 'm.sogou.com') {
    return matchesPathSegmentPrefix(path, '/link') || matchesPathSegmentPrefix(path, '/web');
  }
  if (host === 'so.com' || host === 'm.so.com') {
    return matchesPathSegmentPrefix(path, '/link') || matchesPathSegmentPrefix(path, '/s');
  }
  if (host === 'search.quark.cn') {
    return matchesPathSegmentPrefix(path, '/s') || matchesPathSegmentPrefix(path, '/link');
  }

  // 6. Yahoo & Yandex search / click-redirect shells
  if (
    host === 'r.search.yahoo.com' ||
    (host === 'search.yahoo.com' && matchesPathSegmentPrefix(path, '/search'))
  ) {
    return true;
  }
  if (host === 'yandex.com' || host === 'yandex.ru') {
    return matchesPathSegmentPrefix(path, '/clck') || matchesPathSegmentPrefix(path, '/search');
  }

  // 7. Community / social redirect shells that failed static unwrapping
  if (
    host === 'link.zhihu.com' ||
    host === 'link.juejin.cn' ||
    host === 'link.csdn.net' ||
    host === 'c.pc.qq.com' ||
    host === 'out.reddit.com'
  ) {
    return true;
  }
  if (host === 'l.facebook.com' && matchesPathSegmentPrefix(path, '/l.php')) {
    return true;
  }

  // 8. Upstream image proxy CDN hosts & direct static image/asset links (#506)
  // Keep explicit ecommerce CDN hosts (e.g. media-amazon.com) handled by ECOMMERCE_CITATION_DOMAINS (#458).
  const isEcommerceMediaCdn =
    host === 'media-amazon.com' ||
    host.endsWith('.media-amazon.com') ||
    host === 'images-amazon.com' ||
    host.endsWith('.images-amazon.com') ||
    host === 'ssl-images-amazon.com' ||
    host.endsWith('.ssl-images-amazon.com') ||
    host === 'ebayimg.com' ||
    host.endsWith('.ebayimg.com') ||
    host === 'walmartimages.com' ||
    host.endsWith('.walmartimages.com');
  if (
    host === 'gstatic.com' ||
    host.endsWith('.gstatic.com') ||
    host === 'googleusercontent.com' ||
    host.endsWith('.googleusercontent.com') ||
    host === 'ggpht.com' ||
    host.endsWith('.ggpht.com') ||
    host === 'cdn.shopify.com' ||
    host === 'ytimg.com' ||
    host.endsWith('.ytimg.com') ||
    host === 'imgix.net' ||
    host.endsWith('.imgix.net') ||
    host === 'cloudinary.com' ||
    host.endsWith('.cloudinary.com') ||
    host === 'ctfassets.net' ||
    host.endsWith('.ctfassets.net') ||
    /^i\d+\.wp\.com$/i.test(host)
  ) {
    return true;
  }
  if (!isEcommerceMediaCdn && /\.(?:jpg|jpeg|png|gif|webp|svg|ico|avif)(?:$|[?#])/i.test(path)) {
    return true;
  }

  return false;
}

const SHOPPING_PRDS_ID_KEYS = [
  'productid',
  'gpcid',
  'catalogid',
  'headlineofferdocid',
  'cid',
  'pid',
  'oid',
] as const;

export type GoogleShoppingCardInfo = {
  /** 去重主键：优先 productid:{id} / gpcid:{id} / cid:{id} / pid:{id}，缺失时回退 q:{normalizedQuery} */
  productKey: string;
  productId: string | null;
  query: string | null;
  url: string;
};

/**
 * 识别并解析 Google Shopping 内嵌商品卡链接（如 `google.com/search?q=...&prds=productid:...&ibp=oshop` 或 `shopping.google.com/product/...`），
 * 供独立统计「Google Shopping 商品卡曝光」维度并按 productid 去重（Issue #450）。
 * 普通自然搜索或非 Shopping 链接返回 null。
 */
export function extractGoogleShoppingCardInfo(
  rawUrl: string | null | undefined,
): GoogleShoppingCardInfo | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  const unwrapped = unwrapSearchRedirectUrlObject(parsed);
  const host = unwrapped.hostname.toLowerCase().replace(/^www\./, '');
  const path = unwrapped.pathname.toLowerCase();
  const params = unwrapped.searchParams;

  const isShoppingHost = isGoogleShoppingHost(host);
  const isMainGoogle = isGoogleMainHost(host);
  if (!isShoppingHost && !isMainGoogle) {
    return null;
  }

  const ibp = params.get('ibp')?.toLowerCase() ?? '';
  const tbm = params.get('tbm')?.toLowerCase() ?? '';
  const udm = params.get('udm')?.toLowerCase() ?? '';
  const hasPrds = params.has('prds');
  const isShoppingPath = matchesPathSegmentPrefix(path, '/shopping');
  const isShopping =
    isShoppingHost ||
    isShoppingPath ||
    ibp.includes('oshop') ||
    tbm === 'shop' ||
    udm === '28' ||
    hasPrds;
  if (!isShopping) {
    return null;
  }

  let productIdKey: string | null = null;
  let productId: string | null = null;
  const prdsRaw = params.get('prds') ?? '';
  if (prdsRaw) {
    const kv = new Map<string, string>();
    for (const token of prdsRaw.split(',')) {
      const colonIdx = token.indexOf(':');
      if (colonIdx <= 0) continue;
      const k = token.slice(0, colonIdx).trim().toLowerCase();
      const v = token.slice(colonIdx + 1).trim();
      if (k && v && !kv.has(k)) {
        kv.set(k, v);
      }
    }
    for (const key of SHOPPING_PRDS_ID_KEYS) {
      const hit = kv.get(key);
      if (hit) {
        productIdKey = key;
        productId = hit.slice(0, 80);
        break;
      }
    }
  }

  if (!productId) {
    const pathMatch = /\/(?:shopping\/)?product\/([a-z0-9_-]{3,80})/i.exec(unwrapped.pathname);
    if (pathMatch?.[1]) {
      productIdKey = 'productid';
      productId = pathMatch[1];
    }
  }
  if (!productId) {
    for (const key of SHOPPING_PRDS_ID_KEYS) {
      const direct = params.get(key)?.trim();
      if (direct) {
        productIdKey = key;
        productId = direct.slice(0, 80);
        break;
      }
    }
  }

  const rawQuery = params.get('q')?.replace(/\s+/g, ' ').trim() ?? '';
  const query = rawQuery ? rawQuery.slice(0, 160) : null;

  const productKey =
    productId && productIdKey
      ? `${productIdKey}:${productId.toLowerCase()}`
      : query
        ? `q:${query.toLowerCase().slice(0, 120)}`
        : `url:${host}${path}`;

  return {
    productKey,
    productId,
    query,
    url: unwrapped.toString().slice(0, 1024),
  };
}

/**
 * 判定引文 URL 是否不适合发起「反制重写」（搜索结果页、商品卡查询壳、未解包跳转壳及电商站内检索页）。
 * 正常商品详情页、评测文章页与社区讨论页返回 false（允许反制）。
 */
export function isNonCounterableCitationUrl(rawUrl: string | null | undefined): boolean {
  if (isNoiseCitationUrl(rawUrl)) return true;
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return true;
  }

  const unwrapped = unwrapSearchRedirectUrlObject(parsed);
  const host = unwrapped.hostname.toLowerCase().replace(/^www\./, '');
  const path = unwrapped.pathname.toLowerCase();

  if (host === 'search.jd.com' || host === 's.taobao.com' || host === 'list.tmall.com') {
    return true;
  }
  if (/^amazon\.[a-z]{2,3}(?:\.[a-z]{2})?$/.test(host) && matchesPathSegmentPrefix(path, '/s')) {
    return true;
  }
  if (/^ebay\.[a-z]{2,3}(?:\.[a-z]{2})?$/.test(host) && matchesPathSegmentPrefix(path, '/sch')) {
    return true;
  }
  if (
    (host === 'walmart.com' || host === 'bestbuy.com' || host === 'target.com') &&
    (matchesPathSegmentPrefix(path, '/search') ||
      matchesPathSegmentPrefix(path, '/s') ||
      path.includes('/searchpage'))
  ) {
    return true;
  }
  if (host === 'perplexity.ai' && matchesPathSegmentPrefix(path, '/search')) {
    return true;
  }
  return false;
}

const NOISY_CITATION_HASH_RE =
  /^#(?:respond|comments?|reply|leave-a-reply|disqus_thread|top|back-to-top|header|footer|nav|content|main)(?:[-_]\d+)?$/i;

function cleanCitationHashFragment(rawHash: string): string {
  if (!rawHash || rawHash === '#') return '';
  let hash = rawHash;
  // Strip Google/Chrome Scroll-to-Text fragments (#:~:text=... or ...:~:text=...)
  const textFragIdx = hash.indexOf(':~:text=');
  if (textFragIdx >= 0) {
    hash = hash.slice(0, textFragIdx);
    if (!hash || hash === '#') return '';
  }
  // Strip repeated trailing numeric citation anchors (e.g. #1#1#1, #respond#1, #section#1#2)
  hash = hash.replace(/(?:#\d+)+$/g, '');
  if (!hash || hash === '#') return '';
  if (NOISY_CITATION_HASH_RE.test(hash)) return '';
  return hash;
}

const CITATION_TRACKING_PARAM_EXACT = new Set([
  'srsltid',
  'gclid',
  'gbraid',
  'wbraid',
  'fbclid',
  'msclkid',
  'mc_cid',
  'mc_eid',
  'igshid',
  'spm',
  'ved',
  'usg',
  'ei',
  'opi',
  'sa',
  'yclid',
  'ttclid',
  'twclid',
]);

function stripCitationTrackingParams(url: URL): void {
  const keys = [...url.searchParams.keys()];
  for (const key of keys) {
    const lower = key.toLowerCase();
    if (lower.startsWith('utm_') || CITATION_TRACKING_PARAM_EXACT.has(lower)) {
      url.searchParams.delete(key);
    }
  }
}

/**
 * 规范化引文 URL：
 * - 自动解包常见搜索引擎/社区外链中转重定向（Google/Bing/知乎/掘金/CSDN/DuckDuckGo/QQ 等），仅允许公网 http(s)；
 * - 剥离 UTM / 广告追踪参数（utm_*、srsltid、gclid、fbclid 等）与无意义锚点；
 * - 保留有意义的章节锚点与业务查询参数。输入非法时原样返回 trim 后字符串。
 */
export function normalizeCitationUrl(rawUrl: string): string {
  if (typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return trimmed;
    }
    const unwrapped = unwrapSearchRedirectUrlObject(parsed);
    stripCitationTrackingParams(unwrapped);
    unwrapped.hash = cleanCitationHashFragment(unwrapped.hash);
    return unwrapped.toString();
  } catch {
    return trimmed;
  }
}

const CITATION_TITLE_SPLIT_SEP_RE = /\s+(?:[-—–|_·/])\s+|\s*[—–|]\s*/;

function stripTitleEllipsisAndSeps(raw: string): string {
  return raw
    .replace(/[\s\-—–|_·/:：,，、]+$/u, '')
    .replace(/(?:\.{2,}|…+)\s*$/u, '')
    .replace(/[\s\-—–|_·/:：,，、]+$/u, '')
    .trim();
}

function decodeBasicTitleEntities(raw: string): string {
  return raw
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#(?:39|x27);|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ');
}

function collapseDuplicatedTitle(title: string): string {
  let current = title.trim();
  if (current.length < 4) return current;

  // 1. Exact adjacent repetition without separator or with a single whitespace/punctuation separator
  if (current.length >= 8 && current.length % 2 === 0) {
    const half = current.length / 2;
    const left = current.slice(0, half).trim();
    const right = current.slice(half).trim();
    if (left.length >= 4 && left.toLowerCase() === right.toLowerCase()) {
      current = left;
    }
  }
  if (current.length >= 9) {
    const mid = Math.floor(current.length / 2);
    const sepChar = current[mid];
    if (sepChar && /[\s:：\-—–|/]/.test(sepChar)) {
      const left = current.slice(0, mid).trim();
      const right = current.slice(mid + 1).trim();
      if (left.length >= 4 && left.toLowerCase() === right.toLowerCase()) {
        current = left;
      }
    }
  }

  // 2. Separator-delimited segments: drop consecutive OR non-consecutive duplicate/prefix-truncated segments
  const parts = current
    .split(CITATION_TITLE_SPLIT_SEP_RE)
    .map((part) => part.trim())
    .filter(Boolean);

  if (parts.length >= 2) {
    const deduped: string[] = [];
    const dedupedNorms: string[] = [];
    for (const part of parts) {
      const curNorm = stripTitleEllipsisAndSeps(part).toLowerCase();
      if (!curNorm) continue;

      let matchedIndex = -1;
      for (let i = 0; i < dedupedNorms.length; i += 1) {
        const existingNorm = dedupedNorms[i]!;
        if (existingNorm === curNorm) {
          matchedIndex = i;
          break;
        }
        if (curNorm.length >= 6 && existingNorm.startsWith(curNorm)) {
          matchedIndex = i;
          break;
        }
        if (existingNorm.length >= 6 && curNorm.startsWith(existingNorm)) {
          matchedIndex = i;
          break;
        }
      }

      if (matchedIndex >= 0) {
        const existing = deduped[matchedIndex]!;
        const existingNorm = dedupedNorms[matchedIndex]!;
        const curHasEllipsis = /(?:\.{2,}|…+)\s*$/u.test(part);
        const existingHasEllipsis = /(?:\.{2,}|…+)\s*$/u.test(existing);
        if (
          (curNorm.length > existingNorm.length ||
            (curNorm.length === existingNorm.length && existingHasEllipsis && !curHasEllipsis)) &&
          !curHasEllipsis
        ) {
          deduped[matchedIndex] = part;
          dedupedNorms[matchedIndex] = curNorm;
        }
        continue;
      }

      deduped.push(part);
      dedupedNorms.push(curNorm);
    }
    if (deduped.length < parts.length) {
      current = deduped.join(' - ');
    }
  }

  // 3. Space-delimited or arbitrary-separator prefix repeat with truncation
  //    e.g. "Best NAS Guide Best NAS...", "Best DJI Drones... - Best DJI Drones (2026) | UAV Coach"
  const lower = current.toLowerCase();
  const anchorLen = Math.min(8, Math.floor(lower.length / 2));
  if (anchorLen >= 6) {
    const anchor = lower.slice(0, anchorLen);
    const secondIdx = lower.indexOf(anchor, anchorLen);
    if (secondIdx >= anchorLen) {
      const head = current.slice(0, secondIdx).trim();
      const tail = current.slice(secondIdx).trim();
      const headNorm = stripTitleEllipsisAndSeps(head).toLowerCase();
      const tailNorm = stripTitleEllipsisAndSeps(tail).toLowerCase();
      if (headNorm.length >= 6 && tailNorm.length >= 6) {
        if (headNorm.startsWith(tailNorm)) {
          current = head.replace(/[\s\-—–|_·/:：]+$/u, '').trim() || head;
        } else if (tailNorm.startsWith(headNorm)) {
          current = tail;
        }
      }
    }
  }

  return current;
}

const GOOGLE_SHOPPING_ARIA_NOISE_PATTERNS: readonly RegExp[] = [
  /\s*Go to product viewer dialog for this item\.?/gi,
  /\s*Open product viewer dialog(?:\s+for this item)?\.?/gi,
  /\s*View product details(?:\s+for this item)?\.?/gi,
  /\s*Opens?\s+in\s+(?:a\s+)?new\s+(?:tab|window)\.?/gi,
  /\s*(?:Save|Bookmark|Share)\s+this\s+item\.?/gi,
];

const GENERIC_SHOPPING_TITLE_RE = /^(?:google(?:\s+shopping)?|shopping|product|search)$/i;

/**
 * 清洗 Google Shopping 商品卡标题，剥离抓取混入的 DOM 无障碍提示尾缀以及直接拼接的价格/渠道名/评分尾缀（#461 / #506）。
 * 示例：`BrandA ModelX 16.1" 2.5K 180Hz Monitor$145.99ShopName4.8(608)` -> `BrandA ModelX 16.1" 2.5K 180Hz Monitor`
 */
export function cleanShoppingCardTitle(rawTitle: string | null | undefined): string | null {
  if (typeof rawTitle !== 'string') return null;
  let stripped = rawTitle;
  for (const pattern of GOOGLE_SHOPPING_ARIA_NOISE_PATTERNS) {
    stripped = stripped.replace(pattern, ' ');
  }
  // Strip concatenated price + merchant + rating tails (e.g. "$145.99ShopName4.8(608)", "Was $199.99", "€129.00 Store 4.7 (1.2K)")
  stripped = stripped
    .replace(/\s*(?:Now\s+|Was\s+|From\s+|US|CA|AU|UK|HK)?(?:\$|¥|€|£)\s*\d[\d,.]*.*$/iu, '')
    .replace(/\s*\d(?:\.\d)?\s*(?:★|⭐|out\s+of\s+5|\(\s*[\d,.]+\s*[kKmM]?\s*\)).*$/iu, '')
    .replace(
      /\s*(?:Free\s+(?:delivery|shipping)|In\s+stock|Get\s+it\s+by\b|Usually\s+ships\b).*$/iu,
      '',
    )
    .replace(/\s+Sponsored\s*$/i, '')
    .trim();
  return cleanCitationTitle(stripped);
}

const SHOPPING_TRAILING_MERCHANT_RE =
  /\s*[-|–—·]\s*(?:amazon(?:\.[a-z.]+)?|best\s*buy|walmart|newegg(?:business)?|target|ebay|b&h(?:\s+photo(?:\s+video)?)?|adorama|micro\s*center|costco|rakuten)\s*$/i;

/**
 * 清洗采集到的 AI 回答正文，剥离 Google AI Overviews 等引擎界面标注残留（#479 / #506）。
 */
export function cleanCollectedAnswerText(raw: string): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(
      /\s*\[\s*Highlight\s+(?:start|end)\s*\]\s*/gi,
      (match, offset: number, full: string) => {
        const before = offset > 0 ? full[offset - 1] : '';
        const after = offset + match.length < full.length ? full[offset + match.length] : '';
        if (!before || !after) return '';
        if (/[\s([{"'“‘（【]/.test(before) || /[\s.,!?;:)\]}"'”’）】。，！？；：]/.test(after)) {
          return '';
        }
        return ' ';
      },
    )
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * 生成用于同款 SKU 聚合的标准化商品标题键（#461 / #479）。
 */
export function normalizeShoppingTitleKey(rawTitle: string | null | undefined): string | null {
  const cleaned = cleanShoppingCardTitle(rawTitle);
  if (!cleaned || GENERIC_SHOPPING_TITLE_RE.test(cleaned)) return null;
  const withoutMerchant = cleaned.replace(SHOPPING_TRAILING_MERCHANT_RE, '').trim();
  const normalized = (withoutMerchant || cleaned)
    .toLowerCase()
    .replace(/(\d+(?:\.\d+)?)\s*(?:-|\s)?(?:inch(?:es)?|in\b|[""″])/gi, '$1 ')
    .replace(/[“”"'′″]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return normalized.length >= 3 ? normalized : null;
}

/**
 * 清洗引文标题：折叠空白与控制符、解码常见实体并剔除脚本/注释残渣、去除前置引用编号、
 * 去重前后重复拼接/截断复述片段、剥离末尾截断残片（如 `...- 问`）与未闭合括号，并限制最大长度为 300 字符。
 */
export function cleanCitationTitle(rawTitle: string | null | undefined): string | null {
  if (typeof rawTitle !== 'string') return null;
  let cleaned = decodeBasicTitleEntities(rawTitle)
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/(?:["']\s*\)\s*;?\s*)?(?:\/\/\s*)?-->\s*$/u, '')
    .replace(/\s*Go to product viewer dialog for this item\.?/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return null;

  // Strip leading citation badge prefixes like "[1] ", "【2】 ", "^1 "
  cleaned = cleaned.replace(/^(?:\[\d{1,3}\]|【\d{1,3}】|\^\d{1,3})\s*/u, '').trim();
  if (!cleaned) return null;

  cleaned = collapseDuplicatedTitle(cleaned);

  // Strip dangling truncation fragments & unmatched trailing opening-bracket fragments
  for (let pass = 0; pass < 3; pass += 1) {
    let next = cleaned
      // e.g. "大疆无人机怎么选...- 问" / "大疆评测… - PCon"
      .replace(/(?:\.{2,}|…+)\s*[-—–|_·/:：]\s*[^\s]{1,8}$/u, '')
      .replace(/[\s\-—–|_/:：,，、]+$/u, '')
      .replace(/[（(\[【「《“][^）)\]】」》”]{0,24}$/u, (fragment) => {
        const open = fragment[0];
        const close =
          open === '（'
            ? '）'
            : open === '('
              ? ')'
              : open === '['
                ? ']'
                : open === '【'
                  ? '】'
                  : open === '「'
                    ? '」'
                    : open === '《'
                      ? '》'
                      : '”';
        return fragment.includes(close) ? fragment : '';
      })
      .trim();

    // Strip dangling separator + single truncated CJK character at end (e.g. "大疆无人机怎么选 - 问" / "- 太...")
    const singleCjkTailMatch = next.match(/^(.*?)\s*[-—–|_]\s*\p{Script=Han}(?:\.{2,}|…+)?$/u);
    if (singleCjkTailMatch && Array.from(singleCjkTailMatch[1]!.trim()).length >= 4) {
      next = singleCjkTailMatch[1]!.trim();
    }

    if (next === cleaned) break;
    cleaned = next;
  }

  cleaned = collapseDuplicatedTitle(cleaned);

  if (!cleaned) return null;
  const chars = Array.from(cleaned);
  return chars.length > 300 ? chars.slice(0, 300).join('').trim() : cleaned;
}
