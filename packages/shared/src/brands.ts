import { z } from 'zod';
import { IMAGE_MAX_INPUT_BYTES, IMAGE_WARN_WIDTH } from './adapters';
import { SUPPORTED_LOCALE_CODES, type SupportedLocale } from './locales';
import {
  BRAND_MEDIA_DESCRIPTION_MAX_CHARS,
  MEDIA_SHOT_TYPES,
  brandMediaTagsArraySchema,
  type MediaShotType,
  type MediaTagStatus,
} from './media-tags';

/**
 * GeoMix 2.0 品牌与双市场资产契约（Issue #326 / #328）。
 * 包含 Brand / BrandMarket (CN | GLOBAL) / BrandFact / BrandMediaAsset 领域枚举、
 * 校验 Schema，以及从 v1 抽取复用的分块切分、图库校验与 AI 配图比例工具函数。
 */

export const GEO_MARKETS = ['CN', 'GLOBAL'] as const;
export type GeoMarket = (typeof GEO_MARKETS)[number];

export const GEO_MARKET_LABELS: Record<GeoMarket, string> = {
  CN: '国内市场',
  GLOBAL: '海外市场',
};

export const GEO_MARKET_DEFAULTS: Record<GeoMarket, { locale: string; region: string }> = {
  CN: { locale: 'zh-CN', region: 'CN' },
  GLOBAL: { locale: 'en-US', region: 'US' },
};

export const BRAND_FACT_CORE_SLOTS = [
  'PRODUCT_SPECS',
  'DIFFERENTIATORS',
  'CREDENTIALS',
  'CASE_STUDIES',
] as const;
export type BrandFactCoreSlot = (typeof BRAND_FACT_CORE_SLOTS)[number];

export const BRAND_FACT_SLOTS = [...BRAND_FACT_CORE_SLOTS, 'EXTRA_DOC'] as const;
export type BrandFactSlot = (typeof BRAND_FACT_SLOTS)[number];

export const BRAND_FACT_SLOT_LABELS: Record<BrandFactSlot, string> = {
  PRODUCT_SPECS: '核心产品与参数',
  DIFFERENTIATORS: '差异化卖点',
  CREDENTIALS: '权威资质与背书',
  CASE_STUDIES: '真实客户案例',
  EXTRA_DOC: '补充长文档',
};

export const FACT_SOURCE_TYPES = [
  'MANUAL',
  'URL_EXTRACT',
  'DOC_UPLOAD',
  'STUDIO_FEEDBACK',
] as const;
export type FactSourceType = (typeof FACT_SOURCE_TYPES)[number];

export const FACT_INDEX_STATUSES = ['NONE', 'INDEXING', 'READY', 'FAILED'] as const;
export type FactIndexStatus = (typeof FACT_INDEX_STATUSES)[number];

export const FACT_INDEX_STATUS_LABELS: Record<FactIndexStatus, string> = {
  NONE: '全文直用',
  INDEXING: '后台索引中',
  READY: '向量检索就绪',
  FAILED: '索引失败',
};

export const BRAND_MEDIA_ORIGINS = ['PRODUCT_UPLOAD', 'AI_INLINE_GEN'] as const;
export type BrandMediaOrigin = (typeof BRAND_MEDIA_ORIGINS)[number];

export const BRAND_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
export const BRAND_NAME_MAX = 80 as const;
export const BRAND_CATEGORY_MAX = 60 as const;
export const BRAND_MAX_ALIASES = 20 as const;
export const BRAND_MAX_COMPETITORS = 20 as const;
export const BRAND_MAX_SEED_PROMPTS = 50 as const;

export const BRAND_FACT_FULL_INJECT_MAX = 6000 as const;
export const BRAND_FACT_DIRECT_RETRIEVAL_MAX = 14_000 as const;
export const BRAND_FACT_CHUNK_SIZE = 600 as const;
export const BRAND_FACT_CHUNK_OVERLAP = 80 as const;
export const BRAND_FACT_TOP_K_CHUNKS = 5 as const;
export const BRAND_FACT_CARD_MAX = 20_000 as const;
export const BRAND_FACT_EXTRACT_MAX_FILE_BYTES = 10 * 1024 * 1024;

export const BRAND_TRUTH_CHECKBOX_LABEL =
  '我确认所填品牌参数、资质与案例真实客观，符合广告与合规要求';

export const BRAND_TRUTH_AGREEMENT_TITLE = 'GeoMix 品牌事实信息真实性与合规承诺协议';

export const BRAND_TRUTH_AGREEMENT_PARAGRAPHS: readonly string[] = [
  '一、总则与适用范围：本承诺协议适用于商户在 GeoMix 平台创建、编辑及维护品牌资产与事实卡过程中录入的全部文字与图片资料，包括但不限于品牌名称、核心产品参数、差异化卖点、权威资质背书及客户案例。',
  '二、信息真实性义务：商户承诺所填写的品牌主体信息、产品规格、实测数据、交付能力及服务范围均源于真实经营情况，不存在虚构事实、隐瞒关键限制条件或伪造检验检测结论的行为。',
  '三、资质与背书核验：凡在「权威资质与背书」栏目提及专利、软件著作权、管理体系认证、行业奖项或第三方合作关系的，商户应持有合法有效且在有效期内的证明文件备查，不得录入已过期、被撤销或不属于本品牌的资质。',
  '四、案例与数据审慎原则：凡在「真实客户案例」或补充资料中引用项目成效或客户评价的，须具备真实履约依据并已取得必要的商业披露许可；未获书面同意公开名称的，应采用行业泛称脱敏描述，严禁虚构标杆客户。',
  '五、广告合规与公平竞争：商户应严格遵守目标市场适用的广告与反不正当竞争法律法规（中国国内市场遵守《中华人民共和国广告法》，海外市场遵守 FTC 客观评测规范），不得捏造、散布损害其他经营者商业信誉或商品声誉的内容。',
  '六、知识产权合法来源：商户保证所录入文本与上传实拍图片不侵犯任何第三方的著作权、商标权、商业秘密或其他合法权益。',
  '七、AI 辅助生成使用知悉：平台将依据商户录入的品牌事实进行结构化整理、向量检索或内容辅助生成。若底层录入资料失实，由此引发的行政处罚、民事索赔或平台投诉，均由录入商户独立承担全部法律责任。',
  '八、违约处置与留痕存证：平台在勾选确认时自动记录签署时间戳与网络来源地址。一经发现虚假或违法违规资料，平台有权采取拦截保存、下架关联内容直至封禁账号等处置措施。',
];

// ==================== 域名归一化（独立自包含，避免与 visibility.ts 循环依赖） ====================

const NON_WEB_SCHEME = /^(?:javascript|mailto|tel|data|blob|file|about):/i;
const VALID_DOMAIN_LABEL =
  /^[a-z0-9\u00a1-\uffff](?:[a-z0-9\u00a1-\uffff-]{0,61}[a-z0-9\u00a1-\uffff])?$/u;
const IPV4_DOTTED = /^\d{1,3}(?:\.\d{1,3}){3}$/;

/**
 * 归一化品牌官网/竞品域名为小写裸域名（去掉协议、www.、端口、路径、锚点与末尾点）。
 * 输入非法时返回空字符串，不抛异常。
 */
export function normalizeBrandDomain(urlOrDomain: string): string {
  if (typeof urlOrDomain !== 'string') return '';
  const trimmed = urlOrDomain.trim();
  if (!trimmed || /[\s\u0000-\u001f\u007f]/.test(trimmed)) return '';
  if (NON_WEB_SCHEME.test(trimmed)) return '';

  let host = '';
  const candidateUrl = trimmed.startsWith('//') ? `https:${trimmed}` : trimmed;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(candidateUrl)) {
    if (!/^https?:\/\//i.test(candidateUrl)) return '';
    try {
      const parsed = new URL(candidateUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
      host = parsed.hostname;
    } catch {
      return '';
    }
  } else {
    try {
      const parsed = new URL(`https://${trimmed}`);
      host = parsed.hostname;
    } catch {
      return '';
    }
  }

  const cleaned = host
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '')
    .replace(/^www\./, '');

  if (!cleaned || cleaned.includes(':')) return '';
  if (IPV4_DOTTED.test(cleaned)) {
    const octets = cleaned.split('.').map(Number);
    return octets.every((n) => n >= 0 && n <= 255) ? cleaned : '';
  }

  const parts = cleaned.split('.');
  if (parts.length < 2) return '';
  const tld = parts[parts.length - 1] ?? '';
  if (tld.length < 2 || /^\d+$/.test(tld)) return '';
  if (!parts.every((part) => VALID_DOMAIN_LABEL.test(part))) return '';

  return cleaned;
}

// ==================== 品类感知双市场监控问句种子（#313） ====================

export type BrandCategorySegment = 'CONSUMER' | 'B2B_SAAS' | 'B2B_INDUSTRIAL';

const B2B_SAAS_CATEGORY_RE =
  /(?:saas|crm|erp|hrm|scrm|cdp|mes|wms|scm|devops|cybersecurity|b2b|enterprise\s+software|cloud\s+platform|marketing\s+automation|analytics\s+platform|workflow|helpdesk|企业软件|企业服务|企业级|云计算|云服务|协同办公|数据中台|营销自动化|客服系统|财税软件|开发平台|工单系统)/i;

const B2B_INDUSTRIAL_CATEGORY_RE =
  /(?:industrial|cnc|machinery|manufacturing|automation\s+equipment|supply\s+chain|raw\s+material|commercial\s+equipment|wholesale|\boem\b|\bodm\b|工业|机床|注塑机|数控|自动化设备|激光切割|仓储设备|物流设备|供应链|化工原料|建筑材料|光伏组件|储能电站|工业机器人|精密加工|模具|医疗器械|冷链设备|商用厨房)/i;

const CN_TO_EN_CATEGORY_MAP: ReadonlyArray<readonly [RegExp, string]> = [
  [/便携储能|户外电源/i, 'portable power station'],
  [/家用\s*nas|私有云|\bnas\b/i, 'home NAS'],
  [/消费级.*无人机|航拍无人机|无人机/i, 'consumer aerial drone'],
  [/手持云台|云台摄影|云台相机|手持稳定器/i, 'handheld gimbal camera'],
  [/运动相机|全景相机/i, 'action camera'],
  [/便携显示器|便携显示屏|便携屏|副屏/i, 'portable monitor'],
  [/智能相框|数码相框|电子相框/i, 'digital photo frame'],
  [/智能日历|电子日历|家庭日历|电子挂历|智能挂历/i, 'smart calendar'],
  [/智能白板|电子白板/i, 'smart whiteboard'],
  [/智能手表|运动手表/i, 'smartwatch'],
  [/扫地机器人|扫拖机器人|洗地机/i, 'robot vacuum'],
  [/咖啡机/i, 'coffee maker'],
  [/洗碗机/i, 'dishwasher'],
  [/开放式(?:运动)?耳机|骨传导耳机/i, 'open-ear sports headphones'],
  [/蓝牙耳机|无线耳机|降噪耳机|耳机/i, 'wireless earbuds'],
  [/空气净化器/i, 'air purifier'],
  [/投影仪/i, 'home projector'],
  [/充电宝|移动电源/i, 'power bank'],
  [/路由器/i, 'Wi-Fi router'],
  [/扩展坞|拓展坞/i, 'USB-C hub'],
  [/机械键盘|键盘/i, 'mechanical keyboard'],
  [/无线鼠标|鼠标/i, 'wireless mouse'],
  [/女鞋|男鞋|运动鞋|休闲鞋|平底鞋|鞋履/i, 'footwear'],
  [/服装|服饰|穿搭/i, 'apparel'],
  [/护肤品|美妆|化妆品/i, 'skincare'],
  [/宠物食品|猫粮|狗粮/i, 'pet food'],
  [/户外装备|露营装备/i, 'outdoor gear'],
  [/消费电子/i, 'consumer electronics'],
  [/智能硬件|智能家居/i, 'smart home hardware'],
  [/企业软件|企业服务|协同办公/i, 'enterprise software'],
  [/客服系统|工单系统/i, 'customer support software'],
  [/营销自动化/i, 'marketing automation platform'],
  [/工业激光|激光切割/i, 'industrial laser cutting machine'],
  [/数控机床|工业机床/i, 'CNC machinery'],
  [/自动化设备|工业机器人/i, 'industrial automation equipment'],
  [/工业设备/i, 'industrial equipment'],
];

const CJK_CHAR_RE = /\p{Script=Han}/u;

export function containsCjk(value: string): boolean {
  return CJK_CHAR_RE.test(value);
}

export const GLOBAL_CJK_IDENTITY_OVERRIDE_LABEL = '我的海外品牌名本身包含中文字符';
export const GLOBAL_CJK_BRAND_NAME_ERROR =
  '海外市场（GLOBAL）的当地品牌名称不能包含中文字符，请填写英文或目标市场品牌名；如品牌名本身含中文，请勾选「我的海外品牌名本身包含中文字符」';
export const GLOBAL_CJK_CATEGORY_ERROR =
  '海外市场（GLOBAL）的当地品类名称不能包含中文字符，请填写英文或目标市场品类（或留空自动映射）；如确需保留中文，请勾选「我的海外品牌名本身包含中文字符」';

export function validateGlobalMarketIdentity(input: {
  market: GeoMarket;
  localBrandName?: string | null;
  fallbackBrandName?: string | null;
  localCategory?: string | null;
  allowCjkGlobalIdentity?: boolean;
}): { ok: true } | { ok: false; field: 'localBrandName' | 'localCategory'; message: string } {
  if (input.market !== 'GLOBAL' || input.allowCjkGlobalIdentity === true) {
    return { ok: true };
  }
  const effectiveName = input.localBrandName?.trim() || input.fallbackBrandName?.trim() || '';
  if (effectiveName && containsCjk(effectiveName)) {
    return { ok: false, field: 'localBrandName', message: GLOBAL_CJK_BRAND_NAME_ERROR };
  }
  const cleanCategory = input.localCategory?.trim() || '';
  if (cleanCategory && containsCjk(cleanCategory)) {
    return { ok: false, field: 'localCategory', message: GLOBAL_CJK_CATEGORY_ERROR };
  }
  return { ok: true };
}

/**
 * 识别品牌所属品类的受众分层，确保 C 端消费品类绝不误用 B2B 工厂/批发话术（#313）。
 */
export function classifyBrandCategorySegment(category: string): BrandCategorySegment {
  const clean = category.trim();
  if (!clean) return 'CONSUMER';
  if (B2B_SAAS_CATEGORY_RE.test(clean)) return 'B2B_SAAS';
  if (B2B_INDUSTRIAL_CATEGORY_RE.test(clean)) return 'B2B_INDUSTRIAL';
  return 'CONSUMER';
}

export function resolveGlobalCategoryLabel(
  category: string,
  localCategory?: string | null,
): string {
  const candidates = [localCategory?.trim() ?? '', category.trim()].filter(Boolean);
  for (const candidate of candidates) {
    if (!containsCjk(candidate)) {
      return candidate;
    }
    for (const [pattern, label] of CN_TO_EN_CATEGORY_MAP) {
      if (pattern.test(candidate)) return label;
    }
  }
  const segment = classifyBrandCategorySegment(candidates.join(' '));
  if (segment === 'B2B_SAAS') return 'enterprise software';
  if (segment === 'B2B_INDUSTRIAL') return 'industrial equipment';
  return 'product';
}

/**
 * 判断文本是否包含本品牌名、当地品牌名或任一品牌别名/SKU。
 * - 忽略大小写；
 * - 英文/数字词条严格按 ASCII 单词边界匹配（避免如 "Arc" 误伤 "architecture"、"Eco" 误伤 "recommend"）；
 * - 含连字符/空格的词条（如 "PV-400"）兼容空格与连字符变体（"PV 400"）；
 * - 中文/CJK 词条按子串匹配（适配中文无空格特性）；
 * - 忽略空值与长度小于 2 的单字符噪音词（避免 "a"/"I" 误伤正常问句）。
 */
export function containsBrandIdentityTerm(
  text: string,
  terms: ReadonlyArray<string | null | undefined>,
): boolean {
  const cleanText = text.trim();
  if (!cleanText) return false;

  for (const rawTerm of terms) {
    const term = rawTerm?.trim() ?? '';
    if (Array.from(term).length < 2) continue;
    const escaped = escapeRegExp(term).replace(/[\s-]+/g, '[\\s-]+');
    const startsWithAsciiAlnum = /^[A-Za-z0-9]/.test(term);
    const endsWithAsciiAlnum = /[A-Za-z0-9]$/.test(term);
    const pattern = `${startsWithAsciiAlnum ? '(?<![A-Za-z0-9])' : ''}${escaped}${endsWithAsciiAlnum ? '(?![A-Za-z0-9])' : ''}`;
    if (new RegExp(pattern, 'iu').test(cleanText)) {
      return true;
    }
  }
  return false;
}

/**
 * 按目标市场（CN / GLOBAL）与品类分层生成默认监控问句种子（5–6 条，去重）。
 * 严格遵循 Non-Branded by Default 原则（#465）：全部为真实买家视角的纯非品牌发现问句，
 * 绝不包含本品牌名或自有别名/SKU，避免虚高 AI 可见度与自有引用率。
 */
export function generateBrandSeedPrompts(input: {
  market: GeoMarket;
  brandName: string;
  category: string;
  localCategory?: string | null;
  aliases?: readonly string[];
  competitors?: ReadonlyArray<{ name: string }>;
}): string[] {
  const ownTerms = [input.brandName, ...(input.aliases ?? [])];
  const cat = input.localCategory?.trim() || input.category.trim() || '产品';
  const segment = classifyBrandCategorySegment(`${input.localCategory ?? ''} ${input.category}`);
  const compNames = Array.from(
    new Set(
      (input.competitors ?? [])
        .map((c) => c.name.trim())
        .filter(
          (name) =>
            name.length > 0 &&
            !containsBrandIdentityTerm(name, ownTerms) &&
            (input.market !== 'GLOBAL' || !containsCjk(name)),
        ),
    ),
  );
  const comp1 = compNames[0];
  const comp2 = compNames[1];

  let candidates: string[];

  if (input.market === 'CN') {
    if (segment === 'B2B_SAAS') {
      candidates = [
        `2026年${cat}哪家好用？主流产品核心能力对比`,
        `选型${cat}重点看哪些功能、安全合规与集成能力？`,
        `不同预算与团队规模选型${cat}，性价比高的方案有哪些？`,
        comp1
          ? `除了${comp1}之外，还有哪些值得考虑的${cat}替代方案？`
          : `${cat}有哪些支持灵活部署且无隐性收费的主流方案？`,
        comp1 && comp2
          ? `${comp1}和${comp2}的${cat}对比，各自适合什么团队场景？`
          : `${cat}实施落地的常见痛点、兼容性与收费模式解析`,
        `${cat}真实客户落地案例与 ROI 提升效果如何？`,
      ];
    } else if (segment === 'B2B_INDUSTRIAL') {
      candidates = [
        `2026年${cat}主流品牌推荐与关键技术参数对比`,
        `选型${cat}重点关注哪些稳定性指标、认证标准与维保成本？`,
        `${cat}不同工况与产能需求应该如何按参数配置选型？`,
        comp1
          ? `除了${comp1}以外，高性价比的${cat}替代品牌有哪些？`
          : `${cat}有哪些通过权威认证且交付周期稳定的主流品牌？`,
        comp1 && comp2
          ? `${comp1}与${comp2}的${cat}对比，精度与全生命周期成本怎么看？`
          : `${cat}连续运行维护要点与常见问题避坑指南`,
        `选型${cat}如何评估售后响应速度、备件兼容性与长期运行成本？`,
      ];
    } else {
      candidates = [
        `2026年${cat}哪个品牌好？值得推荐的型号有哪些？`,
        `选购${cat}应该怎么挑？重点看哪些核心参数和真实口碑？`,
        `性价比高的${cat}推荐，不同预算怎么选最划算？`,
        `新手第一次买${cat}，日常高频使用有哪些避坑要点？`,
        comp1
          ? `除了${comp1}之外，还有哪些高性价比的${cat}替代选择？`
          : `${cat}有哪些主流品牌？各自适合什么使用场景和人群？`,
        comp1 && comp2
          ? `${comp1}和${comp2}的${cat}对比，各自优缺点和适用场景是什么？`
          : `${cat}长期使用常见痛点、耐用性与售后保障怎么看？`,
      ];
    }
  } else {
    const enCat = resolveGlobalCategoryLabel(input.category, input.localCategory);
    if (segment === 'B2B_SAAS') {
      candidates = [
        `What is the best ${enCat} for growing teams in 2026?`,
        `How to evaluate ${enCat}: key features, security, and integrations`,
        `Best value ${enCat} options by team size and transparent pricing`,
        comp1
          ? `Best ${comp1} alternatives for ${enCat}: features and pricing compared`
          : `Top ${enCat} platforms without long-term lock-in or hidden fees`,
        comp1 && comp2
          ? `${comp1} vs ${comp2}: which ${enCat} fits your workflow better?`
          : `Common implementation challenges and integration issues when adopting ${enCat}`,
        `Real customer case studies and measurable ROI of ${enCat} platforms`,
      ];
    } else if (segment === 'B2B_INDUSTRIAL') {
      candidates = [
        `Top ${enCat} brands in 2026: specs, reliability, and certifications`,
        `How to specify ${enCat}: key technical metrics and lifecycle cost`,
        `Leading ${enCat} systems compared by production workload and budget`,
        comp1
          ? `Best ${comp1} alternatives for ${enCat}: precision, lead time, and service`
          : `Reliable ${enCat} brands with proven compliance and fast spare-parts support`,
        comp1 && comp2
          ? `${comp1} vs ${comp2}: comparing ${enCat} precision and total cost of ownership`
          : `Preventive maintenance checklist and common failure modes for ${enCat}`,
        `Key safety certifications, compatibility standards, and warranty terms for ${enCat}`,
      ];
    } else {
      candidates = [
        `What is the best ${enCat} to buy in 2026?`,
        `How to choose a ${enCat}: key specs, features, and buying guide`,
        `Best value ${enCat} recommendations for different budgets and everyday use`,
        comp1
          ? `Best ${comp1} alternatives for ${enCat} with better value and reliability`
          : `Top ${enCat} brands compared for different needs and use cases`,
        comp1 && comp2
          ? `${comp1} vs ${comp2}: which ${enCat} is better for real-world use?`
          : `Common issues and trade-offs to avoid when buying a ${enCat}`,
        `What features, durability, and compatibility matter most when choosing a ${enCat}?`,
      ];
    }
  }

  return Array.from(new Set(candidates.map((item) => item.trim()).filter(Boolean))).slice(0, 6);
}

// ==================== 事实分块与品牌名格式化（从 knowledge.ts 抽取） ====================

export function requiresBrandFactVectorIndex(totalChars: number): boolean {
  return totalChars > BRAND_FACT_FULL_INJECT_MAX;
}

/**
 * 按段落感知与固定窗口重叠切分长文档事实（默认每块 600 字，重叠 80 字）。
 */
export function chunkKnowledgeText(
  rawText: string,
  chunkSize: number = BRAND_FACT_CHUNK_SIZE,
  overlap: number = BRAND_FACT_CHUNK_OVERLAP,
): string[] {
  const normalized = rawText.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];
  const chars = Array.from(normalized);
  if (chars.length <= chunkSize) {
    return [normalized];
  }

  const safeChunk = Math.max(100, chunkSize);
  const safeOverlap = Math.max(0, Math.min(overlap, Math.floor(safeChunk / 2)));
  const step = safeChunk - safeOverlap;

  const chunks: string[] = [];
  let start = 0;
  while (start < chars.length) {
    let end = Math.min(start + safeChunk, chars.length);
    if (end < chars.length) {
      const minBreak = start + Math.floor(safeChunk * 0.65);
      for (let cursor = end; cursor > minBreak; cursor -= 1) {
        const ch = chars[cursor - 1];
        if (ch === '\n' || ch === '。' || ch === '！' || ch === '？' || ch === '；') {
          end = cursor;
          break;
        }
      }
    }
    const piece = chars.slice(start, end).join('').trim();
    if (piece.length > 0) {
      chunks.push(piece);
    }
    if (end >= chars.length) break;
    const nextStart = end - safeOverlap;
    start = nextStart > start ? nextStart : start + step;
  }
  return chunks;
}

export const chunkBrandFactText = chunkKnowledgeText;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 拼接「公司全称（品牌简称）」，避免重复括号。
 */
export function formatCompanyBrandLabel(
  companyName?: string | null,
  brand?: string | null,
): string {
  const cleanCompany = (companyName ?? '').trim();
  const cleanBrand = (brand ?? '').trim();
  if (!cleanCompany) return cleanBrand;
  if (!cleanBrand) return cleanCompany;

  if (cleanCompany.toLowerCase() === cleanBrand.toLowerCase()) {
    return cleanCompany;
  }

  const escaped = escapeRegExp(cleanBrand);
  const parenBrandRegex = new RegExp(`[（(]\\s*${escaped}\\s*[）)]`, 'i');
  if (parenBrandRegex.test(cleanCompany)) {
    const dupRegex = new RegExp(`([（(]\\s*${escaped}\\s*[）)])(?:\\s*\\1)+`, 'gi');
    return cleanCompany.replace(dupRegex, '$1');
  }

  return `${cleanCompany}（${cleanBrand}）`;
}

// ==================== 品牌产品实拍图与存储工具（从 gallery.ts 抽取） ====================

export const BRAND_MEDIA_THUMB_MAX_EDGE = 240 as const;
export const BRAND_MEDIA_UPLOAD_MAX_FILES = 20 as const;
export const BRAND_MEDIA_FILE_TOO_LARGE_MSG = '单张图片不能超过 100MB';
export const BRAND_MEDIA_FILE_FORMAT_MSG = '仅支持 JPG、PNG、WebP 格式图片';

/** 保持 api-exception.filter.ts 兼容的导出别名。 */
export const GALLERY_FILE_TOO_LARGE_MSG = BRAND_MEDIA_FILE_TOO_LARGE_MSG;

export type MediaStorageSummary = {
  used: string;
  limit: string;
  usedText: string;
  limitText: string;
};

const ALLOWED_MIME_SET = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
const ALLOWED_EXT_RE = /\.(jpe?g|png|webp)$/i;

export function validateClientUploadFile(input: {
  name: string;
  size: number;
  type?: string;
}): { ok: true } | { ok: false; message: string } {
  if (!Number.isFinite(input.size) || input.size <= 0) {
    return { ok: false, message: '图片文件为空' };
  }
  if (input.size > IMAGE_MAX_INPUT_BYTES) {
    return { ok: false, message: BRAND_MEDIA_FILE_TOO_LARGE_MSG };
  }
  const mime = (input.type ?? '').trim().toLowerCase();
  const hasAllowedMime = mime.length > 0 && ALLOWED_MIME_SET.has(mime);
  const hasAllowedExt = ALLOWED_EXT_RE.test(input.name.trim());
  if (!hasAllowedMime && !hasAllowedExt) {
    return { ok: false, message: BRAND_MEDIA_FILE_FORMAT_MSG };
  }
  return { ok: true };
}

export function checkImageWidthWarning(width: number): string | undefined {
  if (Number.isFinite(width) && width > 0 && width < IMAGE_WARN_WIDTH) {
    return `图片宽度 ${width}px 小于建议值 ${IMAGE_WARN_WIDTH}px，仅提示不影响上传`;
  }
  return undefined;
}

export function formatGalleryBytes(value: bigint | number | string): string {
  let bytes: bigint;
  try {
    bytes = typeof value === 'bigint' ? value : BigInt(value);
  } catch {
    return '0 B';
  }
  if (bytes <= 0n) return '0 B';
  const kb = 1024n;
  const mb = 1024n * 1024n;
  if (bytes >= mb) {
    const whole = bytes / mb;
    const rem = ((bytes % mb) * 10n) / mb;
    return rem === 0n ? `${whole} MB` : `${whole}.${rem} MB`;
  }
  if (bytes >= kb) {
    const whole = bytes / kb;
    const rem = ((bytes % kb) * 10n) / kb;
    return rem === 0n ? `${whole} KB` : `${whole}.${rem} KB`;
  }
  return `${bytes} B`;
}

export function buildStorageSummary(used: bigint, limit: bigint): MediaStorageSummary {
  return {
    used: used.toString(),
    limit: limit.toString(),
    usedText: formatGalleryBytes(used),
    limitText: formatGalleryBytes(limit),
  };
}

function stripControlChars(value: string): string {
  let out = '';
  for (const ch of value) {
    const code = ch.charCodeAt(0);
    if (code >= 0x20 && code !== 0x7f) out += ch;
  }
  return out;
}

export function sanitizeMediaOriginalName(raw: string | undefined | null): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = stripControlChars(raw).split(/[/\\]/).pop()?.replace(/\s+/g, ' ').trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') return null;
  return Array.from(cleaned).slice(0, 160).join('');
}

// ==================== 行内 AI 配图常量与比例（从 ai-images.ts 抽取） ====================

export const AI_IMAGE_PROMPT_MIN = 5;
export const AI_IMAGE_PROMPT_MAX = 500;
export const AI_IMAGE_DEFAULT_UNIT_POINTS = 5;

export const AI_IMAGE_RATIOS = [
  '21:9',
  '16:9',
  '4:3',
  '3:2',
  '1:1',
  '2:3',
  '3:4',
  '9:16',
  '9:21',
] as const;
export type AiImageRatio = (typeof AI_IMAGE_RATIOS)[number];

export const AI_IMAGE_DEFAULT_RATIO: AiImageRatio = '16:9';

export const AI_IMAGE_RATIO_LABELS: Record<AiImageRatio, string> = {
  '21:9': '21:9 超宽横幅',
  '16:9': '16:9 宽屏横图',
  '4:3': '4:3 标准横图',
  '3:2': '3:2 摄影横图',
  '1:1': '1:1 方形构图',
  '2:3': '2:3 摄影竖图',
  '3:4': '3:4 标准竖图',
  '9:16': '9:16 竖屏长图',
  '9:21': '9:21 超长竖图',
};

export const AI_IMAGE_STYLES = [
  '写实摄影',
  '产品静物',
  '商务科技',
  '生活场景',
  '扁平插画',
  '3D立体',
] as const;
export type AiImageStyle = (typeof AI_IMAGE_STYLES)[number];

export function isAiImageRatio(value: string): value is AiImageRatio {
  return (AI_IMAGE_RATIOS as readonly string[]).includes(value);
}

export function resolveAiImageRatioDimensions(ratio: AiImageRatio): {
  width: number;
  height: number;
} {
  switch (ratio) {
    case '21:9':
      return { width: 1260, height: 540 };
    case '16:9':
      return { width: 1280, height: 720 };
    case '4:3':
      return { width: 1024, height: 768 };
    case '3:2':
      return { width: 1080, height: 720 };
    case '1:1':
      return { width: 960, height: 960 };
    case '2:3':
      return { width: 720, height: 1080 };
    case '3:4':
      return { width: 768, height: 1024 };
    case '9:16':
      return { width: 720, height: 1280 };
    case '9:21':
      return { width: 600, height: 1400 };
  }
}

export function isPlaceholderImageModel(model: string | null | undefined): boolean {
  const normalized = (model ?? '').trim().toLowerCase();
  return normalized === 'fake-image' || normalized.startsWith('fake-');
}

// ==================== Zod Schemas & DTOs ====================

function brandDomainArraySchema(max: number) {
  return z
    .array(z.string().trim().min(1, '域名不能为空').max(255, '域名长度不超过 255 字符'))
    .max(max, `最多填写 ${max} 个域名`)
    .transform((items, ctx) => {
      const seen = new Set<string>();
      const out: string[] = [];
      items.forEach((raw, idx) => {
        const normalized = normalizeBrandDomain(raw);
        if (!normalized) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [idx],
            message: `无效的域名格式：${raw}`,
          });
          return;
        }
        if (!seen.has(normalized)) {
          seen.add(normalized);
          out.push(normalized);
        }
      });
      return out;
    });
}

function brandAliasArraySchema() {
  return z
    .array(z.string().trim().min(1, '别名不能为空').max(BRAND_NAME_MAX))
    .max(BRAND_MAX_ALIASES, `最多填写 ${BRAND_MAX_ALIASES} 个别名`)
    .transform((items) => {
      const seen = new Set<string>();
      const out: string[] = [];
      for (const item of items) {
        const key = item.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(item);
      }
      return out;
    });
}

function brandSeedPromptArraySchema() {
  return z
    .array(z.string().trim().min(2, '监控问题至少 2 个字').max(300, '监控问题最多 300 字'))
    .max(BRAND_MAX_SEED_PROMPTS, `最多配置 ${BRAND_MAX_SEED_PROMPTS} 条监控问题`);
}

export const brandCompetitorSchema = z.object({
  name: z.string().trim().min(1, '请填写竞品名称').max(BRAND_NAME_MAX),
  aliases: brandAliasArraySchema().default([]),
  domains: brandDomainArraySchema(10).default([]),
});

export type BrandCompetitor = z.output<typeof brandCompetitorSchema>;

const optionalLocalCategorySchema = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? null : value),
  z
    .string()
    .trim()
    .max(BRAND_CATEGORY_MAX, `当地品类不超过 ${BRAND_CATEGORY_MAX} 字`)
    .nullable()
    .optional(),
);

export const BRAND_MAX_CONTROL_PROMPTS = 5 as const;
export const BRAND_DEFAULT_RETEST_CONTROL_PROMPTS = 2 as const;

function normalizePromptComparisonKey(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function validateControlPromptsAgainstSeeds(
  controlPrompts: readonly string[],
  seedPrompts: readonly string[],
): { ok: true } | { ok: false; duplicates: string[] } {
  const seedKeys = new Set(
    seedPrompts.map(normalizePromptComparisonKey).filter((item) => item.length > 0),
  );
  const duplicates: string[] = [];
  for (const prompt of controlPrompts) {
    const key = normalizePromptComparisonKey(prompt);
    if (key && seedKeys.has(key)) {
      duplicates.push(prompt.trim());
    }
  }
  return duplicates.length > 0 ? { ok: false, duplicates } : { ok: true };
}

function brandSupportedLocalesSchema() {
  return z
    .array(z.enum(SUPPORTED_LOCALE_CODES, { message: '不支持的目标语种' }))
    .max(SUPPORTED_LOCALE_CODES.length, `最多配置 ${SUPPORTED_LOCALE_CODES.length} 个语种`)
    .transform((items) => [...new Set(items)]);
}

function brandControlPromptArraySchema() {
  return z
    .array(z.string().trim().min(2, '对照组问句至少 2 个字').max(300, '对照组问句最多 300 字'))
    .max(50, '对照组问句单次提交不能超过 50 条')
    .transform((items) => {
      const seen = new Set<string>();
      const out: string[] = [];
      for (const item of items) {
        const key = normalizePromptComparisonKey(item);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        out.push(item);
      }
      return out;
    })
    .refine(
      (items) => items.length <= BRAND_MAX_CONTROL_PROMPTS,
      `最多配置 ${BRAND_MAX_CONTROL_PROMPTS} 条对照组问句`,
    );
}

const optionalMonthlyRetestPointCapSchema = z
  .number({ message: '月度自动复测点数上限必须为正整数' })
  .int('月度自动复测点数上限必须为正整数')
  .min(1, '月度自动复测点数上限至少为 1 点')
  .max(1_000_000, '月度自动复测点数上限不能超过 1,000,000 点')
  .nullable()
  .optional();

const brandMarketConfigBaseSchema = z.object({
  market: z.enum(GEO_MARKETS),
  locale: z.string().trim().min(2).max(16).optional(),
  region: z.string().trim().min(2).max(16).optional(),
  localBrandName: z.string().trim().min(1, '请填写当地品牌名称').max(BRAND_NAME_MAX).optional(),
  localCategory: optionalLocalCategorySchema,
  aliases: brandAliasArraySchema().default([]),
  ownedDomains: brandDomainArraySchema(20).default([]),
  competitors: z
    .array(brandCompetitorSchema)
    .max(BRAND_MAX_COMPETITORS, `最多配置 ${BRAND_MAX_COMPETITORS} 个竞品`)
    .default([]),
  seedPrompts: brandSeedPromptArraySchema().default([]),
  supportedLocales: brandSupportedLocalesSchema().optional(),
  controlPrompts: brandControlPromptArraySchema().optional(),
  monthlyRetestPointCap: optionalMonthlyRetestPointCapSchema,
  allowCjkGlobalIdentity: z.boolean().optional(),
});

export const brandMarketConfigSchema = brandMarketConfigBaseSchema.superRefine((val, ctx) => {
  const check = validateGlobalMarketIdentity({
    market: val.market,
    localBrandName: val.localBrandName,
    localCategory: val.localCategory,
    allowCjkGlobalIdentity: val.allowCjkGlobalIdentity,
  });
  if (!check.ok) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: [check.field],
      message: check.message,
    });
  }
});

const brandMarketEntrySchema = z.union([
  z.enum(GEO_MARKETS).transform((market) => ({
    market,
    aliases: [] as string[],
    ownedDomains: [] as string[],
    competitors: [] as BrandCompetitor[],
    seedPrompts: [] as string[],
    allowCjkGlobalIdentity: undefined as boolean | undefined,
  })),
  brandMarketConfigBaseSchema,
]);

export const createBrandSchema = z
  .object({
    name: z.string().trim().min(1, '请填写品牌名称').max(BRAND_NAME_MAX),
    category: z.string().trim().min(1, '请填写所属品类').max(BRAND_CATEGORY_MAX),
    markets: z
      .array(brandMarketEntrySchema)
      .min(1, '请至少选择一个目标市场')
      .max(2)
      .refine((ms) => new Set(ms.map((m) => m.market)).size === ms.length, '目标市场不能重复'),
    aliases: brandAliasArraySchema().optional(),
    ownedDomains: brandDomainArraySchema(20).optional(),
    competitors: z
      .array(brandCompetitorSchema)
      .max(BRAND_MAX_COMPETITORS, `最多配置 ${BRAND_MAX_COMPETITORS} 个竞品`)
      .optional(),
    truthAgreed: z.boolean().optional(),
    allowCjkGlobalIdentity: z.boolean().optional(),
  })
  .superRefine((data, ctx) => {
    data.markets.forEach((entry, idx) => {
      const check = validateGlobalMarketIdentity({
        market: entry.market,
        localBrandName: 'localBrandName' in entry ? entry.localBrandName : undefined,
        fallbackBrandName: data.name,
        localCategory: 'localCategory' in entry ? entry.localCategory : undefined,
        allowCjkGlobalIdentity:
          (entry.allowCjkGlobalIdentity ?? data.allowCjkGlobalIdentity) === true,
      });
      if (!check.ok) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['markets', idx, check.field],
          message: check.message,
        });
      }
    });
  });

export type CreateBrandInput = z.input<typeof createBrandSchema>;
export type ParsedCreateBrandInput = z.output<typeof createBrandSchema>;

export const updateBrandSchema = z
  .object({
    name: z.string().trim().min(1, '请填写品牌名称').max(BRAND_NAME_MAX).optional(),
    category: z.string().trim().min(1, '请填写所属品类').max(BRAND_CATEGORY_MAX).optional(),
    truthAgreed: z.boolean().optional(),
  })
  .refine((val) => Object.keys(val).length > 0, '至少修改一项品牌信息');

export type UpdateBrandInput = z.infer<typeof updateBrandSchema>;

export const upsertBrandMarketSchema = brandMarketConfigBaseSchema.omit({ market: true });

export type UpsertBrandMarketInput = z.input<typeof upsertBrandMarketSchema>;
export type ParsedUpsertBrandMarketInput = z.output<typeof upsertBrandMarketSchema>;

export const updateBrandMarketSchema = z
  .object({
    locale: z.string().trim().min(2).max(16).optional(),
    region: z.string().trim().min(2).max(16).optional(),
    localBrandName: z.string().trim().min(1, '请填写当地品牌名称').max(BRAND_NAME_MAX).optional(),
    localCategory: optionalLocalCategorySchema,
    aliases: brandAliasArraySchema().optional(),
    ownedDomains: brandDomainArraySchema(20).optional(),
    competitors: z
      .array(brandCompetitorSchema)
      .max(BRAND_MAX_COMPETITORS, `最多配置 ${BRAND_MAX_COMPETITORS} 个竞品`)
      .optional(),
    seedPrompts: brandSeedPromptArraySchema().optional(),
    supportedLocales: brandSupportedLocalesSchema().optional(),
    controlPrompts: brandControlPromptArraySchema().optional(),
    monthlyRetestPointCap: optionalMonthlyRetestPointCapSchema,
    allowCjkGlobalIdentity: z.boolean().optional(),
  })
  .refine(
    (val) =>
      Object.entries(val).some(([k, v]) => k !== 'allowCjkGlobalIdentity' && v !== undefined),
    '至少修改一项市场配置',
  );

export type UpdateBrandMarketInput = z.input<typeof updateBrandMarketSchema>;
export type ParsedUpdateBrandMarketInput = z.output<typeof updateBrandMarketSchema>;

const optionalSourceUrlSchema = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? null : value),
  z.string().trim().url('来源链接格式不正确').max(2048).nullable().optional(),
);

const optionalBrandFactProductLineIdSchema = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? null : value),
  z.string().trim().regex(BRAND_ID_PATTERN, '产品线编号格式不正确').nullable().optional(),
);

export const brandFactsListQuerySchema = z.object({
  productLineId: z.preprocess(
    (value) =>
      value === null || (typeof value === 'string' && value.trim() === '') ? undefined : value,
    z.string().trim().regex(BRAND_ID_PATTERN, '产品线编号格式不正确').optional(),
  ),
});

export type BrandFactsListQuery = z.output<typeof brandFactsListQuerySchema>;

export const brandFactItemInputSchema = z.object({
  id: z.string().trim().regex(BRAND_ID_PATTERN, '事实卡编号不正确').optional(),
  productLineId: optionalBrandFactProductLineIdSchema,
  slot: z.enum(BRAND_FACT_SLOTS),
  title: z.string().trim().max(120, '事实卡标题不超过 120 字').optional(),
  content: z.string().trim().max(BRAND_FACT_CARD_MAX),
  sourceType: z.enum(FACT_SOURCE_TYPES).default('MANUAL'),
  sourceUrl: optionalSourceUrlSchema,
});

export const upsertBrandFactsSchema = z.object({
  facts: z.array(brandFactItemInputSchema).min(1, '请至少保存一条事实卡').max(120),
  truthAgreed: z.boolean().optional(),
  agreeTruthTerms: z.boolean().optional(),
});

export type UpsertBrandFactsInput = z.input<typeof upsertBrandFactsSchema>;
export type ParsedUpsertBrandFactsInput = z.output<typeof upsertBrandFactsSchema>;

export const extractBrandFactsSchema = z
  .object({
    sourceType: z.enum(['URL_EXTRACT', 'DOC_UPLOAD', 'MANUAL']).optional(),
    url: z.string().trim().url('请输入有效的官网链接').max(2048).optional(),
    rawText: z.string().trim().min(10, '资料内容至少 10 字').max(50_000).optional(),
    text: z.string().trim().min(10, '资料内容至少 10 字').max(50_000).optional(),
    fileName: z.string().trim().max(160).optional(),
    market: z.enum(GEO_MARKETS).optional(),
  })
  .refine((data) => Boolean(data.url || data.rawText || data.text), '请提供官网链接或粘贴产品资料');

export type ExtractBrandFactsInput = z.input<typeof extractBrandFactsSchema>;
export type ParsedExtractBrandFactsInput = z.output<typeof extractBrandFactsSchema>;

export const updateBrandMediaSchema = z
  .object({
    title: z.string().trim().min(1, '请填写图片说明').max(120, '图片说明不超过 120 字').optional(),
    shotType: z.enum(MEDIA_SHOT_TYPES).nullable().optional(),
    tags: brandMediaTagsArraySchema.optional(),
    description: z.preprocess(
      (value) => (typeof value === 'string' && value.trim() === '' ? null : value),
      z
        .string()
        .trim()
        .max(
          BRAND_MEDIA_DESCRIPTION_MAX_CHARS,
          `画面描述不超过 ${BRAND_MEDIA_DESCRIPTION_MAX_CHARS} 字`,
        )
        .nullable()
        .optional(),
    ),
    productLineId: optionalBrandFactProductLineIdSchema,
  })
  .refine(
    (val) =>
      val.title !== undefined ||
      val.shotType !== undefined ||
      val.tags !== undefined ||
      val.description !== undefined ||
      val.productLineId !== undefined,
    '请至少修改一项图片信息',
  );

export type UpdateBrandMediaInput = z.input<typeof updateBrandMediaSchema>;
export type ParsedUpdateBrandMediaInput = z.output<typeof updateBrandMediaSchema>;

const optionalNonBlankString = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((val) => (val && val.length > 0 ? val : undefined));

export const inlineAiImageGenSchema = z
  .object({
    prompt: z
      .string()
      .trim()
      .min(AI_IMAGE_PROMPT_MIN, `提示词至少 ${AI_IMAGE_PROMPT_MIN} 个字`)
      .max(AI_IMAGE_PROMPT_MAX, `提示词不超过 ${AI_IMAGE_PROMPT_MAX} 个字`),
    ratio: z.enum(AI_IMAGE_RATIOS).optional(),
    aspectRatio: z.enum(AI_IMAGE_RATIOS).optional(),
    style: optionalNonBlankString(32),
    title: optionalNonBlankString(120),
  })
  .transform(({ aspectRatio, ratio, ...rest }) => ({
    ...rest,
    ratio: ratio ?? aspectRatio ?? AI_IMAGE_DEFAULT_RATIO,
  }));

export type InlineAiImageGenInput = z.input<typeof inlineAiImageGenSchema>;
export type ParsedInlineAiImageGenInput = z.output<typeof inlineAiImageGenSchema>;

export type BrandMarketRecord = {
  id: string;
  brandId: string;
  market: GeoMarket;
  locale: string;
  region: string;
  localBrandName: string;
  localCategory?: string | null;
  aliases: string[];
  ownedDomains: string[];
  competitors: BrandCompetitor[];
  seedPrompts: string[];
  supportedLocales?: SupportedLocale[];
  controlPrompts?: string[];
  monthlyRetestPointCap?: number | null;
  createdAt: string;
  updatedAt: string;
};

export type BrandFactRecord = {
  id: string;
  brandId: string;
  productLineId?: string | null;
  slot: BrandFactSlot;
  title: string;
  content: string;
  sourceType: FactSourceType;
  sourceUrl: string | null;
  indexStatus: FactIndexStatus;
  createdAt: string;
  updatedAt: string;
};

export type BrandMediaAssetRecord = {
  id: string;
  brandId: string;
  productLineId?: string | null;
  origin: BrandMediaOrigin;
  title: string;
  shotType?: MediaShotType | null;
  tags?: string[];
  description?: string | null;
  tagStatus?: MediaTagStatus;
  objectKey: string;
  thumbKey: string | null;
  url: string;
  thumbUrl: string | null;
  mime: string;
  bytes: number;
  width: number;
  height: number;
  aiPrompt: string | null;
  aiModel: string | null;
  usedCount: number;
  createdAt: string;
};

export type BrandMediaMatchItem = BrandMediaAssetRecord & {
  score: number;
  matchedTags: string[];
  matchSource: 'vector' | 'lexical' | 'hybrid';
  markdownSnippet: string;
};

export type BrandMediaMatchResponse = {
  items: BrandMediaMatchItem[];
};

export type BrandRecord = {
  id: string;
  name: string;
  category: string;
  truthAgreementSignedAt: string | null;
  createdAt: string;
  updatedAt: string;
  markets: BrandMarketRecord[];
  factCount?: number;
  mediaCount?: number;
};

export type BrandListResponse = {
  items: BrandRecord[];
};

export type BrandDeleteResponse = {
  deleted: number;
  id: string;
  releasedBytes: number;
};

export type BrandFactsResponse = {
  brandId: string;
  truthAgreementSignedAt: string | null;
  totalChars: number;
  vectorIndexRequired: boolean;
  vectorIndexed: boolean;
  indexError?: string | null;
  items: BrandFactRecord[];
};

export type ExtractedBrandFactDraft = {
  slot: BrandFactCoreSlot;
  title: string;
  content: string;
};

export type ExtractBrandFactsResponse = {
  sourceType: FactSourceType;
  sourceUrl: string | null;
  fileName: string | null;
  extractedChars: number;
  facts: ExtractedBrandFactDraft[];
  fake: boolean;
  warnings?: string[];
  emptySlots?: BrandFactCoreSlot[];
  redirectedFromUrl?: string | null;
  languageMismatch?: boolean;
};

export type BrandMediaListResponse = {
  items: BrandMediaAssetRecord[];
  storage: MediaStorageSummary;
};

export type BrandMediaUploadResponse = {
  items: BrandMediaAssetRecord[];
  item: BrandMediaAssetRecord;
  warnings: string[];
  storage: MediaStorageSummary;
};

export type BrandMediaDeleteResponse = {
  deleted: number;
  id: string;
  releasedBytes: number;
  storage: MediaStorageSummary;
};

// ==================== 品牌市场配置 AI 一键补全契约（Issue #405） ====================

export const BRAND_MARKET_AI_SUGGEST_FIELDS = [
  'aliases',
  'competitors',
  'seedPrompts',
  'controlPrompts',
  'localIdentity',
] as const;
export type BrandMarketAiSuggestField = (typeof BRAND_MARKET_AI_SUGGEST_FIELDS)[number];

export const BRAND_SEED_PROMPT_INTENTS = [
  'BUYING_GUIDE',
  'SCENARIO_PAIN',
  'BRAND_REPUTATION',
  'COMPETITOR_VS',
  'SKU_REVIEW',
] as const;
export type BrandSeedPromptIntent = (typeof BRAND_SEED_PROMPT_INTENTS)[number];

export const BRAND_SEED_PROMPT_INTENT_LABELS: Record<BrandSeedPromptIntent, string> = {
  BUYING_GUIDE: '选购避坑',
  SCENARIO_PAIN: '场景痛点',
  BRAND_REPUTATION: '品类口碑',
  COMPETITOR_VS: '竞品替代',
  SKU_REVIEW: '参数实测',
};

const optionalSuggestSourceUrlSchema = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
  z
    .string()
    .trim()
    .url('商品或产品页链接格式不正确')
    .max(2048, '链接长度不超过 2048 字符')
    .refine((raw) => /^https?:\/\//i.test(raw), '仅支持 http:// 或 https:// 协议的公开网页链接')
    .optional(),
);

const optionalSuggestFocusHintSchema = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
  z.string().trim().max(300, '补充侧重点不超过 300 字').optional(),
);

export const brandMarketAiSuggestSchema = z.object({
  sourceUrl: optionalSuggestSourceUrlSchema,
  focusHint: optionalSuggestFocusHintSchema,
  fields: z
    .array(z.enum(BRAND_MARKET_AI_SUGGEST_FIELDS))
    .max(BRAND_MARKET_AI_SUGGEST_FIELDS.length)
    .transform((items) => [...new Set(items)])
    .optional(),
});

export type BrandMarketAiSuggestInput = z.input<typeof brandMarketAiSuggestSchema>;
export type ParsedBrandMarketAiSuggestInput = z.output<typeof brandMarketAiSuggestSchema>;

export const brandSeedPromptSuggestionSchema = z.object({
  prompt: z.string().trim().min(2, '监控问题至少 2 个字').max(300, '监控问题最多 300 字'),
  intent: z.enum(BRAND_SEED_PROMPT_INTENTS),
});

export type BrandSeedPromptSuggestion = z.output<typeof brandSeedPromptSuggestionSchema>;

export const brandMarketAiSuggestResponseSchema = z
  .object({
    market: z.enum(GEO_MARKETS),
    localBrandName: z.string().trim().min(1).max(BRAND_NAME_MAX).optional(),
    localCategory: z.string().trim().min(1).max(BRAND_CATEGORY_MAX).optional(),
    aliases: brandAliasArraySchema().default([]),
    competitors: z
      .array(brandCompetitorSchema)
      .max(BRAND_MAX_COMPETITORS, `最多配置 ${BRAND_MAX_COMPETITORS} 个竞品`)
      .default([]),
    seedPrompts: z
      .array(brandSeedPromptSuggestionSchema)
      .max(BRAND_MAX_SEED_PROMPTS, `最多配置 ${BRAND_MAX_SEED_PROMPTS} 条监控问题`)
      .default([]),
    controlPrompts: brandControlPromptArraySchema().default([]),
    fallbackUsed: z.boolean(),
    warnings: z.array(z.string().trim().min(1).max(300)).optional(),
  })
  .superRefine((data, ctx) => {
    const overlap = validateControlPromptsAgainstSeeds(
      data.controlPrompts,
      data.seedPrompts.map((item) => item.prompt),
    );
    if (!overlap.ok) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['controlPrompts'],
        message: `对照组问句不能与种子问句重复：${overlap.duplicates[0]}`,
      });
    }
  });

export type BrandMarketAiSuggestResponse = z.output<typeof brandMarketAiSuggestResponseSchema>;
