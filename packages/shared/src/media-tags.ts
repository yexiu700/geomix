import { z } from 'zod';

/**
 * 品牌实拍图库通用打标与写作引用契约（Chapter 1）。
 * 保持字段极简、跨行业高兼容（3C/硬件、B2B SaaS、工业设备、消费品通用），
 * 同时提供混合相关性打分、Markdown 片段构造与写作防幻觉校验纯函数。
 */

export const MEDIA_SHOT_TYPES = [
  'PRODUCT',
  'DETAIL',
  'SCENARIO',
  'COMPARISON',
  'PROOF',
  'OTHER',
] as const;
export type MediaShotType = (typeof MEDIA_SHOT_TYPES)[number];

export const MEDIA_SHOT_TYPE_LABELS: Record<MediaShotType, string> = {
  PRODUCT: '产品外观',
  DETAIL: '细节特写',
  SCENARIO: '使用场景',
  COMPARISON: '对比实测',
  PROOF: '资质背书',
  OTHER: '其他素材',
};

export const MEDIA_SHOT_TYPE_SHORT_LABELS: Record<MediaShotType, string> = {
  PRODUCT: '产品',
  DETAIL: '细节',
  SCENARIO: '场景',
  COMPARISON: '对比',
  PROOF: '背书',
  OTHER: '其他',
};

export const MEDIA_TAG_STATUSES = ['NONE', 'TAGGING', 'READY', 'FAILED'] as const;
export type MediaTagStatus = (typeof MEDIA_TAG_STATUSES)[number];

export const MEDIA_TAG_STATUS_LABELS: Record<MediaTagStatus, string> = {
  NONE: '待补标',
  TAGGING: '打标中',
  READY: '已打标',
  FAILED: '打标失败',
};

export const BRAND_MEDIA_MAX_TAGS = 8 as const;
export const BRAND_MEDIA_TAG_MAX_CHARS = 24 as const;
export const BRAND_MEDIA_DESCRIPTION_MAX_CHARS = 300 as const;
export const BRAND_MEDIA_MATCH_DEFAULT_LIMIT = 6 as const;
export const BRAND_MEDIA_MATCH_MAX_LIMIT = 20 as const;
export const BRAND_MEDIA_AUTO_TAG_BATCH_MAX = 20 as const;
export const BRAND_MEDIA_WRITING_MIN_SCORE = 0.28 as const;

const MEDIA_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export function isMediaShotType(value: unknown): value is MediaShotType {
  return typeof value === 'string' && (MEDIA_SHOT_TYPES as readonly string[]).includes(value);
}

export function isMediaTagStatus(value: unknown): value is MediaTagStatus {
  return typeof value === 'string' && (MEDIA_TAG_STATUSES as readonly string[]).includes(value);
}

function cleanSingleTag(raw: string): string {
  const cleaned = raw
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .replace(/^[#＃"'`【】[\]()（）]+|[#＃"'`【】[\]()（）,，。;；]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  return Array.from(cleaned).slice(0, BRAND_MEDIA_TAG_MAX_CHARS).join('').trim();
}

/**
 * 归一化扁平标签数组：清洗多余标点、大小写去重、单标签 ≤ 24 字、总数 ≤ 8 个。
 */
export function normalizeMediaTags(raw: readonly string[] | undefined | null): string[] {
  if (!Array.isArray(raw) || raw.length === 0) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const cleaned = cleanSingleTag(item);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= BRAND_MEDIA_MAX_TAGS) break;
  }
  return out;
}

/** 将用户输入的逗号/顿号/换行分隔标签文本解析为规范标签数组。 */
export function parseMediaTagInput(raw: string): string[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  return normalizeMediaTags(raw.split(/[,，、;；\n]+/));
}

const GENERIC_MEDIA_TITLES = new Set([
  '产品实拍图',
  '产品图片',
  '产品配图',
  '未命名',
  '图片',
  '照片',
  '实拍图',
  'untitled',
  'image',
  'photo',
  'picture',
  'pic',
  'screenshot',
]);

const RAW_CAMERA_FILENAME_RE =
  /^(?:img|dsc|dscn|dscf|pxl|mvimg|vid|photo|pic|image|screenshot|screen[\s_-]*shot|capture|snip|wechatimg|mmexport|wx[\s_-]*camera|temp|tmp|file|p|c)[_\-\s]*\d[\w\-\s.]*$/i;
const RAW_CN_CAMERA_FILENAME_RE =
  /^(?:微信图片|企业微信截图|截屏|屏幕截图|照片|图片|未命名)[_\-\s]*[\d\w\-\s.]*$/u;
const RAW_OPAQUE_FILENAME_RE = /^(?:[\d_\-\s]{4,}|[0-9a-f]{8,}|[0-9a-f]{8}-[0-9a-f-]{27})$/i;

/**
 * 判断图片标题是否为相机/系统自动生成的原始文件名或占位默认名。
 * 返回 true 时自动打标可以替换为清晰可读的画面说明；返回 false 时保留用户自定义标题。
 */
export function isRawFilenameTitle(rawTitle: string | null | undefined): boolean {
  const clean = (rawTitle ?? '')
    .trim()
    .replace(/\.(?:jpe?g|png|webp|heic|bmp|gif)$/i, '')
    .trim();
  if (!clean) return true;
  if (GENERIC_MEDIA_TITLES.has(clean.toLowerCase())) return true;
  if (RAW_CAMERA_FILENAME_RE.test(clean)) return true;
  if (RAW_CN_CAMERA_FILENAME_RE.test(clean)) return true;
  if (RAW_OPAQUE_FILENAME_RE.test(clean)) return true;
  return false;
}

/**
 * 组装用于向量化（1024-dim embedding）与检索的紧凑文本。
 */
export function buildMediaSearchText(input: {
  title?: string | null;
  shotType?: MediaShotType | null;
  tags?: readonly string[];
  description?: string | null;
  productLineName?: string | null;
}): string {
  const parts: string[] = [];
  const title = input.title?.trim();
  if (title) parts.push(title);
  if (input.shotType && input.shotType !== 'OTHER') {
    parts.push(`${MEDIA_SHOT_TYPE_LABELS[input.shotType]} ${input.shotType.toLowerCase()}`);
  }
  const lineName = input.productLineName?.trim();
  if (lineName) parts.push(lineName);
  const tags = normalizeMediaTags(input.tags);
  if (tags.length > 0) parts.push(tags.join(' '));
  const desc = input.description?.trim();
  if (desc) parts.push(desc);
  return parts.join('\n').trim();
}

const ASCII_STOPWORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'how',
  'what',
  'why',
  'best',
  'top',
  'guide',
  'review',
  'reviews',
  'from',
  'that',
  'this',
  'your',
  'into',
  'over',
  'under',
  'using',
  'use',
  'can',
  'does',
  'are',
  'not',
  'you',
  'all',
  'buy',
  'buying',
  '2024',
  '2025',
  '2026',
  '2027',
]);

const CJK_STOP_SEGMENTS = new Set([
  '如何',
  '怎么',
  '什么',
  '哪个',
  '哪款',
  '值得',
  '推荐',
  '选购',
  '指南',
  '攻略',
  '评测',
  '测评',
  '问题',
  '可以',
  '是否',
  '以及',
  '还有',
  '需要',
  '怎么选',
  '好用',
  '实拍',
  '图片',
]);

/**
 * 从中英文混合查询中提取高信号检索词（保留 USB-C / iPhone / 15.6 等技术词与中文 2 字切分）。
 */
export function tokenizeMediaQuery(raw: string): string[] {
  const text = (raw ?? '').trim().toLowerCase();
  if (!text) return [];
  const tokens = new Set<string>();

  const asciiMatches = text.match(/[a-z0-9]+(?:[.\-/+][a-z0-9]+)*/g) ?? [];
  for (const token of asciiMatches) {
    if (token.length < 2 || ASCII_STOPWORDS.has(token)) continue;
    tokens.add(token);
    if (/[.\-/+]/.test(token)) {
      for (const sub of token.split(/[.\-/+]+/)) {
        if (sub.length >= 2 && !ASCII_STOPWORDS.has(sub)) {
          tokens.add(sub);
        }
      }
    }
  }

  const cjkRuns = text.match(/[\u4e00-\u9fff]{2,}/g) ?? [];
  for (const run of cjkRuns) {
    if (run.length <= 6 && !CJK_STOP_SEGMENTS.has(run)) {
      tokens.add(run);
    }
    const chars = Array.from(run);
    for (let i = 0; i <= chars.length - 2; i += 1) {
      const bigram = chars.slice(i, i + 2).join('');
      if (!CJK_STOP_SEGMENTS.has(bigram)) {
        tokens.add(bigram);
      }
    }
  }

  return Array.from(tokens).slice(0, 40);
}

const COMPARE_INTENT_RE =
  /\b(?:vs|versus|compare|comparison|benchmark|diff)\b|对比|比较|pk|实测|差距/i;
const SCENARIO_INTENT_RE =
  /\b(?:how\s+to|connect|setup|set\s+up|workflow|desk|travel|office|gaming|usage|scene)\b|连接|怎么连|使用|场景|桌面|办公|出差|搭配|教程|实操|安装/i;
const DETAIL_INTENT_RE =
  /\b(?:port|ports|interface|cable|spec|specs|detail|close-?up|material|panel|ui|dashboard|button)\b|接口|细节|特写|材质|工艺|参数|线材|供电|界面|按钮/i;
const PROOF_INTENT_RE =
  /\b(?:cert|certificate|certification|iso|soc2|report|patent|factory|case\s+study|warranty)\b|认证|证书|报告|检测|专利|工厂|资质|背书|案例/i;

export function inferPreferredShotTypesFromQuery(query: string): MediaShotType[] {
  const preferred: MediaShotType[] = [];
  if (COMPARE_INTENT_RE.test(query)) preferred.push('COMPARISON');
  if (SCENARIO_INTENT_RE.test(query)) preferred.push('SCENARIO');
  if (DETAIL_INTENT_RE.test(query)) preferred.push('DETAIL');
  if (PROOF_INTENT_RE.test(query)) preferred.push('PROOF');
  return preferred;
}

export type BrandMediaScoreInput = {
  title: string;
  shotType?: MediaShotType | null;
  tags?: readonly string[];
  description?: string | null;
  productLineId?: string | null;
  usedCount?: number;
};

export type BrandMediaScoreOptions = {
  productLineId?: string | null;
  preferredShotTypes?: readonly MediaShotType[];
  vectorSimilarity?: number | null;
};

export type BrandMediaScoreResult = {
  score: number;
  matchedTags: string[];
  matchSource: 'vector' | 'lexical' | 'hybrid';
};

/**
 * 混合相关性打分（pgvector 语义相似度 + 结构化标签/标题/描述词面命中 + 镜头类型意图 + 产品线加权 + 使用均衡）。
 * 前后端共用，无外部依赖。
 */
export function scoreBrandMediaRelevance(
  query: string,
  asset: BrandMediaScoreInput,
  options?: BrandMediaScoreOptions,
): BrandMediaScoreResult {
  const cleanQuery = query.trim().toLowerCase();
  const queryTokens = tokenizeMediaQuery(cleanQuery);
  const tags = normalizeMediaTags(asset.tags);
  const titleLower = (asset.title ?? '').trim().toLowerCase();
  const descLower = (asset.description ?? '').trim().toLowerCase();
  const bodyHaystack = `${titleLower} ${descLower}`.trim();

  const matchedTags: string[] = [];
  let tagHitWeight = 0;

  if (cleanQuery) {
    for (const tag of tags) {
      const tagLower = tag.toLowerCase();
      const tagTokens = tokenizeMediaQuery(tagLower);
      const directContain =
        cleanQuery.includes(tagLower) || (cleanQuery.length >= 2 && tagLower.includes(cleanQuery));
      const tokenOverlap =
        !directContain &&
        queryTokens.some(
          (qt) =>
            tagLower.includes(qt) || qt.includes(tagLower) || tagTokens.some((tt) => tt === qt),
        );
      if (directContain) {
        matchedTags.push(tag);
        tagHitWeight += 1.0;
      } else if (tokenOverlap) {
        matchedTags.push(tag);
        tagHitWeight += 0.65;
      }
    }
  }

  let bodyTokenHits = 0;
  if (bodyHaystack && queryTokens.length > 0) {
    for (const qt of queryTokens) {
      if (bodyHaystack.includes(qt)) {
        bodyTokenHits += 1;
      }
    }
  }

  const tagScore = Math.min(1, tagHitWeight / Math.max(1, Math.min(3, tags.length || 2)));
  const bodyScore =
    queryTokens.length > 0
      ? Math.min(1, bodyTokenHits / Math.max(1, Math.min(4, queryTokens.length)))
      : 0;
  const lexicalScore = Math.min(1, tagScore * 0.72 + bodyScore * 0.48);

  const hasVector =
    typeof options?.vectorSimilarity === 'number' && Number.isFinite(options.vectorSimilarity);
  const vectorSim = hasVector ? Math.max(0, Math.min(1, options!.vectorSimilarity!)) : 0;

  let baseScore = 0;
  let matchSource: 'vector' | 'lexical' | 'hybrid' = 'lexical';
  if (hasVector && lexicalScore > 0) {
    baseScore = vectorSim * 0.45 + lexicalScore * 0.65;
    matchSource = 'hybrid';
  } else if (hasVector) {
    baseScore = vectorSim * 0.78;
    matchSource = 'vector';
  } else {
    baseScore = lexicalScore;
    matchSource = 'lexical';
  }

  const hasSignal = lexicalScore > 0 || vectorSim >= 0.35;
  const inferredShots =
    options?.preferredShotTypes && options.preferredShotTypes.length > 0
      ? options.preferredShotTypes
      : inferPreferredShotTypesFromQuery(query);
  const shotBonus =
    hasSignal && asset.shotType && inferredShots.includes(asset.shotType) ? 0.08 : 0;

  const lineBonus =
    hasSignal &&
    options?.productLineId &&
    asset.productLineId &&
    options.productLineId === asset.productLineId
      ? 0.08
      : 0;

  const usagePenalty = hasSignal ? Math.min(0.06, Math.max(0, asset.usedCount ?? 0) * 0.012) : 0;

  const finalScore = Number(
    Math.max(0, Math.min(1, baseScore + shotBonus + lineBonus - usagePenalty)).toFixed(4),
  );

  return {
    score: finalScore,
    matchedTags,
    matchSource,
  };
}

export function sanitizeMediaAltText(
  raw: string | null | undefined,
  fallback = '产品实拍图',
): string {
  const cleaned = (raw ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[[\]()]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return (cleaned || fallback).slice(0, 120);
}

/** 构造可供文章正文直接引用的标准 Markdown 图片语法（不携带短时签名，由交付/预览层动态解析）。 */
export function buildMediaMarkdownSnippet(asset: {
  brandId: string;
  id: string;
  title?: string | null;
  url?: string | null;
}): string {
  const alt = sanitizeMediaAltText(asset.title);
  const canonicalUrl = `/api/v2/brands/${encodeURIComponent(asset.brandId)}/media/${encodeURIComponent(asset.id)}/file`;
  return `![${alt}](${canonicalUrl})`;
}

export type BrandMediaReferenceItem = {
  id: string;
  brandId: string;
  title: string;
  shotType?: MediaShotType | null;
  tags?: readonly string[];
  description?: string | null;
  url?: string | null;
};

/**
 * 将匹配到的品牌真实实拍图格式化为可供 GEO 写作模型直接引用的紧凑参考清单。
 */
export function buildMediaWritingReferenceBlock(
  items: readonly BrandMediaReferenceItem[],
  locale: string,
): string {
  if (!items || items.length === 0) return '';
  const isZh = locale.toLowerCase().startsWith('zh');
  const lines = items.map((item, idx) => {
    const shotLabel = item.shotType
      ? isZh
        ? MEDIA_SHOT_TYPE_LABELS[item.shotType]
        : item.shotType
      : isZh
        ? '实拍图'
        : 'PHOTO';
    const tags = normalizeMediaTags(item.tags);
    const tagStr = tags.length > 0 ? tags.join(isZh ? '、' : ', ') : '';
    const desc = item.description?.trim() ?? '';
    const md = buildMediaMarkdownSnippet(item);
    if (isZh) {
      return [
        `- [实拍图 ${idx + 1} · ${shotLabel}] 说明：${sanitizeMediaAltText(item.title)}`,
        tagStr ? `标签：${tagStr}` : '',
        desc ? `画面：${desc}` : '',
        `Markdown：${md}`,
      ]
        .filter(Boolean)
        .join(' | ');
    }
    return [
      `- [Photo ${idx + 1} · ${shotLabel}] Title: ${sanitizeMediaAltText(item.title)}`,
      tagStr ? `Tags: ${tagStr}` : '',
      desc ? `Scene: ${desc}` : '',
      `Markdown: ${md}`,
    ]
      .filter(Boolean)
      .join(' | ');
  });

  if (isZh) {
    return [
      '可用品牌实拍图库（仅在对应小节内容与画面高度吻合时按需插入 0–2 张；严禁编造图片链接或强行插入无关图片；必须原样保留下方 `/api/v2/brands/.../media/.../file` 链接，并可按正文语境微调 Alt 图注）：',
      ...lines,
    ].join('\n');
  }
  return [
    'Available Verified Brand Real Photos (insert 0–2 ONLY where a section directly matches what the photo depicts; NEVER invent image URLs or force an unrelated photo; keep the exact `/api/v2/brands/.../media/.../file` path verbatim and localize the alt caption naturally):',
    ...lines,
  ].join('\n');
}

/**
 * 校验并清理文章正文中的品牌媒体 Markdown 图片：
 * 仅允许引用 `allowedMediaIds` 中的真实素材 ID，自动移除模型编造的假 `/api/v2/brands/:brandId/media/:fakeId/...` 图片。
 */
export function sanitizeGeneratedMediaMarkdown(
  markdown: string,
  brandId: string,
  allowedMediaIds: ReadonlySet<string>,
): string {
  if (!markdown || !brandId) return markdown;
  const escapedBrand = brandId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const brandMediaImgRe = new RegExp(
    `!\\[[^\\]]*\\]\\(\\/api\\/v2\\/brands\\/${escapedBrand}\\/media\\/([A-Za-z0-9_-]{1,64})\\/(?:file|thumb)(?:\\?[^)\\s]*)?\\)`,
    'g',
  );
  const replaced = markdown.replace(brandMediaImgRe, (fullMatch, mediaId: string) => {
    return allowedMediaIds.has(mediaId) ? fullMatch : '';
  });
  return replaced.replace(/\n{3,}/g, '\n\n').trim();
}

// ==================== Zod Query / Request Schemas ====================

const optionalTrimmedProductLineId = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? null : value),
  z.string().trim().regex(MEDIA_ID_RE, '产品线编号格式不正确').nullable().optional(),
);

export const brandMediaTagsArraySchema = z
  .array(
    z
      .string()
      .trim()
      .min(1, '标签不能为空')
      .max(BRAND_MEDIA_TAG_MAX_CHARS, `单个标签不超过 ${BRAND_MEDIA_TAG_MAX_CHARS} 字`),
  )
  .max(BRAND_MEDIA_MAX_TAGS, `最多添加 ${BRAND_MEDIA_MAX_TAGS} 个标签`)
  .transform((items) => normalizeMediaTags(items));

export const brandMediaListQuerySchema = z.object({
  productLineId: z.preprocess(
    (value) =>
      value === null || (typeof value === 'string' && value.trim() === '') ? undefined : value,
    z.string().trim().regex(MEDIA_ID_RE, '产品线编号格式不正确').optional(),
  ),
  shotType: z.preprocess(
    (value) =>
      value === null || (typeof value === 'string' && value.trim() === '') ? undefined : value,
    z.enum(MEDIA_SHOT_TYPES).optional(),
  ),
  tag: z.preprocess(
    (value) =>
      value === null || (typeof value === 'string' && value.trim() === '') ? undefined : value,
    z.string().trim().max(BRAND_MEDIA_TAG_MAX_CHARS).optional(),
  ),
  q: z.preprocess(
    (value) =>
      value === null || (typeof value === 'string' && value.trim() === '') ? undefined : value,
    z.string().trim().max(200).optional(),
  ),
});
export type BrandMediaListQuery = z.output<typeof brandMediaListQuerySchema>;

export const autoTagBrandMediaBatchSchema = z.object({
  mediaIds: z
    .array(z.string().trim().regex(MEDIA_ID_RE, '图片编号格式不正确'))
    .max(BRAND_MEDIA_AUTO_TAG_BATCH_MAX, `单次最多批量打标 ${BRAND_MEDIA_AUTO_TAG_BATCH_MAX} 张`)
    .transform((ids) => [...new Set(ids)])
    .optional(),
  onlyUntagged: z.boolean().default(true),
  forceTitle: z.boolean().default(false),
});
export type AutoTagBrandMediaBatchInput = z.input<typeof autoTagBrandMediaBatchSchema>;
export type ParsedAutoTagBrandMediaBatchInput = z.output<typeof autoTagBrandMediaBatchSchema>;

export const matchBrandMediaSchema = z.object({
  query: z.string().trim().min(1, '请提供检索主题或段落内容').max(500, '检索词不超过 500 字'),
  productLineId: optionalTrimmedProductLineId,
  shotTypes: z
    .array(z.enum(MEDIA_SHOT_TYPES))
    .max(MEDIA_SHOT_TYPES.length)
    .transform((items) => [...new Set(items)])
    .optional(),
  excludeIds: z
    .array(z.string().trim().regex(MEDIA_ID_RE, '图片编号格式不正确'))
    .max(50)
    .transform((items) => [...new Set(items)])
    .optional(),
  limit: z
    .number()
    .int()
    .min(1)
    .max(BRAND_MEDIA_MATCH_MAX_LIMIT)
    .default(BRAND_MEDIA_MATCH_DEFAULT_LIMIT),
  minScore: z.number().min(0).max(1).default(0),
});
export type MatchBrandMediaInput = z.input<typeof matchBrandMediaSchema>;
export type ParsedMatchBrandMediaInput = z.output<typeof matchBrandMediaSchema>;

export type BrandMediaAutoTagBatchResponse = {
  queued: number;
  tagged: number;
  failed: number;
  items: Array<{ id: string; tagStatus: MediaTagStatus }>;
};
