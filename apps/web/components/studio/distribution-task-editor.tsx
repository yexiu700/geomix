'use client';

import {
  CHANNEL_PROVIDER_LABELS,
  DISTRIBUTION_TASK_STATUS_LABELS,
  SUPPORTED_LOCALES,
  formatShanghaiDateTime,
  type ChannelConnectionDto,
  type DistributionPreflightResult,
  type GeoMarket,
  type PreflightItemCode,
} from '@geomix/shared';
import { Alert, Button, Input, Select, Tag } from 'antd';
import type { JSX } from 'react';
import type { ArticleDistributionTaskItem } from '../../lib/distribution';
import { copyTextToClipboard } from '../../lib/studio';
import type { UxFeedbackApi } from '../crud/ux-feedback';
import { SignalPill } from '../geo/primitives';
import { Explain, StatusBadge } from '../ui';
import {
  DistributionTaskAssistPanels,
  QuickRegisterUrlBar,
} from './distribution-task-assist-panels';
import {
  buildDraftFromTask,
  isSafePublicExternalHttpUrl,
  parseFactSheet,
  readStringArray,
  taskStatusTone,
  type DistributionPrimaryStage,
  type GeneratedPrShareInfo,
  type VariantDraftState,
} from './studio-distribution-helpers';

export interface DistributionTaskEditorProps {
  task: ArticleDistributionTaskItem;
  draft: VariantDraftState;
  market: GeoMarket;
  readOnly: boolean;
  primaryStage: DistributionPrimaryStage;
  connections: readonly ChannelConnectionDto[];
  preflight: DistributionPreflightResult | null;
  savingTaskId: string | null;
  publishingTaskId: string | null;
  prActionTaskId: string | null;
  quickRegisteringTaskId: string | null;
  taskPublishBlockedNotice: string | null;
  showEngDetails: boolean;
  generatedShare?: GeneratedPrShareInfo;
  quickRegisterUrl: string;
  checkedItems: readonly string[];
  hasCreatePublishRecord: boolean;
  feedback: UxFeedbackApi;
  onToggleEngDetails: () => void;
  onUpdateDraftField: <K extends keyof VariantDraftState>(
    key: K,
    value: VariantDraftState[K],
  ) => void;
  onQuickRegisterUrlChange: (val: string) => void;
  onToggleChecklistItem: (item: string, checked: boolean) => void;
  onReturnToEditor: (code?: PreflightItemCode, locateTerm?: string) => void;
  onClose: () => void;
  onNavigateBrands?: () => void;
  onNavigateExtensionPairing?: () => void;
  onNavigateAccount?: () => void;
  onSaveVariantDraft: (task: ArticleDistributionTaskItem) => void;
  onPublishL1: (task: ArticleDistributionTaskItem, publishAsDraft: boolean) => void;
  onMarkExtensionTaskReady: (task: ArticleDistributionTaskItem) => void;
  onQuickRegisterUrl: (task: ArticleDistributionTaskItem) => void;
  onCreatePrShare: (task: ArticleDistributionTaskItem) => void;
  onRevokePrShare: (task: ArticleDistributionTaskItem) => void;
}

export function DistributionTaskEditor({
  task,
  draft: rawDraft,
  market,
  readOnly,
  primaryStage,
  connections,
  preflight,
  savingTaskId,
  publishingTaskId,
  prActionTaskId,
  quickRegisteringTaskId,
  taskPublishBlockedNotice,
  showEngDetails,
  generatedShare,
  quickRegisterUrl,
  checkedItems,
  hasCreatePublishRecord,
  feedback,
  onToggleEngDetails,
  onUpdateDraftField,
  onQuickRegisterUrlChange,
  onToggleChecklistItem,
  onReturnToEditor,
  onClose,
  onNavigateBrands,
  onNavigateExtensionPairing,
  onNavigateAccount,
  onSaveVariantDraft,
  onPublishL1,
  onMarkExtensionTaskReady,
  onQuickRegisterUrl,
  onCreatePrShare,
  onRevokePrShare,
}: DistributionTaskEditorProps): JSX.Element {
  const draft = rawDraft ?? buildDraftFromTask(task);
  const isTaskLocked =
    readOnly ||
    task.status === 'PUBLISHING' ||
    task.status === 'PUBLISHED' ||
    task.status === 'ARCHIVED';
  const matchingL1Connections = connections.filter(
    (c) => c.provider === task.provider && c.status !== 'DISABLED',
  );
  const rawSelectedConnId = draft.connectionId ?? null;
  const boundConnection = rawSelectedConnId
    ? (connections.find((c) => c.id === rawSelectedConnId) ?? null)
    : null;
  const hasActiveBoundConn = Boolean(
    rawSelectedConnId && matchingL1Connections.some((c) => c.id === rawSelectedConnId),
  );
  const disabledBoundConn =
    !hasActiveBoundConn &&
    boundConnection &&
    boundConnection.provider === task.provider &&
    boundConnection.status === 'DISABLED'
      ? boundConnection
      : null;
  const missingBoundConn = Boolean(rawSelectedConnId && !hasActiveBoundConn && !disabledBoundConn);
  const l1ConnectionOptions = [
    ...matchingL1Connections.map((c) => ({
      value: c.id,
      label: `${c.displayName} (${c.siteBaseUrl})`,
      disabled: false,
    })),
    ...(disabledBoundConn
      ? [
          {
            value: disabledBoundConn.id,
            label: `${disabledBoundConn.displayName}（已停用）`,
            disabled: true,
          },
        ]
      : []),
  ];
  const safeSelectedConnValue = hasActiveBoundConn
    ? (rawSelectedConnId ?? undefined)
    : disabledBoundConn
      ? disabledBoundConn.id
      : undefined;

  const extras = task.variantExtrasJson ?? {};
  const isWechatTask = task.provider === 'WECHAT_OFFICIAL';
  const isGithubMdxTask = task.provider === 'GITHUB_MDX';
  const isDevtoOrHashnode = task.provider === 'DEVTO' || task.provider === 'HASHNODE';
  const canonicalUrlRaw = typeof extras.canonicalUrl === 'string' ? extras.canonicalUrl.trim() : '';
  const safeCanonicalUrl = isSafePublicExternalHttpUrl(canonicalUrlRaw) ? canonicalUrlRaw : null;
  const safeRemoteAdminUrl =
    task.remoteAdminUrl &&
    isSafePublicExternalHttpUrl(task.remoteAdminUrl, { requireHttps: isGithubMdxTask })
      ? task.remoteAdminUrl
      : null;
  const safeRemotePublishedUrl =
    task.remotePublishedUrl && isSafePublicExternalHttpUrl(task.remotePublishedUrl)
      ? task.remotePublishedUrl
      : null;
  const extraTags = readStringArray(extras.tags);
  const hasWechat40164Error =
    isWechatTask && Boolean(task.lastError && task.lastError.includes('40164'));
  const taskLocaleMeta = task.targetLocale ? SUPPORTED_LOCALES[task.targetLocale] : null;
  const antiBanChecklist = readStringArray(extras.antiBanChecklist);
  const threadPosts = readStringArray(extras.threadPosts);
  const targetThreadUrls = [
    ...new Set([
      ...readStringArray(extras.targetThreadUrls),
      ...(task.targetUrlHint ? [task.targetUrlHint] : []),
    ]),
  ].filter((u) => isSafePublicExternalHttpUrl(u));
  const factSheet = parseFactSheet(extras);

  const hasEngDetails =
    (isWechatTask && task.status === 'DRAFT_PUSHED' && Boolean(task.remotePostId)) ||
    (isDevtoOrHashnode && Boolean(canonicalUrlRaw || extraTags.length > 0));

  return (
    <div className="gm-dist-task-body">
      {/* Task Header Status Bar */}
      <div className="gm-dist-status-bar">
        <div className="gm-dist-row">
          <Tag className="gm-studio-tag-nowrap">
            {CHANNEL_PROVIDER_LABELS[task.provider] ?? task.provider}
          </Tag>
          <SignalPill tone={taskStatusTone(task.status)}>
            {DISTRIBUTION_TASK_STATUS_LABELS[task.status]}
          </SignalPill>
          {task.targetLocale && taskLocaleMeta ? (
            <StatusBadge
              tone="active"
              data-testid="distribution-task-locale-tag"
              className="gm-studio-nowrap"
            >
              {task.targetLocale} · {taskLocaleMeta.nativeLabel}
            </StatusBadge>
          ) : null}
          {task.indexNowStatus ? (
            <Explain text={`IndexNow: ${task.indexNowStatus}`} label="索引状态" />
          ) : null}
          {hasEngDetails ? (
            <Button
              size="small"
              type="text"
              autoInsertSpace={false}
              data-testid="distribution-eng-details-toggle"
              aria-expanded={showEngDetails}
              onClick={onToggleEngDetails}
            >
              {showEngDetails ? '收起' : '参数'}
            </Button>
          ) : null}
        </div>
        {task.publishedAt ? (
          <span className="gm-dist-muted">发布于 {formatShanghaiDateTime(task.publishedAt)}</span>
        ) : null}
      </div>

      {isWechatTask ? (
        <Alert
          type="info"
          showIcon
          data-testid="distribution-wechat-draft-only-notice"
          message={
            <span className="gm-vis-alert-row">
              <span>仅推草稿</span>
              <Explain text="仅推送至微信公众号草稿箱，绝不自动群发。推送后请前往微信公众平台后台人工复核排版并手动群发；如遇错误码 40164，请将服务器出口 IP 加入公众号 IP 白名单。" />
            </span>
          }
        />
      ) : null}

      {task.status === 'PUBLISHING' ? (
        <Alert
          type="info"
          showIcon
          message={
            <span className="gm-vis-alert-row">
              <span>正在推送</span>
              <Explain text="正在通过官方 API 推送至目标站点，系统将自动轮询同步最新状态。" />
            </span>
          }
        />
      ) : null}

      {task.lastError ? (
        <Alert
          type="error"
          showIcon
          message="推送失败"
          description={
            hasWechat40164Error
              ? `${task.lastError}（处理指引：前往微信公众平台「设置与开发 → 基本配置 → IP 白名单」添加服务器出口 IP 后重试）`
              : task.lastError
          }
          className="gm-dist-wrap"
        />
      ) : null}

      {taskPublishBlockedNotice && task.mode === 'L1_API' ? (
        <Alert
          type="error"
          showIcon
          message={
            <span className="gm-vis-alert-row">
              <span>推送被拦截</span>
              <Explain text={taskPublishBlockedNotice} />
            </span>
          }
          className="gm-dist-wrap"
          action={
            <Button
              size="small"
              className="gm-dist-nowrap"
              onClick={() => {
                const first = preflight?.blockers[0];
                const term = first?.matches?.[0]?.matchedText;
                if (term) onReturnToEditor(first?.code, term);
                else onReturnToEditor(first?.code);
              }}
            >
              去补填
            </Button>
          }
        />
      ) : null}

      {/* Y27: Engineering details (WeChat media_id & Dev.to/Hashnode Canonical/Tags) behind 参数 toggle */}
      {hasEngDetails &&
      showEngDetails &&
      isWechatTask &&
      task.status === 'DRAFT_PUSHED' &&
      task.remotePostId ? (
        <div data-testid="distribution-wechat-media-id" className="gm-dist-info-bar">
          <div className="gm-dist-min0 gm-dist-wrap">
            <span className="gm-dist-text-secondary">草稿 ID：</span>
            <code className="gm-mono gm-dist-text-primary">{task.remotePostId}</code>
          </div>
          <Button
            size="small"
            className="gm-dist-nowrap"
            onClick={() => {
              if (!task.remotePostId) return;
              void copyTextToClipboard(task.remotePostId).then((ok) => {
                if (ok) feedback.notifySuccess('已复制草稿 media_id');
              });
            }}
          >
            复制 ID
          </Button>
        </div>
      ) : null}

      {hasEngDetails &&
      showEngDetails &&
      isDevtoOrHashnode &&
      (canonicalUrlRaw || extraTags.length > 0) ? (
        <div data-testid="distribution-canonical-preview" className="gm-dist-info-stack">
          {canonicalUrlRaw ? (
            <div className="gm-dist-wrap">
              <span className="gm-dist-text-secondary">回指：</span>
              {safeCanonicalUrl ? (
                <a
                  href={safeCanonicalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="gm-mono gm-dist-link-info"
                >
                  {safeCanonicalUrl} ↗
                </a>
              ) : (
                <span className="gm-mono gm-dist-text-primary">{canonicalUrlRaw}</span>
              )}
            </div>
          ) : null}
          {extraTags.length > 0 ? (
            <div className="gm-dist-row gm-dist-row--tight">
              <span className="gm-dist-text-secondary">标签：</span>
              {extraTags.map((tag) => (
                <Tag key={tag} className="gm-studio-tag-reset">
                  #{tag}
                </Tag>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Remote Links (Admin Draft / GitHub PR Review Link & Published URL) */}
      {safeRemoteAdminUrl || safeRemotePublishedUrl ? (
        <div className="gm-dist-remote-links">
          {safeRemoteAdminUrl ? (
            <a
              href={safeRemoteAdminUrl}
              target="_blank"
              rel="noopener noreferrer"
              data-testid={isGithubMdxTask ? 'distribution-github-pr-link' : undefined}
              className="gm-dist-link-info"
            >
              {isGithubMdxTask
                ? `查看 GitHub PR 审核链接${task.remotePostId ? ` (${task.remotePostId})` : ''} ↗`
                : isWechatTask
                  ? '前往微信公众平台草稿箱 ↗'
                  : '打开站点后台草稿 / 管理页 ↗'}
            </a>
          ) : null}
          {safeRemotePublishedUrl ? (
            <a
              href={safeRemotePublishedUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="gm-dist-link-success"
            >
              查看已上线公开文章 ↗
            </a>
          ) : null}
        </div>
      ) : null}

      {/* Editable Variant Fields */}
      <div className="gm-dist-min0">
        <div className="gm-dist-label">变体标题</div>
        <Input
          aria-label="变体标题"
          disabled={isTaskLocked}
          value={draft.variantTitle}
          onChange={(e) => onUpdateDraftField('variantTitle', e.target.value)}
        />
      </div>

      {task.mode === 'L1_API' ? (
        <div className="gm-dist-grid-2">
          {!isWechatTask ? (
            <div className="gm-dist-min0">
              <div className="gm-dist-label">URL Slug（英文短链）</div>
              <Input
                aria-label="URL Slug"
                disabled={isTaskLocked}
                placeholder="例如：best-quiet-4-bay-nas-2026"
                value={draft.variantSlug}
                onChange={(e) => onUpdateDraftField('variantSlug', e.target.value)}
              />
            </div>
          ) : null}

          <div className="gm-dist-min0">
            <div className="gm-dist-label">目标站点连接</div>
            <Select
              aria-label="目标站点连接"
              className="gm-dist-full"
              disabled={isTaskLocked || matchingL1Connections.length === 0}
              placeholder={
                missingBoundConn ? '原绑定连接已删除，请重新选择可用连接' : '选择已绑定的站点连接'
              }
              value={safeSelectedConnValue}
              options={l1ConnectionOptions}
              onChange={(val) =>
                onUpdateDraftField('connectionId', typeof val === 'string' ? val : null)
              }
            />
            {disabledBoundConn || missingBoundConn ? (
              <div className="gm-studio-text-warning">
                原绑定连接已停用或删除，请重新选择可用连接
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {task.mode === 'L1_API' ? (
        <div className="gm-dist-min0">
          <div className="gm-dist-label-row">
            <span>
              {isWechatTask ? '公众号摘要（Digest，≤120 字）' : '摘要描述（Meta Description）'}
            </span>
            <span className="gm-num gm-dist-muted">
              {draft.variantMetaDesc.length} / {isWechatTask ? 120 : 160} 字
            </span>
          </div>
          <Input.TextArea
            aria-label="摘要描述"
            rows={2}
            maxLength={isWechatTask ? 120 : 320}
            disabled={isTaskLocked}
            placeholder={
              isWechatTask
                ? '公众号草稿箱摘要，最多 120 字'
                : '建议 140–160 字符，直接概述核心数据与结论'
            }
            value={draft.variantMetaDesc}
            onChange={(e) => onUpdateDraftField('variantMetaDesc', e.target.value)}
          />
        </div>
      ) : null}

      <div className="gm-dist-min0">
        <div className="gm-dist-label">变体正文（Markdown）</div>
        <Input.TextArea
          aria-label="变体正文 Markdown"
          rows={7}
          disabled={isTaskLocked}
          value={draft.variantMarkdown}
          onChange={(e) => onUpdateDraftField('variantMarkdown', e.target.value)}
        />
      </div>

      {/* Save Variant Button + Provider-Specific Actions */}
      {task.mode === 'L1_API' ? (
        <div className="gm-dist-col">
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
              type={
                primaryStage === 'task' &&
                task.status !== 'DRAFT_PUSHED' &&
                task.status !== 'PUBLISHED'
                  ? 'primary'
                  : 'default'
              }
              data-testid="distribution-publish-draft-btn"
              loading={publishingTaskId === task.id}
              disabled={
                readOnly ||
                task.status === 'PUBLISHING' ||
                task.status === 'PUBLISHED' ||
                task.status === 'ARCHIVED'
              }
              className="gm-dist-nowrap"
              onClick={() => onPublishL1(task, true)}
            >
              {isWechatTask ? '推草稿箱' : isGithubMdxTask ? '建 PR' : '推草稿'}
            </Button>
            {!isWechatTask ? (
              <Button
                type="default"
                data-testid="distribution-publish-live-btn"
                loading={publishingTaskId === task.id}
                disabled={
                  readOnly ||
                  task.status === 'PUBLISHING' ||
                  task.status === 'PUBLISHED' ||
                  task.status === 'ARCHIVED'
                }
                className="gm-dist-nowrap"
                onClick={() => onPublishL1(task, false)}
              >
                {isGithubMdxTask ? '直推分支' : '立即发布'}
              </Button>
            ) : null}
          </div>

          {isWechatTask && task.status === 'DRAFT_PUSHED' && hasCreatePublishRecord ? (
            <QuickRegisterUrlBar
              heading="在公众号后台人工群发后，可在此登记文章链接以开启自动复测"
              ariaLabel="已发布公众号链接"
              placeholder="粘贴公众号已群发文章链接，例如 https://mp.weixin.qq.com/s/..."
              value={quickRegisterUrl}
              readOnly={readOnly}
              loading={quickRegisteringTaskId === task.id}
              isPrimary={primaryStage === 'task'}
              size="small"
              containerClassName="gm-dist-subcard"
              onChange={onQuickRegisterUrlChange}
              onSubmit={() => onQuickRegisterUrl(task)}
            />
          ) : null}
        </div>
      ) : null}

      <DistributionTaskAssistPanels
        task={task}
        draft={draft}
        market={market}
        readOnly={readOnly}
        isTaskLocked={isTaskLocked}
        primaryStage={primaryStage}
        savingTaskId={savingTaskId}
        prActionTaskId={prActionTaskId}
        quickRegisteringTaskId={quickRegisteringTaskId}
        quickRegisterUrl={quickRegisterUrl}
        hasCreatePublishRecord={hasCreatePublishRecord}
        targetThreadUrls={targetThreadUrls}
        threadPosts={threadPosts}
        antiBanChecklist={antiBanChecklist}
        checkedItems={checkedItems}
        factSheet={factSheet}
        generatedShare={generatedShare}
        feedback={feedback}
        onClose={onClose}
        onNavigateBrands={onNavigateBrands}
        onNavigateExtensionPairing={onNavigateExtensionPairing}
        onNavigateAccount={onNavigateAccount}
        onQuickRegisterUrlChange={onQuickRegisterUrlChange}
        onToggleChecklistItem={onToggleChecklistItem}
        onSaveVariantDraft={onSaveVariantDraft}
        onMarkExtensionTaskReady={onMarkExtensionTaskReady}
        onQuickRegisterUrl={onQuickRegisterUrl}
        onCreatePrShare={onCreatePrShare}
        onRevokePrShare={onRevokePrShare}
      />
    </div>
  );
}
