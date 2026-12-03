import { randomBytes } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  BRAND_FACT_CHUNK_OVERLAP,
  BRAND_FACT_CHUNK_SIZE,
  BRAND_FACT_DIRECT_RETRIEVAL_MAX,
  BRAND_FACT_FULL_INJECT_MAX,
  BRAND_FACT_SLOTS,
  BRAND_FACT_TOP_K_CHUNKS,
  EMBEDDING_MAX_BATCH,
  EMBEDDING_MAX_CHARS,
  chunkBrandFactText,
  requiresBrandFactVectorIndex,
  type BrandFactSlot,
} from '@geomix/shared';
import { EmbeddingService, assertEmbeddingWidth } from '../infra/embedding';
import { PrismaService } from '../prisma/prisma.service';

export const FACT_INDEX_HANDLER = Symbol('FACT_INDEX_HANDLER');
export const FACT_INDEX_ENQUEUER = Symbol('FACT_INDEX_ENQUEUER');
export const BRAND_FACT_INDEX_FAILED_AUDIT_ACTION = 'brand_fact_index_failed' as const;

export function formatFactIndexErrorMessage(error: unknown): string {
  const raw =
    error instanceof Error && error.message.trim()
      ? error.message.replace(/[\r\n\t]+/g, ' ').trim()
      : '后台向量检索索引构建失败';
  if (/timeout|timed out|abort/i.test(raw)) {
    return '向量服务请求超时，请稍后重试建索引';
  }
  if (/ECONNREFUSED|ENOTFOUND|EAI_AGAIN|fetch failed|socket/i.test(raw)) {
    return '向量服务或队列连接异常，请稍后重试建索引';
  }
  if (/vector|pgvector/i.test(raw) && !/维度/.test(raw)) {
    return '数据库向量索引写入失败，请联系管理员检查 pgvector 配置';
  }
  return raw.slice(0, 180);
}

export type FactIndexJobData = {
  tenantId: string;
  brandId: string;
};

export interface FactIndexHandler {
  process(payload: FactIndexJobData): Promise<{ chunkCount: number }>;
}

export interface FactIndexEnqueuer {
  enqueueFactIndex(job: FactIndexJobData): Promise<void>;
}

export type RetrievedBrandFactSnippet = {
  factId: string;
  slot: BrandFactSlot;
  title: string;
  content: string;
  sourceUrl?: string | null;
  productLineId?: string | null;
  source: 'direct' | 'vector';
  distance?: number;
};

const SLOT_ORDER: Readonly<Record<BrandFactSlot, number>> = {
  PRODUCT_SPECS: 0,
  DIFFERENTIATORS: 1,
  CREDENTIALS: 2,
  CASE_STUDIES: 3,
  EXTRA_DOC: 4,
};

function slotPriority(slot: string): number {
  return slot in SLOT_ORDER ? SLOT_ORDER[slot as BrandFactSlot] : 99;
}

function toBrandFactSlot(raw: string): BrandFactSlot {
  return (BRAND_FACT_SLOTS as readonly string[]).includes(raw)
    ? (raw as BrandFactSlot)
    : 'EXTRA_DOC';
}

type VectorChunkRow = {
  factId: string;
  slot: string;
  title: string;
  sourceUrl?: string | null;
  productLineId?: string | null;
  seq: number;
  content: string;
  distance: number;
};

function pickBestChunkForQuery(content: string, query: string): string {
  const trimmed = content.trim();
  if (!trimmed) return '';
  const chunks = chunkBrandFactText(trimmed, BRAND_FACT_CHUNK_SIZE, BRAND_FACT_CHUNK_OVERLAP);
  if (chunks.length <= 1) return chunks[0]?.trim() || trimmed;
  const tokens = query
    .toLowerCase()
    .split(/[\s,，、/|+_-]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
  if (tokens.length === 0) return chunks[0]!.trim();

  let bestChunk = chunks[0]!.trim();
  let bestScore = -1;
  for (const chunk of chunks) {
    const lower = chunk.toLowerCase();
    let score = 0;
    for (const tok of tokens) {
      if (lower.includes(tok)) score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      bestChunk = chunk.trim();
    }
  }
  return bestChunk;
}

/**
 * 品牌长事实后台切片向量化与检索执行器（vector(1024) + HNSW cosine）。
 * 所有写入与查询均显式携带 tenantId + brandId 隔离。
 */
@Injectable()
export class BrandFactIndexRunner implements FactIndexHandler {
  private readonly logger = new Logger(BrandFactIndexRunner.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(EmbeddingService) private readonly embedding: EmbeddingService,
  ) {}

  async process(payload: FactIndexJobData): Promise<{ chunkCount: number }> {
    const { tenantId, brandId } = payload;

    try {
      const brand = await this.prisma.base.brand.findFirst({
        where: { id: brandId, tenantId },
        select: {
          id: true,
          facts: {
            select: {
              id: true,
              slot: true,
              title: true,
              content: true,
            },
            orderBy: [{ slot: 'asc' }, { updatedAt: 'desc' }],
          },
        },
      });

      if (!brand) {
        return { chunkCount: 0 };
      }

      const totalChars = brand.facts.reduce((sum, item) => sum + item.content.length, 0);
      const maxSingleChars = brand.facts.reduce(
        (max, item) => Math.max(max, item.content.length),
        0,
      );

      const chunkItems: Array<{ factId: string; seq: number; content: string }> = [];
      const nonEmptyFactIds: string[] = [];

      for (const fact of brand.facts) {
        const trimmed = fact.content.trim();
        if (!trimmed) continue;
        nonEmptyFactIds.push(fact.id);
        const pieces = chunkBrandFactText(trimmed, BRAND_FACT_CHUNK_SIZE, BRAND_FACT_CHUNK_OVERLAP);
        pieces.forEach((piece, seq) => {
          const clean = piece.trim();
          if (clean.length > 0) {
            chunkItems.push({ factId: fact.id, seq, content: clean });
          }
        });
      }

      const needsIndex =
        requiresBrandFactVectorIndex(totalChars) || requiresBrandFactVectorIndex(maxSingleChars);

      if (!needsIndex || chunkItems.length === 0) {
        await this.prisma.base.$transaction(async (tx) => {
          await tx.brandFactChunk.deleteMany({ where: { tenantId, brandId } });
          await tx.brandFact.updateMany({
            where: { tenantId, brandId },
            data: { indexStatus: 'NONE' },
          });
        });
        return { chunkCount: 0 };
      }

      const allVectors: number[][] = [];
      for (let offset = 0; offset < chunkItems.length; offset += EMBEDDING_MAX_BATCH) {
        const batch = chunkItems.slice(offset, offset + EMBEDDING_MAX_BATCH);
        const embedded = await this.embedding.embed({
          texts: batch.map((item) => item.content.slice(0, EMBEDDING_MAX_CHARS)),
        });
        allVectors.push(...embedded.vectors);
      }

      if (allVectors.length !== chunkItems.length) {
        throw new Error(
          `embedding count mismatch: expected ${chunkItems.length}, got ${allVectors.length}`,
        );
      }

      const nonEmptyIdSet = new Set(nonEmptyFactIds);
      const emptyFactIds = brand.facts
        .filter((fact) => !nonEmptyIdSet.has(fact.id))
        .map((fact) => fact.id);

      await this.prisma.base.$transaction(async (tx) => {
        await tx.brandFactChunk.deleteMany({ where: { tenantId, brandId } });

        const stamp = Date.now().toString(36);
        for (let idx = 0; idx < chunkItems.length; idx += 1) {
          const item = chunkItems[idx]!;
          const vector = allVectors[idx]!;
          assertEmbeddingWidth(vector);
          const literal = `[${vector.join(',')}]`;
          const chunkId = `bfc_${idx}_${stamp}_${randomBytes(5).toString('hex')}`;
          await tx.$executeRaw`
            INSERT INTO "BrandFactChunk" ("id", "tenantId", "brandId", "factId", "seq", "content", "embedding")
            VALUES (${chunkId}, ${tenantId}, ${brandId}, ${item.factId}, ${item.seq}, ${item.content}, ${literal}::vector)
          `;
        }

        if (nonEmptyFactIds.length > 0) {
          await tx.brandFact.updateMany({
            where: { tenantId, brandId, id: { in: nonEmptyFactIds } },
            data: { indexStatus: 'READY' },
          });
        }
        if (emptyFactIds.length > 0) {
          await tx.brandFact.updateMany({
            where: { tenantId, brandId, id: { in: emptyFactIds } },
            data: { indexStatus: 'NONE' },
          });
        }
      });

      return { chunkCount: chunkItems.length };
    } catch (error) {
      const reason = formatFactIndexErrorMessage(error);
      this.logger.warn(`fact-index failed for brand=${brandId}: ${reason}`);
      await this.prisma.base.brandFact
        .updateMany({
          where: { tenantId, brandId, indexStatus: 'INDEXING' },
          data: { indexStatus: 'FAILED' },
        })
        .catch(() => undefined);
      await this.prisma.scoped?.auditLog
        ?.create?.({
          data: {
            tenantId,
            action: BRAND_FACT_INDEX_FAILED_AUDIT_ACTION,
            payload: {
              brandId,
              reason,
              failedAt: new Date().toISOString(),
            },
          },
        })
        .catch(() => undefined);
      throw error;
    }
  }

  /**
   * 供 M3（BriefsService）与 M4（StudioService）复用的事实检索入口：
   * - 已向量化（READY）且 query 非空时走 pgvector 余弦相似度检索 Top-K；
   * - 否则（≤6,000 字直注 / 后台索引中 / 检索异常降级）按规范槽位顺序直接注入。
   */
  async retrieveRelevantBrandFacts(
    tenantId: string,
    brandId: string,
    query: string,
    topK: number = BRAND_FACT_TOP_K_CHUNKS,
    productLineId?: string | null,
    allowedProductLineIds?: readonly string[] | null,
  ): Promise<RetrievedBrandFactSnippet[]> {
    const normalizedProductLineId = productLineId?.trim() || null;
    const scopedLineIds = normalizedProductLineId
      ? [normalizedProductLineId]
      : Array.from(
          new Set(
            (allowedProductLineIds ?? [])
              .map((id) => (typeof id === 'string' ? id.trim() : ''))
              .filter((id) => id.length > 0),
          ),
        );
    const scopedLineSet = scopedLineIds.length > 0 ? new Set(scopedLineIds) : null;

    const facts = await this.prisma.base.brandFact.findMany({
      where:
        scopedLineIds.length === 1
          ? {
              tenantId,
              brandId,
              OR: [{ productLineId: null }, { productLineId: scopedLineIds[0]! }],
            }
          : scopedLineIds.length > 1
            ? {
                tenantId,
                brandId,
                OR: [{ productLineId: null }, { productLineId: { in: scopedLineIds } }],
              }
            : { tenantId, brandId },
      select: {
        id: true,
        slot: true,
        title: true,
        content: true,
        sourceUrl: true,
        productLineId: true,
        indexStatus: true,
        updatedAt: true,
      },
      orderBy: [{ slot: 'asc' }, { updatedAt: 'desc' }],
    });

    const scopedFacts = scopedLineSet
      ? facts.filter((fact) => fact.productLineId == null || scopedLineSet.has(fact.productLineId))
      : facts;

    if (scopedFacts.length === 0) {
      return [];
    }

    const sortedFacts = [...scopedFacts].sort((a, b) => {
      if (scopedLineSet) {
        const aScope = a.productLineId && scopedLineSet.has(a.productLineId) ? 0 : 1;
        const bScope = b.productLineId && scopedLineSet.has(b.productLineId) ? 0 : 1;
        if (aScope !== bScope) return aScope - bScope;
      }
      const slotDiff = slotPriority(a.slot) - slotPriority(b.slot);
      if (slotDiff !== 0) return slotDiff;
      return b.updatedAt.getTime() - a.updatedAt.getTime();
    });

    const nonEmptySortedFacts = sortedFacts.filter((fact) => fact.content.trim().length > 0);
    if (nonEmptySortedFacts.length === 0) {
      return [];
    }

    const totalScopedChars = nonEmptySortedFacts.reduce(
      (sum, fact) => sum + fact.content.trim().length,
      0,
    );
    if (totalScopedChars <= BRAND_FACT_DIRECT_RETRIEVAL_MAX) {
      return nonEmptySortedFacts.map((fact) => ({
        factId: fact.id,
        slot: toBrandFactSlot(fact.slot),
        title: fact.title,
        content: fact.content.trim(),
        sourceUrl: fact.sourceUrl ?? null,
        productLineId: fact.productLineId ?? null,
        source: 'direct' as const,
      }));
    }

    const trimmedQuery = query.trim();
    const hasReadyVector = nonEmptySortedFacts.some((fact) => fact.indexStatus === 'READY');

    if (hasReadyVector && trimmedQuery.length > 0) {
      try {
        const embedded = await this.embedding.embed({
          texts: [trimmedQuery.slice(0, EMBEDDING_MAX_CHARS)],
        });
        const vector = embedded.vectors[0];
        if (vector) {
          assertEmbeddingWidth(vector);
          const literal = `[${vector.join(',')}]`;
          const safeTopK = Math.max(1, Math.min(20, Math.floor(topK)));
          const hasScopedLines = scopedLineIds.length > 0;
          const rows = await this.prisma.base.$queryRaw<VectorChunkRow[]>`
            WITH ranked AS (
              SELECT c."factId", f."slot"::text AS "slot", f."title", f."sourceUrl", f."productLineId", c."seq", c."content",
                     (c."embedding" <=> ${literal}::vector)::float8 AS "distance",
                     ROW_NUMBER() OVER (
                       ORDER BY
                         ((c."embedding" <=> ${literal}::vector)::float8 - CASE WHEN ${hasScopedLines}::boolean AND f."productLineId" = ANY(${scopedLineIds}::text[]) THEN 0.08 ELSE 0.0 END) ASC,
                         (c."embedding" <=> ${literal}::vector)::float8 ASC
                     ) AS "overall_rn",
                     ROW_NUMBER() OVER (
                       PARTITION BY f."slot"::text
                       ORDER BY
                         ((c."embedding" <=> ${literal}::vector)::float8 - CASE WHEN ${hasScopedLines}::boolean AND f."productLineId" = ANY(${scopedLineIds}::text[]) THEN 0.08 ELSE 0.0 END) ASC,
                         (c."embedding" <=> ${literal}::vector)::float8 ASC
                     ) AS "slot_rn"
              FROM "BrandFactChunk" c
              INNER JOIN "BrandFact" f ON f."id" = c."factId"
              WHERE c."tenantId" = ${tenantId}
                AND c."brandId" = ${brandId}
                AND f."tenantId" = ${tenantId}
                AND f."brandId" = ${brandId}
                AND c."embedding" IS NOT NULL
                AND (${!hasScopedLines}::boolean OR f."productLineId" IS NULL OR f."productLineId" = ANY(${scopedLineIds}::text[]))
            )
            SELECT "factId", "slot", "title", "sourceUrl", "productLineId", "seq", "content", "distance"
            FROM ranked
            WHERE "overall_rn" <= ${safeTopK}
               OR ("slot" IN ('PRODUCT_SPECS', 'DIFFERENTIATORS') AND "slot_rn" = 1)
          `;
          const scopedRows = scopedLineSet
            ? rows.filter(
                (row) => row.productLineId == null || scopedLineSet.has(row.productLineId),
              )
            : rows;
          if (scopedRows.length > 0) {
            const snippets: Array<RetrievedBrandFactSnippet & { seq: number }> = scopedRows.map(
              (row) => ({
                factId: row.factId,
                slot: toBrandFactSlot(row.slot),
                title: row.title,
                content: row.content,
                sourceUrl: row.sourceUrl ?? null,
                productLineId: row.productLineId ?? null,
                source: 'vector' as const,
                distance: Number(row.distance),
                seq: row.seq,
              }),
            );

            // Guarantee core slots (PRODUCT_SPECS & DIFFERENTIATORS) are represented even on large corpora
            for (const guaranteedSlot of ['PRODUCT_SPECS', 'DIFFERENTIATORS'] as const) {
              if (snippets.some((s) => s.slot === guaranteedSlot)) continue;
              const fallbackFact = nonEmptySortedFacts.find(
                (f) => toBrandFactSlot(f.slot) === guaranteedSlot,
              );
              if (!fallbackFact) continue;
              const excerpt = pickBestChunkForQuery(fallbackFact.content, trimmedQuery);
              if (!excerpt) continue;
              snippets.push({
                factId: fallbackFact.id,
                slot: guaranteedSlot,
                title: fallbackFact.title,
                content: excerpt,
                sourceUrl: fallbackFact.sourceUrl ?? null,
                productLineId: fallbackFact.productLineId ?? null,
                source: 'direct' as const,
                seq: 0,
              });
            }

            return snippets
              .sort((a, b) => {
                if (scopedLineSet) {
                  const aScope = a.productLineId && scopedLineSet.has(a.productLineId) ? 0 : 1;
                  const bScope = b.productLineId && scopedLineSet.has(b.productLineId) ? 0 : 1;
                  if (aScope !== bScope) return aScope - bScope;
                }
                const slotDiff = slotPriority(a.slot) - slotPriority(b.slot);
                if (slotDiff !== 0) return slotDiff;
                return a.seq - b.seq;
              })
              .map(({ seq: _seq, ...snippet }) => snippet);
          }
        }
      } catch (error) {
        this.logger.warn(
          `vector retrieval fallback to direct facts for brand=${brandId}: ${error instanceof Error ? error.message : 'unknown'}`,
        );
      }
    }

    return buildDirectFallbackSnippets(nonEmptySortedFacts, BRAND_FACT_DIRECT_RETRIEVAL_MAX);
  }
}

const DIRECT_FALLBACK_PER_CARD_FLOOR = 800;

/**
 * 安全降级直注裁剪（上限 BRAND_FACT_FULL_INJECT_MAX = 6,000 字）：
 * - 总字数 ≤ 6,000 字时全量直注；
 * - 超过 6,000 字（如索引构建中或失败降级）时，先为每张非空事实卡保留保底预算，
 *   再按槽位优先级（产线专属优先、参数 > 卖点 > 资质 > 案例 > 补充）补足剩余额度，
 *   确保所有核心事实卡均有有效内容注入，不因单卡过长饿死后续卡片（Issue #448）。
 */
export function buildDirectFallbackSnippets(
  facts: ReadonlyArray<{
    id: string;
    slot: string;
    title: string;
    content: string;
    sourceUrl?: string | null;
    productLineId?: string | null;
  }>,
  maxTotalChars: number = BRAND_FACT_FULL_INJECT_MAX,
): RetrievedBrandFactSnippet[] {
  const nonEmpty = facts
    .map((fact) => ({ fact, text: fact.content.trim() }))
    .filter((entry) => entry.text.length > 0);
  if (nonEmpty.length === 0 || maxTotalChars <= 0) {
    return [];
  }

  const totalLength = nonEmpty.reduce((sum, entry) => sum + entry.text.length, 0);
  if (totalLength <= maxTotalChars) {
    return nonEmpty.map(({ fact, text }) => ({
      factId: fact.id,
      slot: toBrandFactSlot(fact.slot),
      title: fact.title,
      content: text,
      sourceUrl: fact.sourceUrl ?? null,
      productLineId: fact.productLineId ?? null,
      source: 'direct' as const,
    }));
  }

  const floorPerCard = Math.max(
    1,
    Math.min(DIRECT_FALLBACK_PER_CARD_FLOOR, Math.floor(maxTotalChars / nonEmpty.length)),
  );
  const allocations = nonEmpty.map((entry) => Math.min(entry.text.length, floorPerCard));
  let remaining = maxTotalChars - allocations.reduce((sum, len) => sum + len, 0);

  for (let idx = 0; idx < nonEmpty.length && remaining > 0; idx += 1) {
    const capacity = nonEmpty[idx]!.text.length - allocations[idx]!;
    if (capacity <= 0) continue;
    const extra = Math.min(capacity, remaining);
    allocations[idx]! += extra;
    remaining -= extra;
  }

  const out: RetrievedBrandFactSnippet[] = [];
  for (let idx = 0; idx < nonEmpty.length; idx += 1) {
    const budget = allocations[idx]!;
    if (budget <= 0) continue;
    const { fact, text } = nonEmpty[idx]!;
    const clipped = text.length > budget ? text.slice(0, budget).trim() : text;
    if (!clipped) continue;
    out.push({
      factId: fact.id,
      slot: toBrandFactSlot(fact.slot),
      title: fact.title,
      content: clipped,
      sourceUrl: fact.sourceUrl ?? null,
      productLineId: fact.productLineId ?? null,
      source: 'direct',
    });
  }

  return out;
}
