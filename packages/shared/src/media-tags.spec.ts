import { describe, expect, it } from 'vitest';
import { resolveVisionSettings } from './adapters';
import { updateBrandMediaSchema } from './brands';
import {
  BRAND_MEDIA_MAX_TAGS,
  autoTagBrandMediaBatchSchema,
  brandMediaListQuerySchema,
  buildMediaMarkdownSnippet,
  buildMediaSearchText,
  buildMediaWritingReferenceBlock,
  inferPreferredShotTypesFromQuery,
  isRawFilenameTitle,
  matchBrandMediaSchema,
  normalizeMediaTags,
  parseMediaTagInput,
  sanitizeGeneratedMediaMarkdown,
  scoreBrandMediaRelevance,
  tokenizeMediaQuery,
} from './media-tags';

describe('media-tags shared domain helpers', () => {
  it('normalizes and deduplicates tags case-insensitively and caps length/count', () => {
    const tags = normalizeMediaTags([
      ' #iPhone ',
      'iphone',
      'USB-C直连，',
      '  ',
      '桌面办公',
      '15.6寸',
      '无模特',
      '便携屏',
      '反充供电',
      '横屏办公',
      '额外第九个标签应截断',
    ]);
    expect(tags).toHaveLength(BRAND_MEDIA_MAX_TAGS);
    expect(tags[0]).toBe('iPhone');
    expect(tags[1]).toBe('USB-C直连');
    expect(tags).not.toContain('额外第九个标签应截断');

    expect(parseMediaTagInput('iPhone, USB-C、桌面办公；无模特\n15.6寸')).toEqual([
      'iPhone',
      'USB-C',
      '桌面办公',
      '无模特',
      '15.6寸',
    ]);
  });

  it('detects raw camera/system filenames while preserving custom human titles', () => {
    expect(isRawFilenameTitle('IMG_4821.JPG')).toBe(true);
    expect(isRawFilenameTitle('DSC00412')).toBe(true);
    expect(isRawFilenameTitle('微信图片_20261203120000')).toBe(true);
    expect(isRawFilenameTitle('Screenshot 2026-12-03 at 10.12.00')).toBe(true);
    expect(isRawFilenameTitle('产品实拍图')).toBe(true);
    expect(isRawFilenameTitle('   ')).toBe(true);

    expect(isRawFilenameTitle('DXP4800 实拍图')).toBe(false);
    expect(isRawFilenameTitle('15.6寸便携屏连iPhone实拍')).toBe(false);
    expect(isRawFilenameTitle('Portable monitor connected to iPhone via USB-C')).toBe(false);
  });

  it('ranks cross-industry photos accurately and rejects unrelated photos cleanly', () => {
    const iphoneMonitor = {
      title: '15.6寸便携屏连iPhone桌面实拍',
      shotType: 'SCENARIO' as const,
      tags: ['iPhone', 'USB-C直连', '便携屏', '桌面办公', '无模特'],
      description: '15.6寸便携显示器通过单根USB-C线连接iPhone放置在木质桌面，无人物出镜。',
      productLineId: 'pl_monitor',
      usedCount: 0,
    };
    const macbookMonitor = {
      title: 'MacBook扩展双屏办公实拍',
      shotType: 'SCENARIO' as const,
      tags: ['MacBook', '双屏办公', '便携屏'],
      description: '便携屏作为MacBook副屏在办公桌上竖屏显示代码。',
      productLineId: 'pl_monitor',
      usedCount: 3,
    };
    const saasDashboard = {
      title: '权限审计看板暗色界面',
      shotType: 'DETAIL' as const,
      tags: ['权限管理', 'SSO', '审计日志', '界面截图'],
      description: '企业级SaaS权限矩阵与实时审计日志页面截图。',
      productLineId: null,
      usedCount: 0,
    };

    const query = 'iPhone 15 怎么用 USB-C 一线直连便携屏';
    const iphoneScore = scoreBrandMediaRelevance(query, iphoneMonitor, {
      productLineId: 'pl_monitor',
    });
    const macScore = scoreBrandMediaRelevance(query, macbookMonitor, {
      productLineId: 'pl_monitor',
    });
    const saasScore = scoreBrandMediaRelevance(query, saasDashboard, {
      productLineId: 'pl_monitor',
    });

    expect(iphoneScore.matchedTags).toEqual(expect.arrayContaining(['iPhone', 'USB-C直连']));
    expect(iphoneScore.score).toBeGreaterThan(macScore.score);
    expect(iphoneScore.score).toBeGreaterThan(0.5);
    expect(saasScore.score).toBe(0);

    // Hybrid vector + lexical boosts relevant match cleanly
    const hybrid = scoreBrandMediaRelevance('How to connect iPhone via USB-C', iphoneMonitor, {
      productLineId: 'pl_monitor',
      vectorSimilarity: 0.84,
    });
    expect(hybrid.matchSource).toBe('hybrid');
    expect(hybrid.score).toBeGreaterThan(0.75);

    // SaaS query matches SaaS screenshot cleanly (cross-industry compatibility)
    const saasMatch = scoreBrandMediaRelevance('企业权限管理与SSO审计日志配置', saasDashboard);
    expect(saasMatch.score).toBeGreaterThan(0.5);
    expect(saasMatch.matchedTags).toEqual(expect.arrayContaining(['权限管理', 'SSO', '审计日志']));
  });

  it('infers shot type intent and tokenizes mixed technical queries', () => {
    expect(inferPreferredShotTypesFromQuery('iPhone 怎么连接便携屏 接口供电')).toEqual(
      expect.arrayContaining(['SCENARIO', 'DETAIL']),
    );
    expect(inferPreferredShotTypesFromQuery('OLED vs IPS brightness comparison')).toContain(
      'COMPARISON',
    );
    expect(inferPreferredShotTypesFromQuery('ISO27001 资质认证报告')).toContain('PROOF');

    const tokens = tokenizeMediaQuery('iPhone 15 Pro USB-C 便携显示器');
    expect(tokens).toEqual(expect.arrayContaining(['iphone', '15', 'pro', 'usb-c', 'usb', '便携']));
  });

  it('formats writing reference blocks and strips hallucinated brand media URLs', () => {
    const items = [
      {
        id: 'bma_real_1',
        brandId: 'brand_1',
        title: '15.6寸便携屏连iPhone实拍',
        shotType: 'SCENARIO' as const,
        tags: ['iPhone', 'USB-C直连'],
        description: '桌面单线直连实拍，无模特出镜。',
      },
    ];

    expect(buildMediaMarkdownSnippet(items[0]!)).toBe(
      '![15.6寸便携屏连iPhone实拍](/api/v2/brands/brand_1/media/bma_real_1/file)',
    );

    const zhBlock = buildMediaWritingReferenceBlock(items, 'zh-CN');
    expect(zhBlock).toContain('可用品牌实拍图库');
    expect(zhBlock).toContain('/api/v2/brands/brand_1/media/bma_real_1/file');
    expect(zhBlock).toContain('标签：iPhone、USB-C直连');

    const enBlock = buildMediaWritingReferenceBlock(items, 'en-US');
    expect(enBlock).toContain('Available Verified Brand Real Photos');
    expect(enBlock).toContain('Tags: iPhone, USB-C直连');

    const md = [
      '## 连接步骤',
      '![真图](/api/v2/brands/brand_1/media/bma_real_1/file)',
      '![编造假图](/api/v2/brands/brand_1/media/bma_fake_999/file)',
      '![外链图](https://cdn.example.com/diagram.png)',
    ].join('\n\n');

    const sanitized = sanitizeGeneratedMediaMarkdown(md, 'brand_1', new Set(['bma_real_1']));
    expect(sanitized).toContain('bma_real_1');
    expect(sanitized).not.toContain('bma_fake_999');
    expect(sanitized).toContain('https://cdn.example.com/diagram.png');
  });

  it('builds compact search text and validates schemas backward-compatibly', () => {
    const text = buildMediaSearchText({
      title: '15.6寸便携屏接口特写',
      shotType: 'DETAIL',
      productLineName: 'AirView 15.6',
      tags: ['USB-C', 'Mini HDMI'],
      description: '机身左侧双全功能Type-C接口实拍。',
    });
    expect(text).toContain('AirView 15.6');
    expect(text).toContain('细节特写 detail');
    expect(text).toContain('USB-C Mini HDMI');

    // Backward compatible title-only PATCH
    expect(updateBrandMediaSchema.parse({ title: '新说明' })).toEqual({ title: '新说明' });
    // Partial tagging PATCH
    expect(
      updateBrandMediaSchema.parse({
        shotType: 'SCENARIO',
        tags: ['iPhone', 'USB-C'],
        description: '  ',
      }),
    ).toEqual({
      shotType: 'SCENARIO',
      tags: ['iPhone', 'USB-C'],
      description: null,
    });
    // Empty PATCH rejected
    expect(() => updateBrandMediaSchema.parse({})).toThrow();

    expect(brandMediaListQuerySchema.parse({ shotType: 'DETAIL', q: 'USB-C' })).toEqual({
      shotType: 'DETAIL',
      q: 'USB-C',
    });
    expect(autoTagBrandMediaBatchSchema.parse({})).toEqual({
      onlyUntagged: true,
      forceTitle: false,
    });
    expect(matchBrandMediaSchema.parse({ query: 'iPhone USB-C' })).toEqual({
      query: 'iPhone USB-C',
      limit: 6,
      minScore: 0,
    });
  });

  it('resolves VisionSettings cleanly for fake and openai providers', () => {
    expect(resolveVisionSettings({})).toMatchObject({
      provider: 'fake',
      baseUrl: null,
      model: 'fake-vision',
    });
    expect(
      resolveVisionSettings({
        VISION_PROVIDER: 'openai',
        VISION_BASE_URL: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
        VISION_MODEL: 'qwen-vl-plus',
        VISION_TIMEOUT_MS: '20000',
      }),
    ).toMatchObject({
      provider: 'openai',
      baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
      model: 'qwen-vl-plus',
      timeoutMs: 20000,
    });
    expect(() =>
      resolveVisionSettings({
        VISION_PROVIDER: 'openai',
        VISION_BASE_URL: 'http://insecure.local',
      }),
    ).toThrow(/https/);
  });
});
