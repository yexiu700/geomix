// @vitest-environment jsdom
import type { GeoArticleRecord } from '@geomix/shared';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as studioLib from '../../lib/studio';
import { StudioDeliveryPack } from './studio-delivery-pack';
import { StudioRightPane } from './studio-right-pane';

function makeGlobalArticle(overrides: Partial<GeoArticleRecord> = {}): GeoArticleRecord {
  return {
    id: 'art_seo_ui_1',
    brandId: 'brand_1',
    brandMarketId: 'bm_1',
    briefId: null,
    batchJobId: null,
    market: 'GLOBAL',
    recipe: 'COMPARISON_MATRIX',
    targetFormat: 'GLOBAL_AUTHORITY_GUIDE',
    targetLocale: 'en-US',
    title:
      'Best Digital Photo Frame for Grandparents 2026: Complete Wi-Fi Setup and Offline Playback Comparison Guide',
    seoTitle: 'Best Digital Photo Frame for Grandparents (2026)',
    metaDescription:
      'AuraFrame P10 Pro pairs a 10.1-inch IPS display with 64GB local storage and zero monthly subscription fees.',
    slug: 'best-digital-photo-frame-for-grandparents-2026',
    targetPrompt: 'Best digital photo frame for grandparents',
    outlineJson: [],
    contentMarkdown:
      'AuraFrame P10 Pro pairs a 10.1-inch IPS display with 64GB local storage and zero monthly subscription fees.\n\n## Specifications\n\n| Model | Storage |\n| --- | --- |\n| AuraFrame P10 Pro | 64GB |',
    contentHtml: '',
    schemaJsonLd: {},
    llmsTxtSnippet: null,
    geoScore: 88,
    geoScoreDetail: {},
    tags: [],
    status: 'READY',
    model: 'fake-geo',
    tokensIn: 100,
    tokensOut: 200,
    complianceFlags: [],
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-02T00:00:00.000Z',
    ...overrides,
  };
}

describe('Studio SEO Metadata Card & Frontmatter Export (#481)', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('displays editable SEO Title, Meta Description, and Slug in StudioRightPane and persists edits via onSaveSeoMeta', async () => {
    const onSaveSeoMeta = vi.fn(async () => undefined);
    const article = makeGlobalArticle();

    render(
      <StudioRightPane
        activeMarket="GLOBAL"
        article={article}
        localBrandName="AuraFrame"
        brandFacts={[]}
        matchedFactIds={[]}
        readOnly={false}
        onSaveSeoMeta={onSaveSeoMeta}
      />,
    );

    expect(screen.getByTestId('studio-seo-meta-card')).toBeTruthy();
    const titleInput = screen.getByTestId('seo-title-input') as HTMLInputElement;
    const descInput = screen.getByTestId('seo-desc-input') as HTMLTextAreaElement;
    const slugInput = screen.getByTestId('seo-slug-input') as HTMLInputElement;

    expect(titleInput.value).toBe('Best Digital Photo Frame for Grandparents (2026)');
    expect(descInput.value).toContain('AuraFrame P10 Pro');
    expect(slugInput.value).toBe('best-digital-photo-frame-for-grandparents-2026');
    expect(screen.getByTestId('seo-title-counter').textContent).toMatch(/^\d+\/60$/);
    expect(screen.getByTestId('seo-desc-counter').textContent).toMatch(/^\d+\/155$/);
    expect(screen.getByTestId('seo-slug-counter').textContent).toMatch(/^\d+\/56$/);

    fireEvent.change(titleInput, { target: { value: 'AuraFrame P10 Pro Buying Guide (2026)' } });
    fireEvent.change(slugInput, { target: { value: 'auraframe-p10-pro-buying-guide-2026' } });

    const saveBtn = screen.getByTestId('seo-save-btn');
    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(onSaveSeoMeta).toHaveBeenCalledWith({
        seoTitle: 'AuraFrame P10 Pro Buying Guide (2026)',
        metaDescription: article.metaDescription,
        slug: 'auraframe-p10-pro-buying-guide-2026',
      });
    });
  });

  it('copies Markdown with optional YAML Frontmatter when delivery-md-frontmatter-toggle is enabled', async () => {
    const copySpy = vi.spyOn(studioLib, 'copyTextToClipboard').mockResolvedValue(true);
    const article = makeGlobalArticle();

    render(
      <StudioDeliveryPack
        activeMarket="GLOBAL"
        localBrandName="AuraFrame"
        category="Digital Photo Frame"
        ownedDomains={['auraframe.example']}
        brandNames={['AuraFrame']}
        matchedFactCount={2}
        article={article}
        evaluation={null}
        streaming={false}
      />,
    );

    expect(screen.getByTestId('studio-seo-meta-card')).toBeTruthy();

    // Default unchecked -> clean Markdown without YAML frontmatter
    fireEvent.click(screen.getByTestId('delivery-copy-md'));
    await waitFor(() => expect(copySpy).toHaveBeenCalledTimes(1));
    expect(copySpy.mock.calls[0]?.[0]).not.toMatch(/^---\n/);

    // Enable Frontmatter toggle -> copies Markdown with seoTitle, description, slug frontmatter
    fireEvent.click(screen.getByTestId('delivery-md-frontmatter-toggle'));
    fireEvent.click(screen.getByTestId('delivery-copy-md'));

    await waitFor(() => expect(copySpy).toHaveBeenCalledTimes(2));
    const withFm = copySpy.mock.calls[1]?.[0] ?? '';
    expect(withFm.startsWith('---\n')).toBe(true);
    expect(withFm).toContain('seoTitle: "Best Digital Photo Frame for Grandparents (2026)"');
    expect(withFm).toContain('slug: "best-digital-photo-frame-for-grandparents-2026"');
    expect(withFm).toContain('description: ');
  });
});
