import {
  API_ERROR,
  detectLocaleLeakage,
  extractMissingFactSlots,
  extractUnreplacedVisualSlots,
  getLocaleMeta,
  isRawFilenameTitle,
  normalizeLatinFullwidthPunctuation,
  replaceMissingFactSlot,
  resolveEffectiveLocale,
  type ArticleArchiveFormat,
  type GeoArticleListResponse,
  type GeoArticlePublishFilter,
  type GeoArticleRecord,
  type GeoArticleStatus,
  type GeoArticleStreamInput,
  type GeoArticleUpdateInput,
  type GeoBatchCreateInput,
  type GeoBatchJobListResponse,
  type GeoBatchJobRecord,
  type GeoEvaluationResult,
  type GeoHumanizeArticleInput,
  type GeoHumanizeArticleResponse,
  type GeoMarket,
  type GeoPublishRecordDto,
  type GeoRewriteSectionInput,
  type GeoRewriteSectionResponse,
  type GeoStreamCompleteEvent,
  type GeoStreamDeltaEvent,
  type GeoStreamErrorEvent,
  type GeoStreamMetaEvent,
  type MediaShotType,
  type MissingFactSlot,
  type PromptPreferenceInput,
  type PromptPreferenceRecord,
  type PublishRecordCreateInput,
  type SupportedLocale,
  type VisibilityEngineKey,
  type VisibilityRunDetailRecord,
} from '@geomix/shared';
import { authorizedV2RawRequest, authorizedV2Request } from './api';
import { GatewayApiError, unwrapEnvelope } from './envelope';
import type { SessionStorageLike } from './session';
import { streamSsePost, type StreamSsePostResult } from './sse';

export { extractMissingFactSlots, replaceMissingFactSlot };
export type { MissingFactSlot };

export type StudioClientOptions = {
  storage?: SessionStorageLike;
  signal?: AbortSignal;
};

export function createStudioIdempotencyKey(
  prefix: 'art' | 'batch' | 'img' | 'retest' = 'art',
): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
  return `geo_${prefix}_${rand}`;
}

export function fetchArticles(
  brandId: string,
  market: GeoMarket,
  params?: {
    status?: GeoArticleStatus;
    publishFilter?: GeoArticlePublishFilter;
    tag?: string;
    briefId?: string;
    batchJobId?: string;
    keyword?: string;
    productLineId?: string | null;
    page?: number;
    pageSize?: number;
  },
  options?: StudioClientOptions,
): Promise<GeoArticleListResponse> {
  const qs = new URLSearchParams();
  qs.set('market', market);
  if (params?.status) qs.set('status', params.status);
  if (params?.publishFilter && params.publishFilter !== 'ALL') {
    qs.set('publishFilter', params.publishFilter);
  }
  if (params?.tag?.trim()) qs.set('tag', params.tag.trim());
  if (params?.briefId) qs.set('briefId', params.briefId);
  if (params?.batchJobId) qs.set('batchJobId', params.batchJobId);
  if (params?.keyword?.trim()) qs.set('keyword', params.keyword.trim());
  if (params?.productLineId?.trim()) qs.set('productLineId', params.productLineId.trim());
  if (params?.page) qs.set('page', String(params.page));
  if (params?.pageSize) qs.set('pageSize', String(params.pageSize));
  return authorizedV2Request<GeoArticleListResponse>(
    `/brands/${encodeURIComponent(brandId)}/articles?${qs.toString()}`,
    {
      method: 'GET',
      storage: options?.storage,
      signal: options?.signal,
    },
  );
}

export function getArticle(
  articleId: string,
  options?: StudioClientOptions,
): Promise<GeoArticleRecord> {
  return authorizedV2Request<GeoArticleRecord>(`/articles/${encodeURIComponent(articleId)}`, {
    method: 'GET',
    storage: options?.storage,
    signal: options?.signal,
  });
}

export function updateArticle(
  articleId: string,
  input: GeoArticleUpdateInput,
  options?: StudioClientOptions,
): Promise<GeoArticleRecord> {
  return authorizedV2Request<GeoArticleRecord>(`/articles/${encodeURIComponent(articleId)}`, {
    method: 'PATCH',
    body: input,
    storage: options?.storage,
    signal: options?.signal,
  });
}

export function deleteArticle(
  articleId: string,
  options?: StudioClientOptions,
): Promise<{ deleted: boolean; id: string; reopenedBriefId?: string | null }> {
  return authorizedV2Request<{ deleted: boolean; id: string; reopenedBriefId?: string | null }>(
    `/articles/${encodeURIComponent(articleId)}`,
    {
      method: 'DELETE',
      storage: options?.storage,
      signal: options?.signal,
    },
  );
}

export type StreamArticleHandlers = {
  onMeta?: (event: GeoStreamMetaEvent) => void;
  onDelta?: (event: GeoStreamDeltaEvent) => void;
  onComplete?: (event: GeoStreamCompleteEvent) => void;
  onErrorEvent?: (event: GeoStreamErrorEvent) => void;
};

export function streamGenerateArticle(
  brandId: string,
  input: GeoArticleStreamInput,
  handlers: StreamArticleHandlers,
  options?: StudioClientOptions & { idempotencyKey?: string },
): Promise<StreamSsePostResult> {
  const idempotencyKey = options?.idempotencyKey ?? createStudioIdempotencyKey('art');
  return streamSsePost(`/brands/${encodeURIComponent(brandId)}/articles/stream`, {
    body: input,
    idempotencyKey,
    signal: options?.signal,
    storage: options?.storage,
    onEvent: (frame) => {
      if (!frame.data || typeof frame.data !== 'object') return;
      if (frame.event === 'meta') {
        handlers.onMeta?.(frame.data as GeoStreamMetaEvent);
      } else if (frame.event === 'delta') {
        handlers.onDelta?.(frame.data as GeoStreamDeltaEvent);
      } else if (frame.event === 'complete') {
        handlers.onComplete?.(frame.data as GeoStreamCompleteEvent);
      } else if (frame.event === 'error') {
        handlers.onErrorEvent?.(frame.data as GeoStreamErrorEvent);
      }
    },
  });
}

export function rewriteArticleSection(
  articleId: string,
  input: GeoRewriteSectionInput,
  options?: StudioClientOptions,
): Promise<GeoRewriteSectionResponse> {
  return authorizedV2Request<GeoRewriteSectionResponse>(
    `/articles/${encodeURIComponent(articleId)}/rewrite-section`,
    {
      method: 'POST',
      body: input,
      storage: options?.storage,
      signal: options?.signal,
    },
  );
}

export function humanizeArticle(
  articleId: string,
  input: GeoHumanizeArticleInput = {},
  options?: StudioClientOptions,
): Promise<GeoHumanizeArticleResponse> {
  return authorizedV2Request<GeoHumanizeArticleResponse>(
    `/articles/${encodeURIComponent(articleId)}/humanize`,
    {
      method: 'POST',
      body: input,
      storage: options?.storage,
      signal: options?.signal,
    },
  );
}

export function createBatchJob(
  brandId: string,
  input: GeoBatchCreateInput,
  idempotencyKey: string,
  options?: StudioClientOptions,
): Promise<GeoBatchJobRecord> {
  return authorizedV2Request<GeoBatchJobRecord>(
    `/brands/${encodeURIComponent(brandId)}/articles/batch`,
    {
      method: 'POST',
      body: input,
      headers: { 'Idempotency-Key': idempotencyKey },
      storage: options?.storage,
      signal: options?.signal,
    },
  );
}

export function fetchBatchJobs(
  brandId: string,
  market: GeoMarket,
  options?: StudioClientOptions,
): Promise<GeoBatchJobListResponse> {
  const qs = new URLSearchParams({ market });
  return authorizedV2Request<GeoBatchJobListResponse>(
    `/brands/${encodeURIComponent(brandId)}/batch-jobs?${qs.toString()}`,
    {
      method: 'GET',
      storage: options?.storage,
      signal: options?.signal,
    },
  );
}

export function getBatchJob(
  brandId: string,
  jobId: string,
  options?: StudioClientOptions,
): Promise<GeoBatchJobRecord> {
  return authorizedV2Request<GeoBatchJobRecord>(
    `/brands/${encodeURIComponent(brandId)}/batch-jobs/${encodeURIComponent(jobId)}`,
    {
      method: 'GET',
      storage: options?.storage,
      signal: options?.signal,
    },
  );
}

export function getPromptPreferences(
  options?: StudioClientOptions,
): Promise<PromptPreferenceRecord> {
  return authorizedV2Request<PromptPreferenceRecord>('/prompt-preferences', {
    method: 'GET',
    storage: options?.storage,
    signal: options?.signal,
  });
}

export function savePromptPreferences(
  input: PromptPreferenceInput,
  options?: StudioClientOptions,
): Promise<PromptPreferenceRecord> {
  return authorizedV2Request<PromptPreferenceRecord>('/prompt-preferences', {
    method: 'PUT',
    body: input,
    storage: options?.storage,
    signal: options?.signal,
  });
}

/**
 * 安全合并写作台回填事实到既有 BrandFact 内容中（不覆盖原内容，避免重复追加）。
 */
export function mergeFactFeedbackContent(
  existingContent: string | undefined,
  hint: string,
  value: string,
): string {
  const cleanValue = value.trim();
  const cleanHint = hint.trim().replace(/^如\s*/, '');
  const entry = cleanHint ? `- ${cleanHint}：${cleanValue}` : `- ${cleanValue}`;
  const base = (existingContent ?? '').trim();
  if (!base) return entry;

  const isDuplicate = base
    .split(/\r?\n/)
    .map((line) => line.trim())
    .some((line) => {
      if (line === entry) return true;
      const body = line.replace(/^[-*•]\s*/, '');
      if (body === cleanValue) return true;
      const colonIdx = body.search(/[：:]/);
      if (colonIdx !== -1) {
        const existingLabel = body.slice(0, colonIdx).trim();
        const existingValue = body.slice(colonIdx + 1).trim();
        if (existingValue === cleanValue) {
          if (!cleanHint || !existingLabel) return true;
          if (
            existingLabel === cleanHint ||
            cleanHint.includes(existingLabel) ||
            existingLabel.includes(cleanHint)
          ) {
            return true;
          }
        }
      }
      return false;
    });

  if (isDuplicate) return base;
  return `${base}\n${entry}`;
}

const MEDIA_SHOT_TYPE_EN_ALT: Record<MediaShotType, string> = {
  PRODUCT: 'Product Photo',
  DETAIL: 'Detail View',
  SCENARIO: 'Lifestyle Scene',
  COMPARISON: 'Comparison View',
  PROOF: 'Certification Proof',
  OTHER: 'Product Photo',
};

const CJK_OR_KANA_RE = /[\u3400-\u9fff\uf900-\ufaff\u3040-\u309f\u30a0-\u30ff]/;
const CJK_IDEOGRAPH_RE = /[\u3400-\u9fff\uf900-\ufaff]/;
const JAPANESE_KANA_RE = /[\u3040-\u309f\u30a0-\u30ff]/;

function cleanAltCandidate(raw: string | null | undefined): string {
  return (raw ?? '')
    .replace(/[\r\n[\]]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

function validateNonZhAltCandidate(
  raw: string | null | undefined,
  locale: SupportedLocale,
): string | null {
  const cleaned = cleanAltCandidate(raw);
  if (cleaned.length < 2 || isRawFilenameTitle(cleaned)) {
    return null;
  }
  const meta = getLocaleMeta(locale);
  if (meta.scriptFamily === 'LATIN') {
    const normalized = normalizeLatinFullwidthPunctuation(cleaned, locale);
    if (CJK_OR_KANA_RE.test(normalized)) {
      return null;
    }
    return normalized;
  }
  if (meta.scriptFamily === 'JAPANESE') {
    if (detectLocaleLeakage(cleaned, 'ja-JP').leaked) {
      return null;
    }
    if (CJK_IDEOGRAPH_RE.test(cleaned) && !JAPANESE_KANA_RE.test(cleaned)) {
      return null;
    }
    return cleaned;
  }
  return cleaned;
}

export type LocalizedMediaAltOptions = {
  market: GeoMarket;
  targetLocale?: string | null;
  productLineName?: string | null;
  brandName?: string | null;
};

/**
 * 为手动插图生成与文章语种一致的规范 Markdown Alt 文本：
 * - zh-CN 文章保留素材标题/描述（兜底「产品配图」）；
 * - GLOBAL / 非中文文章若标题含未翻译中文或原始文件名，自动优先采用目标语种描述，
 *   否则降级为「产品线海外本地名 / 品牌本地名 + 镜头类型」（如 `Product Photo` / `Lifestyle Scene` / `Detail View`），
 *   彻底避免中文图库文件名直接注入海外文章源码（Issue #502）。
 */
export function resolveLocalizedMediaAltText(
  asset: {
    title?: string | null;
    description?: string | null;
    shotType?: MediaShotType | null;
  },
  options: LocalizedMediaAltOptions,
): string {
  const effectiveLocale = resolveEffectiveLocale(options.targetLocale, options.market);
  if (effectiveLocale === 'zh-CN') {
    return cleanAltCandidate(asset.title) || cleanAltCandidate(asset.description) || '产品配图';
  }

  const safeTitle = validateNonZhAltCandidate(asset.title, effectiveLocale);
  if (safeTitle) {
    return safeTitle;
  }

  const safeDesc = validateNonZhAltCandidate(asset.description, effectiveLocale);
  if (safeDesc) {
    return safeDesc;
  }

  const shotLabel = asset.shotType
    ? (MEDIA_SHOT_TYPE_EN_ALT[asset.shotType] ?? 'Product Photo')
    : 'Product Photo';
  const safeLine = validateNonZhAltCandidate(options.productLineName, effectiveLocale);
  const safeBrand = validateNonZhAltCandidate(options.brandName, effectiveLocale);
  const subject = safeLine || safeBrand;
  return subject ? `${subject} - ${shotLabel}` : shotLabel;
}

export function buildMarkdownImageToken(
  alt: string,
  url: string,
  fallbackAlt = '产品配图',
): string {
  const safeAlt =
    alt
      .replace(/[\r\n[\]]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() || fallbackAlt;
  return `![${safeAlt}](${url.trim()})`;
}

export function insertMarkdownAtCursor(
  markdown: string,
  snippet: string,
  cursorOffset?: number | null,
): string {
  const cleanSnippet = snippet.trim();
  if (!cleanSnippet) return markdown;
  if (
    typeof cursorOffset === 'number' &&
    Number.isInteger(cursorOffset) &&
    cursorOffset >= 0 &&
    cursorOffset <= markdown.length
  ) {
    const before = markdown.slice(0, cursorOffset).replace(/\n+$/, '');
    const after = markdown.slice(cursorOffset).replace(/^\n+/, '');
    return [before, cleanSnippet, after].filter((part) => part.length > 0).join('\n\n');
  }
  const trimmed = markdown.trimEnd();
  return trimmed ? `${trimmed}\n\n${cleanSnippet}` : cleanSnippet;
}

type VisualSlotBlockRange = { start: number; end: number };

function collectVisualSlotBlockRanges(markdown: string): VisualSlotBlockRange[] {
  if (
    !markdown ||
    (!markdown.includes('[') && !markdown.includes('【') && !markdown.includes('［'))
  ) {
    return [];
  }

  const lineSpans: Array<{ text: string; start: number; end: number }> = [];
  let pos = 0;
  const len = markdown.length;
  while (pos <= len) {
    const nlIdx = markdown.indexOf('\n', pos);
    const rawEnd = nlIdx === -1 ? len : nlIdx;
    const textEnd = rawEnd > pos && markdown[rawEnd - 1] === '\r' ? rawEnd - 1 : rawEnd;
    lineSpans.push({ text: markdown.slice(pos, textEnd), start: pos, end: textEnd });
    if (nlIdx === -1) break;
    pos = nlIdx + 1;
  }

  const ranges: VisualSlotBlockRange[] = [];
  let inFence = false;
  let fenceChar = '';

  for (let i = 0; i < lineSpans.length; i += 1) {
    const span = lineSpans[i]!;
    const trimmed = span.text.trim();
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

    if (extractUnreplacedVisualSlots(span.text).length === 0) {
      continue;
    }

    const start = span.start;
    let end = span.end;
    if (span.text.trimStart().startsWith('>')) {
      let j = i + 1;
      while (j < lineSpans.length) {
        const nextSpan = lineSpans[j]!;
        if (!nextSpan.text.trimStart().startsWith('>')) break;
        if (extractUnreplacedVisualSlots(nextSpan.text).length > 0) break;
        end = nextSpan.end;
        i = j;
        j += 1;
      }
    }
    ranges.push({ start, end });
  }

  return ranges;
}

/**
 * 插入图片时优先智能替换光标所在（或首个未替换）的 `[Visual Slot]` / `[配图位]` 占位块；
 * 若正文无配图占位块，则回退到 `insertMarkdownAtCursor` 正常插入（Issue #502）。
 */
export function insertOrReplaceVisualSlotMarkdown(
  markdown: string,
  snippet: string,
  cursorOffset?: number | null,
): { markdown: string; replacedVisualSlot: boolean } {
  const cleanSnippet = snippet.trim();
  if (!cleanSnippet) {
    return { markdown, replacedVisualSlot: false };
  }
  const slotRanges = collectVisualSlotBlockRanges(markdown);
  if (slotRanges.length === 0) {
    return {
      markdown: insertMarkdownAtCursor(markdown, cleanSnippet, cursorOffset),
      replacedVisualSlot: false,
    };
  }

  let target = slotRanges[0]!;
  if (
    typeof cursorOffset === 'number' &&
    Number.isInteger(cursorOffset) &&
    cursorOffset >= 0 &&
    cursorOffset <= markdown.length
  ) {
    const atCursor = slotRanges.find(
      (range) => cursorOffset >= range.start && cursorOffset <= range.end,
    );
    if (atCursor) {
      target = atCursor;
    }
  }

  const before = markdown.slice(0, target.start).replace(/\n+$/, '');
  const after = markdown.slice(target.end).replace(/^\n+/, '');
  return {
    markdown: [before, cleanSnippet, after].filter((part) => part.length > 0).join('\n\n'),
    replacedVisualSlot: true,
  };
}

/**
 * 仅用于客户端实时预览：将相对签名图片路径 /api/... 重写为完整 API 源地址，
 * 避免 Next.js :3000 预览发出 404 请求，同时保持保存至后端的 Markdown 路径可移植。
 */
function escapeHtmlAttrUrl(raw: string): string {
  return raw
    .replace(/&(?!amp;)/gi, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function rewritePreviewRelativeMediaUrls(
  html: string,
  resolveUrl: (raw: string) => string,
): string {
  return html.replace(
    /(<img\b[^>]*\bsrc=")(\/api\/[^"]+)(")/gi,
    (_match, prefix: string, relPath: string, suffix: string) =>
      `${prefix}${escapeHtmlAttrUrl(resolveUrl(relPath))}${suffix}`,
  );
}

// ==================== M5: GEO 0-100 体检、导出、发布登记与一键复测 ====================

const EXPORT_MIME_FALLBACK: Record<ArticleArchiveFormat, string> = {
  md: 'text/markdown; charset=utf-8',
  html: 'text/html; charset=utf-8',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

export function parseExportFilename(
  contentDisposition: string | null,
  fallbackFilename: string,
): string {
  if (!contentDisposition) return fallbackFilename;
  const starMatch = contentDisposition.match(/filename\*\s*=\s*UTF-8''([^;]+)/i);
  if (starMatch?.[1]) {
    try {
      const decoded = decodeURIComponent(starMatch[1].trim().replace(/^"|"$/g, ''));
      if (decoded) return decoded;
    } catch {
      // ignore malformed percent encoding
    }
  }
  const plainMatch = contentDisposition.match(/filename\s*=\s*(?:"([^"]+)"|([^;]+))/i);
  const candidate = (plainMatch?.[1] ?? plainMatch?.[2] ?? '').trim();
  return candidate || fallbackFilename;
}

export function evaluateArticleGeo(
  articleId: string,
  options?: StudioClientOptions,
): Promise<GeoEvaluationResult> {
  return authorizedV2Request<GeoEvaluationResult>(
    `/articles/${encodeURIComponent(articleId)}/evaluate-geo`,
    {
      method: 'POST',
      body: {},
      storage: options?.storage,
      signal: options?.signal,
    },
  );
}

export async function exportArticleFile(
  articleId: string,
  format: ArticleArchiveFormat,
  options?: StudioClientOptions,
): Promise<{ blob: Blob; filename: string; mime: string }> {
  const response = await authorizedV2RawRequest(
    `/articles/${encodeURIComponent(articleId)}/export?format=${encodeURIComponent(format)}`,
    {
      method: 'GET',
      storage: options?.storage,
      signal: options?.signal,
    },
  );
  if (!response.ok) {
    const contentType = response.headers.get('content-type') ?? '';
    if (contentType.includes('application/json')) {
      await unwrapEnvelope(response);
    }
    throw new GatewayApiError(response.status, API_ERROR.BAD_REQUEST, '导出文章失败');
  }

  const blob = await response.blob();
  const mime = response.headers.get('content-type') || EXPORT_MIME_FALLBACK[format];
  const fallbackName = `article-${articleId.slice(-6)}.${format}`;
  const filename = parseExportFilename(response.headers.get('content-disposition'), fallbackName);
  return { blob, filename, mime };
}

export function fetchPublishRecords(
  articleId: string,
  options?: StudioClientOptions,
): Promise<{ items: GeoPublishRecordDto[] }> {
  return authorizedV2Request<{ items: GeoPublishRecordDto[] }>(
    `/articles/${encodeURIComponent(articleId)}/publish-records`,
    {
      method: 'GET',
      storage: options?.storage,
      signal: options?.signal,
    },
  );
}

export function createPublishRecord(
  articleId: string,
  input: PublishRecordCreateInput,
  options?: StudioClientOptions,
): Promise<GeoPublishRecordDto> {
  return authorizedV2Request<GeoPublishRecordDto>(
    `/articles/${encodeURIComponent(articleId)}/publish-records`,
    {
      method: 'POST',
      body: input,
      storage: options?.storage,
      signal: options?.signal,
    },
  );
}

export function triggerPublishRetest(
  publishRecordId: string,
  input?: { engines?: VisibilityEngineKey[] },
  idempotencyKey?: string,
  options?: StudioClientOptions,
): Promise<VisibilityRunDetailRecord> {
  return authorizedV2Request<VisibilityRunDetailRecord>(
    `/publish-records/${encodeURIComponent(publishRecordId)}/retest`,
    {
      method: 'POST',
      body: input ?? {},
      headers: {
        'Idempotency-Key': idempotencyKey ?? createStudioIdempotencyKey('retest'),
      },
      storage: options?.storage,
      signal: options?.signal,
    },
  );
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below for headless / non-HTTPS contexts
    }
  }
  if (typeof document === 'undefined') return false;
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', 'true');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);
    textarea.select();
    const okCopy = document.execCommand('copy');
    textarea.remove();
    return okCopy;
  } catch {
    return false;
  }
}
