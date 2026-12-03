'use client';

import {
  SUPPORTED_LOCALES,
  UX_GLOSSARY_TOOLTIPS,
  UX_TERMS,
  type GeoMarket,
  type SupportedLocale,
} from '@geomix/shared';
import { Button, Checkbox, Progress, Select, Tag } from 'antd';
import type { JSX, ReactNode } from 'react';
import type { GeoVariantJobDto } from '../../lib/distribution';
import { SignalPill } from '../geo/primitives';
import { Explain, StatusBadge } from '../ui';
import type {
  DistributionPrimaryStage,
  SelectableTargetOption,
} from './studio-distribution-helpers';

export interface DistributionChannelSelectorProps {
  brandId: string | null;
  brandMarketId: string | null;
  market: GeoMarket;
  readOnly: boolean;
  primaryStage: DistributionPrimaryStage;
  targetOptions: readonly SelectableTargetOption[];
  selectedTargetKeys: readonly string[];
  selectedTargetsCount: number;
  disabledConnectionsCount: number;
  showVariantLocaleSelector: boolean;
  effectiveSupportedLocales: readonly SupportedLocale[];
  variantTargetLocale?: SupportedLocale;
  generating: boolean;
  isVariantJobRunning: boolean;
  activeVariantJob: GeoVariantJobDto | null;
  hasPairedExtension: boolean;
  showUnpairedL2: boolean;
  onToggleTargetKey: (key: string) => void;
  onVariantTargetLocaleChange: (locale: SupportedLocale) => void;
  onOpenPointsConfirm: () => void;
  onDismissVariantJob: () => void;
  onOpenInlineBindModal: () => void;
  onExpandUnpairedL2: () => void;
  onClose: () => void;
  onNavigateBrands?: () => void;
  onNavigateExtensionPairing?: () => void;
}

function DistributionTargetCard({
  opt,
  testId,
  selected,
  readOnly,
  onToggle,
  children,
}: {
  opt: SelectableTargetOption;
  testId: string;
  selected: boolean;
  readOnly: boolean;
  onToggle: (key: string) => void;
  children: ReactNode;
}): JSX.Element {
  return (
    <div
      role="presentation"
      data-testid={testId}
      onClick={() => {
        if (!readOnly) onToggle(opt.key);
      }}
      className={`gm-dist-target-card${selected ? ' gm-dist-target-card--selected' : ''}${readOnly ? ' gm-dist-target-card--readonly' : ''}`}
    >
      <span className="gm-dist-target-check" onClick={(e) => e.stopPropagation()}>
        <Checkbox
          checked={selected}
          disabled={readOnly}
          aria-label={opt.channelLabel}
          onChange={() => onToggle(opt.key)}
        />
      </span>
      <div className="gm-dist-target-content">{children}</div>
    </div>
  );
}

export function DistributionChannelSelector({
  brandId,
  brandMarketId,
  market,
  readOnly,
  primaryStage,
  targetOptions,
  selectedTargetKeys,
  selectedTargetsCount,
  disabledConnectionsCount,
  showVariantLocaleSelector,
  effectiveSupportedLocales,
  variantTargetLocale,
  generating,
  isVariantJobRunning,
  activeVariantJob,
  hasPairedExtension,
  showUnpairedL2,
  onToggleTargetKey,
  onVariantTargetLocaleChange,
  onOpenPointsConfirm,
  onDismissVariantJob,
  onOpenInlineBindModal,
  onExpandUnpairedL2,
  onClose,
  onNavigateBrands,
  onNavigateExtensionPairing,
}: DistributionChannelSelectorProps): JSX.Element {
  const l1Options = targetOptions.filter((o) => o.group === 'L1');
  const l2ExtensionOptions = targetOptions.filter((o) => o.group === 'L2_EXTENSION');
  const communityOptions = targetOptions.filter((o) => o.group === 'L3_COMMUNITY');
  const prOptions = targetOptions.filter((o) => o.group === 'L3_PR');

  return (
    <div className="gm-dist-section-card gm-dist-section-card--spacious">
      <div className="gm-dist-row gm-dist-row--between">
        <div className="gm-dist-row">
          <span className="gm-dist-card-title">选择渠道</span>
          <Explain text="勾选目标自有站点、社区辅发或 PR 协作包，并行改写为 1 → N 渠道专属变体。" />
        </div>
        <div className="gm-dist-row">
          {selectedTargetsCount > 0 ? (
            <span className="gm-studio-count-pill gm-num">{selectedTargetsCount}</span>
          ) : null}
          <Button
            type={primaryStage === 'generate' ? 'primary' : 'default'}
            data-testid="distribution-generate-variants-btn"
            loading={generating || isVariantJobRunning}
            disabled={selectedTargetsCount === 0 || readOnly || generating || isVariantJobRunning}
            className="gm-dist-nowrap"
            onClick={onOpenPointsConfirm}
          >
            {isVariantJobRunning ? '生成中…' : '生成变体'}
          </Button>
        </div>
      </div>

      {showVariantLocaleSelector ? (
        <div className="gm-dist-locale-bar">
          <span className="gm-dist-locale-label">变体目标语种：</span>
          <Select<SupportedLocale>
            size="small"
            aria-label="变体目标语种"
            data-testid="distribution-target-locale-select"
            className="gm-dist-locale-select"
            disabled={readOnly || generating || isVariantJobRunning}
            value={variantTargetLocale}
            options={effectiveSupportedLocales.map((code) => {
              const meta = SUPPORTED_LOCALES[code];
              return {
                value: code,
                label: `${meta.labelZh} (${code}) · ${meta.nativeLabel}`,
              };
            })}
            onChange={onVariantTargetLocaleChange}
          />
        </div>
      ) : null}

      {/* Async Variant Generation Progress Card (#363) */}
      {activeVariantJob ? (
        <div
          data-testid="distribution-variant-job-progress"
          className={`gm-dist-job-card${
            activeVariantJob.status === 'FAILED'
              ? ' gm-dist-job-card--failed'
              : activeVariantJob.status === 'PARTIAL'
                ? ' gm-dist-job-card--partial'
                : ''
          }`}
        >
          <div className="gm-dist-row gm-dist-row--between">
            <div className="gm-dist-row">
              <SignalPill
                tone={
                  activeVariantJob.status === 'COMPLETED'
                    ? 'cited'
                    : activeVariantJob.status === 'FAILED'
                      ? 'danger'
                      : activeVariantJob.status === 'PARTIAL'
                        ? 'warning'
                        : 'info'
                }
              >
                {activeVariantJob.status === 'QUEUED'
                  ? '任务排队中'
                  : activeVariantJob.status === 'RUNNING'
                    ? '后台并行生成中'
                    : activeVariantJob.status === 'COMPLETED'
                      ? '渠道变体已全部生成'
                      : activeVariantJob.status === 'PARTIAL'
                        ? '部分渠道生成完成'
                        : '渠道变体生成失败'}
              </SignalPill>
              <span className="gm-dist-check-label">
                成功{' '}
                <strong className="gm-num gm-dist-text-primary">
                  {activeVariantJob.doneCount}
                </strong>{' '}
                / <span className="gm-num">{activeVariantJob.total}</span> 个渠道
                {activeVariantJob.failCount > 0 ? (
                  <>
                    {' '}
                    · 失败{' '}
                    <strong className="gm-num gm-dist-text-danger">
                      {activeVariantJob.failCount}
                    </strong>{' '}
                    个
                  </>
                ) : null}
                {activeVariantJob.refundedPoints > 0 ? (
                  <>
                    {' '}
                    · 已自动退还{' '}
                    <strong className="gm-num gm-dist-text-success">
                      {activeVariantJob.refundedPoints}
                    </strong>{' '}
                    点
                  </>
                ) : null}
              </span>
            </div>
            {!isVariantJobRunning ? (
              <Button
                size="small"
                type="text"
                autoInsertSpace={false}
                className="gm-dist-nowrap"
                onClick={onDismissVariantJob}
              >
                收起
              </Button>
            ) : null}
          </div>

          <Progress
            size="small"
            percent={
              activeVariantJob.total > 0
                ? Math.min(
                    100,
                    Math.round(
                      ((activeVariantJob.doneCount + activeVariantJob.failCount) /
                        activeVariantJob.total) *
                        100,
                    ),
                  )
                : 0
            }
            status={
              activeVariantJob.status === 'FAILED'
                ? 'exception'
                : activeVariantJob.status === 'COMPLETED'
                  ? 'success'
                  : isVariantJobRunning
                    ? 'active'
                    : 'normal'
            }
          />

          {isVariantJobRunning ? (
            <div className="gm-dist-muted">
              刷新页面或关闭抽屉后任务仍会在后台继续，重新打开即可恢复进度；单渠道失败将自动退还对应点数。
            </div>
          ) : null}

          {activeVariantJob.failures.length > 0 ? (
            <div className="gm-dist-col gm-dist-col--xs">
              {activeVariantJob.failures.map((item) => (
                <div key={`${item.index}-${item.provider}`} className="gm-dist-job-failure-item">
                  • 「{item.channelLabel}」生成失败：{item.error}
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Group 1: Connected L1 Official Sites */}
      <div className="gm-dist-l1-section">
        <div className="gm-dist-l1-head-row">
          <div className="gm-studio-publish-subcard-title gm-dist-row">
            <span>{UX_TERMS.publishModeDirect}</span>
            <Explain text={UX_GLOSSARY_TOOLTIPS.publishModeDirect} />
          </div>
          {brandId && brandMarketId ? (
            <Button
              size="small"
              type="default"
              data-testid="studio-inline-bind-connection-btn"
              disabled={readOnly}
              className="gm-brand-btn-nowrap"
              onClick={onOpenInlineBindModal}
            >
              快捷绑站
            </Button>
          ) : null}
        </div>
        {disabledConnectionsCount > 0 ? (
          <div
            className="gm-dist-l1-disabled-hint"
            data-testid="studio-distribution-disabled-conns-hint"
          >
            已停用 {disabledConnectionsCount} 个连接（已自动隐藏，可在「品牌资产 →
            发布渠道」重新启用）
          </div>
        ) : null}
        {l1Options.length === 0 ? (
          <div className="gm-dist-l1-empty-box">
            <span className="gm-dist-l1-empty-text">
              {market === 'CN'
                ? '当前市场尚未绑定微信公众号草稿箱 / WordPress / Webhook 渠道连接。'
                : '当前市场尚未绑定 Shopify / WordPress / Webflow / Ghost / Dev.to / Hashnode / GitHub MDX / Webhook 渠道连接。'}
            </span>
            {onNavigateBrands ? (
              <Button
                size="small"
                className="gm-brand-btn-nowrap"
                onClick={() => {
                  onClose();
                  onNavigateBrands();
                }}
              >
                去绑定
              </Button>
            ) : null}
          </div>
        ) : (
          <div className="gm-dist-grid-cards">
            {l1Options.map((opt) => (
              <DistributionTargetCard
                key={opt.key}
                opt={opt}
                testId={`distribution-target-${opt.key}`}
                selected={selectedTargetKeys.includes(opt.key)}
                readOnly={readOnly}
                onToggle={onToggleTargetKey}
              >
                <div className="gm-dist-row gm-dist-row--tight gm-dist-min0">
                  <span className="gm-dist-target-name">{opt.channelLabel}</span>
                  <Tag className="gm-studio-tag-nowrap">{opt.description}</Tag>
                  {opt.targetLocale ? (
                    <StatusBadge tone="active" className="gm-studio-nowrap">
                      {opt.targetLocale}
                    </StatusBadge>
                  ) : null}
                  {opt.connectionStatus === 'INVALID' ? (
                    <StatusBadge tone="danger" className="gm-studio-nowrap">
                      连接异常
                    </StatusBadge>
                  ) : null}
                </div>
                {opt.siteBaseUrl ? (
                  <div className="gm-mono gm-studio-text-muted">{opt.siteBaseUrl}</div>
                ) : null}
              </DistributionTargetCard>
            ))}
          </div>
        )}
      </div>

      {/* Group 1.5 (CN Only): Y26 L2 Chrome Extension Queue (expanded only when paired or clicked) */}
      {l2ExtensionOptions.length > 0 ? (
        hasPairedExtension || showUnpairedL2 ? (
          <div
            data-testid="distribution-l2-extension-group"
            className="gm-dist-col gm-dist-col--md"
          >
            <div className="gm-dist-row gm-dist-row--between">
              <div className="gm-dist-row">
                <span className="gm-dist-group-title">{UX_TERMS.publishModeExtension}</span>
                <Explain text={UX_GLOSSARY_TOOLTIPS.publishModeExtension} />
              </div>
              {onNavigateExtensionPairing || onNavigateBrands ? (
                <Button
                  size="small"
                  type="link"
                  className="gm-dist-link-btn"
                  onClick={() => {
                    onClose();
                    (onNavigateExtensionPairing ?? onNavigateBrands)?.();
                  }}
                >
                  管理令牌
                </Button>
              ) : null}
            </div>
            <div className="gm-dist-grid-cards">
              {l2ExtensionOptions.map((opt) => (
                <DistributionTargetCard
                  key={opt.key}
                  opt={opt}
                  testId={`distribution-target-${opt.provider}`}
                  selected={selectedTargetKeys.includes(opt.key)}
                  readOnly={readOnly}
                  onToggle={onToggleTargetKey}
                >
                  <div className="gm-dist-row gm-dist-row--tight gm-dist-min0">
                    <span className="gm-dist-target-name">{opt.channelLabel}</span>
                    <StatusBadge tone="active" className="gm-studio-nowrap">
                      Chrome 扩展
                    </StatusBadge>
                    {opt.recommendedPriority === 'HIGH' ? (
                      <StatusBadge tone="warning" className="gm-studio-nowrap">
                        高频被引
                      </StatusBadge>
                    ) : null}
                  </div>
                  <div className="gm-studio-text-muted">{opt.description}</div>
                </DistributionTargetCard>
              ))}
            </div>
          </div>
        ) : (
          <div
            data-testid="distribution-l2-extension-collapsed"
            className="gm-dist-row gm-dist-row--between"
          >
            <div className="gm-dist-row">
              <span className="gm-dist-group-title">{UX_TERMS.publishModeExtension}</span>
              <Explain text="尚未配对 Chrome 扩展。前往「账户 → 扩展配对」生成令牌后，可将稿件写入知乎、头条、什么值得买草稿箱。" />
            </div>
            <div className="gm-dist-row">
              {onNavigateExtensionPairing || onNavigateBrands ? (
                <Button
                  size="small"
                  type="link"
                  data-testid="distribution-l2-pair-link-btn"
                  onClick={() => {
                    onClose();
                    (onNavigateExtensionPairing ?? onNavigateBrands)?.();
                  }}
                >
                  去配对
                </Button>
              ) : null}
              <Button
                size="small"
                type="text"
                autoInsertSpace={false}
                data-testid="distribution-l2-expand-btn"
                onClick={onExpandUnpairedL2}
              >
                展开
              </Button>
            </div>
          </div>
        )
      ) : null}

      {/* Group 2: L3 Community Assist */}
      <div className="gm-dist-col gm-dist-col--md">
        <div className="gm-studio-publish-subcard-title gm-dist-row">
          <span>{UX_TERMS.publishModeCommunity}</span>
          <Explain text={UX_GLOSSARY_TOOLTIPS.publishModeCommunity} />
        </div>
        <div className="gm-dist-grid-cards">
          {communityOptions.map((opt) => (
            <DistributionTargetCard
              key={opt.key}
              opt={opt}
              testId={`distribution-target-${opt.provider}`}
              selected={selectedTargetKeys.includes(opt.key)}
              readOnly={readOnly}
              onToggle={onToggleTargetKey}
            >
              <div className="gm-dist-row gm-dist-row--tight gm-dist-min0">
                <span className="gm-dist-target-name">{opt.channelLabel}</span>
                {opt.recommendedPriority === 'HIGH' ? (
                  <StatusBadge tone="warning" className="gm-studio-nowrap">
                    高频被引
                  </StatusBadge>
                ) : null}
              </div>
              <div className="gm-studio-text-muted">{opt.description}</div>
            </DistributionTargetCard>
          ))}
        </div>
      </div>

      {/* Group 3: L3 PR Packet */}
      <div className="gm-dist-col gm-dist-col--md">
        <div className="gm-studio-publish-subcard-title gm-dist-row">
          <span>媒体供稿</span>
          <Explain text="外部媒体协作包：生成结构化事实清单与 30 天免登录供稿页，支持媒体/KOL 回传上线链接。" />
        </div>
        {prOptions.map((opt) => (
          <DistributionTargetCard
            key={opt.key}
            opt={opt}
            testId="distribution-target-PR_PACKET"
            selected={selectedTargetKeys.includes(opt.key)}
            readOnly={readOnly}
            onToggle={onToggleTargetKey}
          >
            <div className="gm-dist-target-name">{opt.channelLabel}</div>
            <div className="gm-dist-target-desc">{opt.description}</div>
          </DistributionTargetCard>
        ))}
      </div>
    </div>
  );
}
