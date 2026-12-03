import { Inject, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  API_ERROR,
  AUTH_ERROR,
  BRAND_FACT_TOP_K_CHUNKS,
  CHANNEL_PROVIDERS,
  GEO_BRIEF_ID_PATTERN,
  canonicalizeRewriteUrl,
  classifyCitationSource,
  computeGeoBriefPriorityScore,
  containsCjk,
  extractArticleFromHtml,
  extractSourceHeadingsFromHtml,
  extractSourceHeadingsFromText,
  matchesDomain,
  normalizeFanOutQueries,
  normalizePastedSource,
  normalizeVisibilityDomain,
  readProductLineMarketCompetitors,
  resolveEffectiveCategory,
  resolveProductLineLocalName,
  stripHtmlToText,
  targetFormatsForMarket,
  type BrandFactSlot,
  type ChannelProvider,
  type CitationSourceKind,
  type CreateNearMissBoostBriefInput,
  type GeoBriefGenerateInput,
  type GeoBriefListQuery,
  type GeoBriefListResponse,
  type GeoBriefObservationsResponse,
  type GeoBriefRecord,
  type GeoBriefUpdateInput,
  type GeoMarket,
  type ParsedGeoBriefFromCitationUrlInput,
} from '@geomix/shared';
import { BrandFactIndexRunner } from '../brands/brand-fact-index.runner';
import { BrandsService } from '../brands/brands.service';
import { ApiError } from '../common/api-error';
import {
  FreeActionRateLimiter,
  readBriefGenerateRateLimit,
  readNearMissBoostRateLimit,
} from '../common/free-action-rate-limiter';
import { PublicFetchService } from '../infra/adapters.module';
import { ComplianceService } from '../infra/compliance';
import { PROVIDER_KIND, ProviderError } from '../infra/provider-error';
import { UrlPolicyError, assertPublicUrl, parseSsrfAllowlist } from '../infra/ssrf';
import { PrismaService } from '../prisma/prisma.service';
import {
  collectAllMarketCompetitorDomains,
  mergeProductLineBrandAliases,
  mergeVisibilityCompetitorsForAllLines,
  presentObservationRecord,
  resolveEffectiveVisibilityCompetitors,
  type ProductLineVisibilityContext,
} from '../visibility/visibility.mapper';
import { BriefsAutoGeneratorService } from './briefs-auto-generator.service';
import {
  cleanPromptForDisplay,
  dedupeTrimmed,
  parseObservationCompetitorHits,
  presentBrief,
  type BriefMatchedFact,
  type BriefSignalCitation,
  type BriefSignalObservation,
  type BriefSynthesisContext,
} from './briefs.mapper';
import { diagnoseNearMissPageHtml, type NearMissPageDiagnosis } from './near-miss-diagnosis';

function toCitationSourceKind(raw: string): CitationSourceKind {
  switch (raw) {
    case 'OWNED':
    case 'COMPETITOR':
    case 'SOCIAL':
    case 'AUTHORITY':
    case 'ECOMMERCE':
    case 'OTHER':
      return raw;
    default:
      return 'OTHER';
  }
}

function toBrandFactSlot(raw: string): BrandFactSlot {
  switch (raw) {
    case 'PRODUCT_SPECS':
    case 'DIFFERENTIATORS':
    case 'CREDENTIALS':
    case 'CASE_STUDIES':
    case 'EXTRA_DOC':
      return raw;
    default:
      return 'EXTRA_DOC';
  }
}

function normalizePromptKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, ' ');
}

function assertHttpCitationUrl(raw: string): string {
  const trimmed = raw.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ApiError(400, API_ERROR.BAD_REQUEST, '参考引用链接格式不正确');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ApiError(400, API_ERROR.BAD_REQUEST, '参考引用链接仅支持 http 或 https 协议');
  }
  return trimmed;
}

function assertSafePublicBriefUrl(raw: string): { rawUrl: string; canonicalUrl: string } {
  const rawUrl = assertHttpCitationUrl(raw);
  try {
    const parsedPublicUrl = assertPublicUrl(rawUrl, {
      allowlist: parseSsrfAllowlist('', { includeDefaults: false }),
    });
    let host = parsedPublicUrl.hostname.trim().toLowerCase();
    if (!host || host.length > 255) {
      throw new UrlPolicyError('internal_host');
    }
    while (host.endsWith('.')) {
      host = host.slice(0, -1);
    }
    if (
      !host ||
      host.length > 255 ||
      host.startsWith('.') ||
      host.includes('..') ||
      (!host.includes('.') && !host.includes(':'))
    ) {
      throw new UrlPolicyError('internal_host');
    }
  } catch (error) {
    if (error instanceof UrlPolicyError) {
      throw new ApiError(400, API_ERROR.BAD_REQUEST, '目标地址不允许访问');
    }
    throw new ApiError(400, API_ERROR.BAD_REQUEST, '参考引用链接格式不正确');
  }
  return { rawUrl, canonicalUrl: canonicalizeRewriteUrl(rawUrl) };
}

function mapNonSsrfFetchFallbackReason(error: unknown): string {
  if (error instanceof ProviderError) {
    if (error.kind === PROVIDER_KIND.SSRF && error.reason === 'dns_empty') {
      return '目标域名暂时无法解析';
    }
    switch (error.kind) {
      case PROVIDER_KIND.TIMEOUT:
        return '目标网页访问超时';
      case PROVIDER_KIND.NOT_PUBLIC:
        return '目标网页需要登录或访问受限';
      case PROVIDER_KIND.ROBOTS:
        return '目标站点 robots.txt 限制抓取';
      case PROVIDER_KIND.CONTRACT:
      case PROVIDER_KIND.TOO_LARGE:
        return '目标网页非标准 HTML 或体积超限';
      case PROVIDER_KIND.UPSTREAM:
      default:
        return '目标网页暂时无法直连抓取';
    }
  }
  return '目标网页暂时无法直连抓取';
}

@Injectable()
export class BriefsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(BrandsService) private readonly brands: BrandsService,
    @Inject(BrandFactIndexRunner) private readonly factIndexRunner: BrandFactIndexRunner,
    @Inject(ComplianceService) private readonly compliance: ComplianceService,
    @Inject(FreeActionRateLimiter) private readonly rateLimiter: FreeActionRateLimiter,
    @Inject(BriefsAutoGeneratorService) private readonly synthesizer: BriefsAutoGeneratorService,
    @Inject(PublicFetchService) private readonly publicFetch: PublicFetchService,
  ) {}

  private async loadActiveBoundProviders(
    brandId: string,
    brandMarketId: string,
  ): Promise<ChannelProvider[]> {
    const delegate = this.prisma.scoped.channelConnection;
    if (typeof delegate?.findMany !== 'function') return [];
    const rows = await delegate.findMany({
      where: { brandId, brandMarketId, status: 'ACTIVE' },
      select: { provider: true },
    });
    const validProviders = new Set<string>(CHANNEL_PROVIDERS);
    return Array.from(
      new Set(
        rows
          .map((row) => row.provider)
          .filter((p): p is ChannelProvider => typeof p === 'string' && validProviders.has(p)),
      ),
    );
  }

  private async loadAllMarketCompetitorIdentity(
    brandId: string,
    marketCompetitorsRaw: unknown,
    market: GeoMarket,
  ): Promise<{ competitorDomains: string[]; competitorNames: string[] }> {
    const delegate = this.prisma.scoped.brandProductLine;
    const allLines: ProductLineVisibilityContext[] =
      typeof delegate?.findMany === 'function'
        ? await delegate.findMany({
            where: { brandId },
            select: { competitorsJson: true },
          })
        : [];
    const merged = mergeVisibilityCompetitorsForAllLines(marketCompetitorsRaw, allLines, market);
    return {
      competitorDomains: collectAllMarketCompetitorDomains(marketCompetitorsRaw, allLines, market),
      competitorNames: dedupeTrimmed(
        merged.map((c) => c.name),
        50,
      ),
    };
  }

  async list(brandId: string, query: GeoBriefListQuery): Promise<GeoBriefListResponse> {
    const { brand, market } = await this.brands.resolveBrandMarket(brandId, query.market);
    const sourceRunId = query.sourceRunId ?? query.runId;

    const where: Prisma.GeoBriefWhereInput = {
      brandId: brand.id,
      brandMarketId: market.id,
      ...(query.productLineId ? { productLineId: query.productLineId } : {}),
      ...(query.status
        ? { status: query.status }
        : query.includeDismissed === true
          ? {}
          : { status: { not: 'DISMISSED' } }),
      ...(query.sourceType ? { sourceType: query.sourceType } : {}),
      ...(sourceRunId ? { sourceRunId } : {}),
    };

    const skip = (query.page - 1) * query.pageSize;
    const [rows, total] = await Promise.all([
      this.prisma.scoped.geoBrief.findMany({
        where,
        orderBy: [{ priorityScore: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: query.pageSize,
        include: {
          brandMarket: { select: { market: true } },
        },
      }),
      this.prisma.scoped.geoBrief.count({ where }),
    ]);

    return {
      items: rows.map((row) => presentBrief(row, market.market)),
      total,
    };
  }

  async getById(briefId: string): Promise<GeoBriefRecord> {
    const row = await this.prisma.scoped.geoBrief.findFirst({
      where: { id: briefId },
      include: {
        brandMarket: { select: { market: true } },
      },
    });
    if (!row) {
      throw new ApiError(404, AUTH_ERROR.NOT_FOUND, '写作意见不存在');
    }
    return presentBrief(row);
  }

  async getObservations(briefId: string): Promise<GeoBriefObservationsResponse> {
    const row = await this.prisma.scoped.geoBrief.findFirst({
      where: { id: briefId },
      include: {
        productLine: true,
        brandMarket: {
          include: {
            brand: {
              select: {
                name: true,
                markets: { select: { ownedDomains: true } },
                productLines: {
                  select: {
                    id: true,
                    name: true,
                    localNamesJson: true,
                    competitorsJson: true,
                  },
                },
              },
            },
          },
        },
      },
    });
    if (!row) {
      throw new ApiError(404, AUTH_ERROR.NOT_FOUND, '写作意见不存在');
    }

    const brandMarket = row.brandMarket;
    const market: GeoMarket = brandMarket?.market === 'GLOBAL' ? 'GLOBAL' : 'CN';
    const localBrandName = brandMarket?.localBrandName?.trim() || brandMarket?.brand?.name || '';
    const rawProductLine = (row as { productLine?: ProductLineVisibilityContext | null })
      .productLine;
    const allProductLines =
      (
        brandMarket?.brand as {
          productLines?: ProductLineVisibilityContext[];
        } | null
      )?.productLines ?? [];

    const competitors = rawProductLine
      ? resolveEffectiveVisibilityCompetitors(brandMarket?.competitors, rawProductLine, market)
      : allProductLines.length > 0
        ? mergeVisibilityCompetitorsForAllLines(brandMarket?.competitors, allProductLines, market)
        : resolveEffectiveVisibilityCompetitors(brandMarket?.competitors, null, market);

    let brandAliases = brandMarket?.aliases ?? [];
    if (rawProductLine) {
      brandAliases = mergeProductLineBrandAliases(brandAliases, rawProductLine, market);
    } else if (allProductLines.length > 0) {
      for (const line of allProductLines) {
        brandAliases = mergeProductLineBrandAliases(brandAliases, line, market);
      }
    }

    const siblingMarkets =
      (brandMarket?.brand as { markets?: Array<{ ownedDomains?: string[] }> } | null)?.markets ??
      [];
    const ownedDomains = Array.from(
      new Set([
        ...(brandMarket?.ownedDomains ?? []),
        ...siblingMarkets.flatMap((m) => m.ownedDomains ?? []),
      ]),
    );
    const competitorDomains = collectAllMarketCompetitorDomains(
      brandMarket?.competitors,
      allProductLines,
      market,
    );

    const obsIds = Array.from(
      new Set((row.sourceObservationIds ?? []).map((id) => id.trim()).filter(Boolean)),
    ).slice(0, 50);

    const brandSubject = {
      name: localBrandName,
      aliases: brandAliases,
    };
    const competitorSubjects = competitors.map((comp) => ({
      name: comp.name,
      aliases: comp.aliases,
    }));

    if (obsIds.length === 0) {
      return {
        briefId: row.id,
        sourceRunId: row.sourceRunId ?? null,
        runDeleted: false,
        brand: brandSubject,
        competitors: competitorSubjects,
        items: [],
      };
    }

    const loaded = await this.prisma.scoped.visibilityObservation.findMany({
      where: {
        id: { in: obsIds },
        brandId: row.brandId,
        brandMarketId: row.brandMarketId,
      },
      include: {
        citations: {
          orderBy: [{ position: 'asc' }, { id: 'asc' }],
        },
      },
    });

    const orderMap = new Map<string, number>();
    obsIds.forEach((id, index) => orderMap.set(id, index));
    loaded.sort((a, b) => {
      const idxA = orderMap.get(a.id) ?? Number.MAX_SAFE_INTEGER;
      const idxB = orderMap.get(b.id) ?? Number.MAX_SAFE_INTEGER;
      if (idxA !== idxB) return idxA - idxB;
      return a.createdAt.getTime() - b.createdAt.getTime();
    });

    const relevanceCtx = {
      brandName: localBrandName,
      brandAliases,
      competitorNames: competitors.map((comp) => comp.name),
    };
    const citationContext = { ownedDomains, competitorDomains };
    const items = loaded.map((obs) =>
      presentObservationRecord(obs, relevanceCtx, {
        market,
        citationContext,
      }),
    );

    return {
      briefId: row.id,
      sourceRunId: row.sourceRunId ?? items[0]?.runId ?? null,
      runDeleted: items.length === 0,
      brand: brandSubject,
      competitors: competitorSubjects,
      items,
    };
  }

  async generate(
    tenantId: string,
    userId: string,
    brandId: string,
    input: GeoBriefGenerateInput,
    queryMarket?: GeoMarket,
  ): Promise<GeoBriefRecord> {
    if (queryMarket && input.market && queryMarket !== input.market) {
      throw new ApiError(400, API_ERROR.BAD_REQUEST, '查询参数与请求体的 market 不一致');
    }

    const { brand, market } = await this.brands.resolveBrandMarket(
      brandId,
      input.market ?? queryMarket,
    );
    const explicitProductLine =
      input.productLineId !== undefined
        ? await this.resolveProductLine(brand.id, input.productLineId)
        : undefined;

    const obsIds = Array.from(
      new Set((input.observationIds ?? []).map((id) => id.trim()).filter(Boolean)),
    ).slice(0, 50);
    for (const obsId of obsIds) {
      if (!GEO_BRIEF_ID_PATTERN.test(obsId)) {
        throw new ApiError(400, API_ERROR.BAD_REQUEST, '观测记录编号格式不正确');
      }
    }

    const citationUrl = input.citationUrl ? assertHttpCitationUrl(input.citationUrl) : null;
    const fanOutQueries = normalizeFanOutQueries(input.fanOutQueries ?? []).slice(0, 20);
    const customPrompt = input.customPrompt?.trim() || null;

    if (obsIds.length === 0 && !citationUrl && fanOutQueries.length === 0 && !customPrompt) {
      throw new ApiError(
        400,
        API_ERROR.BAD_REQUEST,
        '请至少提供一条观测记录、引用链接、搜索拆解词或目标问题',
      );
    }

    if (
      input.sourceType === 'MANUAL' &&
      !customPrompt &&
      fanOutQueries.length === 0 &&
      !citationUrl
    ) {
      throw new ApiError(400, API_ERROR.BAD_REQUEST, '自由选题模式请提供目标问题');
    }

    let observations: BriefSignalObservation[] = [];
    let matchedCitationTitle: string | null = null;
    let extraCitations: BriefSignalCitation[] = [];
    let inheritedRunProductLineId: string | null = null;

    if (obsIds.length > 0) {
      const loadedObs = await this.prisma.scoped.visibilityObservation.findMany({
        where: {
          id: { in: obsIds },
          brandId: brand.id,
          brandMarketId: market.id,
        },
        include: {
          run: { select: { productLineId: true } },
          citations: {
            orderBy: { position: 'asc' },
          },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });

      if (loadedObs.length !== obsIds.length) {
        throw new ApiError(404, AUTH_ERROR.NOT_FOUND, '部分观测记录不存在或不属于当前品牌市场');
      }

      inheritedRunProductLineId =
        loadedObs.find((o) => (o as { run?: { productLineId?: string | null } }).run?.productLineId)
          ?.run?.productLineId ?? null;

      observations = loadedObs.map((obs) => ({
        id: obs.id,
        runId: obs.runId,
        promptText: obs.promptText,
        engine: obs.engine,
        answerText: obs.answerText,
        brandMentioned: obs.brandMentioned,
        brandPosition: obs.brandPosition,
        brandSentiment: obs.brandSentiment,
        brandPassage: obs.brandPassage ?? null,
        competitorHits: obs.competitorHits,
        rawMetaJson: obs.rawMetaJson ?? null,
        fanOutQueries: obs.fanOutQueries,
        citations: obs.citations.map((c) => ({
          url: c.url,
          domain: c.domain,
          title: c.title,
          sourceKind: toCitationSourceKind(c.sourceKind),
          ...(typeof c.position === 'number' ? { position: c.position } : {}),
        })),
      }));
    } else if (citationUrl) {
      const storedCitations = await this.prisma.scoped.visibilityCitation.findMany({
        where: {
          url: citationUrl,
          observation: {
            brandId: brand.id,
            brandMarketId: market.id,
          },
        },
        include: {
          observation: {
            include: {
              run: { select: { productLineId: true } },
            },
          },
        },
        take: 10,
      });

      inheritedRunProductLineId =
        storedCitations.find(
          (c) =>
            (c.observation as { run?: { productLineId?: string | null } } | null)?.run
              ?.productLineId,
        )?.observation?.run?.productLineId ?? null;

      if (storedCitations.length > 0) {
        matchedCitationTitle =
          storedCitations.find((c) => c.title && c.title.trim())?.title?.trim() ?? null;
        extraCitations = storedCitations.map((c) => ({
          url: c.url,
          domain: c.domain,
          title: c.title,
          sourceKind: toCitationSourceKind(c.sourceKind),
          ...(typeof c.position === 'number' ? { position: c.position } : {}),
        }));
        const obsMap = new Map<string, BriefSignalObservation>();
        for (const item of storedCitations) {
          const obs = item.observation;
          if (!obsMap.has(obs.id)) {
            obsMap.set(obs.id, {
              id: obs.id,
              runId: obs.runId,
              promptText: obs.promptText,
              engine: obs.engine,
              answerText: obs.answerText,
              brandMentioned: obs.brandMentioned,
              brandPosition: obs.brandPosition,
              brandSentiment: obs.brandSentiment,
              brandPassage: obs.brandPassage ?? null,
              competitorHits: obs.competitorHits,
              rawMetaJson: obs.rawMetaJson ?? null,
              fanOutQueries: obs.fanOutQueries,
              citations: [],
            });
          }
          obsMap.get(obs.id)!.citations.push({
            url: item.url,
            domain: item.domain,
            title: item.title,
            sourceKind: toCitationSourceKind(item.sourceKind),
            ...(typeof item.position === 'number' ? { position: item.position } : {}),
          });
        }
        observations = [...obsMap.values()];
      } else {
        let host = citationUrl;
        try {
          host = new URL(citationUrl).hostname;
        } catch {
          // keep fallback
        }
        extraCitations = [
          {
            url: citationUrl,
            domain: host,
            title: customPrompt,
            sourceKind: 'OTHER',
          },
        ];
      }
    } else if (
      customPrompt &&
      input.sourceType !== 'MANUAL' &&
      typeof this.prisma.scoped.visibilityObservation?.findMany === 'function'
    ) {
      const effectiveLineId = explicitProductLine?.id ?? null;
      const recentObs = await this.prisma.scoped.visibilityObservation.findMany({
        where: {
          brandId: brand.id,
          brandMarketId: market.id,
          status: 'SUCCESS',
          ...(effectiveLineId ? { run: { productLineId: effectiveLineId } } : {}),
        },
        include: {
          run: { select: { productLineId: true } },
          citations: { orderBy: { position: 'asc' } },
        },
        orderBy: [{ checkedAt: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
        take: 100,
      });
      const targetKey = normalizePromptKey(customPrompt);
      const matchedObs = recentObs
        .filter((obs) => normalizePromptKey(obs.promptText) === targetKey)
        .slice(0, 20);
      if (matchedObs.length > 0) {
        inheritedRunProductLineId =
          matchedObs.find((o) => (o as { run?: { productLineId?: string | null } }).run?.productLineId)
            ?.run?.productLineId ?? null;
        observations = matchedObs.map((obs) => ({
          id: obs.id,
          runId: obs.runId,
          promptText: obs.promptText,
          engine: obs.engine,
          answerText: obs.answerText,
          brandMentioned: obs.brandMentioned,
          brandPosition: obs.brandPosition,
          brandSentiment: obs.brandSentiment,
          brandPassage: obs.brandPassage ?? null,
          competitorHits: obs.competitorHits,
          rawMetaJson: obs.rawMetaJson ?? null,
          fanOutQueries: obs.fanOutQueries,
          citations: obs.citations.map((c) => ({
            url: c.url,
            domain: c.domain,
            title: c.title,
            sourceKind: toCitationSourceKind(c.sourceKind),
            ...(typeof c.position === 'number' ? { position: c.position } : {}),
          })),
        }));
      }
    }

    const userTextForCompliance = [customPrompt ?? '', ...fanOutQueries].filter(Boolean).join('\n');
    if (userTextForCompliance) {
      await this.compliance.assertAllowed({
        text: userTextForCompliance,
        action: 'geo_brief_generate',
        tenantId,
        userId,
      });
    }

    // 免费防刷限流（0 点扣费；放在归属校验之后、LLM 调用之前）
    this.rateLimiter.assertAllowed('geo_brief', tenantId, readBriefGenerateRateLimit());

    const allCitations =
      observations.length > 0 ? observations.flatMap((o) => o.citations) : extraCitations;
    const mergedFanOuts = normalizeFanOutQueries([
      ...fanOutQueries,
      ...observations.flatMap((o) => o.fanOutQueries),
    ]).slice(0, 20);

    const competitorCounts = new Map<string, number>();
    let competitorEngineHits = 0;
    for (const obs of observations) {
      const hits = parseObservationCompetitorHits(obs.competitorHits);
      if (hits.some((h) => h.mentioned)) competitorEngineHits += 1;
      for (const hit of hits) {
        if (hit.mentioned) {
          competitorCounts.set(hit.name, (competitorCounts.get(hit.name) ?? 0) + 1);
        }
      }
    }
    const observedCompetitors = [...competitorCounts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([name]) => name);
    const productLine =
      explicitProductLine !== undefined
        ? explicitProductLine
        : await this.resolveProductLine(brand.id, undefined, inheritedRunProductLineId);
    const effectiveProductLineId = productLine?.id ?? null;
    const effectiveCategory = resolveEffectiveCategory(brand, market, productLine);
    const lineCompetitors = productLine
      ? readProductLineMarketCompetitors(productLine.competitorsJson, market.market)
      : [];
    const marketCompetitors =
      lineCompetitors.length > 0
        ? lineCompetitors.map((c) => c.name)
        : market.competitors.map((c) => c.name);
    const competitorFocus = dedupeTrimmed(
      observedCompetitors.length > 0 ? observedCompetitors : marketCompetitors,
      10,
    );

    const targetPrompt = deriveTargetPrompt({
      customPrompt,
      observations,
      fanOutQueries: mergedFanOuts,
      citationUrl,
      citationTitle: matchedCitationTitle,
      localBrandName: market.localBrandName || brand.name,
      category: effectiveCategory,
      market: market.market,
    });

    const sourceRunId = observations[0]?.runId ?? null;
    const sourceObservationIds = Array.from(
      new Set(
        (obsIds.length > 0 ? obsIds : observations.map((o) => o.id))
          .map((id) => id.trim())
          .filter(Boolean),
      ),
    ).slice(0, 50);
    const resolvedCitationUrl =
      citationUrl ??
      (input.sourceType === 'CITATION_COUNTER'
        ? (allCitations.find((c) => c.sourceKind !== 'OWNED')?.url ?? null)
        : null);

    const negativeCount = observations.filter(
      (o) => o.brandMentioned && o.brandSentiment === 'negative',
    ).length;
    const mixedCount = observations.filter(
      (o) => o.brandMentioned && o.brandSentiment === 'mixed',
    ).length;
    const positions = observations
      .filter((o) => o.brandMentioned && typeof o.brandPosition === 'number')
      .map((o) => o.brandPosition as number);
    const avgPosition =
      positions.length > 0 ? positions.reduce((a, b) => a + b, 0) / positions.length : null;
    const ownedCitationCount = allCitations.filter((c) => c.sourceKind === 'OWNED').length;
    const isCompetitorSource = allCitations.some((c) => c.sourceKind === 'COMPETITOR');

    const priorityScore = computeGeoBriefPriorityScore({
      sourceType: input.sourceType,
      competitorEngineHits,
      competitorCount: competitorFocus.length,
      negativeCount,
      mixedCount,
      avgPosition,
      citationCount: Math.max(1, allCitations.length),
      ownedCitationCount,
      isCompetitorSource,
      fanOutCount: mergedFanOuts.length,
    });

    const [factSlotRows, retrievedFacts] = await Promise.all([
      this.prisma.scoped.brandFact.findMany({
        where: effectiveProductLineId
          ? {
              brandId: brand.id,
              OR: [{ productLineId: null }, { productLineId: effectiveProductLineId }],
            }
          : { brandId: brand.id },
        select: { slot: true, content: true, productLineId: true },
      }),
      this.factIndexRunner.retrieveRelevantBrandFacts(
        tenantId,
        brand.id,
        [
          cleanPromptForDisplay(targetPrompt),
          ...mergedFanOuts.slice(0, 4),
          ...competitorFocus.slice(0, 3),
        ]
          .filter(Boolean)
          .join(' '),
        BRAND_FACT_TOP_K_CHUNKS,
        effectiveProductLineId,
      ),
    ]);

    const scopedFactSlotRows = effectiveProductLineId
      ? factSlotRows.filter(
          (row) => row.productLineId == null || row.productLineId === effectiveProductLineId,
        )
      : factSlotRows;
    const presentFactSlots = new Set<BrandFactSlot>(
      scopedFactSlotRows
        .filter((row) => typeof row.content === 'string' && row.content.trim().length > 0)
        .map((row) => toBrandFactSlot(row.slot)),
    );
    const matchedFacts: BriefMatchedFact[] = retrievedFacts.map((item) => ({
      factId: item.factId,
      slot: item.slot,
      title: item.title,
      content: item.content,
    }));

    const [boundChannelProviders, competitorIdentity] = await Promise.all([
      this.loadActiveBoundProviders(brand.id, market.id),
      this.loadAllMarketCompetitorIdentity(brand.id, market.competitors, market.market),
    ]);

    const synthCtx: BriefSynthesisContext = {
      market: market.market,
      brandName: brand.name,
      localBrandName: market.localBrandName || brand.name,
      category: effectiveCategory,
      sourceType: input.sourceType,
      priorityScore,
      targetPrompt,
      sourceRunId,
      sourceObservationIds,
      sourceCitationUrl: resolvedCitationUrl,
      sourceCitationTitle: matchedCitationTitle,
      competitorFocus,
      targetFanOuts: mergedFanOuts,
      observations,
      citations: allCitations,
      ownedDomains: market.ownedDomains,
      competitorDomains: competitorIdentity.competitorDomains,
      competitorNames: competitorIdentity.competitorNames,
      ...(boundChannelProviders.length > 0 ? { boundChannelProviders } : {}),
      matchedFacts,
      presentFactSlots,
    };

    const draft = await this.synthesizer.synthesizeSingleBrief(tenantId, synthCtx);

    const created = await this.upsertOrCreateActiveBrief({
      tenantId,
      brandId: brand.id,
      brandMarketId: market.id,
      productLineId: effectiveProductLineId,
      sourceType: input.sourceType,
      sourceRunId,
      sourceObservationIds,
      sourceCitationUrl: resolvedCitationUrl,
      targetPrompt,
      priorityScore,
      diagnosisSummary: draft.diagnosisSummary,
      recommendedRecipe: draft.recommendedRecipe,
      targetFormat: draft.targetFormat,
      suggestedTitle: draft.suggestedTitle,
      outlineH2: draft.outlineH2 as unknown as Prisma.InputJsonValue,
      targetFanOuts: draft.targetFanOuts,
      competitorFocus: draft.competitorFocus,
      matchedFactIds: draft.matchedFactIds,
      missingFactHints: draft.missingFactHints,
      recommendedChannels: draft.recommendedChannels as unknown as Prisma.InputJsonValue,
    });

    return presentBrief(created, market.market);
  }

  async fromCitationUrl(
    tenantId: string,
    userId: string,
    brandId: string,
    input: ParsedGeoBriefFromCitationUrlInput,
    queryMarket?: GeoMarket,
  ): Promise<GeoBriefRecord> {
    if (queryMarket && input.market && queryMarket !== input.market) {
      throw new ApiError(400, API_ERROR.BAD_REQUEST, '查询参数与请求体的 market 不一致');
    }

    const { brand, market } = await this.brands.resolveBrandMarket(
      brandId,
      input.market ?? queryMarket,
    );
    const explicitProductLine =
      input.productLineId !== undefined
        ? await this.resolveProductLine(brand.id, input.productLineId)
        : undefined;

    const validatedUrl = input.citationUrl ? assertSafePublicBriefUrl(input.citationUrl) : null;
    const rawCitationUrl = validatedUrl?.rawUrl ?? null;
    const citationUrl = validatedUrl?.canonicalUrl ?? null;

    const pastedContent = input.pastedContent?.trim() || null;
    const pastedTitle = input.pastedTitle?.trim() || undefined;
    const explicitPrompt = input.targetPrompt?.trim() || null;

    const userTextForCompliance = [explicitPrompt ?? '', pastedTitle ?? '', pastedContent ?? '']
      .filter(Boolean)
      .join('\n');
    if (userTextForCompliance) {
      await this.compliance.assertAllowed({
        text: userTextForCompliance,
        action: 'geo_brief_counter',
        market: market.market,
        tenantId,
        userId,
      });
    }

    // 免费防刷限流（0 点扣费；放在归属校验、SSRF 语法校验与合规校验之后、远程抓取/LLM 之前）
    this.rateLimiter.assertAllowed('geo_brief', tenantId, readBriefGenerateRateLimit());

    let sourceTitle = '';
    let sourceText = '';
    let sourceHeadings: string[] = [];
    const usedPastedFallback = Boolean(pastedContent);

    if (pastedContent) {
      const normalized = normalizePastedSource({
        pastedTitle,
        pastedContent,
      });
      if (normalized.charCount < 10) {
        throw new ApiError(
          400,
          API_ERROR.BAD_REQUEST,
          '粘贴参考正文内容过短，请至少提供 20 字有效正文',
        );
      }
      sourceTitle = normalized.title;
      sourceText = normalized.contentText;
      sourceHeadings = extractSourceHeadingsFromText(pastedContent);
    } else if (citationUrl) {
      let page: { url: string; body: string };
      try {
        page = await this.publicFetch.fetch(citationUrl);
      } catch (error) {
        if (error instanceof ProviderError) {
          if (error.kind === PROVIDER_KIND.SSRF) {
            throw new ApiError(400, API_ERROR.BAD_REQUEST, '目标地址不允许访问');
          }
          if (error.kind === PROVIDER_KIND.NOT_PUBLIC && error.reason === 'login_wall') {
            throw new ApiError(
              422,
              API_ERROR.UPSTREAM_UNAVAILABLE,
              '目标网页需要登录或人机验证，无法直接抓取，请改用「粘贴参考正文」继续反制',
            );
          }
          if (error.kind === PROVIDER_KIND.TIMEOUT) {
            throw new ApiError(
              422,
              API_ERROR.UPSTREAM_UNAVAILABLE,
              '目标网页访问超时，请改用「粘贴参考正文」继续反制',
            );
          }
          if (error.kind === PROVIDER_KIND.ROBOTS) {
            throw new ApiError(
              422,
              API_ERROR.UPSTREAM_UNAVAILABLE,
              '目标站点 robots.txt 限制抓取，请改用「粘贴参考正文」继续反制',
            );
          }
          throw new ApiError(
            422,
            API_ERROR.UPSTREAM_UNAVAILABLE,
            '目标网页受反爬限制无法直接抓取，请改用「粘贴参考正文」继续反制',
          );
        }
        throw new ApiError(
          422,
          API_ERROR.UPSTREAM_UNAVAILABLE,
          '目标网页抓取失败，请改用「粘贴参考正文」继续反制',
        );
      }

      const extracted = extractArticleFromHtml(page.body, page.url);
      const fallbackPlain =
        extracted.charCount < 20 ? stripHtmlToText(page.body).trim() : extracted.contentText;
      const nonWhitespaceCount = Array.from(fallbackPlain.replace(/\s+/g, '')).length;
      if (nonWhitespaceCount < 20) {
        throw new ApiError(
          422,
          API_ERROR.UPSTREAM_UNAVAILABLE,
          '目标网页正文过短或为动态渲染页，请改用「粘贴参考正文」继续反制',
        );
      }
      sourceTitle = extracted.title;
      sourceText = extracted.charCount >= 20 ? extracted.contentText : fallbackPlain.slice(0, 6000);
      sourceHeadings = extractSourceHeadingsFromHtml(page.body);

      await this.compliance.assertAllowed({
        text: [sourceTitle, sourceText.slice(0, 4000)].filter(Boolean).join('\n'),
        action: 'geo_brief_counter_source',
        market: market.market,
        tenantId,
        userId,
      });
    } else {
      throw new ApiError(400, API_ERROR.BAD_REQUEST, '请提供目标网页链接或粘贴参考正文');
    }

    const [boundChannelProviders, competitorIdentity] = await Promise.all([
      this.loadActiveBoundProviders(brand.id, market.id),
      this.loadAllMarketCompetitorIdentity(brand.id, market.competitors, market.market),
    ]);

    let observations: BriefSignalObservation[] = [];
    let extraCitations: BriefSignalCitation[] = [];
    let inheritedRunProductLineId: string | null = null;

    if (citationUrl) {
      const candidateUrls = Array.from(
        new Set([citationUrl, ...(rawCitationUrl ? [rawCitationUrl] : [])]),
      );
      const storedCitations = await this.prisma.scoped.visibilityCitation.findMany({
        where: {
          url: { in: candidateUrls },
          observation: {
            brandId: brand.id,
            brandMarketId: market.id,
          },
        },
        include: {
          observation: {
            include: {
              run: { select: { productLineId: true } },
            },
          },
        },
        take: 10,
      });

      inheritedRunProductLineId =
        storedCitations.find(
          (c) =>
            (c.observation as { run?: { productLineId?: string | null } } | null)?.run
              ?.productLineId,
        )?.observation?.run?.productLineId ?? null;

      if (storedCitations.length > 0) {
        extraCitations = storedCitations.map((c) => ({
          url: c.url,
          domain: c.domain,
          title: c.title,
          sourceKind: toCitationSourceKind(c.sourceKind),
          ...(typeof c.position === 'number' ? { position: c.position } : {}),
        }));
        const obsMap = new Map<string, BriefSignalObservation>();
        for (const item of storedCitations) {
          const obs = item.observation;
          if (!obsMap.has(obs.id)) {
            obsMap.set(obs.id, {
              id: obs.id,
              runId: obs.runId,
              promptText: obs.promptText,
              engine: obs.engine,
              answerText: obs.answerText,
              brandMentioned: obs.brandMentioned,
              brandPosition: obs.brandPosition,
              brandSentiment: obs.brandSentiment,
              brandPassage: obs.brandPassage ?? null,
              competitorHits: obs.competitorHits,
              rawMetaJson: obs.rawMetaJson ?? null,
              fanOutQueries: obs.fanOutQueries,
              citations: [],
            });
          }
          obsMap.get(obs.id)!.citations.push({
            url: item.url,
            domain: item.domain,
            title: item.title,
            sourceKind: toCitationSourceKind(item.sourceKind),
            ...(typeof item.position === 'number' ? { position: item.position } : {}),
          });
        }
        observations = [...obsMap.values()];
      } else {
        let host = citationUrl;
        try {
          host = new URL(citationUrl).hostname;
        } catch {
          // keep fallback
        }
        const sourceKind = classifyCitationSource(host, {
          ownedDomains: market.ownedDomains,
          competitorDomains: competitorIdentity.competitorDomains,
        });
        extraCitations = [
          {
            url: citationUrl,
            domain: host,
            title: sourceTitle || explicitPrompt,
            sourceKind: sourceKind === 'OTHER' ? 'COMPETITOR' : sourceKind,
          },
        ];
      }
    }

    const allCitations =
      observations.length > 0 ? observations.flatMap((o) => o.citations) : extraCitations;
    const mergedFanOuts = normalizeFanOutQueries(
      observations.flatMap((o) => o.fanOutQueries),
    ).slice(0, 20);

    const competitorCounts = new Map<string, number>();
    let competitorEngineHits = 0;
    for (const obs of observations) {
      const hits = parseObservationCompetitorHits(obs.competitorHits);
      if (hits.some((h) => h.mentioned)) competitorEngineHits += 1;
      for (const hit of hits) {
        if (hit.mentioned) {
          competitorCounts.set(hit.name, (competitorCounts.get(hit.name) ?? 0) + 1);
        }
      }
    }
    const observedCompetitors = [...competitorCounts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([name]) => name);
    const productLine =
      explicitProductLine !== undefined
        ? explicitProductLine
        : await this.resolveProductLine(brand.id, undefined, inheritedRunProductLineId);
    const effectiveProductLineId = productLine?.id ?? null;
    const effectiveCategory = resolveEffectiveCategory(brand, market, productLine);
    const lineCompetitors = productLine
      ? readProductLineMarketCompetitors(productLine.competitorsJson, market.market)
      : [];
    const marketCompetitors =
      lineCompetitors.length > 0
        ? lineCompetitors.map((c) => c.name)
        : market.competitors.map((c) => c.name);
    const competitorFocus = dedupeTrimmed(
      observedCompetitors.length > 0 ? observedCompetitors : marketCompetitors,
      10,
    );

    const targetPrompt = deriveTargetPrompt({
      customPrompt: explicitPrompt,
      observations,
      fanOutQueries: [],
      citationUrl,
      citationTitle: sourceTitle && sourceTitle !== '未命名源文章' ? sourceTitle : null,
      localBrandName: market.localBrandName || brand.name,
      category: effectiveCategory,
      market: market.market,
    });

    const sourceRunId = observations[0]?.runId ?? null;
    const sourceObservationIds = Array.from(
      new Set(observations.map((o) => o.id).filter(Boolean)),
    ).slice(0, 50);

    const ownedCitationCount = allCitations.filter((c) => c.sourceKind === 'OWNED').length;
    const isCompetitorSource =
      allCitations.some((c) => c.sourceKind === 'COMPETITOR') || Boolean(citationUrl);

    const priorityScore = computeGeoBriefPriorityScore({
      sourceType: 'CITATION_COUNTER',
      competitorEngineHits,
      competitorCount: competitorFocus.length,
      citationCount: Math.max(1, allCitations.length),
      ownedCitationCount,
      isCompetitorSource,
      fanOutCount: mergedFanOuts.length,
    });

    const [factSlotRows, retrievedFacts] = await Promise.all([
      this.prisma.scoped.brandFact.findMany({
        where: effectiveProductLineId
          ? {
              brandId: brand.id,
              OR: [{ productLineId: null }, { productLineId: effectiveProductLineId }],
            }
          : { brandId: brand.id },
        select: { slot: true, content: true, productLineId: true },
      }),
      this.factIndexRunner.retrieveRelevantBrandFacts(
        tenantId,
        brand.id,
        [
          cleanPromptForDisplay(targetPrompt),
          sourceTitle,
          ...sourceHeadings.slice(0, 4),
          ...competitorFocus.slice(0, 3),
        ]
          .filter(Boolean)
          .join(' '),
        BRAND_FACT_TOP_K_CHUNKS,
        effectiveProductLineId,
      ),
    ]);

    const scopedFactSlotRows = effectiveProductLineId
      ? factSlotRows.filter(
          (row) => row.productLineId == null || row.productLineId === effectiveProductLineId,
        )
      : factSlotRows;
    const presentFactSlots = new Set<BrandFactSlot>(
      scopedFactSlotRows
        .filter((row) => typeof row.content === 'string' && row.content.trim().length > 0)
        .map((row) => toBrandFactSlot(row.slot)),
    );
    const matchedFacts: BriefMatchedFact[] = retrievedFacts.map((item) => ({
      factId: item.factId,
      slot: item.slot,
      title: item.title,
      content: item.content,
    }));

    const synthCtx: BriefSynthesisContext = {
      market: market.market,
      brandName: brand.name,
      localBrandName: market.localBrandName || brand.name,
      category: effectiveCategory,
      sourceType: 'CITATION_COUNTER',
      priorityScore,
      targetPrompt,
      sourceRunId,
      sourceObservationIds,
      sourceCitationUrl: citationUrl,
      sourceCitationTitle: sourceTitle || null,
      sourceArticleHeadings: sourceHeadings,
      sourceArticleExcerpt: sourceText.slice(0, 4000),
      usedPastedFallback,
      competitorFocus,
      targetFanOuts: mergedFanOuts,
      observations,
      citations: allCitations,
      ownedDomains: market.ownedDomains,
      competitorDomains: competitorIdentity.competitorDomains,
      competitorNames: competitorIdentity.competitorNames,
      ...(boundChannelProviders.length > 0 ? { boundChannelProviders } : {}),
      matchedFacts,
      presentFactSlots,
    };

    const draft = await this.synthesizer.synthesizeSingleBrief(tenantId, synthCtx);

    const created = await this.upsertOrCreateActiveBrief({
      tenantId,
      brandId: brand.id,
      brandMarketId: market.id,
      productLineId: effectiveProductLineId,
      sourceType: 'CITATION_COUNTER',
      sourceRunId,
      sourceObservationIds,
      sourceCitationUrl: citationUrl,
      targetPrompt,
      priorityScore,
      diagnosisSummary: draft.diagnosisSummary,
      recommendedRecipe: 'CITATION_COUNTER',
      targetFormat: draft.targetFormat,
      suggestedTitle: draft.suggestedTitle,
      outlineH2: draft.outlineH2 as unknown as Prisma.InputJsonValue,
      targetFanOuts: draft.targetFanOuts,
      competitorFocus: draft.competitorFocus,
      matchedFactIds: draft.matchedFactIds,
      missingFactHints: draft.missingFactHints,
      recommendedChannels: draft.recommendedChannels as unknown as Prisma.InputJsonValue,
    });

    return presentBrief(created, market.market);
  }

  async fromNearMiss(
    tenantId: string,
    userId: string,
    brandId: string,
    input: CreateNearMissBoostBriefInput,
    queryMarket?: GeoMarket,
  ): Promise<GeoBriefRecord> {
    if (queryMarket && input.market && queryMarket !== input.market) {
      throw new ApiError(400, API_ERROR.BAD_REQUEST, '查询参数与请求体的 market 不一致');
    }

    const { brand, market } = await this.brands.resolveBrandMarket(
      brandId,
      input.market ?? queryMarket,
    );
    const explicitProductLine =
      input.productLineId !== undefined
        ? await this.resolveProductLine(brand.id, input.productLineId)
        : undefined;

    const obsIds = Array.from(
      new Set((input.observationIds ?? []).map((id) => id.trim()).filter(Boolean)),
    ).slice(0, 50);
    for (const id of obsIds) {
      if (!GEO_BRIEF_ID_PATTERN.test(id)) {
        throw new ApiError(400, API_ERROR.BAD_REQUEST, '观测记录编号不合法');
      }
    }

    // Synchronous SSRF pre-check BEFORE rate limiting and remote network fetch
    const validatedUrl = input.sourceUrl ? assertSafePublicBriefUrl(input.sourceUrl) : null;
    const canonicalSourceUrl = validatedUrl?.canonicalUrl ?? null;

    let observations: BriefSignalObservation[] = [];
    let inheritedRunProductLineId: string | null = null;
    if (obsIds.length > 0) {
      const loadedObs = await this.prisma.scoped.visibilityObservation.findMany({
        where: {
          id: { in: obsIds },
          brandId: brand.id,
          brandMarketId: market.id,
        },
        include: {
          run: { select: { productLineId: true } },
          citations: { orderBy: { position: 'asc' } },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      if (loadedObs.length !== obsIds.length) {
        throw new ApiError(404, AUTH_ERROR.NOT_FOUND, '部分观测记录不存在或不属于当前品牌市场');
      }
      inheritedRunProductLineId =
        loadedObs.find((o) => (o as { run?: { productLineId?: string | null } }).run?.productLineId)
          ?.run?.productLineId ?? null;
      observations = loadedObs.map((obs) => ({
        id: obs.id,
        runId: obs.runId,
        promptText: obs.promptText,
        engine: obs.engine,
        answerText: obs.answerText,
        brandMentioned: obs.brandMentioned,
        brandPosition: obs.brandPosition,
        brandSentiment: obs.brandSentiment,
        brandPassage: obs.brandPassage ?? null,
        competitorHits: obs.competitorHits,
        rawMetaJson: obs.rawMetaJson ?? null,
        fanOutQueries: obs.fanOutQueries,
        citations: obs.citations.map((c) => ({
          url: c.url,
          domain: c.domain,
          title: c.title,
          sourceKind: toCitationSourceKind(c.sourceKind),
          ...(typeof c.position === 'number' ? { position: c.position } : {}),
        })),
      }));
    }

    const productLine =
      explicitProductLine !== undefined
        ? explicitProductLine
        : await this.resolveProductLine(brand.id, undefined, inheritedRunProductLineId);
    const effectiveProductLineId = productLine?.id ?? null;
    const effectiveCategory = resolveEffectiveCategory(brand, market, productLine);

    const targetPrompt = input.targetPrompt.trim().slice(0, 300);
    const inputSourceTitle = input.sourceTitle?.trim() || null;

    await this.compliance.assertAllowed({
      text: [targetPrompt, inputSourceTitle ?? ''].filter(Boolean).join('\n'),
      action: 'geo_brief_near_miss',
      market: market.market,
      tenantId,
      userId,
    });

    // 免费防刷限流（0 点扣费；放在归属校验、SSRF 语法校验与合规校验之后、远程抓取/LLM 之前）
    this.rateLimiter.assertAllowed('near_miss_boost', tenantId, readNearMissBoostRateLimit());

    const rawFactRows = await this.prisma.scoped.brandFact.findMany({
      where: effectiveProductLineId
        ? {
            brandId: brand.id,
            OR: [{ productLineId: null }, { productLineId: effectiveProductLineId }],
          }
        : { brandId: brand.id },
      select: { id: true, slot: true, title: true, content: true, productLineId: true },
    });
    const factRows = effectiveProductLineId
      ? rawFactRows.filter(
          (row) => row.productLineId == null || row.productLineId === effectiveProductLineId,
        )
      : rawFactRows;

    const nonEmptyFactRows = factRows.filter(
      (row) => typeof row.content === 'string' && row.content.trim().length > 0,
    );
    const presentFactSlots = new Set<BrandFactSlot>(
      nonEmptyFactRows.map((row) => toBrandFactSlot(row.slot)),
    );

    const lineLocalName = resolveProductLineLocalName(productLine, market.market);
    const rawLineName = typeof productLine?.name === 'string' ? productLine.name.trim() : '';
    const safeLineName =
      rawLineName && (market.market === 'CN' || !containsCjk(rawLineName)) ? rawLineName : null;
    const nearMissBrandNames = [
      brand.name,
      market.localBrandName,
      ...(market.aliases ?? []),
      ...(safeLineName ? [safeLineName] : []),
      ...(lineLocalName ? [lineLocalName] : []),
    ];

    let diagnosis: NearMissPageDiagnosis;
    if (canonicalSourceUrl) {
      try {
        const page = await this.publicFetch.fetch(canonicalSourceUrl);
        diagnosis = diagnoseNearMissPageHtml({
          rawHtml: page.body,
          pageUrl: page.url,
          brandNames: nearMissBrandNames,
          brandFacts: nonEmptyFactRows.map((row) => ({
            id: row.id ?? '',
            slot: row.slot,
            title: row.title ?? '',
            content: row.content,
          })),
        });
        if (diagnosis.pageTitle || diagnosis.extractedExcerpt) {
          await this.compliance.assertAllowed({
            text: [diagnosis.pageTitle ?? '', diagnosis.extractedExcerpt.slice(0, 4000)]
              .filter(Boolean)
              .join('\n'),
            action: 'geo_brief_near_miss_source',
            market: market.market,
            tenantId,
            userId,
          });
        }
      } catch (error) {
        if (error instanceof ApiError) {
          throw error;
        }
        if (
          error instanceof ProviderError &&
          error.kind === PROVIDER_KIND.SSRF &&
          error.reason !== 'dns_empty'
        ) {
          throw new ApiError(400, API_ERROR.BAD_REQUEST, '目标地址不允许访问');
        }
        diagnosis = {
          fetched: false,
          fetchStatus: 'FETCH_FALLBACK',
          fetchFallbackReason: mapNonSsrfFetchFallbackReason(error),
          pageTitle: inputSourceTitle,
          hasDirectAnswer: false,
          hasComparisonTable: false,
          hasFaqSection: false,
          hasStructuredJsonLd: false,
          jsonLdTypes: [],
          brandMentionedOnPage: false,
          coveredFactCount: 0,
          totalFactCount: nonEmptyFactRows.length,
          missingGaps: [],
          existingHeadings: [],
          extractedExcerpt: '',
        };
      }
    } else {
      diagnosis = {
        fetched: false,
        fetchStatus: 'SKIPPED_NO_URL',
        pageTitle: inputSourceTitle,
        hasDirectAnswer: false,
        hasComparisonTable: false,
        hasFaqSection: false,
        hasStructuredJsonLd: false,
        jsonLdTypes: [],
        brandMentionedOnPage: false,
        coveredFactCount: 0,
        totalFactCount: nonEmptyFactRows.length,
        missingGaps: [],
        existingHeadings: [],
        extractedExcerpt: '',
      };
    }

    const resolvedSourceTitle = inputSourceTitle || diagnosis.pageTitle || null;
    const competitorCounts = new Map<string, number>();
    for (const obs of observations) {
      for (const hit of parseObservationCompetitorHits(obs.competitorHits)) {
        if (hit.mentioned) {
          competitorCounts.set(hit.name, (competitorCounts.get(hit.name) ?? 0) + 1);
        }
      }
    }
    const observedCompetitors = [...competitorCounts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([name]) => name);
    const lineCompetitors = productLine
      ? readProductLineMarketCompetitors(productLine.competitorsJson, market.market)
      : [];
    const marketCompetitors =
      lineCompetitors.length > 0
        ? lineCompetitors.map((c) => c.name)
        : market.competitors.map((c) => c.name);
    const competitorFocus = dedupeTrimmed(
      observedCompetitors.length > 0 ? observedCompetitors : marketCompetitors,
      10,
    );

    const retrievedFacts = await this.factIndexRunner.retrieveRelevantBrandFacts(
      tenantId,
      brand.id,
      [
        cleanPromptForDisplay(targetPrompt),
        resolvedSourceTitle ?? '',
        ...diagnosis.existingHeadings.slice(0, 4),
        ...competitorFocus.slice(0, 3),
      ]
        .filter(Boolean)
        .join(' '),
      BRAND_FACT_TOP_K_CHUNKS,
      effectiveProductLineId,
    );
    const matchedFacts: BriefMatchedFact[] = retrievedFacts.map((item) => ({
      factId: item.factId,
      slot: item.slot,
      title: item.title,
      content: item.content,
    }));

    const sourceHost = canonicalSourceUrl ? normalizeVisibilityDomain(canonicalSourceUrl) : '';
    const ownedDomains = (market.ownedDomains ?? [])
      .map((d) => normalizeVisibilityDomain(d))
      .filter(Boolean);
    const isOwnedUrl =
      Boolean(sourceHost) && ownedDomains.some((owned) => matchesDomain(sourceHost, owned));
    const effectiveActionKind =
      input.actionKind ??
      (isOwnedUrl || input.tier !== 'MENTIONED_NOT_OWNED'
        ? 'OWNED_BOOST'
        : canonicalSourceUrl
          ? 'THIRD_PARTY_OUTREACH'
          : 'OWNED_BOOST');
    if (effectiveActionKind === 'THIRD_PARTY_OUTREACH' && diagnosis.missingGaps.length > 0) {
      diagnosis = {
        ...diagnosis,
        missingGaps: [],
      };
    }
    const isOwnedNearMiss = canonicalSourceUrl
      ? isOwnedUrl || input.tier === 'CRAWLED_NOT_CITED'
      : input.tier === 'CRAWLED_NOT_CITED' || input.tier === 'MENTIONED_NOT_OWNED';
    const wasOpened = input.tier === 'OPENED_NOT_CITED';

    const priorityScore = computeGeoBriefPriorityScore({
      sourceType: 'NEAR_MISS_BOOST',
      wasOpened,
      isOwnedNearMiss,
      citationCount: Math.max(observations.length, canonicalSourceUrl ? 1 : 0),
    });

    const [boundChannelProviders, competitorIdentity] = await Promise.all([
      this.loadActiveBoundProviders(brand.id, market.id),
      this.loadAllMarketCompetitorIdentity(brand.id, market.competitors, market.market),
    ]);

    let allCitations: BriefSignalCitation[] = observations.flatMap((o) => o.citations);
    if (allCitations.length === 0 && canonicalSourceUrl) {
      const host = sourceHost || canonicalSourceUrl;
      const sourceKind = classifyCitationSource(canonicalSourceUrl, {
        ownedDomains,
        competitorDomains: competitorIdentity.competitorDomains,
      });
      allCitations = [
        {
          url: canonicalSourceUrl,
          domain: host,
          title: resolvedSourceTitle,
          sourceKind,
        },
      ];
    }

    const mergedFanOuts = normalizeFanOutQueries(
      observations.flatMap((o) => o.fanOutQueries),
    ).slice(0, 20);

    const sourceRunId = observations[0]?.runId ?? null;
    const sourceObservationIds = observations.map((o) => o.id).slice(0, 50);

    const synthCtx: BriefSynthesisContext = {
      market: market.market,
      brandName: brand.name,
      localBrandName: market.localBrandName || brand.name,
      category: effectiveCategory,
      sourceType: 'NEAR_MISS_BOOST',
      priorityScore,
      targetPrompt,
      sourceRunId,
      sourceObservationIds,
      sourceCitationUrl: canonicalSourceUrl,
      sourceCitationTitle: resolvedSourceTitle,
      sourceArticleHeadings: diagnosis.existingHeadings,
      sourceArticleExcerpt: diagnosis.extractedExcerpt.slice(0, 4000),
      competitorFocus,
      targetFanOuts: mergedFanOuts,
      observations,
      citations: allCitations,
      ownedDomains: market.ownedDomains,
      competitorDomains: competitorIdentity.competitorDomains,
      competitorNames: competitorIdentity.competitorNames,
      ...(boundChannelProviders.length > 0 ? { boundChannelProviders } : {}),
      matchedFacts,
      presentFactSlots,
      nearMiss: {
        tier: input.tier,
        actionKind: effectiveActionKind,
        diagnosis,
      },
    };

    const draft = await this.synthesizer.synthesizeSingleBrief(tenantId, synthCtx);

    const created = await this.upsertOrCreateActiveBrief({
      tenantId,
      brandId: brand.id,
      brandMarketId: market.id,
      productLineId: effectiveProductLineId,
      sourceType: 'NEAR_MISS_BOOST',
      sourceRunId,
      sourceObservationIds,
      sourceCitationUrl: canonicalSourceUrl,
      targetPrompt,
      priorityScore,
      diagnosisSummary: draft.diagnosisSummary,
      recommendedRecipe: draft.recommendedRecipe,
      targetFormat: draft.targetFormat,
      suggestedTitle: draft.suggestedTitle,
      outlineH2: draft.outlineH2 as unknown as Prisma.InputJsonValue,
      targetFanOuts: draft.targetFanOuts,
      competitorFocus: draft.competitorFocus,
      matchedFactIds: draft.matchedFactIds,
      missingFactHints: draft.missingFactHints,
      recommendedChannels: draft.recommendedChannels as unknown as Prisma.InputJsonValue,
    });

    return presentBrief(created, market.market);
  }

  private async upsertOrCreateActiveBrief(data: {
    tenantId: string;
    brandId: string;
    brandMarketId: string;
    productLineId: string | null;
    sourceType: string;
    sourceRunId: string | null;
    sourceObservationIds: string[];
    sourceCitationUrl: string | null;
    targetPrompt: string;
    priorityScore: number;
    diagnosisSummary: string;
    recommendedRecipe: string;
    targetFormat: string;
    suggestedTitle: string;
    outlineH2: Prisma.InputJsonValue;
    targetFanOuts: string[];
    competitorFocus: string[];
    matchedFactIds: string[];
    missingFactHints: string[];
    recommendedChannels: Prisma.InputJsonValue;
  }) {
    if (
      typeof this.prisma.scoped.geoBrief?.findMany === 'function' &&
      typeof this.prisma.scoped.geoBrief?.update === 'function'
    ) {
      const candidates = await this.prisma.scoped.geoBrief.findMany({
        where: {
          brandId: data.brandId,
          brandMarketId: data.brandMarketId,
          productLineId: data.productLineId,
          sourceType: data.sourceType,
          status: 'OPEN',
        },
        select: {
          id: true,
          targetPrompt: true,
          sourceCitationUrl: true,
        },
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        take: 50,
      });
      const targetKey = normalizePromptKey(data.targetPrompt);
      const matched = candidates.find(
        (row) =>
          normalizePromptKey(row.targetPrompt) === targetKey &&
          (row.sourceCitationUrl ?? null) === (data.sourceCitationUrl ?? null),
      );
      if (matched) {
        return this.prisma.scoped.geoBrief.update({
          where: { id: matched.id },
          data: {
            sourceRunId: data.sourceRunId,
            sourceObservationIds: data.sourceObservationIds,
            priorityScore: data.priorityScore,
            diagnosisSummary: data.diagnosisSummary,
            recommendedRecipe: data.recommendedRecipe,
            targetFormat: data.targetFormat,
            suggestedTitle: data.suggestedTitle,
            outlineH2: data.outlineH2,
            targetFanOuts: data.targetFanOuts,
            competitorFocus: data.competitorFocus,
            matchedFactIds: data.matchedFactIds,
            missingFactHints: data.missingFactHints,
            recommendedChannels: data.recommendedChannels,
          },
          include: {
            brandMarket: { select: { market: true } },
          },
        });
      }
    }

    return this.prisma.scoped.geoBrief.create({
      data: {
        ...data,
        status: 'OPEN',
      },
      include: {
        brandMarket: { select: { market: true } },
      },
    });
  }

  private async resolveProductLine(
    brandId: string,
    explicitProductLineId: string | null | undefined,
    inheritedProductLineId?: string | null,
  ): Promise<{
    id: string;
    name: string;
    localNamesJson: unknown;
    category: string;
    localCategoriesJson: unknown;
    competitorsJson: unknown;
  } | null> {
    if (typeof explicitProductLineId === 'string' && explicitProductLineId.trim().length > 0) {
      const row = await this.prisma.scoped.brandProductLine.findFirst({
        where: { id: explicitProductLineId.trim(), brandId },
        select: {
          id: true,
          name: true,
          localNamesJson: true,
          category: true,
          localCategoriesJson: true,
          competitorsJson: true,
        },
      });
      if (!row) {
        throw new ApiError(404, AUTH_ERROR.NOT_FOUND, '产品线不存在或不属于当前品牌');
      }
      return row;
    }
    if (explicitProductLineId === null) {
      return null;
    }
    if (
      inheritedProductLineId &&
      typeof this.prisma.scoped.brandProductLine?.findFirst === 'function'
    ) {
      const row = await this.prisma.scoped.brandProductLine.findFirst({
        where: { id: inheritedProductLineId, brandId },
        select: {
          id: true,
          name: true,
          localNamesJson: true,
          category: true,
          localCategoriesJson: true,
          competitorsJson: true,
        },
      });
      return row ?? null;
    }
    return null;
  }

  async update(
    tenantId: string,
    userId: string,
    briefId: string,
    input: GeoBriefUpdateInput,
  ): Promise<GeoBriefRecord> {
    const existing = await this.prisma.scoped.geoBrief.findFirst({
      where: { id: briefId },
      include: {
        brandMarket: { select: { market: true } },
      },
    });
    if (!existing) {
      throw new ApiError(404, AUTH_ERROR.NOT_FOUND, '写作意见不存在');
    }

    const market: GeoMarket = existing.brandMarket?.market === 'GLOBAL' ? 'GLOBAL' : 'CN';
    if (input.targetFormat && !targetFormatsForMarket(market).includes(input.targetFormat)) {
      throw new ApiError(
        400,
        API_ERROR.BAD_REQUEST,
        `目标阵地形态 ${input.targetFormat} 与当前市场 ${market} 不匹配`,
      );
    }

    const textParts: string[] = [];
    if (input.suggestedTitle) textParts.push(input.suggestedTitle);
    if (input.outlineH2) {
      for (const item of input.outlineH2) {
        textParts.push(item.heading, item.intent);
        if (item.fanOutRef) textParts.push(item.fanOutRef);
      }
    }
    if (input.targetFanOuts) textParts.push(...input.targetFanOuts);
    if (input.missingFactHints) textParts.push(...input.missingFactHints);

    if (textParts.length > 0) {
      await this.compliance.assertAllowed({
        text: textParts.join('\n'),
        action: 'geo_brief_update',
        tenantId,
        userId,
      });
    }

    const data: Prisma.GeoBriefUpdateInput = {};
    if (input.status !== undefined) data.status = input.status;
    if (input.recommendedRecipe !== undefined) data.recommendedRecipe = input.recommendedRecipe;
    if (input.targetFormat !== undefined) data.targetFormat = input.targetFormat;
    if (input.suggestedTitle !== undefined) data.suggestedTitle = input.suggestedTitle.trim();
    if (input.outlineH2 !== undefined) {
      data.outlineH2 = input.outlineH2 as unknown as Prisma.InputJsonValue;
    }
    if (input.targetFanOuts !== undefined) {
      data.targetFanOuts = normalizeFanOutQueries(input.targetFanOuts).slice(0, 20);
    }
    if (input.competitorFocus !== undefined) {
      data.competitorFocus = dedupeTrimmed(input.competitorFocus, 10);
    }
    if (input.missingFactHints !== undefined) {
      data.missingFactHints = dedupeTrimmed(input.missingFactHints, 10);
    }

    const updated = await this.prisma.scoped.geoBrief.update({
      where: { id: existing.id },
      data,
      include: {
        brandMarket: { select: { market: true } },
      },
    });

    return presentBrief(updated, market);
  }
}

function deriveTargetPrompt(input: {
  customPrompt: string | null;
  observations: readonly BriefSignalObservation[];
  fanOutQueries: readonly string[];
  citationUrl: string | null;
  citationTitle: string | null;
  localBrandName: string;
  category: string;
  market: GeoMarket;
}): string {
  if (input.customPrompt) {
    return input.customPrompt.slice(0, 300);
  }
  if (input.observations[0]?.promptText?.trim()) {
    return input.observations[0].promptText.trim().slice(0, 300);
  }
  if (input.fanOutQueries.length > 0) {
    const topTerms = input.fanOutQueries.slice(0, 3).join(' / ');
    if (input.market === 'GLOBAL') {
      return `Best ${input.category} Guide: ${topTerms} (${input.localBrandName})`.slice(0, 300);
    }
    return `${topTerms}：${input.localBrandName}${input.category}专题选购与实测解答`.slice(0, 300);
  }
  if (input.citationTitle) {
    return input.citationTitle.slice(0, 300);
  }
  if (input.citationUrl) {
    let host = input.citationUrl;
    try {
      host = new URL(input.citationUrl).hostname;
    } catch {
      // keep raw
    }
    if (input.market === 'GLOBAL') {
      return `Best ${input.category} Comparison & Review (${input.localBrandName} vs ${host})`.slice(
        0,
        300,
      );
    }
    return `超越 ${host} 的 ${input.localBrandName}${input.category}深度实测与参数对比`.slice(
      0,
      300,
    );
  }
  return input.market === 'GLOBAL'
    ? `Best ${input.category} Buying Guide featuring ${input.localBrandName}`.slice(0, 300)
    : `${input.localBrandName}${input.category}权威选购指南`.slice(0, 300);
}
