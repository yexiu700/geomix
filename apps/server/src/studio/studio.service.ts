import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  API_ERROR,
  AUTH_ERROR,
  BILLING_ERROR,
  BRAND_MEDIA_WRITING_MIN_SCORE,
  GEO_BRIEF_SOURCES,
  buildArticleSeoMetadata,
  decodeBasicHtmlEntities,
  defaultTargetFormatForMarket,
  evaluateGeoArticle,
  filterRelevantFanOutQueries,
  isMediaShotType,
  markdownToSanitizedHtml,
  normalizeLatinFullwidthPunctuation,
  normalizeMediaTags,
  readProductLineMarketCompetitors,
  replaceComplianceInTextSegments,
  resolveEffectiveCategory,
  resolveEffectiveLocale,
  resolveProductLineLocalName,
  sanitizeRichArticleHtml,
  slugifyAtWordBoundary,
  stripHtmlToText,
  targetFormatsForMarket,
  wholeWordPattern,
  type BrandFactSlot,
  type GeoArticleListQuery,
  type GeoArticleListResponse,
  type GeoArticleRecord,
  type GeoArticleStreamInput,
  type GeoArticleUpdateInput,
  type GeoBatchCreateInput,
  type GeoBatchJobListResponse,
  type GeoBatchJobRecord,
  type GeoBatchListQuery,
  type GeoBriefSource,
  type GeoComplianceFlag,
  type GeoHumanizeArticleResponse,
  type GeoMarket,
  type GeoOutlineHeading,
  type GeoRecipe,
  type GeoRewriteSectionInput,
  type GeoRewriteSectionResponse,
  type GeoTargetFormat,
  type ParsedGeoHumanizeArticleInput,
  type PromptPreferenceInput,
  type PromptPreferenceRecord,
  type SupportedLocale,
} from '@geomix/shared';
import type { RetrievedBrandFactSnippet } from '../brands/brand-fact-index.runner';
import {
  BrandMediaService,
  MEDIA_EXPORT_URL_TTL_SECONDS,
  normalizeBrandMediaUrlsInHtml,
  normalizeBrandMediaUrlsInMarkdown,
} from '../brands/brand-media.service';
import { BrandMediaTagRunner } from '../brands/brand-media-tag.runner';
import { BrandsService } from '../brands/brands.service';
import { BillingService, type ReservationView } from '../billing/billing.service';
import { isUniqueViolation } from '../billing/billing.sql';
import { QuotaService } from '../billing/quota.service';
import { ApiError } from '../common/api-error';
import {
  FreeActionRateLimiter,
  readArticleHumanizeRateLimit,
  readRewriteSectionRateLimit,
} from '../common/free-action-rate-limiter';
import { ComplianceService } from '../infra/compliance';
import { ProviderError, PROVIDER_KIND } from '../infra/provider-error';
import { PrismaService } from '../prisma/prisma.service';
import { currentTenantId } from '../tenant/tenant-context';
import { GEO_BATCH_ENQUEUER, type GeoBatchEnqueuer } from './geo-batch.runner';
import {
  StudioGenerationService,
  type StudioBrandContext,
  type StudioBrandMediaAssetContext,
  type StudioMarketContext,
  type StudioProductLineContext,
} from './studio-generation.service';
import {
  deriveGeoArticleId,
  deriveGeoBatchJobId,
  extractCompetitorNames,
  normalizeComplianceFlags,
  normalizeOutlineJson,
  presentGeoArticle,
  presentGeoBatchJob,
  presentPromptPreference,
  resolveStudioTargetLocale,
  type GeoArticleRowWithMarket,
} from './studio.mapper';

export type StudioAuthContext = {
  tenantId: string;
  userId: string;
};

export type SseRequestLike = {
  on(event: 'aborted', listener: () => void): void;
  off?(event: 'aborted', listener: () => void): void;
  removeListener?(event: 'aborted', listener: () => void): void;
};

export type SseResponseLike = {
  writableEnded?: boolean;
  headersSent?: boolean;
  status(code: number): unknown;
  setHeader(name: string, value: string): void;
  flushHeaders?(): void;
  write(chunk: string): boolean;
  end(): void;
  on(event: 'close', listener: () => void): void;
  off?(event: 'close', listener: () => void): void;
  removeListener?(event: 'close', listener: () => void): void;
};

export type PreparedStudioStream =
  | {
      kind: 'replay';
      article: GeoArticleRecord;
      unitPrice: number;
      billingMode: 'SHADOW' | 'STRICT';
      market: GeoMarket;
      recipe: GeoRecipe;
      targetFormat: GeoTargetFormat;
      productLineId: string | null;
      matchedFactIds: string[];
    }
  | {
      kind: 'generate';
      tenantId: string;
      articleId: string;
      brand: StudioBrandContext;
      market: StudioMarketContext;
      productLineId: string | null;
      productLine: StudioProductLineContext | null;
      scopedProductLineNames?: string[];
      briefId: string | null;
      markedBriefWriting: boolean;
      recipe: GeoRecipe;
      targetFormat: GeoTargetFormat;
      targetLocale: SupportedLocale;
      targetPrompt: string;
      title?: string;
      outlineH2: GeoOutlineHeading[];
      targetFanOuts: string[];
      factSnippets: RetrievedBrandFactSnippet[];
      matchedFactIds: string[];
      brandMediaAssets?: StudioBrandMediaAssetContext[];
      customToneNote: string | null;
      customForbiddenWords: string[];
      recipeOverride: string | null;
      sourceCitationUrl?: string;
      pastedReferenceText?: string;
      briefSourceType?: GeoBriefSource;
      briefDiagnosisSummary?: string | null;
      briefCompetitorFocus?: string[];
      briefMissingFactHints?: string[];
      wordCountTarget?: number;
      unitPrice: number;
      reservation: ReservationView;
    };

@Injectable()
export class StudioService {
  private readonly logger = new Logger(StudioService.name);
  private readonly inFlightStreams = new Set<string>();

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(BrandsService) private readonly brands: BrandsService,
    @Inject(BillingService) private readonly billing: BillingService,
    @Inject(QuotaService) private readonly quota: QuotaService,
    @Inject(ComplianceService) private readonly compliance: ComplianceService,
    @Inject(FreeActionRateLimiter) private readonly rateLimiter: FreeActionRateLimiter,
    @Inject(StudioGenerationService) private readonly generation: StudioGenerationService,
    @Optional()
    @Inject(GEO_BATCH_ENQUEUER)
    private readonly batchEnqueuer?: GeoBatchEnqueuer,
    @Optional()
    @Inject(BrandMediaTagRunner)
    private readonly mediaTagRunner?: BrandMediaTagRunner,
    @Optional()
    @Inject(BrandMediaService)
    private readonly brandMedia?: BrandMediaService,
  ) {}

  private presentSignedGeoArticle(
    row: GeoArticleRowWithMarket & { tenantId?: string },
    fallbackMarket?: GeoMarket,
    tenantIdOverride?: string,
  ): GeoArticleRecord {
    const presented = presentGeoArticle(row, fallbackMarket);
    const tenantId = tenantIdOverride ?? row.tenantId ?? currentTenantId();
    if (!tenantId || !this.brandMedia) {
      return presented;
    }
    const nowMs = Date.now();
    return {
      ...presented,
      contentMarkdown: this.brandMedia.signMarkdownMediaUrls(
        presented.contentMarkdown,
        tenantId,
        presented.brandId,
        nowMs,
        MEDIA_EXPORT_URL_TTL_SECONDS,
      ),
      contentHtml: this.brandMedia.signHtmlMediaUrls(
        presented.contentHtml,
        tenantId,
        presented.brandId,
        nowMs,
        MEDIA_EXPORT_URL_TTL_SECONDS,
      ),
    };
  }

  async listArticles(brandId: string, query: GeoArticleListQuery): Promise<GeoArticleListResponse> {
    const resolved = await this.brands.resolveBrandMarket(brandId, query.market);
    const statusFilter: Prisma.GeoArticleWhereInput = query.status
      ? { status: query.status }
      : query.publishFilter === 'UNPUBLISHED'
        ? { status: { not: 'PUBLISHED' } }
        : query.publishFilter === 'PUBLISHED'
          ? { status: 'PUBLISHED' }
          : {};
    const where: Prisma.GeoArticleWhereInput = {
      brandId: resolved.brand.id,
      brandMarketId: resolved.market.id,
      ...(query.productLineId ? { productLineId: query.productLineId } : {}),
      ...statusFilter,
      ...(query.publishFilter === 'CRAWL_ALERT'
        ? { publishRecords: { some: { crawlStatus: { in: ['BLOCKED', 'FAILED'] } } } }
        : {}),
      ...(query.tag ? { tags: { has: query.tag } } : {}),
      ...(query.briefId ? { briefId: query.briefId } : {}),
      ...(query.batchJobId ? { batchJobId: query.batchJobId } : {}),
      ...(query.keyword
        ? {
            OR: [
              { title: { contains: query.keyword, mode: 'insensitive' } },
              { targetPrompt: { contains: query.keyword, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const skip = (query.page - 1) * query.pageSize;
    const [rows, total] = await Promise.all([
      this.prisma.scoped.geoArticle.findMany({
        where,
        include: {
          publishRecords: {
            select: { crawlStatus: true },
          },
        },
        orderBy: [{ createdAt: 'desc' }],
        skip,
        take: query.pageSize,
      }),
      this.prisma.scoped.geoArticle.count({ where }),
    ]);

    return {
      items: rows.map((row) => this.presentSignedGeoArticle(row, resolved.market.market)),
      total,
    };
  }

  async getArticle(articleId: string): Promise<GeoArticleRecord> {
    const row = await this.prisma.scoped.geoArticle.findFirst({
      where: { id: articleId },
      include: { brandMarket: { select: { market: true } } },
    });
    if (!row) {
      throw new ApiError(404, AUTH_ERROR.NOT_FOUND, '文章不存在');
    }
    return this.presentSignedGeoArticle(row);
  }

  async updateArticle(
    articleId: string,
    input: GeoArticleUpdateInput,
    auth: StudioAuthContext,
  ): Promise<GeoArticleRecord> {
    const existing = await this.prisma.scoped.geoArticle.findFirst({
      where: { id: articleId },
      include: {
        productLine: true,
        brand: { select: { id: true, name: true, category: true } },
        brandMarket: {
          select: {
            id: true,
            market: true,
            locale: true,
            localBrandName: true,
            localCategory: true,
            ownedDomains: true,
          },
        },
        brief: { select: { targetFanOuts: true, matchedFactIds: true } },
      },
    });
    if (!existing) {
      throw new ApiError(404, AUTH_ERROR.NOT_FOUND, '文章不存在');
    }

    const market = existing.brandMarket.market as GeoMarket;
    const pref = await this.prisma.scoped.promptPreference.findFirst({
      where: { tenantId: auth.tenantId },
    });
    const customForbiddenWords = pref?.customForbiddenWords ?? [];

    const sanitizedHtmlInput =
      input.contentHtml !== undefined ? sanitizeRichArticleHtml(input.contentHtml) : null;
    const imgAltTexts = sanitizedHtmlInput
      ? extractSanitizedImgAltTexts(sanitizedHtmlInput.contentHtml)
      : [];

    const checkParts = [
      input.title ?? '',
      input.seoTitle ?? '',
      input.metaDescription ?? '',
      input.contentMarkdown ?? '',
      sanitizedHtmlInput?.contentText ?? '',
      ...imgAltTexts,
    ].filter((s) => s.length > 0);
    if (checkParts.length > 0) {
      await this.compliance.assertAllowed({
        text: checkParts.join('\n'),
        action: 'geo_article_update',
        market,
        customForbiddenWords,
        tenantId: auth.tenantId,
        userId: auth.userId,
      });
    }

    const effectiveLocale = resolveEffectiveLocale(
      existing.targetLocale ?? existing.brandMarket.locale,
      market,
    );

    const data: Prisma.GeoArticleUpdateInput = {};
    let nextTitle = existing.title;
    let nextMarkdown = existing.contentMarkdown;
    let nextFlags = normalizeComplianceFlags(existing.complianceFlags);
    let nextSeoTitle = (existing as { seoTitle?: string | null }).seoTitle ?? null;
    let nextMetaDescription =
      (existing as { metaDescription?: string | null }).metaDescription ?? null;
    let nextSlug = (existing as { slug?: string | null }).slug ?? null;

    if (input.title !== undefined) {
      const titleScan = this.compliance.scan(input.title, { market, customForbiddenWords });
      nextTitle = normalizeLatinFullwidthPunctuation(
        titleScan.text.trim() || input.title.trim(),
        effectiveLocale,
      );
      data.title = nextTitle;
    }

    if (input.seoTitle !== undefined) {
      if (input.seoTitle === null || !input.seoTitle.trim()) {
        nextSeoTitle = null;
        data.seoTitle = null;
      } else {
        const seoScan = this.compliance.scan(input.seoTitle, { market, customForbiddenWords });
        nextSeoTitle = normalizeLatinFullwidthPunctuation(
          seoScan.text.trim() || input.seoTitle.trim(),
          effectiveLocale,
        ).slice(0, 120);
        data.seoTitle = nextSeoTitle;
      }
    }

    if (input.metaDescription !== undefined) {
      if (input.metaDescription === null || !input.metaDescription.trim()) {
        nextMetaDescription = null;
        data.metaDescription = null;
      } else {
        const metaScan = this.compliance.scan(input.metaDescription, {
          market,
          customForbiddenWords,
        });
        nextMetaDescription = normalizeLatinFullwidthPunctuation(
          metaScan.text.trim() || input.metaDescription.trim(),
          effectiveLocale,
        ).slice(0, 320);
        data.metaDescription = nextMetaDescription;
      }
    }

    if (input.slug !== undefined) {
      nextSlug =
        input.slug === null || !input.slug.trim() ? null : slugifyAtWordBoundary(input.slug, 56);
      data.slug = nextSlug;
    }

    if (input.outlineJson !== undefined) {
      data.outlineJson = input.outlineJson as unknown as Prisma.InputJsonValue;
    }
    if (input.tags !== undefined) {
      data.tags = [...new Set(input.tags.map((t) => t.trim()).filter(Boolean))];
    }
    if (input.status !== undefined) {
      data.status = input.status;
    }

    let shouldRecomputeEval = false;
    if (input.contentMarkdown !== undefined) {
      const normalizedInputMd = normalizeBrandMediaUrlsInMarkdown(
        input.contentMarkdown,
        existing.brandId,
      );
      const bodyScan = this.compliance.scan(normalizedInputMd, {
        market,
        customForbiddenWords,
      });
      nextMarkdown = normalizeLatinFullwidthPunctuation(bodyScan.text, effectiveLocale);
      nextFlags = bodyScan.geoFlags;
      data.contentMarkdown = nextMarkdown;
      data.contentHtml = markdownToSanitizedHtml(nextMarkdown);
      data.complianceFlags = nextFlags as unknown as Prisma.InputJsonValue;
      shouldRecomputeEval = true;
    } else if (sanitizedHtmlInput !== null) {
      const normalizedHtml = normalizeBrandMediaUrlsInHtml(
        sanitizedHtmlInput.contentHtml,
        existing.brandId,
      );
      const rewritten = this.scanAndRewriteSanitizedHtml(normalizedHtml, {
        market,
        customForbiddenWords,
      });
      nextFlags = rewritten.complianceFlags;
      data.contentHtml = rewritten.contentHtml;
      data.complianceFlags = nextFlags as unknown as Prisma.InputJsonValue;
      shouldRecomputeEval = true;
    }

    if (
      input.title !== undefined ||
      input.metaDescription !== undefined ||
      input.slug !== undefined
    ) {
      shouldRecomputeEval = true;
    }

    if (shouldRecomputeEval) {
      const existingProductLineId = existing.productLineId ?? null;
      const rawBrandFacts = await this.prisma.scoped.brandFact.findMany({
        where: existingProductLineId
          ? {
              brandId: existing.brandId,
              OR: [{ productLineId: null }, { productLineId: existingProductLineId }],
            }
          : { brandId: existing.brandId },
        select: { id: true, title: true, content: true, productLineId: true },
      });
      const brandFacts = existingProductLineId
        ? rawBrandFacts.filter(
            (f) => f.productLineId == null || f.productLineId === existingProductLineId,
          )
        : rawBrandFacts;
      const existingProductLine =
        (existing as { productLine?: StudioProductLineContext | null }).productLine ?? null;
      const effectiveCategory = resolveEffectiveCategory(
        existing.brand,
        { market, localCategory: existing.brandMarket.localCategory },
        existingProductLine,
      );
      const resolvedLineName =
        resolveProductLineLocalName(existingProductLine, market) ||
        existingProductLine?.name ||
        null;
      const filteredFanOuts = filterRelevantFanOutQueries(
        existing.brief?.targetFanOuts ?? [],
        existing.targetPrompt,
        {
          brandName: existing.brandMarket.localBrandName,
          category: effectiveCategory,
        },
      );
      if (
        (nextSeoTitle === null && input.seoTitle === undefined) ||
        (nextMetaDescription === null && input.metaDescription === undefined) ||
        (nextSlug === null && input.slug === undefined)
      ) {
        const autoSeo = buildArticleSeoMetadata({
          market,
          locale: effectiveLocale,
          brandName: existing.brandMarket.localBrandName,
          title: nextTitle,
          targetPrompt: existing.targetPrompt,
          contentMarkdown: nextMarkdown,
        });
        if (nextSeoTitle === null && input.seoTitle === undefined) {
          nextSeoTitle = autoSeo.seoTitle;
          data.seoTitle = nextSeoTitle;
        }
        if (nextMetaDescription === null && input.metaDescription === undefined) {
          nextMetaDescription = autoSeo.metaDescription;
          data.metaDescription = nextMetaDescription;
        }
        if (nextSlug === null && input.slug === undefined) {
          nextSlug = autoSeo.slug;
          data.slug = nextSlug;
        }
      }
      const evaluation = evaluateGeoArticle({
        market,
        locale: effectiveLocale,
        localBrandName: existing.brandMarket.localBrandName,
        category: effectiveCategory,
        localCategory: effectiveCategory,
        productLineName: resolvedLineName,
        ownedDomains: existing.brandMarket.ownedDomains,
        title: nextTitle,
        targetPrompt: existing.targetPrompt,
        contentMarkdown: nextMarkdown,
        targetFanOuts: filteredFanOuts,
        matchedFactIds: existing.brief?.matchedFactIds.length
          ? existing.brief.matchedFactIds
          : brandFacts.map((f) => f.id),
        brandFactTexts: brandFacts.map((f) => f.content),
        brandFactTitles: brandFacts.map((f) => f.title),
        publishedAt: existing.createdAt,
        updatedAt: new Date(),
        slug: nextSlug,
        metaDescription: nextMetaDescription,
        complianceFlags: nextFlags,
      });
      data.geoScore = evaluation.geoScore;
      data.geoScoreDetail = evaluation.geoScoreDetail as unknown as Prisma.InputJsonValue;
      data.schemaJsonLd = evaluation.schemaJsonLd as unknown as Prisma.InputJsonValue;
      data.llmsTxtSnippet = evaluation.llmsTxtSnippet;
    }

    const updated = await this.prisma.scoped.geoArticle.update({
      where: { id: existing.id },
      data,
      include: { brandMarket: { select: { market: true } } },
    });

    const newlyEmbeddedMediaIds =
      input.contentMarkdown !== undefined
        ? diffNewlyEmbeddedBrandMediaIds(existing.contentMarkdown, nextMarkdown, existing.brandId)
        : [];
    const mediaIdsToIncrement = [
      ...new Set([...(input.usedMediaIds ?? []), ...newlyEmbeddedMediaIds]),
    ];

    if (mediaIdsToIncrement.length > 0) {
      await this.prisma.scoped.brandMediaAsset.updateMany({
        where: {
          brandId: existing.brandId,
          id: { in: mediaIdsToIncrement },
        },
        data: { usedCount: { increment: 1 } },
      });
    }

    return this.presentSignedGeoArticle(updated, undefined, auth.tenantId);
  }

  async deleteArticle(
    articleId: string,
  ): Promise<{ deleted: boolean; id: string; reopenedBriefId: string | null }> {
    return this.prisma.scoped.$transaction(async (tx) => {
      const existing = await tx.geoArticle.findFirst({
        where: { id: articleId },
        select: { id: true, briefId: true, status: true },
      });
      if (!existing) {
        throw new ApiError(404, AUTH_ERROR.NOT_FOUND, '文章不存在');
      }
      const deleted = await tx.geoArticle.deleteMany({
        where: { id: existing.id },
      });
      if (deleted.count === 0) {
        throw new ApiError(404, AUTH_ERROR.NOT_FOUND, '文章不存在');
      }

      let reopenedBriefId: string | null = null;
      if (existing.briefId) {
        const remainingCount = await tx.geoArticle.count({
          where: { briefId: existing.briefId },
        });
        if (remainingCount === 0) {
          const reopened = await tx.geoBrief.updateMany({
            where: {
              id: existing.briefId,
              status: { in: ['DONE', 'WRITING'] },
            },
            data: { status: 'OPEN' },
          });
          if (reopened.count > 0) {
            reopenedBriefId = existing.briefId;
          }
        }
      }

      return { deleted: true, id: existing.id, reopenedBriefId };
    });
  }

  /**
   * Phase 1（在写入任何 SSE 响应头之前完成所有校验、合规拦截、幂等探测与积分预扣）。
   * 任何异常都将经 ApiExceptionFilter 以标准 HTTP JSON 返回。
   */
  async prepareStreamArticle(
    brandId: string,
    input: GeoArticleStreamInput,
    idempotencyKey: string,
    auth: StudioAuthContext,
  ): Promise<PreparedStudioStream> {
    const resolved = await this.brands.resolveBrandMarket(brandId, input.market);
    const market = resolved.market.market;
    const targetFormat: GeoTargetFormat =
      input.targetFormat ?? defaultTargetFormatForMarket(market);
    if (!targetFormatsForMarket(market).includes(targetFormat)) {
      throw new ApiError(400, API_ERROR.BAD_REQUEST, '目标阵地形态与所选市场不匹配');
    }
    const targetLocale = resolveStudioTargetLocale({
      market,
      requestedLocale: input.targetLocale,
      brandMarketLocale: resolved.market.locale,
      supportedLocales: resolved.market.supportedLocales,
    });

    let brief: {
      id: string;
      status: string;
      productLineId?: string | null;
      sourceType?: string;
      diagnosisSummary?: string;
      competitorFocus?: string[];
      missingFactHints?: string[];
      suggestedTitle: string;
      outlineH2: Prisma.JsonValue;
      targetFanOuts: string[];
      sourceCitationUrl: string | null;
    } | null = null;
    if (input.briefId) {
      brief = await this.prisma.scoped.geoBrief.findFirst({
        where: {
          id: input.briefId,
          brandId: resolved.brand.id,
          brandMarketId: resolved.market.id,
        },
        select: {
          id: true,
          status: true,
          productLineId: true,
          sourceType: true,
          diagnosisSummary: true,
          competitorFocus: true,
          missingFactHints: true,
          suggestedTitle: true,
          outlineH2: true,
          targetFanOuts: true,
          sourceCitationUrl: true,
        },
      });
      if (!brief) {
        throw new ApiError(404, AUTH_ERROR.NOT_FOUND, '写作意见不存在或不属于当前品牌市场');
      }
    }

    let resolvedProductLine: (StudioProductLineContext & { id: string }) | null = null;
    if (typeof input.productLineId === 'string' && input.productLineId.trim().length > 0) {
      const foundLine = await this.prisma.scoped.brandProductLine.findFirst({
        where: { id: input.productLineId.trim(), brandId: resolved.brand.id },
        select: {
          id: true,
          name: true,
          localNamesJson: true,
          category: true,
          localCategoriesJson: true,
          competitorsJson: true,
        },
      });
      if (!foundLine) {
        throw new ApiError(404, AUTH_ERROR.NOT_FOUND, '产品线不存在或不属于当前品牌');
      }
      resolvedProductLine = foundLine;
    } else if (
      input.productLineId === undefined &&
      brief?.productLineId &&
      typeof this.prisma.scoped.brandProductLine?.findFirst === 'function'
    ) {
      const inheritedLine = await this.prisma.scoped.brandProductLine.findFirst({
        where: { id: brief.productLineId, brandId: resolved.brand.id },
        select: {
          id: true,
          name: true,
          localNamesJson: true,
          category: true,
          localCategoriesJson: true,
          competitorsJson: true,
        },
      });
      if (inheritedLine) {
        resolvedProductLine = inheritedLine;
      }
    }
    const effectiveProductLineId = resolvedProductLine?.id ?? null;

    const pref = await this.prisma.scoped.promptPreference.findFirst({
      where: { tenantId: auth.tenantId },
    });
    const customForbiddenWords = pref?.customForbiddenWords ?? [];
    const effectiveToneNote = input.customToneNote ?? pref?.customToneNote ?? null;

    const outlineH2: GeoOutlineHeading[] =
      input.outlineH2 && input.outlineH2.length > 0
        ? input.outlineH2.map((h) => ({
            heading: h.heading,
            intent: h.intent ?? '',
            ...(h.fanOutRef ? { fanOutRef: h.fanOutRef } : {}),
          }))
        : normalizeOutlineJson(brief?.outlineH2);
    const targetFanOuts =
      input.targetFanOuts && input.targetFanOuts.length > 0
        ? input.targetFanOuts
        : (brief?.targetFanOuts ?? []);

    // Prohibited content pre-check BEFORE reserving points (403/40302)
    await this.compliance.assertAllowed({
      text: [
        input.targetPrompt,
        input.title ?? '',
        effectiveToneNote ?? '',
        input.pastedReferenceText ?? '',
        ...outlineH2.map((h) => h.heading),
      ].join('\n'),
      action: 'geo_write_stream',
      market,
      customForbiddenWords,
      tenantId: auth.tenantId,
      userId: auth.userId,
    });

    const articleId = deriveGeoArticleId(auth.tenantId, idempotencyKey);
    const inFlightKey = `${auth.tenantId}::${articleId}`;
    if (this.inFlightStreams.has(inFlightKey)) {
      throw new ApiError(409, BILLING_ERROR.CONFLICT, '同幂等键写作流正在执行中，请勿重复提交');
    }

    const unitPrice = await this.billing.unitPrice('geo_write');

    // Idempotency replay check: if article already exists for this key, replay with 0 charge!
    const existing = await this.prisma.scoped.geoArticle.findFirst({
      where: { id: articleId },
      include: { brandMarket: { select: { market: true } } },
    });
    if (existing) {
      const existingLocale = resolveEffectiveLocale(
        existing.targetLocale ?? resolved.market.locale,
        market,
      );
      if (
        existing.brandId !== resolved.brand.id ||
        existing.brandMarketId !== resolved.market.id ||
        (existing.productLineId ?? null) !== effectiveProductLineId ||
        existing.recipe !== input.recipe ||
        existing.targetFormat !== targetFormat ||
        existing.targetPrompt !== input.targetPrompt ||
        existingLocale !== targetLocale
      ) {
        throw new ApiError(
          409,
          BILLING_ERROR.CONFLICT,
          '相同 Idempotency-Key 不能用于不同的写作参数',
        );
      }
      const replayBillingMode = await this.resolveReplayBillingMode(articleId);
      const presented = this.presentSignedGeoArticle(existing, market, auth.tenantId);
      return {
        kind: 'replay',
        article: presented,
        unitPrice,
        billingMode: replayBillingMode,
        market,
        recipe: presented.recipe,
        targetFormat: presented.targetFormat,
        productLineId: presented.productLineId ?? null,
        matchedFactIds: [],
      };
    }

    // Acquire concurrency lock before async fact retrieval & billing.reserve
    if (this.inFlightStreams.has(inFlightKey)) {
      throw new ApiError(409, BILLING_ERROR.CONFLICT, '同幂等键写作流正在执行中，请勿重复提交');
    }
    this.inFlightStreams.add(inFlightKey);

    try {
      const queryText = [input.targetPrompt, ...targetFanOuts].join(' ');
      let allowedProductLineIds: string[] | undefined;
      let scopedProductLineNames: string[] | undefined;
      if (
        !effectiveProductLineId &&
        typeof this.prisma.scoped.brandProductLine?.findMany === 'function'
      ) {
        const allProductLines = await this.prisma.scoped.brandProductLine.findMany({
          where: { brandId: resolved.brand.id },
          select: { id: true, name: true, localNamesJson: true },
        });
        if (allProductLines.length >= 2) {
          const probeText = [
            input.targetPrompt,
            input.title ?? brief?.suggestedTitle ?? '',
            ...outlineH2.map((h) => h.heading),
            ...targetFanOuts,
          ].join(' ');
          const matchedLines = detectMentionedProductLines(probeText, allProductLines, market);
          if (matchedLines.length >= 1 && matchedLines.length < allProductLines.length) {
            allowedProductLineIds = matchedLines.map((line) => line.id);
            scopedProductLineNames = matchedLines
              .map((line) => resolveProductLineLocalName(line, market) || line.name.trim())
              .filter((name) => name.length > 0);
          }
        }
      }
      const factSnippets = await this.generation.retrieveFacts(
        auth.tenantId,
        resolved.brand.id,
        queryText,
        effectiveProductLineId,
        allowedProductLineIds,
      );
      const matchedFactIds = [...new Set(factSnippets.map((f) => f.factId))];
      let brandMediaAssets: StudioBrandMediaAssetContext[] = [];
      if (this.mediaTagRunner) {
        const retrievedMedia = await this.mediaTagRunner
          .retrieveRelevantBrandMedia({
            tenantId: auth.tenantId,
            brandId: resolved.brand.id,
            query: queryText,
            productLineId: effectiveProductLineId,
            limit: 6,
            minScore: BRAND_MEDIA_WRITING_MIN_SCORE,
          })
          .catch(() => []);
        brandMediaAssets = retrievedMedia.map((m) => ({
          id: m.id,
          title: m.title,
          url: m.url,
          origin: m.origin,
          shotType: m.shotType,
          tags: m.tags,
          description: m.description,
        }));
      }
      if (
        brandMediaAssets.length === 0 &&
        !this.mediaTagRunner &&
        typeof this.prisma.scoped.brandMediaAsset?.findMany === 'function'
      ) {
        const rawMedia = await this.prisma.scoped.brandMediaAsset.findMany({
          where: {
            brandId: resolved.brand.id,
            ...(effectiveProductLineId
              ? { OR: [{ productLineId: effectiveProductLineId }, { productLineId: null }] }
              : {}),
          },
          select: {
            id: true,
            title: true,
            url: true,
            origin: true,
            shotType: true,
            tags: true,
            description: true,
          },
          orderBy: { createdAt: 'desc' },
          take: 8,
        });
        brandMediaAssets = rawMedia.map((m) => ({
          id: m.id,
          title: m.title,
          url: m.url,
          origin: m.origin,
          shotType: isMediaShotType(m.shotType) ? m.shotType : null,
          tags: normalizeMediaTags(m.tags),
          description: m.description ?? null,
        }));
      }

      const reservation = await this.billing.reserve({
        tenantId: auth.tenantId,
        refType: 'geo_article',
        refId: articleId,
        amount: unitPrice,
      });
      if (reservation.status === 'CLOSED') {
        throw new ApiError(
          409,
          BILLING_ERROR.CONFLICT,
          '该幂等键对应的写作任务已结束，请更换新的 Idempotency-Key 重试',
        );
      }

      let markedBriefWriting = false;
      if (brief && brief.status === 'OPEN') {
        const updated = await this.prisma.scoped.geoBrief.updateMany({
          where: { id: brief.id, status: 'OPEN' },
          data: { status: 'WRITING' },
        });
        markedBriefWriting = updated.count > 0;
      }

      const recipeOverrides =
        pref?.recipeOverrides &&
        typeof pref.recipeOverrides === 'object' &&
        !Array.isArray(pref.recipeOverrides)
          ? (pref.recipeOverrides as Record<string, unknown>)
          : null;
      const overrideRaw = recipeOverrides?.[input.recipe];

      const lineCompetitors = resolvedProductLine
        ? readProductLineMarketCompetitors(resolvedProductLine.competitorsJson, market)
        : [];
      const effectiveCompetitorNames =
        lineCompetitors.length > 0
          ? lineCompetitors.map((c) => c.name)
          : resolved.market.competitors.map((c) => c.name);

      const briefSourceType =
        brief?.sourceType && (GEO_BRIEF_SOURCES as readonly string[]).includes(brief.sourceType)
          ? (brief.sourceType as GeoBriefSource)
          : undefined;

      return {
        kind: 'generate',
        tenantId: auth.tenantId,
        articleId,
        brand: {
          id: resolved.brand.id,
          name: resolved.brand.name,
          category: resolved.brand.category,
        },
        market: {
          id: resolved.market.id,
          market,
          locale: resolved.market.locale,
          region: resolved.market.region,
          localBrandName: resolved.market.localBrandName,
          localCategory: resolved.market.localCategory ?? null,
          aliases: resolved.market.aliases,
          ownedDomains: resolved.market.ownedDomains,
          competitors: effectiveCompetitorNames,
        },
        productLineId: effectiveProductLineId,
        productLine: resolvedProductLine,
        ...(scopedProductLineNames && scopedProductLineNames.length > 0
          ? { scopedProductLineNames }
          : {}),
        briefId: brief?.id ?? null,
        markedBriefWriting,
        recipe: input.recipe,
        targetFormat,
        targetLocale,
        targetPrompt: input.targetPrompt,
        title: input.title ?? brief?.suggestedTitle,
        outlineH2,
        targetFanOuts,
        factSnippets,
        matchedFactIds,
        brandMediaAssets,
        customToneNote: effectiveToneNote,
        customForbiddenWords,
        recipeOverride: typeof overrideRaw === 'string' ? overrideRaw : null,
        sourceCitationUrl: input.sourceCitationUrl ?? brief?.sourceCitationUrl ?? undefined,
        pastedReferenceText: input.pastedReferenceText,
        ...(briefSourceType ? { briefSourceType } : {}),
        ...(brief?.diagnosisSummary !== undefined
          ? { briefDiagnosisSummary: brief.diagnosisSummary }
          : {}),
        ...(Array.isArray(brief?.competitorFocus) && brief.competitorFocus.length > 0
          ? { briefCompetitorFocus: brief.competitorFocus }
          : {}),
        ...(Array.isArray(brief?.missingFactHints) && brief.missingFactHints.length > 0
          ? { briefMissingFactHints: brief.missingFactHints }
          : {}),
        wordCountTarget: input.wordCountTarget,
        unitPrice,
        reservation,
      };
    } catch (err) {
      this.inFlightStreams.delete(inFlightKey);
      throw err;
    }
  }

  private async resolveReplayBillingMode(articleId: string): Promise<'SHADOW' | 'STRICT'> {
    try {
      const resRow = await this.prisma.scoped.pointReservation?.findFirst?.({
        where: { refType: 'geo_article', refId: articleId },
        select: { shadow: true },
      });
      if (resRow && typeof resRow.shadow === 'boolean') {
        return resRow.shadow ? 'SHADOW' : 'STRICT';
      }
    } catch {
      // Fallback below
    }
    return process.env.BILLING_MODE?.trim().toUpperCase() === 'STRICT' ? 'STRICT' : 'SHADOW';
  }

  /**
   * Phase 2（SSE 流式推送与单一原子 settle-or-refund 状态机）。
   * 写入 SSE 响应头后永不向外抛异常。
   */
  async executeStreamArticle(
    prepared: PreparedStudioStream,
    res: SseResponseLike,
    req: SseRequestLike,
  ): Promise<void> {
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    if (prepared.kind === 'replay') {
      writeSseEvent(res, 'meta', {
        reservationId: `replay_${prepared.article.id}`,
        unitPrice: prepared.unitPrice,
        billingMode: prepared.billingMode,
        market: prepared.market,
        recipe: prepared.recipe,
        targetFormat: prepared.targetFormat,
        productLineId: prepared.productLineId,
        matchedFactIds: prepared.matchedFactIds,
      });
      writeSseEvent(res, 'delta', { text: prepared.article.contentMarkdown });
      writeSseEvent(res, 'complete', {
        article: prepared.article,
        geoScore: prepared.article.geoScore,
        geoScoreDetail: prepared.article.geoScoreDetail,
        schemaJsonLd: prepared.article.schemaJsonLd,
        llmsTxtSnippet: prepared.article.llmsTxtSnippet,
      });
      if (!res.writableEnded) res.end();
      return;
    }

    const abortController = new AbortController();
    let clientDisconnected = false;
    const onResClose = () => {
      if (!res.writableEnded) {
        clientDisconnected = true;
        abortController.abort(new Error('client_disconnected'));
      }
    };
    const onReqAborted = () => {
      clientDisconnected = true;
      abortController.abort(new Error('client_aborted'));
    };
    res.on('close', onResClose);
    req.on('aborted', onReqAborted);

    let settlementState: 'PENDING' | 'SETTLED' | 'REFUNDED' = 'PENDING';
    const refundOnce = async (reasonTitle: string): Promise<boolean> => {
      if (settlementState !== 'PENDING') return settlementState === 'REFUNDED';
      settlementState = 'REFUNDED';
      try {
        await this.billing.releaseUnit({
          tenantId: prepared.tenantId,
          reservationId: prepared.reservation.id,
          unitKey: `geo_article:${prepared.articleId}`,
          amount: prepared.unitPrice,
          title: reasonTitle,
        });
      } catch {
        // close() below releases any remaining frozen points idempotently
      }
      await this.billing
        .close({ tenantId: prepared.tenantId, reservationId: prepared.reservation.id })
        .catch(() => undefined);
      if (prepared.markedBriefWriting && prepared.briefId) {
        await this.prisma.scoped.geoBrief
          .updateMany({
            where: { id: prepared.briefId, status: 'WRITING' },
            data: { status: 'OPEN' },
          })
          .catch(() => undefined);
      }
      return true;
    };

    try {
      writeSseEvent(res, 'meta', {
        reservationId: prepared.reservation.id,
        unitPrice: prepared.unitPrice,
        billingMode: prepared.reservation.shadow ? 'SHADOW' : 'STRICT',
        market: prepared.market.market,
        recipe: prepared.recipe,
        targetFormat: prepared.targetFormat,
        productLineId: prepared.productLineId,
        matchedFactIds: prepared.matchedFactIds,
      });

      const generated = await this.generation.streamArticle({
        tenantId: prepared.tenantId,
        articleId: prepared.articleId,
        brand: prepared.brand,
        market: prepared.market,
        productLine: prepared.productLine,
        scopedProductLineNames: prepared.scopedProductLineNames,
        recipe: prepared.recipe,
        targetFormat: prepared.targetFormat,
        targetLocale: prepared.targetLocale,
        targetPrompt: prepared.targetPrompt,
        title: prepared.title,
        outlineH2: prepared.outlineH2,
        targetFanOuts: prepared.targetFanOuts,
        factSnippets: prepared.factSnippets,
        matchedFactIds: prepared.matchedFactIds,
        brandMediaAssets: prepared.brandMediaAssets,
        customToneNote: prepared.customToneNote,
        customForbiddenWords: prepared.customForbiddenWords,
        recipeOverride: prepared.recipeOverride,
        sourceCitationUrl: prepared.sourceCitationUrl,
        pastedReferenceText: prepared.pastedReferenceText,
        briefSourceType: prepared.briefSourceType,
        briefDiagnosisSummary: prepared.briefDiagnosisSummary,
        briefCompetitorFocus: prepared.briefCompetitorFocus,
        briefMissingFactHints: prepared.briefMissingFactHints,
        wordCountTarget: prepared.wordCountTarget,
        reservationShadow: prepared.reservation.shadow,
        signal: abortController.signal,
        onDelta: (text) => {
          if (clientDisconnected || abortController.signal.aborted || res.writableEnded) return;
          writeSseEvent(res, 'delta', { text });
        },
      });

      if (clientDisconnected || abortController.signal.aborted) {
        throw new ProviderError(PROVIDER_KIND.CANCELLED, '客户端已中断生成', 'client_abort');
      }

      const canonicalMarkdown = normalizeBrandMediaUrlsInMarkdown(
        generated.contentMarkdown,
        prepared.brand.id,
      );
      const canonicalHtml = normalizeBrandMediaUrlsInHtml(generated.contentHtml, prepared.brand.id);

      const created = await this.prisma.scoped.geoArticle.create({
        data: {
          id: prepared.articleId,
          tenantId: prepared.tenantId,
          brandId: prepared.brand.id,
          brandMarketId: prepared.market.id,
          productLineId: prepared.productLineId,
          briefId: prepared.briefId,
          recipe: prepared.recipe,
          targetFormat: prepared.targetFormat,
          targetLocale: prepared.targetLocale,
          title: generated.title,
          seoTitle: generated.seoTitle,
          metaDescription: generated.metaDescription,
          slug: generated.slug,
          targetPrompt: prepared.targetPrompt,
          outlineJson: prepared.outlineH2 as unknown as Prisma.InputJsonValue,
          contentMarkdown: canonicalMarkdown,
          contentHtml: canonicalHtml,
          schemaJsonLd: generated.evaluation.schemaJsonLd as unknown as Prisma.InputJsonValue,
          llmsTxtSnippet: generated.evaluation.llmsTxtSnippet,
          geoScore: generated.evaluation.geoScore,
          geoScoreDetail: generated.evaluation.geoScoreDetail as unknown as Prisma.InputJsonValue,
          tags: [],
          status: 'DRAFT',
          model: generated.model,
          tokensIn: generated.tokensIn,
          tokensOut: generated.tokensOut,
          complianceFlags: generated.complianceFlags as unknown as Prisma.InputJsonValue,
        },
        include: { brandMarket: { select: { market: true } } },
      });

      try {
        await this.billing.settleGeoWriteUnit({
          tenantId: prepared.tenantId,
          reservationId: prepared.reservation.id,
          unitKey: `geo_article:${prepared.articleId}`,
          subject: created.title,
          geoWritePoints: prepared.unitPrice,
        });
        await this.billing.close({
          tenantId: prepared.tenantId,
          reservationId: prepared.reservation.id,
        });
        settlementState = 'SETTLED';
      } catch (settleErr) {
        // Delete orphaned article so a refunded stream never leaves a persisted article
        await this.prisma.scoped.geoArticle
          .deleteMany({ where: { id: created.id } })
          .catch(() => undefined);
        throw settleErr;
      }

      if (prepared.briefId) {
        await this.prisma.scoped.geoBrief
          .updateMany({
            where: { id: prepared.briefId },
            data: { status: 'DONE' },
          })
          .catch(() => undefined);
      }

      const generatedMediaIds = diffNewlyEmbeddedBrandMediaIds(
        '',
        canonicalMarkdown,
        prepared.brand.id,
      );
      if (
        generatedMediaIds.length > 0 &&
        typeof this.prisma.scoped.brandMediaAsset?.updateMany === 'function'
      ) {
        await this.prisma.scoped.brandMediaAsset
          .updateMany({
            where: {
              brandId: prepared.brand.id,
              id: { in: generatedMediaIds },
            },
            data: { usedCount: { increment: 1 } },
          })
          .catch(() => undefined);
      }

      await this.quota
        .applyArticleEvent(prepared.tenantId, 'GEO_STREAM', 'create')
        .catch(() => undefined);

      const presented = this.presentSignedGeoArticle(
        created,
        prepared.market.market,
        prepared.tenantId,
      );
      if (!clientDisconnected && !res.writableEnded) {
        writeSseEvent(res, 'complete', {
          article: presented,
          geoScore: presented.geoScore,
          geoScoreDetail: presented.geoScoreDetail,
          schemaJsonLd: presented.schemaJsonLd,
          llmsTxtSnippet: presented.llmsTxtSnippet,
        });
      }
    } catch (err) {
      const refunded = await refundOnce(
        clientDisconnected ? '取消流式写作退还预扣' : '写作生成失败退还预扣',
      );
      if (!clientDisconnected && !res.writableEnded) {
        const mapped = mapStreamError(err);
        writeSseEvent(res, 'error', {
          code: mapped.code,
          msg: mapped.msg,
          refunded,
        });
      }
    } finally {
      try {
        if (settlementState === 'PENDING') {
          await refundOnce('异常中断退还预扣');
        }
        detachListener(res, 'close', onResClose);
        detachListener(req, 'aborted', onReqAborted);
        if (!res.writableEnded) {
          res.end();
        }
      } finally {
        this.inFlightStreams.delete(`${prepared.tenantId}::${prepared.articleId}`);
      }
    }
  }

  async rewriteSection(
    articleId: string,
    input: GeoRewriteSectionInput,
    auth: StudioAuthContext,
  ): Promise<GeoRewriteSectionResponse> {
    const article = await this.prisma.scoped.geoArticle.findFirst({
      where: { id: articleId },
      include: {
        productLine: true,
        brand: { select: { id: true, name: true, category: true } },
        brandMarket: {
          select: {
            id: true,
            market: true,
            locale: true,
            region: true,
            localBrandName: true,
            aliases: true,
            ownedDomains: true,
            competitors: true,
          },
        },
      },
    });
    if (!article) {
      throw new ApiError(404, AUTH_ERROR.NOT_FOUND, '文章不存在');
    }

    const market = article.brandMarket.market as GeoMarket;
    const pref = await this.prisma.scoped.promptPreference.findFirst({
      where: { tenantId: auth.tenantId },
    });
    const customForbiddenWords = pref?.customForbiddenWords ?? [];

    await this.compliance.assertAllowed({
      text: `${input.selectedText}\n${input.instruction ?? ''}`,
      action: 'geo_rewrite_section',
      market,
      customForbiddenWords,
      tenantId: auth.tenantId,
      userId: auth.userId,
    });

    this.rateLimiter.assertAllowed('rewrite_section', auth.tenantId, readRewriteSectionRateLimit());

    try {
      const articleProductLine =
        (article as { productLine?: StudioProductLineContext | null }).productLine ?? null;
      const lineCompetitors = articleProductLine
        ? readProductLineMarketCompetitors(articleProductLine.competitorsJson, market)
        : [];
      const effectiveCompetitors =
        lineCompetitors.length > 0
          ? lineCompetitors.map((c) => c.name)
          : extractCompetitorNames(article.brandMarket.competitors);
      const result = await this.generation.rewriteSection({
        tenantId: auth.tenantId,
        articleId: article.id,
        brand: article.brand,
        productLineId: article.productLineId ?? null,
        productLine: articleProductLine,
        market: {
          id: article.brandMarket.id,
          market,
          locale: article.brandMarket.locale,
          region: article.brandMarket.region,
          localBrandName: article.brandMarket.localBrandName,
          aliases: article.brandMarket.aliases,
          ownedDomains: article.brandMarket.ownedDomains,
          competitors: effectiveCompetitors,
        },
        targetLocale: resolveEffectiveLocale(
          article.targetLocale ?? article.brandMarket.locale,
          market,
        ),
        action: input.action,
        selectedText: input.selectedText,
        instruction: input.instruction,
        surroundingContext: input.surroundingContext,
        customToneNote: pref?.customToneNote ?? null,
        customForbiddenWords,
      });

      const signedRewrittenText = this.brandMedia
        ? this.brandMedia.signMarkdownMediaUrls(
            result.rewrittenText,
            auth.tenantId,
            article.brandId,
          )
        : result.rewrittenText;

      return {
        rewrittenText: signedRewrittenText,
        action: input.action,
        complianceFlags: result.complianceFlags,
        model: result.model,
        tokensIn: result.tokensIn,
        tokensOut: result.tokensOut,
      };
    } catch (err) {
      if (err instanceof ApiError) throw err;
      if (err instanceof ProviderError) {
        throw new ApiError(502, API_ERROR.UPSTREAM_UNAVAILABLE, err.message);
      }
      throw err;
    }
  }

  async humanizeArticle(
    articleId: string,
    input: ParsedGeoHumanizeArticleInput,
    auth: StudioAuthContext,
  ): Promise<GeoHumanizeArticleResponse> {
    if (process.env.FEATURE_HUMANIZE?.trim().toLowerCase() === 'false') {
      throw new ApiError(403, API_ERROR.BAD_REQUEST, '当前环境未启用去AI味功能');
    }

    const article = await this.prisma.scoped.geoArticle.findFirst({
      where: { id: articleId },
      include: {
        productLine: true,
        brand: { select: { id: true, name: true, category: true } },
        brandMarket: {
          select: {
            id: true,
            market: true,
            locale: true,
            region: true,
            localBrandName: true,
            localCategory: true,
            aliases: true,
            ownedDomains: true,
            competitors: true,
          },
        },
        brief: { select: { targetFanOuts: true, matchedFactIds: true } },
      },
    });
    if (!article) {
      throw new ApiError(404, AUTH_ERROR.NOT_FOUND, '文章不存在');
    }

    const market = article.brandMarket.market as GeoMarket;
    const pref = await this.prisma.scoped.promptPreference.findFirst({
      where: { tenantId: auth.tenantId },
    });
    const customForbiddenWords = pref?.customForbiddenWords ?? [];

    await this.compliance.assertAllowed({
      text: article.contentMarkdown,
      action: 'geo_humanize',
      market,
      customForbiddenWords,
      tenantId: auth.tenantId,
      userId: auth.userId,
    });

    this.rateLimiter.assertAllowed(
      'article_humanize',
      auth.tenantId,
      readArticleHumanizeRateLimit(),
    );

    const existingProductLineId = article.productLineId ?? null;
    const rawFacts =
      typeof this.prisma.scoped.brandFact?.findMany === 'function'
        ? await this.prisma.scoped.brandFact.findMany({
            where: existingProductLineId
              ? {
                  brandId: article.brandId,
                  OR: [{ productLineId: null }, { productLineId: existingProductLineId }],
                }
              : { brandId: article.brandId },
            select: { id: true, title: true, content: true, slot: true, productLineId: true },
          })
        : [];
    const filteredFacts = existingProductLineId
      ? rawFacts.filter((f) => f.productLineId == null || f.productLineId === existingProductLineId)
      : rawFacts;

    const articleProductLine =
      (article as { productLine?: StudioProductLineContext | null }).productLine ?? null;
    const lineCompetitors = articleProductLine
      ? readProductLineMarketCompetitors(articleProductLine.competitorsJson, market)
      : [];
    const effectiveCompetitors =
      lineCompetitors.length > 0
        ? lineCompetitors.map((c) => c.name)
        : extractCompetitorNames(article.brandMarket.competitors);

    try {
      const canonicalMarkdown = normalizeBrandMediaUrlsInMarkdown(
        article.contentMarkdown,
        article.brandId,
      );
      const humanized = await this.generation.humanizeArticle({
        tenantId: auth.tenantId,
        articleId: article.id,
        brand: article.brand,
        productLine: articleProductLine,
        market: {
          id: article.brandMarket.id,
          market,
          locale: article.brandMarket.locale,
          region: article.brandMarket.region,
          localBrandName: article.brandMarket.localBrandName,
          localCategory: article.brandMarket.localCategory,
          aliases: article.brandMarket.aliases,
          ownedDomains: article.brandMarket.ownedDomains,
          competitors: effectiveCompetitors,
        },
        targetFormat: article.targetFormat as GeoTargetFormat,
        targetLocale: resolveEffectiveLocale(
          article.targetLocale ?? article.brandMarket.locale,
          market,
        ),
        targetPrompt: article.targetPrompt,
        title: article.title,
        targetFanOuts: article.brief?.targetFanOuts ?? [],
        matchedFactIds: article.brief?.matchedFactIds ?? [],
        factSnippets: filteredFacts.map((f) => ({
          factId: f.id,
          slot: f.slot as BrandFactSlot,
          title: f.title ?? 'Brand Fact',
          content: f.content,
          productLineId: f.productLineId ?? null,
          source: 'direct' as const,
        })),
        contentMarkdown: canonicalMarkdown,
        preset: input.preset,
        customToneNote: pref?.customToneNote ?? null,
        customForbiddenWords,
      });
      if (!this.brandMedia) {
        return humanized;
      }
      return {
        ...humanized,
        markdown: this.brandMedia.signMarkdownMediaUrls(
          humanized.markdown,
          auth.tenantId,
          article.brandId,
        ),
      };
    } catch (err) {
      if (err instanceof ApiError) throw err;
      if (err instanceof ProviderError) {
        throw new ApiError(502, API_ERROR.UPSTREAM_UNAVAILABLE, err.message);
      }
      throw err;
    }
  }

  async createBatchJob(
    brandId: string,
    input: GeoBatchCreateInput,
    idempotencyKey: string,
    auth: StudioAuthContext,
  ): Promise<GeoBatchJobRecord> {
    const resolved = await this.brands.resolveBrandMarket(brandId, input.market);
    const market = resolved.market.market;
    if (input.targetFormat && !targetFormatsForMarket(market).includes(input.targetFormat)) {
      throw new ApiError(400, API_ERROR.BAD_REQUEST, '目标阵地形态与所选市场不匹配');
    }
    const targetLocale = resolveStudioTargetLocale({
      market,
      requestedLocale: input.targetLocale,
      brandMarketLocale: resolved.market.locale,
      supportedLocales: resolved.market.supportedLocales,
    });

    const assertMatchingBatchReplay = (row: {
      brandId: string;
      brandMarketId: string;
      briefIds: string[];
    }) => {
      const sameBriefs =
        row.brandId === resolved.brand.id &&
        row.brandMarketId === resolved.market.id &&
        row.briefIds.length === input.briefIds.length &&
        row.briefIds.every((id, idx) => id === input.briefIds[idx]);
      if (!sameBriefs) {
        throw new ApiError(
          409,
          BILLING_ERROR.CONFLICT,
          '相同 Idempotency-Key 不能用于不同的批量写作参数',
        );
      }
    };

    const batchJobId = deriveGeoBatchJobId(auth.tenantId, idempotencyKey);
    const existing = await this.prisma.scoped.geoBatchJob.findFirst({
      where: { id: batchJobId },
      include: { brandMarket: { select: { market: true } } },
    });
    if (existing) {
      assertMatchingBatchReplay(existing);
      return presentGeoBatchJob(existing, market);
    }

    const briefs = await this.prisma.scoped.geoBrief.findMany({
      where: {
        id: { in: input.briefIds },
        brandId: resolved.brand.id,
        brandMarketId: resolved.market.id,
      },
      select: {
        id: true,
        status: true,
        targetPrompt: true,
        suggestedTitle: true,
      },
    });
    if (briefs.length !== input.briefIds.length) {
      throw new ApiError(404, AUTH_ERROR.NOT_FOUND, '部分写作意见不存在或不属于当前品牌市场');
    }
    if (briefs.some((b) => b.status === 'DISMISSED')) {
      throw new ApiError(400, API_ERROR.BAD_REQUEST, '已忽略的写作意见不能加入批量队列');
    }

    const pref = await this.prisma.scoped.promptPreference.findFirst({
      where: { tenantId: auth.tenantId },
    });
    await this.compliance.assertAllowed({
      text: briefs.map((b) => `${b.targetPrompt}\n${b.suggestedTitle}`).join('\n'),
      action: 'geo_batch_create',
      market,
      customForbiddenWords: pref?.customForbiddenWords,
      tenantId: auth.tenantId,
      userId: auth.userId,
    });

    const unitPrice = await this.billing.unitPrice('geo_write');
    const totalAmount = unitPrice * input.briefIds.length;
    const reservation = await this.billing.reserve({
      tenantId: auth.tenantId,
      refType: 'geo_batch',
      refId: batchJobId,
      amount: totalAmount,
    });

    const replayedByReservation = await this.prisma.scoped.geoBatchJob.findFirst({
      where: { reservationId: reservation.id },
      include: { brandMarket: { select: { market: true } } },
    });
    if (replayedByReservation) {
      assertMatchingBatchReplay(replayedByReservation);
      return presentGeoBatchJob(replayedByReservation, market);
    }
    if (reservation.status === 'CLOSED') {
      throw new ApiError(
        409,
        BILLING_ERROR.CONFLICT,
        '该幂等键对应的批量任务已结束，请更换新的 Idempotency-Key 重试',
      );
    }

    let createdRow: Prisma.GeoBatchJobGetPayload<object> | null = null;
    try {
      createdRow = await this.prisma.base.$transaction(async (tx) => {
        const job = await tx.geoBatchJob.create({
          data: {
            id: batchJobId,
            tenantId: auth.tenantId,
            brandId: resolved.brand.id,
            brandMarketId: resolved.market.id,
            briefIds: [...input.briefIds],
            total: input.briefIds.length,
            doneCount: 0,
            failCount: 0,
            unitPrice,
            reservationId: reservation.id,
            status: 'QUEUED',
          },
        });
        await tx.geoBrief.updateMany({
          where: {
            tenantId: auth.tenantId,
            id: { in: input.briefIds },
            status: 'OPEN',
          },
          data: { status: 'WRITING' },
        });
        return job;
      });

      if (this.batchEnqueuer) {
        await this.batchEnqueuer.enqueueGeoBatch({
          tenantId: auth.tenantId,
          jobId: createdRow.id,
          recipe: input.recipe,
          targetFormat: input.targetFormat,
          targetLocale,
          ...(input.wordCountTarget !== undefined
            ? { wordCountTarget: input.wordCountTarget }
            : {}),
          ...(input.lengthPreset !== undefined ? { lengthPreset: input.lengthPreset } : {}),
        });
      }
      return presentGeoBatchJob(createdRow, market);
    } catch (err) {
      if (!createdRow && isUniqueViolation(err)) {
        const winner = await this.prisma.scoped.geoBatchJob.findFirst({
          where: { id: batchJobId },
          include: { brandMarket: { select: { market: true } } },
        });
        if (winner) {
          assertMatchingBatchReplay(winner);
          return presentGeoBatchJob(winner, market);
        }
      }
      this.logger.warn(
        `createBatchJob failed after reserve job=${batchJobId}: ${err instanceof Error ? err.message : 'unknown'}`,
      );
      if (createdRow) {
        await this.prisma.scoped.geoBatchJob
          .deleteMany({ where: { id: createdRow.id } })
          .catch(() => undefined);
        await this.prisma.scoped.geoBrief
          .updateMany({
            where: { id: { in: input.briefIds }, status: 'WRITING' },
            data: { status: 'OPEN' },
          })
          .catch(() => undefined);
      }
      await this.billing
        .close({ tenantId: auth.tenantId, reservationId: reservation.id })
        .catch(() => undefined);
      throw err;
    }
  }

  async listBatchJobs(brandId: string, query: GeoBatchListQuery): Promise<GeoBatchJobListResponse> {
    const resolved = await this.brands.resolveBrandMarket(brandId, query.market);
    const where: Prisma.GeoBatchJobWhereInput = {
      brandId: resolved.brand.id,
      brandMarketId: resolved.market.id,
    };
    const skip = (query.page - 1) * query.pageSize;
    const [rows, total] = await Promise.all([
      this.prisma.scoped.geoBatchJob.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }],
        skip,
        take: query.pageSize,
      }),
      this.prisma.scoped.geoBatchJob.count({ where }),
    ]);

    return {
      items: rows.map((row) => presentGeoBatchJob(row, resolved.market.market)),
      total,
    };
  }

  async getBatchJob(
    brandId: string,
    jobId: string,
    market?: GeoMarket,
  ): Promise<GeoBatchJobRecord> {
    const brand = await this.brands.getById(brandId);
    const row = await this.prisma.scoped.geoBatchJob.findFirst({
      where: {
        id: jobId,
        brandId: brand.id,
        ...(market
          ? {
              brandMarket: { market },
            }
          : {}),
      },
      include: { brandMarket: { select: { market: true } } },
    });
    if (!row) {
      throw new ApiError(404, AUTH_ERROR.NOT_FOUND, '批量写作任务不存在');
    }
    return presentGeoBatchJob(row);
  }

  async getPromptPreferences(tenantId: string): Promise<PromptPreferenceRecord> {
    const row = await this.prisma.scoped.promptPreference.findFirst({
      where: { tenantId },
    });
    return presentPromptPreference(row);
  }

  async upsertPromptPreferences(
    tenantId: string,
    input: PromptPreferenceInput,
    auth: StudioAuthContext,
  ): Promise<PromptPreferenceRecord> {
    const toneNote =
      input.customToneNote === undefined
        ? undefined
        : input.customToneNote && input.customToneNote.trim().length > 0
          ? input.customToneNote.trim()
          : null;
    const forbiddenWords =
      input.customForbiddenWords === undefined
        ? undefined
        : [...new Set(input.customForbiddenWords.map((w) => w.trim()).filter(Boolean))];
    const recipeOverrides =
      input.recipeOverrides === undefined
        ? undefined
        : input.recipeOverrides && Object.keys(input.recipeOverrides).length > 0
          ? input.recipeOverrides
          : null;

    const textToCheck = [toneNote ?? '', ...Object.values(recipeOverrides ?? {})]
      .filter(Boolean)
      .join('\n');
    if (textToCheck) {
      await this.compliance.assertAllowed({
        text: textToCheck,
        action: 'prompt_preference_update',
        tenantId,
        userId: auth.userId,
      });
    }

    const existing = await this.prisma.scoped.promptPreference.findFirst({
      where: { tenantId },
    });

    const row = existing
      ? await this.prisma.scoped.promptPreference.update({
          where: { tenantId },
          data: {
            ...(toneNote !== undefined ? { customToneNote: toneNote } : {}),
            ...(forbiddenWords !== undefined ? { customForbiddenWords: forbiddenWords } : {}),
            ...(recipeOverrides !== undefined
              ? {
                  recipeOverrides:
                    recipeOverrides === null
                      ? Prisma.DbNull
                      : (recipeOverrides as unknown as Prisma.InputJsonValue),
                }
              : {}),
          },
        })
      : await this.prisma.scoped.promptPreference.create({
          data: {
            tenantId,
            customToneNote: toneNote ?? null,
            customForbiddenWords: forbiddenWords ?? [],
            recipeOverrides:
              recipeOverrides && Object.keys(recipeOverrides).length > 0
                ? (recipeOverrides as unknown as Prisma.InputJsonValue)
                : recipeOverrides === null
                  ? Prisma.DbNull
                  : undefined,
          },
        });

    return presentPromptPreference(row);
  }

  private scanAndRewriteSanitizedHtml(
    sanitizedHtml: string,
    options: { market: GeoMarket; customForbiddenWords: readonly string[] },
  ): { contentHtml: string; complianceFlags: GeoComplianceFlag[] } {
    const tokens = sanitizedHtml.split(/(<[^>]*>)/);
    const flagMap = new Map<string, GeoComplianceFlag>();
    const addFlags = (items: readonly GeoComplianceFlag[]) => {
      for (const flag of items) {
        const key = `${flag.code}:${flag.term}`;
        if (!flagMap.has(key)) flagMap.set(key, flag);
      }
    };

    // 1. Scan & sanitize <img alt="..."> attributes
    for (let i = 1; i < tokens.length; i += 2) {
      const tag = tokens[i]!;
      if (!/^<img\b/i.test(tag)) continue;
      const altMatch = /\balt\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
      if (!altMatch) continue;
      const rawAlt = altMatch[1] ?? altMatch[2] ?? '';
      const decodedAlt = decodeBasicHtmlEntities(rawAlt);
      if (!decodedAlt) continue;
      const altScan = this.compliance.scan(decodedAlt, options);
      addFlags(altScan.geoFlags);
      if (altScan.text !== decodedAlt || rawAlt.includes('&#')) {
        const safeAlt = escapeHtmlAttrValue(altScan.text);
        tokens[i] = tag.replace(/\balt\s*=\s*(?:"[^"]*"|'[^']*')/i, `alt="${safeAlt}"`);
      }
    }

    // 2. Group text-node tokens between block boundaries and run cross-inline-tag compliance replacement
    const flushBlockRun = (textIndices: number[]) => {
      if (textIndices.length === 0) return;
      const decodedSegments = textIndices.map((idx) => decodeBasicHtmlEntities(tokens[idx]!));
      const { segments: replacedSegments, flags } = replaceComplianceInTextSegments(
        decodedSegments,
        options,
      );
      addFlags(flags);
      for (let s = 0; s < textIndices.length; s += 1) {
        const tokenIdx = textIndices[s]!;
        const rawToken = tokens[tokenIdx]!;
        const decoded = decodedSegments[s]!;
        const replaced = replacedSegments[s]!;
        if (replaced !== decoded || rawToken.includes('&#')) {
          tokens[tokenIdx] = escapeHtmlTextNode(replaced);
        }
      }
    };

    let currentBlockTextIndices: number[] = [];
    for (let i = 0; i < tokens.length; i += 1) {
      if (i % 2 === 1) {
        if (HTML_BLOCK_BREAK_TAG_RE.test(tokens[i]!)) {
          flushBlockRun(currentBlockTextIndices);
          currentBlockTextIndices = [];
        }
      } else if (tokens[i]!.length > 0) {
        currentBlockTextIndices.push(i);
      }
    }
    flushBlockRun(currentBlockTextIndices);

    let finalHtml = tokens.join('');
    // Strip empty inline formatting wrappers left behind after cross-tag superlative collapse
    for (let pass = 0; pass < 4; pass += 1) {
      const next = finalHtml.replace(/<(strong|em|u|code)><\/\1>/gi, '');
      if (next === finalHtml) break;
      finalHtml = next;
    }

    // Fail-closed verification: ensure zero unreplaced superlatives or custom forbidden words remain
    const verifyScan = this.compliance.scan(stripHtmlToText(finalHtml), options);
    addFlags(verifyScan.geoFlags);
    if (verifyScan.geoFlags.some((flag) => flag.severity === 'replaced')) {
      finalHtml = markdownToSanitizedHtml(verifyScan.text);
    }

    return {
      contentHtml: finalHtml,
      complianceFlags: Array.from(flagMap.values()),
    };
  }
}

function writeSseEvent(res: SseResponseLike, event: string, data: unknown): void {
  if (res.writableEnded) return;
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function mapStreamError(err: unknown): { code: number; msg: string } {
  if (err instanceof ApiError) {
    return { code: err.code, msg: err.message };
  }
  if (err instanceof ProviderError) {
    return {
      code: API_ERROR.UPSTREAM_UNAVAILABLE,
      msg: err.message || '上游模型服务暂不可用，已自动退还本次冻结点数',
    };
  }
  return {
    code: 50000,
    msg: '写作生成失败，已自动退还本次冻结点数',
  };
}

function detachListener(
  emitter: {
    off?: (event: never, listener: () => void) => void;
    removeListener?: (event: never, listener: () => void) => void;
  },
  event: string,
  listener: () => void,
): void {
  if (typeof emitter.off === 'function') {
    (emitter.off as (e: string, l: () => void) => void)(event, listener);
  } else if (typeof emitter.removeListener === 'function') {
    (emitter.removeListener as (e: string, l: () => void) => void)(event, listener);
  }
}

function escapeRegExp(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractBrandMediaIdsFromMarkdown(markdown: string, brandId: string): string[] {
  if (!markdown || !brandId) return [];
  const escapedBrandId = escapeRegExp(brandId);
  const encodedBrandId = escapeRegExp(encodeURIComponent(brandId));
  const brandSegment =
    encodedBrandId === escapedBrandId ? escapedBrandId : `(?:${escapedBrandId}|${encodedBrandId})`;
  const pattern = new RegExp(
    `/api/v2/brands/${brandSegment}/media/([A-Za-z0-9_-]{1,64})/(?:file|thumb)(?=[?)"'\\s]|$)`,
    'g',
  );
  const ids = new Set<string>();
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(markdown)) !== null) {
    const id = match[1];
    if (id) ids.add(id);
  }
  return [...ids];
}

function diffNewlyEmbeddedBrandMediaIds(
  previousMarkdown: string,
  nextMarkdown: string,
  brandId: string,
): string[] {
  const nextIds = extractBrandMediaIdsFromMarkdown(nextMarkdown, brandId);
  if (nextIds.length === 0) return [];
  const prevSet = new Set(extractBrandMediaIdsFromMarkdown(previousMarkdown, brandId));
  return nextIds.filter((id) => !prevSet.has(id));
}

const HTML_BLOCK_BREAK_TAG_RE = /^<(?:br\b|\/(?:p|h[1-4]|li|blockquote|tr|th|td|pre)\b)/i;

function escapeHtmlTextNode(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeHtmlAttrValue(value: string): string {
  return escapeHtmlTextNode(value).replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function extractSanitizedImgAltTexts(sanitizedHtml: string): string[] {
  if (!sanitizedHtml.includes('<img')) return [];
  const alts: string[] = [];
  const tokens = sanitizedHtml.split(/(<[^>]*>)/);
  for (let i = 1; i < tokens.length; i += 2) {
    const tag = tokens[i]!;
    if (!/^<img\b/i.test(tag)) continue;
    const altMatch = /\balt\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
    const rawAlt = altMatch?.[1] ?? altMatch?.[2] ?? '';
    const decoded = decodeBasicHtmlEntities(rawAlt).trim();
    if (decoded) alts.push(decoded);
  }
  return alts;
}

export function detectMentionedProductLines<
  T extends { id: string; name: string; localNamesJson?: unknown },
>(probeText: string, productLines: readonly T[], market: GeoMarket): T[] {
  const cleanedProbe = probeText.trim();
  if (!cleanedProbe || productLines.length === 0) return [];

  const matched: T[] = [];
  for (const line of productLines) {
    const terms = new Set<string>();
    const rawName = line.name.trim();
    if (rawName.length >= 2) terms.add(rawName);
    const marketLocal = resolveProductLineLocalName(line, market);
    if (marketLocal && marketLocal.length >= 2) terms.add(marketLocal);
    if (
      line.localNamesJson &&
      typeof line.localNamesJson === 'object' &&
      !Array.isArray(line.localNamesJson)
    ) {
      for (const val of Object.values(line.localNamesJson as Record<string, unknown>)) {
        if (typeof val === 'string' && val.trim().length >= 2) {
          terms.add(val.trim());
        }
      }
    }

    let hit = false;
    for (const term of terms) {
      if (wholeWordPattern(term).test(cleanedProbe)) {
        hit = true;
        break;
      }
    }
    if (hit) matched.push(line);
  }
  return matched;
}
