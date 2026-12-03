'use client';

import {
  UX_GLOSSARY_TOOLTIPS,
  UX_TERMS,
  type DistributionPreflightResult,
  type PreflightItemCode,
} from '@geomix/shared';
import { Button, Checkbox } from 'antd';
import type { JSX } from 'react';
import { SignalPill } from '../geo/primitives';
import { Explain, StatusBadge } from '../ui';
import type { DistributionPrimaryStage } from './studio-distribution-helpers';

export interface DistributionPreflightCardProps {
  preflight: DistributionPreflightResult | null;
  preflightLoading: boolean;
  ackWarnings: boolean;
  primaryStage: DistributionPrimaryStage;
  onAckWarningsChange: (checked: boolean) => void;
  onRerunPreflight: () => void;
  onReturnToEditor: (code?: PreflightItemCode, locateTerm?: string) => void;
}

export function DistributionPreflightCard({
  preflight,
  preflightLoading,
  ackWarnings,
  primaryStage,
  onAckWarningsChange,
  onRerunPreflight,
  onReturnToEditor,
}: DistributionPreflightCardProps): JSX.Element {
  return (
    <div data-testid="distribution-preflight-card" className="gm-dist-section-card">
      <div className="gm-dist-row gm-dist-row--between">
        <div className="gm-dist-row">
          <span className="gm-dist-card-title">{`Step 1 · ${UX_TERMS.publishCheck}`}</span>
          <Explain text={UX_GLOSSARY_TOOLTIPS.publishCheck} label="发布校验说明" />
          {preflight ? (
            preflight.ok ? (
              preflight.warnings.length > 0 ? (
                <SignalPill tone="warning">有待优化提示</SignalPill>
              ) : (
                <SignalPill tone="cited">门禁校验通过</SignalPill>
              )
            ) : (
              <SignalPill tone="danger">存在硬拦截项</SignalPill>
            )
          ) : null}
        </div>
        <Button
          size="small"
          loading={preflightLoading}
          className="gm-dist-nowrap"
          onClick={onRerunPreflight}
        >
          重新体检
        </Button>
      </div>

      {preflight && preflight.blockers.length > 0 ? (
        <div data-testid="distribution-preflight-blockers" className="gm-dist-preflight-blockers">
          {preflight.blockers.map((blocker) => (
            <div key={blocker.code} className="gm-dist-min0">
              <div className="gm-dist-preflight-blocker-msg">{blocker.message}</div>
              {blocker.details && blocker.details.length > 0 ? (
                <div className="gm-dist-details-row">
                  {blocker.details.map((detail) => (
                    <StatusBadge key={detail} tone="danger" className="gm-studio-tag-wrap">
                      {detail}
                    </StatusBadge>
                  ))}
                </div>
              ) : null}
            </div>
          ))}

          <div className="gm-dist-preflight-actions">
            <Button
              size="small"
              type={primaryStage === 'preflight' ? 'primary' : 'default'}
              danger
              data-testid="distribution-back-to-editor-btn"
              className="gm-dist-nowrap"
              onClick={() => {
                const first = preflight.blockers[0];
                const term = first?.matches?.[0]?.matchedText;
                if (term) onReturnToEditor(first?.code, term);
                else onReturnToEditor(first?.code);
              }}
            >
              去补填
            </Button>
            <Checkbox
              data-testid="distribution-ack-warnings-checkbox"
              checked={ackWarnings}
              onChange={(e) => onAckWarningsChange(e.target.checked)}
            >
              <span className="gm-dist-check-label">我已确认风险，仍要强制继续推送</span>
            </Checkbox>
          </div>
        </div>
      ) : null}

      {preflight && preflight.warnings.length > 0 ? (
        <div data-testid="distribution-preflight-warnings" className="gm-dist-preflight-warnings">
          {preflight.warnings.map((w) => (
            <div key={w.code} className="gm-dist-min0">
              <div className="gm-dist-row gm-dist-row--between">
                <div className="gm-dist-preflight-warning-msg">• {w.message}</div>
                {w.code === 'GLOBAL_CLAIM_WARNING' || w.code === 'CN_AD_LAW_WARNING' ? (
                  <Button
                    size="small"
                    data-testid="distribution-warning-locate-btn"
                    className="gm-dist-nowrap"
                    onClick={() =>
                      onReturnToEditor(w.code, w.matches?.[0]?.matchedText ?? w.details?.[0])
                    }
                  >
                    去修改
                  </Button>
                ) : null}
              </div>
              {w.details && w.details.length > 0 ? (
                <div className="gm-dist-details-row">
                  {w.details.map((detail) => (
                    <StatusBadge key={detail} tone="warning" className="gm-studio-tag-wrap">
                      {detail}
                    </StatusBadge>
                  ))}
                </div>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}

      {preflight && preflight.ok && preflight.warnings.length === 0 ? (
        <div className="gm-dist-check-label">
          未发现缺失事实占位符、跨市场语言泄露或严重合规风险，可直接生成变体并推送。
        </div>
      ) : null}
    </div>
  );
}
