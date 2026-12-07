import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  BRAND_FACT_TOP_K_CHUNKS,
  GEO_LENGTH_PRESETS,
  GEO_RECIPE_LABELS,
  GEO_REWRITE_ACTION_LABELS,
  GEO_TARGET_FORMAT_LABELS,
  LLM_STREAM_IDLE_TIMEOUT_MS,
  LLM_STREAM_TIMEOUT_MS,
  MEDIA_SHOT_TYPE_LABELS,
  analyzeAiTaste,
  buildAntiAiDirective,
  buildArticleSeoMetadata,
  classifyOwnedUrlRole,
  cleanTitleText,
  containsCjk,
  defaultHumanizePresetForFormat,
  detectLocaleLeakage,
  evaluateGeoArticle,
  extractVerifiedOwnedUrls,
  filterRelevantFanOutQueries,
  formatComplianceBlockMessage,
  isHowToTroubleshootPrompt,
  lockMarkdownForRewrite,
  markdownToSanitizedHtml,
  normalizeLatinFullwidthPunctuation,
  normalizeMediaTags,
  normalizeMissingFactPlaceholdersForMarket,
  postProcessArticleMarkdown,
  resolveDefaultWordCountTarget,
  resolveEffectiveCategory,
  resolveEffectiveLocale,
  resolveGeoWriteMaxTokens,
  resolveLocaleWritingDirective,
  resolveProductLineLocalName,
  resolveWordCountTargetSpec,
  resolveWordCountUnit,
  restoreLockedMarkdown,
  sanitizeGeneratedMediaMarkdown,
  stripInlineJsonLdBlocks,
  stripModelResidue,
  verifyFactPreservation,
  type GeoBriefSource,
  type GeoComplianceFlag,
  type GeoEvaluationResult,
  type GeoHumanizeArticleResponse,
  type GeoMarket,
  type GeoOutlineHeading,
  type GeoRecipe,
  type GeoRewriteAction,
  type GeoTargetFormat,
  type HumanizePreset,
  type MediaShotType,
  type SupportedLocale,
} from '@geomix/shared';
import {
  BrandFactIndexRunner,
  type RetrievedBrandFactSnippet,
} from '../brands/brand-fact-index.runner';
import { ComplianceService } from '../infra/compliance';
import {
  LlmService,
  assertCompletionAllowed,
  isFakeOutputAllowed,
  type LlmMessage,
} from '../infra/llm';
import { ProviderError, PROVIDER_KIND } from '../infra/provider-error';
import {
  buildFakeHumanizeBlock,
  buildFakeRewriteSection,
  streamFakeGeoArticle,
} from './studio-fake-draft';

function readPositiveEnvMs(raw: string | undefined, fallback: number): number {
  if (!raw || raw.trim() === '') return fallback;
  const parsed = Number(raw.trim());
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export type StudioBrandContext = {
  id: string;
  name: string;
  category: string;
};

export type StudioMarketContext = {
  id: string;
  market: GeoMarket;
  locale: string;
  region: string;
  localBrandName: string;
  localCategory?: string | null;
  aliases: readonly string[];
  ownedDomains: readonly string[];
  competitors: readonly string[];
};

export type StudioProductLineContext = {
  id?: string;
  name?: string | null;
  localNamesJson?: unknown;
  category?: string | null;
  localCategoriesJson?: unknown;
  competitorsJson?: unknown;
};

export type StudioBrandMediaAssetContext = {
  id: string;
  title: string;
  url: string;
  origin?: string;
  shotType?: MediaShotType | null;
  tags?: readonly string[];
  description?: string | null;
};

export type StudioGenerateArticleParams = {
  tenantId: string;
  articleId: string;
  brand: StudioBrandContext;
  market: StudioMarketContext;
  productLine?: StudioProductLineContext | null;
  scopedProductLineNames?: readonly string[];
  recipe: GeoRecipe;
  targetFormat: GeoTargetFormat;
  targetLocale?: SupportedLocale;
  targetPrompt: string;
  title?: string;
  outlineH2: readonly GeoOutlineHeading[];
  targetFanOuts: readonly string[];
  factSnippets: readonly RetrievedBrandFactSnippet[];
  matchedFactIds: readonly string[];
  brandMediaAssets?: ReadonlyArray<StudioBrandMediaAssetContext>;
  customToneNote?: string | null;
  customForbiddenWords?: readonly string[];
  recipeOverride?: string | null;
  sourceCitationUrl?: string;
  pastedReferenceText?: string;
  briefSourceType?: GeoBriefSource;
  briefDiagnosisSummary?: string | null;
  briefCompetitorFocus?: readonly string[];
  briefMissingFactHints?: readonly string[];
  wordCountTarget?: number;
  reservationShadow: boolean;
  signal?: AbortSignal;
  onDelta: (chunk: string) => void | Promise<void>;
};

export type StudioGeneratedArticleResult = {
  title: string;
  seoTitle: string;
  metaDescription: string;
  slug: string;
  targetLocale: SupportedLocale;
  contentMarkdown: string;
  contentHtml: string;
  complianceFlags: GeoComplianceFlag[];
  evaluation: GeoEvaluationResult;
  model: string;
  tokensIn: number;
  tokensOut: number;
};

export type StudioRewriteSectionParams = {
  tenantId: string;
  articleId: string;
  market: StudioMarketContext;
  brand: StudioBrandContext;
  productLineId?: string | null;
  productLine?: StudioProductLineContext | null;
  targetLocale?: SupportedLocale;
  action: GeoRewriteAction;
  selectedText: string;
  instruction?: string;
  surroundingContext?: string;
  customToneNote?: string | null;
  customForbiddenWords?: readonly string[];
};

export type StudioRewriteSectionResult = {
  rewrittenText: string;
  complianceFlags: GeoComplianceFlag[];
  model: string;
  tokensIn: number;
  tokensOut: number;
};

export type StudioHumanizeArticleParams = {
  tenantId: string;
  articleId: string;
  market: StudioMarketContext;
  brand: StudioBrandContext;
  productLine?: StudioProductLineContext | null;
  targetFormat: GeoTargetFormat;
  targetLocale?: SupportedLocale;
  targetPrompt: string;
  title: string;
  targetFanOuts: readonly string[];
  matchedFactIds: readonly string[];
  factSnippets: readonly RetrievedBrandFactSnippet[];
  contentMarkdown: string;
  preset?: HumanizePreset;
  customToneNote?: string | null;
  customForbiddenWords?: readonly string[];
};

export type StudioHumanizeArticleResult = GeoHumanizeArticleResponse;

/**
 * GEO 写作与局部改写核心引擎（零依赖 BrandsModule/AuthModule），
 * 供 ApiModule 的 StudioService 与 WorkerModule 的 GeoBatchRunner 共同复用。
 */
@Injectable()
export class StudioGenerationService {
  constructor(
    @Inject(LlmService) private readonly llm: LlmService,
    @Inject(ComplianceService) private readonly compliance: ComplianceService,
    @Inject(BrandFactIndexRunner) private readonly factIndexRunner: BrandFactIndexRunner,
  ) {}

  async retrieveFacts(
    tenantId: string,
    brandId: string,
    query: string,
    productLineId?: string | null,
    allowedProductLineIds?: readonly string[] | null,
  ): Promise<RetrievedBrandFactSnippet[]> {
    return this.factIndexRunner.retrieveRelevantBrandFacts(
      tenantId,
      brandId,
      query,
      BRAND_FACT_TOP_K_CHUNKS,
      productLineId,
      allowedProductLineIds,
    );
  }

  async streamArticle(params: StudioGenerateArticleParams): Promise<StudioGeneratedArticleResult> {
    const started = Date.now();
    const effectiveLocale = resolveEffectiveLocale(
      params.targetLocale ?? params.market.locale,
      params.market.market,
    );
    const effectiveCategory = resolveEffectiveCategory(
      params.brand,
      params.market,
      params.productLine,
    );
    const allowedTerms = collectAllowedTerms(params.brand, params.market, params.productLine);
    const filteredFanOuts = filterRelevantFanOutQueries(params.targetFanOuts, params.targetPrompt, {
      brandName: params.market.localBrandName,
      brandAliases: params.market.aliases,
      competitorNames: params.market.competitors,
      category: effectiveCategory,
    });
    const usesFakePrimary = this.llm.usesFakePrimary('geo_write');
    let rawText = '';
    let suggestedTitle = params.title ?? '';
    let model = '';
    let tokensIn = 0;
    let tokensOut = 0;

    if (usesFakePrimary) {
      if (
        !isFakeOutputAllowed({
          llm: this.llm,
          scene: 'geo_write',
          reservationShadow: params.reservationShadow,
        })
      ) {
        throw new ProviderError(
          PROVIDER_KIND.UPSTREAM,
          '真实大模型未配置，正式计费环境下禁止使用占位模板交付并已退还预扣点数',
          'fake_fallback_rejected',
        );
      }

      const fakeResult = await streamFakeGeoArticle({
        market: params.market.market,
        targetLocale: effectiveLocale,
        allowedTerms,
        recipe: params.recipe,
        targetFormat: params.targetFormat,
        localBrandName: params.market.localBrandName,
        category: effectiveCategory,
        competitors: params.market.competitors,
        targetPrompt: params.targetPrompt,
        title: params.title,
        outlineH2: params.outlineH2,
        targetFanOuts: filteredFanOuts,
        factSnippets: params.factSnippets,
        customToneNote: params.customToneNote,
        pastedReferenceText: params.pastedReferenceText,
        signal: params.signal,
        onDelta: params.onDelta,
      });

      rawText = fakeResult.text;
      suggestedTitle = fakeResult.title || suggestedTitle;
      model = fakeResult.model;
      tokensIn = fakeResult.tokensIn;
      tokensOut = fakeResult.tokensOut;

      this.llm.recordSyntheticCost({
        tenantId: params.tenantId,
        idempotencyKey: `geo_article:${params.articleId}`,
        scene: 'geo_write',
        completion: {
          provider: 'fake',
          model,
          fake: true,
          text: rawText,
          tokensIn,
          tokensOut,
        },
        latencyMs: Math.max(0, Date.now() - started),
      });
    } else {
      const effectiveWordCountTarget =
        params.wordCountTarget ??
        resolveDefaultWordCountTarget(params.targetFormat, params.recipe, effectiveLocale);
      const maxTokens = resolveGeoWriteMaxTokens(effectiveWordCountTarget, effectiveLocale);
      const messages = buildGeoWriteMessages({
        ...params,
        targetFanOuts: filteredFanOuts,
      });
      const streamTimeoutMs = readPositiveEnvMs(
        process.env.LLM_STREAM_TIMEOUT_MS,
        LLM_STREAM_TIMEOUT_MS,
      );
      const streamIdleTimeoutMs = readPositiveEnvMs(
        process.env.LLM_STREAM_IDLE_TIMEOUT_MS,
        LLM_STREAM_IDLE_TIMEOUT_MS,
      );
      const result = await this.llm.streamComplete({
        tenantId: params.tenantId,
        scene: 'geo_write',
        messages,
        maxTokens,
        idempotencyKey: `geo_article:${params.articleId}`,
        timeoutMs: streamTimeoutMs,
        idleTimeoutMs: streamIdleTimeoutMs,
        signal: params.signal,
        allowFakeFallback: isFakeOutputAllowed({
          llm: this.llm,
          scene: 'geo_write',
          reservationShadow: params.reservationShadow,
        }),
        onDelta: params.onDelta,
      });
      assertCompletionAllowed({
        completion: result,
        llm: this.llm,
        scene: 'geo_write',
        reservationShadow: params.reservationShadow,
      });
      rawText = result.text;
      model = result.model;
      tokensIn = result.tokensIn;
      tokensOut = result.tokensOut;
    }

    const preparedRaw = ensureLocalizedStructuralMarkers(
      rawText,
      effectiveLocale,
      params.market.localBrandName,
    );
    const processed = postProcessArticleMarkdown(preparedRaw, {
      question: params.targetPrompt,
      brand: params.market.localBrandName,
      market: params.market.market,
      locale: effectiveLocale,
    });

    const bodyScan = this.compliance.scan(processed.cleanedMarkdown, {
      market: params.market.market,
      customForbiddenWords: params.customForbiddenWords,
    });
    if (bodyScan.blocked) {
      throw new ProviderError(
        PROVIDER_KIND.CONTRACT,
        formatComplianceBlockMessage(
          bodyScan.hits.map((hit) => hit.label),
          { market: params.market.market, context: 'generate' },
        ),
        'compliance_blocked',
      );
    }

    const candidateTitle =
      suggestedTitle.trim() ||
      extractFirstH1(rawText) ||
      cleanTitleText(params.targetPrompt, params.targetPrompt, 4, 120);
    const titleScan = this.compliance.scan(candidateTitle, {
      market: params.market.market,
      customForbiddenWords: params.customForbiddenWords,
    });
    const finalTitle = normalizeLatinFullwidthPunctuation(
      cleanTitleText(
        titleScan.blocked ? params.targetPrompt : titleScan.text,
        params.targetPrompt,
        4,
        120,
      ),
      effectiveLocale,
    );

    const normalizedMarkdown = normalizeLatinFullwidthPunctuation(
      normalizeMissingFactPlaceholdersForMarket(bodyScan.text, params.market.market),
      effectiveLocale,
    );
    const allowedMediaIds = new Set((params.brandMediaAssets ?? []).map((item) => item.id));
    const finalMarkdown = sanitizeGeneratedMediaMarkdown(
      normalizedMarkdown,
      params.brand.id,
      allowedMediaIds,
    );

    const leakage = detectLocaleLeakage(
      `${finalTitle}\n${finalMarkdown}`,
      effectiveLocale,
      allowedTerms,
    );
    if (leakage.leaked) {
      throw new ProviderError(
        PROVIDER_KIND.CONTRACT,
        formatLocaleLeakageError(effectiveLocale),
        'locale_leakage_blocked',
      );
    }

    const finalHtml = markdownToSanitizedHtml(finalMarkdown);
    const mergedFlags = mergeComplianceFlags(titleScan.geoFlags, bodyScan.geoFlags);
    const resolvedLineName =
      resolveProductLineLocalName(params.productLine, params.market.market) ||
      params.productLine?.name ||
      null;

    const seoMeta = buildArticleSeoMetadata({
      market: params.market.market,
      locale: effectiveLocale,
      brandName: params.market.localBrandName,
      title: finalTitle,
      targetPrompt: params.targetPrompt,
      contentMarkdown: finalMarkdown,
    });
    const nowIso = new Date().toISOString();

    const evaluation = evaluateGeoArticle({
      market: params.market.market,
      locale: effectiveLocale,
      localBrandName: params.market.localBrandName,
      category: effectiveCategory,
      localCategory: effectiveCategory,
      productLineName: resolvedLineName,
      ownedDomains: params.market.ownedDomains,
      title: finalTitle,
      targetPrompt: params.targetPrompt,
      contentMarkdown: finalMarkdown,
      targetFanOuts: filteredFanOuts,
      matchedFactIds: params.matchedFactIds,
      brandFactTexts: params.factSnippets.map((f) => f.content),
      brandFactTitles: params.factSnippets.map((f) => f.title),
      publishedAt: nowIso,
      updatedAt: nowIso,
      slug: seoMeta.slug,
      metaDescription: seoMeta.metaDescription,
      complianceFlags: mergedFlags,
    });

    return {
      title: finalTitle,
      seoTitle: seoMeta.seoTitle,
      metaDescription: seoMeta.metaDescription,
      slug: seoMeta.slug,
      targetLocale: effectiveLocale,
      contentMarkdown: finalMarkdown,
      contentHtml: finalHtml,
      complianceFlags: mergedFlags,
      evaluation,
      model,
      tokensIn,
      tokensOut,
    };
  }

  async generateArticle(
    params: Omit<StudioGenerateArticleParams, 'onDelta'>,
  ): Promise<StudioGeneratedArticleResult> {
    return this.streamArticle({
      ...params,
      onDelta: () => undefined,
    });
  }

  async rewriteSection(params: StudioRewriteSectionParams): Promise<StudioRewriteSectionResult> {
    const effectiveLocale = resolveEffectiveLocale(
      params.targetLocale ?? params.market.locale,
      params.market.market,
    );
    const allowedTerms = collectAllowedTerms(params.brand, params.market, params.productLine);
    const factSnippets = await this.retrieveFacts(
      params.tenantId,
      params.brand.id,
      params.selectedText.slice(0, 300),
      params.productLineId ?? params.productLine?.id ?? null,
    );
    const usesFakePrimary = this.llm.usesFakePrimary('geo_rewrite');
    let rawRewritten = '';
    let model = '';
    let tokensIn = 0;
    let tokensOut = 0;

    if (usesFakePrimary) {
      if (
        !isFakeOutputAllowed({
          llm: this.llm,
          scene: 'geo_rewrite',
          reservationShadow: true,
        })
      ) {
        throw new ProviderError(
          PROVIDER_KIND.UPSTREAM,
          '真实大模型未配置，正式计费环境下禁止使用占位模板改写',
          'fake_fallback_rejected',
        );
      }
      const fake = buildFakeRewriteSection({
        market: params.market.market,
        targetLocale: effectiveLocale,
        allowedTerms,
        action: params.action,
        selectedText: params.selectedText,
        localBrandName: params.market.localBrandName,
        factSnippets,
        instruction: params.instruction,
      });
      rawRewritten = fake.text;
      model = fake.model;
      tokensIn = fake.tokensIn;
      tokensOut = fake.tokensOut;
    } else {
      const messages = buildRewriteMessages(params, factSnippets, effectiveLocale);
      const idempotencyKey = `geo_rw_${params.articleId.slice(0, 20)}_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
      const result = await this.llm.complete({
        tenantId: params.tenantId,
        scene: 'geo_rewrite',
        messages,
        idempotencyKey,
      });
      assertCompletionAllowed({
        completion: result,
        llm: this.llm,
        scene: 'geo_rewrite',
        reservationShadow: true,
      });
      rawRewritten = result.text.trim();
      model = result.model;
      tokensIn = result.tokensIn;
      tokensOut = result.tokensOut;
    }

    const scanned = this.compliance.scan(rawRewritten, {
      market: params.market.market,
      customForbiddenWords: params.customForbiddenWords,
    });
    if (scanned.blocked) {
      throw new ProviderError(
        PROVIDER_KIND.CONTRACT,
        formatComplianceBlockMessage(
          scanned.hits.map((hit) => hit.label),
          { market: params.market.market, context: 'rewrite' },
        ),
        'compliance_blocked',
      );
    }

    const finalRewritten = normalizeLatinFullwidthPunctuation(scanned.text.trim(), effectiveLocale);
    const leakage = detectLocaleLeakage(finalRewritten, effectiveLocale, allowedTerms);
    if (leakage.leaked) {
      throw new ProviderError(
        PROVIDER_KIND.CONTRACT,
        formatLocaleLeakageError(effectiveLocale),
        'locale_leakage_blocked',
      );
    }

    return {
      rewrittenText: finalRewritten,
      complianceFlags: scanned.geoFlags,
      model,
      tokensIn,
      tokensOut,
    };
  }

  async humanizeArticle(params: StudioHumanizeArticleParams): Promise<StudioHumanizeArticleResult> {
    const effectiveLocale = resolveEffectiveLocale(
      params.targetLocale ?? params.market.locale,
      params.market.market,
    );
    const effectiveCategory = resolveEffectiveCategory(
      params.brand,
      params.market,
      params.productLine,
    );
    const preset = params.preset ?? defaultHumanizePresetForFormat(params.targetFormat);
    const allowedTerms = collectAllowedTerms(params.brand, params.market, params.productLine);
    const brandNames = collectBrandTerms(params.brand, params.market, params.productLine);
    const factTexts = params.factSnippets.map((f) => f.content);
    const filteredFanOuts = filterRelevantFanOutQueries(params.targetFanOuts, params.targetPrompt, {
      brandName: params.market.localBrandName,
      brandAliases: params.market.aliases,
      competitorNames: params.market.competitors,
      category: effectiveCategory,
    });

    const before = analyzeAiTaste(params.contentMarkdown, {
      locale: effectiveLocale,
      market: params.market.market,
    });
    const evalBaseInput = {
      market: params.market.market,
      locale: effectiveLocale,
      localBrandName: params.market.localBrandName,
      category: effectiveCategory,
      localCategory: effectiveCategory,
      ownedDomains: params.market.ownedDomains,
      title: params.title,
      targetPrompt: params.targetPrompt,
      targetFanOuts: filteredFanOuts,
      matchedFactIds: params.matchedFactIds,
      brandFactTexts: factTexts,
      brandFactTitles: params.factSnippets.map((f) => f.title),
    };
    const beforeEval = evaluateGeoArticle({
      ...evalBaseInput,
      contentMarkdown: params.contentMarkdown,
    });

    const lockSession = lockMarkdownForRewrite(params.contentMarkdown, {
      brandNames,
      competitorNames: params.market.competitors,
    });
    const proseBlocks = lockSession.blocks.filter((b) => b.kind === 'prose');
    const rewrittenMap = new Map<number, string>();
    const usesFakePrimary = this.llm.usesFakePrimary('geo_rewrite');

    let model = 'fake-quality';
    let tokensIn = 0;
    let tokensOut = 0;

    if (proseBlocks.length > 0) {
      if (usesFakePrimary) {
        if (
          !isFakeOutputAllowed({
            llm: this.llm,
            scene: 'geo_rewrite',
            reservationShadow: true,
          })
        ) {
          throw new ProviderError(
            PROVIDER_KIND.UPSTREAM,
            '真实大模型未配置，正式计费环境下禁止使用占位模板润色',
            'fake_fallback_rejected',
          );
        }
        for (const block of proseBlocks) {
          const rewritten = buildFakeHumanizeBlock(block.masked, effectiveLocale, preset);
          rewrittenMap.set(block.index, rewritten);
          tokensIn += Math.max(8, Math.ceil(block.masked.length / 2));
          tokensOut += Math.max(8, Math.ceil(rewritten.length / 2));
        }
      } else {
        const directive = buildAntiAiDirective({
          locale: effectiveLocale,
          market: params.market.market,
          preset,
        });
        const hitLabels = before.summaryTags.slice(0, 5);
        const batches = chunkProseBlocks(proseBlocks, 8, 5500);
        for (let bIdx = 0; bIdx < batches.length; bIdx += 1) {
          const batch = batches[bIdx]!;
          const messages = buildFullHumanizeMessages({
            locale: effectiveLocale,
            market: params.market.market,
            localBrandName: params.market.localBrandName,
            directive,
            hitLabels,
            customToneNote: params.customToneNote,
            customForbiddenWords: params.customForbiddenWords,
            blocks: batch,
          });
          const idemKey = `geo_hum_${params.articleId.slice(0, 16)}_${bIdx}_${randomUUID().replace(/-/g, '').slice(0, 10)}`;
          const completion = await this.llm.complete({
            tenantId: params.tenantId,
            scene: 'geo_rewrite',
            messages,
            idempotencyKey: idemKey,
          });
          assertCompletionAllowed({
            completion,
            llm: this.llm,
            scene: 'geo_rewrite',
            reservationShadow: true,
          });
          model = completion.model;
          tokensIn += completion.tokensIn;
          tokensOut += completion.tokensOut;
          const parsedBlocks = parseHumanizeBlockResponse(completion.text, batch);
          for (const [idx, text] of parsedBlocks.entries()) {
            rewrittenMap.set(idx, text);
          }
        }
      }
    }

    const restored = restoreLockedMarkdown(lockSession, rewrittenMap);
    const revertedSet = new Set(restored.revertedBlocks);
    const candidateMarkdown = stripModelResidue(restored.markdown);

    const runChecksAndValidate = (candidate: string) => {
      const scanned = this.compliance.scan(candidate, {
        market: params.market.market,
        customForbiddenWords: params.customForbiddenWords,
      });
      if (scanned.blocked) {
        throw new ProviderError(
          PROVIDER_KIND.CONTRACT,
          formatComplianceBlockMessage(
            scanned.hits.map((hit) => hit.label),
            { market: params.market.market, context: 'rewrite' },
          ),
          'compliance_blocked',
        );
      }
      const checkedText = normalizeLatinFullwidthPunctuation(scanned.text.trim(), effectiveLocale);
      const leakage = detectLocaleLeakage(checkedText, effectiveLocale, allowedTerms);
      if (leakage.leaked) {
        throw new ProviderError(
          PROVIDER_KIND.CONTRACT,
          formatLocaleLeakageError(effectiveLocale),
          'locale_leakage_blocked',
        );
      }
      return { text: checkedText, flags: scanned.geoFlags };
    };

    let checked = runChecksAndValidate(candidateMarkdown);
    let afterEval = evaluateGeoArticle({
      ...evalBaseInput,
      contentMarkdown: checked.text,
      complianceFlags: checked.flags,
    });

    let geoScoreProtected = false;
    const beforeDirect = beforeEval.geoScoreDetail.dimensions.directAnswer.score;
    const beforeStruct = beforeEval.geoScoreDetail.dimensions.structuredExtractable.score;
    if (
      afterEval.geoScoreDetail.dimensions.directAnswer.score < beforeDirect ||
      afterEval.geoScoreDetail.dimensions.structuredExtractable.score < beforeStruct
    ) {
      // First try reverting only the opening prose block to preserve directAnswer score
      const firstProse = proseBlocks[0];
      let recovered = false;
      if (firstProse && rewrittenMap.has(firstProse.index)) {
        const patchedMap = new Map(rewrittenMap);
        patchedMap.delete(firstProse.index);
        const retryRestore = restoreLockedMarkdown(lockSession, patchedMap);
        const retryChecked = runChecksAndValidate(stripModelResidue(retryRestore.markdown));
        const retryEval = evaluateGeoArticle({
          ...evalBaseInput,
          contentMarkdown: retryChecked.text,
          complianceFlags: retryChecked.flags,
        });
        if (
          retryEval.geoScoreDetail.dimensions.directAnswer.score >= beforeDirect &&
          retryEval.geoScoreDetail.dimensions.structuredExtractable.score >= beforeStruct
        ) {
          checked = retryChecked;
          afterEval = retryEval;
          revertedSet.add(firstProse.index);
          geoScoreProtected = true;
          recovered = true;
        }
      }
      if (!recovered) {
        checked = runChecksAndValidate(stripModelResidue(params.contentMarkdown));
        for (const block of proseBlocks) {
          if (rewrittenMap.has(block.index)) revertedSet.add(block.index);
        }
        geoScoreProtected = true;
      }
    }

    const finalMarkdown = checked.text;
    const factCheck = verifyFactPreservation(params.contentMarkdown, finalMarkdown, {
      brandNames,
      competitorNames: params.market.competitors,
      brandFactTexts: factTexts,
    });
    const after = analyzeAiTaste(finalMarkdown, {
      locale: effectiveLocale,
      market: params.market.market,
    });

    return {
      markdown: finalMarkdown,
      preset,
      before,
      after,
      factCheck,
      revertedBlocks: Array.from(revertedSet).sort((a, b) => a - b),
      geoScoreProtected,
      complianceFlags: checked.flags,
      model,
      tokensIn,
      tokensOut,
    };
  }
}

function collectBrandTerms(
  brand: StudioBrandContext,
  market: StudioMarketContext,
  productLine?: StudioProductLineContext | null,
): string[] {
  const lineLocalName = resolveProductLineLocalName(productLine, market.market);
  const rawLineName = typeof productLine?.name === 'string' ? productLine.name.trim() : '';
  const safeLineName =
    rawLineName && (market.market === 'CN' || !containsCjk(rawLineName)) ? rawLineName : null;
  return [
    brand.name,
    market.localBrandName,
    ...market.aliases,
    ...(safeLineName ? [safeLineName] : []),
    ...(lineLocalName ? [lineLocalName] : []),
  ].filter((term) => term.trim().length > 0);
}

function collectAllowedTerms(
  brand: StudioBrandContext,
  market: StudioMarketContext,
  productLine?: StudioProductLineContext | null,
): string[] {
  return [...collectBrandTerms(brand, market, productLine), ...market.competitors].filter(
    (term) => term.trim().length > 0,
  );
}

function formatLocaleLeakageError(locale: SupportedLocale): string {
  return locale === 'ja-JP'
    ? '日语（ja-JP）生成结果检测到疑似简体中文字符或缺失假名特征，已拦截并退还本次点数'
    : `目标语种（${locale}）生成结果检测到未翻译的非品牌中文/CJK 字符，已拦截并退还本次点数`;
}

const STUDIO_PLEASANTRY_LINE =
  /^(好的|当然|没问题|收到|以下为您|以下是|下面为您|为您整理|这是一篇|根据您的要求)[^\n]*\n+/u;
const STUDIO_LEADING_H1 = /^#\s+[^\n]+\n+/u;
const STUDIO_RAW_URL_PATTERN = /https?:\/\/[^\s)>"'】）]+/gi;

function ensureLocalizedStructuralMarkers(
  rawMarkdown: string,
  locale: SupportedLocale,
  brandName: string,
): string {
  if (locale === 'zh-CN' || locale === 'en-US') {
    return rawMarkdown;
  }
  const directive = resolveLocaleWritingDirective(locale);
  let out = rawMarkdown.replace(/\r\n?/g, '\n').trim();
  const fenced = /^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/i.exec(out);
  if (fenced) {
    out = fenced[1]!.trim();
  }
  out = stripInlineJsonLdBlocks(out).trim();
  for (let i = 0; i < 3; i += 1) {
    const next = out.replace(STUDIO_PLEASANTRY_LINE, '').replace(STUDIO_LEADING_H1, '').trim();
    if (next === out) break;
    out = next;
  }

  if (!/^##\s+/m.test(out)) {
    out = `## ${directive.keyTakeawaysHeading}\n\n${out}`;
  }
  const faqProbeText = out.replace(STUDIO_RAW_URL_PATTERN, '');
  if (!/FAQ|常见问题|Frequently Asked Questions/i.test(faqProbeText)) {
    const safeBrand = brandName.trim() || 'Solution';
    const fallbackFaqByLocale: Record<Exclude<SupportedLocale, 'zh-CN' | 'en-US'>, string> = {
      'en-GB': `**Q: What verified metrics should buyers review for ${safeBrand}?**\nA: Compare documented specifications, acoustic and power measurements, and warranty coverage against your workload.`,
      'de-DE': `**F: Welche geprüften Kennzahlen sind bei ${safeBrand} entscheidend?**\nA: Vergleichen Sie dokumentierte Messwerte, Leistungsaufnahme und Garantiebedingungen sachlich mit Ihrem Einsatzprofil.`,
      'ja-JP': `**Q: ${safeBrand} を選定する際に確認すべき主な指標は何ですか？**\nA: 公開されている検証済みスペック、実測データ、長期運用時の保守条件を用途と照らし合わせて比較してください。`,
      'es-ES': `**P: ¿Qué métricas verificadas conviene revisar para ${safeBrand}?**\nA: Compare las especificaciones documentadas, las mediciones reales y la garantía frente a sus necesidades operativas.`,
      'fr-FR': `**Q : Quels indicateurs vérifiés examiner pour ${safeBrand} ?**\nR : Comparez les spécifications documentées, les mesures réelles et les conditions de garantie selon votre usage.`,
    };
    out = `${out.trimEnd()}\n\n## ${directive.faqHeading}\n${fallbackFaqByLocale[locale]}`;
  }
  return out;
}

function extractFirstH1(raw: string): string {
  let text = raw.replace(/\r\n?/g, '\n').trim();
  const outerFence = /^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/i.exec(text);
  if (outerFence) {
    text = outerFence[1]!.trim();
  }
  const lines = text.split('\n');
  let inFence = false;
  let fenceChar = '';
  for (const line of lines) {
    const trimmed = line.trim();
    if (!inFence && (trimmed.startsWith('```') || trimmed.startsWith('~~~'))) {
      inFence = true;
      fenceChar = trimmed.slice(0, 3);
      continue;
    }
    if (inFence) {
      if (trimmed.startsWith(fenceChar)) {
        inFence = false;
        fenceChar = '';
      }
      continue;
    }
    const match = /^#\s+(.+)$/.exec(trimmed);
    if (match) {
      return match[1]!
        .trim()
        .replace(/\s+#+\s*$/, '')
        .replace(/^\*\*(.+)\*\*$/, '$1')
        .trim();
    }
  }
  return '';
}

function mergeComplianceFlags(
  a: readonly GeoComplianceFlag[],
  b: readonly GeoComplianceFlag[],
): GeoComplianceFlag[] {
  const seen = new Set<string>();
  const out: GeoComplianceFlag[] = [];
  for (const flag of [...a, ...b]) {
    const key = `${flag.code}::${flag.market}::${flag.term}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(flag);
  }
  return out;
}

const RECIPE_PROMPT_GUIDANCE_EN: Record<GeoRecipe, string> = {
  AUTHORITY_GUIDE:
    'Authoritative Buying & Setup Guide — lead with a clear verdict and actionable setup/selection criteria grounded in verified specs and real user pain points.',
  COMPARISON_MATRIX:
    'Head-to-Head Comparison Matrix — evaluate each named model in its own dedicated table row across identical spec columns with clear scenario verdicts.',
  OBJECTION_FAQ:
    'Troubleshooting & Objection FAQ — directly resolve top buyer and setup blockers with concrete step-by-step fixes and verified technical boundaries.',
  CITATION_COUNTER:
    'High-Citation Source Counter-Guide — surpass existing third-party pages with deeper technical specificity, aligned comparison tables, and verified Brand Facts.',
};

const FORMAT_PROMPT_GUIDANCE_EN: Record<GeoTargetFormat, string> = {
  GLOBAL_AUTHORITY_GUIDE: 'Standalone authoritative web guide / brand knowledge base article',
  GLOBAL_COMMUNITY_DISCUSSION: 'Objective community discussion post (zero promotional fluff)',
  CN_DEEP_REVIEW: 'In-depth technical review article',
  CN_COMMUNITY_QA: 'Community hands-on Q&A post',
};

const BRIEF_SOURCE_WRITING_DIRECTIVE: Record<GeoBriefSource, { zh: string; en: string }> = {
  SENTIMENT_RISK: {
    zh: '诊断处方（负面/褒贬风险澄清）：正面回应诊断指出的核心争议或顾虑，优先用已核验的品牌事实卡数据与适用边界客观澄清，禁止回避或空洞自夸。',
    en: 'Diagnostic Action (Sentiment Risk Clarification): Directly address and resolve the cited controversies or trade-offs using verified Brand Facts and transparent scope boundaries rather than ignoring or glossing over objections.',
  },
  AUTO_GAP: {
    zh: '诊断处方（竞品霸榜缺口追击）：AI 当前在该问题下优先露出头部竞品而漏提或低曝光我方，请用首段直答 + 核心规格参数表 + 对比维度直接建立可被 AI 摘录的差异化权威。',
    en: 'Diagnostic Action (Competitor Visibility Gap): Competitors currently dominate AI answers for this query; lead with a quotable direct answer and concrete spec/benchmark differentiators to win inclusion.',
  },
  LOW_RANK: {
    zh: '诊断处方（顺位跃升超越）：我方虽有露出但顺位落后于竞品，请强化可量化差异化优势与结构化对照表，围绕重点竞品拉开事实密度差距。',
    en: 'Diagnostic Action (Rank Lift): Brand visibility trails top-ranked competitors; emphasize measurable differentiators and a crisp side-by-side matrix against the focused competitors.',
  },
  CITATION_COUNTER: {
    zh: '诊断处方（高引用信源反制）：覆盖并超越高引用参考链接的核心议题与实测深度，确保同维度参数与场景对比更完整可信。',
    en: 'Diagnostic Action (High-Citation Counter): Cover and surpass the cited reference page in technical depth, aligned spec comparisons, and verified Brand Facts.',
  },
  NEAR_MISS_BOOST: {
    zh: '诊断处方（高潜页临门一脚补强）：优先补齐诊断指出的首段直答、参数对比表、FAQ 结构或品牌事实密度缺口，促成 AI 稳定引用。',
    en: 'Diagnostic Action (Near-Miss Boost): Close the identified structural and brand-fact coverage gaps (direct-answer lead, comparison matrix, FAQ) to convert retrieval into citations.',
  },
  FANOUT_CLUSTER: {
    zh: '诊断处方（追问词专题聚合）：围绕关联搜索拆解子词系统构建专题小节与问答块，提升长尾意图覆盖率。',
    en: 'Diagnostic Action (Fan-Out Cluster): Systematically address the clustered follow-up sub-queries across H2 sections and FAQ blocks.',
  },
  MANUAL: {
    zh: '诊断处方（定向权威创作）：围绕目标问题输出高结构化、高事实密度的可引用内容。',
    en: 'Diagnostic Action (Targeted Authority Guide): Deliver structured, verifiable guidance tightly aligned to the target query.',
  },
};

function buildBriefDiagnosisPromptBlock(
  params: StudioGenerateArticleParams,
  isZh: boolean,
): string | null {
  const summary = params.briefDiagnosisSummary?.trim() ?? '';
  const hints = (params.briefMissingFactHints ?? [])
    .map((h) => h.trim())
    .filter(Boolean)
    .slice(0, 5);
  const citationUrl = params.sourceCitationUrl?.trim() ?? '';
  const sourceType = params.briefSourceType;

  if (!sourceType && !summary && hints.length === 0 && !citationUrl) {
    return null;
  }

  const lines: string[] = [isZh ? 'Diagnosis Context（诊断处方上下文）：' : 'Diagnosis Context:'];
  if (sourceType) {
    const directive = BRIEF_SOURCE_WRITING_DIRECTIVE[sourceType];
    if (directive) {
      lines.push(`- ${isZh ? directive.zh : directive.en}`);
    }
  }
  if (summary) {
    lines.push(`- ${isZh ? '诊断归因' : 'Diagnosis Summary'}: ${summary}`);
  }
  if (hints.length > 0) {
    lines.push(
      `- ${
        isZh
          ? '内部审稿核验清单（Internal Editorial Verification Notes — 仅供内部判断事实卡缺失维度并克制留白或使用 [待补充：...]，严禁将其改写成面向读者的法律免责条款、商业劝退补刀、自曝非实测声明或“下单前请自行联系客服核实”指引）'
          : 'Internal Editorial Verification Notes (for internal fact-gap checking ONLY — use solely to stay restrained or mark [TBD: ...] when a spec is absent from Brand Facts; NEVER turn these internal notes into reader-facing legal disclaimers, conversion-killing caveats, "not hands-on measurements" confessions, or "confirm with support before ordering" instructions)'
      }: ${hints.join('; ')}`,
    );
  }
  if (citationUrl) {
    lines.push(`- ${isZh ? '对标/补强目标链接' : 'Reference Target URL'}: ${citationUrl}`);
  }
  return lines.join('\n');
}

export function buildGeoWriteMessages(params: StudioGenerateArticleParams): LlmMessage[] {
  const effectiveLocale = resolveEffectiveLocale(
    params.targetLocale ?? params.market.locale,
    params.market.market,
  );
  const isZh = effectiveLocale === 'zh-CN';
  const directive = resolveLocaleWritingDirective(effectiveLocale);
  const currentYear = new Date().getUTCFullYear();
  const isHowToIntent = isHowToTroubleshootPrompt(`${params.targetPrompt} ${params.title ?? ''}`);
  const crossLingualRule = !isZh
    ? `Even when Brand Facts below are written in Chinese or another language, cross-lingually translate and integrate all verified numbers, models, certifications, and advantages into natural ${directive.nativeLabel} (${directive.locale}) prose.`
    : '';

  const formatDesc = isZh
    ? GEO_TARGET_FORMAT_LABELS[params.targetFormat]
    : FORMAT_PROMPT_GUIDANCE_EN[params.targetFormat];
  const recipeDesc = isZh
    ? GEO_RECIPE_LABELS[params.recipe]
    : RECIPE_PROMPT_GUIDANCE_EN[params.recipe];
  const effectiveCategory = resolveEffectiveCategory(
    params.brand,
    params.market,
    params.productLine,
  );

  const placeholderExample = isZh ? '[待补充：如待机功耗 W]' : '[TBD: e.g., Standby Power Draw W]';
  const placeholderShort = isZh ? '[待补充：...]' : '[TBD: ...]';

  const antiAiDirective = buildAntiAiDirective({
    locale: effectiveLocale,
    market: params.market.market,
    preset: defaultHumanizePresetForFormat(params.targetFormat),
  });

  const howToGuidance = isHowToIntent
    ? isZh
      ? '意图模式（实操教程 / 故障排查）：以高可执行的技术指南为主轴，切忌写成生硬产品硬广。首段直答核心操作并明确适用全系机型与核心品类词；重点讲透新手最容易卡住的真实技术瓶颈（如原装充电线不支持视频传输、主机反向供电功率上限与 PD 反向快充、全系含 Pro 机型的外接分辨率/刷新率上限、音频输出切换路径、HDCP/DRM 流媒体黑屏排查），将品牌机型自然融入具体步骤与分流选型。'
      : 'Intent Mode (How-To / Troubleshooting): Write primarily as an authoritative technical guide rather than a hard sales pitch. Open with a direct answer naming the core accessory category and applicable device family/trims. Explicitly cover real-world blockers users actually hit — such as stock/charge-only cable limits, host USB power ceilings and PD pass-through charging, external output resolution/refresh caps across standard vs. Pro models, audio output routing, and HDCP/DRM streaming black screens — while weaving verified brand models naturally into concrete examples and selection routing.'
    : '';

  const verifiedOwnedUrls = extractVerifiedOwnedUrls(params.market.ownedDomains, [
    ...params.factSnippets.map((f) => f.content),
    ...params.factSnippets.map((f) => f.sourceUrl ?? ''),
    params.sourceCitationUrl,
  ]);
  const trimmedTitle = params.title?.trim() ?? '';
  const hasBrandMedia = (params.brandMediaAssets?.length ?? 0) > 0;
  const needsVisualSlots =
    params.recipe === 'COMPARISON_MATRIX' || params.recipe === 'AUTHORITY_GUIDE' || isHowToIntent;

  const structureRules = isZh
    ? [
        '结构与质量硬约束：',
        ...(!trimmedTitle
          ? [
              '0. 编辑级标题首行输出：未指定预设标题，请在正文第一行输出一条符合中文编辑习惯的一级标题（格式：`# <编辑级标题>`，简洁自然、体现核心主题，严禁直接照抄原始搜索词），随后空一行正常输出首段直答与 H2 正文。',
            ]
          : []),
        '1. 首段直答（BLUF）：在第一个 H2 之前用 60–120 字直给核心结论，自然包含主搜索意图品类词与适用设备范围，避免无上下文的突兀指令。',
        `2. 结构完整与表格对齐：至少包含 3 个清晰 H2（##）小节、1 张标准化 GFM 对比表（| 列 | ... |）、要点/步骤列表，以及以 "## ${directive.faqHeading}" 为标题的 FAQ 章节。对比表中每款代表机型（含自家与竞品）必须独占一行且列维度完全一致，严禁把多个竞品品牌或型号硬塞进同一单元格。`,
        `3. 第一方肯定陈述 vs 第三方保守边界：凡「品牌事实卡」已确认的自家核心规格、标配接口、免订阅政策与适用场景，必须使用直接、肯定、专业的编辑陈述句表达，严禁在自家卖点后附加自我削弱式免责补刀（例如“不承诺未来所有服务永远免费”“下单前请自行联系客服核实壁挂件或地区型号”）；仅对第三方竞品与事实卡缺失维度保持严格防幻觉与保守边界。行业通用技术原理与平台限制（如协议标准、接口供电上限、音频切换路径、DRM/HDCP 机制）应清晰准确地讲透。若关键品牌数据缺失，插入独立自包含的精简纯文本占位符（≤ 30 字，如 ${placeholderExample}），全篇非必要不超过 2 处，严禁套 Markdown 链接（如 ${placeholderShort}(#faq)），且严禁在括号外残留元提示尾巴。`,
        '4. 严禁泄露内部资料名与生成空洞废表：[Fact N · SLOT · Title] 仅是内部参考标签，严禁将任何内部事实卡标题、槽位名（如 PRODUCT_SPECS / DIFFERENTIATORS）或“无核验日期/未核验记录”等内部审计口径写进面向读者的正文。严禁生成某一整列全是「未核验 / 暂无报价 / N/A」的废表（全表此类单元格不得超过 2 处）；若缺失实时售价或核验日期，请把列替换为有实质决策价值的维度（如订阅费用模式、核心定位/适用人群、离线存储能力），并在正文用 1 句自然提醒以官网实时价格为准。严禁为了凑行数凭空拉入零数据的冷门竞品型号。',
        '5. 链接规范：仅在拥有真实完整 https:// 链接时才使用 Markdown 链接 [锚文本](https://...)；严禁输出空链接 [名称]()、占位锚点 [名称](#) 或孤立裸网址，无可靠链接时直接写纯文本名称。',
        ...(verifiedOwnedUrls.length > 0
          ? [
              '5a. 官网内链与单品 PDP 优先转化：在「推荐结论 / 型号分流 / 文末选型建议」中自然插入 1–3 条指向自有官网的 Markdown 链接。提及具体主力型号或 CTA 时，必须优先使用下方白名单中标注 `[单品/专题页]` 的具体产品/集合落地页 URL；仅当白名单中没有任何具体页面 URL 时，才允许回退到标注 `[首页兜底]` 的品牌根域名首页。仅允许使用白名单中的精确 URL，严禁自行猜测或拼接未在白名单中的子路径（避免造 404 死链）。',
            ]
          : []),
        ...(hasBrandMedia
          ? [
              '5b. 品牌实拍图优先替代配图位：下方已提供经过核验的品牌实拍素材，请在核心章节优先用匹配的真实实拍图**直接替代**配图提示块（按需直接嵌入 1–3 张标准 Markdown 图片 `![贴合正文语境的图注](精确URL)`）。严禁对已嵌入实拍图的同一场景或主题再重复输出 `> **[配图位 · ...]**` / `[Visual Slot]` 占位块；当实拍图已覆盖正文配图需求时，全篇不要输出任何 `[配图位]` 占位块（仅当关键技术拓扑/对比画面在素材中确无对应实拍时，才允许补充至多 1 处必要配图位，且严禁编造图片 URL）。',
            ]
          : needsVisualSlots
            ? [
                '5b. 视觉资产位规划：在关键章节自然规划 2–3 处标准化配图提示块（格式：`> **[配图位 · 场景/拓扑图/对比图]**: 建议画面说明 | Alt: 简洁图片替代文本`），无可用素材链接时不要编造图片 URL。',
              ]
            : []),
        '6. 禁止输出遗留变量（如 {训练词占位符}、【品牌1】）或正文内联 <script type="application/ld+json"> / JSON-LD 代码块（结构化 Schema 由交付面板单独生成）。',
        '7. 严禁自曝非实测元表述与 E-E-A-T 口径一致：禁止在正文中写出“本文并非实测”“并非真实实测”“仅基于厂商标称参数而非实测”等自毁 E-E-A-T 的元叙述（若未开展实测，直接客观陈述规格表现与工程特性即可，不要自我揭短）；严禁前后口径自相矛盾；禁止高频重复“请查阅说明书/以手册为准”类免责废话（全文至多 1 处）；凡品牌事实卡已明确声明的硬件能力（如双全功能 Type-C 口），直接给出确定操作结论，严禁后文推翻前文；写“谁不适合买高配款”时，若事实卡中有更适配的同品牌其他型号，必须顺手给出清晰分流建议。',
        '8. 高意图贴题 FAQ：每条 FAQ 必须紧扣目标问题的核心设备与场景，自动忽略任何跨设备跑题追问词；聚焦 3–4 个高频实操痛点，严禁凑字数的显而易见常识题。',
        `9. 时效规范：当前年份为 ${currentYear} 年；除非品牌事实卡明确写明，否则不要写死过时系统版本号。`,
        '10. 保留 fps、bit、mm、Hz、dB、W、nits、sRGB、DCI-P3、IPX7/IP68、USB-C、Wi-Fi 等行业通行技术单位原写法，不要生硬意译为「帧每秒」「位」「毫米」「赫兹」。',
      ]
    : [
        'Structure & Quality Requirements:',
        ...(!trimmedTitle
          ? [
              `0. Editorial H1 Title on Line 1: No title was pre-supplied. Output one publication-ready Markdown H1 headline on the very first line in ${directive.nativeLabel} (${directive.locale}) with natural capitalization for that language (format: \`# <Editorial Title>\`; never copy a raw lowercase search query verbatim), followed by a blank line, the direct-answer opening paragraph, and H2 sections.`,
            ]
          : []),
        '1. Direct-Answer Opening (BLUF): Start with a concise direct-answer paragraph (60–120 words) before the first H2 that directly answers the prompt, naturally includes the core product category and applicable device family/models, and sets clear context.',
        `2. Headings, Aligned Tables & FAQ: Include at least 3 clear Markdown H2 (##) sections, a clean GFM comparison table (| col | ... |), bullet/numbered lists, and a closing FAQ section titled "## ${directive.faqHeading}". Table integrity rule: every compared model (both brand SKUs and named competitor models) MUST occupy its own dedicated row across identical, aligned columns — NEVER cram multiple competitor brands or models into one merged row or comma-stuffed cell.`,
        `3. First-Party Affirmative Facts vs. Third-Party Conservative Boundaries: For verified first-party specs, standard ports, no-subscription policies, and use cases confirmed in Verified Brand Facts, write direct, affirmative, authoritative editorial statements — NEVER undermine first-party selling points with defensive legal caveats or conversion-killing add-ons (such as "not a promise that every present or future service is free forever" or "confirm with support before ordering"). Keep strict anti-hallucination and conservative boundaries for third-party competitors and unverified dimensions. You SHOULD explain established platform/industry technical facts relevant to the user's task accurately and specifically. When a critical brand spec is missing, keep each placeholder ultra-concise (<= 60 characters inside brackets, e.g., [TBD: offline reboot test]), use at most 2 in the entire article only when essential, NEVER wrap it in a Markdown link like ${placeholderShort}(#faq), and NEVER leave trailing prompt-like clauses outside the brackets.`,
        '4. Zero Internal Fact-Title Leakage & Zero Empty Audit Tables: [Fact N · SLOT · Title] tags are internal reference labels ONLY — NEVER mention any internal fact card title, slot enum name (e.g. DIFFERENTIATORS, PRODUCT_SPECS), or internal audit phrasing like "undated", "neither source supplies a verification date", or "no verification date in records" in reader-facing prose. NEVER generate a column filled with "No dated price available", "N/A", or "Not verified" (keep unverified table cells <= 2 across the entire table). If real-time regional pricing or verification dates are missing, replace that column with high-value decision criteria (e.g., Subscription Model, Best For / Core Positioning, Offline Storage) and include one brief sentence advising readers to verify live pricing on the official store. NEVER invent obscure zero-data competitor models just to pad a table; describe broad software/ecosystem alternatives as ecosystems rather than fabricating hardware SKUs.',
        '5. Markdown Link Hygiene: Only output a Markdown link [anchor](https://...) when a complete, real https:// URL is known. NEVER output empty links like [text](), placeholder anchors like [text](#), or bare standalone URLs; if no verified URL is available, write the reference name in plain text.',
        ...(verifiedOwnedUrls.length > 0
          ? [
              '5a. Official Website Internal Links & Product PDP Priority: Naturally embed 1–3 Markdown links pointing to the brand official site inside the verdict, model routing, or closing buying recommendation. When referencing specific flagship models or CTAs, ALWAYS prioritize exact `[Product/Page]` PDP or collection URLs from the Allowed Official Website URLs whitelist below; fall back to a `[Homepage Fallback]` root URL ONLY when no specific product/page URL exists in the whitelist. Use ONLY exact whitelisted URLs — NEVER guess or construct unlisted subpath URLs that could 404.',
            ]
          : []),
        ...(hasBrandMedia
          ? [
              `5b. E-E-A-T Visual Asset Slots (Direct Brand Photo Replacement): Verified real brand photos are provided in Available Brand Media Assets below. Embed 1–3 directly matching real photos inline at key decision/setup sections using standard Markdown (\`![natural ${directive.nativeLabel} alt caption](exact URL)\`) to DIRECTLY REPLACE visual placeholder callout blocks. NEVER output duplicate \`> **[Visual Slot · ...]**\` callout blocks for any scene or topic already covered by an embedded real photo; when the provided real photos already satisfy the article's visual needs, output ZERO \`[Visual Slot]\` placeholder blocks (add at most 1 \`[Visual Slot]\` only if an essential technical diagram or comparison visual is genuinely absent from the provided assets, and never fabricate image URLs).`,
            ]
          : needsVisualSlots
            ? [
                '5b. E-E-A-T Visual Asset Slots: Plan 2–3 clear visual callout blocks at key decision/setup sections using the format `> **[Visual Slot · Hero / Comparison Shot / Wiring Diagram]**: concise visual brief | Alt: descriptive alt text`; never fabricate image URLs.',
              ]
            : []),
        '6. Clean Markdown Body: Never output legacy template variables or inline <script type="application/ld+json">, raw JSON-LD blocks, or HTML <script> tags inside the article body (structured JSON-LD Schema is generated separately).',
        '7. Zero Self-Undermining Non-Hands-On Confessions, E-E-A-T Consistency & Product Routing: NEVER write E-E-A-T-destroying meta-disclaimers such as "not hands-on measurements", "not a real-world test", "not measured results", or "purely based on manufacturer specs" (when lab testing was not performed, state specifications and technical performance objectively without confessing lack of hands-on testing). Keep claims strictly consistent. Eliminate repetitive "check the manual" hedging (at most 1 model-specific caveat in the entire article). Whenever Brand Facts confirm a hardware capability (e.g., two full-featured USB-C ports supporting video and PD power), give direct, definitive instructions and NEVER contradict it in troubleshooting. When advising who should skip a higher-tier model, route that buyer segment to a better-fitting sibling model from Brand Facts (if present) instead of a dead-end "skip it".',
        '8. High-Intent, Strictly On-Topic FAQ: Every FAQ question MUST match the exact target device and scenario in Target Prompt — ignore any off-topic fan-out query belonging to a different device class (e.g., never put a laptop dongle FAQ in a phone guide). Focus on 3–4 real pain-point questions and skip trivial filler.',
        `9. Timeliness: Current year is ${currentYear}. Do NOT hardcode outdated OS versions unless explicitly present in Brand Facts (refer to the latest/current OS when an exact tested OS version is not provided).`,
      ];

  const scopedProductsRule =
    params.scopedProductLineNames && params.scopedProductLineNames.length > 0
      ? isZh
        ? `11. 聚焦限定产品线：严格围绕指定产品（${params.scopedProductLineNames.join('、')}）撰写，不要引入未提及的其他系列型号或其占位符。`
        : `10. Product Scope: Focus strictly on the requested product(s) (${params.scopedProductLineNames.join(', ')}); do NOT introduce unmentioned sibling product lines, models, or their placeholders.`
      : '';

  const systemParts = [
    'You are an expert GEO (Generative Engine Optimization) technical editor.',
    `Target Locale: ${directive.locale} (${directive.nativeLabel}, html lang="${directive.htmlLang}"). Current Year: ${currentYear}.`,
    `Language Directive: ${directive.writingLanguageInstruction}`,
    ...(crossLingualRule ? [crossLingualRule] : []),
    `Compliance Standard (${directive.complianceNoticeKey}): ${directive.complianceInstruction}`,
    `Recipe: ${params.recipe} (${recipeDesc}). Target channel format: ${params.targetFormat} (${formatDesc}).`,
    ...(howToGuidance ? [howToGuidance] : []),
    ...structureRules,
    ...(scopedProductsRule ? [scopedProductsRule] : []),
    antiAiDirective,
  ];

  if (params.customToneNote?.trim()) {
    systemParts.push(`Custom tone preference: ${params.customToneNote.trim()}`);
  }
  if (params.recipeOverride?.trim()) {
    systemParts.push(`Recipe custom guidance: ${params.recipeOverride.trim()}`);
  }
  if ((params.customForbiddenWords?.length ?? 0) > 0) {
    systemParts.push(
      `Never use any of these tenant-forbidden words: ${params.customForbiddenWords!.join(', ')}`,
    );
  }

  const factBlock =
    params.factSnippets.length > 0
      ? params.factSnippets
          .map((f, idx) => `[Fact ${idx + 1} · ${f.slot} · ${f.title}]\n${f.content}`)
          .join('\n\n')
      : `(No structured brand facts provided yet; keep claims conservative and mark missing specs with ${placeholderShort}.)`;

  const briefFocusedCompetitors = (params.briefCompetitorFocus ?? [])
    .map((c) => c.trim())
    .filter(Boolean)
    .slice(0, 5);
  const effectiveCompetitorsForPrompt =
    briefFocusedCompetitors.length > 0 ? briefFocusedCompetitors : params.market.competitors;

  const userParts = [
    `Brand: ${params.market.localBrandName} (Category: ${effectiveCategory})`,
    `Competitors: ${effectiveCompetitorsForPrompt.join(', ') || 'Mainstream competitors'}`,
    `Target Locale: ${directive.locale} (${directive.nativeLabel})`,
    `Target Prompt: ${params.targetPrompt}`,
  ];
  const diagnosisBlock = buildBriefDiagnosisPromptBlock(params, isZh);
  if (diagnosisBlock) {
    userParts.push(diagnosisBlock);
  }
  if (trimmedTitle) userParts.push(`Preferred Title: ${trimmedTitle}`);
  if (params.outlineH2.length > 0) {
    const outlineLines = params.outlineH2.map((h) => {
      const safeIntent = !isZh && h.intent && containsCjk(h.intent) ? '' : h.intent;
      return `- ${h.heading}${safeIntent ? ` (${safeIntent})` : ''}`;
    });
    userParts.push(
      [
        `Outline H2:\n${outlineLines.join('\n')}`,
        !isZh
          ? 'Note: If an outline section mentions pricing or verification dates not found in Verified Brand Facts, pivot the table columns to verified decision criteria instead of printing empty "No dated price available" / "Not verified" cells.'
          : '',
      ]
        .filter(Boolean)
        .join('\n'),
    );
  }
  if (verifiedOwnedUrls.length > 0) {
    const whitelistLines = verifiedOwnedUrls.map((u) => {
      const role = classifyOwnedUrlRole(u);
      const roleTag =
        role === 'HOMEPAGE_FALLBACK'
          ? isZh
            ? '[首页兜底]'
            : '[Homepage Fallback]'
          : isZh
            ? '[单品/专题页]'
            : '[Product/Page]';
      return `- ${roleTag} ${u}`;
    });
    userParts.push(`Allowed Official Website URLs (Whitelist):\n${whitelistLines.join('\n')}`);
  }
  if (params.brandMediaAssets && params.brandMediaAssets.length > 0) {
    const mediaLines = params.brandMediaAssets.slice(0, 8).map((m) => {
      const tags = normalizeMediaTags(m.tags);
      const desc = m.description?.trim() ?? '';
      const hasMeta = Boolean(m.shotType || tags.length > 0 || desc);
      if (!hasMeta) {
        return `- ${m.title}: ${m.url}`;
      }
      const shotBadge = m.shotType
        ? isZh
          ? MEDIA_SHOT_TYPE_LABELS[m.shotType]
          : m.shotType
        : isZh
          ? '实拍图'
          : 'PHOTO';
      return [
        `- [${shotBadge}] ${m.title}`,
        tags.length > 0 ? `${isZh ? '标签' : 'Tags'}: ${tags.join(isZh ? '、' : ', ')}` : '',
        desc ? `${isZh ? '画面' : 'Scene'}: ${desc}` : '',
        `URL: ${m.url}`,
      ]
        .filter(Boolean)
        .join(' | ');
    });
    const guidance = isZh
      ? 'Available Brand Media Assets（优先用以下匹配实拍图直接替代 `[配图位]`，按需插入 1–3 张标准 Markdown 图片 `![图注](URL)`；严禁对已插图场景再重复输出 `[配图位]`，严禁编造图片 URL 或强行插入无关照片）：'
      : `Available Brand Media Assets (embed 1–3 matching real photos using \`![localized ${directive.nativeLabel} caption](URL)\` to directly replace \`[Visual Slot]\` placeholders; NEVER output duplicate \`[Visual Slot]\` blocks for embedded scenes, and NEVER invent image URLs or force unrelated photos):`;
    userParts.push(`${guidance}\n${mediaLines.join('\n')}`);
  }
  if (params.targetFanOuts.length > 0) {
    userParts.push(`Target Fan-Out Queries to cover: ${params.targetFanOuts.join('; ')}`);
  }
  userParts.push(buildLengthDirectiveLine(params, effectiveLocale));
  if (params.pastedReferenceText?.trim()) {
    userParts.push(
      `Reference competitor content to surpass:\n${params.pastedReferenceText.trim().slice(0, 6000)}`,
    );
  }
  userParts.push(`Verified Brand Facts:\n${factBlock}`);

  return [
    { role: 'system', content: systemParts.join('\n') },
    { role: 'user', content: userParts.join('\n\n') },
  ];
}

function buildLengthDirectiveLine(
  params: Pick<StudioGenerateArticleParams, 'targetFormat' | 'recipe' | 'wordCountTarget'>,
  effectiveLocale: SupportedLocale,
): string {
  const unit = resolveWordCountUnit(effectiveLocale, params.targetFormat);
  const defaultSpec = resolveWordCountTargetSpec(
    params.targetFormat,
    params.recipe,
    effectiveLocale,
    'STANDARD',
  );
  const effectiveTarget = params.wordCountTarget ?? defaultSpec.target;
  const matchedPresetSpec = params.wordCountTarget
    ? GEO_LENGTH_PRESETS.map((preset) =>
        resolveWordCountTargetSpec(params.targetFormat, params.recipe, effectiveLocale, preset),
      ).find((spec) => spec.target === params.wordCountTarget)
    : defaultSpec;

  if (effectiveLocale === 'zh-CN') {
    const rangeHint = matchedPresetSpec
      ? `（建议区间 ${matchedPresetSpec.min}–${matchedPresetSpec.max} 字）`
      : '';
    return `目标篇幅：约 ${effectiveTarget} 字${rangeHint}。扩充篇幅必须通过具体硬件/服务参数对比、实操接线或设置步骤、总拥有成本（TCO）拆解、同品牌不同型号分流与高频痛点 FAQ 来实现；若品牌事实卡信息有限，宁可自然收短，严禁通过形容词堆砌、空洞背景铺垫或重复结论凑字数。`;
  }

  const unitLabel = unit === 'chars' ? 'characters' : 'words';
  const rangeHint = matchedPresetSpec
    ? ` (recommended range: ${matchedPresetSpec.min}–${matchedPresetSpec.max} ${unitLabel})`
    : '';
  return `Target length: ~${effectiveTarget} ${unitLabel}${rangeHint}. Achieve depth strictly through concrete hardware/service spec comparisons, actionable setup or wiring steps, total cost of ownership (TCO) breakdowns, sibling-model selection routing, and high-intent troubleshooting FAQs. If Verified Brand Facts are thin, finish naturally shorter — NEVER pad with adjective stacking, hollow background fluff, or repetitive conclusions.`;
}

function buildRewriteMessages(
  params: StudioRewriteSectionParams,
  factSnippets: readonly RetrievedBrandFactSnippet[],
  effectiveLocale: SupportedLocale,
): LlmMessage[] {
  const isZh = effectiveLocale === 'zh-CN';
  const directive = resolveLocaleWritingDirective(effectiveLocale);
  const actionLabel = GEO_REWRITE_ACTION_LABELS[params.action];
  const actionRule: Record<GeoRewriteAction, string> = {
    DE_AD: isZh
      ? '去除硬广与夸张营销口吻，改写为客观、理性、可验证的评测表述，严禁广告法极限词。'
      : `Make the passage more objective, evidence-driven, and remove promotional fluff in natural ${directive.nativeLabel} (${directive.locale}).`,
    TO_TABLE: isZh
      ? '将选中内容提炼为结构清晰的 GFM Markdown 对比表格（含表头与 | --- | 分隔行）。'
      : `Convert the passage into a clean GFM Markdown comparison table in ${directive.nativeLabel} (${directive.locale}) (| Metric | Value | Notes |).`,
    ADD_EVIDENCE: isZh
      ? '结合下方品牌事实卡补充可核验的数据论据与规格锚点，禁止编造未提供的参数。'
      : `Enrich the passage in ${directive.nativeLabel} (${directive.locale}) with concrete specifications and verifiable facts from the Brand Facts below.`,
    CONCISE_ANSWER: isZh
      ? '精简为 60-120 字直答结论，开门见山便于 AI 直接引用。'
      : `Condense the passage into a crisp 2-3 sentence direct answer in ${directive.nativeLabel} (${directive.locale}) ideal for AI answer extraction.`,
    HUMANIZE: isZh
      ? '消除 AI 味与模板套话，改为自然真实的人类技术编辑口吻，严格保留原文所有数值、单位、品牌/竞品实体与 [待补充]/[TBD] 占位。'
      : `Rewrite the passage in ${directive.nativeLabel} (${directive.locale}) to remove AI writing tells and stiff clichés while keeping every number, unit, entity name, and [TBD] placeholder verbatim.`,
  };

  const tasteHits =
    params.action === 'HUMANIZE'
      ? analyzeAiTaste(params.selectedText, {
          locale: effectiveLocale,
          market: params.market.market,
        }).summaryTags
      : [];

  const factsText = factSnippets
    .slice(0, 4)
    .map((f) => `- ${f.title}: ${f.content.slice(0, 400)}`)
    .join('\n');

  return [
    {
      role: 'system',
      content: [
        `You are a GEO section editor performing action ${params.action} (${actionLabel}).`,
        `Target Locale: ${directive.locale} (${directive.nativeLabel}, html lang="${directive.htmlLang}").`,
        `Language Directive: ${directive.writingLanguageInstruction}`,
        `Compliance Standard (${directive.complianceNoticeKey}): ${directive.complianceInstruction}`,
        actionRule[params.action],
        params.action === 'HUMANIZE'
          ? buildAntiAiDirective({
              locale: effectiveLocale,
              market: params.market.market,
              preset: isZh ? 'REVIEWER' : 'EDITORIAL',
            })
          : '',
        tasteHits.length > 0 ? `Detected tells to eliminate: ${tasteHits.join(', ')}` : '',
        'Return ONLY the rewritten Markdown passage without preamble or wrapper fences.',
        params.customToneNote?.trim() ? `Tone note: ${params.customToneNote.trim()}` : '',
        (params.customForbiddenWords?.length ?? 0) > 0
          ? `Forbidden words: ${params.customForbiddenWords!.join(', ')}`
          : '',
      ]
        .filter(Boolean)
        .join('\n'),
    },
    {
      role: 'user',
      content: [
        `Brand: ${params.market.localBrandName}`,
        `Target Locale: ${directive.locale} (${directive.nativeLabel})`,
        params.instruction ? `Extra instruction: ${params.instruction}` : '',
        params.surroundingContext ? `Surrounding context:\n${params.surroundingContext}` : '',
        factsText ? `Brand Facts:\n${factsText}` : '',
        `Selected passage to rewrite:\n${params.selectedText}`,
      ]
        .filter(Boolean)
        .join('\n\n'),
    },
  ];
}

type ProseLockBlock = {
  index: number;
  masked: string;
};

function chunkProseBlocks<T extends ProseLockBlock>(
  blocks: readonly T[],
  maxCount: number,
  maxChars: number,
): T[][] {
  const batches: T[][] = [];
  let cur: T[] = [];
  let chars = 0;
  for (const block of blocks) {
    if (cur.length >= maxCount || (cur.length > 0 && chars + block.masked.length > maxChars)) {
      batches.push(cur);
      cur = [];
      chars = 0;
    }
    cur.push(block);
    chars += block.masked.length;
  }
  if (cur.length > 0) batches.push(cur);
  return batches;
}

function buildFullHumanizeMessages(params: {
  locale: SupportedLocale;
  market: GeoMarket;
  localBrandName: string;
  directive: string;
  hitLabels: readonly string[];
  customToneNote?: string | null;
  customForbiddenWords?: readonly string[];
  blocks: readonly ProseLockBlock[];
}): LlmMessage[] {
  const directive = resolveLocaleWritingDirective(params.locale);
  const blockPayload = params.blocks
    .map((b) => `<<<BLOCK_${b.index}>>>\n${b.masked}\n<<<END_${b.index}>>>`)
    .join('\n\n');

  return [
    {
      role: 'system',
      content: [
        `You are a senior editor rewriting prose blocks into natural ${directive.nativeLabel} (${directive.locale}).`,
        `Language Directive: ${directive.writingLanguageInstruction}`,
        params.directive,
        `Compliance Standard (${directive.complianceNoticeKey}): ${directive.complianceInstruction}`,
        'CRITICAL LOCK RULE: Keep every placeholder token like ⟦L1⟧, ⟦L2⟧ verbatim, unmodified, and exactly once in the same block. Never invent new numbers or facts.',
        'Keep the exact <<<BLOCK_i>>> and <<<END_i>>> markers around each rewritten block.',
        params.hitLabels.length > 0
          ? `Specific AI tells detected in this article: ${params.hitLabels.join(', ')}`
          : '',
        params.customToneNote?.trim()
          ? `Brand tone preference: ${params.customToneNote.trim()}`
          : '',
        (params.customForbiddenWords?.length ?? 0) > 0
          ? `Forbidden words: ${params.customForbiddenWords!.join(', ')}`
          : '',
      ]
        .filter(Boolean)
        .join('\n'),
    },
    {
      role: 'user',
      content: `Brand: ${params.localBrandName}\nRewrite each block below naturally while keeping every ⟦L#⟧ sentinel untouched:\n\n${blockPayload}`,
    },
  ];
}

function parseHumanizeBlockResponse(
  rawText: string,
  expectedBlocks: readonly ProseLockBlock[],
): Map<number, string> {
  const result = new Map<number, string>();
  const normalized = rawText.replace(/\r\n?/g, '\n');
  for (const block of expectedBlocks) {
    const startTag = `<<<BLOCK_${block.index}>>>`;
    const endTag = `<<<END_${block.index}>>>`;
    const startPos = normalized.indexOf(startTag);
    if (startPos === -1) continue;
    const bodyStart = startPos + startTag.length;
    const endPos = normalized.indexOf(endTag, bodyStart);
    if (endPos === -1) continue;
    const body = normalized.slice(bodyStart, endPos).trim();
    if (body) {
      result.set(block.index, body);
    }
  }
  return result;
}
