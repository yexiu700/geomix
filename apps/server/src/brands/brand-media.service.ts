import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import {
  AI_IMAGE_DEFAULT_RATIO,
  API_ERROR,
  AUTH_ERROR,
  BILLING_ERROR,
  BRAND_MEDIA_AUTO_TAG_BATCH_MAX,
  BRAND_MEDIA_DESCRIPTION_MAX_CHARS,
  BRAND_MEDIA_FILE_FORMAT_MSG,
  BRAND_MEDIA_FILE_TOO_LARGE_MSG,
  BRAND_MEDIA_THUMB_MAX_EDGE,
  BRAND_MEDIA_UPLOAD_MAX_FILES,
  IMAGE_MAX_EDGE,
  IMAGE_MAX_OUTPUT_BYTES,
  IMAGE_MAX_PIXELS,
  IMAGE_WARN_WIDTH,
  QUOTA_DEFAULTS,
  buildMediaMarkdownSnippet,
  buildStorageSummary,
  checkImageWidthWarning,
  isMediaShotType,
  isMediaTagStatus,
  normalizeMediaTags,
  parseEnv,
  sanitizeMediaOriginalName,
  scoreBrandMediaRelevance,
  type BrandMediaAssetRecord,
  type BrandMediaAutoTagBatchResponse,
  type BrandMediaDeleteResponse,
  type BrandMediaListQuery,
  type BrandMediaListResponse,
  type BrandMediaMatchItem,
  type BrandMediaMatchResponse,
  type BrandMediaOrigin,
  type BrandMediaUploadResponse,
  type MediaShotType,
  type MediaStorageSummary,
  type MediaTagStatus,
  type ParsedAutoTagBrandMediaBatchInput,
  type ParsedInlineAiImageGenInput,
  type ParsedMatchBrandMediaInput,
  type ParsedUpdateBrandMediaInput,
} from '@geomix/shared';
import sharp from 'sharp';
import { BillingService } from '../billing/billing.service';
import { TX_OPTIONS } from '../billing/billing.sql';
import { QuotaService } from '../billing/quota.service';
import { ApiError } from '../common/api-error';
import {
  FreeActionRateLimiter,
  readMediaAutoTagRateLimit,
} from '../common/free-action-rate-limiter';
import { ComplianceService } from '../infra/compliance';
import { compressImage, placeholderPng, type CompressedImage } from '../infra/compress';
import { ImageService } from '../infra/image';
import { PROVIDER_KIND, ProviderError } from '../infra/provider-error';
import { StorageService } from '../infra/storage';
import { VisionService } from '../infra/vision';
import { PrismaService } from '../prisma/prisma.service';
import { runInTenant } from '../tenant/tenant-context';
import {
  BrandMediaTagRunner,
  MEDIA_TAG_ENQUEUER,
  type MediaTagEnqueuer,
} from './brand-media-tag.runner';
import { BrandProductLinesService } from './brand-product-lines.service';
import {
  GALLERY_MAX_INPUT_BYTES_TOKEN,
  objectNameFromKey,
  type UploadedFileLike,
} from './brands.http-utils';

const ALLOWED_DECLARED_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'application/octet-stream',
]);

type BrandMediaRow = {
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

export const MEDIA_URL_TTL_SECONDS = 86_400;
export const MEDIA_EXPORT_URL_TTL_SECONDS = 365 * 86_400;

function normalizeMediaPublicOrigin(origin?: string | null): string {
  const raw = typeof origin === 'string' ? origin.trim() : '';
  if (!raw) return '';
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.origin;
  } catch {
    return '';
  }
}

function deriveInlineMediaId(tenantId: string, idempotencyKey: string): string {
  const hash = createHash('sha256')
    .update(`inline_image_gen:${tenantId}:${idempotencyKey}`)
    .digest('hex')
    .slice(0, 24);
  return `bma_ai_${hash}`;
}

@Injectable()
export class BrandMediaService {
  private readonly inFlightAiGen = new Set<string>();

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(BillingService) private readonly billing: BillingService,
    @Inject(QuotaService) private readonly quota: QuotaService,
    @Inject(StorageService) private readonly storage: StorageService,
    @Inject(ComplianceService) private readonly compliance: ComplianceService,
    @Inject(ImageService) private readonly image: ImageService,
    @Inject(GALLERY_MAX_INPUT_BYTES_TOKEN) private readonly maxInputBytes: () => number,
    @Optional() @Inject(BrandMediaTagRunner) private readonly tagRunner?: BrandMediaTagRunner,
    @Optional() @Inject(MEDIA_TAG_ENQUEUER) private readonly mediaTagEnqueuer?: MediaTagEnqueuer,
    @Optional() @Inject(VisionService) private readonly vision?: VisionService,
    @Optional() @Inject(FreeActionRateLimiter) private readonly rateLimiter?: FreeActionRateLimiter,
    @Optional()
    @Inject(BrandProductLinesService)
    private readonly productLines?: BrandProductLinesService,
  ) {}

  computeMediaExpiry(
    nowMs: number = Date.now(),
    ttlSeconds: number = MEDIA_URL_TTL_SECONDS,
  ): number {
    const safeTtl = Math.max(1, Math.floor(ttlSeconds));
    return Math.floor(nowMs / 1000) + safeTtl;
  }

  signMediaVariant(
    tenantId: string,
    brandId: string,
    mediaId: string,
    variant: 'file' | 'thumb',
    exp: number,
  ): string {
    const secret = parseEnv(process.env).JWT_ACCESS_SECRET;
    return createHmac('sha256', secret)
      .update(`${tenantId}:${brandId}:${mediaId}:${variant}:${exp}`)
      .digest('hex')
      .slice(0, 32);
  }

  verifyMediaVariant(
    tenantId: string,
    brandId: string,
    mediaId: string,
    variant: 'file' | 'thumb',
    sig: unknown,
    rawExp: unknown,
    nowMs: number = Date.now(),
  ): boolean {
    if (typeof tenantId !== 'string' || !tenantId.trim()) return false;
    if (typeof sig !== 'string' || !/^[0-9a-f]{32}$/i.test(sig)) return false;
    const expStr =
      typeof rawExp === 'number' ? String(rawExp) : typeof rawExp === 'string' ? rawExp.trim() : '';
    if (!/^\d{1,12}$/.test(expStr)) return false;
    const exp = Number(expStr);
    if (!Number.isSafeInteger(exp) || exp <= 0) return false;
    const nowSec = Math.floor(nowMs / 1000);
    if (exp <= nowSec) return false;

    const expected = this.signMediaVariant(tenantId, brandId, mediaId, variant, exp);
    const actualBuf = Buffer.from(sig.toLowerCase(), 'utf8');
    const expectedBuf = Buffer.from(expected.toLowerCase(), 'utf8');
    if (actualBuf.length !== expectedBuf.length) return false;
    return timingSafeEqual(actualBuf, expectedBuf);
  }

  signMarkdownMediaUrls(
    markdown: string,
    tenantId: string,
    brandId: string,
    nowMs: number = Date.now(),
    ttlSeconds: number = MEDIA_URL_TTL_SECONDS,
    publicOrigin?: string | null,
  ): string {
    if (!markdown || !tenantId?.trim() || !brandId?.trim()) return markdown;
    if (!markdown.includes('/api/v2/brands/')) return markdown;
    const exp = this.computeMediaExpiry(nowMs, ttlSeconds);
    const tidParam = encodeURIComponent(tenantId.trim());
    const originPrefix = normalizeMediaPublicOrigin(publicOrigin);
    return rewriteBrandMediaUrlsInMarkdown(
      markdown,
      brandId,
      (canonicalPath, mediaId, variant, keptQueryParts) => {
        const sig = this.signMediaVariant(tenantId.trim(), brandId, mediaId, variant, exp);
        const query = [...keptQueryParts, `tid=${tidParam}`, `exp=${exp}`, `sig=${sig}`].join('&');
        return `${originPrefix}${canonicalPath}?${query}`;
      },
    );
  }

  signHtmlMediaUrls(
    html: string,
    tenantId: string,
    brandId: string,
    nowMs: number = Date.now(),
    ttlSeconds: number = MEDIA_URL_TTL_SECONDS,
    publicOrigin?: string | null,
  ): string {
    if (!html || !tenantId?.trim() || !brandId?.trim()) return html;
    if (!html.includes('/api/v2/brands/')) return html;
    const exp = this.computeMediaExpiry(nowMs, ttlSeconds);
    const tidParam = encodeURIComponent(tenantId.trim());
    const originPrefix = normalizeMediaPublicOrigin(publicOrigin);
    return rewriteBrandMediaUrlsInHtml(
      html,
      brandId,
      (canonicalPath, mediaId, variant, keptQueryParts) => {
        const sig = this.signMediaVariant(tenantId.trim(), brandId, mediaId, variant, exp);
        const query = [...keptQueryParts, `tid=${tidParam}`, `exp=${exp}`, `sig=${sig}`].join(
          '&amp;',
        );
        return `${originPrefix}${canonicalPath}?${query}`;
      },
    );
  }

  async listMedia(
    tenantId: string,
    brandId: string,
    query?: BrandMediaListQuery,
  ): Promise<BrandMediaListResponse> {
    const brand = await this.prisma.scoped.brand.findFirst({
      where: { id: brandId },
      select: { id: true },
    });
    if (!brand) {
      throw new ApiError(404, AUTH_ERROR.NOT_FOUND, '品牌不存在');
    }

    const rows = (await this.prisma.scoped.brandMediaAsset.findMany({
      where: { brandId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    })) as BrandMediaRow[];

    let filtered = rows;
    if (query?.productLineId) {
      const targetLineId = query.productLineId.trim();
      filtered = filtered.filter((row) => !row.productLineId || row.productLineId === targetLineId);
    }
    if (query?.shotType) {
      filtered = filtered.filter((row) => row.shotType === query.shotType);
    }
    if (query?.tag) {
      const tagLower = query.tag.trim().toLowerCase();
      filtered = filtered.filter((row) =>
        normalizeMediaTags(row.tags).some((item) => item.toLowerCase().includes(tagLower)),
      );
    }
    if (query?.q) {
      const qLower = query.q.trim().toLowerCase();
      filtered = filtered.filter((row) => {
        const haystack = [row.title, row.description ?? '', ...normalizeMediaTags(row.tags)]
          .join(' ')
          .toLowerCase();
        return haystack.includes(qLower);
      });
    }

    const storage = await this.readStorageSummary(tenantId);
    return {
      items: filtered.map((row) => this.presentAsset(tenantId, row)),
      storage,
    };
  }

  async uploadMedia(
    tenantId: string,
    userId: string,
    brandId: string,
    files: readonly UploadedFileLike[],
    defaultTitle?: string,
    options?: { productLineId?: string | null; autoTag?: boolean },
  ): Promise<BrandMediaUploadResponse> {
    const brand = await this.prisma.scoped.brand.findFirst({
      where: { id: brandId },
      select: { id: true },
    });
    if (!brand) {
      throw new ApiError(404, AUTH_ERROR.NOT_FOUND, '品牌不存在');
    }

    const productLineId = options?.productLineId?.trim() || null;
    if (productLineId) {
      await this.assertProductLineBelongsToBrand(brandId, productLineId);
    }

    if (!Array.isArray(files) || files.length === 0) {
      throw new ApiError(400, API_ERROR.BAD_REQUEST, '请选择至少一张产品图片');
    }
    if (files.length > BRAND_MEDIA_UPLOAD_MAX_FILES) {
      throw new ApiError(
        400,
        API_ERROR.BAD_REQUEST,
        `单次最多上传 ${BRAND_MEDIA_UPLOAD_MAX_FILES} 张图片`,
      );
    }

    const maxBytes = this.maxInputBytes();
    const uploadedItems: BrandMediaAssetRecord[] = [];
    const warnings: string[] = [];

    for (const file of files) {
      if (!Buffer.isBuffer(file.buffer) || file.buffer.length === 0) {
        throw new ApiError(400, API_ERROR.BAD_REQUEST, '图片文件为空');
      }
      if (file.buffer.length > maxBytes) {
        throw new ApiError(413, API_ERROR.BAD_REQUEST, BRAND_MEDIA_FILE_TOO_LARGE_MSG);
      }

      const declaredMime = (file.mimetype ?? '').trim().toLowerCase();
      if (declaredMime && !ALLOWED_DECLARED_MIMES.has(declaredMime)) {
        throw new ApiError(400, API_ERROR.BAD_REQUEST, BRAND_MEDIA_FILE_FORMAT_MSG);
      }

      let compressed;
      try {
        compressed = await compressImage(file.buffer, {
          maxInputBytes: maxBytes,
          maxOutputBytes: IMAGE_MAX_OUTPUT_BYTES,
          maxEdge: IMAGE_MAX_EDGE,
          maxPixels: IMAGE_MAX_PIXELS,
          warnWidth: IMAGE_WARN_WIDTH,
        });
      } catch (error) {
        if (error instanceof ProviderError) {
          if (error.kind === PROVIDER_KIND.TOO_LARGE) {
            throw new ApiError(413, API_ERROR.BAD_REQUEST, error.message);
          }
          throw new ApiError(
            400,
            API_ERROR.BAD_REQUEST,
            error.message || BRAND_MEDIA_FILE_FORMAT_MSG,
          );
        }
        throw new ApiError(400, API_ERROR.BAD_REQUEST, BRAND_MEDIA_FILE_FORMAT_MSG);
      }

      const widthWarning = checkImageWidthWarning(compressed.width);
      if (widthWarning) {
        warnings.push(widthWarning);
      }

      const thumbBuffer = await sharp(compressed.body)
        .resize({
          width: BRAND_MEDIA_THUMB_MAX_EDGE,
          height: BRAND_MEDIA_THUMB_MAX_EDGE,
          fit: 'cover',
        })
        .jpeg({ quality: 75 })
        .toBuffer();

      const explicitTitle = files.length === 1 ? defaultTitle?.trim() : '';
      const cleanName = sanitizeMediaOriginalName(file.originalname);
      const fallbackTitle = cleanName ? cleanName.replace(/\.[^.]+$/, '').trim() : '';
      const title = (explicitTitle || fallbackTitle || '产品实拍图').slice(0, 120);

      await this.compliance.assertAllowed({
        text: title,
        action: 'brand_media_upload',
        tenantId,
        userId,
      });

      const shouldAutoTag = options?.autoTag !== false && Boolean(this.tagRunner);
      const shouldEnqueueAsync = shouldAutoTag && this.canEnqueueAsyncTagging();
      const assetId = `bma_${Date.now().toString(36)}_${randomBytes(6).toString('hex')}`;
      const created = await this.persistCompressedAsset({
        tenantId,
        brandId,
        assetId,
        origin: 'PRODUCT_UPLOAD',
        title,
        compressed,
        thumbBuffer,
        ...(productLineId ? { productLineId } : {}),
        ...(shouldEnqueueAsync ? { tagStatus: 'TAGGING' as const } : {}),
      });

      let finalRow: BrandMediaRow = created;
      if (shouldAutoTag && this.tagRunner) {
        if (shouldEnqueueAsync && this.mediaTagEnqueuer) {
          try {
            await this.mediaTagEnqueuer.enqueueMediaTag({
              tenantId,
              brandId,
              mediaId: created.id,
            });
          } catch {
            const inlineTagged = await this.tagRunner
              .tagAsset({
                tenantId,
                brandId,
                mediaId: created.id,
                imageBuffer: compressed.body,
              })
              .catch(() => null);
            if (inlineTagged) {
              finalRow = inlineTagged;
            }
          }
        } else {
          const inlineTagged = await this.tagRunner
            .tagAsset({
              tenantId,
              brandId,
              mediaId: created.id,
              imageBuffer: compressed.body,
            })
            .catch(() => null);
          if (inlineTagged) {
            finalRow = inlineTagged;
          }
        }
      }

      uploadedItems.push(this.presentAsset(tenantId, finalRow));
    }

    const storage = await this.readStorageSummary(tenantId);
    return {
      items: uploadedItems,
      item: uploadedItems[0]!,
      warnings,
      storage,
    };
  }

  async generateAiImage(
    tenantId: string,
    userId: string,
    brandId: string,
    input: ParsedInlineAiImageGenInput,
    idempotencyKey: string,
  ): Promise<BrandMediaAssetRecord> {
    if (process.env.FEATURE_AI_IMAGE?.trim().toLowerCase() === 'false') {
      throw new ApiError(403, API_ERROR.BAD_REQUEST, '当前环境未启用 AI 配图功能');
    }

    const brand = await this.prisma.scoped.brand.findFirst({
      where: { id: brandId },
      select: { id: true },
    });
    if (!brand) {
      throw new ApiError(404, AUTH_ERROR.NOT_FOUND, '品牌不存在');
    }

    const prompt = input.prompt.trim();
    const title = (input.title?.trim() || prompt).slice(0, 120);
    const ratio = input.ratio ?? AI_IMAGE_DEFAULT_RATIO;
    const style = input.style?.trim() || undefined;

    // Compliance check BEFORE reserving any points (403/40302 leaves wallet untouched)
    await this.compliance.assertAllowed({
      text: [prompt, title].join('\n'),
      action: 'inline_image_gen',
      tenantId,
      userId,
    });

    const assetId = deriveInlineMediaId(tenantId, idempotencyKey);
    const inFlightKey = `${tenantId}::${assetId}`;
    if (this.inFlightAiGen.has(inFlightKey)) {
      throw new ApiError(
        409,
        BILLING_ERROR.CONFLICT,
        '相同 Idempotency-Key 的配图请求正在处理中，请稍后重试',
      );
    }

    const existing = await this.prisma.scoped.brandMediaAsset.findFirst({
      where: { id: assetId },
    });
    if (existing) {
      if (
        existing.brandId !== brandId ||
        existing.origin !== 'AI_INLINE_GEN' ||
        existing.aiPrompt !== prompt
      ) {
        throw new ApiError(
          409,
          BILLING_ERROR.CONFLICT,
          '相同 Idempotency-Key 不能用于不同的配图请求',
        );
      }
      return this.presentAsset(tenantId, existing);
    }

    this.inFlightAiGen.add(inFlightKey);
    try {
      const unitPrice = await this.billing.unitPrice('inline_image_gen');
      const reservation = await this.billing.reserve({
        tenantId,
        refType: 'inline_image_gen',
        refId: assetId,
        amount: unitPrice,
      });

      if (reservation.status === 'CLOSED') {
        const winner = await this.prisma.scoped.brandMediaAsset.findFirst({
          where: { id: assetId },
        });
        if (winner) {
          if (
            winner.brandId !== brandId ||
            winner.origin !== 'AI_INLINE_GEN' ||
            winner.aiPrompt !== prompt
          ) {
            throw new ApiError(
              409,
              BILLING_ERROR.CONFLICT,
              '相同 Idempotency-Key 不能用于不同的配图请求',
            );
          }
          return this.presentAsset(tenantId, winner);
        }
        throw new ApiError(
          409,
          BILLING_ERROR.CONFLICT,
          '该幂等键对应的配图任务已结束，请更换新的 Idempotency-Key 重试',
        );
      }

      let settledOrRefunded = false;
      const refundOnce = async (reasonTitle: string) => {
        if (settledOrRefunded) return;
        settledOrRefunded = true;
        try {
          await this.billing.releaseUnit({
            tenantId,
            reservationId: reservation.id,
            unitKey: `inline_image:${assetId}`,
            amount: unitPrice,
            title: reasonTitle,
          });
        } catch {
          // close() below releases any remaining frozen points idempotently
        }
        await this.billing
          .close({ tenantId, reservationId: reservation.id })
          .catch(() => undefined);
      };

      try {
        const raw = await this.image.generateRaw({
          tenantId,
          prompt,
          style,
          ratio,
          count: 1,
        });
        const rawItem = raw.items[0];
        if (!rawItem || !Buffer.isBuffer(rawItem.body) || rawItem.body.length === 0) {
          throw new ProviderError(
            PROVIDER_KIND.UPSTREAM,
            'AI 配图服务未返回有效图片，已自动退还本次点数',
            'empty_image',
          );
        }

        const compressed = await compressImage(rawItem.body, {
          maxInputBytes: this.maxInputBytes(),
          maxOutputBytes: IMAGE_MAX_OUTPUT_BYTES,
          maxEdge: IMAGE_MAX_EDGE,
          maxPixels: IMAGE_MAX_PIXELS,
          warnWidth: IMAGE_WARN_WIDTH,
        });

        const thumbBuffer = await sharp(compressed.body)
          .resize({
            width: BRAND_MEDIA_THUMB_MAX_EDGE,
            height: BRAND_MEDIA_THUMB_MAX_EDGE,
            fit: 'cover',
          })
          .jpeg({ quality: 75 })
          .toBuffer();

        const created = await this.persistCompressedAsset({
          tenantId,
          brandId,
          assetId,
          origin: 'AI_INLINE_GEN',
          title,
          compressed,
          thumbBuffer,
          aiPrompt: prompt,
          aiModel: rawItem.model,
          description: prompt.slice(0, BRAND_MEDIA_DESCRIPTION_MAX_CHARS),
          tagStatus: 'READY',
        });

        try {
          await this.billing.settle({
            tenantId,
            reservationId: reservation.id,
            unitKey: `inline_image:${assetId}`,
            action: 'inline_image_gen',
            amount: unitPrice,
            title: `行内AI配图-${title.slice(0, 40)}`,
            detail: { brandId, assetId, model: rawItem.model, ratio },
          });
          settledOrRefunded = true;
        } catch (settleErr) {
          await this.removeMedia(tenantId, brandId, created.id).catch(() => undefined);
          throw settleErr;
        }

        await this.billing
          .close({ tenantId, reservationId: reservation.id })
          .catch(() => undefined);

        if (this.tagRunner) {
          await this.tagRunner
            .refreshEmbeddingForAsset(tenantId, brandId, created.id, {
              title,
              shotType: null,
              tags: style ? [style] : [],
              description: prompt.slice(0, BRAND_MEDIA_DESCRIPTION_MAX_CHARS),
            })
            .catch(() => undefined);
        }

        return this.presentAsset(tenantId, created);
      } catch (error) {
        await refundOnce('行内AI配图失败退还预扣');
        if (error instanceof ApiError) {
          throw error;
        }
        if (error instanceof ProviderError) {
          if (error.kind === PROVIDER_KIND.CONTRACT) {
            throw new ApiError(400, API_ERROR.BAD_REQUEST, error.message);
          }
          if (error.kind === PROVIDER_KIND.TOO_LARGE) {
            throw new ApiError(413, API_ERROR.BAD_REQUEST, error.message);
          }
          throw new ApiError(
            502,
            API_ERROR.UPSTREAM_UNAVAILABLE,
            error.message || 'AI 配图服务暂时不可用，已自动退还本次点数',
          );
        }
        throw new ApiError(
          502,
          API_ERROR.UPSTREAM_UNAVAILABLE,
          'AI 配图生成失败，已自动退还本次点数',
        );
      }
    } finally {
      this.inFlightAiGen.delete(inFlightKey);
    }
  }

  private async persistCompressedAsset(params: {
    tenantId: string;
    brandId: string;
    assetId: string;
    origin: BrandMediaOrigin;
    title: string;
    compressed: CompressedImage;
    thumbBuffer: Buffer;
    aiPrompt?: string;
    aiModel?: string;
    productLineId?: string | null;
    description?: string | null;
    tagStatus?: MediaTagStatus;
  }): Promise<BrandMediaRow> {
    const {
      tenantId,
      brandId,
      assetId,
      origin,
      title,
      compressed,
      thumbBuffer,
      aiPrompt,
      aiModel,
      productLineId,
      description,
      tagStatus,
    } = params;
    const mainName = `brand-media-${assetId}.jpg`;
    const thumbName = `brand-media-${assetId}-thumb.jpg`;

    const storedMain = await this.storage.put({
      tenantId,
      name: mainName,
      body: compressed.body,
      contentType: compressed.contentType,
      idempotencyKey: `brand-media-main-${assetId}`,
    });

    let storedThumb;
    try {
      storedThumb = await this.storage.put({
        tenantId,
        name: thumbName,
        body: thumbBuffer,
        contentType: 'image/jpeg',
        idempotencyKey: `brand-media-thumb-${assetId}`,
      });
    } catch (error) {
      await this.storage.delete(tenantId, mainName).catch(() => undefined);
      throw error;
    }

    const url = `/api/v2/brands/${brandId}/media/${assetId}/file`;
    const thumbUrl = `/api/v2/brands/${brandId}/media/${assetId}/thumb`;

    try {
      return await this.prisma.base.$transaction(async (tx) => {
        await this.quota.consume(tenantId, 'STORAGE_BYTES', compressed.bytes, tx);
        return tx.brandMediaAsset.create({
          data: {
            id: assetId,
            tenantId,
            brandId,
            origin,
            title,
            objectKey: storedMain.key,
            thumbKey: storedThumb.key,
            url,
            thumbUrl,
            mime: compressed.contentType,
            bytes: compressed.bytes,
            width: compressed.width,
            height: compressed.height,
            ...(aiPrompt !== undefined ? { aiPrompt } : {}),
            ...(aiModel !== undefined ? { aiModel } : {}),
            ...(productLineId !== undefined ? { productLineId } : {}),
            ...(description !== undefined ? { description } : {}),
            ...(tagStatus !== undefined ? { tagStatus } : {}),
          },
        });
      }, TX_OPTIONS);
    } catch (error) {
      await Promise.allSettled([
        this.storage.delete(tenantId, mainName),
        this.storage.delete(tenantId, thumbName),
      ]);
      throw error;
    }
  }

  async updateMedia(
    tenantId: string,
    userId: string,
    brandId: string,
    mediaId: string,
    input: ParsedUpdateBrandMediaInput,
  ): Promise<BrandMediaAssetRecord> {
    const textToCheck = [
      input.title?.trim() ?? '',
      input.description?.trim() ?? '',
      ...(input.tags ?? []),
    ].filter((part) => part.length > 0);

    if (textToCheck.length > 0) {
      await this.compliance.assertAllowed({
        text: textToCheck.join('\n'),
        action: 'brand_media_update',
        tenantId,
        userId,
      });
    }

    if (input.productLineId) {
      await this.assertProductLineBelongsToBrand(brandId, input.productLineId);
    }

    const existing = await this.prisma.scoped.brandMediaAsset.findFirst({
      where: { id: mediaId, brandId },
      select: { id: true },
    });
    if (!existing) {
      throw new ApiError(404, AUTH_ERROR.NOT_FOUND, '图片不存在');
    }

    const data: {
      title?: string;
      shotType?: MediaShotType | null;
      tags?: string[];
      description?: string | null;
      productLineId?: string | null;
      tagStatus?: MediaTagStatus;
    } = {};

    if (input.title !== undefined) {
      data.title = input.title.trim();
    }
    if (input.shotType !== undefined) {
      data.shotType = input.shotType;
    }
    if (input.tags !== undefined) {
      data.tags = normalizeMediaTags(input.tags);
    }
    if (input.description !== undefined) {
      data.description = input.description;
    }
    if (input.productLineId !== undefined) {
      data.productLineId = input.productLineId;
    }
    if (
      input.shotType !== undefined ||
      input.tags !== undefined ||
      input.description !== undefined
    ) {
      data.tagStatus = 'READY';
    }

    const updated = (await this.prisma.scoped.brandMediaAsset.update({
      where: { id: mediaId },
      data,
    })) as BrandMediaRow;

    if (this.tagRunner) {
      await this.tagRunner
        .refreshEmbeddingForAsset(tenantId, brandId, mediaId, {
          title: updated.title,
          shotType: isMediaShotType(updated.shotType) ? updated.shotType : null,
          tags: normalizeMediaTags(updated.tags),
          description: updated.description ?? null,
        })
        .catch(() => undefined);
    }

    return this.presentAsset(tenantId, updated);
  }

  async autoTagMedia(
    tenantId: string,
    brandId: string,
    mediaId: string,
    options?: { forceTitle?: boolean },
  ): Promise<BrandMediaAssetRecord> {
    this.rateLimiter?.assertAllowed('brand_media_auto_tag', tenantId, readMediaAutoTagRateLimit());

    const existing = await this.prisma.scoped.brandMediaAsset.findFirst({
      where: { id: mediaId, brandId },
      select: { id: true },
    });
    if (!existing) {
      throw new ApiError(404, AUTH_ERROR.NOT_FOUND, '图片不存在');
    }
    if (!this.tagRunner) {
      throw new ApiError(503, API_ERROR.UPSTREAM_UNAVAILABLE, '图片自动打标服务暂未就绪');
    }

    const tagged = await this.tagRunner.tagAsset({
      tenantId,
      brandId,
      mediaId,
      forceTitle: options?.forceTitle,
    });
    if (!tagged) {
      throw new ApiError(404, AUTH_ERROR.NOT_FOUND, '图片不存在');
    }
    return this.presentAsset(tenantId, tagged);
  }

  async autoTagMediaBatch(
    tenantId: string,
    brandId: string,
    input: ParsedAutoTagBrandMediaBatchInput,
  ): Promise<BrandMediaAutoTagBatchResponse> {
    this.rateLimiter?.assertAllowed('brand_media_auto_tag', tenantId, readMediaAutoTagRateLimit());

    const brand = await this.prisma.scoped.brand.findFirst({
      where: { id: brandId },
      select: { id: true },
    });
    if (!brand) {
      throw new ApiError(404, AUTH_ERROR.NOT_FOUND, '品牌不存在');
    }
    if (!this.tagRunner) {
      throw new ApiError(503, API_ERROR.UPSTREAM_UNAVAILABLE, '图片自动打标服务暂未就绪');
    }

    const rows = (await this.prisma.scoped.brandMediaAsset.findMany({
      where: {
        brandId,
        ...(input.mediaIds && input.mediaIds.length > 0
          ? { id: { in: input.mediaIds } }
          : input.onlyUntagged
            ? { tagStatus: { in: ['NONE', 'FAILED'] } }
            : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: BRAND_MEDIA_AUTO_TAG_BATCH_MAX,
    })) as BrandMediaRow[];

    let queued = 0;
    let tagged = 0;
    let failed = 0;
    const resultItems: Array<{ id: string; tagStatus: MediaTagStatus }> = [];
    const useAsync = this.canEnqueueAsyncTagging();

    for (const row of rows) {
      if (useAsync && this.mediaTagEnqueuer) {
        try {
          await this.prisma.scoped.brandMediaAsset.update({
            where: { id: row.id },
            data: { tagStatus: 'TAGGING' },
          });
          await this.mediaTagEnqueuer.enqueueMediaTag({
            tenantId,
            brandId,
            mediaId: row.id,
            forceTitle: input.forceTitle,
          });
          queued += 1;
          resultItems.push({ id: row.id, tagStatus: 'TAGGING' });
          continue;
        } catch {
          // Fall through to inline tagging when queue is unavailable
        }
      }

      const updated = await this.tagRunner.tagAsset({
        tenantId,
        brandId,
        mediaId: row.id,
        forceTitle: input.forceTitle,
      });
      const status: MediaTagStatus =
        updated && isMediaTagStatus(updated.tagStatus) ? updated.tagStatus : 'FAILED';
      if (status === 'READY') tagged += 1;
      else failed += 1;
      resultItems.push({ id: row.id, tagStatus: status });
    }

    return { queued, tagged, failed, items: resultItems };
  }

  async matchMedia(
    tenantId: string,
    brandId: string,
    input: ParsedMatchBrandMediaInput,
  ): Promise<BrandMediaMatchResponse> {
    const brand = await this.prisma.scoped.brand.findFirst({
      where: { id: brandId },
      select: { id: true },
    });
    if (!brand) {
      throw new ApiError(404, AUTH_ERROR.NOT_FOUND, '品牌不存在');
    }

    if (this.tagRunner) {
      const matched = await this.tagRunner.retrieveRelevantBrandMedia({
        tenantId,
        brandId,
        query: input.query,
        productLineId: input.productLineId ?? null,
        shotTypes: input.shotTypes,
        excludeIds: input.excludeIds,
        limit: input.limit,
        minScore: input.minScore,
      });
      const items: BrandMediaMatchItem[] = matched.map((row) => ({
        ...this.presentAsset(tenantId, row),
        score: row.score,
        matchedTags: row.matchedTags,
        matchSource: row.matchSource,
        markdownSnippet: row.markdownSnippet,
      }));
      return { items };
    }

    // Fallback lexical matching when tagRunner is not wired in isolated unit tests
    const rows = (await this.prisma.scoped.brandMediaAsset.findMany({
      where: { brandId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    })) as BrandMediaRow[];

    const excludeSet = new Set(input.excludeIds ?? []);
    const shotSet = input.shotTypes?.length ? new Set(input.shotTypes) : null;
    const scored: BrandMediaMatchItem[] = [];

    for (const row of rows) {
      if (excludeSet.has(row.id)) continue;
      if (input.productLineId && row.productLineId && row.productLineId !== input.productLineId) {
        continue;
      }
      const shot = isMediaShotType(row.shotType) ? row.shotType : null;
      if (shotSet && (!shot || !shotSet.has(shot))) continue;
      const res = scoreBrandMediaRelevance(
        input.query,
        {
          title: row.title,
          shotType: shot,
          tags: normalizeMediaTags(row.tags),
          description: row.description ?? null,
          productLineId: row.productLineId ?? null,
          usedCount: row.usedCount,
        },
        { productLineId: input.productLineId ?? null, preferredShotTypes: input.shotTypes },
      );
      if (res.score < input.minScore) continue;
      scored.push({
        ...this.presentAsset(tenantId, row),
        score: res.score,
        matchedTags: res.matchedTags,
        matchSource: res.matchSource,
        markdownSnippet: buildMediaMarkdownSnippet({
          brandId: row.brandId,
          id: row.id,
          title: row.title,
        }),
      });
    }

    scored.sort((a, b) => b.score - a.score || a.usedCount - b.usedCount);
    return { items: scored.slice(0, input.limit) };
  }

  private canEnqueueAsyncTagging(): boolean {
    if (!this.mediaTagEnqueuer || !this.vision) return false;
    if (this.vision.isFake()) return false;
    return (process.env.STORAGE_DRIVER ?? 'memory').trim().toLowerCase() !== 'memory';
  }

  private async assertProductLineBelongsToBrand(
    brandId: string,
    productLineId: string,
  ): Promise<void> {
    if (this.productLines) {
      await this.productLines.assertBelongsToBrand(brandId, productLineId);
      return;
    }
    const line = await this.prisma.scoped.brandProductLine.findFirst({
      where: { id: productLineId, brandId },
      select: { id: true },
    });
    if (!line) {
      throw new ApiError(404, AUTH_ERROR.NOT_FOUND, '产品线不存在');
    }
  }

  async removeMedia(
    tenantId: string,
    brandId: string,
    mediaId: string,
  ): Promise<BrandMediaDeleteResponse> {
    const existing = await this.prisma.scoped.brandMediaAsset.findFirst({
      where: { id: mediaId, brandId },
      select: { id: true, bytes: true, objectKey: true, thumbKey: true },
    });
    if (!existing) {
      throw new ApiError(404, AUTH_ERROR.NOT_FOUND, '图片不存在');
    }

    const releasedBytes = Math.max(0, existing.bytes);

    await this.prisma.base.$transaction(async (tx) => {
      const deleted = await tx.brandMediaAsset.deleteMany({
        where: { id: mediaId, brandId, tenantId },
      });
      if (deleted.count !== 1) {
        throw new ApiError(404, AUTH_ERROR.NOT_FOUND, '图片不存在');
      }
      if (releasedBytes > 0) {
        await this.quota.release(tenantId, 'STORAGE_BYTES', releasedBytes, tx);
      }
    }, TX_OPTIONS);

    await this.cleanupForBrand(tenantId, [existing]);

    const storage = await this.readStorageSummary(tenantId);
    return {
      deleted: 1,
      id: mediaId,
      releasedBytes,
      storage,
    };
  }

  async readAssetBytes(
    tenantId: string,
    brandId: string,
    mediaId: string,
    variant: 'file' | 'thumb',
  ): Promise<{ body: Buffer; contentType: string }> {
    const asset = await runInTenant(tenantId, () =>
      this.prisma.scoped.brandMediaAsset.findFirst({
        where: { id: mediaId, brandId },
        select: { id: true, objectKey: true, thumbKey: true, mime: true },
      }),
    );
    if (!asset) {
      throw new ApiError(404, AUTH_ERROR.NOT_FOUND, '图片不存在');
    }

    const mainName = objectNameFromKey(tenantId, asset.objectKey);
    const thumbName = objectNameFromKey(tenantId, asset.thumbKey);

    if (variant === 'thumb' && thumbName) {
      const thumbObj = await this.storage.get(tenantId, thumbName);
      if (thumbObj) return thumbObj;
    }
    if (mainName) {
      const mainObj = await this.storage.get(tenantId, mainName);
      if (mainObj) return mainObj;
    }

    const fallback = await placeholderPng(`${tenantId}:${brandId}:${mediaId}:${variant}`);
    return { body: fallback, contentType: 'image/png' };
  }

  async cleanupForBrand(
    tenantId: string,
    assets: ReadonlyArray<{ objectKey: string; thumbKey: string | null }>,
  ): Promise<void> {
    const names = new Set<string>();
    for (const asset of assets) {
      const mainName = objectNameFromKey(tenantId, asset.objectKey);
      if (mainName) names.add(mainName);
      const thumbName = objectNameFromKey(tenantId, asset.thumbKey);
      if (thumbName) names.add(thumbName);
    }
    if (names.size > 0) {
      await Promise.allSettled(
        Array.from(names).map((name) => this.storage.delete(tenantId, name)),
      );
    }
  }

  private async readStorageSummary(tenantId: string): Promise<MediaStorageSummary> {
    const rows = await this.quota.read(tenantId);
    const storageRow = rows.find((row) => row.key === 'STORAGE_BYTES');
    const defaultLimit =
      QUOTA_DEFAULTS.find((item) => item.key === 'STORAGE_BYTES')?.limit ?? 100 * 1024 * 1024;
    return buildStorageSummary(storageRow?.used ?? 0n, storageRow?.limit ?? BigInt(defaultLimit));
  }

  private presentAsset(
    tenantId: string,
    row: BrandMediaRow,
    nowMs: number = Date.now(),
    ttlSeconds: number = MEDIA_URL_TTL_SECONDS,
  ): BrandMediaAssetRecord {
    const origin: BrandMediaOrigin =
      row.origin === 'AI_INLINE_GEN' ? 'AI_INLINE_GEN' : 'PRODUCT_UPLOAD';
    const exp = this.computeMediaExpiry(nowMs, ttlSeconds);
    const fileSig = this.signMediaVariant(tenantId, row.brandId, row.id, 'file', exp);
    const thumbSig = this.signMediaVariant(tenantId, row.brandId, row.id, 'thumb', exp);
    const tidParam = encodeURIComponent(tenantId);

    return {
      id: row.id,
      brandId: row.brandId,
      productLineId: row.productLineId ?? null,
      origin,
      title: row.title,
      shotType: isMediaShotType(row.shotType) ? row.shotType : null,
      tags: normalizeMediaTags(row.tags),
      description: row.description ?? null,
      tagStatus: isMediaTagStatus(row.tagStatus) ? row.tagStatus : 'NONE',
      objectKey: row.objectKey,
      thumbKey: row.thumbKey,
      url: `${row.url}?tid=${tidParam}&exp=${exp}&sig=${fileSig}`,
      thumbUrl: row.thumbUrl ? `${row.thumbUrl}?tid=${tidParam}&exp=${exp}&sig=${thumbSig}` : null,
      mime: row.mime,
      bytes: row.bytes,
      width: row.width,
      height: row.height,
      aiPrompt: row.aiPrompt,
      aiModel: row.aiModel,
      usedCount: row.usedCount,
      createdAt: row.createdAt.toISOString(),
    };
  }
}

type MediaUrlTransformFn = (
  canonicalPath: string,
  mediaId: string,
  variant: 'file' | 'thumb',
  keptQueryParts: readonly string[],
) => string;

function escapeMediaRegExp(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildBrandMediaSegmentPattern(brandId: string): string {
  const escaped = escapeMediaRegExp(brandId);
  const encoded = escapeMediaRegExp(encodeURIComponent(brandId));
  return encoded === escaped ? escaped : `(?:${escaped}|${encoded})`;
}

function stripMediaAuthQueryParams(rawQuery: string | undefined): string[] {
  if (!rawQuery) return [];
  const decoded = rawQuery.replace(/&amp;/gi, '&');
  const kept: string[] = [];
  for (const part of decoded.split('&')) {
    if (!part) continue;
    const eqIdx = part.indexOf('=');
    const key = (eqIdx >= 0 ? part.slice(0, eqIdx) : part).trim().toLowerCase();
    if (key === 'tid' || key === 'exp' || key === 'sig') continue;
    kept.push(part);
  }
  return kept;
}

function splitInlineCodeSegmentsLinear(line: string): Array<{ text: string; isCode: boolean }> {
  if (!line.includes('`')) return [{ text: line, isCode: false }];
  const out: Array<{ text: string; isCode: boolean }> = [];
  const len = line.length;
  let plainStart = 0;
  let i = 0;

  while (i < len) {
    if (line[i] !== '`') {
      i += 1;
      continue;
    }
    let tickCount = 0;
    while (i + tickCount < len && line[i + tickCount] === '`') {
      tickCount += 1;
    }
    const marker = '`'.repeat(tickCount);
    let closeIdx = -1;
    let searchPos = i + tickCount;
    while (searchPos < len) {
      const idx = line.indexOf(marker, searchPos);
      if (idx === -1) break;
      const prevIsTick = idx > 0 && line[idx - 1] === '`';
      const nextIsTick = idx + tickCount < len && line[idx + tickCount] === '`';
      if (!prevIsTick && !nextIsTick) {
        closeIdx = idx;
        break;
      }
      searchPos = idx + 1;
    }
    if (closeIdx === -1) {
      i += tickCount;
      continue;
    }
    if (i > plainStart) {
      out.push({ text: line.slice(plainStart, i), isCode: false });
    }
    out.push({ text: line.slice(i, closeIdx + tickCount), isCode: true });
    i = closeIdx + tickCount;
    plainStart = i;
  }

  if (plainStart < len) {
    out.push({ text: line.slice(plainStart), isCode: false });
  }
  return out;
}

function rewriteBrandMediaUrlsInMarkdown(
  markdown: string,
  brandId: string,
  transform: MediaUrlTransformFn,
): string {
  if (!markdown || !brandId || !markdown.includes('/api/v2/brands/')) return markdown;
  const brandSegment = buildBrandMediaSegmentPattern(brandId);
  const encodedBrand = encodeURIComponent(brandId);
  const urlRe = new RegExp(
    `\\/api\\/v2\\/brands\\/${brandSegment}\\/media\\/([A-Za-z0-9_-]{1,64})\\/(file|thumb)(?:\\?([A-Za-z0-9_=&%.;:+~/-]*))?(?=[)\\s"'<>]|$)`,
    'g',
  );

  const lines = markdown.split('\n');
  let inFence = false;
  let fenceChar = '';
  const rewrittenLines: string[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!inFence && (trimmed.startsWith('```') || trimmed.startsWith('~~~'))) {
      inFence = true;
      fenceChar = trimmed.slice(0, 3);
      rewrittenLines.push(rawLine);
      continue;
    }
    if (inFence) {
      rewrittenLines.push(rawLine);
      if (trimmed.startsWith(fenceChar)) {
        inFence = false;
        fenceChar = '';
      }
      continue;
    }
    if (!rawLine.includes('/api/v2/brands/')) {
      rewrittenLines.push(rawLine);
      continue;
    }

    const segments = splitInlineCodeSegmentsLinear(rawLine);
    let rebuilt = '';
    for (const seg of segments) {
      if (seg.isCode || !seg.text.includes('/api/v2/brands/')) {
        rebuilt += seg.text;
        continue;
      }
      urlRe.lastIndex = 0;
      rebuilt += seg.text.replace(
        urlRe,
        (_match, mediaId: string, variantRaw: string, rawQuery?: string) => {
          const variant: 'file' | 'thumb' = variantRaw === 'thumb' ? 'thumb' : 'file';
          const canonicalPath = `/api/v2/brands/${encodedBrand}/media/${mediaId}/${variant}`;
          const kept = stripMediaAuthQueryParams(rawQuery);
          return transform(canonicalPath, mediaId, variant, kept);
        },
      );
    }
    rewrittenLines.push(rebuilt);
  }

  return rewrittenLines.join('\n');
}

const HTML_MEDIA_ATTR_RE = /\b(src|href)(\s*=\s*)(["'])([^"'<>\s]+)\3/gi;

function rewriteBrandMediaUrlsInHtml(
  html: string,
  brandId: string,
  transform: MediaUrlTransformFn,
): string {
  if (!html || !brandId || !html.includes('/api/v2/brands/')) return html;
  const brandSegment = buildBrandMediaSegmentPattern(brandId);
  const encodedBrand = encodeURIComponent(brandId);
  const exactPathRe = new RegExp(
    `^\\/api\\/v2\\/brands\\/${brandSegment}\\/media\\/([A-Za-z0-9_-]{1,64})\\/(file|thumb)(?:\\?(.*))?$`,
  );

  return html.replace(
    HTML_MEDIA_ATTR_RE,
    (fullMatch, attrName: string, eq: string, quote: string, attrVal: string) => {
      if (!attrVal.includes('/api/v2/brands/')) return fullMatch;
      const match = exactPathRe.exec(attrVal);
      if (!match) return fullMatch;
      const mediaId = match[1]!;
      const variant: 'file' | 'thumb' = match[2] === 'thumb' ? 'thumb' : 'file';
      const canonicalPath = `/api/v2/brands/${encodedBrand}/media/${mediaId}/${variant}`;
      const kept = stripMediaAuthQueryParams(match[3]);
      const nextUrl = transform(canonicalPath, mediaId, variant, kept);
      return `${attrName}${eq}${quote}${nextUrl}${quote}`;
    },
  );
}

/**
 * 落库规范化：剥离 Markdown 中当前品牌图库图片 URL 的短时签名参数（tid / exp / sig），
 * 仅保留无状态规范路径 `/api/v2/brands/:brandId/media/:mediaId/(file|thumb)`，防止静态签名过期失效。
 */
export function normalizeBrandMediaUrlsInMarkdown(markdown: string, brandId: string): string {
  return rewriteBrandMediaUrlsInMarkdown(
    markdown,
    brandId,
    (canonicalPath, _mediaId, _variant, keptQueryParts) =>
      keptQueryParts.length > 0 ? `${canonicalPath}?${keptQueryParts.join('&')}` : canonicalPath,
  );
}

/**
 * 落库规范化：剥离 HTML `src` / `href` 属性中当前品牌图库图片 URL 的短时签名参数（tid / exp / sig）。
 */
export function normalizeBrandMediaUrlsInHtml(html: string, brandId: string): string {
  return rewriteBrandMediaUrlsInHtml(
    html,
    brandId,
    (canonicalPath, _mediaId, _variant, keptQueryParts) =>
      keptQueryParts.length > 0
        ? `${canonicalPath}?${keptQueryParts.join('&amp;')}`
        : canonicalPath,
  );
}
