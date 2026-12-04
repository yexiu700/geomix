import {
  BRAND_MEDIA_DESCRIPTION_MAX_CHARS,
  BRAND_MEDIA_MAX_TAGS,
  MEDIA_SHOT_TYPES,
  MEDIA_SHOT_TYPE_LABELS,
  isMediaShotType,
  isRawFilenameTitle,
  normalizeMediaTags,
  resolveVisionSettings,
  type MediaShotType,
  type VisionSettings,
} from '@geomix/shared';
import sharp from 'sharp';
import { z } from 'zod';
import {
  createDnsResolver,
  requestOnce,
  type DnsResolver,
  type HttpTransport,
} from './guarded-request';
import { PROVIDER_KIND, ProviderError } from './provider-error';
import { createUndiciTransport } from './undici-transport';

const VISION_PREP_MAX_EDGE = 768;

export type VisionProductLineHint = {
  id: string;
  name: string;
  category?: string | null;
};

export type VisionAnalyzeImageInput = {
  tenantId: string;
  imageBuffer: Buffer;
  mime?: string;
  brandName: string;
  category: string;
  existingTitle?: string;
  productLines?: readonly VisionProductLineHint[];
  marketHint?: 'CN' | 'GLOBAL' | 'BOTH';
  signal?: AbortSignal;
};

export type VisionImageTagResult = {
  provider: 'fake' | 'openai';
  model: string;
  fake: boolean;
  shotType: MediaShotType;
  title: string;
  description: string;
  tags: string[];
  suggestedProductLineId: string | null;
};

const visionPayloadSchema = z.object({
  shotType: z.string().optional(),
  title: z.string().optional(),
  description: z.string().optional(),
  tags: z.array(z.string()).optional(),
  suggestedProductLineName: z.string().nullable().optional(),
});

const chatEnvelopeSchema = z
  .object({
    choices: z
      .array(
        z
          .object({
            message: z
              .object({
                content: z
                  .union([
                    z.string(),
                    z.array(
                      z.union([
                        z.string(),
                        z.object({ text: z.string().optional() }).passthrough(),
                      ]),
                    ),
                  ])
                  .nullable()
                  .optional(),
              })
              .passthrough()
              .optional(),
          })
          .passthrough(),
      )
      .min(1),
  })
  .passthrough();

function resolveChatCompletionsUrls(baseUrl: string): URL[] {
  const trimmed = baseUrl.trim();
  const parsed = new URL(trimmed);
  const path = parsed.pathname.replace(/\/+$/, '');
  if (path.endsWith('/chat/completions')) {
    return [parsed];
  }
  const withTrailing = `${trimmed.replace(/\/+$/, '')}/`;
  const primary = new URL('chat/completions', withTrailing);
  if (/\/v\d+(?:alpha|beta)?$/i.test(path)) {
    return [primary];
  }
  const v1Fallback = new URL('v1/chat/completions', withTrailing);
  return [primary, v1Fallback];
}

function extractResponseText(rawBody: string): string {
  let json: unknown;
  try {
    json = JSON.parse(rawBody);
  } catch {
    throw new ProviderError(PROVIDER_KIND.CONTRACT, '视觉模型返回了非 JSON 响应', 'json');
  }
  const parsed = chatEnvelopeSchema.safeParse(json);
  if (!parsed.success) {
    throw new ProviderError(PROVIDER_KIND.CONTRACT, '视觉模型返回结构无法识别', 'schema');
  }
  const content = parsed.data.choices[0]?.message?.content;
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === 'string' ? part : (part.text ?? '')))
      .join('')
      .trim();
  }
  return '';
}

function extractJsonObject(raw: string): Record<string, unknown> {
  const cleaned = raw.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(cleaned);
  const candidate = (fenced?.[1] ?? cleaned).trim();
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace <= firstBrace) {
    throw new ProviderError(PROVIDER_KIND.CONTRACT, '视觉模型未返回有效标签 JSON', 'json');
  }
  const slice = candidate.slice(firstBrace, lastBrace + 1);
  let parsed: unknown;
  try {
    parsed = JSON.parse(slice);
  } catch {
    throw new ProviderError(PROVIDER_KIND.CONTRACT, '视觉模型返回的标签 JSON 解析失败', 'json');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ProviderError(PROVIDER_KIND.CONTRACT, '视觉模型返回的标签结构无效', 'schema');
  }
  return parsed as Record<string, unknown>;
}

function normalizeShotType(raw: string | undefined): MediaShotType {
  const upper = (raw ?? '').trim().toUpperCase();
  if (isMediaShotType(upper)) return upper;
  if (/DETAIL|CLOSE|MACRO|PORT|INTERFACE|UI_DETAIL/.test(upper)) return 'DETAIL';
  if (/SCENARIO|SCENE|USAGE|LIFESTYLE|DESK|SETUP|WORKFLOW/.test(upper)) return 'SCENARIO';
  if (/COMPAR|VS|BENCHMARK|BEFORE|AFTER|DIFF/.test(upper)) return 'COMPARISON';
  if (/PROOF|CERT|REPORT|PATENT|FACTORY|CASE|AWARD/.test(upper)) return 'PROOF';
  if (/PRODUCT|PACK|HERO|MAIN|OVERVIEW|SHOT/.test(upper)) return 'PRODUCT';
  return 'OTHER';
}

function matchProductLineByName(
  candidate: string | null | undefined,
  productLines: readonly VisionProductLineHint[] | undefined,
): string | null {
  if (!candidate || !productLines || productLines.length === 0) return null;
  const target = candidate.trim().toLowerCase();
  if (!target || target === 'null' || target === 'none' || target === '通用') return null;
  const exact = productLines.find((line) => line.name.trim().toLowerCase() === target);
  if (exact) return exact.id;
  const partial = productLines.find(
    (line) =>
      line.name.trim().toLowerCase().includes(target) ||
      target.includes(line.name.trim().toLowerCase()),
  );
  return partial?.id ?? null;
}

function inferFakeShotType(text: string): MediaShotType {
  if (/\b(?:vs|versus|compare|comparison|benchmark)\b|对比|比较|前后|实测对比|参数表/i.test(text)) {
    return 'COMPARISON';
  }
  if (
    /\b(?:cert|certificate|iso|soc2|patent|report|factory|lab|award)\b|认证|证书|报告|专利|工厂|检测|资质|背书/i.test(
      text,
    )
  ) {
    return 'PROOF';
  }
  if (
    /\b(?:port|ports|detail|close-?up|macro|interface|cable|button|material|texture|connector)\b|接口|特写|细节|材质|工艺|按键|局部|背面|侧面/i.test(
      text,
    )
  ) {
    return 'DETAIL';
  }
  if (
    /\b(?:scene|scenario|desk|setup|office|travel|gaming|connect|iphone|macbook|laptop|switch|workflow|usage|in\s+use)\b|场景|桌面|办公|出差|连接|直连|搭配|实操|使用|现场|上身|工作流/i.test(
      text,
    )
  ) {
    return 'SCENARIO';
  }
  return 'PRODUCT';
}

const HEURISTIC_GENERIC_TOKENS = new Set([
  'img',
  'dsc',
  'pxl',
  'photo',
  'image',
  'pic',
  'screenshot',
  'jpg',
  'jpeg',
  'png',
  'webp',
  'file',
  'upload',
  '产品实拍图',
  '产品图片',
  '实拍图',
  '图片',
  '照片',
  '未命名',
]);

function extractHeuristicTags(
  title: string,
  category: string,
  shotType: MediaShotType,
  matchedLineName?: string | null,
): string[] {
  const candidates: string[] = [];
  if (matchedLineName?.trim()) {
    candidates.push(matchedLineName.trim());
  }

  if (!isRawFilenameTitle(title)) {
    const pieces = title
      .replace(/\.(?:jpe?g|png|webp)$/i, '')
      .split(/[\s_/\\|,，、;；·•()（）[\]【】]+/)
      .map((part) => part.trim())
      .filter((part) => {
        if (!part || part.length < 2) return false;
        const lower = part.toLowerCase();
        if (HEURISTIC_GENERIC_TOKENS.has(lower)) return false;
        if (/^\d{4,}$/.test(part)) return false;
        return true;
      });
    candidates.push(...pieces);
  }

  const cleanCat = category.trim();
  if (cleanCat && cleanCat.length <= 24) {
    candidates.push(cleanCat);
  }
  if (shotType !== 'OTHER') {
    candidates.push(MEDIA_SHOT_TYPE_LABELS[shotType]);
  }

  return normalizeMediaTags(candidates).slice(0, Math.min(6, BRAND_MEDIA_MAX_TAGS));
}

function buildVisionPrompts(input: VisionAnalyzeImageInput): {
  system: string;
  user: string;
} {
  const preferEnglish = input.marketHint === 'GLOBAL';
  const productLineNames = (input.productLines ?? [])
    .map((line) => line.name.trim())
    .filter(Boolean);

  const system = [
    'You are an objective visual cataloger for a multi-industry brand media library (3C hardware, B2B SaaS UI, industrial equipment, consumer products, etc.).',
    'Inspect the image carefully and return ONE strict JSON object with no markdown commentary outside the JSON:',
    '{',
    `  "shotType": one of ${MEDIA_SHOT_TYPES.join(' | ')},`,
    '  "title": concise alt caption (6-28 chars, human-readable, describes what is literally shown),',
    '  "description": one concise objective sentence (20-120 chars) describing visible subject, paired/connected items, setting, angle, and whether people/hands appear,',
    '  "tags": array of 3-6 short search tags (2-14 chars each) covering visible objects, companion devices/elements, environment, and composition cues (e.g. "无模特" / "no-model" or "界面截图" when clearly applicable),',
    '  "suggestedProductLineName": exact matching name from Brand Product Lines ONLY if clearly depicted, otherwise null',
    '}',
    'Shot type definitions:',
    '- PRODUCT: whole product hero shot, packaging, full UI overview, standalone equipment',
    '- DETAIL: close-up of ports, materials, craftsmanship, label/spec plate, specific UI panel',
    '- SCENARIO: real-world usage scene, connected companion devices (e.g. phone/laptop/cable), desk/workshop/lifestyle workflow',
    '- COMPARISON: side-by-side size/effect/brightness/before-after comparison or benchmark chart',
    '- PROOF: certification, test report, patent, factory/lab/customer site endorsement',
    '- OTHER: anything that does not fit above',
    'Strict anti-hallucination rules:',
    '1. Describe ONLY what is visually observable in the image.',
    '2. NEVER fabricate model numbers, numeric specs, prices, or claims not visible in the image or explicitly provided in Brand Context.',
    preferEnglish
      ? '3. Write title, description, and tags primarily in crisp English (keeping official product/model names verbatim).'
      : '3. Write title, description, and tags primarily in crisp Simplified Chinese while keeping standard English technical terms/brands (e.g. iPhone, USB-C, HDMI, OLED, SaaS, API) intact.',
  ].join('\n');

  const userLines = [
    `Brand: ${input.brandName.trim() || 'Unknown'}`,
    `Category: ${input.category.trim() || 'General'}`,
  ];
  if (input.existingTitle && !isRawFilenameTitle(input.existingTitle)) {
    userLines.push(`Existing caption hint: ${input.existingTitle.trim()}`);
  }
  if (productLineNames.length > 0) {
    userLines.push(`Brand Product Lines: ${productLineNames.join(', ')}`);
  }
  userLines.push('Return ONLY valid JSON.');

  return { system, user: userLines.join('\n') };
}

async function prepareImageBase64(
  imageBuffer: Buffer,
  fallbackMime?: string,
): Promise<{
  mime: string;
  base64: string;
}> {
  try {
    const resized = await sharp(imageBuffer)
      .rotate()
      .resize({
        width: VISION_PREP_MAX_EDGE,
        height: VISION_PREP_MAX_EDGE,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .jpeg({ quality: 80 })
      .toBuffer();
    return { mime: 'image/jpeg', base64: resized.toString('base64') };
  } catch {
    const mime =
      fallbackMime && /^image\/(?:jpeg|png|webp)$/i.test(fallbackMime)
        ? fallbackMime.toLowerCase()
        : 'image/jpeg';
    return { mime, base64: imageBuffer.toString('base64') };
  }
}

/**
 * 多模态视觉识别适配器（开发/CI 默认 fake 确定性启发式分析，生产支持任意 OpenAI 兼容 VLM，如 Qwen-VL / Doubao-Vision / GPT-4o-mini / Gemini）。
 */
export class VisionService {
  constructor(
    private readonly settings: VisionSettings,
    private readonly env: Record<string, string | undefined> = {},
    private readonly transport?: HttpTransport,
    private readonly resolver?: DnsResolver,
  ) {}

  static fromEnv(
    env: Record<string, string | undefined>,
    deps?: { transport?: HttpTransport; resolver?: DnsResolver },
  ): VisionService {
    return new VisionService(
      resolveVisionSettings(env),
      env,
      deps?.transport ?? createUndiciTransport(),
      deps?.resolver ?? createDnsResolver(),
    );
  }

  isFake(): boolean {
    return this.settings.provider === 'fake';
  }

  async analyzeImage(input: VisionAnalyzeImageInput): Promise<VisionImageTagResult> {
    if (input.signal?.aborted) {
      throw new ProviderError(PROVIDER_KIND.CANCELLED, '请求已取消', 'cancelled');
    }
    if (!Buffer.isBuffer(input.imageBuffer) || input.imageBuffer.length === 0) {
      throw new ProviderError(PROVIDER_KIND.CONTRACT, '待识别图片内容为空', 'empty_image');
    }
    if (this.settings.provider === 'fake') {
      return this.analyzeHeuristicFake(input);
    }
    return this.analyzeUpstream(input);
  }

  private analyzeHeuristicFake(input: VisionAnalyzeImageInput): VisionImageTagResult {
    const rawTitle = (input.existingTitle ?? '').trim();
    const isRaw = isRawFilenameTitle(rawTitle);
    const probeText = `${isRaw ? '' : rawTitle} ${input.category}`.trim();
    const shotType = inferFakeShotType(probeText);

    const matchedLine =
      (input.productLines ?? []).find((line) => {
        const lineName = line.name.trim().toLowerCase();
        return lineName.length >= 2 && rawTitle.toLowerCase().includes(lineName);
      }) ?? null;

    const tags = extractHeuristicTags(rawTitle, input.category, shotType, matchedLine?.name);
    const baseSubject =
      matchedLine?.name.trim() || input.brandName.trim() || input.category.trim() || '产品';
    const shotLabel = MEDIA_SHOT_TYPE_LABELS[shotType];
    const cleanTitle = !isRaw
      ? rawTitle.slice(0, 120)
      : `${baseSubject}${input.category.trim() && !baseSubject.includes(input.category.trim()) ? ` ${input.category.trim()}` : ''} ${shotLabel}`.slice(
          0,
          120,
        );
    const description = !isRaw
      ? `${rawTitle}（${shotLabel}，适用${input.category.trim() || '品牌内容'}写作引用）。`.slice(
          0,
          BRAND_MEDIA_DESCRIPTION_MAX_CHARS,
        )
      : `${baseSubject} ${shotLabel}素材，便于写作精准匹配引用。`.slice(
          0,
          BRAND_MEDIA_DESCRIPTION_MAX_CHARS,
        );

    return {
      provider: 'fake',
      model: this.settings.model,
      fake: true,
      shotType,
      title: cleanTitle,
      description,
      tags,
      suggestedProductLineId: matchedLine?.id ?? null,
    };
  }

  private async analyzeUpstream(input: VisionAnalyzeImageInput): Promise<VisionImageTagResult> {
    if (!this.settings.baseUrl) {
      throw new ProviderError(PROVIDER_KIND.AUTH, 'VISION_BASE_URL 未配置', 'base_url');
    }
    const apiKey = this.env[this.settings.apiKeyEnv]?.trim();
    if (!apiKey) {
      throw new ProviderError(PROVIDER_KIND.AUTH, 'VISION_API_KEY 未配置', 'api_key');
    }
    if (!this.transport || !this.resolver) {
      throw new ProviderError(PROVIDER_KIND.AUTH, '视觉模型网络传输未配置', 'transport');
    }

    const prepared = await prepareImageBase64(input.imageBuffer, input.mime);
    const prompts = buildVisionPrompts(input);
    const urls = resolveChatCompletionsUrls(this.settings.baseUrl);
    const timeout = AbortSignal.timeout(this.settings.timeoutMs);
    const signal = input.signal ? AbortSignal.any([input.signal, timeout]) : timeout;

    let lastContractError: ProviderError | null = null;
    for (let idx = 0; idx < urls.length; idx += 1) {
      const url = urls[idx]!;
      try {
        const response = await requestOnce({
          url,
          method: 'POST',
          headers: {
            authorization: `Bearer ${apiKey}`,
            'content-type': 'application/json',
            accept: 'application/json',
          },
          body: JSON.stringify({
            model: this.settings.model,
            temperature: 0.2,
            max_tokens: 400,
            messages: [
              { role: 'system', content: prompts.system },
              {
                role: 'user',
                content: [
                  { type: 'text', text: prompts.user },
                  {
                    type: 'image_url',
                    image_url: {
                      url: `data:${prepared.mime};base64,${prepared.base64}`,
                      detail: 'low',
                    },
                  },
                ],
              },
            ],
          }),
          timeoutMs: this.settings.timeoutMs,
          maxBytes: 1_000_000,
          signal,
          resolver: this.resolver,
          transport: this.transport,
        });

        if (response.status >= 300 && response.status < 400) {
          throw new ProviderError(PROVIDER_KIND.SSRF, '目标地址不允许访问', 'redirect_refused');
        }
        if (response.status === 401 || response.status === 403) {
          throw new ProviderError(PROVIDER_KIND.AUTH, '视觉模型服务拒绝了密钥', 'upstream_auth');
        }
        if (response.status === 429) {
          throw new ProviderError(PROVIDER_KIND.RATE_LIMIT, '视觉模型服务繁忙', 'rate_limit');
        }
        if (response.status === 408) {
          throw new ProviderError(PROVIDER_KIND.TIMEOUT, '视觉模型服务超时', 'timeout');
        }
        if (response.status >= 500) {
          throw new ProviderError(PROVIDER_KIND.UPSTREAM, '视觉模型服务暂时不可用', 'upstream_5xx');
        }
        if (response.status < 200 || response.status >= 300) {
          throw new ProviderError(PROVIDER_KIND.CONTRACT, '视觉模型返回异常状态', 'status');
        }

        const text = extractResponseText(response.body.toString('utf8'));
        const rawJson = extractJsonObject(text);
        const validated = visionPayloadSchema.parse(rawJson);

        const shotType = normalizeShotType(validated.shotType);
        const tags = normalizeMediaTags(validated.tags);
        const fallbackTitle =
          input.existingTitle && !isRawFilenameTitle(input.existingTitle)
            ? input.existingTitle.trim()
            : `${input.brandName.trim() || '产品'} ${MEDIA_SHOT_TYPE_LABELS[shotType]}`;
        const title = (validated.title?.trim() || fallbackTitle).slice(0, 120);
        const description = (validated.description?.trim() || title).slice(
          0,
          BRAND_MEDIA_DESCRIPTION_MAX_CHARS,
        );
        const suggestedProductLineId = matchProductLineByName(
          validated.suggestedProductLineName,
          input.productLines,
        );

        return {
          provider: 'openai',
          model: this.settings.model,
          fake: false,
          shotType,
          title,
          description,
          tags,
          suggestedProductLineId,
        };
      } catch (error) {
        if (
          error instanceof ProviderError &&
          error.kind === PROVIDER_KIND.CONTRACT &&
          idx + 1 < urls.length
        ) {
          lastContractError = error;
          continue;
        }
        if (error instanceof ProviderError) throw error;
        if (input.signal?.aborted) {
          throw new ProviderError(PROVIDER_KIND.CANCELLED, '请求已取消', 'cancelled');
        }
        if (timeout.aborted) {
          throw new ProviderError(PROVIDER_KIND.TIMEOUT, '视觉模型服务超时', 'timeout');
        }
        throw new ProviderError(PROVIDER_KIND.UPSTREAM, '视觉模型调用失败', 'transport');
      }
    }

    throw (
      lastContractError ??
      new ProviderError(PROVIDER_KIND.CONTRACT, '视觉模型返回了无法识别的结果', 'status')
    );
  }
}
