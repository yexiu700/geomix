import 'reflect-metadata';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { parseEnv } from '@geomix/shared';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { passwordFingerprint } from '../auth/auth.service';
import { PrismaAuthStore } from '../auth/prisma-auth.store';
import { signToken } from '../auth/token';
import { QuotaService } from '../billing/quota.service';
import { createApiApp } from '../common/create-api-app';
import { FreeActionRateLimiter } from '../common/free-action-rate-limiter';
import { ComplianceService } from '../infra/compliance';
import { LlmService } from '../infra/llm';
import { PrismaService } from '../prisma/prisma.service';
import {
  buildGeoWriteMessages,
  StudioGenerationService,
} from '../studio/studio-generation.service';
import { currentTenantId } from '../tenant/tenant-context';
import type { BrandFactIndexRunner } from './brand-fact-index.runner';

type MediaRow = {
  id: string;
  tenantId: string;
  brandId: string;
  productLineId: string | null;
  origin: string;
  title: string;
  shotType: string | null;
  tags: string[];
  description: string | null;
  tagStatus: string;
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

describe('Brand Media Auto-Tagging & Writing Match HTTP API (Chapter 1)', () => {
  let app: INestApplication;
  let baseUrl: string;
  let jwtAccessSecret: string;
  const assets: MediaRow[] = [];

  const brands = [
    {
      id: 'brand_m1',
      tenantId: 'tenant_m',
      name: 'AirView',
      category: '便携显示器',
      markets: [{ market: 'CN' }],
      productLines: [
        {
          id: 'pl_monitor',
          brandId: 'brand_m1',
          name: 'AirView 15.6',
          category: '便携显示器',
          localNamesJson: {},
          localCategoriesJson: {},
          seedPromptsJson: {},
          competitorsJson: {},
          sortOrder: 0,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        {
          id: 'pl_hub',
          brandId: 'brand_m1',
          name: 'AirDock',
          category: '扩展坞',
          localNamesJson: {},
          localCategoriesJson: {},
          seedPromptsJson: {},
          competitorsJson: {},
          sortOrder: 1,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ],
    },
  ];

  const scoped = {
    brand: {
      findFirst: vi.fn(async (args: { where: { id: string } }) => {
        const tid = currentTenantId();
        return brands.find((b) => b.id === args.where.id && (!tid || b.tenantId === tid)) ?? null;
      }),
    },
    brandProductLine: {
      findFirst: vi.fn(async (args: { where: { id: string; brandId: string } }) => {
        const tid = currentTenantId();
        const brand = brands.find(
          (b) => b.id === args.where.brandId && (!tid || b.tenantId === tid),
        );
        return brand?.productLines.find((pl) => pl.id === args.where.id) ?? null;
      }),
    },
    brandMediaAsset: {
      findMany: vi.fn(
        async (args: {
          where: { brandId: string; id?: { in: string[] }; tagStatus?: { in: string[] } };
        }) => {
          const tid = currentTenantId();
          return assets.filter((a) => {
            if (a.brandId !== args.where.brandId) return false;
            if (tid && a.tenantId !== tid) return false;
            if (args.where.id?.in && !args.where.id.in.includes(a.id)) return false;
            if (args.where.tagStatus?.in && !args.where.tagStatus.in.includes(a.tagStatus)) {
              return false;
            }
            return true;
          });
        },
      ),
      findFirst: vi.fn(async (args: { where: { id: string; brandId?: string } }) => {
        const tid = currentTenantId();
        return (
          assets.find(
            (a) =>
              a.id === args.where.id &&
              (!args.where.brandId || a.brandId === args.where.brandId) &&
              (!tid || a.tenantId === tid),
          ) ?? null
        );
      }),
      update: vi.fn(async (args: { where: { id: string }; data: Partial<MediaRow> }) => {
        const tid = currentTenantId();
        const found = assets.find((a) => a.id === args.where.id && (!tid || a.tenantId === tid));
        if (!found) throw new Error('not found');
        Object.assign(found, args.data);
        return found;
      }),
    },
  };

  const base = {
    $disconnect: vi.fn(async () => undefined),
    $executeRaw: vi.fn(async () => 1),
    $queryRaw: vi.fn(async () => []),
    brand: {
      findFirst: vi.fn(async (args: { where: { id: string; tenantId: string } }) => {
        return (
          brands.find((b) => b.id === args.where.id && b.tenantId === args.where.tenantId) ?? null
        );
      }),
    },
    brandMediaAsset: {
      findFirst: vi.fn(
        async (args: { where: { id: string; brandId: string; tenantId: string } }) => {
          return (
            assets.find(
              (a) =>
                a.id === args.where.id &&
                a.brandId === args.where.brandId &&
                a.tenantId === args.where.tenantId,
            ) ?? null
          );
        },
      ),
      findMany: vi.fn(async (args: { where: { tenantId: string; brandId: string } }) => {
        return assets.filter(
          (a) => a.tenantId === args.where.tenantId && a.brandId === args.where.brandId,
        );
      }),
      updateMany: vi.fn(
        async (args: {
          where: { id: string; brandId: string; tenantId: string };
          data: Partial<MediaRow>;
        }) => {
          const found = assets.find(
            (a) =>
              a.id === args.where.id &&
              a.brandId === args.where.brandId &&
              a.tenantId === args.where.tenantId,
          );
          if (!found) return { count: 0 };
          Object.assign(found, args.data);
          return { count: 1 };
        },
      ),
    },
    $transaction: vi.fn(async <T>(fn: (tx: unknown) => Promise<T>) => {
      const tx = {
        brandMediaAsset: {
          create: async (args: {
            data: Partial<MediaRow> & {
              id: string;
              tenantId: string;
              brandId: string;
              title: string;
              objectKey: string;
              url: string;
              mime: string;
              bytes: number;
              width: number;
              height: number;
            };
          }) => {
            const row: MediaRow = {
              id: args.data.id,
              tenantId: args.data.tenantId,
              brandId: args.data.brandId,
              productLineId: args.data.productLineId ?? null,
              origin: args.data.origin ?? 'PRODUCT_UPLOAD',
              title: args.data.title,
              shotType: args.data.shotType ?? null,
              tags: args.data.tags ?? [],
              description: args.data.description ?? null,
              tagStatus: args.data.tagStatus ?? 'NONE',
              objectKey: args.data.objectKey,
              thumbKey: args.data.thumbKey ?? null,
              url: args.data.url,
              thumbUrl: args.data.thumbUrl ?? null,
              mime: args.data.mime,
              bytes: args.data.bytes,
              width: args.data.width,
              height: args.data.height,
              aiPrompt: args.data.aiPrompt ?? null,
              aiModel: args.data.aiModel ?? null,
              usedCount: 0,
              createdAt: new Date(),
            };
            assets.push(row);
            return row;
          },
        },
      };
      return fn(tx);
    }),
  };

  function makeAuthHeader() {
    const now = Math.floor(Date.now() / 1000);
    const token = signToken(
      {
        sub: 'u_m',
        tid: 'tenant_m',
        role: 'MERCHANT',
        typ: 'access',
        fp: passwordFingerprint('hash'),
        lms: Date.now(),
        iat: now,
        exp: now + 900,
      },
      jwtAccessSecret,
    );
    return { authorization: `Bearer ${token}` };
  }

  beforeAll(async () => {
    app = await createApiApp();
    jwtAccessSecret = parseEnv().JWT_ACCESS_SECRET;

    const authStore = app.get(PrismaAuthStore);
    vi.spyOn(authStore, 'findUserById').mockResolvedValue({
      id: 'u_m',
      tenantId: 'tenant_m',
      username: 'm',
      passwordHash: 'hash',
      nickname: 'M',
      role: 'MERCHANT',
      uiPrefs: null,
      tenantName: 'Tenant M',
      isActive: true,
      expiresAt: new Date(Date.now() + 86_400_000),
    });
    vi.spyOn(authStore, 'latestRevokeAt').mockResolvedValue(null);

    const prismaService = app.get(PrismaService);
    vi.spyOn(prismaService, 'scoped', 'get').mockReturnValue(
      scoped as unknown as PrismaService['scoped'],
    );
    vi.spyOn(prismaService, 'base', 'get').mockReturnValue(
      base as unknown as PrismaService['base'],
    );

    const quotaService = app.get(QuotaService);
    vi.spyOn(quotaService, 'consume').mockResolvedValue({
      used: 0n,
      limit: 100n * 1024n * 1024n,
    });
    vi.spyOn(quotaService, 'read').mockResolvedValue([
      { key: 'STORAGE_BYTES', used: 0n, limit: 100n * 1024n * 1024n, measure: 'stock' },
    ]);

    await app.listen(0, '127.0.0.1');
    const addr = app.getHttpServer().address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    assets.splice(0, assets.length);
    app.get(FreeActionRateLimiter).reset();
  });

  it('auto-tags on upload, supports filtering/PATCH/batch re-tag, and matches relevant real photos for writing', async () => {
    const jpg = await sharp({
      create: { width: 640, height: 480, channels: 3, background: { r: 28, g: 32, b: 40 } },
    })
      .jpeg({ quality: 80 })
      .toBuffer();

    // 1. Upload photo with productLineId -> auto-tagged inline in fake Vision mode
    const form = new FormData();
    form.append(
      'file',
      new Blob([new Uint8Array(jpg)], { type: 'image/jpeg' }),
      'AirView 15.6 iPhone USB-C 桌面实拍.jpg',
    );
    form.append('productLineId', 'pl_monitor');

    const upRes = await fetch(`${baseUrl}/api/v2/brands/brand_m1/media`, {
      method: 'POST',
      headers: makeAuthHeader(),
      body: form,
    });
    expect(upRes.status).toBe(200);
    const upJson = (await upRes.json()) as {
      code: number;
      data: {
        item: {
          id: string;
          shotType: string;
          tags: string[];
          tagStatus: string;
          productLineId: string | null;
        };
      };
    };
    expect(upJson.code).toBe(0);
    const mediaId = upJson.data.item.id;
    expect(upJson.data.item.shotType).toBe('SCENARIO');
    expect(upJson.data.item.tagStatus).toBe('READY');
    expect(upJson.data.item.productLineId).toBe('pl_monitor');
    expect(upJson.data.item.tags).toEqual(expect.arrayContaining(['iPhone', 'USB-C']));

    // 2. Upload second untagged asset (autoTag=false) bound to another product line
    const form2 = new FormData();
    form2.append('file', new Blob([new Uint8Array(jpg)], { type: 'image/jpeg' }), 'IMG_0002.jpg');
    form2.append('productLineId', 'pl_hub');
    form2.append('autoTag', 'false');
    const upRes2 = await fetch(`${baseUrl}/api/v2/brands/brand_m1/media`, {
      method: 'POST',
      headers: makeAuthHeader(),
      body: form2,
    });
    expect(upRes2.status).toBe(200);
    const upJson2 = (await upRes2.json()) as { data: { item: { id: string; tagStatus: string } } };
    expect(upJson2.data.item.tagStatus).toBe('NONE');

    // 3. Filter GET /media by shotType & q
    const filterRes = await fetch(
      `${baseUrl}/api/v2/brands/brand_m1/media?shotType=SCENARIO&q=iPhone`,
      { headers: makeAuthHeader() },
    );
    expect(filterRes.status).toBe(200);
    const filterJson = (await filterRes.json()) as { data: { items: Array<{ id: string }> } };
    expect(filterJson.data.items.map((item) => item.id)).toEqual([mediaId]);

    // 4. PATCH media tags/description cleanly
    const patchRes = await fetch(`${baseUrl}/api/v2/brands/brand_m1/media/${mediaId}`, {
      method: 'PATCH',
      headers: { ...makeAuthHeader(), 'content-type': 'application/json' },
      body: JSON.stringify({
        shotType: 'SCENARIO',
        tags: ['iPhone', 'USB-C直连', '无模特'],
        description: '15.6寸便携屏单线直连iPhone桌面实拍，无模特出镜。',
      }),
    });
    expect(patchRes.status).toBe(200);
    const patchJson = (await patchRes.json()) as {
      data: { tags: string[]; description: string; tagStatus: string };
    };
    expect(patchJson.data.tags).toEqual(['iPhone', 'USB-C直连', '无模特']);
    expect(patchJson.data.description).toContain('无模特出镜');

    // 5. Batch auto-tag untagged photo
    const batchRes = await fetch(`${baseUrl}/api/v2/brands/brand_m1/media/auto-tag-batch`, {
      method: 'POST',
      headers: { ...makeAuthHeader(), 'content-type': 'application/json' },
      body: JSON.stringify({ onlyUntagged: true }),
    });
    expect(batchRes.status).toBe(200);
    const batchJson = (await batchRes.json()) as { data: { tagged: number; failed: number } };
    expect(batchJson.data.tagged).toBe(1);
    expect(batchJson.data.failed).toBe(0);

    // 6. Match endpoint scopes strictly to pl_monitor and returns markdownSnippet + matchedTags
    const matchRes = await fetch(`${baseUrl}/api/v2/brands/brand_m1/media/match`, {
      method: 'POST',
      headers: { ...makeAuthHeader(), 'content-type': 'application/json' },
      body: JSON.stringify({
        query: 'iPhone 怎么用 USB-C 一线直连便携屏',
        productLineId: 'pl_monitor',
        minScore: 0.2,
      }),
    });
    expect(matchRes.status).toBe(200);
    const matchJson = (await matchRes.json()) as {
      data: {
        items: Array<{
          id: string;
          score: number;
          matchedTags: string[];
          markdownSnippet: string;
        }>;
      };
    };
    expect(matchJson.data.items.map((item) => item.id)).toEqual([mediaId]);
    expect(matchJson.data.items[0]!.matchedTags).toEqual(
      expect.arrayContaining(['iPhone', 'USB-C直连']),
    );
    expect(matchJson.data.items[0]!.markdownSnippet).toContain(
      `/api/v2/brands/brand_m1/media/${mediaId}/file`,
    );
  });

  it('surfaces rich tagged media metadata in Studio writing prompts and strips hallucinated media URLs', async () => {
    const messages = buildGeoWriteMessages({
      tenantId: 't1',
      articleId: 'ga_1',
      brand: { id: 'brand_m1', name: 'AirView', category: '便携显示器' },
      market: {
        id: 'bm_1',
        market: 'CN',
        locale: 'zh-CN',
        region: 'CN',
        localBrandName: 'AirView',
        aliases: [],
        ownedDomains: ['airview.example.com'],
        competitors: ['CompA'],
      },
      recipe: 'AUTHORITY_GUIDE',
      targetFormat: 'CN_DEEP_REVIEW',
      targetPrompt: 'iPhone 15 怎么一线直连便携显示器',
      outlineH2: [],
      targetFanOuts: [],
      factSnippets: [],
      matchedFactIds: [],
      brandMediaAssets: [
        {
          id: 'bma_real_iphone',
          title: '15.6寸便携屏连iPhone实拍',
          url: '/api/v2/brands/brand_m1/media/bma_real_iphone/file',
          shotType: 'SCENARIO',
          tags: ['iPhone', 'USB-C直连', '无模特'],
          description: '单根USB-C线连接iPhone放在桌面上。',
        },
      ],
      reservationShadow: true,
      onDelta: () => undefined,
    });

    const userMsg = messages[1]!.content;
    expect(userMsg).toContain('Available Brand Media Assets');
    expect(userMsg).toContain('[使用场景] 15.6寸便携屏连iPhone实拍');
    expect(userMsg).toContain('标签: iPhone、USB-C直连、无模特');
    expect(userMsg).toContain('画面: 单根USB-C线连接iPhone放在桌面上。');

    // Verify StudioGenerationService strips fabricated brand media URL while keeping real catalog ID
    const llm = {
      usesFakePrimary: () => false,
      hasFakeFallback: () => false,
      streamComplete: vi.fn(async () => ({
        provider: 'mock',
        model: 'mock-quality',
        fake: false,
        text: [
          'iPhone 15 全系可通过一根全功能 USB-C 线直接驱动便携显示器。',
          '',
          '## 连接实拍',
          '![真图](/api/v2/brands/brand_m1/media/bma_real_iphone/file)',
          '![模型编造的假图](/api/v2/brands/brand_m1/media/bma_hallucinated_999/file)',
          '',
          '## 参数对比',
          '| 型号 | 接口 | 供电 |',
          '| --- | --- | --- |',
          '| AirView 15.6 | 双 Type-C | PD 30W |',
          '',
          '## 常见问题 FAQ',
          '**Q: 原装线可以直连吗？**\nA: 不能，需要支持 DP Alt Mode 的全功能线。',
        ].join('\n'),
        tokensIn: 100,
        tokensOut: 150,
      })),
    } as unknown as LlmService;

    const gen = new StudioGenerationService(llm, new ComplianceService(), {
      retrieveRelevantBrandFacts: vi.fn(async () => []),
    } as unknown as BrandFactIndexRunner);

    const out = await gen.generateArticle({
      tenantId: 't1',
      articleId: 'ga_media_guard_1',
      brand: { id: 'brand_m1', name: 'AirView', category: '便携显示器' },
      market: {
        id: 'bm_1',
        market: 'CN',
        locale: 'zh-CN',
        region: 'CN',
        localBrandName: 'AirView',
        aliases: [],
        ownedDomains: ['airview.example.com'],
        competitors: ['CompA'],
      },
      recipe: 'AUTHORITY_GUIDE',
      targetFormat: 'CN_DEEP_REVIEW',
      targetPrompt: 'iPhone 15 怎么一线直连便携显示器',
      outlineH2: [],
      targetFanOuts: [],
      factSnippets: [],
      matchedFactIds: [],
      brandMediaAssets: [
        {
          id: 'bma_real_iphone',
          title: '15.6寸便携屏连iPhone实拍',
          url: '/api/v2/brands/brand_m1/media/bma_real_iphone/file',
          shotType: 'SCENARIO',
          tags: ['iPhone', 'USB-C直连'],
        },
      ],
      reservationShadow: true,
    });

    expect(out.contentMarkdown).toContain('/api/v2/brands/brand_m1/media/bma_real_iphone/file');
    expect(out.contentMarkdown).not.toContain('bma_hallucinated_999');
  });
});
