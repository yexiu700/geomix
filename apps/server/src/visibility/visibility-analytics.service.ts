import { Inject, Injectable, Optional } from '@nestjs/common';
import {
  API_ERROR,
  AUTH_ERROR,
  FAKE_MARK,
  VISIBILITY_ENGINE_LABELS,
  classifyCitationSource,
  cleanCitationTitle,
  computeVisibilityPct,
  isEngineAllowedForMarket,
  isNoiseCitationUrl,
  isSimulatedCollectorKind,
  isVisibilityEngine,
  normalizeCitationUrl,
  normalizeFanOutQueries,
  normalizeVisibilityDomain,
  type CitationSourceKind,
  type GeoMarket,
  type ProfileForMetrics,
  type VisibilityCitationListResponse,
  type VisibilityCitationSourceBreakdown,
  type VisibilityCitationSummaryItem,
  type VisibilityCompetitor,
  type VisibilityEngineKey,
  type VisibilityFanOutItem,
  type VisibilityOpportunitiesResponse,
  type VisibilityOpportunityGapItem,
  type VisibilityOverviewResponse,
  type VisibilityV2CitationQuery,
  type VisibilityV2OpportunitiesQuery,
  type VisibilityV2OverviewQuery,
} from '@geomix/shared';
import { BrandsService } from '../brands/brands.service';
import { ApiError } from '../common/api-error';
import { PrismaService } from '../prisma/prisma.service';
import { currentTenantId } from '../tenant/tenant-context';
import {
  VISIBILITY_CONFIG,
  readVisibilityConfig,
  type VisibilityConfig,
} from './visibility.config';
import {
  buildDailyTrend,
  buildEngineBreakdown,
  buildProductLineBreakdown,
  computeOverviewMetricsAndGroups,
  higherPrioritySourceKind,
  isEffectiveBrandMention,
  mergeAllProductLinesBrandAliases,
  mergeProductLineBrandAliases,
  mergeVisibilityCompetitorsForAllLines,
  parseStoredCompetitorHits,
  resolveEffectiveVisibilityCompetitors,
  shanghaiWindowFromQuery,
  type OverviewProfileContext,
  type ProductLineVisibilityContext,
} from './visibility.mapper';

function requireTenant(): string {
  const tenantId = currentTenantId();
  if (!tenantId || tenantId === 'system') {
    throw new ApiError(401, AUTH_ERROR.UNAUTHORIZED, '未登录或会话已失效');
  }
  return tenantId;
}

function normalizePromptKey(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim().toLowerCase();
}

function assertMarketEngine(engine: VisibilityEngineKey | undefined, market: GeoMarket): void {
  if (!engine) return;
  if (!isEngineAllowedForMarket(engine, market)) {
    const label = VISIBILITY_ENGINE_LABELS[engine] ?? engine;
    throw new ApiError(
      400,
      API_ERROR.BAD_REQUEST,
      `AI 引擎「${label}」不属于当前市场（${market}）`,
    );
  }
}

function buildSingleMarketOverviewContext(market: {
  id: string;
  localBrandName: string;
  aliases: string[];
  ownedDomains: string[];
  competitors: VisibilityCompetitor[];
}): OverviewProfileContext {
  const profileForMetrics: ProfileForMetrics = {
    brandName: market.localBrandName,
    brandAliases: market.aliases,
    ownedDomains: market.ownedDomains,
    competitors: market.competitors,
  };
  return {
    resolvedProfileId: market.id,
    profilesById: new Map([[market.id, profileForMetrics]]),
    brandEntries: [
      {
        brandName: market.localBrandName,
        profileIds: [market.id],
        profileForMetrics,
      },
    ],
    fallbackProfileForMetrics: profileForMetrics,
  };
}

@Injectable()
export class VisibilityAnalyticsService {
  private readonly config: VisibilityConfig;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(BrandsService) private readonly brands: BrandsService,
    @Optional() @Inject(VISIBILITY_CONFIG) config?: VisibilityConfig,
  ) {
    this.config = config ?? readVisibilityConfig(process.env);
  }

  private assertFeatureEnabled(): void {
    if (!this.config.featureEnabled) {
      throw new ApiError(404, AUTH_ERROR.NOT_FOUND, 'AI可见性监测功能未启用');
    }
  }

  private async resolveBrandOwnedDomains(
    brandId: string,
    currentDomains: readonly string[],
  ): Promise<string[]> {
    const findMany = this.prisma.scoped.brandMarket?.findMany;
    if (typeof findMany !== 'function') {
      return Array.from(new Set(currentDomains));
    }
    const markets = await findMany({
      where: { brandId },
      select: { ownedDomains: true },
    });
    return Array.from(
      new Set([...currentDomains, ...markets.flatMap((m) => m.ownedDomains ?? [])]),
    );
  }

  private async resolveProductLineVisibilityScope(
    brandId: string,
    market: { market: GeoMarket; competitors: unknown; aliases?: string[] | null },
    productLineId?: string,
  ): Promise<{
    competitors: ReturnType<typeof resolveEffectiveVisibilityCompetitors>;
    aliases: string[];
    productLines: ProductLineVisibilityContext[];
  }> {
    const delegate = this.prisma.scoped.brandProductLine;
    if (productLineId) {
      const productLine: ProductLineVisibilityContext | null =
        typeof delegate?.findFirst === 'function'
          ? ((await delegate.findFirst({
              where: { id: productLineId, brandId },
              select: { id: true, name: true, localNamesJson: true, competitorsJson: true },
            })) ?? null)
          : null;
      return {
        competitors: resolveEffectiveVisibilityCompetitors(
          market.competitors,
          productLine,
          market.market,
        ),
        aliases: mergeProductLineBrandAliases(market.aliases ?? [], productLine, market.market),
        productLines: productLine ? [productLine] : [],
      };
    }

    const allLines: ProductLineVisibilityContext[] =
      typeof delegate?.findMany === 'function'
        ? await delegate.findMany({
            where: { brandId },
            orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
            select: { id: true, name: true, localNamesJson: true, competitorsJson: true },
          })
        : [];
    return {
      competitors: mergeVisibilityCompetitorsForAllLines(
        market.competitors,
        allLines,
        market.market,
      ),
      aliases: mergeAllProductLinesBrandAliases(market.aliases ?? [], allLines, market.market),
      productLines: allLines,
    };
  }

  async overview(
    brandId: string,
    query: VisibilityV2OverviewQuery,
  ): Promise<VisibilityOverviewResponse> {
    this.assertFeatureEnabled();
    requireTenant();

    const { brand, market } = await this.brands.resolveBrandMarket(brandId, query.market);
    assertMarketEngine(query.engine, market.market);

    const [ownedDomains, scope] = await Promise.all([
      this.resolveBrandOwnedDomains(brand.id, market.ownedDomains ?? []),
      this.resolveProductLineVisibilityScope(brand.id, market, query.productLineId),
    ]);
    const overviewCtx = buildSingleMarketOverviewContext({
      ...market,
      aliases: scope.aliases,
      competitors: scope.competitors,
      ownedDomains,
    });
    const window = shanghaiWindowFromQuery({
      days: query.days,
      from: query.from,
      to: query.to,
    });

    const observations = await this.prisma.scoped.visibilityObservation.findMany({
      where: {
        brandId: brand.id,
        brandMarketId: market.id,
        status: 'SUCCESS',
        ...(query.productLineId ? { run: { productLineId: query.productLineId } } : {}),
        ...(query.engine ? { engine: query.engine } : {}),
        OR: [
          { checkedAt: { gte: window.startUtc, lte: window.endUtc } },
          { checkedAt: null, createdAt: { gte: window.startUtc, lte: window.endUtc } },
        ],
      },
      orderBy: [{ checkedAt: 'asc' }, { id: 'asc' }],
      include: {
        citations: {
          orderBy: { position: 'asc' },
        },
        run: {
          select: {
            productLineId: true,
          },
        },
      },
    });

    const { metrics, brandGroups } = computeOverviewMetricsAndGroups(observations, overviewCtx);
    const simulatedChecks = observations.filter(
      (obs) =>
        isSimulatedCollectorKind(obs.collectorKind) ||
        Boolean(obs.answerText?.trimStart().startsWith(FAKE_MARK)),
    ).length;
    metrics.simulatedChecks = simulatedChecks;
    metrics.hasSimulatedObservations = simulatedChecks > 0;
    const trend = buildDailyTrend(observations, window.keys, overviewCtx, query.engine);
    const byEngine = buildEngineBreakdown(observations, overviewCtx);
    const byProductLine =
      !query.productLineId && scope.productLines.length > 0
        ? buildProductLineBreakdown(observations, scope.productLines, market.market, {
            localBrandName: market.localBrandName,
            aliases: market.aliases ?? [],
            competitors: market.competitors,
          })
        : [];

    return {
      profileId: market.id,
      brandId: brand.id,
      brandMarketId: market.id,
      productLineId: query.productLineId ?? null,
      market: market.market,
      metrics,
      trend,
      byEngine,
      ...(byProductLine.length > 0 ? { byProductLine } : {}),
      brandGroups,
    };
  }

  async listCitations(
    brandId: string,
    query: VisibilityV2CitationQuery,
  ): Promise<VisibilityCitationListResponse> {
    this.assertFeatureEnabled();
    requireTenant();

    const { brand, market } = await this.brands.resolveBrandMarket(brandId, query.market);
    assertMarketEngine(query.engine, market.market);

    const [ownedDomains, scope] = await Promise.all([
      this.resolveBrandOwnedDomains(brand.id, market.ownedDomains ?? []),
      this.resolveProductLineVisibilityScope(brand.id, market, query.productLineId),
    ]);
    const competitorDomains = scope.competitors.flatMap((comp) => comp.domains ?? []);

    const window = shanghaiWindowFromQuery({
      days: query.days,
      from: query.from,
      to: query.to,
    });

    const rows = await this.prisma.scoped.visibilityCitation.findMany({
      where: {
        observation: {
          brandId: brand.id,
          brandMarketId: market.id,
          status: 'SUCCESS',
          ...(query.productLineId ? { run: { productLineId: query.productLineId } } : {}),
          ...(query.engine ? { engine: query.engine } : {}),
          OR: [
            { checkedAt: { gte: window.startUtc, lte: window.endUtc } },
            { checkedAt: null, createdAt: { gte: window.startUtc, lte: window.endUtc } },
          ],
        },
      },
      include: {
        observation: {
          select: {
            id: true,
            promptText: true,
          },
        },
      },
    });

    const sourceBreakdown: VisibilityCitationSourceBreakdown = {
      OWNED: 0,
      COMPETITOR: 0,
      AUTHORITY: 0,
      SOCIAL: 0,
      ECOMMERCE: 0,
      OTHER: 0,
    };

    const domainAgg = new Map<
      string,
      {
        sourceKind: CitationSourceKind;
        citationCount: number;
        questionKeys: Set<string>;
        urls: Map<
          string,
          { url: string; title: string | null; count: number; questionKeys: Set<string> }
        >;
      }
    >();

    let filteredCitationsCount = 0;

    for (const row of rows) {
      if (row.url && isNoiseCitationUrl(row.url)) continue;
      const normalizedUrl = row.url ? normalizeCitationUrl(row.url) : row.url;
      if (normalizedUrl && isNoiseCitationUrl(normalizedUrl)) continue;
      const domain = normalizeVisibilityDomain(normalizedUrl || row.domain);
      if (!domain) continue;

      // Always reclassify dynamically against live BrandMarket + product-line owned/competitor domains (T3-21 / #435).
      const resolvedKind: CitationSourceKind = classifyCitationSource(normalizedUrl || domain, {
        ownedDomains,
        competitorDomains,
      });

      sourceBreakdown[resolvedKind] += 1;

      if (query.sourceKind && resolvedKind !== query.sourceKind) {
        continue;
      }

      filteredCitationsCount += 1;
      const promptKey = `p:${normalizePromptKey(row.observation.promptText)}`;
      const cleanedTitle = cleanCitationTitle(row.title);

      let bucket = domainAgg.get(domain);
      if (!bucket) {
        bucket = {
          sourceKind: resolvedKind,
          citationCount: 0,
          questionKeys: new Set<string>(),
          urls: new Map(),
        };
        domainAgg.set(domain, bucket);
      } else {
        bucket.sourceKind = higherPrioritySourceKind(bucket.sourceKind, resolvedKind);
      }

      bucket.citationCount += 1;
      bucket.questionKeys.add(promptKey);

      const urlEntry = bucket.urls.get(normalizedUrl);
      if (urlEntry) {
        urlEntry.count += 1;
        urlEntry.questionKeys.add(promptKey);
        if (!urlEntry.title && cleanedTitle) {
          urlEntry.title = cleanedTitle;
        }
      } else {
        bucket.urls.set(normalizedUrl, {
          url: normalizedUrl,
          title: cleanedTitle,
          count: 1,
          questionKeys: new Set([promptKey]),
        });
      }
    }

    const allItems: VisibilityCitationSummaryItem[] = [...domainAgg.entries()]
      .map(([domain, bucket]) => ({
        domain,
        sourceKind: bucket.sourceKind,
        citationCount: bucket.citationCount,
        questionCount: bucket.questionKeys.size,
        topUrls: [...bucket.urls.values()]
          .sort((a, b) => (b.count !== a.count ? b.count - a.count : a.url.localeCompare(b.url)))
          .slice(0, 10)
          .map((u) => ({
            url: u.url,
            title: u.title,
            count: u.count,
            questionCount: u.questionKeys.size,
          })),
      }))
      .sort((left, right) => {
        if (right.citationCount !== left.citationCount) {
          return right.citationCount - left.citationCount;
        }
        if (right.questionCount !== left.questionCount) {
          return right.questionCount - left.questionCount;
        }
        return left.domain.localeCompare(right.domain);
      });

    const start = (query.page - 1) * query.pageSize;
    const paged = allItems.slice(start, start + query.pageSize);

    return {
      page: query.page,
      pageSize: query.pageSize,
      total: allItems.length,
      totalCitations: filteredCitationsCount,
      sourceBreakdown,
      items: paged,
    };
  }

  async citations(
    brandId: string,
    query: VisibilityV2CitationQuery,
  ): Promise<VisibilityCitationListResponse> {
    return this.listCitations(brandId, query);
  }

  async opportunities(
    brandId: string,
    query: VisibilityV2OpportunitiesQuery,
  ): Promise<VisibilityOpportunitiesResponse> {
    this.assertFeatureEnabled();
    requireTenant();

    const { brand, market } = await this.brands.resolveBrandMarket(brandId, query.market);
    assertMarketEngine(query.engine, market.market);

    const scope = await this.resolveProductLineVisibilityScope(
      brand.id,
      market,
      query.productLineId,
    );
    const overviewCtx = buildSingleMarketOverviewContext({
      ...market,
      aliases: scope.aliases,
      competitors: scope.competitors,
    });
    const window = shanghaiWindowFromQuery({
      days: query.days,
      from: query.from,
      to: query.to,
    });

    const observations = await this.prisma.scoped.visibilityObservation.findMany({
      where: {
        brandId: brand.id,
        brandMarketId: market.id,
        status: 'SUCCESS',
        ...(query.productLineId ? { run: { productLineId: query.productLineId } } : {}),
        ...(query.engine ? { engine: query.engine } : {}),
        OR: [
          { checkedAt: { gte: window.startUtc, lte: window.endUtc } },
          { checkedAt: null, createdAt: { gte: window.startUtc, lte: window.endUtc } },
        ],
      },
      orderBy: [{ checkedAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        brandMarketId: true,
        promptText: true,
        answerText: true,
        engine: true,
        brandMentioned: true,
        competitorHits: true,
        fanOutQueries: true,
        checkedAt: true,
        createdAt: true,
      },
    });

    const gapMap = new Map<
      string,
      {
        promptText: string;
        competitors: Set<string>;
        engines: Set<VisibilityEngineKey>;
        observationCount: number;
        latestCheckedAtMs: number;
      }
    >();

    const fanOutMap = new Map<
      string,
      {
        query: string;
        frequency: number;
        mentionedCount: number;
        sourcePrompts: Set<string>;
        engines: Set<VisibilityEngineKey>;
      }
    >();

    for (const obs of observations) {
      const cleanedPrompt = obs.promptText.replace(/\s+/g, ' ').trim();
      const engineKey = isVisibilityEngine(obs.engine) ? obs.engine : null;
      const obsTimeMs = (obs.checkedAt ?? obs.createdAt).getTime();
      const profCtx =
        overviewCtx.profilesById.get(obs.brandMarketId) ?? overviewCtx.fallbackProfileForMetrics;
      const effectiveBrandMentioned = isEffectiveBrandMention(obs, {
        brandName: profCtx.brandName,
        brandAliases: profCtx.brandAliases,
        competitorNames: (profCtx.competitors ?? []).map((c) => c.name),
      });

      if (!effectiveBrandMentioned && cleanedPrompt) {
        const hits = parseStoredCompetitorHits(obs.competitorHits);
        const mentionedComps = hits.filter((h) => h.mentioned).map((h) => h.name);
        if (mentionedComps.length > 0) {
          const promptKey = normalizePromptKey(cleanedPrompt);
          if (promptKey) {
            let bucket = gapMap.get(promptKey);
            if (!bucket) {
              bucket = {
                promptText: cleanedPrompt,
                competitors: new Set<string>(),
                engines: new Set<VisibilityEngineKey>(),
                observationCount: 0,
                latestCheckedAtMs: obsTimeMs,
              };
              gapMap.set(promptKey, bucket);
            } else if (obsTimeMs > bucket.latestCheckedAtMs) {
              bucket.latestCheckedAtMs = obsTimeMs;
            }
            for (const comp of mentionedComps) {
              bucket.competitors.add(comp);
            }
            if (engineKey) {
              bucket.engines.add(engineKey);
            }
            bucket.observationCount += 1;
          }
        }
      }

      // Always normalize & deduplicate fanOutQueries on read (F10 Fix 1).
      const normalizedQueries = normalizeFanOutQueries(obs.fanOutQueries ?? [], obs.promptText);
      for (const cleanedQuery of normalizedQueries) {
        const qKey = cleanedQuery.toLowerCase();

        let bucket = fanOutMap.get(qKey);
        if (!bucket) {
          bucket = {
            query: cleanedQuery,
            frequency: 0,
            mentionedCount: 0,
            sourcePrompts: new Set<string>(),
            engines: new Set<VisibilityEngineKey>(),
          };
          fanOutMap.set(qKey, bucket);
        }
        bucket.frequency += 1;
        if (effectiveBrandMentioned) {
          bucket.mentionedCount += 1;
        }
        if (cleanedPrompt && bucket.sourcePrompts.size < 3) {
          bucket.sourcePrompts.add(cleanedPrompt);
        }
        if (engineKey) {
          bucket.engines.add(engineKey);
        }
      }
    }

    const gaps: VisibilityOpportunityGapItem[] = [...gapMap.values()]
      .map((bucket) => ({
        promptText: bucket.promptText,
        questionId: null,
        competitors: [...bucket.competitors],
        engines: [...bucket.engines],
        observationCount: bucket.observationCount,
        latestCheckedAt: new Date(bucket.latestCheckedAtMs).toISOString(),
      }))
      .sort((left, right) => {
        if (right.competitors.length !== left.competitors.length) {
          return right.competitors.length - left.competitors.length;
        }
        if (right.observationCount !== left.observationCount) {
          return right.observationCount - left.observationCount;
        }
        return left.promptText.localeCompare(right.promptText, 'zh-CN');
      })
      .slice(0, query.limit);

    const fanOutQueries: VisibilityFanOutItem[] = [...fanOutMap.values()]
      .map((bucket) => ({
        query: bucket.query,
        frequency: bucket.frequency,
        sourcePrompts: [...bucket.sourcePrompts],
        engines: [...bucket.engines],
        brandMentionedPct: computeVisibilityPct(bucket.mentionedCount, bucket.frequency),
      }))
      .sort((left, right) => {
        if (right.frequency !== left.frequency) {
          return right.frequency - left.frequency;
        }
        return left.query.localeCompare(right.query, 'zh-CN');
      })
      .slice(0, query.limit);

    return { gaps, fanOutQueries };
  }
}
