'use client';

import {
  buildArticleSeoMetadata,
  getLocaleMeta,
  resolveEffectiveLocale,
  type GeoArticleRecord,
  type GeoMarket,
} from '@geomix/shared';
import { Button, Input } from 'antd';
import type { JSX } from 'react';
import { useEffect, useMemo, useState } from 'react';
import { GatewayApiError } from '../../lib/envelope';
import { copyTextToClipboard } from '../../lib/studio';
import { useUxFeedback } from '../crud/ux-feedback';
import { Explain } from '../ui';

export type StudioSeoMetaPatch = {
  seoTitle: string;
  metaDescription: string;
  slug: string;
};

export type StudioSeoMetaCardProps = {
  activeMarket: GeoMarket;
  article: GeoArticleRecord | null;
  localBrandName?: string;
  draftTitle?: string;
  draftMarkdown?: string;
  readOnly?: boolean;
  streaming?: boolean;
  onSaveSeoMeta?: (patch: StudioSeoMetaPatch) => Promise<void>;
};

export function StudioSeoMetaCard({
  activeMarket,
  article,
  localBrandName,
  draftTitle,
  draftMarkdown,
  readOnly = false,
  streaming = false,
  onSaveSeoMeta,
}: StudioSeoMetaCardProps): JSX.Element | null {
  const feedback = useUxFeedback();

  const resolvedLocale = resolveEffectiveLocale(article?.targetLocale, activeMarket);
  const isLatin = getLocaleMeta(resolvedLocale).scriptFamily === 'LATIN';
  const titleMax = isLatin ? 60 : 30;
  const descMax = isLatin ? 155 : 85;
  const slugMax = 56;

  const fallbackMeta = useMemo(() => {
    if (!article) return null;
    return buildArticleSeoMetadata({
      market: activeMarket,
      locale: resolvedLocale,
      brandName: localBrandName,
      title: draftTitle?.trim() || article.title,
      targetPrompt: article.targetPrompt,
      contentMarkdown: draftMarkdown ?? article.contentMarkdown,
      seoTitle: article.seoTitle,
      metaDescription: article.metaDescription,
      slug: article.slug,
    });
  }, [activeMarket, article, draftMarkdown, draftTitle, localBrandName, resolvedLocale]);

  const committedTitle = article?.seoTitle?.trim() || fallbackMeta?.seoTitle || '';
  const committedDesc = article?.metaDescription?.trim() || fallbackMeta?.metaDescription || '';
  const committedSlug = article?.slug?.trim() || fallbackMeta?.slug || '';

  const [seoTitle, setSeoTitle] = useState(committedTitle);
  const [metaDescription, setMetaDescription] = useState(committedDesc);
  const [slug, setSlug] = useState(committedSlug);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setSeoTitle(committedTitle);
    setMetaDescription(committedDesc);
    setSlug(committedSlug);
  }, [article?.id, committedTitle, committedDesc, committedSlug]);

  if (!article) return null;

  const isDirty =
    seoTitle.trim() !== committedTitle ||
    metaDescription.trim() !== committedDesc ||
    slug.trim() !== committedSlug;

  const titleCount = Array.from(seoTitle.trim()).length;
  const descCount = Array.from(metaDescription.trim()).length;
  const slugCount = slug.trim().length;

  const handleCopyField = async (label: string, value: string) => {
    if (!value.trim()) return;
    const ok = await copyTextToClipboard(value.trim());
    if (ok) feedback.notifySuccess(`已复制 ${label}`);
    else feedback.notifyError(`复制 ${label} 失败`);
  };

  const handleCopyAll = async () => {
    const payload = [
      `SEO Title: ${seoTitle.trim()}`,
      `Meta Description: ${metaDescription.trim()}`,
      `Slug: ${slug.trim()}`,
    ].join('\n');
    const ok = await copyTextToClipboard(payload);
    if (ok) feedback.notifySuccess('已复制 SEO 元信息');
    else feedback.notifyError('复制 SEO 元信息失败');
  };

  const handleSave = async () => {
    if (!onSaveSeoMeta || readOnly || streaming || saving) return;
    setSaving(true);
    try {
      await onSaveSeoMeta({
        seoTitle: seoTitle.trim(),
        metaDescription: metaDescription.trim(),
        slug: slug.trim(),
      });
    } catch (err) {
      const msg = err instanceof GatewayApiError ? err.message : '保存 SEO 元信息失败';
      feedback.notifyError(msg);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="gm-studio-right-card gm-studio-seo-card" data-testid="studio-seo-meta-card">
      <div className="gm-studio-delivery-subhead">
        <span className="gm-studio-section-label gm-studio-explain-row">
          <span>SEO 信息</span>
          <Explain text="独立于正文 H1 的搜索引擎标题、Meta 摘要与干净短链，支持直接编辑并在导出或 CMS 发布时自动透传。" />
        </span>
        <div className="gm-studio-export-actions">
          {isDirty && onSaveSeoMeta && !readOnly ? (
            <Button
              size="small"
              type="default"
              loading={saving}
              disabled={streaming}
              data-testid="seo-save-btn"
              onClick={() => void handleSave()}
            >
              保存
            </Button>
          ) : null}
          <Button
            size="small"
            type="default"
            disabled={streaming}
            data-testid="seo-copy-all"
            onClick={() => void handleCopyAll()}
          >
            复制
          </Button>
        </div>
      </div>

      <div className="gm-studio-seo-field">
        <div className="gm-studio-seo-field-head">
          <span className="gm-studio-seo-field-label">SEO Title</span>
          <span className="gm-studio-seo-counter gm-num" data-testid="seo-title-counter">
            {titleCount}/{titleMax}
          </span>
          <Button
            size="small"
            type="link"
            autoInsertSpace={false}
            className="gm-studio-link-compact"
            data-testid="seo-copy-title"
            disabled={!seoTitle.trim()}
            onClick={() => void handleCopyField('SEO Title', seoTitle)}
          >
            复制
          </Button>
        </div>
        <Input
          size="small"
          value={seoTitle}
          disabled={readOnly || streaming}
          maxLength={120}
          data-testid="seo-title-input"
          aria-label="SEO Title"
          onChange={(e) => setSeoTitle(e.target.value)}
        />
      </div>

      <div className="gm-studio-seo-field">
        <div className="gm-studio-seo-field-head">
          <span className="gm-studio-seo-field-label">Meta Desc</span>
          <span className="gm-studio-seo-counter gm-num" data-testid="seo-desc-counter">
            {descCount}/{descMax}
          </span>
          <Button
            size="small"
            type="link"
            autoInsertSpace={false}
            className="gm-studio-link-compact"
            data-testid="seo-copy-desc"
            disabled={!metaDescription.trim()}
            onClick={() => void handleCopyField('Meta Description', metaDescription)}
          >
            复制
          </Button>
        </div>
        <Input.TextArea
          size="small"
          value={metaDescription}
          disabled={readOnly || streaming}
          maxLength={320}
          autoSize={{ minRows: 2, maxRows: 3 }}
          data-testid="seo-desc-input"
          aria-label="Meta Description"
          onChange={(e) => setMetaDescription(e.target.value)}
        />
      </div>

      <div className="gm-studio-seo-field">
        <div className="gm-studio-seo-field-head">
          <span className="gm-studio-seo-field-label">URL Slug</span>
          <span className="gm-studio-seo-counter gm-num" data-testid="seo-slug-counter">
            {slugCount}/{slugMax}
          </span>
          <Button
            size="small"
            type="link"
            autoInsertSpace={false}
            className="gm-studio-link-compact"
            data-testid="seo-copy-slug"
            disabled={!slug.trim()}
            onClick={() => void handleCopyField('Slug', slug)}
          >
            复制
          </Button>
        </div>
        <Input
          size="small"
          value={slug}
          disabled={readOnly || streaming}
          maxLength={100}
          data-testid="seo-slug-input"
          aria-label="URL Slug"
          onChange={(e) => setSlug(e.target.value)}
        />
      </div>
    </div>
  );
}
