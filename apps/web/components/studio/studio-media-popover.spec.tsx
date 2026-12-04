// @vitest-environment jsdom
import type { BrandMediaAssetRecord } from '@geomix/shared';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StudioMediaPopover } from './studio-media-popover';

function makePhoto(overrides: Partial<BrandMediaAssetRecord>): BrandMediaAssetRecord {
  return {
    id: 'm_default',
    brandId: 'b1',
    productLineId: null,
    origin: 'PRODUCT_UPLOAD',
    title: '默认实拍图',
    shotType: 'PRODUCT',
    tags: [],
    description: null,
    tagStatus: 'READY',
    objectKey: 't1/m.jpg',
    thumbKey: 't1/mt.jpg',
    url: '/api/v2/brands/b1/media/m_default/file',
    thumbUrl: '/api/v2/brands/b1/media/m_default/thumb',
    mime: 'image/jpeg',
    bytes: 12000,
    width: 1200,
    height: 800,
    aiPrompt: null,
    aiModel: null,
    usedCount: 0,
    createdAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('StudioMediaPopover writing recommendations and filtering', () => {
  afterEach(() => {
    cleanup();
  });

  it('ranks article-matching photos first with 推荐 badge, isolates other product lines, and filters by shotType/search', async () => {
    const certPhoto = makePhoto({
      id: 'm_cert',
      title: 'ISO9001 资质认证扫描件',
      shotType: 'PROOF',
      tags: ['ISO9001', '认证'],
      productLineId: null,
    });
    const iphonePhoto = makePhoto({
      id: 'm_iphone',
      title: '15.6寸便携屏连iPhone桌面实拍',
      shotType: 'SCENARIO',
      tags: ['iPhone', 'USB-C直连', '无模特'],
      description: '单根USB-C线连接iPhone放在桌面上',
      productLineId: 'pl_monitor',
    });
    const otherLinePhoto = makePhoto({
      id: 'm_other_line',
      title: '扩展坞连iPhone实拍',
      shotType: 'SCENARIO',
      tags: ['iPhone', 'USB-C直连'],
      productLineId: 'pl_hub',
    });

    const onInsertMedia = vi.fn(async () => undefined);

    render(
      <StudioMediaPopover
        brandId="b1"
        market="CN"
        hasArticle
        articleTitle="iPhone 15 一线直连便携屏教程"
        targetPrompt="iPhone 怎么用 USB-C 连便携屏"
        productLineId="pl_monitor"
        mediaItems={[certPhoto, iphonePhoto, otherLinePhoto]}
        mediaLoading={false}
        readOnly={false}
        streaming={false}
        onRefreshMedia={vi.fn(async () => undefined)}
        onInsertMedia={onInsertMedia}
        onAiImageGenerated={vi.fn(async () => undefined)}
      />,
    );

    fireEvent.click(screen.getByTestId('studio-insert-media-btn'));

    // Sibling product line photo is strictly excluded
    expect(screen.queryByTestId('studio-media-item-m_other_line')).toBeNull();

    // iPhone photo ranked first ahead of certPhoto and marked 推荐
    const buttons = screen.getAllByTestId(/^studio-media-item-/);
    expect(buttons.map((el) => el.getAttribute('data-testid'))).toEqual([
      'studio-media-item-m_iphone',
      'studio-media-item-m_cert',
    ]);
    expect(screen.getByTestId('studio-media-rec-m_iphone')).toBeTruthy();

    // Filter by PROOF leaves only certPhoto
    fireEvent.click(screen.getByTestId('studio-media-filter-PROOF'));
    expect(screen.queryByTestId('studio-media-item-m_iphone')).toBeNull();
    expect(screen.getByTestId('studio-media-item-m_cert')).toBeTruthy();

    // Search by tag filters cleanly and clicking inserts photo
    fireEvent.click(screen.getByTestId('studio-media-filter-ALL'));
    fireEvent.change(screen.getByTestId('studio-media-search-input'), {
      target: { value: '无模特' },
    });
    expect(screen.queryByTestId('studio-media-item-m_cert')).toBeNull();
    fireEvent.click(screen.getByTestId('studio-media-item-m_iphone'));
    expect(onInsertMedia).toHaveBeenCalledWith(iphonePhoto);
  });
});
