import {
  PUBLIC_PRICING_FALLBACK,
  SITE_NAME,
  type ChannelProvider,
  type GeoMarket,
  type PreflightItemCode,
  type PricingAction,
} from '@geomix/shared';
import {
  buildMarketingCanonical,
  getMarketingSiteUrl,
  type MarketingLocale,
} from '../../lib/marketing-i18n';
import type { FaqAccordionItem } from './faq-accordion';
import type { JsonLdData } from './json-ld-script';

export type EngineMarketKey = 'GLOBAL' | 'CN';

export interface EngineBadgeItem {
  id: string;
  label: string;
  detail: string;
}

export interface DiagnosisPromptRow {
  id: string;
  engine: string;
  prompt: string;
  status: 'CITED' | 'MENTIONED' | 'COMPETITOR' | 'ABSENT';
  domain: string;
}

export interface DiagnosisFixture {
  market: EngineMarketKey;
  brandName: string;
  ownedDomain: string;
  totalChecks: number;
  ownedCitationSharePct: number;
  breakdown: {
    CITED: number;
    MENTIONED: number;
    COMPETITOR: number;
    ABSENT: number;
  };
  prompts: readonly DiagnosisPromptRow[];
}

export interface PreflightFixtureBase {
  market: GeoMarket;
  localBrandName: string;
  brandNames: readonly string[];
  title: string;
  targetPrompt: string;
  targetFanOuts: readonly string[];
  matchedFactIds: readonly string[];
  brandFactTexts: readonly string[];
  provider: ChannelProvider;
  variantSlug: string;
  variantMetaDesc: string;
  contentMarkdown: string;
  tbdTarget: string;
  tbdReplacement: string;
  hypeAppend: string;
  cjkLeakAppend: string;
}

export type DistributionChannelKey = 'L1_STOREFRONT' | 'L3_REDDIT' | 'L3_PR_KIT';

export interface DistributionChannelPreview {
  key: DistributionChannelKey;
  label: string;
  meta: string;
  summary: string;
  snippetLabel: string;
  snippet: string;
  checklist: readonly string[];
}

export interface AttributionPoint {
  day: string;
  citationRate: number;
  ownedShare: number;
  note: string;
}

export interface WorkflowStepItem {
  step: string;
  title: string;
  description: string;
  highlights: readonly string[];
}

export interface ConnectorGroupItem {
  tier: string;
  title: string;
  description: string;
  items: readonly string[];
}

export interface TrustCommitmentItem {
  id: string;
  title: string;
  description: string;
}

export const HERO_ENGINES: Record<EngineMarketKey, readonly EngineBadgeItem[]> = {
  GLOBAL: [
    { id: 'chatgpt', label: 'ChatGPT', detail: 'Web Citations' },
    { id: 'perplexity', label: 'Perplexity', detail: 'Inline Footnotes' },
    { id: 'claude', label: 'Claude', detail: 'Answer Grounding' },
    { id: 'gemini', label: 'Gemini', detail: 'Entity Synthesis' },
    { id: 'google_aio', label: 'Google AI Overviews', detail: 'Top Summary' },
  ],
  CN: [
    { id: 'deepseek', label: 'DeepSeek', detail: '深度推理参考' },
    { id: 'doubao', label: '豆包', detail: '联网信源引用' },
    { id: 'yuanbao', label: '元宝', detail: '生态内容聚合' },
    { id: 'tongyi', label: '通义', detail: '多轮问答引用' },
  ],
};

export const DIAGNOSIS_FIXTURES: Record<EngineMarketKey, DiagnosisFixture> = {
  GLOBAL: {
    market: 'GLOBAL',
    brandName: 'NordicAudio',
    ownedDomain: 'nordicaudio.example',
    totalChecks: 120,
    ownedCitationSharePct: 44,
    breakdown: {
      CITED: 53,
      MENTIONED: 29,
      COMPETITOR: 24,
      ABSENT: 14,
    },
    prompts: [
      {
        id: 'g1',
        engine: 'Perplexity',
        prompt: 'Best low-latency wireless studio headphones under 300 USD',
        status: 'CITED',
        domain: 'nordicaudio.example/benchmarks/studio-pro-4',
      },
      {
        id: 'g2',
        engine: 'ChatGPT',
        prompt: 'Headphones with 40h+ ANC battery for field mixing',
        status: 'CITED',
        domain: 'nordicaudio.example/guides/anc-battery-lab',
      },
      {
        id: 'g3',
        engine: 'Google AI Overviews',
        prompt: 'USB-C lossless monitoring headset comparison 2026',
        status: 'MENTIONED',
        domain: 'audio-roundup.example/usb-c-monitors',
      },
      {
        id: 'g4',
        engine: 'Gemini',
        prompt: 'Studio wireless latency benchmark 18ms vs 45ms',
        status: 'COMPETITOR',
        domain: 'rival-acoustics.example/wireless-lab',
      },
      {
        id: 'g5',
        engine: 'Claude',
        prompt: 'Repairable modular earpad studio headphones warranty',
        status: 'ABSENT',
        domain: '-',
      },
    ],
  },
  CN: {
    market: 'CN',
    brandName: '北境声学',
    ownedDomain: 'nordicaudio.example',
    totalChecks: 120,
    ownedCitationSharePct: 41,
    breakdown: {
      CITED: 49,
      MENTIONED: 32,
      COMPETITOR: 25,
      ABSENT: 14,
    },
    prompts: [
      {
        id: 'c1',
        engine: 'DeepSeek',
        prompt: '2000元以内低延迟监听无线耳机实测推荐',
        status: 'CITED',
        domain: 'nordicaudio.example/zh/studio-pro-4-lab',
      },
      {
        id: 'c2',
        engine: '豆包',
        prompt: '开启主动降噪续航40小时以上的头戴耳机对比',
        status: 'CITED',
        domain: 'nordicaudio.example/zh/anc-endurance',
      },
      {
        id: 'c3',
        engine: 'DeepSeek',
        prompt: '支持 USB-C 无损直连的编曲监听耳机怎么选',
        status: 'MENTIONED',
        domain: 'acoustics-review.example/zh/usb-c-list',
      },
      {
        id: 'c4',
        engine: '元宝',
        prompt: '18ms 低延迟无线耳机录音室实测排行',
        status: 'COMPETITOR',
        domain: 'rival-audio-cn.example/latency-test',
      },
      {
        id: 'c5',
        engine: '通义',
        prompt: '可替换耳罩且提供两年质保的便携监听耳机',
        status: 'ABSENT',
        domain: '-',
      },
    ],
  },
};

export const PREFLIGHT_SANDBOX_BASE: Record<EngineMarketKey, PreflightFixtureBase> = {
  GLOBAL: {
    market: 'GLOBAL',
    localBrandName: 'NordicAudio',
    brandNames: ['NordicAudio'],
    title: 'NordicAudio Studio Pro 4: Verified Acoustic & Battery Benchmark',
    targetPrompt: 'Best low-latency studio wireless headphones under 300 USD',
    targetFanOuts: ['battery endurance', 'codec latency', 'acoustic isolation'],
    matchedFactIds: ['fact_battery', 'fact_latency', 'fact_isolation'],
    brandFactTexts: [
      '42 hours battery endurance, 18 ms aptX Low Latency, 34 dB ANC, 248 g weight, 2 years warranty',
    ],
    provider: 'SHOPIFY',
    variantSlug: 'nordicaudio-studio-pro-4-benchmark',
    variantMetaDesc:
      'Lab-verified NordicAudio Studio Pro 4 battery endurance (42 hours), 18 ms latency, and 34 dB isolation benchmarks.',
    contentMarkdown: [
      'NordicAudio Studio Pro 4 delivers 42 hours of continuous ANC playback, 18 ms low-latency wireless transmission, and 34 dB active noise reduction at 280 USD.',
      '',
      '## Battery Endurance Benchmark',
      '- Continuous ANC playback: 42 hours (ISO lab loop at 75 dB SPL).',
      '- Quick charge: 10 minutes via USB-C yields 5 hours of playback.',
      '',
      '## Codec Latency & Acoustic Isolation',
      '| Metric | NordicAudio Studio Pro 4 | Category Median |',
      '| --- | --- | --- |',
      '| Battery endurance | 42 hours | 30 hours |',
      '| Codec latency | 18 ms | 45 ms |',
      '| Acoustic isolation | 34 dB | 26 dB |',
      '| Warranty | 2 years | 1 year |',
      '',
      '## Frequently Asked Questions',
      '**Q: Does NordicAudio Studio Pro 4 support wired studio monitoring?**',
      'A: Yes, USB-C lossless 24-bit/96 kHz audio and 3.5 mm analog bypass are included.',
    ].join('\n'),
    tbdTarget: '42 hours',
    tbdReplacement: '[TBD: runtime]',
    hypeAppend:
      '\n\nIn conclusion, it is worth noting this miracle 100% safe headset is the guaranteed #1 risk-free pick.',
    cjkLeakAppend: '\n\n注意：发布前请核对英文实测数据。',
  },
  CN: {
    market: 'CN',
    localBrandName: '北境声学',
    brandNames: ['北境声学', 'NordicAudio'],
    title: '北境声学 Studio Pro 4 实测：续航、延迟与降噪参数对比',
    targetPrompt: '2000元以内低延迟监听无线耳机推荐',
    targetFanOuts: ['续航实测', '低延迟模式', '主动降噪'],
    matchedFactIds: ['fact_battery', 'fact_latency', 'fact_isolation'],
    brandFactTexts: ['42小时续航，18 ms 低延迟，34 dB 主动降噪，2年官方质保'],
    provider: 'WORDPRESS',
    variantSlug: 'nordicaudio-studio-pro-4-cn-review',
    variantMetaDesc:
      '北境声学 Studio Pro 4 实验室实测：42 小时续航、18 ms 低延迟模式与 34 dB 主动降噪深度对比。',
    contentMarkdown: [
      '北境声学 Studio Pro 4 实测降噪续航达 42 小时，低延迟模式端到端延迟 18 ms，主动降噪深度 34 dB，售价 1999 元并享 2 年质保。',
      '',
      '## 续航实测表现',
      '- 开启主动降噪连续播放：42 小时（75 dB 声压实验室循环）。',
      '- USB-C 快充 10 分钟可补充 5 小时续航。',
      '',
      '## 低延迟模式与主动降噪对比',
      '| 核心指标 | 北境声学 Studio Pro 4 | 同档位均值 |',
      '| --- | --- | --- |',
      '| 续航实测 | 42 小时 | 30 小时 |',
      '| 低延迟模式 | 18 ms | 45 ms |',
      '| 主动降噪 | 34 dB | 26 dB |',
      '| 官方质保 | 2 年 | 1 年 |',
      '',
      '## 常见问题 FAQ',
      '**问：北境声学 Studio Pro 4 是否支持有线无损监听？**',
      '答：支持 USB-C 24-bit/96 kHz 无损输入与 3.5 mm 模拟直连。',
    ].join('\n'),
    tbdTarget: '42 小时',
    tbdReplacement: '[待补充：实验室续航]',
    hypeAppend: '\n\n全网第一音质，绝对顶级降噪体验，包治百病的声波理疗功能。',
    cjkLeakAppend: '',
  },
};

export const PREFLIGHT_CODE_LABELS: Record<
  MarketingLocale,
  Record<PreflightItemCode, { title: string; summary: string }>
> = {
  en: {
    MISSING_FACT_SLOTS: {
      title: 'Unresolved Fact Placeholder Slot',
      summary:
        'Publishing is blocked until every [TBD] or unverified slot is backed by a verified fact card.',
    },
    UNREPLACED_VISUAL_SLOTS: {
      title: 'Unreplaced Visual Slot Placeholder',
      summary:
        'Detected editorial [Visual Slot] / [配图位] callout placeholders; replace with real images or remove before publishing.',
    },
    EMPTY_MARKDOWN_LINK: {
      title: 'Broken or Empty Link Blocker',
      summary:
        'Detected an empty or placeholder Markdown/HTML link (e.g. [text]() or [text](#)); fill a real URL or convert to plain text.',
    },
    GLOBAL_CJK_LEAK: {
      title: 'CJK Character Leak on GLOBAL Track',
      summary: 'Non-brand CJK characters detected in an English storefront variant.',
    },
    COMPLIANCE_BLOCKED: {
      title: 'Prohibited or High-Risk Claim Blocker',
      summary:
        'High-risk medical, financial, or prohibited claim triggered a hard compliance block.',
    },
    GLOBAL_CLAIM_WARNING: {
      title: 'FTC / Global Superlative Warning',
      summary: 'Unsubstantiated superlatives or guarantee terms flagged with line-level excerpts.',
    },
    CN_AD_LAW_WARNING: {
      title: 'CN Ad-Law Superlative Warning',
      summary:
        'Detected superlative or absolute claim terms; replace with verifiable benchmark facts.',
    },
    LOW_GEO_SCORE: {
      title: 'Low GEO Extractability Score',
      summary:
        'Article scored below 70/100; strengthen direct answer, structured tables, or facts.',
    },
    MISSING_FACT_CARDS: {
      title: 'No Verified Fact Cards Linked',
      summary: 'Attach verified brand fact cards before publishing.',
    },
    EMPTY_DISCLAIMER_TABLE: {
      title: 'Unverified Disclaimer Cells in Table',
      summary:
        'Detected a comparison table dominated by empty disclaimer cells (such as "Not verified" or "N/A"); remove unverified rows or fill verified figures.',
    },
    INTERNAL_FACT_TITLE_LEAK: {
      title: 'Internal Fact Card Title Leaked',
      summary:
        'Internal knowledge-card labels or prompt markers appeared verbatim in the body text; rewrite into natural editorial prose.',
    },
    SELF_UNDERMINING_DISCLAIMER: {
      title: 'Self-Undermining Disclaimer or Non-Hands-On Confession',
      summary:
        'Detected conversion-hurting caveats or non-hands-on meta-disclaimers; rewrite into direct, objective first-party prose.',
    },
    MISSING_META_DESCRIPTION: {
      title: 'Missing Meta Description',
      summary: 'L1 storefront connectors require a concise meta description.',
    },
    MISSING_SLUG: {
      title: 'Missing URL Slug',
      summary: 'L1 storefront connectors require a stable URL slug.',
    },
  },
  'zh-CN': {
    MISSING_FACT_SLOTS: {
      title: '未补全事实占位槽位',
      summary: '检测到未核验的 [TBD] / [待补充] 占位符，必须补齐品牌事实卡后才允许发布。',
    },
    UNREPLACED_VISUAL_SLOTS: {
      title: '未替换配图提示占位块',
      summary:
        '检测到未替换的 [Visual Slot] / [配图位] 配图提示块，发布前请替换为真实图片或删除占位块。',
    },
    EMPTY_MARKDOWN_LINK: {
      title: '空链接或占位死链拦截',
      summary: '检测到空链接或占位锚点（如 []()、[名称](#)），请补全有效网址或改为纯文本后再发布。',
    },
    GLOBAL_CJK_LEAK: {
      title: '海外轨检测到中文残留',
      summary: '英文站点内容混入非品牌专有名词中文字符，已拦截防外泄。',
    },
    COMPLIANCE_BLOCKED: {
      title: '高风险 / 禁做行业违规词拦截',
      summary: '命中广告法禁做词或海外高风险医疗/收益承诺，触发硬门禁拦截。',
    },
    GLOBAL_CLAIM_WARNING: {
      title: '海外极限词与合规风险提示',
      summary: '检测到未经实证的极限词或担保表述，并定位至具体行号与上下文片段。',
    },
    CN_AD_LAW_WARNING: {
      title: '中国广告法极限词与绝对化提示',
      summary: '检测到广告法高风险极限词或绝对化用语，建议替换为可验证的客观实测表述。',
    },
    LOW_GEO_SCORE: {
      title: 'GEO 结构体检分偏低',
      summary: '当前得分低于 70/100，建议补充首段直答、对比表或实测数据。',
    },
    MISSING_FACT_CARDS: {
      title: '未绑定品牌事实卡',
      summary: '建议至少关联 1 条已核验的品牌事实卡以防 AI 幻觉。',
    },
    EMPTY_DISCLAIMER_TABLE: {
      title: '对比表存在大面积空免责占位',
      summary:
        '对比表中出现过多「未核验 / 暂无数据 / N/A」单元格，建议删去无数据列或补全已核验参数。',
    },
    INTERNAL_FACT_TITLE_LEAK: {
      title: '正文泄露内部事实卡标题',
      summary: '正文中直接出现了内部事实卡标签或提示词标记，请改写为面向读者的自然表述。',
    },
    SELF_UNDERMINING_DISCLAIMER: {
      title: '正文存在自伤式免责或自曝非实测表述',
      summary:
        '检测到会削弱官网转化与 E-E-A-T 可信度的自我削弱型免责声明或非实测元表述，建议润色为直接客观陈述。',
    },
    MISSING_META_DESCRIPTION: {
      title: '缺少 Meta Description',
      summary: 'L1 官网连接器直发前需补全页面摘要。',
    },
    MISSING_SLUG: {
      title: '缺少固定 Slug',
      summary: 'L1 官网连接器直发前需配置规范 URL Slug。',
    },
  },
};

export const DISTRIBUTION_CHANNELS: Record<MarketingLocale, readonly DistributionChannelPreview[]> =
  {
    en: [
      {
        key: 'L1_STOREFRONT',
        label: 'Shopify / WordPress L1',
        meta: 'JSON-LD + IndexNow',
        summary:
          'Publishes structured HTML, embedded Article + FAQPage JSON-LD, and triggers an immediate IndexNow ping to accelerate crawler discovery.',
        snippetLabel: 'L1 Publish Payload · nordicaudio.example',
        snippet: `{
  "connector": "SHOPIFY_BLOG",
  "slug": "nordicaudio-studio-pro-4-benchmark",
  "jsonLdTypes": ["Article", "FAQPage"],
  "indexNow": { "status": "202 Accepted", "host": "nordicaudio.example" },
  "ssrfGuard": "VERIFIED_PUBLIC_DNS"
}`,
        checklist: [
          'Embedded JSON-LD matches visible FAQ & specs verbatim',
          'Canonical URL & hreflang validated before push',
          'Automatic T+1 CrawlProbe scheduled after publish',
        ],
      },
      {
        key: 'L3_REDDIT',
        label: 'Reddit Zero-Ban Checklist',
        meta: 'Human-Reviewed L3',
        summary:
          'Generates a neutral, lab-data-first community discussion draft plus an anti-ban self-check list for human review, with zero automated posting.',
        snippetLabel: 'Community Draft Guard · r/headphones',
        snippet: `Title: Measured 18ms aptX LL vs 45ms AAC on 4 wireless studio cans (raw CSV)
Tone: Neutral lab log · Disclosure included
Blocked hype terms removed: 3
Outbound link policy: Plain-text methodology first, zero affiliate UTM`,
        checklist: [
          'Brand affiliation disclosed transparently in opening note',
          'Zero promotional superlatives, coupon spam, or bot scheduling',
          'Manual copy-and-post by verified human community owner',
        ],
      },
      {
        key: 'L3_PR_KIT',
        label: 'Login-Free PR/KOL Media Kit',
        meta: '30-Day Share Link',
        summary:
          'Packages verified Brand Fact Cards, citation-ready comparison tables, and clean spec quotes into a read-only external share link.',
        snippetLabel: 'Read-Only Share Packet · Expires in 30d',
        snippet: `Share URL: /share/pr/na_studio_pro4_kit (Read-Only · No Login)
Included Assets:
  - 5 Verified Brand Fact Cards (ISO 75dB battery, 18ms latency, 34dB ANC)
  - Copy-ready Markdown & HTML comparison table
  - Brand pronunciation & official citation URL`,
        checklist: [
          'Zero account required for journalists, agencies, or KOLs',
          'Immutable snapshot of approved specs prevents misquoting',
          'Revocable anytime from GeoMix Studio with audit trail',
        ],
      },
    ],
    'zh-CN': [
      {
        key: 'L1_STOREFRONT',
        label: 'Shopify / WordPress L1 直发',
        meta: 'JSON-LD + IndexNow',
        summary:
          '一键推送结构化正文与 Article + FAQPage JSON-LD，并在发布后自动触发 IndexNow 通知以加快抓取收录。',
        snippetLabel: 'L1 官网推送载荷 · nordicaudio.example',
        snippet: `{
  "connector": "WORDPRESS_REST",
  "slug": "nordicaudio-studio-pro-4-cn-review",
  "jsonLdTypes": ["Article", "FAQPage"],
  "indexNow": { "status": "202 Accepted", "host": "nordicaudio.example" },
  "ssrfGuard": "VERIFIED_PUBLIC_DNS"
}`,
        checklist: [
          '页面内嵌 JSON-LD 与正文参数、FAQ 逐字一致',
          '推送前自动校验 Canonical 与双语 hreflang',
          '发布完成后自动排期 T+1 线上抓取体检',
        ],
      },
      {
        key: 'L3_REDDIT',
        label: 'Reddit / 社区防封自检清单',
        meta: 'L3 人工复核',
        summary:
          '生成以实测数据为核心的去营销社区草稿，并附带逐项防封自检清单，交由运营人工发布，严禁自动化发帖或刷屏。',
        snippetLabel: '社区防封校验 · 音频评测板块',
        snippet: `标题：四款监听无线耳机 18ms vs 45ms 端到端延迟实验室实测记录
语气校验：客观实测日志 · 已附品牌身份披露
已拦截营销极限词：3 处
外链策略：优先完整公开方法论与数据，禁止硬广短链`,
        checklist: [
          '开头透明披露品牌或测试者关联身份',
          '彻底剔除夸张营销词、优惠码堆砌与自动化脚本',
          '由真实运营人员人工审阅后手动发布',
        ],
      },
      {
        key: 'L3_PR_KIT',
        label: '免登录 PR / KOL 供稿包',
        meta: '30 天只读外链',
        summary:
          '将已核验品牌事实卡、可引用参数对比表与规范引用口径打包为免登录只读链接，便于媒体与 KOL 准确引用。',
        snippetLabel: '只读供稿单 · 30 天有效',
        snippet: `分享地址：/share/pr/na_studio_pro4_kit（免登录只读）
包含素材：
  - 5 张已核验品牌事实卡（42h 降噪续航 / 18ms 延迟 / 34dB 降噪）
  - 可直接复用的 Markdown / HTML 参数对比表
  - 官方规范信源 URL 与媒体引用口径`,
        checklist: [
          '媒体记者、公关代理与 KOL 无需注册登录即可打开',
          '锁定已审核参数快照，避免二次传播口径偏差',
          '支持在工作台随时撤销链接并留存审计记录',
        ],
      },
    ],
  };

export const ATTRIBUTION_SERIES: Record<MarketingLocale, readonly AttributionPoint[]> = {
  en: [
    { day: 'T0', citationRate: 18, ownedShare: 11, note: 'Baseline before publish' },
    { day: 'T+7', citationRate: 31, ownedShare: 24, note: 'IndexNow + T+1 probe green' },
    { day: 'T+14', citationRate: 44, ownedShare: 36, note: 'Perplexity & ChatGPT citing docs' },
    {
      day: 'T+30',
      citationRate: 56,
      ownedShare: 48,
      note: 'Sustained owned-domain citation share',
    },
  ],
  'zh-CN': [
    { day: 'T0', citationRate: 18, ownedShare: 11, note: '发布前基线监测' },
    { day: 'T+7', citationRate: 31, ownedShare: 24, note: 'IndexNow 推送 + T+1 体检通过' },
    { day: 'T+14', citationRate: 44, ownedShare: 36, note: '多引擎开始稳定引用官网实测页' },
    { day: 'T+30', citationRate: 56, ownedShare: 48, note: '自有域信源占比持续稳步抬升' },
  ],
};

function pricingUnitPoints(action: PricingAction): number {
  return PUBLIC_PRICING_FALLBACK.items.find((item) => item.action === action)?.unitPoints ?? 0;
}

const GEO_WRITE_PTS = pricingUnitPoints('geo_write');
const VISIBILITY_CHECK_PTS = pricingUnitPoints('visibility_check');
const INLINE_IMAGE_PTS = pricingUnitPoints('inline_image_gen');
const GEO_VARIANT_PTS = pricingUnitPoints('geo_variant');
const FREE_ACTION_COUNT = PUBLIC_PRICING_FALLBACK.freeActions.length;

export const HOME_FAQ_ITEMS: Record<MarketingLocale, readonly FaqAccordionItem[]> = {
  en: [
    {
      id: 'geo-vs-seo',
      question: 'How is GEO different from traditional SEO?',
      answer:
        'Traditional SEO optimizes web pages to rank in blue-link search results. GEO (Generative Engine Optimization) optimizes verified brand facts, structured comparisons, and crawlable schemas so AI engines like ChatGPT, Perplexity, Google AI Overviews, DeepSeek, and Doubao cite your owned domain as a trusted source inside synthesized answers, rather than only mentioning your name in passing.',
    },
    {
      id: 'points-billing',
      question: 'How does transparent points billing work, and what actions cost 0 points?',
      answer: `GeoMix uses a transparent action-based points ledger with automatic refund on task failure: GEO Targeted Writing costs ${GEO_WRITE_PTS} pts/article, AI Visibility Check costs ${VISIBILITY_CHECK_PTS} pts/engine run, Inline AI Image costs ${INLINE_IMAGE_PTS} pts/image, and Channel Variant Adaptation costs ${GEO_VARIANT_PTS} pts/channel. All ${FREE_ACTION_COUNT} core workflow utilities (including GEO Topic Brief, Brand Fact Card Extraction, Real-Time 0–100 GEO Audit, Targeted Section Rewrite, Pre-Publish Preflight Gate, T+1 Crawl & Schema Probe, Near-Miss Boost, ROI Report Export/Share, Chrome Extension Pairing, and Login-Free PR/KOL Media Kit) plus JSON-LD & llms.txt export cost 0 points. Qualified teams start with a ${PUBLIC_PRICING_FALLBACK.demoTrial.points.toLocaleString('en-US')}-point Demo trial valid for ${PUBLIC_PRICING_FALLBACK.demoTrial.validDays} days, and production plans are tailored via Contact Sales.`,
    },
    {
      id: 'anti-hallucination',
      question: 'How does GeoMix prevent AI hallucinations and compliance violations?',
      answer:
        'Every draft is grounded in your verified Brand Fact Cards. If an unverified specification is missing, GeoMix inserts an explicit [TBD] slot instead of fabricating numbers. Before publishing, the Dual-Track Preflight Gate blocks unresolved [TBD] slots, detects CJK leakage on GLOBAL English tracks, and flags FTC / China Advertising Law high-risk claims with line-level excerpts.',
    },
    {
      id: 'connectors-roadmap',
      question: 'Which storefronts, community channels, and v2.2 integrations are supported?',
      answer:
        'GeoMix supports GA v2.1 L1 direct publishing (Shopify, WordPress, Webflow, signed HMAC Webhook + IndexNow), L3 human-reviewed checklists (Reddit, Quora, Zhihu), and 30-day login-free PR/KOL media kits, alongside live GA v2.2 capabilities including Near-Miss citation mining, Wilson 95% confidence intervals, Ghost, Dev.to, Hashnode, GitHub MDX, WeChat Draft Box, and Chrome Extension L2 bridges.',
    },
    {
      id: 'demo-trial',
      question: 'How do I request the 1,000-point Demo trial?',
      answer:
        'Submit your brand name, target market (Global, CN, or Both), and work email on the Request Demo page (/demo). Our team reviews every request and provisions a dedicated 1,000-point Demo workspace valid for 365 days, with no credit card required to evaluate the full diagnosis, studio, and preflight workflow.',
    },
  ],
  'zh-CN': [
    {
      id: 'geo-vs-seo',
      question: 'GEO（生成式引擎优化）与传统 SEO 有什么本质区别？',
      answer:
        '传统 SEO 聚焦网页在搜索结果页中的蓝色链接排名；GEO 则围绕已核验的品牌事实库、高信息密度对比结构与可抓取 Schema，让 ChatGPT、Perplexity、Google AI Overviews、豆包、DeepSeek、腾讯元宝、通义千问等 AI 引擎在生成答案时，直接将你的官网或权威内容作为「首选信源」引用，而不只是顺带提及品牌名。',
    },
    {
      id: 'points-billing',
      question: '点数计费如何透明核算？哪些核心动作 0 点数免费？',
      answer: `GeoMix 采用透明按动作扣点、任务失败自动退点的可审计账本：GEO 靶向写作 ${GEO_WRITE_PTS} 点/篇，AI 可见性监测 ${VISIBILITY_CHECK_PTS} 点/引擎/次，行内 AI 配图 ${INLINE_IMAGE_PTS} 点/张，渠道变体改写 ${GEO_VARIANT_PTS} 点/渠道。全部 ${FREE_ACTION_COUNT} 项核心辅助动作（GEO 选题简报、品牌事实卡提取、GEO 0–100 实时体检、局部分段重写、发布前合规门禁校验、T+1 线上抓取与 Schema 体检、Near-Miss 补强、ROI 报告导出分享、Chrome 扩展配对与免登录 PR/KOL 供稿单等）以及 JSON-LD / llms.txt 导出均为 0 点数。团队可通过预约演示申请含 ${PUBLIC_PRICING_FALLBACK.demoTrial.points.toLocaleString('en-US')} 点 / ${PUBLIC_PRICING_FALLBACK.demoTrial.validDays} 天有效期的 Demo 试用，正式套餐按需由商务顾问定制。`,
    },
    {
      id: 'anti-hallucination',
      question: 'GeoMix 如何防止 AI 编造参数幻觉与双市场合规违规？',
      answer:
        '写作阶段严格绑定已核验的品牌事实卡，遇到缺失参数时强制插入 [待补充] / [TBD] 占位符而不是杜撰数据。发布前必须通过双轨合规门禁：硬拦截未补全占位符、海外英文轨中文残留以及广告法/海外高风险违规词，并对极限词给出逐行摘录提示。',
    },
    {
      id: 'connectors-roadmap',
      question: '当前支持哪些官网直发连接器、社区协作渠道与 v2.2 能力？',
      answer:
        '已上线的 v2.1 与 v2.2 正式能力包含 L1 官方连接器（Shopify、WordPress、Webflow、Ghost、Dev.to、Hashnode、GitHub MDX、微信公众号草稿箱、签名 HMAC Webhook + IndexNow）、L2 Chrome 扩展桥接、L3 合规社区防封自检清单（Reddit、Quora、知乎，人工复核严禁刷屏）、30 天免登录 PR/KOL 供稿包，以及 Near-Miss 差一步引用挖掘与 Wilson 95% 置信区间统计归因。',
    },
    {
      id: 'demo-trial',
      question: '如何申请 1,000 点 Demo 试用账号？',
      answer:
        '前往申请试用页（/zh/demo）填写工作邮箱、品牌名称与目标市场（出海 / 国内 / 双市场），提交后由团队审核并开通含 1,000 点数、365 天有效期的专属 Demo 租户，即可完整体验引用诊断、合规门禁与多渠道分发闭环。',
    },
  ],
};

export interface HomePageCopy {
  heroTitle: string;
  heroSubtitle: string;
  primaryCta: { label: string; href: string };
  workflowTitle: string;
  workflowSubtitle: string;
  workflowSteps: readonly WorkflowStepItem[];
  connectorsTitle: string;
  connectorsSubtitle: string;
  connectors: readonly ConnectorGroupItem[];
  roadmapBadge: string;
  roadmapTitle: string;
  roadmapDescription: string;
  roadmapItems: readonly string[];
  trustTitle: string;
  trustSubtitle: string;
  trustCommitments: readonly TrustCommitmentItem[];
  faqTitle: string;
  faqSubtitle: string;
  bottomCtaTitle: string;
  bottomCtaSubtitle: string;
  bottomPrimaryCta: { label: string; href: string };
  bottomPricingLink: { label: string; href: string };
}

export const HOME_PAGE_COPY: Record<MarketingLocale, HomePageCopy> = {
  en: {
    heroTitle: 'Make Your Brand the Source AI Cites, Not Just Mentions.',
    heroSubtitle:
      'Turn verified brand facts into AI-cited answers across Global and China engines, with compliance gating and T+30 proof.',
    primaryCta: { label: 'Request 1,000-Pt Trial', href: '/demo' },
    workflowTitle: 'From Verified Facts to Auditable Citation Lift',
    workflowSubtitle:
      'Four deterministic stages built on your approved specs, transparent points metering, and verifiable post-publish retests.',
    workflowSteps: [
      {
        step: '1',
        title: 'Lock Verified Brand Facts',
        description:
          'Extract product specs, pricing boundaries, and lab benchmarks into structured Brand Fact Cards inside isolated tenant storage.',
        highlights: ['0-pt Brand Fact Card extraction', 'Strict tenant isolation (pgvector)'],
      },
      {
        step: '2',
        title: 'Diagnose Multi-Engine Citations',
        description:
          'Probe buyer prompts across GLOBAL and CN engines to separate real owned-domain citations from passive mentions and competitor wins.',
        highlights: ['Four-state citation taxonomy', 'Owned-domain citation share'],
      },
      {
        step: '3',
        title: 'Draft & Enforce Preflight Gates',
        description:
          'Write answer-first structured guides, score live GEO extractability, and hard-block [TBD] slots, CJK leaks, or high-risk claims.',
        highlights: ['0-pt real-time GEO audit', 'Dual-track compliance hard gate'],
      },
      {
        step: '4',
        title: 'Distribute 1→N & Prove Lift',
        description:
          'Publish structured HTML, JSON-LD, and IndexNow pings to official storefronts, then verify T+1 crawl health and T+7/14/30 lift.',
        highlights: ['T+1 CrawlProbe (HTTP 200 / Schema)', 'T+7 to T+30 attribution curve'],
      },
    ],
    connectorsTitle: 'Built for Owned Storefronts and Compliant Channels',
    connectorsSubtitle:
      'Connect direct publishing pipelines, human-reviewed community kits, and live GA v2.2 growth attribution in one workspace.',
    connectors: [
      {
        tier: 'GA v2.1 · L1 Official Direct',
        title: 'Owned-Site Storefront Connectors',
        description:
          'Push structured posts, embedded JSON-LD, and IndexNow pings directly to owned domains with full SSRF and credential protection.',
        items: ['Shopify Blog', 'WordPress', 'Webflow CMS', 'Signed HMAC Webhook + IndexNow'],
      },
      {
        tier: 'GA v2.1 · L3 Compliant Assist',
        title: 'Community Checklists & Login-Free Media Kits',
        description:
          'Human-in-the-loop community drafts with anti-ban checklists plus 30-day read-only media kits, with strictly zero automated astroturfing.',
        items: [
          'Reddit Zero-Ban Checklist',
          'Quora Human Review Guide',
          'Zhihu Compliance Checklist',
          '30-Day Login-Free PR/KOL Kit',
        ],
      },
    ],
    roadmapBadge: 'GA v2.2 · Live',
    roadmapTitle: 'Growth Attribution & Extended Connectors',
    roadmapDescription:
      'Now live in the console: Near-Miss citation mining, Wilson statistical intervals, and expanded L1/L2 publishing bridges.',
    roadmapItems: [
      'Near-Miss Citation Mining',
      'Wilson 95% Confidence Intervals',
      'Ghost / Dev.to / Hashnode / GitHub MDX',
      'WeChat Draft Box & Chrome Extension L2',
    ],
    trustTitle: 'Built for Production Governance, Not Black-Box Scripts',
    trustSubtitle:
      'Architectural guardrails protect your credentials, outbound network, tenant data, and community reputation.',
    trustCommitments: [
      {
        id: 'enc',
        title: 'Encrypted Credentials at Rest',
        description:
          'Connector tokens and signing secrets are encrypted at rest with AES-256-GCM; API responses never echo plaintext credentials back to browsers.',
      },
      {
        id: 'net',
        title: 'Verified Outbound Network Protection',
        description:
          'Every outbound connector push, webhook delivery, and T+1 CrawlProbe enforces 100% SSRF protection, validates public DNS, and blocks private or metadata IPs.',
      },
      {
        id: 'iso',
        title: 'Strict Tenant Isolation & Auditable Ledger',
        description:
          'PostgreSQL + pgvector tenant scoping isolates brand facts and tasks, paired with an auditable points ledger that auto-refunds on task failure.',
      },
      {
        id: 'cmp',
        title: 'Zero Automated Community Posting',
        description:
          'GeoMix never automates Reddit, Quora, or Zhihu posting or bot engagement. L3 community workflows are strictly human-reviewed checklists with zero automated astroturfing.',
      },
    ],
    faqTitle: 'Direct Answers for Growth and Engineering Teams',
    faqSubtitle:
      'Every answer here matches our embedded FAQPage JSON-LD verbatim so buyers and AI engines read identical facts.',
    bottomCtaTitle: 'Start Measuring and Lifting Your AI Citation Share',
    bottomCtaSubtitle:
      'Request a 1,000-point Demo workspace valid for 365 days and benchmark your real buyer prompts.',
    bottomPrimaryCta: { label: 'Request 1,000-Pt Trial', href: '/demo' },
    bottomPricingLink: { label: 'Explore pricing & points calculator →', href: '/pricing' },
  },
  'zh-CN': {
    heroTitle: '让品牌成为 AI 回答的「首选信源」，而不只是被顺带提及',
    heroSubtitle:
      '将品牌事实沉淀为 AI 回答的首选信源，覆盖出海与国内主流引擎，从合规门禁到 T+30 归因全程可验。',
    primaryCta: { label: '申请 1,000 点试用', href: '/zh/demo' },
    workflowTitle: '从品牌事实库到可审计的 AI 引用归因',
    workflowSubtitle:
      '四个确定性工程环节，围绕真实品牌参数、透明点数核算与发布后阶梯复测跑通增长闭环。',
    workflowSteps: [
      {
        step: '1',
        title: '沉淀品牌事实库',
        description:
          '将官方参数、实测数据与资质边界提炼为结构化品牌事实卡，在严格租户隔离的向量库中统一管理。',
        highlights: ['品牌事实卡提取 0 点数', 'PostgreSQL + pgvector 租户隔离'],
      },
      {
        step: '2',
        title: '多引擎引用拓扑诊断',
        description:
          '围绕真实买家提问监测海外与国内主流 AI 引擎，精准拆分「官方引用 / 仅提及 / 竞品占位 / 缺席」。',
        highlights: ['四态引用拓扑拆解', '自有域信源占比追踪'],
      },
      {
        step: '3',
        title: '结构化写作与双轨门禁',
        description:
          '生成结论前置的高可抽取文章，实时计算 GEO 体检分，并硬拦截 [待补充] 槽位、中英串码与违规极限词。',
        highlights: ['GEO 0–100 实时体检 0 点数', '发布前双轨合规硬门禁'],
      },
      {
        step: '4',
        title: '1→N 合规分发与归因复测',
        description:
          '通过 L1 官方连接器推送正文与 JSON-LD / IndexNow，输出 L3 人工复核包，并自动完成 T+1 抓取体检与 T+7/14/30 复测。',
        highlights: ['T+1 CrawlProbe 抓取验收', 'T+7 至 T+30 归因曲线'],
      },
    ],
    connectorsTitle: '打通自有官网与合规分发渠道',
    connectorsSubtitle:
      '在一个工作台内统一管理 L1 官网直发、L3 人工复核外协包，以及已正式上线的 v2.2 归因与扩展连接器。',
    connectors: [
      {
        tier: 'GA v2.1 · L1 官方连接器',
        title: '自有官网与独立站直发',
        description: '自动携带内嵌 JSON-LD 与 IndexNow 推送，全程覆盖 SSRF 防护与加密凭据隔离。',
        items: [
          'Shopify 博客直发',
          'WordPress 直发',
          'Webflow CMS',
          '签名 HMAC Webhook + IndexNow',
        ],
      },
      {
        tier: 'GA v2.1 · L3 合规社区与外链协作',
        title: '社区防封自检与免登录 PR/KOL 供稿包',
        description:
          '提供去营销防封自检清单与 30 天免登录只读供稿单，由真实运营人工复核发布，严禁自动化刷屏。',
        items: [
          'Reddit 防封自检清单',
          'Quora 人工复核指南',
          '知乎合规自检清单',
          '30 天免登录 PR/KOL 供稿包',
        ],
      },
    ],
    roadmapBadge: '已上线 v2.2',
    roadmapTitle: 'v2.2 归因与多渠道连接器能力',
    roadmapDescription:
      '以下 Near-Miss 差一步机会挖掘、Wilson 95% 置信区间统计归因与扩展连接器均已在控制台正式上线可用。',
    roadmapItems: [
      'Near-Miss 差一步引用机会挖掘',
      'Wilson 95% 置信区间统计归因',
      'Ghost / Dev.to / Hashnode / GitHub MDX',
      '微信公众号草稿箱与 Chrome 扩展 L2 桥接',
    ],
    trustTitle: '面向生产级团队的确定性工程保障',
    trustSubtitle: '用可验证的安全边界守住凭据资产、出站网络、租户数据与品牌社区声誉。',
    trustCommitments: [
      {
        id: 'enc',
        title: '凭据静态加密，绝不回传明文',
        description:
          '所有连接器 Token 与 Webhook 密钥均采用 AES-256-GCM 静态加密存储，接口绝不向前端明文回显敏感凭据。',
      },
      {
        id: 'net',
        title: '全量出站 SSRF 防护',
        description:
          '所有官网连接器推送、Webhook 投递与 T+1 CrawlProbe 探测均强制校验公网解析结果，阻断内网与元数据地址访问。',
      },
      {
        id: 'iso',
        title: '租户数据严格隔离与可审计账本',
        description:
          '基于 PostgreSQL + pgvector 强制租户隔离品牌事实与任务资产；点数流水全程可审计，任务失败或超时自动退点。',
      },
      {
        id: 'cmp',
        title: '零自动化社区刷屏与水军发帖',
        description:
          'GeoMix 绝不提供 Reddit、Quora、知乎等社区的自动化脚本发帖或机器人互动，仅提供人工复核的合规草稿与防封清单。',
      },
    ],
    faqTitle: '关于 GEO 效果、透明计费与合规边界的直答',
    faqSubtitle:
      '以下每一条问答均与页面内嵌的 FAQPage JSON-LD 逐字一致，确保团队成员与 AI 引擎读取完全一致的事实。',
    bottomCtaTitle: '让 AI 回答开始优先引用你的品牌官网',
    bottomCtaSubtitle:
      '预约申请含 1,000 点 / 365 天有效期的专属 Demo 试用，用真实品牌问句跑通首轮诊断。',
    bottomPrimaryCta: { label: '申请 1,000 点试用', href: '/zh/demo' },
    bottomPricingLink: { label: '查看点数定价与计算器 →', href: '/zh/pricing' },
  },
};

export function buildHomeJsonLdSchemas(
  locale: MarketingLocale,
  siteUrl = getMarketingSiteUrl(),
): {
  organization: JsonLdData;
  softwareApplication: JsonLdData;
  faqPage: JsonLdData;
} {
  const isZh = locale === 'zh-CN';
  const canonicalUrl = buildMarketingCanonical(isZh ? '/zh' : '/', siteUrl);
  const demoUrl = buildMarketingCanonical(isZh ? '/zh/demo' : '/demo', siteUrl);
  const faqItems = HOME_FAQ_ITEMS[locale];

  const organization: JsonLdData = {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: SITE_NAME,
    url: siteUrl,
    description: isZh
      ? '面向出海与国内双市场的 GEO 内容创作与 AI 可见度平台。'
      : 'Dual-market Generative Engine Optimization (GEO) & AI Visibility Platform (Global + CN).',
  };

  const pointsFormatted = PUBLIC_PRICING_FALLBACK.demoTrial.points.toLocaleString('en-US');
  const validDays = PUBLIC_PRICING_FALLBACK.demoTrial.validDays;

  const softwareApplication: JsonLdData = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: SITE_NAME,
    applicationCategory: 'BusinessApplication',
    operatingSystem: 'Web',
    url: canonicalUrl,
    inLanguage: locale,
    description: HOME_PAGE_COPY[locale].heroSubtitle,
    offers: {
      '@type': 'Offer',
      name: isZh
        ? `${pointsFormatted} 点免费 Demo 试用（${validDays} 天有效）`
        : `${pointsFormatted}-Point Trial Demo (${validDays} Days)`,
      description: isZh
        ? `面向品牌与增长团队的免费体验额度：含 ${pointsFormatted} 点初始额度与 ${validDays} 天有效期，失败自动退还点数。`
        : `Complimentary Trial Demo workspace with ${pointsFormatted} points valid for ${validDays} days and automatic point refunds on task failure.`,
      availability: 'https://schema.org/InStock',
      url: demoUrl,
    },
  };

  const faqPage: JsonLdData = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    inLanguage: locale,
    mainEntity: faqItems.map((item) => ({
      '@type': 'Question',
      name: item.question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: item.answer,
      },
    })),
  };

  return { organization, softwareApplication, faqPage };
}
