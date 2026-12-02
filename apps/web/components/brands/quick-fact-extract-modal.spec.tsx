// @vitest-environment jsdom

import type { BrandFactsResponse, ExtractBrandFactsResponse } from '@geomix/shared';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as brandsApi from '../../lib/brands';
import * as freshness from '../../lib/tab-freshness';
import { useWorkspaceStore } from '../../lib/workspace-store';
import { QuickFactExtractModal } from './quick-fact-extract-modal';

vi.mock('../../lib/brands', async () => {
  const actual = await vi.importActual<typeof import('../../lib/brands')>('../../lib/brands');
  return {
    ...actual,
    extractBrandFacts: vi.fn(),
    saveBrandFacts: vi.fn(),
  };
});

const extractMock = vi.mocked(brandsApi.extractBrandFacts);
const saveMock = vi.mocked(brandsApi.saveBrandFacts);

const SAMPLE_EXTRACT_RES: ExtractBrandFactsResponse = {
  sourceType: 'URL_EXTRACT',
  sourceUrl: 'https://astravolt.io/product',
  fileName: null,
  extractedChars: 128,
  facts: [
    { slot: 'PRODUCT_SPECS', title: '产品与参数', content: '额定功率 2000W，满载噪音 28dB' },
    { slot: 'DIFFERENTIATORS', title: '核心卖点', content: '支持 1 小时快充至 80%' },
    { slot: 'CREDENTIALS', title: '资质认证', content: 'UL / CE 双认证' },
    { slot: 'CASE_STUDIES', title: '客户案例', content: '' },
  ],
  fake: true,
};

const SAMPLE_SAVED_RES: BrandFactsResponse = {
  brandId: 'brand_1',
  truthAgreementSignedAt: '2026-11-25T10:00:00.000Z',
  totalChars: 64,
  vectorIndexRequired: false,
  vectorIndexed: false,
  items: [
    {
      id: 'fact_1',
      brandId: 'brand_1',
      productLineId: null,
      slot: 'PRODUCT_SPECS',
      title: '产品与参数',
      content: '额定功率 2000W，满载噪音 28dB',
      sourceType: 'URL_EXTRACT',
      sourceUrl: 'https://astravolt.io/product',
      indexStatus: 'NONE',
      createdAt: '2026-11-25T10:00:00.000Z',
      updatedAt: '2026-11-25T10:00:00.000Z',
    },
  ],
};

describe('QuickFactExtractModal (#385)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    extractMock.mockResolvedValue(SAMPLE_EXTRACT_RES);
    saveMock.mockResolvedValue(SAMPLE_SAVED_RES);
  });

  afterEach(() => {
    cleanup();
  });

  it('prefills domain URL, supports URL extract -> review -> truth check -> save & resume, and triggers skip escape hatch', async () => {
    const onClose = vi.fn();
    const onSkipAndGenerate = vi.fn();
    const onSaved = vi.fn();
    const freshnessSpy = vi.spyOn(freshness, 'invalidateFreshness');
    const markTruthSpy = vi.spyOn(useWorkspaceStore.getState(), 'markBrandTruthSigned');

    render(
      <QuickFactExtractModal
        open
        brandId="brand_1"
        brandName="星曜智储"
        defaultDomain="astravolt.io"
        truthSignedAt={null}
        onClose={onClose}
        onSkipAndGenerate={onSkipAndGenerate}
        onSaved={onSaved}
      />,
    );

    const urlInput = screen.getByLabelText('官网链接') as HTMLInputElement;
    expect(urlInput.value).toBe('https://astravolt.io');

    // Escape hatch works immediately
    fireEvent.click(screen.getByTestId('quick-fact-skip-btn'));
    expect(onSkipAndGenerate).toHaveBeenCalledTimes(1);

    // Run URL extraction
    fireEvent.change(urlInput, { target: { value: 'https://astravolt.io/product' } });
    fireEvent.click(screen.getByTestId('quick-fact-extract-btn'));

    await waitFor(() => {
      expect(extractMock).toHaveBeenCalledWith(
        'brand_1',
        { sourceType: 'URL_EXTRACT', url: 'https://astravolt.io/product' },
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });

    expect(await screen.findByTestId('quick-fact-review-list')).toBeTruthy();
    const specsArea = screen.getByLabelText('核心产品与参数') as HTMLTextAreaElement;
    expect(specsArea.value).toContain('2000W');

    // Attempt save without truth checkbox -> blocked
    fireEvent.click(screen.getByTestId('quick-fact-save-btn'));
    expect(await screen.findByText(/请先勾选品牌事实真实性与合规承诺/)).toBeTruthy();
    expect(saveMock).not.toHaveBeenCalled();

    // Check truth checkbox and submit
    fireEvent.click(screen.getByTestId('quick-fact-truth-checkbox'));
    fireEvent.click(screen.getByTestId('quick-fact-save-btn'));

    await waitFor(() => {
      expect(saveMock).toHaveBeenCalledTimes(1);
    });
    expect(saveMock.mock.calls[0]?.[1]).toEqual(
      expect.objectContaining({
        truthAgreed: true,
        facts: expect.arrayContaining([
          expect.objectContaining({
            slot: 'PRODUCT_SPECS',
            content: '额定功率 2000W，满载噪音 28dB',
            sourceType: 'URL_EXTRACT',
          }),
        ]),
      }),
    );
    expect(onSaved).toHaveBeenCalledWith(SAMPLE_SAVED_RES);
    expect(markTruthSpy).toHaveBeenCalledWith('brand_1', SAMPLE_SAVED_RES.truthAgreementSignedAt);
    expect(freshnessSpy).toHaveBeenCalledWith('brand-facts');
  });

  it('validates MANUAL min length, DOC_UPLOAD extension, and surfaces 429 rate-limit copy', async () => {
    render(
      <QuickFactExtractModal
        open
        brandId="brand_1"
        onClose={vi.fn()}
        onSkipAndGenerate={vi.fn()}
        onSaved={vi.fn()}
      />,
    );

    // Switch to MANUAL paste tab
    fireEvent.click(screen.getByRole('tab', { name: '粘贴资料' }));
    fireEvent.change(screen.getByLabelText('粘贴产品资料'), { target: { value: '太短了' } });
    fireEvent.click(screen.getByTestId('quick-fact-extract-btn'));
    expect(await screen.findByText(/至少粘贴 10 个字/)).toBeTruthy();
    expect(extractMock).not.toHaveBeenCalled();

    // 429 rate-limit error copy
    extractMock.mockRejectedValueOnce(
      Object.assign(new Error('Too Many Requests'), { status: 429 }),
    );
    fireEvent.change(screen.getByLabelText('粘贴产品资料'), {
      target: { value: '这是一段超过十个字的真实产品规格与测试说明资料。' },
    });
    fireEvent.click(screen.getByTestId('quick-fact-extract-btn'));
    expect(await screen.findByText('提炼请求过于频繁，请稍后再试')).toBeTruthy();

    // Switch to DOC_UPLOAD and test invalid extension rejection
    fireEvent.click(screen.getByRole('tab', { name: '上传文档' }));
    const fileInput = screen.getByLabelText('上传品牌资料文档') as HTMLInputElement;
    const badFile = new File(['abc'], 'malware.exe', { type: 'application/octet-stream' });
    fireEvent.change(fileInput, { target: { files: [badFile] } });
    fireEvent.click(screen.getByTestId('quick-fact-extract-btn'));
    expect(await screen.findByText(/仅支持上传 TXT、MD、PDF/)).toBeTruthy();
  });

  it('Tier 5 #2: attaches active productLineId to saved facts and shows target productLineName', async () => {
    extractMock.mockResolvedValueOnce({
      sourceType: 'MANUAL',
      sourceUrl: null,
      fileName: null,
      extractedChars: 24,
      fake: true,
      warnings: [],
      facts: [
        {
          slot: 'PRODUCT_SPECS',
          title: '充电器参数',
          content: '140W GaN 氮化镓四口快充',
        },
      ],
    });
    saveMock.mockResolvedValueOnce({
      brandId: 'brand_1',
      truthAgreementSignedAt: '2026-11-25T10:00:00.000Z',
      totalChars: 20,
      vectorIndexRequired: false,
      vectorIndexed: false,
      items: [
        {
          id: 'fact_charger_1',
          brandId: 'brand_1',
          productLineId: 'pl_charger',
          slot: 'PRODUCT_SPECS',
          title: '充电器参数',
          content: '140W GaN 氮化镓四口快充',
          sourceType: 'MANUAL',
          sourceUrl: null,
          indexStatus: 'NONE',
          createdAt: '2026-11-25T10:00:00.000Z',
          updatedAt: '2026-11-25T10:00:00.000Z',
        },
      ],
    });

    const onSaved = vi.fn();
    render(
      <QuickFactExtractModal
        open={true}
        brandId="brand_1"
        brandName="绿联"
        productLineId="pl_charger"
        productLineName="快充产品线"
        truthSignedAt="2026-11-20T00:00:00.000Z"
        onClose={vi.fn()}
        onSkipAndGenerate={vi.fn()}
        onSaved={onSaved}
      />,
    );

    expect(screen.getByTestId('quick-fact-extract-modal').textContent).toContain('快充产品线');
    fireEvent.click(screen.getByRole('tab', { name: '粘贴资料' }));
    fireEvent.change(screen.getByLabelText('粘贴产品资料'), {
      target: { value: '140W GaN 氮化镓四口快充，支持 PD3.1 协议。' },
    });
    fireEvent.click(screen.getByTestId('quick-fact-extract-btn'));

    const saveBtn = await screen.findByTestId('quick-fact-save-btn');
    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(saveMock).toHaveBeenCalledWith(
        'brand_1',
        expect.objectContaining({
          facts: [
            expect.objectContaining({
              slot: 'PRODUCT_SPECS',
              productLineId: 'pl_charger',
            }),
          ],
          truthAgreed: true,
        }),
        expect.anything(),
      );
    });
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it('forwards market when provided, surfaces GeoIP/language mismatch warning alert, and switches to manual paste on click (#435)', async () => {
    extractMock.mockResolvedValueOnce({
      sourceType: 'URL_EXTRACT',
      sourceUrl: 'https://brand.example.com/sg/product',
      fileName: null,
      extractedChars: 110,
      fake: false,
      redirectedFromUrl: 'https://brand.example.com/cn/product',
      languageMismatch: true,
      emptySlots: ['CREDENTIALS', 'CASE_STUDIES'],
      warnings: [
        '检测到中国官网链接被重定向至海外区域页（https://brand.example.com/sg/product），可能由海外服务器 GeoIP 导致；建议改用「粘贴资料」贴入中文产品页正文。',
      ],
      facts: [
        { slot: 'PRODUCT_SPECS', title: '产品与参数', content: '2000W output, 28dBA quiet fan.' },
        { slot: 'CASE_STUDIES', title: '客户案例', content: '' },
      ],
    });

    render(
      <QuickFactExtractModal
        open
        brandId="brand_1"
        brandName="声界"
        market="CN"
        defaultDomain="brand.example.com"
        truthSignedAt="2026-11-20T00:00:00.000Z"
        onClose={vi.fn()}
        onSkipAndGenerate={vi.fn()}
        onSaved={vi.fn()}
      />,
    );

    const urlInput = screen.getByLabelText('官网链接') as HTMLInputElement;
    fireEvent.change(urlInput, { target: { value: 'https://brand.example.com/cn/product' } });
    fireEvent.click(screen.getByTestId('quick-fact-extract-btn'));

    await waitFor(() => {
      expect(extractMock).toHaveBeenCalledWith(
        'brand_1',
        { sourceType: 'URL_EXTRACT', url: 'https://brand.example.com/cn/product', market: 'CN' },
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });

    const warningAlert = await screen.findByTestId('quick-fact-warning-alert');
    expect(warningAlert.textContent).toContain('重定向');

    // Empty CASE_STUDIES slot was skipped from the review list
    expect(screen.queryByLabelText('真实客户案例与数据')).toBeNull();

    // Clicking 「改用粘贴」 switches to MANUAL mode
    fireEvent.click(screen.getByRole('button', { name: '改用粘贴' }));
    expect(screen.getByLabelText('粘贴产品资料')).toBeTruthy();
  });
});
