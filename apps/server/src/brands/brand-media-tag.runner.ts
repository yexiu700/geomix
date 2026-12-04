import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  BRAND_MEDIA_DESCRIPTION_MAX_CHARS,
  BRAND_MEDIA_MATCH_DEFAULT_LIMIT,
  EMBEDDING_MAX_CHARS,
  buildMediaMarkdownSnippet,
  buildMediaSearchText,
  isMediaShotType,
  isMediaTagStatus,
  isRawFilenameTitle,
  normalizeMediaTags,
  scoreBrandMediaRelevance,
  type BrandMediaOrigin,
  type MediaShotType,
  type MediaTagStatus,
} from '@geomix/shared';
import { ComplianceService } from '../infra/compliance';
import { EmbeddingService, assertEmbeddingWidth } from '../infra/embedding';
import { StorageService } from '../infra/storage';
import { VisionService } from '../infra/vision';
import { PrismaService } from '../prisma/prisma.service';
import { objectNameFromKey } from './brands.http-utils';

export const MEDIA_TAG_HANDLER = Symbol('MEDIA_TAG_HANDLER');
export const MEDIA_TAG_ENQUEUER = Symbol('MEDIA_TAG_ENQUEUER');

export type MediaTagJobData = {
  tenantId: string;
  brandId: string;
  mediaId: string;
  forceTitle?: boolean;
};

export interface MediaTagHandler {
  process(payload: MediaTagJobData): Promise<{ mediaId: string; tagStatus: MediaTagStatus }>;
}

export interface MediaTagEnqueuer {
  enqueueMediaTag(job: MediaTagJobData): Promise<void>;
}

export type BrandMediaAssetFullRow = {
  id: string;
  brandId: string;
  productLineId?: string | null;
  origin: string;
  title: string;
  shotType?: string | null;
  tags?: string[];
  description?: string | null;
  tagStatus?: string;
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
  createdAt: Date;
};

export type RetrievedBrandMediaSnippet = {
  id: string;
  brandId: string;
  productLineId: string | null;
  origin: BrandMediaOrigin;
  title: string;
  shotType: MediaShotType | null;
  tags: string[];
  description: string | null;
  tagStatus: MediaTagStatus;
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
  createdAt: Date;
  score: number;
  matchedTags: string[];
  matchSource: 'vector' | 'lexical' | 'hybrid';
  markdownSnippet: string;
};

export type RetrieveBrandMediaParams = {
  tenantId: string;
  brandId: string;
  query: string;
  productLineId?: string | null;
  shotTypes?: readonly MediaShotType[];
  excludeIds?: readonly string[];
  limit?: number;
  minScore?: number;
  onlyReady?: boolean;
};

type VectorMediaDistanceRow = {
  id: string;
  distance: number;
};

function sanitizeTaggedText(
  compliance: ComplianceService,
  raw: string,
  market?: 'CN' | 'GLOBAL',
): string {
  const clean = raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return '';
  const scanned = compliance.scan(clean, market ? { market } : undefined);
  return scanned.blocked ? '' : scanned.text.trim();
}

function toSafeShotType(raw: string | null | undefined): MediaShotType | null {
  return isMediaShotType(raw) ? raw : null;
}

function toSafeTagStatus(raw: string | null | undefined): MediaTagStatus {
  return isMediaTagStatus(raw) ? raw : 'NONE';
}

function toSafeOrigin(raw: string): BrandMediaOrigin {
  return raw === 'AI_INLINE_GEN' ? 'AI_INLINE_GEN' : 'PRODUCT_UPLOAD';
}

/**
 * 品牌实拍图自动打标、1024 维向量索引与混合语义检索执行器。
 * 供 API 侧上传/手动补标/检索匹配，以及 Worker 侧异步队列与 GEO 写作引擎共同复用。
 * 所有读写均显式携带 tenantId + brandId 租户隔离。
 */
@Injectable()
export class BrandMediaTagRunner implements MediaTagHandler {
  private readonly logger = new Logger(BrandMediaTagRunner.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(VisionService) private readonly vision: VisionService,
    @Inject(EmbeddingService) private readonly embedding: EmbeddingService,
    @Inject(StorageService) private readonly storage: StorageService,
    @Inject(ComplianceService) private readonly compliance: ComplianceService,
  ) {}

  async process(payload: MediaTagJobData): Promise<{ mediaId: string; tagStatus: MediaTagStatus }> {
    const result = await this.tagAsset({
      tenantId: payload.tenantId,
      brandId: payload.brandId,
      mediaId: payload.mediaId,
      forceTitle: payload.forceTitle,
    });
    return {
      mediaId: payload.mediaId,
      tagStatus: result?.tagStatus ? toSafeTagStatus(result.tagStatus) : 'FAILED',
    };
  }

  async tagAsset(params: {
    tenantId: string;
    brandId: string;
    mediaId: string;
    imageBuffer?: Buffer;
    forceTitle?: boolean;
    signal?: AbortSignal;
  }): Promise<BrandMediaAssetFullRow | null> {
    const { tenantId, brandId, mediaId } = params;
    const asset = await this.findAssetRow(tenantId, brandId, mediaId);
    if (!asset) {
      return null;
    }

    const brand = await this.prisma.base.brand.findFirst({
      where: { id: brandId, tenantId },
      select: {
        id: true,
        name: true,
        category: true,
        markets: { select: { market: true } },
        productLines: {
          select: { id: true, name: true, category: true },
          orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
        },
      },
    });
    if (!brand) {
      return null;
    }

    try {
      let imageBuffer = params.imageBuffer;
      if (!imageBuffer || imageBuffer.length === 0) {
        const mainName = objectNameFromKey(tenantId, asset.objectKey);
        const stored = mainName ? await this.storage.get(tenantId, mainName) : null;
        if (stored && stored.body.length > 0) {
          imageBuffer = stored.body;
        } else if (this.vision.isFake()) {
          // Fake heuristic mode operates on metadata without requiring raw storage bytes
          imageBuffer = Buffer.from('fake-media-bytes');
        } else {
          throw new Error('媒体文件不可读取，无法执行视觉识别');
        }
      }

      const marketSet = new Set(brand.markets.map((m) => m.market));
      const marketHint: 'CN' | 'GLOBAL' | 'BOTH' =
        marketSet.has('CN') && marketSet.has('GLOBAL')
          ? 'BOTH'
          : marketSet.has('GLOBAL')
            ? 'GLOBAL'
            : 'CN';
      const complianceMarket = marketHint === 'GLOBAL' ? 'GLOBAL' : 'CN';

      const analyzed = await this.vision.analyzeImage({
        tenantId,
        imageBuffer,
        mime: asset.mime,
        brandName: brand.name,
        category: brand.category,
        existingTitle: asset.title,
        productLines: brand.productLines,
        marketHint,
        signal: params.signal,
      });

      const shouldUpdateTitle = params.forceTitle === true || isRawFilenameTitle(asset.title);
      const safeAnalyzedTitle = sanitizeTaggedText(
        this.compliance,
        analyzed.title,
        complianceMarket,
      );
      const nextTitle = (
        shouldUpdateTitle && safeAnalyzedTitle ? safeAnalyzedTitle : asset.title
      ).slice(0, 120);

      const safeDesc = sanitizeTaggedText(
        this.compliance,
        analyzed.description,
        complianceMarket,
      ).slice(0, BRAND_MEDIA_DESCRIPTION_MAX_CHARS);

      const safeTags = normalizeMediaTags(
        analyzed.tags
          .map((tag) => sanitizeTaggedText(this.compliance, tag, complianceMarket))
          .filter(Boolean),
      );

      const validLineIds = new Set(brand.productLines.map((line) => line.id));
      const nextProductLineId =
        asset.productLineId ??
        (analyzed.suggestedProductLineId && validLineIds.has(analyzed.suggestedProductLineId)
          ? analyzed.suggestedProductLineId
          : null);
      const lineName =
        brand.productLines.find((line) => line.id === nextProductLineId)?.name ?? null;

      await this.updateAssetRow(tenantId, brandId, mediaId, {
        title: nextTitle,
        shotType: analyzed.shotType,
        tags: safeTags,
        description: safeDesc || null,
        productLineId: nextProductLineId,
        tagStatus: 'READY',
      });

      await this.writeVectorEmbedding(tenantId, brandId, mediaId, {
        title: nextTitle,
        shotType: analyzed.shotType,
        tags: safeTags,
        description: safeDesc || null,
        productLineName: lineName,
      });

      return {
        ...asset,
        title: nextTitle,
        shotType: analyzed.shotType,
        tags: safeTags,
        description: safeDesc || null,
        productLineId: nextProductLineId,
        tagStatus: 'READY',
      };
    } catch (error) {
      this.logger.warn(
        `media auto-tag failed for brand=${brandId} media=${mediaId}: ${error instanceof Error ? error.message : 'unknown'}`,
      );
      await this.updateAssetRow(tenantId, brandId, mediaId, {
        tagStatus: 'FAILED',
      }).catch(() => undefined);
      return {
        ...asset,
        tagStatus: 'FAILED',
      };
    }
  }

  async refreshEmbeddingForAsset(
    tenantId: string,
    brandId: string,
    mediaId: string,
    override?: {
      title: string;
      shotType?: MediaShotType | null;
      tags?: readonly string[];
      description?: string | null;
      productLineName?: string | null;
    },
  ): Promise<void> {
    try {
      let target = override;
      if (!target) {
        const asset = await this.findAssetRow(tenantId, brandId, mediaId);
        if (!asset) return;
        target = {
          title: asset.title,
          shotType: toSafeShotType(asset.shotType),
          tags: asset.tags ?? [],
          description: asset.description ?? null,
        };
      }
      await this.writeVectorEmbedding(tenantId, brandId, mediaId, target);
    } catch (error) {
      this.logger.warn(
        `media embedding refresh skipped for brand=${brandId} media=${mediaId}: ${error instanceof Error ? error.message : 'unknown'}`,
      );
    }
  }

  /**
   * 面向写作台与 GEO 写作引擎的混合实拍图检索：
   * - 严格租户 + 品牌 + 产品线隔离（指定产品线时仅返回该产品线 + 品牌通用图，绝不串线）；
   * - 融合 pgvector 余弦相似度 + 标签/说明词面命中 + 镜头类型意图 + 使用次数均衡；
   * - 支持 minScore 门禁，相关性不足时宁缺毋滥返回空数组。
   */
  async retrieveRelevantBrandMedia(
    params: RetrieveBrandMediaParams,
  ): Promise<RetrievedBrandMediaSnippet[]> {
    const { tenantId, brandId } = params;
    const query = params.query.trim();
    const limit = Math.max(1, Math.min(20, params.limit ?? BRAND_MEDIA_MATCH_DEFAULT_LIMIT));
    const minScore = Math.max(0, Math.min(1, params.minScore ?? 0));
    const normalizedLineId = params.productLineId?.trim() || null;
    const excludeSet = new Set((params.excludeIds ?? []).map((id) => id.trim()).filter(Boolean));
    const shotFilter =
      params.shotTypes && params.shotTypes.length > 0 ? new Set(params.shotTypes) : null;

    const allRows = (await this.prisma.base.brandMediaAsset.findMany({
      where: {
        tenantId,
        brandId,
        ...(normalizedLineId
          ? { OR: [{ productLineId: normalizedLineId }, { productLineId: null }] }
          : {}),
        ...(params.onlyReady ? { tagStatus: 'READY' } : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 200,
    })) as unknown as BrandMediaAssetFullRow[];

    const candidates = allRows.filter((row) => {
      if (excludeSet.has(row.id)) return false;
      if (normalizedLineId && row.productLineId && row.productLineId !== normalizedLineId) {
        return false;
      }
      if (shotFilter) {
        const shot = toSafeShotType(row.shotType);
        if (!shot || !shotFilter.has(shot)) return false;
      }
      return true;
    });

    if (candidates.length === 0) {
      return [];
    }

    const vectorSimMap = new Map<string, number>();
    if (query.length > 0) {
      try {
        const embedded = await this.embedding.embed({
          texts: [query.slice(0, EMBEDDING_MAX_CHARS)],
        });
        const vector = embedded.vectors[0];
        if (vector) {
          assertEmbeddingWidth(vector);
          const literal = `[${vector.join(',')}]`;
          const vecRows = await this.prisma.base.$queryRaw<VectorMediaDistanceRow[]>`
            SELECT "id", ("embedding" <=> ${literal}::vector) AS "distance"
            FROM "BrandMediaAsset"
            WHERE "tenantId" = ${tenantId}
              AND "brandId" = ${brandId}
              AND "embedding" IS NOT NULL
              AND (${normalizedLineId}::text IS NULL OR "productLineId" IS NULL OR "productLineId" = ${normalizedLineId})
            ORDER BY "embedding" <=> ${literal}::vector ASC
            LIMIT ${Math.max(limit * 3, 24)}
          `;
          for (const row of vecRows) {
            const dist = Number(row.distance);
            if (Number.isFinite(dist)) {
              const similarity = Math.max(0, Math.min(1, 1 - dist));
              vectorSimMap.set(row.id, similarity);
            }
          }
        }
      } catch (error) {
        this.logger.warn(
          `media vector search fell back to lexical for brand=${brandId}: ${error instanceof Error ? error.message : 'unknown'}`,
        );
      }
    }

    const scored: RetrievedBrandMediaSnippet[] = [];
    for (const row of candidates) {
      const shotType = toSafeShotType(row.shotType);
      const tags = normalizeMediaTags(row.tags);
      const vectorSim = vectorSimMap.get(row.id) ?? null;
      const result = scoreBrandMediaRelevance(
        query,
        {
          title: row.title,
          shotType,
          tags,
          description: row.description ?? null,
          productLineId: row.productLineId ?? null,
          usedCount: row.usedCount,
        },
        {
          productLineId: normalizedLineId,
          preferredShotTypes: params.shotTypes,
          vectorSimilarity: vectorSim,
        },
      );

      if (result.score < minScore) {
        continue;
      }

      scored.push({
        id: row.id,
        brandId: row.brandId,
        productLineId: row.productLineId ?? null,
        origin: toSafeOrigin(row.origin),
        title: row.title,
        shotType,
        tags,
        description: row.description ?? null,
        tagStatus: toSafeTagStatus(row.tagStatus),
        objectKey: row.objectKey,
        thumbKey: row.thumbKey,
        url: row.url,
        thumbUrl: row.thumbUrl,
        mime: row.mime,
        bytes: row.bytes,
        width: row.width,
        height: row.height,
        aiPrompt: row.aiPrompt,
        aiModel: row.aiModel,
        usedCount: row.usedCount,
        createdAt: row.createdAt,
        score: result.score,
        matchedTags: result.matchedTags,
        matchSource: result.matchSource,
        markdownSnippet: buildMediaMarkdownSnippet({
          brandId: row.brandId,
          id: row.id,
          title: row.title,
        }),
      });
    }

    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.usedCount !== b.usedCount) return a.usedCount - b.usedCount;
      return b.createdAt.getTime() - a.createdAt.getTime();
    });

    return scored.slice(0, limit);
  }

  private async findAssetRow(
    tenantId: string,
    brandId: string,
    mediaId: string,
  ): Promise<BrandMediaAssetFullRow | null> {
    return (await this.prisma.base.brandMediaAsset.findFirst({
      where: { id: mediaId, brandId, tenantId },
    })) as unknown as BrandMediaAssetFullRow | null;
  }

  private async updateAssetRow(
    tenantId: string,
    brandId: string,
    mediaId: string,
    data: {
      title?: string;
      shotType?: MediaShotType | null;
      tags?: string[];
      description?: string | null;
      productLineId?: string | null;
      tagStatus?: MediaTagStatus;
    },
  ): Promise<void> {
    await this.prisma.base.brandMediaAsset.updateMany({
      where: { id: mediaId, brandId, tenantId },
      data,
    });
  }

  private async writeVectorEmbedding(
    tenantId: string,
    brandId: string,
    mediaId: string,
    input: {
      title?: string | null;
      shotType?: MediaShotType | null;
      tags?: readonly string[];
      description?: string | null;
      productLineName?: string | null;
    },
  ): Promise<void> {
    const searchText = buildMediaSearchText(input);
    if (!searchText) return;
    try {
      const embedded = await this.embedding.embed({
        texts: [searchText.slice(0, EMBEDDING_MAX_CHARS)],
      });
      const vector = embedded.vectors[0];
      if (!vector) return;
      assertEmbeddingWidth(vector);
      const literal = `[${vector.join(',')}]`;
      await this.prisma.base.$executeRaw`
        UPDATE "BrandMediaAsset"
        SET "embedding" = ${literal}::vector
        WHERE "id" = ${mediaId} AND "tenantId" = ${tenantId} AND "brandId" = ${brandId}
      `;
    } catch (error) {
      this.logger.warn(
        `media embedding write skipped for brand=${brandId} media=${mediaId}: ${error instanceof Error ? error.message : 'unknown'}`,
      );
    }
  }
}
