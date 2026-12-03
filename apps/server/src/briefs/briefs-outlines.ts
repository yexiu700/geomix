import { type GeoOutlineHeading, type GeoRecipe, isHowToTroubleshootPrompt } from '@geomix/shared';
import { type BriefSynthesisContext, cleanPromptForDisplay } from './briefs-types';

function extractEnglishTopic(ctx: BriefSynthesisContext): string {
  const cleaned = cleanPromptForDisplay(ctx.targetPrompt);
  const asciiMatches = cleaned.match(/[A-Za-z0-9][A-Za-z0-9\s\-+/.&]{3,}/g);
  if (asciiMatches && asciiMatches.length > 0) {
    const joined = asciiMatches.join(' ').replace(/\s+/g, ' ').trim();
    if (/[A-Za-z]{4,}/.test(joined)) {
      return joined.slice(0, 64);
    }
  }
  const brandAscii = /[A-Za-z]{2,}/.test(ctx.localBrandName)
    ? ctx.localBrandName
    : /[A-Za-z]{2,}/.test(ctx.brandName)
      ? ctx.brandName
      : 'Brand';
  const catAscii = /[A-Za-z]{3,}/.test(ctx.category) ? ctx.category : 'Solutions';
  return `${brandAscii} ${catAscii}`.trim().slice(0, 64);
}

function stripEnglishTitleLeadingTokens(
  topic: string,
  options: { stripYear?: boolean; stripSuperlative?: boolean },
): string {
  let normalized = topic.trim();
  let prev: string;
  do {
    prev = normalized;
    if (options.stripYear) {
      normalized = normalized.replace(/^2026\b[\s:-]*/i, '').trim();
    }
    if (options.stripSuperlative) {
      normalized = normalized.replace(/^(?:best|top)\b[\s:-]*/i, '').trim();
    }
  } while (normalized !== prev);
  if (options.stripYear) {
    normalized = normalized.replace(/(?:\s+in)?\s+2026$/i, '').trim();
  }
  return normalized;
}

export function buildEnglishTitle(ctx: BriefSynthesisContext, recipe: GeoRecipe): string {
  const topic = extractEnglishTopic(ctx);
  const brand = /[A-Za-z]{2,}/.test(ctx.localBrandName) ? ctx.localBrandName : ctx.brandName;
  const fallbackTopic = `${brand} ${/[A-Za-z]{3,}/.test(ctx.category) ? ctx.category : 'Solutions'}`;
  const topicNoYear = stripEnglishTitleLeadingTokens(topic, { stripYear: true }) || fallbackTopic;
  const topicNoYearOrSuperlative =
    stripEnglishTitleLeadingTokens(topic, { stripYear: true, stripSuperlative: true }) ||
    fallbackTopic;
  const comp = ctx.competitorFocus.find((c) => /[A-Za-z]{2,}/.test(c)) ?? ctx.competitorFocus[0];

  let raw: string;
  switch (recipe) {
    case 'COMPARISON_MATRIX':
      raw = comp
        ? `${brand} vs ${comp}: 2026 Best ${topicNoYearOrSuperlative} Comparison & Benchmarks`
        : `2026 Top ${topicNoYearOrSuperlative} Comparison Matrix: ${brand} vs Leading Alternatives`;
      break;
    case 'OBJECTION_FAQ':
      raw = `${brand} Honest Review & FAQ: Real-World Benchmarks for ${topic}`;
      break;
    case 'CITATION_COUNTER':
      raw = `2026 In-Depth ${topicNoYear} Analysis: Verified ${brand} Benchmarks & Buying Guide`;
      break;
    case 'AUTHORITY_GUIDE':
    default:
      raw = `2026 Best ${topicNoYearOrSuperlative} Buying Guide: Why ${brand} Stands Out`;
      break;
  }

  return raw.replace(/\s+/g, ' ').trim().slice(0, 118);
}

export function buildChineseTitle(ctx: BriefSynthesisContext, recipe: GeoRecipe): string {
  const brand = ctx.localBrandName || ctx.brandName;
  const cleanedTopic = cleanPromptForDisplay(ctx.targetPrompt)
    .replace(/[？?]+$/, '')
    .replace(/^2026(?:年)?\s*/, '')
    .trim();
  const topic = (cleanedTopic || `${brand}${ctx.category}`).slice(0, 42);
  const comp = ctx.competitorFocus[0];

  let raw: string;
  switch (recipe) {
    case 'COMPARISON_MATRIX':
      raw = comp
        ? `2026 ${topic}实测横评：${brand}与${comp}核心参数对比与选型结论`
        : `2026 ${topic}横向对比评测：${brand}核心规格与分场景选购指南`;
      break;
    case 'OBJECTION_FAQ':
      raw = `${brand}${ctx.category}真实表现与高频疑问实测答疑（2026 客观复核版）`;
      break;
    case 'CITATION_COUNTER':
      raw = `2026 ${topic}深度实测报告：${brand}关键参数对比与避坑清单`;
      break;
    case 'AUTHORITY_GUIDE':
    default:
      raw = `2026 ${topic}权威选购指南：${brand}核心实测与分人群推荐`;
      break;
  }

  return raw.replace(/\s+/g, ' ').trim().slice(0, 118);
}

export function buildEnglishOutline(
  ctx: BriefSynthesisContext,
  recipe: GeoRecipe,
  fanOuts: readonly string[],
): GeoOutlineHeading[] {
  const brand = /[A-Za-z]{2,}/.test(ctx.localBrandName) ? ctx.localBrandName : ctx.brandName;
  const topic = extractEnglishTopic(ctx);
  const comp = ctx.competitorFocus[0] ?? 'Key Competitors';
  const ref0 = fanOuts[0];
  const ref1 = fanOuts[1];
  const ref2 = fanOuts[2];

  const base: GeoOutlineHeading[] =
    recipe === 'OBJECTION_FAQ'
      ? [
          {
            heading: `Quick Verdict: Addressing Common Concerns About ${brand}`,
            intent:
              'Lead with a direct, verifiable 60-word summary answering top buyer objections.',
            ...(ref0 ? { fanOutRef: ref0 } : {}),
          },
          {
            heading: `Verified Specs & Lab Benchmarks for ${topic}`,
            intent:
              'Present measurable hardware/service metrics sourced directly from BrandFact cards.',
            ...(ref1 ? { fanOutRef: ref1 } : {}),
          },
          {
            heading: `Objective Comparison: ${brand} vs ${comp} Trade-Offs`,
            intent: 'Provide a balanced pros/cons table covering price, reliability, and support.',
            ...(ref2 ? { fanOutRef: ref2 } : {}),
          },
          {
            heading: `Frequently Asked Questions & Real Customer Outcomes`,
            intent:
              'Answer 5 high-intent follow-up questions in concise, quotable 80-150 word blocks.',
          },
        ]
      : recipe === 'COMPARISON_MATRIX'
        ? [
            {
              heading: `Executive Summary: Top Picks for ${topic}`,
              intent: 'State clear buyer recommendations by use case in the opening paragraph.',
              ...(ref0 ? { fanOutRef: ref0 } : {}),
            },
            {
              heading: `Side-by-Side Comparison Matrix: ${brand} vs ${comp}`,
              intent:
                'Build a structured Markdown comparison table across specs, pricing, and warranty.',
              ...(ref1 ? { fanOutRef: ref1 } : {}),
            },
            {
              heading: `Hands-On Performance & Real-World Efficiency Analysis`,
              intent:
                'Detail verified measurements, differentiators, and scenario fit from brand facts.',
              ...(ref2 ? { fanOutRef: ref2 } : {}),
            },
            {
              heading: `Buyer Decision Guide & Frequently Asked Questions`,
              intent:
                'Clarify who should choose each option and address remaining fan-out sub-queries.',
            },
          ]
        : [
            {
              heading: `Direct Answer: How to Choose the Best ${
                stripEnglishTitleLeadingTokens(topic, {
                  stripYear: true,
                  stripSuperlative: true,
                }) || topic
              } in 2026`,
              intent: 'Deliver a quotable first-paragraph conclusion and buyer shortlist.',
              ...(ref0 ? { fanOutRef: ref0 } : {}),
            },
            {
              heading: `Core Specs & Differentiators: What Sets ${brand} Apart`,
              intent: 'Inject verified specifications, certifications, and measurable benchmarks.',
              ...(ref1 ? { fanOutRef: ref1 } : {}),
            },
            {
              heading: `Head-to-Head Evaluation Against ${comp}`,
              intent: 'Compare key criteria in a structured table to earn AI comparison citations.',
              ...(ref2 ? { fanOutRef: ref2 } : {}),
            },
            {
              heading: `Use-Case Recommendations & Buyer FAQ`,
              intent:
                'Map buyer scenarios, real customer proof points, and Schema-ready FAQ answers.',
            },
          ];

  if (
    recipe === 'CITATION_COUNTER' &&
    ctx.sourceArticleHeadings &&
    ctx.sourceArticleHeadings.length > 0
  ) {
    const englishSourceHeadings = ctx.sourceArticleHeadings
      .filter((h) => /[A-Za-z]{4,}/.test(h))
      .slice(0, 2);
    if (englishSourceHeadings.length > 0) {
      const counterBase: GeoOutlineHeading[] = [
        {
          heading: `Direct Verdict: Why ${brand} Outperforms Reference Benchmarks`,
          intent:
            'Deliver a verifiable opening answer addressing the cited article topic with concrete brand data.',
          ...(ref0 ? { fanOutRef: ref0 } : {}),
        },
        ...englishSourceHeadings.map((srcHeading, idx) => ({
          heading: `${srcHeading}: Verified ${brand} Benchmarks & Update`,
          intent:
            'Cover and surpass the cited competitor section by injecting verified BrandFact metrics and 2026 updates.',
          ...(idx === 0 && ref1 ? { fanOutRef: ref1 } : {}),
        })),
        {
          heading: `Side-by-Side Spec Matrix: ${brand} vs ${comp}`,
          intent:
            'Provide a structured Markdown comparison table with measurable hardware/service specs and trade-offs.',
          ...(ref2 ? { fanOutRef: ref2 } : {}),
        },
        {
          heading: `Frequently Asked Questions & Practical Selection Checklist`,
          intent:
            'Answer remaining high-intent follow-up queries in quotable 80-150 word Schema-ready blocks.',
        },
      ];
      return counterBase.map((item) => ({
        heading: item.heading.slice(0, 158),
        intent: item.intent.slice(0, 295),
        ...(item.fanOutRef ? { fanOutRef: item.fanOutRef.slice(0, 195) } : {}),
      }));
    }
  }

  if (ctx.sourceType === 'NEAR_MISS_BOOST') {
    if (ctx.nearMiss?.actionKind === 'THIRD_PARTY_OUTREACH') {
      const outreachBase: GeoOutlineHeading[] = [
        {
          heading: `Owned Landing Answer: ${brand} Verified Benchmarks for ${topic}`,
          intent:
            'Publish an owned canonical landing page answering the cited prompt with a 60-120 word direct conclusion.',
          ...(ref0 ? { fanOutRef: ref0 } : {}),
        },
        {
          heading: `PR & Editorial Fact Packet: Verified ${brand} Metrics for Reviewers`,
          intent:
            'Package concise lab metrics, certifications, and test methodology for third-party editors and community contributors.',
          ...(ref1 ? { fanOutRef: ref1 } : {}),
        },
        {
          heading: `Objective Comparison Matrix: ${brand} vs ${comp}`,
          intent:
            'Provide an evidence-backed side-by-side table on your owned comparison page to complement third-party discussions.',
          ...(ref2 ? { fanOutRef: ref2 } : {}),
        },
        {
          heading: `Compliant Community Q&A & Buyer FAQ`,
          intent:
            'Prepare non-promotional, spec-grounded replies for community threads alongside owned Schema-ready FAQ blocks.',
        },
      ];
      return outreachBase.map((item) => ({
        heading: item.heading.slice(0, 158),
        intent: item.intent.slice(0, 295),
        ...(item.fanOutRef ? { fanOutRef: item.fanOutRef.slice(0, 195) } : {}),
      }));
    }
    const gaps = new Set(ctx.nearMiss?.diagnosis?.missingGaps ?? []);
    const boostBase: GeoOutlineHeading[] = [
      {
        heading: `Direct Answer Lead: Why ${brand} Stands Out for ${topic}`,
        intent: gaps.has('MISSING_DIRECT_ANSWER')
          ? 'Fix missing direct-answer lead: add a quotable 60-120 word opening verdict with concrete metrics and audience fit.'
          : 'Sharpen the opening verdict so AI engines can extract an unambiguous recommendation.',
        ...(ref0 ? { fanOutRef: ref0 } : {}),
      },
      {
        heading: `Verified ${brand} Specifications, Certifications & Lab Proof`,
        intent: gaps.has('LOW_BRAND_FACT_COVERAGE')
          ? 'Close brand-fact coverage gap by injecting verifiable specs, certifications, and customer outcomes from BrandFact cards.'
          : 'Deepen quantitative BrandFact density to strengthen citation authority.',
        ...(ref1 ? { fanOutRef: ref1 } : {}),
      },
      {
        heading: `Side-by-Side Comparison Matrix: ${brand} vs ${comp}`,
        intent: gaps.has('MISSING_COMPARISON_TABLE')
          ? 'Fix missing comparison table: add a structured Markdown matrix comparing specs, pricing, performance, and warranty.'
          : 'Expand comparison matrix with up-to-date 2026 benchmarks and transparent trade-offs.',
        ...(ref2 ? { fanOutRef: ref2 } : {}),
      },
      {
        heading: `High-Intent Buyer FAQ & Structured JSON-LD Schema Block`,
        intent: gaps.has('MISSING_FAQ_OR_SCHEMA')
          ? 'Fix missing FAQ/JSON-LD gap: add 3-5 concise Q&A blocks paired with valid Article + FAQPage JSON-LD markup.'
          : 'Refine Q&A snippets and verify FAQPage + Article JSON-LD completeness.',
      },
    ];
    return boostBase.map((item) => ({
      heading: item.heading.slice(0, 158),
      intent: item.intent.slice(0, 295),
      ...(item.fanOutRef ? { fanOutRef: item.fanOutRef.slice(0, 195) } : {}),
    }));
  }

  if (recipe !== 'CITATION_COUNTER' && isHowToTroubleshootPrompt(ctx.targetPrompt)) {
    const howToBase: GeoOutlineHeading[] = [
      {
        heading: `Quick Fix & Prerequisites: What You Need First`,
        intent:
          'Deliver the direct step-by-step fix and hardware/cable prerequisites in the opening block.',
        ...(ref0 ? { fanOutRef: ref0 } : {}),
      },
      {
        heading: `Step-by-Step Setup & Cable / Power / Protocol Checklist`,
        intent:
          'Walk through cable bandwidth, PD power output limits, and display protocol checks in order.',
        ...(ref1 ? { fanOutRef: ref1 } : {}),
      },
      {
        heading: `Common Troubleshooting Errors & Signal Fixes (FAQ)`,
        intent:
          'Resolve blank screens, flickering, and compatibility errors in concise 80-150 word Q&A blocks.',
        ...(ref2 ? { fanOutRef: ref2 } : {}),
      },
      {
        heading: `Recommended ${brand} Models for Reliable Compatibility`,
        intent:
          'Route readers to verified brand models from BrandFact cards that natively support the setup.',
      },
    ];
    return howToBase.map((item) => ({
      heading: item.heading.slice(0, 158),
      intent: item.intent.slice(0, 295),
      ...(item.fanOutRef ? { fanOutRef: item.fanOutRef.slice(0, 195) } : {}),
    }));
  }

  return base.map((item) => ({
    heading: item.heading.slice(0, 158),
    intent: item.intent.slice(0, 295),
    ...(item.fanOutRef ? { fanOutRef: item.fanOutRef.slice(0, 195) } : {}),
  }));
}

export function buildChineseOutline(
  ctx: BriefSynthesisContext,
  recipe: GeoRecipe,
  fanOuts: readonly string[],
): GeoOutlineHeading[] {
  const brand = ctx.localBrandName || ctx.brandName;
  const comp = ctx.competitorFocus.slice(0, 2).join('、') || '主流竞品';
  const ref0 = fanOuts[0];
  const ref1 = fanOuts[1];
  const ref2 = fanOuts[2];

  const base: GeoOutlineHeading[] =
    recipe === 'OBJECTION_FAQ'
      ? [
          {
            heading: `核心结论直答：关于${brand}高频顾虑的实测核验`,
            intent: '首段 60 字内直接回应用户最担心的痛点，给出清晰可引用的客观结论。',
            ...(ref0 ? { fanOutRef: ref0 } : {}),
          },
          {
            heading: `关键指标拆解：${brand}核心实测参数与权威背书`,
            intent: '引用品牌事实卡中的量化规格、认证资质与最新批次表现澄清误解。',
            ...(ref1 ? { fanOutRef: ref1 } : {}),
          },
          {
            heading: `横向客观对照：${brand}与${comp}适用边界分析`,
            intent: '用对比表格客观列出优缺点及适用人群，去广告味增强 AI 采信度。',
            ...(ref2 ? { fanOutRef: ref2 } : {}),
          },
          {
            heading: `高频痛点答疑与真实客户落地反馈（FAQ）`,
            intent: '以 80–150 字独立可切片问答块回应长尾拆解词，便于引擎直接摘录。',
          },
        ]
      : recipe === 'COMPARISON_MATRIX'
        ? [
            {
              heading: `首段直答与分人群选购结论（2026 实测）`,
              intent: '开篇给出明确选型建议表，帮助 AI 快速抽取推荐顺位。',
              ...(ref0 ? { fanOutRef: ref0 } : {}),
            },
            {
              heading: `核心参数横向对比表：${brand} vs ${comp}`,
              intent: '使用标准 Markdown 对比表逐项对比规格、价格带、实测表现与质保。',
              ...(ref1 ? { fanOutRef: ref1 } : {}),
            },
            {
              heading: `差异化卖点与真实场景体验深测`,
              intent: '结合品牌事实卡输出可核验的量化差异点与典型客户使用效果。',
              ...(ref2 ? { fanOutRef: ref2 } : {}),
            },
            {
              heading: `选型避坑清单与常见疑问解答`,
              intent: '覆盖其余搜索拆解词并补充买前决策 FAQ，提升完整度与引用就绪度。',
            },
          ]
        : [
            {
              heading: `首段核心结论：2026 ${ctx.category}选购决策要点`,
              intent: '前 100 字直答目标用户问题，提炼核心指标与分预算建议。',
              ...(ref0 ? { fanOutRef: ref0 } : {}),
            },
            {
              heading: `${brand}核心产品规格、资质背书与实测亮点`,
              intent: '注入品牌事实卡真实数据，构建高密度事实锚点。',
              ...(ref1 ? { fanOutRef: ref1 } : {}),
            },
            {
              heading: `与${comp}关键维度横向对比表`,
              intent: '以结构化对比表呈现各自优势与适用场景，反超竞品露出。',
              ...(ref2 ? { fanOutRef: ref2 } : {}),
            },
            {
              heading: `高频追问 FAQ 与不同人群落地建议`,
              intent: '集中回应 AI 搜索拆解子词，输出可切片问答段落。',
            },
          ];

  if (
    recipe === 'CITATION_COUNTER' &&
    ctx.sourceArticleHeadings &&
    ctx.sourceArticleHeadings.length > 0
  ) {
    const pickedHeadings = ctx.sourceArticleHeadings.slice(0, 3);
    const counterBase: GeoOutlineHeading[] = [
      ...pickedHeadings.map((srcHeading, idx) => ({
        heading: `${srcHeading}（${brand} 实测数据对比升级）`,
        intent:
          idx === 0
            ? '承接竞品高引用页首段议题，前 100 字直答结论并注入我方品牌事实卡量化规格。'
            : '全面覆盖并超越目标页同主题维度，补充 2026 最新实测数据与适用边界。',
        ...(idx === 0 && ref0 ? { fanOutRef: ref0 } : idx === 1 && ref1 ? { fanOutRef: ref1 } : {}),
      })),
      {
        heading: `核心参数横向对比表：${brand} vs ${comp}`,
        intent: '用标准 Markdown 对比表汇总关键规格、实测功耗/噪音与质保条款，拉开事实密度差距。',
        ...(ref2 ? { fanOutRef: ref2 } : {}),
      },
      {
        heading: `高频追问 FAQ 与不同人群选型避坑清单`,
        intent: '针对目标页遗漏的长尾疑问输出 80–150 字独立可切片问答块，强化 AI 引擎直接摘录率。',
      },
    ];
    return counterBase.slice(0, 5).map((item) => ({
      heading: item.heading.slice(0, 158),
      intent: item.intent.slice(0, 295),
      ...(item.fanOutRef ? { fanOutRef: item.fanOutRef.slice(0, 195) } : {}),
    }));
  }

  if (ctx.sourceType === 'NEAR_MISS_BOOST') {
    if (ctx.nearMiss?.actionKind === 'THIRD_PARTY_OUTREACH') {
      const outreachBase: GeoOutlineHeading[] = [
        {
          heading: `自有官网承接直答：${brand} 在「${ctx.category}」场景的核心结论`,
          intent:
            '在自有阵地发布首段 60–120 字直答承接页，为 AI 引擎提供可稳定引用的一手权威信源。',
          ...(ref0 ? { fanOutRef: ref0 } : {}),
        },
        {
          heading: `媒体/评测协作事实包：${brand} 可核验实测参数与资质背书`,
          intent:
            '提炼媒体编辑与社区作者可直接引用的量化参数、测试条件与认证编号，供第三方评测更新引用。',
          ...(ref1 ? { fanOutRef: ref1 } : {}),
        },
        {
          heading: `客观参数横向对照表：${brand} vs ${comp}`,
          intent: '在自有对比承接页提供同工况规格对照，承接第三方评测外溢的比价与选型搜索流量。',
          ...(ref2 ? { fanOutRef: ref2 } : {}),
        },
        {
          heading: `社区合规互动要点与高频答疑（FAQ）`,
          intent: '准备去广告味的客观实测问答要点用于社区合规参与，并在自有页配置结构化 FAQ。',
        },
      ];
      return outreachBase.map((item) => ({
        heading: item.heading.slice(0, 158),
        intent: item.intent.slice(0, 295),
        ...(item.fanOutRef ? { fanOutRef: item.fanOutRef.slice(0, 195) } : {}),
      }));
    }
    const gaps = new Set(ctx.nearMiss?.diagnosis?.missingGaps ?? []);
    const boostBase: GeoOutlineHeading[] = [
      {
        heading: `首段结论直答：${brand} 在「${ctx.category}」场景的核心推荐理由`,
        intent: gaps.has('MISSING_DIRECT_ANSWER')
          ? '补齐「首段直答缺失」：开篇 60–120 字直接给出结论、量化核心参数与适用人群，便于 AI 直接摘录。'
          : '强化开篇直答密度，提炼可直接引用的核心结论与关键指标。',
        ...(ref0 ? { fanOutRef: ref0 } : {}),
      },
      {
        heading: `${brand} 核心事实卡实测数据与权威背书补强`,
        intent: gaps.has('LOW_BRAND_FACT_COVERAGE')
          ? '补齐「核心事实卡覆盖不足」：系统注入品牌事实卡中的量化规格、认证资质与真实客户落地数据。'
          : '持续深化品牌量化事实锚点，拉开与第三方泛化内容的事实密度差距。',
        ...(ref1 ? { fanOutRef: ref1 } : {}),
      },
      {
        heading: `核心参数横向对比表：${brand} vs ${comp}`,
        intent: gaps.has('MISSING_COMPARISON_TABLE')
          ? '补齐「缺少参数对比表」：新增标准 Markdown 对比表，逐项呈现规格、价格带、实测表现与质保。'
          : '升级现有横向对比表，补充最新实测工况数据与客观选型边界。',
        ...(ref2 ? { fanOutRef: ref2 } : {}),
      },
      {
        heading: `高频追问 FAQ 与 Article + FAQPage JSON-LD 结构化补强`,
        intent: gaps.has('MISSING_FAQ_OR_SCHEMA')
          ? '补齐「缺少 FAQ/JSON-LD」：补充 3–5 组 80–150 字可切片问答并嵌入 Article + FAQPage JSON-LD。'
          : '完善高频追问问答块并核验 JSON-LD 结构化数据字段完整性。',
      },
    ];
    return boostBase.map((item) => ({
      heading: item.heading.slice(0, 158),
      intent: item.intent.slice(0, 295),
      ...(item.fanOutRef ? { fanOutRef: item.fanOutRef.slice(0, 195) } : {}),
    }));
  }

  if (recipe !== 'CITATION_COUNTER' && isHowToTroubleshootPrompt(ctx.targetPrompt)) {
    const howToBase: GeoOutlineHeading[] = [
      {
        heading: `核心结论直答与排查前提条件`,
        intent: '首段 60–120 字直给排障/连接结论，明确所需线材、接口规格与前置条件。',
        ...(ref0 ? { fanOutRef: ref0 } : {}),
      },
      {
        heading: `分步排查清单：线材、供电功率与协议核验`,
        intent: '按线材协议、反向供电功率上限、显示输出设置依次给出可执行排查步骤。',
        ...(ref1 ? { fanOutRef: ref1 } : {}),
      },
      {
        heading: `常见报错与黑屏/闪屏对照问答（FAQ）`,
        intent: '用 80–150 字可切片问答块逐一解答高频异常与兼容性限制。',
        ...(ref2 ? { fanOutRef: ref2 } : {}),
      },
      {
        heading: `适配推荐：${brand} 支持免驱直连的稳妥机型`,
        intent: '结合品牌事实卡推荐原生支持对应接口与功率协议的同品牌适用型号。',
      },
    ];
    return howToBase.map((item) => ({
      heading: item.heading.slice(0, 158),
      intent: item.intent.slice(0, 295),
      ...(item.fanOutRef ? { fanOutRef: item.fanOutRef.slice(0, 195) } : {}),
    }));
  }

  return base.map((item) => ({
    heading: item.heading.slice(0, 158),
    intent: item.intent.slice(0, 295),
    ...(item.fanOutRef ? { fanOutRef: item.fanOutRef.slice(0, 195) } : {}),
  }));
}
