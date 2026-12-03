// @vitest-environment jsdom
import {
  analyzeAiTaste,
  type GeoArticleRecord,
  type GeoHumanizeArticleResponse,
} from '@geomix/shared';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StudioEditorCanvas } from './studio-editor-canvas';
import { StudioHumanizeModal } from './studio-humanize-modal';
import { StudioRightPane } from './studio-right-pane';

function makeArticle(overrides: Partial<GeoArticleRecord> = {}): GeoArticleRecord {
  const markdown = [
    '## 实测结论',
    '',
    '在当今数字化浪潮下，QuietNAS Pro 通过深度赋能家庭存储生态闭环，不仅是一款硬件设备，更是家庭数据中枢，实测噪声 28 dB(A)。',
    '',
    '请核对功耗指标 [待补充：满载功耗数值]。',
    '',
    '![产品实拍 /api/media/quietnas](https://cdn.example.com/quietnas.png "全面赋能图注")',
  ].join('\n');

  return {
    id: 'art_humanize_1',
    brandId: 'brand_1',
    brandMarketId: 'bm_1',
    briefId: null,
    batchJobId: null,
    market: 'CN',
    recipe: 'COMPARISON_MATRIX',
    targetFormat: 'CN_DEEP_REVIEW',
    targetLocale: 'zh-CN',
    title: 'QuietNAS Pro 实测指南',
    targetPrompt: '家用静音四盘位 NAS 实测',
    outlineJson: [],
    contentMarkdown: markdown,
    contentHtml: '',
    schemaJsonLd: {},
    llmsTxtSnippet: null,
    geoScore: 88,
    geoScoreDetail: {
      total: 88,
      dimensions: {
        directAnswer: { label: '首段直答', score: 20, maxScore: 20, passed: true },
        structuredExtractable: { label: '结构可提取', score: 20, maxScore: 20, passed: true },
        evidenceDensity: { label: '证据密度', score: 18, maxScore: 20, passed: true },
        brandFactAlignment: { label: '事实对齐', score: 16, maxScore: 20, passed: true },
        fanOutCoverage: { label: '拆解覆盖', score: 14, maxScore: 20, passed: false },
      },
    },
    tags: [],
    status: 'DRAFT',
    model: 'fake-geo',
    tokensIn: 100,
    tokensOut: 200,
    complianceFlags: [],
    createdAt: '2026-11-30T00:00:00.000Z',
    updatedAt: '2026-11-30T00:00:00.000Z',
    ...overrides,
  };
}

describe('Studio AI-Taste & Humanizer UI', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders live naturalness score and tags in StudioRightPane without altering geo-score-value', () => {
    const article = makeArticle();
    const cleanDraft = [
      '## 实测结论',
      '',
      'QuietNAS Pro 在 22℃ 客厅环境下距离 1 米测得待机噪声 28 dB(A)，连续传输 50 GB 视频素材温度稳定在 41℃。',
    ].join('\n');
    const expectedAi = analyzeAiTaste(article.contentMarkdown, { locale: 'zh-CN', market: 'CN' });
    const expectedClean = analyzeAiTaste(cleanDraft, { locale: 'zh-CN', market: 'CN' });

    const { rerender } = render(
      <StudioRightPane
        activeMarket="CN"
        article={article}
        draftMarkdown={article.contentMarkdown}
        brandFacts={[]}
        matchedFactIds={[]}
        readOnly={false}
        onOpenHumanize={vi.fn()}
      />,
    );

    expect(screen.getByTestId('geo-score-value').textContent).toBe('88');
    expect(screen.getByTestId('geo-score-status-badge').textContent).toBe('待补全');
    expect(screen.getByTestId('studio-naturalness-card')).toBeTruthy();
    expect(screen.getByTestId('studio-naturalness-score').textContent).toBe(
      String(expectedAi.naturalness),
    );
    expect(screen.getByTestId('studio-right-humanize-btn')).toBeTruthy();

    rerender(
      <StudioRightPane
        activeMarket="GLOBAL"
        article={{ ...article, market: 'GLOBAL', targetLocale: 'en-US' }}
        draftMarkdown={cleanDraft}
        brandFacts={[]}
        matchedFactIds={[]}
        readOnly={false}
        onOpenHumanize={vi.fn()}
      />,
    );

    expect(screen.getByTestId('geo-score-value').textContent).toBe('88');
    expect(screen.getByTestId('geo-score-status-badge').textContent).toBe('就绪');
    expect(document.body.textContent).toContain('海外合规');
    expect(document.body.textContent).not.toContain('FTC 客观轨');
    expect(screen.getByTestId('studio-naturalness-score').textContent).toBe(
      String(expectedClean.naturalness),
    );
    expect(Number(screen.getByTestId('studio-naturalness-score').textContent)).toBeGreaterThan(
      expectedAi.naturalness,
    );
  });

  it('toggles preview AI-smell highlights safely and triggers HUMANIZE section rewrite on click', async () => {
    const article = makeArticle();
    const report = analyzeAiTaste(article.contentMarkdown, { locale: 'zh-CN', market: 'CN' });
    expect(report.hits.length).toBeGreaterThan(0);

    const onRewriteSection = vi.fn().mockResolvedValue({
      rewrittenText: 'QuietNAS Pro 实测待机噪声 28 dB(A)，可直接放在客厅电视柜。',
    });

    render(
      <StudioEditorCanvas
        article={article}
        streaming={false}
        streamMarkdown=""
        draftTitle={article.title}
        draftMarkdown={article.contentMarkdown}
        dirty={false}
        saving={false}
        onDraftTitleChange={vi.fn()}
        onDraftMarkdownChange={vi.fn()}
        onSaveArticle={vi.fn().mockResolvedValue(undefined)}
        onBackfillMissingFact={vi.fn().mockResolvedValue(undefined)}
        onRewriteSection={onRewriteSection}
        onApplyRewrittenText={vi.fn().mockResolvedValue(true)}
        aiTasteReport={report}
        onOpenHumanize={vi.fn()}
        readOnly={false}
      />,
    );

    const toggleBtn = screen.getByTestId('studio-ai-taste-toggle-btn');
    expect(toggleBtn.getAttribute('aria-pressed')).toBe('false');
    expect(document.querySelectorAll('.gm-studio-ai-smell-mark').length).toBe(0);

    fireEvent.click(toggleBtn);
    expect(toggleBtn.getAttribute('aria-pressed')).toBe('true');

    const marks = document.querySelectorAll<HTMLElement>('.gm-studio-ai-smell-mark');
    expect(marks.length).toBeGreaterThan(0);

    // Ensure [TBD] inline pill & image tag remain intact and uncorrupted
    const previewBody = screen.getByTestId('studio-preview-body');
    const tbdEl = previewBody.querySelector<HTMLElement>('.gm-studio-tbd-inline');
    expect(tbdEl).toBeTruthy();
    expect(tbdEl?.querySelector('.gm-studio-ai-smell-mark')).toBeNull();
    const imgEl = previewBody.querySelector<HTMLImageElement>('img');
    expect(imgEl?.getAttribute('src')).toBe('https://cdn.example.com/quietnas.png');

    fireEvent.click(marks[0]!);
    await waitFor(() => {
      expect(onRewriteSection).toHaveBeenCalledTimes(1);
      expect(onRewriteSection.mock.calls[0]?.[1]).toBe('HUMANIZE');
      expect(onRewriteSection.mock.calls[0]?.[0]).toContain('QuietNAS Pro');
    });

    expect(await screen.findByTestId('studio-rewrite-preview')).toBeTruthy();
  });

  it('renders StudioHumanizeModal diff, free CostChip, Fact-Lock status, preset rerun, error & apply', async () => {
    const beforeMd = [
      '## 实测结论',
      '',
      '在当今数字化浪潮下，QuietNAS Pro 通过深度赋能家庭存储生态闭环，实测噪声 28 dB(A)。',
    ].join('\n');
    const afterMd = [
      '## 实测结论',
      '',
      'QuietNAS Pro 连续工作 4 小时实测噪声 28 dB(A)，夜里放在书房也不容易察觉。',
    ].join('\n');

    const result: GeoHumanizeArticleResponse = {
      markdown: afterMd,
      preset: 'REVIEWER',
      before: analyzeAiTaste(beforeMd, { locale: 'zh-CN', market: 'CN' }),
      after: analyzeAiTaste(afterMd, { locale: 'zh-CN', market: 'CN' }),
      factCheck: {
        passed: true,
        droppedSpecs: [],
        inventedSpecs: [],
        droppedSlots: [],
        droppedImages: [],
        droppedEntities: [],
        tableCountChanged: false,
      },
      revertedBlocks: [],
      geoScoreProtected: false,
      complianceFlags: [],
      model: 'fake-geo',
      tokensIn: 120,
      tokensOut: 140,
    };

    const onPresetChange = vi.fn();
    const onRerun = vi.fn();
    const onApply = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();

    const { rerender } = render(
      <StudioHumanizeModal
        open
        preset="REVIEWER"
        originalMarkdown={beforeMd}
        loading={false}
        applying={false}
        result={result}
        error={null}
        readOnly={false}
        onPresetChange={onPresetChange}
        onRerun={onRerun}
        onApply={onApply}
        onClose={onClose}
      />,
    );

    expect(screen.getByTestId('studio-humanize-modal')).toBeTruthy();
    expect(screen.getByText('免费')).toBeTruthy();
    expect(screen.getByTestId('studio-humanize-fact-badge').textContent).toBe('事实守恒');
    expect(screen.getByTestId('studio-humanize-delta').textContent).toContain(
      `${result.before.naturalness} → ${result.after.naturalness}`,
    );
    expect(screen.getByTestId('studio-humanize-diff-list')).toBeTruthy();

    fireEvent.click(screen.getByText('社区'));
    expect(onPresetChange).toHaveBeenCalledWith('COMMUNITY');

    fireEvent.click(screen.getByTestId('studio-humanize-rerun-btn'));
    expect(onRerun).toHaveBeenCalledWith('REVIEWER');

    fireEvent.click(screen.getByTestId('studio-humanize-apply-btn'));
    await waitFor(() => {
      expect(onApply).toHaveBeenCalledWith(afterMd);
    });

    // Verify error + partial revert display
    rerender(
      <StudioHumanizeModal
        open
        preset="REVIEWER"
        originalMarkdown={beforeMd}
        loading={false}
        applying={false}
        result={{ ...result, revertedBlocks: [1], geoScoreProtected: true }}
        error="操作过于频繁，请 60 秒后再试"
        readOnly={false}
        onPresetChange={onPresetChange}
        onRerun={onRerun}
        onApply={onApply}
        onClose={onClose}
      />,
    );

    expect(screen.getByTestId('studio-humanize-error')).toBeTruthy();
    expect(screen.getByTestId('studio-humanize-fact-badge').textContent).toBe('部分回退');
    expect(screen.getByText('结构保护')).toBeTruthy();
  });
});
