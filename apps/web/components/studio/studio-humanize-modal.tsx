'use client';

import {
  HUMANIZE_PRESETS,
  type GeoHumanizeArticleResponse,
  type HumanizePreset,
} from '@geomix/shared';
import { Alert, Button, Modal, Segmented, Skeleton } from 'antd';
import type { JSX } from 'react';
import { useMemo } from 'react';
import { HUMANIZE_PRESET_SHORT } from '../../lib/short-labels';
import { CostChip, Explain, StatusBadge } from '../ui';

export type StudioHumanizeModalProps = {
  open: boolean;
  preset: HumanizePreset;
  originalMarkdown: string;
  loading: boolean;
  applying: boolean;
  result: GeoHumanizeArticleResponse | null;
  error: string | null;
  readOnly: boolean;
  onPresetChange: (preset: HumanizePreset) => void;
  onRerun: (preset: HumanizePreset) => void;
  onApply: (markdown: string) => Promise<void>;
  onClose: () => void;
};

export type HumanizeParagraphDiff = {
  index: number;
  before: string;
  after: string;
};

export function computeChangedParagraphDiffs(
  beforeMarkdown: string,
  afterMarkdown: string,
): HumanizeParagraphDiff[] {
  const splitBlocks = (md: string): string[] =>
    md
      .replace(/\r\n?/g, '\n')
      .split(/\n{2,}/)
      .map((block) => block.trim())
      .filter((block) => block.length > 0);

  const beforeBlocks = splitBlocks(beforeMarkdown);
  const afterBlocks = splitBlocks(afterMarkdown);
  const maxLen = Math.max(beforeBlocks.length, afterBlocks.length);
  const diffs: HumanizeParagraphDiff[] = [];

  for (let i = 0; i < maxLen; i += 1) {
    const before = beforeBlocks[i] ?? '';
    const after = afterBlocks[i] ?? '';
    if (before !== after) {
      diffs.push({ index: i + 1, before, after });
    }
  }
  return diffs;
}

export function StudioHumanizeModal({
  open,
  preset,
  originalMarkdown,
  loading,
  applying,
  result,
  error,
  readOnly,
  onPresetChange,
  onRerun,
  onApply,
  onClose,
}: StudioHumanizeModalProps): JSX.Element {
  const diffs = useMemo(
    () => (result ? computeChangedParagraphDiffs(originalMarkdown, result.markdown) : []),
    [originalMarkdown, result],
  );

  const naturalnessDelta = result ? result.after.naturalness - result.before.naturalness : 0;

  const factLockStatus = result
    ? result.revertedBlocks.length > 0
      ? {
          tone: 'warning' as const,
          label: '部分回退',
          explain: `有 ${result.revertedBlocks.length} 个片段未通过锁定还原校验，已自动保留原文；数值、表格与图片链接未丢失。`,
        }
      : result.factCheck.passed
        ? {
            tone: 'success' as const,
            label: '事实守恒',
            explain: '所有数字规格、待补充槽位、Markdown 表格、图片路径及品牌实体均已完整保留。',
          }
        : {
            tone: 'warning' as const,
            label: '需核对',
            explain: '检测到实体或规格格式微调，建议应用前对比下方变更片段。',
          }
    : null;

  return (
    <Modal
      open={open}
      onCancel={onClose}
      width={780}
      destroyOnHidden
      title="去AI味"
      data-testid="studio-humanize-modal"
      footer={
        <div className="gm-studio-row gm-studio-row--end">
          <Button autoInsertSpace={false} disabled={applying} onClick={onClose}>
            取消
          </Button>
          <Button
            type="primary"
            autoInsertSpace={false}
            loading={applying}
            disabled={readOnly || loading || !result}
            data-testid="studio-humanize-apply-btn"
            onClick={() => {
              if (result) {
                void onApply(result.markdown);
              }
            }}
          >
            应用
          </Button>
        </div>
      }
    >
      <div className="gm-studio-stack gm-studio-stack--md">
        <div className="gm-studio-humanize-toolbar">
          <div className="gm-studio-row gm-studio-row--wrap">
            <Segmented
              size="small"
              value={preset}
              disabled={loading || applying}
              onChange={(val) => onPresetChange(val as HumanizePreset)}
              options={HUMANIZE_PRESETS.map((item) => ({
                label: HUMANIZE_PRESET_SHORT[item],
                value: item,
              }))}
            />
            <Button
              size="small"
              type="default"
              autoInsertSpace={false}
              loading={loading}
              disabled={readOnly || applying}
              data-testid="studio-humanize-rerun-btn"
              onClick={() => onRerun(preset)}
            >
              重新润色
            </Button>
          </div>
          <div className="gm-studio-explain-row">
            <CostChip points={0} />
            <Explain text="全文去AI味完全免费（默认 10 分钟 6 次），分块锁定保护数值、表格、图片与待补槽位" />
          </div>
        </div>

        {error ? (
          <Alert
            type="error"
            showIcon
            data-testid="studio-humanize-error"
            message="润色失败"
            description={<div className="gm-studio-text-secondary">{error}</div>}
          />
        ) : null}

        {loading && !result ? (
          <Skeleton active paragraph={{ rows: 5 }} />
        ) : result ? (
          <>
            <div className="gm-studio-humanize-summary">
              <div className="gm-studio-explain-row" data-testid="studio-humanize-delta">
                <span className="gm-studio-section-label">自然度</span>
                <span className="gm-num">
                  {result.before.naturalness} → {result.after.naturalness}
                </span>
                {naturalnessDelta !== 0 ? (
                  <StatusBadge tone={naturalnessDelta > 0 ? 'success' : 'neutral'}>
                    {naturalnessDelta > 0 ? `+${naturalnessDelta}` : String(naturalnessDelta)}
                  </StatusBadge>
                ) : null}
              </div>

              <div className="gm-studio-explain-row gm-studio-row--wrap">
                {factLockStatus ? (
                  <span className="gm-studio-explain-row">
                    <StatusBadge
                      tone={factLockStatus.tone}
                      data-testid="studio-humanize-fact-badge"
                    >
                      {factLockStatus.label}
                    </StatusBadge>
                    <Explain text={factLockStatus.explain} />
                  </span>
                ) : null}
                {result.geoScoreProtected ? (
                  <span className="gm-studio-explain-row">
                    <StatusBadge tone="active">结构保护</StatusBadge>
                    <Explain text="已跳过会降低 GEO 首段直答或结构可提取性的片段" />
                  </span>
                ) : null}
              </div>
            </div>

            {diffs.length === 0 ? (
              <div className="gm-studio-humanize-empty" data-testid="studio-humanize-empty">
                <span className="gm-studio-explain-row">
                  <span>已很自然</span>
                  <Explain text="当前稿件未检测到需要改写的明显 AI 套话" />
                </span>
              </div>
            ) : (
              <div className="gm-studio-humanize-diff-list" data-testid="studio-humanize-diff-list">
                {diffs.map((item) => (
                  <div key={item.index} className="gm-studio-humanize-diff-card">
                    <div className="gm-studio-item-meta gm-num">#{item.index}</div>
                    <div className="gm-studio-humanize-diff-before">{item.before}</div>
                    <div className="gm-studio-humanize-diff-after">{item.after}</div>
                  </div>
                ))}
              </div>
            )}
          </>
        ) : null}
      </div>
    </Modal>
  );
}
