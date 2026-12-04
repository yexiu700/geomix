import { Inject, Injectable, Optional } from '@nestjs/common';
import {
  API_ERROR,
  AUTH_ERROR,
  FAKE_MARK,
  VISIBILITY_ENGINE_LABELS,
  classifyCitationSource,
  cleanCitationTitle,
  cleanShoppingCardTitle,
  computeVisibilityPct,
  extractGoogleShoppingCardInfo,
  filterRelevantFanOutQueries,
  isEngineAllowedForMarket,
  isNoAiOverviewObservation,
  isNoiseCitationUrl,
  isSimulatedCollectorKind,
  isVisibilityEngine,
  normalizeCitationUrl,
  normalizeGroupedVisibilityDomain,
  normalizeShoppingTitleKey,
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
  type VisibilityShoppingExposureItem,
  type VisibilityShoppingExposureSummary,
  type VisibilityV2CitationQuery,
  type VisibilityV2OpportunitiesQuery,
  type VisibilityV2OverviewQuery,
} from '@geomix/shared';
import { BrandsService } from '../brands/brands.service';
import { ApiError } from '../common/api-error';
import { PrismaService } from '../prisma/prisma.service';
import { currentTenantId } from '../tenant/tenant-context';
import { readShoppingCardsFromRawMeta } from './visibility-raw-meta';
import {
  VISIBILITY_CONFIG,
  readVisibilityConfig,
  type VisibilityConfig,
} from './visibility.config';
import {
  buildDailyTrend,
  buildEngineBreakdown,
  buildProductLineBreakdown,
  collectAllMarketCompetitorDomains,
  computeOverviewMetricsAndGroups,
  higherPrioritySourceKind,
  isEffectiveBrandMention,
  marketTimeWindowFromQuery,
  mergeAllProductLinesBrandAliases,
  mergeProductLineBrandAliases,
  mergeVisibilityCompetitorsForAllLines,
  parseStoredCompetitorHits,
  resolveEffectiveVisibilityCompetitors,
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
    allCompetitorDomains: string[];
    aliases: string[];
    productLines: ProductLineVisibilityContext[];
  }> {
    const delegate = this.prisma.scoped.brandProductLine;
    const allLines: ProductLineVisibilityContext[] =
      typeof delegate?.findMany === 'function'
        ? await delegate.findMany({
            where: { brandId },
            orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
            select: { id: true, name: true, localNamesJson: true, competitorsJson: true },
          })
        : [];
    const allCompetitorDomains = collectAllMarketCompetitorDomains(
      market.competitors,
      allLines,
      market.market,
    );

    if (productLineId) {
      const matchedFromAll = allLines.find((line) => line.id === productLineId) ?? null;
      const productLine: ProductLineVisibilityContext | null =
        matchedFromAll ??
        (typeof delegate?.findFirst === 'function'
          ? ((await delegate.findFirst({
              where: { id: productLineId, brandId },
              select: { id: true, name: true, localNamesJson: true, competitorsJson: true },
            })) ?? null)
          : null);
      const effectiveLines = productLine && !matchedFromAll ? [...allLines, productLine] : allLines;
      return {
        competitors: resolveEffectiveVisibilityCompetitors(
          market.competitors,
          productLine,
          market.market,
        ),
        allCompetitorDomains: collectAllMarketCompetitorDomains(
          market.competitors,
          effectiveLines,
          market.market,
        ),
        aliases: mergeProductLineBrandAliases(market.aliases ?? [], productLine, market.market),
        productLines: productLine ? [productLine] : [],
      };
    }

    return {
      competitors: mergeVisibilityCompetitorsForAllLines(
        market.competitors,
        allLines,
        market.market,
      ),
      allCompetitorDomains,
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
    const window = marketTimeWindowFromQuery({
      days: query.days,
      from: query.from,
      to: query.to,
      market: market.market,
    });

    const [observations, failedRows] = await Promise.all([
      this.prisma.scoped.visibilityObservation.findMany({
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
      }),
      this.prisma.scoped.visibilityObservation.findMany({
        where: {
          brandId: brand.id,
          brandMarketId: market.id,
          status: 'FAILED',
          ...(query.productLineId ? { run: { productLineId: query.productLineId } } : {}),
          ...(query.engine ? { engine: query.engine } : {}),
          OR: [
            { checkedAt: { gte: window.startUtc, lte: window.endUtc } },
            { checkedAt: null, createdAt: { gte: window.startUtc, lte: window.endUtc } },
          ],
        },
        select: { engine: true },
      }),
    ]);

    const failedByEngine = new Map<VisibilityEngineKey, number>();
    for (const row of failedRows) {
      if (!isVisibilityEngine(row.engine)) continue;
      failedByEngine.set(row.engine, (failedByEngine.get(row.engine) ?? 0) + 1);
    }

    const { metrics, brandGroups } = computeOverviewMetricsAndGroups(observations, overviewCtx);
    const simulatedChecks = observations.filter(
      (obs) =>
        isSimulatedCollectorKind(obs.collectorKind) ||
        Boolean(obs.answerText?.trimStart().startsWith(FAKE_MARK)),
    ).length;
    metrics.simulatedChecks = simulatedChecks;
    metrics.hasSimulatedObservations = simulatedChecks > 0;
    const trend = buildDailyTrend(observations, window.keys, overviewCtx, query.engine, {
      market: market.market,
    });
    const byEngine = buildEngineBreakdown(observations, overviewCtx, failedByEngine);
    const byProductLine =
      !query.productLineId && scope.productLines.length > 0
        ? buildProductLineBreakdown(observations, scope.productLines, market.market, {
            localBrandName: market.localBrandName,
            aliases: market.aliases ?? [],
            competitors: market.competitors,
            ownedDomains,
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
      trendTimezone: window.timezone,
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
    const competitorDomains = scope.allCompetitorDomains;

    const window = marketTimeWindowFromQuery({
      days: query.days,
      from: query.from,
      to: query.to,
      market: market.market,
    });

    const observationWhere = {
      brandId: brand.id,
      brandMarketId: market.id,
      status: 'SUCCESS' as const,
      ...(query.productLineId ? { run: { productLineId: query.productLineId } } : {}),
      ...(query.engine ? { engine: query.engine } : {}),
      OR: [
        { checkedAt: { gte: window.startUtc, lte: window.endUtc } },
        { checkedAt: null, createdAt: { gte: window.startUtc, lte: window.endUtc } },
      ],
    };

    const obsDelegate = this.prisma.scoped.visibilityObservation;
    const [rows, observationRows] = await Promise.all([
      this.prisma.scoped.visibilityCitation.findMany({
        where: {
          observation: observationWhere,
        },
        include: {
          observation: {
            select: {
              id: true,
              promptText: true,
            },
          },
        },
      }),
      typeof obsDelegate?.findMany === 'function'
        ? obsDelegate
            .findMany({
              where: observationWhere,
              select: {
                id: true,
                promptText: true,
                rawMetaJson: true,
              },
            })
            .catch(() => [])
        : Promise.resolve([]),
    ]);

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

    const obsShopping = new Map<
      string,
      {
        promptKey: string;
        cards: Map<
          string,
          {
            productKey: string;
            productId: string | null;
            title: string | null;
            query: string | null;
            url: string;
            rawAppearances: number;
          }
        >;
      }
    >();

    const recordShoppingCard = (
      observationId: string,
      promptText: string,
      card: {
        productKey: string;
        productId: string | null;
        title: string | null;
        query: string | null;
        url: string;
        rawAppearances: number;
      },
      mode: 'increment' | 'mergeMax',
    ) => {
      const promptKey = `p:${normalizePromptKey(promptText)}`;
      let obsBucket = obsShopping.get(observationId);
      if (!obsBucket) {
        obsBucket = { promptKey, cards: new Map() };
        obsShopping.set(observationId, obsBucket);
      }
      const existing = obsBucket.cards.get(card.productKey);
      if (existing) {
        existing.rawAppearances =
          mode === 'increment'
            ? existing.rawAppearances + card.rawAppearances
            : Math.max(existing.rawAppearances, card.rawAppearances);
        if (!existing.title && card.title) existing.title = card.title;
        if (!existing.query && card.query) existing.query = card.query;
        if (!existing.productId && card.productId) existing.productId = card.productId;
      } else {
        obsBucket.cards.set(card.productKey, { ...card });
      }
    };

    let filteredCitationsCount = 0;

    for (const row of rows) {
      if (row.url) {
        const shopInfo = extractGoogleShoppingCardInfo(row.url);
        if (shopInfo) {
          recordShoppingCard(
            row.observation.id,
            row.observation.promptText,
            {
              productKey: shopInfo.productKey,
              productId: shopInfo.productId,
              title: cleanShoppingCardTitle(row.title) ?? cleanCitationTitle(row.title),
              query: shopInfo.query,
              url: shopInfo.url,
              rawAppearances: 1,
            },
            'increment',
          );
          continue;
        }
      }
      if (row.url && isNoiseCitationUrl(row.url)) continue;
      const normalizedUrl = row.url ? normalizeCitationUrl(row.url) : row.url;
      if (normalizedUrl && isNoiseCitationUrl(normalizedUrl)) continue;
      const domain = normalizeGroupedVisibilityDomain(normalizedUrl || row.domain);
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

    for (const obs of observationRows) {
      const cards = readShoppingCardsFromRawMeta(obs.rawMetaJson);
      if (cards.length === 0) continue;
      for (const card of cards) {
        recordShoppingCard(obs.id, obs.promptText ?? '', card, 'mergeMax');
      }
    }

    const shoppingExposure = aggregateShoppingExposure(obsShopping);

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
      ...(shoppingExposure.uniqueProducts > 0 ? { shoppingExposure } : {}),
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
    const window = marketTimeWindowFromQuery({
      days: query.days,
      from: query.from,
      to: query.to,
      market: market.market,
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
        rawMetaJson: true,
        checkedAt: true,
        createdAt: true,
      },
    });

    const gapMap = new Map<
      string,
      {
        promptKey: string;
        promptText: string;
        competitors: Set<string>;
        engines: Set<VisibilityEngineKey>;
        observationCount: number;
        latestCheckedAtMs: number;
      }
    >();

    const promptStatsMap = new Map<
      string,
      {
        totalChecks: number;
        mentionedChecks: number;
        allObsIds: string[];
        unmentionedObsIds: string[];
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
      if (isNoAiOverviewObservation(obs)) continue;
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

      const promptKey = cleanedPrompt ? normalizePromptKey(cleanedPrompt) : '';
      if (promptKey) {
        let stats = promptStatsMap.get(promptKey);
        if (!stats) {
          stats = {
            totalChecks: 0,
            mentionedChecks: 0,
            allObsIds: [],
            unmentionedObsIds: [],
          };
          promptStatsMap.set(promptKey, stats);
        }
        stats.totalChecks += 1;
        if (effectiveBrandMentioned) {
          stats.mentionedChecks += 1;
        } else if (obs.id && stats.unmentionedObsIds.length < 20) {
          stats.unmentionedObsIds.push(obs.id);
        }
        if (obs.id && stats.allObsIds.length < 30) {
          stats.allObsIds.push(obs.id);
        }
      }

      if (!effectiveBrandMentioned && cleanedPrompt) {
        const hits = parseStoredCompetitorHits(obs.competitorHits);
        const mentionedComps = hits.filter((h) => h.mentioned).map((h) => h.name);
        if (mentionedComps.length > 0) {
          if (promptKey) {
            let bucket = gapMap.get(promptKey);
            if (!bucket) {
              bucket = {
                promptKey,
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

      // Always normalize, filter off-topic noise, & deduplicate fanOutQueries on read (F10 Fix 1 / #479).
      const normalizedQueries = filterRelevantFanOutQueries(
        obs.fanOutQueries ?? [],
        obs.promptText,
        {
          brandName: profCtx.brandName,
          brandAliases: profCtx.brandAliases,
          competitorNames: (profCtx.competitors ?? []).map((c) => c.name),
          category: brand.category,
        },
      );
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
      .map((bucket) => {
        const stats = promptStatsMap.get(bucket.promptKey);
        const observationIds = Array.from(
          new Set([...(stats?.unmentionedObsIds ?? []), ...(stats?.allObsIds ?? [])]),
        ).slice(0, 20);
        return {
          promptText: bucket.promptText,
          questionId: null,
          competitors: [...bucket.competitors],
          engines: [...bucket.engines],
          observationCount: bucket.observationCount,
          observationIds,
          mentionedChecks: stats?.mentionedChecks ?? 0,
          totalChecks: stats?.totalChecks ?? bucket.observationCount,
          latestCheckedAt: new Date(bucket.latestCheckedAtMs).toISOString(),
        };
      })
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

const GENERIC_SHOPPING_TITLE_RE = /^(?:google(?:\s+shopping)?|shopping|product|search)$/i;

function pickShoppingCardDisplayTitle(
  title: string | null,
  query: string | null,
  productId: string | null,
): string {
  const cleanedTitle = title?.trim() ?? '';
  if (cleanedTitle && !GENERIC_SHOPPING_TITLE_RE.test(cleanedTitle)) {
    return cleanedTitle;
  }
  if (query && query.trim()) {
    return query.trim();
  }
  if (productId) {
    return `Google Shopping #${productId}`;
  }
  return cleanedTitle || 'Google Shopping 商品';
}

function aggregateShoppingExposure(
  obsShopping: ReadonlyMap<
    string,
    {
      promptKey: string;
      cards: ReadonlyMap<
        string,
        {
          productKey: string;
          productId: string | null;
          title: string | null;
          query: string | null;
          url: string;
          rawAppearances: number;
        }
      >;
    }
  >,
): VisibilityShoppingExposureSummary {
  if (obsShopping.size === 0) {
    return {
      uniqueProducts: 0,
      dedupedExposures: 0,
      rawCardCount: 0,
      observationCount: 0,
      items: [],
    };
  }

  type ShoppingEntry = {
    productKey: string;
    productId: string | null;
    title: string | null;
    query: string | null;
    url: string;
    obsIds: Set<string>;
    rawAppearances: number;
    questionKeys: Set<string>;
  };

  let dedupedExposures = 0;
  let rawCardCount = 0;

  const productAgg = new Map<string, ShoppingEntry>();

  const pickPreferredTitle = (current: string | null, candidate: string | null): string | null => {
    const cleanedCandidate = cleanShoppingCardTitle(candidate);
    if (!cleanedCandidate) return current;
    if (!current || GENERIC_SHOPPING_TITLE_RE.test(current)) return cleanedCandidate;
    if (
      !GENERIC_SHOPPING_TITLE_RE.test(cleanedCandidate) &&
      cleanedCandidate.length < current.length
    ) {
      return cleanedCandidate;
    }
    return current;
  };

  // Pass 1：按精确 ID 前缀后的 productKey（区分 cid: / productid: 等）聚合同商品多观测出现（Issue #453）
  for (const [obsId, { promptKey, cards }] of obsShopping.entries()) {
    dedupedExposures += cards.size;
    for (const card of cards.values()) {
      rawCardCount += card.rawAppearances;
      const cleanedTitle = cleanShoppingCardTitle(card.title);
      const existing = productAgg.get(card.productKey);
      if (existing) {
        existing.obsIds.add(obsId);
        existing.rawAppearances += card.rawAppearances;
        existing.questionKeys.add(promptKey);
        existing.title = pickPreferredTitle(existing.title, cleanedTitle);
        if (!existing.query && card.query) existing.query = card.query;
        if (!existing.productId && card.productId) existing.productId = card.productId;
      } else {
        productAgg.set(card.productKey, {
          productKey: card.productKey,
          productId: card.productId,
          title: cleanedTitle,
          query: card.query,
          url: card.url,
          obsIds: new Set([obsId]),
          rawAppearances: card.rawAppearances,
          questionKeys: new Set([promptKey]),
        });
      }
    }
  }

  // Pass 2：不同 ID（如 cid: vs productid:）但清理后商品名标准化一致时合并为同一商品曝光（Issue #461）
  const mergedEntries: ShoppingEntry[] = [];
  const byTitleKey = new Map<string, ShoppingEntry>();

  for (const entry of productAgg.values()) {
    const cleanedTitle = cleanShoppingCardTitle(entry.title);
    const titleKey =
      cleanedTitle && !GENERIC_SHOPPING_TITLE_RE.test(cleanedTitle)
        ? normalizeShoppingTitleKey(cleanedTitle)
        : null;
    if (!titleKey) {
      mergedEntries.push({ ...entry, title: cleanedTitle });
      continue;
    }

    const existing = byTitleKey.get(titleKey);
    if (!existing) {
      const normalizedEntry: ShoppingEntry = { ...entry, title: cleanedTitle };
      byTitleKey.set(titleKey, normalizedEntry);
      mergedEntries.push(normalizedEntry);
      continue;
    }

    for (const obsId of entry.obsIds) existing.obsIds.add(obsId);
    for (const qKey of entry.questionKeys) existing.questionKeys.add(qKey);
    existing.rawAppearances += entry.rawAppearances;
    existing.title = pickPreferredTitle(existing.title, cleanedTitle);
    if (!existing.query && entry.query) existing.query = entry.query;
    if (
      entry.productKey.startsWith('productid:') &&
      !existing.productKey.startsWith('productid:')
    ) {
      existing.productKey = entry.productKey;
      existing.url = entry.url;
      if (entry.productId) existing.productId = entry.productId;
    } else if (!existing.productId && entry.productId) {
      existing.productId = entry.productId;
    }
  }

  const items: VisibilityShoppingExposureItem[] = mergedEntries
    .map((entry) => ({
      productKey: entry.productKey,
      productId: entry.productId,
      title: pickShoppingCardDisplayTitle(entry.title, entry.query, entry.productId),
      query: entry.query,
      url: entry.url,
      observationCount: entry.obsIds.size,
      rawAppearances: entry.rawAppearances,
      questionCount: entry.questionKeys.size,
    }))
    .sort((left, right) => {
      if (right.observationCount !== left.observationCount) {
        return right.observationCount - left.observationCount;
      }
      if (right.rawAppearances !== left.rawAppearances) {
        return right.rawAppearances - left.rawAppearances;
      }
      return left.productKey.localeCompare(right.productKey);
    })
    .slice(0, 20);

  const recomputedDedupedExposures = mergedEntries.reduce(
    (sum, entry) => sum + entry.obsIds.size,
    0,
  );

  return {
    uniqueProducts: mergedEntries.length,
    dedupedExposures: Math.min(dedupedExposures, recomputedDedupedExposures),
    rawCardCount,
    observationCount: obsShopping.size,
    items,
  };
}
