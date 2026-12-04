// Portions adapted from elmohq/elmo (https://github.com/elmohq/elmo), Copyright (c) 2026 Blue Whale Software, LLC, MIT License.

import { unwrapSearchRedirectUrlObject } from './visibility-citation-urls';
import { type CitationSourceKind, IPV4_DOTTED } from './visibility-constants';

export const SOCIAL_CITATION_DOMAINS = [
  // CN social, UGC & vertical forums
  'zhihu.com',
  'xiaohongshu.com',
  'xhslink.com',
  'xiaohongshu.cn',
  'xhs.cn',
  'weibo.com',
  'weibo.cn',
  'smzdm.com',
  'bilibili.com',
  'b23.tv',
  'douyin.com',
  'toutiao.com',
  'ixigua.com',
  'mp.weixin.qq.com',
  'tieba.baidu.com',
  'baijiahao.baidu.com',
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
  'xueqiu.com',
  'coolapk.com',
  'taptap.cn',
  'taptap.com',
  'dianping.com',
  'mafengwo.cn',
  'lofter.com',
  'acfun.cn',
  '52pojie.cn',
  'right.com.cn',
  'koolcenter.com',
  // GLOBAL review & community
  'reddit.com',
  'quora.com',
  'trustpilot.com',
  'g2.com',
  'capterra.com',
  'getapp.com',
  'softwareadvice.com',
  'trustradius.com',
  'peerspot.com',
  'producthunt.com',
  'alternativeto.net',
  'slant.co',
  'youtube.com',
  'youtu.be',
  'x.com',
  'twitter.com',
  'threads.net',
  'bsky.app',
  'mastodon.social',
  'medium.com',
  'substack.com',
  'hashnode.dev',
  'hackernoon.com',
  'linkedin.com',
  'facebook.com',
  'instagram.com',
  'tiktok.com',
  'pinterest.com',
  'tumblr.com',
  'discord.com',
  'lemmy.world',
  'news.ycombinator.com',
  'stackoverflow.com',
  'dev.to',
  'head-fi.org',
  'avsforum.com',
  'linustechtips.com',
  'overclock.net',
  'flyertalk.com',
  'slickdeals.net',
  'redflagdeals.com',
  'ozbargain.com.au',
  'hotukdeals.com',
  'mydealz.de',
  'dealabs.com',
  'glassdoor.com',
  'yelp.com',
  'tripadvisor.com',
  'goodreads.com',
  'steamcommunity.com',
] as const;

export const AUTHORITY_CITATION_DOMAINS = [
  // Encyclopedias, official media & standards
  'baike.baidu.com',
  'wikipedia.org',
  'wikidata.org',
  'xinhuanet.com',
  'news.cn',
  'people.com.cn',
  'cctv.com',
  'chinadaily.com.cn',
  'chinanews.com.cn',
  'chinanews.com',
  'gmw.cn',
  'huanqiu.com',
  'thepaper.cn',
  'caixin.com',
  'yicai.com',
  'cls.cn',
  'guancha.cn',
  'sohu.com',
  'sina.com.cn',
  '163.com',
  'qq.com',
  'ifeng.com',
  '36kr.com',
  'huxiu.com',
  'tmtpost.com',
  'ifanr.com',
  'infoq.cn',
  'infoq.com',
  'github.com',
  'arxiv.org',
  'nature.com',
  'ieee.org',
  'iso.org',
  'w3.org',
  'mozilla.org',
  // CN tech/product/camera review media (3C, imaging & hardware)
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
  'expreview.com',
  'it168.com',
  'pcpop.com',
  'yesky.com',
  'dgtle.com',
  'cnmo.com',
  'chinabyte.com',
  '52audio.com',
  'elecfans.com',
  'zhidx.com',
  'xitek.com',
  'fengniao.com',
  'eprice.com.tw',
  'eprice.com.hk',
  'kocpc.com.tw',
  // GLOBAL editorial authority & review media (3C, PC, mobile, audio/TV, drone/camera, smart home, news)
  'reuters.com',
  'bloomberg.com',
  'bbc.com',
  'bbc.co.uk',
  'theguardian.com',
  'cnbc.com',
  'wsj.com',
  'ft.com',
  'apnews.com',
  'businessinsider.com',
  'fastcompany.com',
  'technologyreview.com',
  'scientificamerican.com',
  'techradar.com',
  'wirecutter.com',
  'nytimes.com',
  'pcmag.com',
  'pcworld.com',
  'macworld.com',
  'theverge.com',
  'rtings.com',
  'tomsguide.com',
  'tomshardware.com',
  'cnet.com',
  'forbes.com',
  'wired.com',
  'engadget.com',
  'arstechnica.com',
  'zdnet.com',
  'techcrunch.com',
  'anandtech.com',
  'notebookcheck.net',
  'consumerreports.org',
  'gartner.com',
  'forrester.com',
  'idc.com',
  'digitaltrends.com',
  'laptopmag.com',
  'techspot.com',
  'howtogeek.com',
  'makeuseof.com',
  'gizmodo.com',
  'lifehacker.com',
  'mashable.com',
  'slashgear.com',
  'windowscentral.com',
  'popsci.com',
  'gearpatrol.com',
  'trustedreviews.com',
  'stuff.tv',
  'pocket-lint.com',
  'expertreviews.co.uk',
  'which.co.uk',
  't3.com',
  'techpowerup.com',
  'guru3d.com',
  'tweaktown.com',
  'kitguru.net',
  'hexus.net',
  'hothardware.com',
  'pcgamer.com',
  'pcper.com',
  'gamersnexus.net',
  'tftcentral.co.uk',
  'phoronix.com',
  'storagereview.com',
  'servethehome.com',
  'smallnetbuilder.com',
  'dongknows.com',
  'bleepingcomputer.com',
  'theregister.com',
  'infoworld.com',
  'computerworld.com',
  'networkworld.com',
  'gsmarena.com',
  'androidauthority.com',
  'androidcentral.com',
  'androidpolice.com',
  '9to5mac.com',
  '9to5google.com',
  'macrumors.com',
  'appleinsider.com',
  'phonearena.com',
  'xda-developers.com',
  'dxomark.com',
  'soundguys.com',
  'whathifi.com',
  'audiosciencereview.com',
  'flatpanelshd.com',
  'hdtvtest.co.uk',
  'dpreview.com',
  'petapixel.com',
  'fstoppers.com',
  'imaging-resource.com',
  'cined.com',
  'newsshooter.com',
  'nofilmschool.com',
  'diyphotography.net',
  'digitalcameraworld.com',
  'amateurphotographer.com',
  'cameralabs.com',
  'photographyblog.com',
  'popphoto.com',
  'uavcoach.com',
  'dronexl.co',
  'dronedj.com',
  'droneblog.com',
  'heliguy.com',
  'thedronegirl.com',
  'dronelife.com',
  'dronerush.com',
  'commercialuavnews.com',
  'outdoorgearlab.com',
  'dcrainmaker.com',
  'runnersworld.com',
  'bikeradar.com',
  'reviewed.com',
  'the-ambient.com',
  'staceyoniot.com',
  'vacuumwars.com',
  'ifixit.com',
  'nymag.com',
  'parents.com',
  'goodhousekeeping.com',
  'thespruce.com',
  'displayninja.com',
  'monitorsunboxed.com',
  'monitornerds.com',
  'techadvisor.com',
  'wccftech.com',
  'neowin.net',
  'imore.com',
  'cultofmac.com',
  'macobserver.com',
  'pocketnow.com',
  'pcgamesn.com',
  'gamesradar.com',
  'ign.com',
  'usatoday.com',
  'cnn.com',
  'time.com',
  'independent.co.uk',
] as const;

export const ECOMMERCE_CITATION_DOMAINS = [
  // CN storefronts & marketplaces
  'jd.com',
  'jd.hk',
  'tmall.com',
  'tmall.hk',
  'taobao.com',
  'pinduoduo.com',
  'yangkeduo.com',
  'suning.com',
  'vip.com',
  '1688.com',
  'dangdang.com',
  'gome.com.cn',
  'kaola.com',
  'youpin.mi.com',
  'xiaomiyoupin.com',
  'vmall.com',
  'dewu.com',
  'poizon.com',
  'goofish.com',
  'xianyu.com',
  'youzan.com',
  'weidian.com',
  // GLOBAL storefronts & retailers
  'amazon.com',
  'amazon.co.uk',
  'amazon.de',
  'amazon.co.jp',
  'amazon.ca',
  'amazon.fr',
  'amazon.com.au',
  'amazon.es',
  'amazon.it',
  'amazon.nl',
  'amazon.sg',
  'amazon.in',
  'amazon.com.mx',
  'amazon.com.br',
  'media-amazon.com',
  'images-amazon.com',
  'ssl-images-amazon.com',
  'amzn.to',
  'amzn.eu',
  'a.co',
  'ebay.com',
  'ebayimg.com',
  'walmart.com',
  'walmartimages.com',
  'bestbuy.com',
  'newegg.com',
  'neweggbusiness.com',
  'staples.com',
  'officedepot.com',
  'cdw.com',
  'overclockers.co.uk',
  'scan.co.uk',
  'bol.com',
  'coolblue.nl',
  'yodobashi.com',
  'biccamera.com',
  'jbhifi.com.au',
  'target.com',
  'costco.com',
  'aliexpress.com',
  'bhphotovideo.com',
  'adorama.com',
  'microcenter.com',
  'crutchfield.com',
  'sweetwater.com',
  'rei.com',
  'homedepot.com',
  'lowes.com',
  'ikea.com',
  'argos.co.uk',
  'currys.co.uk',
  'johnlewis.com',
  'mediamarkt.de',
  'saturn.de',
  'otto.de',
  'fnac.com',
  'rakuten.co.jp',
  'rakuten.com',
  'mercadolibre.com',
  'shopee.com',
  'shopee.sg',
  'lazada.com',
  'etsy.com',
  'wayfair.com',
  'chewy.com',
  'sephora.com',
  'ulta.com',
  'temu.com',
  'shein.com',
  'banggood.com',
  'myshopify.com',
] as const;

const ECOMMERCE_DOMAIN_SET = new Set<string>(ECOMMERCE_CITATION_DOMAINS);

const SOCIAL_DOMAIN_SET = new Set<string>(SOCIAL_CITATION_DOMAINS);

const AUTHORITY_DOMAIN_SET = new Set<string>(AUTHORITY_CITATION_DOMAINS);

export const AUTHORITY_CITATION_TLD_SUFFIXES = [
  '.gov.cn',
  '.edu.cn',
  '.ac.cn',
  '.org.cn',
  '.gov',
  '.edu',
  '.org',
  '.mil',
  '.int',
] as const;

/**
 * 说明书聚合站、FCC 备案抓取站、优惠券/比价聚合站等非独立编辑评测站点（禁止推荐为外联合作媒体，#458）。
 */
export const NON_EDITORIAL_PR_OUTREACH_DOMAINS = [
  'manuals.plus',
  'manualslib.com',
  'manualzz.com',
  'manualsonline.com',
  'usermanual.wiki',
  'manualsdir.com',
  'manuals.co',
  'scribd.com',
  'issuu.com',
  'pdfcoffee.com',
  'docplayer.net',
  'slideshare.net',
  'device.report',
  'fccid.io',
  'fcc.report',
  'retailmenot.com',
  'coupert.com',
  'camelcamelcamel.com',
  'keepa.com',
  'pricegrabber.com',
  // Static asset / CDN domains
  'cdn.shopify.com',
  'ctfassets.net',
  'cloudfront.net',
  'amazonaws.com',
  'storage.googleapis.com',
  'akamaihd.net',
  'fastly.net',
  'jsdelivr.net',
  'unpkg.com',
  'm.media-amazon.com',
  'images-amazon.com',
  'ssl-images-amazon.com',
  // Helpdesk / platform support sites
  'zendesk.com',
  'freshdesk.com',
  'intercom.help',
  'helpscoutdocs.com',
  'support.apple.com',
  'support.google.com',
  'support.microsoft.com',
  'support.samsung.com',
  'help.netflix.com',
] as const;

const NON_EDITORIAL_PR_OUTREACH_DOMAIN_SET = new Set<string>(NON_EDITORIAL_PR_OUTREACH_DOMAINS);

const NON_EDITORIAL_DOCUMENT_EXT_RE = /\.pdf(?:$|[?#])/i;

export function isNonEditorialOutreachDomain(urlOrDomain: string): boolean {
  const trimmed = urlOrDomain.trim();
  if (!trimmed) return false;
  if (NON_EDITORIAL_DOCUMENT_EXT_RE.test(trimmed)) return true;
  const domain = normalizeVisibilityDomain(trimmed);
  if (!domain) return false;
  return matchesDomainSet(domain, NON_EDITORIAL_PR_OUTREACH_DOMAIN_SET);
}

const NON_WEB_SCHEME = /^(?:javascript|mailto|tel|data|blob|file|about):/i;

const VALID_DOMAIN_LABEL =
  /^[a-z0-9\u00a1-\uffff](?:[a-z0-9\u00a1-\uffff-]{0,61}[a-z0-9\u00a1-\uffff])?$/u;

/**
 * 归一化 URL 或域名字符串为小写主域名/子域名（去掉协议、www.、端口、路径、锚点与末尾点）。
 * 对搜索引擎/社区外链中转 URL 自动解包至真实目标域名；输入不合法或非 Web 域名时返回空字符串，绝不抛异常。
 */
export function normalizeVisibilityDomain(urlOrDomain: string): string {
  if (typeof urlOrDomain !== 'string') return '';
  const trimmed = urlOrDomain.trim();
  if (!trimmed || /[\s\u0000-\u001f\u007f]/.test(trimmed)) return '';
  if (NON_WEB_SCHEME.test(trimmed)) return '';

  let host = '';
  const candidateUrl = trimmed.startsWith('//') ? `https:${trimmed}` : trimmed;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(candidateUrl)) {
    try {
      const parsed = new URL(candidateUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
      const unwrapped = unwrapSearchRedirectUrlObject(parsed);
      host = unwrapped.hostname;
    } catch {
      host = extractRawHost(trimmed);
    }
  } else {
    try {
      const parsed = new URL(`https://${trimmed}`);
      host = parsed.hostname;
    } catch {
      host = extractRawHost(trimmed);
    }
  }

  let cleaned = host
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '')
    .replace(/^www\./, '');

  if (cleaned.startsWith('tollbit.')) {
    const unwrappedTollbit = cleaned.slice('tollbit.'.length);
    if (unwrappedTollbit.includes('.')) {
      cleaned = unwrappedTollbit.replace(/^www\./, '');
    }
  }

  if (!cleaned || cleaned.includes(':')) return '';
  if (IPV4_DOTTED.test(cleaned)) return cleaned;

  const parts = cleaned.split('.');
  if (parts.length < 2) return '';
  const tld = parts[parts.length - 1] ?? '';
  if (tld.length < 2 || /^\d+$/.test(tld)) return '';
  if (!parts.every((part) => VALID_DOMAIN_LABEL.test(part))) return '';

  return cleaned;
}

const MULTI_PART_PUBLIC_SUFFIXES = new Set([
  'co.uk',
  'org.uk',
  'ac.uk',
  'gov.uk',
  'com.cn',
  'net.cn',
  'org.cn',
  'gov.cn',
  'edu.cn',
  'com.au',
  'net.au',
  'org.au',
  'co.jp',
  'ne.jp',
  'or.jp',
  'com.hk',
  'com.tw',
  'com.sg',
  'com.br',
  'com.mx',
  'co.kr',
  'co.in',
  'co.nz',
  'com.tr',
]);

const SHARED_HOSTING_ROOT_DOMAINS = new Set([
  'myshopify.com',
  'github.io',
  'gitlab.io',
  'wordpress.com',
  'blogspot.com',
  'medium.com',
  'substack.com',
  'wixsite.com',
  'squarespace.com',
  'webflow.io',
  'notion.site',
  'vercel.app',
  'netlify.app',
  'pages.dev',
  'cloudfront.net',
  's3.amazonaws.com',
  'herokuapp.com',
  'tumblr.com',
  'linktr.ee',
  'google.com',
  'googleapis.com',
  'example.com',
  'example.org',
  'example.net',
  'e2e.example',
]);

const DISTINCT_PLATFORM_SUBDOMAINS = new Set([
  'baike.baidu.com',
  'baijiahao.baidu.com',
  'tieba.baidu.com',
  'zhidao.baidu.com',
  'wenku.baidu.com',
  'mp.weixin.qq.com',
  'news.qq.com',
  'youpin.mi.com',
  'news.ycombinator.com',
  'play.google.com',
  'chromewebstore.google.com',
  'support.google.com',
  'books.google.com',
  'scholar.google.com',
  'cloud.google.com',
  'developers.google.com',
]);

function extractRegistrableRootDomain(normalizedDomain: string): string {
  if (!normalizedDomain || IPV4_DOTTED.test(normalizedDomain)) return '';
  const parts = normalizedDomain.split('.');
  if (parts.length <= 2) return normalizedDomain;
  const lastTwo = parts.slice(-2).join('.');
  if (MULTI_PART_PUBLIC_SUFFIXES.has(lastTwo)) {
    if (parts.length <= 3) return normalizedDomain;
    return parts.slice(-3).join('.');
  }
  return lastTwo;
}

/**
 * 将同源子域归并到主域名/eTLD+1（#506）：
 * - `global.example.com` / `us.retailer.com` / `support.competitor.com` 归并到 `example.com` / `retailer.com` / `competitor.com`；
 * - 保留多租户托管平台（`*.myshopify.com`、`*.github.io`、`*.substack.com` 等）与具备独立生态语义的平台子域（`baike.baidu.com`、`mp.weixin.qq.com` 等）。
 */
export function normalizeGroupedVisibilityDomain(urlOrDomain: string): string {
  const normalized = normalizeVisibilityDomain(urlOrDomain);
  if (!normalized) return '';
  if (IPV4_DOTTED.test(normalized)) return normalized;
  if (DISTINCT_PLATFORM_SUBDOMAINS.has(normalized)) return normalized;
  const root = extractRegistrableRootDomain(normalized);
  if (!root) return normalized;
  if (SHARED_HOSTING_ROOT_DOMAINS.has(root)) return normalized;
  return root;
}

/**
 * 品牌自有域 / 竞品官网域增强匹配（#458）：
 * - 除精确相等或子域名（`us.manage.myskylight.com` 命中 `myskylight.com`）外，
 * - 若配置项本身带子域前缀（如 `us.ktcplay.com`），允许按独立品牌根域匹配同主体的其他子域或主域（`ktcplay.com` / `eu.ktcplay.com`），
 * - 严格排除共享托管平台与电商/社媒/权威媒体公共域。
 */
export function matchesBrandOrCompetitorDomain(domain: string, candidate: string): boolean {
  if (matchesDomain(domain, candidate)) return true;
  const d = normalizeVisibilityDomain(domain);
  const c = normalizeVisibilityDomain(candidate);
  if (!d || !c) return false;
  const candidateRoot = extractRegistrableRootDomain(c);
  if (!candidateRoot || candidateRoot === c) return false;
  if (
    SHARED_HOSTING_ROOT_DOMAINS.has(candidateRoot) ||
    ECOMMERCE_DOMAIN_SET.has(candidateRoot) ||
    SOCIAL_DOMAIN_SET.has(candidateRoot) ||
    AUTHORITY_DOMAIN_SET.has(candidateRoot)
  ) {
    return false;
  }
  return d === candidateRoot || d.endsWith(`.${candidateRoot}`);
}

function extractRawHost(raw: string): string {
  const withoutScheme = raw.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/^\/\//, '');
  const authority = withoutScheme.split(/[/?#]/)[0] ?? '';
  const withoutUser = authority.includes('@') ? (authority.split('@').pop() ?? '') : authority;
  if (withoutUser.startsWith('[')) {
    const end = withoutUser.indexOf(']');
    return end >= 0 ? withoutUser.slice(1, end) : '';
  }
  return withoutUser.replace(/:\d+$/, '');
}

/**
 * 判断 domain 是否等于 candidate 或为其子域名（如 docs.geomix.cn 匹配 geomix.cn）。
 */
export function matchesDomain(domain: string, candidate: string): boolean {
  const d = normalizeVisibilityDomain(domain);
  const c = normalizeVisibilityDomain(candidate);
  if (!d || !c) return false;
  return d === c || d.endsWith(`.${c}`);
}

function matchesDomainSet(normalizedDomain: string, set: ReadonlySet<string>): boolean {
  if (set.has(normalizedDomain)) return true;
  let idx = normalizedDomain.indexOf('.');
  while (idx !== -1) {
    if (set.has(normalizedDomain.slice(idx + 1))) return true;
    idx = normalizedDomain.indexOf('.', idx + 1);
  }
  return false;
}

/**
 * 按 OWNED > COMPETITOR > ECOMMERCE > SOCIAL > AUTHORITY > OTHER 优先级对引用来源归类。
 */
export function classifyCitationSource(
  urlOrDomain: string,
  context: {
    ownedDomains?: readonly string[];
    competitorDomains?: readonly string[];
  } = {},
): CitationSourceKind {
  const domain = normalizeVisibilityDomain(urlOrDomain);
  if (!domain) return 'OTHER';

  for (const owned of context.ownedDomains ?? []) {
    if (matchesBrandOrCompetitorDomain(domain, owned)) return 'OWNED';
  }
  for (const comp of context.competitorDomains ?? []) {
    if (matchesBrandOrCompetitorDomain(domain, comp)) return 'COMPETITOR';
  }
  if (matchesDomainSet(domain, ECOMMERCE_DOMAIN_SET)) return 'ECOMMERCE';
  if (matchesDomainSet(domain, SOCIAL_DOMAIN_SET)) return 'SOCIAL';
  if (matchesDomainSet(domain, AUTHORITY_DOMAIN_SET)) return 'AUTHORITY';
  for (const suffix of AUTHORITY_CITATION_TLD_SUFFIXES) {
    if (domain.endsWith(suffix) && domain.length > suffix.length) return 'AUTHORITY';
  }
  return 'OTHER';
}
