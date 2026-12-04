import { describe, expect, it, vi } from 'vitest';
import { ComplianceService } from '../infra/compliance';
import { EmbeddingService, fakeEmbedding } from '../infra/embedding';
import { StorageService } from '../infra/storage';
import { VisionService } from '../infra/vision';
import type { PrismaService } from '../prisma/prisma.service';
import { BrandMediaTagRunner } from './brand-media-tag.runner';

function makeAsset(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: 'bma_1',
    tenantId: 't1',
    brandId: 'b1',
    productLineId: null,
    origin: 'PRODUCT_UPLOAD',
    title: 'IMG_4821',
    shotType: null,
    tags: [],
    description: null,
    tagStatus: 'NONE',
    objectKey: 't1/brand-media-bma_1.jpg',
    thumbKey: 't1/brand-media-bma_1-thumb.jpg',
    url: '/api/v2/brands/b1/media/bma_1/file',
    thumbUrl: '/api/v2/brands/b1/media/bma_1/thumb',
    mime: 'image/jpeg',
    bytes: 12345,
    width: 1280,
    height: 720,
    aiPrompt: null,
    aiModel: null,
    usedCount: 0,
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
    ...overrides,
  };
}

describe('BrandMediaTagRunner', () => {
  it('replaces raw camera filename title while preserving custom user title and writing 1024-dim vector embedding', async () => {
    const updateMany = vi.fn(async () => ({ count: 1 }));
    const executeRaw = vi.fn(async () => 1);
    const prisma = {
      base: {
        brandMediaAsset: {
          findFirst: vi
            .fn()
            .mockResolvedValueOnce(makeAsset({ id: 'bma_raw', title: 'IMG_4821' }))
            .mockResolvedValueOnce(makeAsset({ id: 'bma_custom', title: '我的自定义实拍标题' })),
          updateMany,
        },
        brand: {
          findFirst: vi.fn(async () => ({
            id: 'b1',
            name: 'AirView',
            category: '便携显示器',
            markets: [{ market: 'CN' }],
            productLines: [{ id: 'pl_156', name: 'AirView 15.6', category: '便携显示器' }],
          })),
        },
        $executeRaw: executeRaw,
      },
    } as unknown as PrismaService;

    const vision = {
      isFake: () => false,
      analyzeImage: vi.fn(async () => ({
        provider: 'openai' as const,
        model: 'qwen-vl-plus',
        fake: false,
        shotType: 'SCENARIO' as const,
        title: 'AirView 15.6连iPhone桌面实拍',
        description: '便携屏单线直连iPhone放在桌面办公，无模特出镜。',
        tags: ['iPhone', 'USB-C直连', '无模特'],
        suggestedProductLineId: 'pl_156',
      })),
    } as unknown as VisionService;

    const runner = new BrandMediaTagRunner(
      prisma,
      vision,
      EmbeddingService.fromEnv({ EMBEDDING_PROVIDER: 'fake' }),
      StorageService.fromEnv({ STORAGE_DRIVER: 'memory' }),
      new ComplianceService(),
    );

    // 1. Raw filename title IMG_4821 -> upgraded cleanly by VLM
    const rawRes = await runner.tagAsset({
      tenantId: 't1',
      brandId: 'b1',
      mediaId: 'bma_raw',
      imageBuffer: Buffer.from([1, 2, 3]),
    });
    expect(rawRes?.title).toBe('AirView 15.6连iPhone桌面实拍');
    expect(rawRes?.shotType).toBe('SCENARIO');
    expect(rawRes?.tags).toEqual(['iPhone', 'USB-C直连', '无模特']);
    expect(rawRes?.productLineId).toBe('pl_156');
    expect(rawRes?.tagStatus).toBe('READY');
    expect(executeRaw).toHaveBeenCalledTimes(1);

    // 2. Custom user title -> preserved when forceTitle is not set
    const customRes = await runner.tagAsset({
      tenantId: 't1',
      brandId: 'b1',
      mediaId: 'bma_custom',
      imageBuffer: Buffer.from([1, 2, 3]),
    });
    expect(customRes?.title).toBe('我的自定义实拍标题');
    expect(customRes?.shotType).toBe('SCENARIO');
    expect(customRes?.tagStatus).toBe('READY');
  });

  it('isolates product-line media with zero cross-line bleed and fuses pgvector + lexical ranking cleanly', async () => {
    const assets = [
      makeAsset({
        id: 'bma_iphone',
        productLineId: 'pl_monitor',
        title: '15.6寸便携屏连iPhone桌面实拍',
        shotType: 'SCENARIO',
        tags: ['iPhone', 'USB-C直连', '便携屏', '无模特'],
        description: '单根USB-C线连接iPhone与15.6寸便携屏，桌面办公实拍。',
        tagStatus: 'READY',
        usedCount: 0,
      }),
      makeAsset({
        id: 'bma_line_b',
        productLineId: 'pl_hub',
        title: '扩展坞连iPhone实拍（另一产品线）',
        shotType: 'SCENARIO',
        tags: ['iPhone', 'USB-C直连'],
        description: '另一产品线不应串入便携屏文章。',
        tagStatus: 'READY',
        usedCount: 0,
      }),
      makeAsset({
        id: 'bma_general_port',
        productLineId: null,
        title: '全功能Type-C接口特写',
        shotType: 'DETAIL',
        tags: ['USB-C', '接口特写'],
        description: '机身侧面双Type-C与供电口细节。',
        tagStatus: 'READY',
        usedCount: 1,
      }),
      makeAsset({
        id: 'bma_unrelated_cert',
        productLineId: null,
        title: '工厂ISO资质证书',
        shotType: 'PROOF',
        tags: ['ISO9001', '认证'],
        description: '质量管理体系认证扫描件。',
        tagStatus: 'READY',
        usedCount: 0,
      }),
    ];

    const prisma = {
      base: {
        brandMediaAsset: {
          findMany: vi.fn(async () => assets),
        },
        $queryRaw: vi.fn(async () => [
          { id: 'bma_iphone', distance: 0.14 },
          { id: 'bma_general_port', distance: 0.32 },
        ]),
      },
    } as unknown as PrismaService;

    const embedding = {
      embed: vi.fn(async () => ({
        provider: 'fake' as const,
        model: 'bge-m3',
        fake: true,
        vectors: [fakeEmbedding('iPhone USB-C portable monitor')],
      })),
    } as unknown as EmbeddingService;

    const runner = new BrandMediaTagRunner(
      prisma,
      VisionService.fromEnv({ VISION_PROVIDER: 'fake' }),
      embedding,
      StorageService.fromEnv({ STORAGE_DRIVER: 'memory' }),
      new ComplianceService(),
    );

    const hits = await runner.retrieveRelevantBrandMedia({
      tenantId: 't1',
      brandId: 'b1',
      query: 'iPhone 15 怎么用 USB-C 一线直连便携屏',
      productLineId: 'pl_monitor',
      minScore: 0.28,
      limit: 5,
    });

    // Zero cross-line bleed (bma_line_b excluded), unrelated cert below minScore excluded
    expect(hits.map((h) => h.id)).toEqual(['bma_iphone', 'bma_general_port']);
    expect(hits[0]!.matchSource).toBe('hybrid');
    expect(hits[0]!.matchedTags).toEqual(expect.arrayContaining(['iPhone', 'USB-C直连']));
    expect(hits[0]!.markdownSnippet).toBe(
      '![15.6寸便携屏连iPhone桌面实拍](/api/v2/brands/b1/media/bma_iphone/file)',
    );
  });

  it('marks asset tagStatus as FAILED gracefully when vision upstream fails', async () => {
    const updateMany = vi.fn(async () => ({ count: 1 }));
    const prisma = {
      base: {
        brandMediaAsset: {
          findFirst: vi.fn(async () => makeAsset({ id: 'bma_err', title: 'IMG_9999' })),
          updateMany,
        },
        brand: {
          findFirst: vi.fn(async () => ({
            id: 'b1',
            name: 'AirView',
            category: '便携屏',
            markets: [{ market: 'CN' }],
            productLines: [],
          })),
        },
      },
    } as unknown as PrismaService;

    const brokenVision = {
      isFake: () => false,
      analyzeImage: vi.fn(async () => {
        throw new Error('vlm timeout');
      }),
    } as unknown as VisionService;

    const runner = new BrandMediaTagRunner(
      prisma,
      brokenVision,
      EmbeddingService.fromEnv({ EMBEDDING_PROVIDER: 'fake' }),
      StorageService.fromEnv({ STORAGE_DRIVER: 'memory' }),
      new ComplianceService(),
    );

    const res = await runner.tagAsset({
      tenantId: 't1',
      brandId: 'b1',
      mediaId: 'bma_err',
      imageBuffer: Buffer.from([1, 2, 3]),
    });
    expect(res?.tagStatus).toBe('FAILED');
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'bma_err', brandId: 'b1', tenantId: 't1' },
      data: { tagStatus: 'FAILED' },
    });
  });
});
