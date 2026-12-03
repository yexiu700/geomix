'use client';

import { Button, Modal, Space, Tag } from 'antd';
import type { JSX } from 'react';
import { CostChip } from '../ui';
import type { SelectableTargetOption } from './studio-distribution-helpers';

export interface DistributionPointsConfirmModalProps {
  open: boolean;
  generating: boolean;
  readOnly: boolean;
  selectedTargets: readonly SelectableTargetOption[];
  unitPrice: number;
  totalEstimatedPoints: number;
  walletAvailable?: number | null;
  onCancel: () => void;
  onConfirm: () => void;
}

export function DistributionPointsConfirmModal({
  open,
  generating,
  readOnly,
  selectedTargets,
  unitPrice,
  totalEstimatedPoints,
  walletAvailable,
  onCancel,
  onConfirm,
}: DistributionPointsConfirmModalProps): JSX.Element {
  return (
    <Modal
      open={open}
      title="生成变体"
      width="min(520px, calc(100vw - 32px))"
      destroyOnHidden
      keyboard={!generating}
      maskClosable={!generating}
      onCancel={onCancel}
      footer={
        <Space wrap>
          <Button autoInsertSpace={false} disabled={generating} onClick={onCancel}>
            取消
          </Button>
          <CostChip points={totalEstimatedPoints} />
          <Button
            type="primary"
            data-testid="distribution-points-confirm-submit-btn"
            loading={generating}
            disabled={readOnly || selectedTargets.length === 0}
            onClick={onConfirm}
          >
            确认生成
          </Button>
        </Space>
      }
    >
      <div data-testid="distribution-points-confirm-modal" className="gm-dist-confirm-modal">
        <div className="gm-dist-confirm-summary">
          即将为当前成稿并行生成 <strong className="gm-num">{selectedTargets.length}</strong>{' '}
          个目标渠道的专属变体：
        </div>

        <div className="gm-dist-row gm-dist-row--tight gm-dist-min0">
          {selectedTargets.map((opt) => (
            <Tag key={opt.key} className="gm-studio-tag-wrap">
              {opt.channelLabel}
            </Tag>
          ))}
        </div>

        <div className="gm-dist-confirm-box">
          {unitPrice === 0 ? (
            <div className="gm-dist-confirm-free">限时免费（0 积分，不扣减点数）</div>
          ) : (
            <div>
              预计消耗：
              <strong className="gm-num gm-dist-text-phosphor">
                {selectedTargets.length} × {unitPrice} = {totalEstimatedPoints} 点
              </strong>
              （单价 <span className="gm-num">{unitPrice}</span> 点/渠道，生成失败自动退还对应点数）
            </div>
          )}

          {typeof walletAvailable === 'number' ? (
            <div className="gm-dist-check-label">
              当前可用余额：
              {walletAvailable > 0 ? (
                <strong className="gm-num">{walletAvailable} 点</strong>
              ) : (
                <strong className="gm-num">0 积分</strong>
              )}
            </div>
          ) : null}
        </div>
      </div>
    </Modal>
  );
}
