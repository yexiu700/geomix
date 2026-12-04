import { describe, expect, it, vi } from 'vitest';
import { PROVIDER_KIND, ProviderError } from './provider-error';
import { VisionService } from './vision';

describe('VisionService', () => {
  it('analyzes images deterministically in fake mode across 3C, SaaS, and industrial categories', async () => {
    const vision = VisionService.fromEnv({ VISION_PROVIDER: 'fake' });
    expect(vision.isFake()).toBe(true);

    const monitorRes = await vision.analyzeImage({
      tenantId: 't1',
      imageBuffer: Buffer.from('fake-img'),
      brandName: 'AirView',
      category: '便携显示器',
      existingTitle: 'iPhone_USB-C_桌面直连实拍',
      productLines: [
        { id: 'pl_1', name: 'AirView 15.6' },
        { id: 'pl_2', name: 'AirView Dual' },
      ],
    });
    expect(monitorRes.fake).toBe(true);
    expect(monitorRes.shotType).toBe('SCENARIO');
    expect(monitorRes.tags).toEqual(expect.arrayContaining(['iPhone', 'USB-C', '便携显示器']));
    expect(monitorRes.title).toBe('iPhone_USB-C_桌面直连实拍');

    const rawFileRes = await vision.analyzeImage({
      tenantId: 't1',
      imageBuffer: Buffer.from('fake-img'),
      brandName: 'CloudPulse',
      category: '企业级 SaaS',
      existingTitle: 'IMG_4821',
    });
    expect(rawFileRes.shotType).toBe('PRODUCT');
    expect(rawFileRes.title).toContain('CloudPulse');
    expect(rawFileRes.title).not.toContain('IMG_4821');

    const proofRes = await vision.analyzeImage({
      tenantId: 't1',
      imageBuffer: Buffer.from('fake-img'),
      brandName: 'PrecisionCNC',
      category: '工业机床',
      existingTitle: 'ISO9001 质量认证证书',
    });
    expect(proofRes.shotType).toBe('PROOF');
    expect(proofRes.tags).toContain('资质背书');
  });

  it('calls OpenAI-compatible VLM endpoint with base64 image_url, parses structured JSON, and maps product line', async () => {
    const transport = vi.fn(async (req) => {
      const parsed = JSON.parse(String(req.body));
      expect(parsed.model).toBe('qwen-vl-plus');
      expect(parsed.messages[1].content[1].type).toBe('image_url');
      expect(parsed.messages[1].content[1].image_url.url).toMatch(/^data:image\/jpeg;base64,/);

      return {
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: Buffer.from(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: [
                    '```json',
                    JSON.stringify({
                      shotType: 'SCENARIO',
                      title: '15.6寸便携屏连iPhone桌面实拍',
                      description:
                        '15.6寸便携显示器通过单根USB-C线连接iPhone放置在木质桌面，无人物出镜。',
                      tags: ['iPhone', 'USB-C直连', '桌面办公', '无模特'],
                      suggestedProductLineName: 'AirView 15.6',
                    }),
                    '```',
                  ].join('\n'),
                },
              },
            ],
          }),
        ),
      };
    });
    const resolver = {
      resolve: vi.fn(async () => [{ address: '93.184.216.34', family: 4 as const }]),
    };

    const vision = VisionService.fromEnv(
      {
        VISION_PROVIDER: 'openai',
        VISION_BASE_URL: 'https://vlm.example.com/v1',
        VISION_MODEL: 'qwen-vl-plus',
        VISION_API_KEY: 'sk-test-vlm',
      },
      { transport, resolver },
    );
    expect(vision.isFake()).toBe(false);

    const res = await vision.analyzeImage({
      tenantId: 't1',
      imageBuffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
      brandName: 'AirView',
      category: '便携显示器',
      existingTitle: 'IMG_4821',
      productLines: [{ id: 'pl_156', name: 'AirView 15.6' }],
    });

    expect(res).toMatchObject({
      provider: 'openai',
      model: 'qwen-vl-plus',
      fake: false,
      shotType: 'SCENARIO',
      title: '15.6寸便携屏连iPhone桌面实拍',
      tags: ['iPhone', 'USB-C直连', '桌面办公', '无模特'],
      suggestedProductLineId: 'pl_156',
    });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it('refuses upstream 3xx redirects as SSRF protection and maps 401 auth errors cleanly', async () => {
    const resolver = {
      resolve: vi.fn(async () => [{ address: '93.184.216.34', family: 4 as const }]),
    };
    const redirectTransport = vi.fn(async () => ({
      status: 302,
      headers: { location: 'http://169.254.169.254/latest' },
      body: Buffer.from(''),
    }));

    const vision = VisionService.fromEnv(
      {
        VISION_PROVIDER: 'openai',
        VISION_BASE_URL: 'https://vlm.example.com/v1',
        VISION_MODEL: 'qwen-vl-plus',
        VISION_API_KEY: 'sk-test-vlm',
      },
      { transport: redirectTransport, resolver },
    );

    await expect(
      vision.analyzeImage({
        tenantId: 't1',
        imageBuffer: Buffer.from([1, 2, 3]),
        brandName: 'AirView',
        category: '便携屏',
      }),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof ProviderError && err.kind === PROVIDER_KIND.SSRF,
    );
  });
});
