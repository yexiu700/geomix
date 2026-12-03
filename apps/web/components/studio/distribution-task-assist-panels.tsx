'use client';

import { UX_TERMS, formatShanghaiDateTime, type GeoMarket } from '@geomix/shared';
import { Alert, Button, Checkbox, Input, Tag } from 'antd';
import type { JSX } from 'react';
import type { ArticleDistributionTaskItem } from '../../lib/distribution';
import { copyTextToClipboard } from '../../lib/studio';
import type { UxFeedbackApi } from '../crud/ux-feedback';
import { Explain } from '../ui';
import {
  collectPrTaskMissingFactSlots,
  resolveQuickRegisterPlaceholder,
  type DistributionPrimaryStage,
  type GeneratedPrShareInfo,
  type ParsedFactSheet,
  type VariantDraftState,
} from './studio-distribution-helpers';

export function QuickRegisterUrlBar({
  heading,
  ariaLabel,
  placeholder,
  value,
  readOnly,
  loading,
  isPrimary,
  size,
  buttonTestId,
  containerClassName,
  onChange,
  onSubmit,
}: {
  heading: string;
  ariaLabel: string;
  placeholder: string;
  value: string;
  readOnly: boolean;
  loading: boolean;
  isPrimary: boolean;
  size?: 'small' | 'middle';
  buttonTestId?: string;
  containerClassName: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
}): JSX.Element {
  return (
    <div className={containerClassName}>
      <div className="gm-dist-subhead">{heading}</div>
      <div className="gm-dist-row">
        <Input
          aria-label={ariaLabel}
          className="gm-dist-flex-input"
          disabled={readOnly}
          placeholder={placeholder}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
        <Button
          size={size}
          type={isPrimary ? 'primary' : 'default'}
          data-testid={buttonTestId}
          loading={loading}
          disabled={readOnly || !value.trim()}
          className="gm-dist-nowrap"
          onClick={onSubmit}
        >
          登记链接
        </Button>
      </div>
    </div>
  );
}

function CitedThreadLinks({
  heading,
  linkLabelPrefix,
  urls,
}: {
  heading: string;
  linkLabelPrefix: string;
  urls: readonly string[];
}): JSX.Element | null {
  if (urls.length === 0) return null;
  return (
    <div className="gm-dist-col gm-dist-col--sm">
      <div className="gm-dist-subhead">{heading}</div>
      <div className="gm-dist-row">
        {urls.map((url, idx) => (
          <a
            key={url}
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="gm-mono gm-dist-thread-link"
          >
            {linkLabelPrefix} #{idx + 1} ↗
          </a>
        ))}
      </div>
    </div>
  );
}

function AntiBanChecklist({
  heading,
  items,
  checkedItems,
  onToggleItem,
}: {
  heading: string;
  items: readonly string[];
  checkedItems: readonly string[];
  onToggleItem: (item: string, checked: boolean) => void;
}): JSX.Element | null {
  if (items.length === 0) return null;
  return (
    <div className="gm-dist-col gm-dist-col--sm">
      <div className="gm-dist-subhead">{heading}</div>
      {items.map((item) => (
        <Checkbox
          key={item}
          checked={checkedItems.includes(item)}
          onChange={(e) => onToggleItem(item, e.target.checked)}
        >
          <span className="gm-dist-check-label">{item}</span>
        </Checkbox>
      ))}
    </div>
  );
}

export interface DistributionTaskAssistPanelsProps {
  task: ArticleDistributionTaskItem;
  draft: VariantDraftState;
  market: GeoMarket;
  readOnly: boolean;
  isTaskLocked: boolean;
  primaryStage: DistributionPrimaryStage;
  savingTaskId: string | null;
  prActionTaskId: string | null;
  quickRegisteringTaskId: string | null;
  quickRegisterUrl: string;
  hasCreatePublishRecord: boolean;
  targetThreadUrls: readonly string[];
  threadPosts: readonly string[];
  antiBanChecklist: readonly string[];
  checkedItems: readonly string[];
  factSheet: ParsedFactSheet | null;
  generatedShare?: GeneratedPrShareInfo;
  feedback: UxFeedbackApi;
  onClose: () => void;
  onNavigateBrands?: () => void;
  onNavigateExtensionPairing?: () => void;
  onNavigateAccount?: () => void;
  onQuickRegisterUrlChange: (val: string) => void;
  onToggleChecklistItem: (item: string, checked: boolean) => void;
  onSaveVariantDraft: (task: ArticleDistributionTaskItem) => void;
  onMarkExtensionTaskReady: (task: ArticleDistributionTaskItem) => void;
  onQuickRegisterUrl: (task: ArticleDistributionTaskItem) => void;
  onCreatePrShare: (task: ArticleDistributionTaskItem) => void;
  onRevokePrShare: (task: ArticleDistributionTaskItem) => void;
}

export function DistributionTaskAssistPanels({
  task,
  draft,
  market,
  readOnly,
  isTaskLocked,
  primaryStage,
  savingTaskId,
  prActionTaskId,
  quickRegisteringTaskId,
  quickRegisterUrl,
  hasCreatePublishRecord,
  targetThreadUrls,
  threadPosts,
  antiBanChecklist,
  checkedItems,
  factSheet,
  generatedShare,
  feedback,
  onClose,
  onNavigateBrands,
  onNavigateExtensionPairing,
  onNavigateAccount,
  onQuickRegisterUrlChange,
  onToggleChecklistItem,
  onSaveVariantDraft,
  onMarkExtensionTaskReady,
  onQuickRegisterUrl,
  onCreatePrShare,
  onRevokePrShare,
}: DistributionTaskAssistPanelsProps): JSX.Element | null {
  if (task.mode === 'L2_EXTENSION') {
    return (
      <div data-testid="distribution-l2-extension-panel" className="gm-dist-panel-box">
        <Alert
          type={task.status === 'PUBLISHED' ? 'success' : 'info'}
          showIcon
          message={
            <span className="gm-vis-alert-row">
              <span>{task.status === 'PUBLISHED' ? '已回传链接' : '待扩展拉取'}</span>
              <Explain
                text={
                  task.status === 'PUBLISHED'
                    ? '已由 Chrome 扩展回传公网链接，并自动创建定时复测日程（发布后第 7 / 14 / 30 天各复测一次）。'
                    : '已入队等待 Chrome 扩展拉取（写入平台草稿箱，人工审核后手动发布）；扩展绝不读取 Cookie，绝不自动点击最终发布。'
                }
              />
            </span>
          }
        />

        <div className="gm-dist-row">
          <Button
            autoInsertSpace={false}
            data-testid="distribution-save-variant-btn"
            loading={savingTaskId === task.id}
            disabled={isTaskLocked}
            className="gm-dist-nowrap"
            onClick={() => onSaveVariantDraft(task)}
          >
            保存
          </Button>
          {task.status === 'DRAFT_VARIANT' ? (
            <Button
              type={primaryStage === 'task' ? 'primary' : 'default'}
              data-testid="distribution-l2-mark-ready-btn"
              loading={savingTaskId === task.id}
              disabled={readOnly}
              className="gm-dist-nowrap"
              onClick={() => onMarkExtensionTaskReady(task)}
            >
              加入扩展
            </Button>
          ) : null}
          <Button
            data-testid="distribution-l2-copy-btn"
            className="gm-dist-nowrap"
            onClick={() => {
              void copyTextToClipboard(draft.variantMarkdown).then((ok) => {
                if (ok) feedback.notifySuccess('已复制国内平台变体正文');
                else feedback.notifyError('复制失败，请检查剪贴板权限');
              });
            }}
          >
            复制正文
          </Button>
          {onNavigateExtensionPairing || onNavigateBrands ? (
            <Button
              size="small"
              data-testid="distribution-l2-pair-brands-btn"
              className="gm-dist-nowrap"
              onClick={() => {
                onClose();
                (onNavigateExtensionPairing ?? onNavigateBrands)?.();
              }}
            >
              去配对
            </Button>
          ) : null}
          {onNavigateAccount ? (
            <Button
              size="small"
              data-testid="distribution-l2-pair-account-btn"
              className="gm-dist-nowrap"
              onClick={() => {
                onClose();
                onNavigateAccount();
              }}
            >
              管理令牌
            </Button>
          ) : null}
        </div>

        <CitedThreadLinks
          heading="参考高频被引原帖"
          linkLabelPrefix="参考原帖"
          urls={targetThreadUrls}
        />

        <AntiBanChecklist
          heading="平台合规防封自检清单"
          items={antiBanChecklist}
          checkedItems={checkedItems}
          onToggleItem={onToggleChecklistItem}
        />

        {hasCreatePublishRecord ? (
          <QuickRegisterUrlBar
            heading="手动回传已发链接（也可直接在 Chrome 扩展内一键回传）"
            ariaLabel="已发布平台链接"
            placeholder="粘贴平台发布后的公网链接，自动开启定时复测"
            value={quickRegisterUrl}
            readOnly={readOnly}
            loading={quickRegisteringTaskId === task.id}
            isPrimary={primaryStage === 'task' && task.status !== 'DRAFT_VARIANT'}
            buttonTestId="distribution-quick-register-btn"
            containerClassName="gm-dist-col gm-dist-col--sm"
            onChange={onQuickRegisterUrlChange}
            onSubmit={() => onQuickRegisterUrl(task)}
          />
        ) : null}
      </div>
    );
  }

  if (task.mode === 'L3_COMMUNITY_ASSIST') {
    return (
      <div className="gm-dist-panel-box">
        <div className="gm-dist-row">
          <Button
            autoInsertSpace={false}
            data-testid="distribution-save-variant-btn"
            loading={savingTaskId === task.id}
            disabled={isTaskLocked}
            className="gm-dist-nowrap"
            onClick={() => onSaveVariantDraft(task)}
          >
            保存
          </Button>
          <Button
            type={primaryStage === 'task' && !quickRegisterUrl.trim() ? 'primary' : 'default'}
            data-testid="distribution-copy-community-btn"
            className="gm-dist-nowrap"
            onClick={() => {
              void copyTextToClipboard(draft.variantMarkdown).then((ok) => {
                if (ok) feedback.notifySuccess('已复制去营销讨论稿');
                else feedback.notifyError('复制失败，请检查剪贴板权限');
              });
            }}
          >
            复制稿件
          </Button>
        </div>

        <CitedThreadLinks
          heading="打开高频被引原帖（人工参与讨论）"
          linkLabelPrefix="打开高频被引原帖"
          urls={targetThreadUrls}
        />

        {threadPosts.length > 0 ? (
          <div className="gm-dist-col gm-dist-col--sm">
            <div className="gm-dist-subhead">分条社媒长帖（共 {threadPosts.length} 条）</div>
            {threadPosts.map((post, idx) => (
              <div key={`${idx}-${post.slice(0, 16)}`} className="gm-dist-thread-post">
                <div className="gm-dist-thread-text">{post}</div>
                <Button
                  size="small"
                  autoInsertSpace={false}
                  className="gm-dist-nowrap"
                  onClick={() => {
                    void copyTextToClipboard(post).then((ok) => {
                      if (ok) feedback.notifySuccess(`已复制第 ${idx + 1} 条分帖`);
                    });
                  }}
                >
                  复制
                </Button>
              </div>
            ))}
          </div>
        ) : null}

        <AntiBanChecklist
          heading="社区合规防封自检清单"
          items={antiBanChecklist}
          checkedItems={checkedItems}
          onToggleItem={onToggleChecklistItem}
        />

        <QuickRegisterUrlBar
          heading="发布后快速登记链接（自动开启定时复测）"
          ariaLabel="已发布社区链接"
          placeholder={resolveQuickRegisterPlaceholder(market, task.provider)}
          value={quickRegisterUrl}
          readOnly={readOnly}
          loading={quickRegisteringTaskId === task.id}
          isPrimary={primaryStage === 'task' && Boolean(quickRegisterUrl.trim())}
          buttonTestId="distribution-quick-register-btn"
          containerClassName="gm-dist-col gm-dist-col--sm"
          onChange={onQuickRegisterUrlChange}
          onSubmit={() => onQuickRegisterUrl(task)}
        />
      </div>
    );
  }

  if (task.mode === 'L3_PR_PACKET') {
    const prMissingSlots = collectPrTaskMissingFactSlots(task, draft);
    return (
      <div className="gm-dist-panel-box">
        {prMissingSlots.length > 0 ? (
          <Alert
            type="warning"
            showIcon
            data-testid="distribution-pr-missing-alert"
            message={
              <span className="gm-vis-alert-row">
                <span>未完稿 · 待补 {prMissingSlots.length} 处</span>
                <Explain
                  text={`当前 PR 协作包仍包含 ${prMissingSlots.length} 处未补全占位符（如 ${prMissingSlots
                    .slice(0, 3)
                    .map((slot) => slot.raw)
                    .join(
                      '、',
                    )}）。建议先补填真实参数并保存后再对外分享，否则对外链接将标注未完稿状态。`}
                />
              </span>
            }
          />
        ) : null}

        {factSheet ? (
          <div className="gm-dist-col gm-dist-col--md gm-dist-min0">
            <div className="gm-dist-subhead">
              <span>{`结构化媒体${UX_TERMS.factSheet}预览`}</span>
            </div>
            {factSheet.keyAngles.length > 0 ? (
              <div className="gm-dist-row gm-dist-row--tight gm-dist-min0">
                {factSheet.keyAngles.map((angle) => (
                  <Tag key={angle} className="gm-studio-tag-wrap">
                    {angle}
                  </Tag>
                ))}
              </div>
            ) : null}
            {factSheet.verifiedFacts.length > 0 ? (
              <div className="gm-dist-col gm-dist-col--xs gm-dist-min0">
                {factSheet.verifiedFacts.map((fact) => (
                  <div key={fact.title} className="gm-dist-fact-row">
                    <strong className="gm-dist-text-primary">{fact.title}：</strong>
                    {fact.summary}
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="gm-dist-row">
          <Button
            autoInsertSpace={false}
            data-testid="distribution-save-variant-btn"
            loading={savingTaskId === task.id}
            disabled={isTaskLocked}
            className="gm-dist-nowrap"
            onClick={() => onSaveVariantDraft(task)}
          >
            保存
          </Button>
          <Button
            type={primaryStage === 'task' && !generatedShare ? 'primary' : 'default'}
            data-testid="distribution-pr-share-btn"
            loading={prActionTaskId === task.id}
            disabled={readOnly || task.status === 'ARCHIVED'}
            className="gm-dist-nowrap"
            onClick={() => onCreatePrShare(task)}
          >
            {task.shareLinkActive || generatedShare ? '重签链接' : '生成链接'}
          </Button>
          <span className="gm-vis-count-muted">30 天</span>
          {task.shareLinkActive || generatedShare ? (
            <Button
              danger
              data-testid="distribution-pr-revoke-btn"
              loading={prActionTaskId === task.id}
              disabled={readOnly}
              className="gm-dist-nowrap"
              onClick={() => onRevokePrShare(task)}
            >
              撤销
            </Button>
          ) : null}
        </div>

        {generatedShare ? (
          <div className="gm-dist-pr-share-box">
            <div className="gm-dist-check-label">
              免登录外部供稿链接（仅生成时明文展示一次，有效期至{' '}
              {formatShanghaiDateTime(generatedShare.expiresAt)}）：
            </div>
            <div className="gm-dist-row">
              <code data-testid="distribution-pr-share-url" className="gm-mono gm-dist-pr-code">
                {generatedShare.shareUrl}
              </code>
              <Button
                size="small"
                type={primaryStage === 'task' ? 'primary' : 'default'}
                className="gm-dist-nowrap"
                onClick={() => {
                  void copyTextToClipboard(generatedShare.shareUrl).then((ok) => {
                    if (ok) feedback.notifySuccess('已复制 30 天免登录供稿链接');
                    else feedback.notifyError('复制失败，请手动复制');
                  });
                }}
              >
                复制链接
              </Button>
            </div>
          </div>
        ) : task.shareLinkActive ? (
          <Alert
            type="info"
            showIcon
            message={
              <span className="gm-vis-alert-row">
                <span>链接生效</span>
                <Explain
                  text={`当前已有生效中的免登录供稿链接（有效期至 ${formatShanghaiDateTime(task.shareExpiresAt)}）。系统仅保存哈希值，如需明文请点击「重签链接」。`}
                />
              </span>
            }
          />
        ) : null}
      </div>
    );
  }

  return null;
}
