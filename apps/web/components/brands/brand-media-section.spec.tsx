// @vitest-environment jsdom
import type { BrandMediaAssetRecord, BrandProductLineDto, BrandRecord } from '@geomix/shared';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as brandsApi from '../../lib/brands';
import { BrandMediaSection } from './brand-media-section';

const notifySuccess = vi.fn();
const notifyError = vi.fn();
const notifyWarning = vi.fn();
const confirmMock = vi.fn();

vi.mock('../crud/ux-feedback', () => ({
  useUxFeedback: () => ({
    notifySuccess,
    notifyError,
    notifyWarning,
    confirm: confirmMock,
  }),
}));

const BRAND: BrandRecord = {
  id: 'b_monitor',
  name: 'AirView',
  category: '便携显示器',
  truthAgreementSignedAt: null,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  markets: [],
};

const PRODUCT_LINES: BrandProductLineDto[] = [
  {
    id: 'pl_156',
    brandId: 'b_monitor',
    name: 'AirView 15.6',
    localNamesJson: {},
    category: '便携显示器',
    localCategoriesJson: {},
    seedPromptsJson: {},
    competitorsJson: {},
    sortOrder: 0,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  },
];

function makeAsset(overrides: Partial<BrandMediaAssetRecord> = {}): BrandMediaAssetRecord {
  return {
    id: 'm_1',
    brandId: 'b_monitor',
    productLineId: 'pl_156',
    origin: 'PRODUCT_UPLOAD',
    title: '15.6寸便携屏连iPhone桌面实拍',
    shotType: 'SCENARIO',
    tags: ['iPhone', 'USB-C直连', '无模特'],
    description: '桌面单线连接iPhone实拍',
    tagStatus: 'READY',
    objectKey: 't1/m_1.jpg',
    thumbKey: 't1/m_1_t.jpg',
    url: '/api/v2/brands/b_monitor/media/m_1/file',
    thumbUrl: '/api/v2/brands/b_monitor/media/m_1/thumb',
    mime: 'image/jpeg',
    bytes: 42000,
    width: 1280,
    height: 720,
    aiPrompt: null,
    aiModel: null,
    usedCount: 1,
    createdAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('BrandMediaSection tagging UI', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('filters by shotType and search query, saves tags/shotType/description inline, and triggers single/batch auto-tag', async () => {
    const scenarioAsset = makeAsset({ id: 'm_scene', shotType: 'SCENARIO' });
    const untaggedAsset = makeAsset({
      id: 'm_raw',
      title: 'IMG_4821',
      shotType: null,
      tags: [],
      description: null,
      tagStatus: 'NONE',
      productLineId: null,
    });

    const onMediaChanged = vi.fn();
    const updateSpy = vi.spyOn(brandsApi, 'updateBrandMediaAlt').mockResolvedValue({
      ...scenarioAsset,
      shotType: 'DETAIL',
      tags: ['USB-C', '双接口'],
      description: '机身侧面双全功能接口特写',
    });
    const retagSpy = vi.spyOn(brandsApi, 'autoTagBrandMedia').mockResolvedValue({
      ...untaggedAsset,
      title: 'AirView 接口特写',
      shotType: 'DETAIL',
      tags: ['USB-C', '便携屏'],
      tagStatus: 'READY',
    });
    const batchSpy = vi.spyOn(brandsApi, 'autoTagBrandMediaBatch').mockResolvedValue({
      queued: 0,
      tagged: 1,
      failed: 0,
      items: [{ id: 'm_raw', tagStatus: 'READY' }],
    });
    const listSpy = vi.spyOn(brandsApi, 'listBrandMedia').mockResolvedValue({
      items: [scenarioAsset, { ...untaggedAsset, tagStatus: 'READY', shotType: 'PRODUCT' }],
      storage: { used: '84000', limit: '104857600', usedText: '82 KB', limitText: '100 MB' },
    });

    render(
      <BrandMediaSection
        brand={BRAND}
        productLines={PRODUCT_LINES}
        items={[scenarioAsset, untaggedAsset]}
        storage={{ used: '84000', limit: '104857600', usedText: '82 KB', limitText: '100 MB' }}
        loading={false}
        error={null}
        readOnly={false}
        onRetry={vi.fn()}
        onMediaChanged={onMediaChanged}
      />,
    );

    // Filter by SCENARIO hides untagged asset
    fireEvent.click(screen.getByTestId('brand-media-filter-SCENARIO'));
    expect(screen.getByTestId('brand-media-card-m_scene')).toBeTruthy();
    expect(screen.queryByTestId('brand-media-card-m_raw')).toBeNull();

    // Reset filter and search by tag
    fireEvent.click(screen.getByTestId('brand-media-filter-ALL'));
    fireEvent.change(screen.getByTestId('brand-media-search-input'), {
      target: { value: 'USB-C' },
    });
    expect(screen.getByTestId('brand-media-card-m_scene')).toBeTruthy();
    expect(screen.queryByTestId('brand-media-card-m_raw')).toBeNull();

    // Clear search -> edit scenarioAsset tags/shotType/description inline
    fireEvent.change(screen.getByTestId('brand-media-search-input'), { target: { value: '' } });
    fireEvent.click(screen.getAllByRole('button', { name: '编辑说明' })[0]!);
    fireEvent.change(screen.getByTestId('brand-media-shot-select-m_scene'), {
      target: { value: 'DETAIL' },
    });
    fireEvent.change(screen.getByTestId('brand-media-tags-input-m_scene'), {
      target: { value: 'USB-C，双接口' },
    });
    fireEvent.change(screen.getByTestId('brand-media-desc-input-m_scene'), {
      target: { value: '机身侧面双全功能接口特写' },
    });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith(
        'b_monitor',
        'm_scene',
        {
          shotType: 'DETAIL',
          tags: ['USB-C', '双接口'],
          description: '机身侧面双全功能接口特写',
        },
        expect.anything(),
      );
    });

    // Single re-tag inside inline editor
    fireEvent.click(screen.getAllByRole('button', { name: '编辑说明' })[1]!);
    fireEvent.click(screen.getByTestId('brand-media-retag-btn-m_raw'));
    await waitFor(() => {
      expect(retagSpy).toHaveBeenCalledWith('b_monitor', 'm_raw', expect.anything());
    });

    // Batch re-tag button triggers batch auto-tag and refreshes list
    fireEvent.click(screen.getByTestId('brand-media-batch-tag-btn'));
    await waitFor(() => {
      expect(batchSpy).toHaveBeenCalledWith('b_monitor', { onlyUntagged: true }, expect.anything());
      expect(listSpy).toHaveBeenCalledWith('b_monitor', expect.anything());
    });
  });
});
