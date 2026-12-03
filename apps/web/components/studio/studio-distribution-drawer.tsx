'use client';

import {
  DISTRIBUTION_TASK_STATUS_LABELS,
  type GeoArticleRecord,
  type GeoBriefRecord,
  type GeoEvaluationResult,
  type GeoMarket,
  type PreflightItemCode,
  type PublishRecordCreateInput,
  type SupportedLocale,
} from '@geomix/shared';
import { Alert, Tabs, Tag } from 'antd';
import type { JSX } from 'react';
import { createDistributionIdempotencyKey } from '../../lib/distribution';
import { invalidateFreshness } from '../../lib/tab-freshness';
import { ChannelConnectionCreateModal } from '../brands/channel-connection-create-modal';
import { useUxFeedback } from '../crud/ux-feedback';
import { SignalEmpty, SignalSkeleton } from '../geo/primitives';
import { DistributionChannelSelector } from './distribution-channel-selector';
import { DistributionPointsConfirmModal } from './distribution-points-confirm-modal';
import { DistributionPreflightCard } from './distribution-preflight-card';
import { DistributionTaskEditor } from './distribution-task-editor';
import { buildDraftFromTask } from './studio-distribution-helpers';
import { useDistributionActions } from './use-distribution-actions';
import { useDistributionSession } from './use-distribution-session';

export { resolveQuickRegisterPlaceholder } from './studio-distribution-helpers';

export type StudioDistributionDrawerProps = {
  open: boolean;
  brandId: string | null;
  brandMarketId: string | null;
  market: GeoMarket;
  contextEpoch: number;
  article: GeoArticleRecord | null;
  draftTitle: string;
  draftMarkdown: string;
  brandNames?: readonly string[];
  matchedFactCount?: number;
  evaluation?: GeoEvaluationResult | null;
  linkedBrief?: GeoBriefRecord | null;
  supportedLocales?: readonly SupportedLocale[];
  defaultTargetLocale?: SupportedLocale | null;
  readOnly: boolean;
  walletAvailable?: number | null;
  onClose?: () => void;
  onReturnToEditor: (code?: PreflightItemCode, locateTerm?: string) => void;
  onNavigateBrands?: () => void;
  onNavigateExtensionPairing?: () => void;
  onNavigateAccount?: () => void;
  onRefreshWallet?: () => Promise<void> | void;
  onPublishRecordsSynced?: (articleId: string) => Promise<void> | void;
  onCreatePublishRecord?: (input: PublishRecordCreateInput) => Promise<boolean | void>;
};

export function StudioDistributionDrawer({
  open,
  brandId,
  brandMarketId,
  market,
  contextEpoch,
  article,
  draftTitle,
  draftMarkdown,
  brandNames,
  matchedFactCount,
  evaluation,
  linkedBrief,
  supportedLocales,
  defaultTargetLocale,
  readOnly,
  walletAvailable,
  onClose = () => undefined,
  onReturnToEditor,
  onNavigateBrands,
  onNavigateExtensionPairing,
  onNavigateAccount,
  onRefreshWallet,
  onPublishRecordsSynced,
  onCreatePublishRecord,
}: StudioDistributionDrawerProps): JSX.Element | null {
  const feedback = useUxFeedback();

  const session = useDistributionSession({
    open,
    brandId,
    brandMarketId,
    market,
    contextEpoch,
    article,
    draftTitle,
    draftMarkdown,
    brandNames,
    matchedFactCount,
    evaluation,
    linkedBrief,
    supportedLocales,
    defaultTargetLocale,
    readOnly,
    feedback,
    onRefreshWallet,
    onPublishRecordsSynced,
  });

  const actions = useDistributionActions({
    session,
    article,
    market,
    draftTitle,
    draftMarkdown,
    readOnly,
    feedback,
    onRefreshWallet,
    onPublishRecordsSynced,
    onCreatePublishRecord,
  });

  if (!open) {
    return null;
  }

  const totalEstimatedPoints = session.selectedTargets.length * session.unitPrice;

  const workbenchBody = (
    <>
      {session.drawerError ? (
        <Alert
          type="error"
          showIcon
          closable
          onClose={() => session.setDrawerError(null)}
          message={session.drawerError}
          className="gm-dist-wrap"
        />
      ) : null}

      {session.hydrating && !session.preflight ? (
        <SignalSkeleton variant="block" height={180} />
      ) : (
        <>
          <DistributionPreflightCard
            preflight={session.preflight}
            preflightLoading={session.preflightLoading}
            ackWarnings={session.ackWarnings}
            primaryStage={session.primaryStage}
            onAckWarningsChange={session.setAckWarnings}
            onRerunPreflight={() => void actions.handleRerunPreflight()}
            onReturnToEditor={onReturnToEditor}
          />

          <DistributionChannelSelector
            brandId={brandId}
            brandMarketId={brandMarketId}
            market={market}
            readOnly={readOnly}
            primaryStage={session.primaryStage}
            targetOptions={session.targetOptions}
            selectedTargetKeys={session.selectedTargetKeys}
            selectedTargetsCount={session.selectedTargets.length}
            disabledConnectionsCount={session.disabledConnectionsCount}
            showVariantLocaleSelector={session.showVariantLocaleSelector}
            effectiveSupportedLocales={session.effectiveSupportedLocales}
            variantTargetLocale={session.variantTargetLocale}
            generating={session.generating}
            isVariantJobRunning={session.isVariantJobRunning}
            activeVariantJob={session.activeVariantJob}
            hasPairedExtension={session.hasPairedExtension}
            showUnpairedL2={session.showUnpairedL2}
            onToggleTargetKey={session.toggleTargetKey}
            onVariantTargetLocaleChange={session.setVariantTargetLocale}
            onOpenPointsConfirm={() => {
              session.pendingVariantIdemKeyRef.current = createDistributionIdempotencyKey('var');
              session.setPointsConfirmOpen(true);
            }}
            onDismissVariantJob={() => session.setActiveVariantJob(null)}
            onOpenInlineBindModal={() => session.setInlineBindModalOpen(true)}
            onExpandUnpairedL2={() => session.setShowUnpairedL2(true)}
            onClose={onClose}
            onNavigateBrands={onNavigateBrands}
            onNavigateExtensionPairing={onNavigateExtensionPairing}
          />

          {/* Step 3: Multi-Channel Variant Tab Editor */}
          <div data-testid="distribution-variant-tabs" className="gm-dist-section-card">
            <div className="gm-dist-card-title">变体分发</div>

            {session.tasks.length === 0 ? (
              <SignalEmpty
                title="尚未生成渠道变体"
                description="在上方勾选目标自有站点、社区辅发或 PR 协作包，点击「生成渠道变体」即可并行改写多渠道版本。"
              />
            ) : (
              <Tabs
                className="gm-vis-tabs"
                destroyOnHidden
                activeKey={session.activeTaskId ?? session.tasks[0]?.id}
                onChange={session.setActiveTaskId}
                items={session.tasks.map((task) => {
                  const draft = session.variantDrafts[task.id] ?? buildDraftFromTask(task);
                  const showEngDetails = Boolean(session.expandedEngDetailsByTask[task.id]);
                  return {
                    key: task.id,
                    label: (
                      <span className="gm-dist-tab-label">
                        <span className="gm-dist-tab-name">{task.channelLabel}</span>
                        <Tag className="gm-studio-tag-nowrap">
                          {DISTRIBUTION_TASK_STATUS_LABELS[task.status]}
                        </Tag>
                      </span>
                    ),
                    children: (
                      <DistributionTaskEditor
                        task={task}
                        draft={draft}
                        market={market}
                        readOnly={readOnly}
                        primaryStage={session.primaryStage}
                        connections={session.connections}
                        preflight={session.preflight}
                        savingTaskId={session.savingTaskId}
                        publishingTaskId={session.publishingTaskId}
                        prActionTaskId={session.prActionTaskId}
                        quickRegisteringTaskId={session.quickRegisteringTaskId}
                        taskPublishBlockedNotice={
                          session.publishBlockedNoticeByTask[task.id] ?? null
                        }
                        showEngDetails={showEngDetails}
                        generatedShare={session.generatedPrShareByTask[task.id]}
                        quickRegisterUrl={session.quickRegisterUrls[task.id] ?? ''}
                        checkedItems={session.checkedChecklistByTask[task.id] ?? []}
                        hasCreatePublishRecord={Boolean(onCreatePublishRecord)}
                        feedback={feedback}
                        onToggleEngDetails={() =>
                          session.setExpandedEngDetailsByTask((prev) => ({
                            ...prev,
                            [task.id]: !showEngDetails,
                          }))
                        }
                        onUpdateDraftField={(key, value) =>
                          session.setVariantDrafts((prev) => ({
                            ...prev,
                            [task.id]: {
                              ...(prev[task.id] ?? buildDraftFromTask(task)),
                              [key]: value,
                            },
                          }))
                        }
                        onQuickRegisterUrlChange={(val) =>
                          session.setQuickRegisterUrls((prev) => ({ ...prev, [task.id]: val }))
                        }
                        onToggleChecklistItem={(item, checked) =>
                          session.setCheckedChecklistByTask((prev) => {
                            const cur = prev[task.id] ?? [];
                            return {
                              ...prev,
                              [task.id]: checked
                                ? [...new Set([...cur, item])]
                                : cur.filter((x) => x !== item),
                            };
                          })
                        }
                        onReturnToEditor={onReturnToEditor}
                        onClose={onClose}
                        onNavigateBrands={onNavigateBrands}
                        onNavigateExtensionPairing={onNavigateExtensionPairing}
                        onNavigateAccount={onNavigateAccount}
                        onSaveVariantDraft={(t) => void actions.handleSaveVariantDraft(t)}
                        onPublishL1={(t, asDraft) => void actions.handlePublishL1(t, asDraft)}
                        onMarkExtensionTaskReady={(t) =>
                          void actions.handleMarkExtensionTaskReady(t)
                        }
                        onQuickRegisterUrl={(t) => void actions.handleQuickRegisterUrl(t)}
                        onCreatePrShare={(t) => void actions.handleCreatePrShare(t)}
                        onRevokePrShare={actions.handleRevokePrShare}
                      />
                    ),
                  };
                })}
              />
            )}
          </div>
        </>
      )}
    </>
  );

  return (
    <>
      <div data-testid="publish-distribution-workbench" className="gm-dist-inline-root">
        <div className="gm-dist-inline-body">{workbenchBody}</div>
      </div>

      {brandId && brandMarketId ? (
        <ChannelConnectionCreateModal
          open={session.inlineBindModalOpen}
          brandId={brandId}
          activeMarket={market}
          readOnly={readOnly}
          supportedLocales={session.effectiveSupportedLocales}
          onClose={() => session.setInlineBindModalOpen(false)}
          onSaved={(saved) => {
            session.setConnections((prev) => [saved, ...prev.filter((c) => c.id !== saved.id)]);
            session.skipNextSelfConnectionsRefreshRef.current = true;
            try {
              invalidateFreshness('channel-connections');
            } finally {
              session.skipNextSelfConnectionsRefreshRef.current = false;
            }
          }}
          onTested={(connId, res) => {
            session.setConnections((prev) =>
              prev.map((item) =>
                item.id === connId
                  ? {
                      ...item,
                      status: res.status,
                      lastTestedAt: res.testedAt,
                      lastError: res.ok ? null : res.message,
                    }
                  : item,
              ),
            );
            session.skipNextSelfConnectionsRefreshRef.current = true;
            try {
              invalidateFreshness('channel-connections');
            } finally {
              session.skipNextSelfConnectionsRefreshRef.current = false;
            }
          }}
        />
      ) : null}

      <DistributionPointsConfirmModal
        open={session.pointsConfirmOpen}
        generating={session.generating}
        readOnly={readOnly}
        selectedTargets={session.selectedTargets}
        unitPrice={session.unitPrice}
        totalEstimatedPoints={totalEstimatedPoints}
        walletAvailable={walletAvailable}
        onCancel={() => {
          session.pendingVariantIdemKeyRef.current = null;
          session.setPointsConfirmOpen(false);
        }}
        onConfirm={() => void actions.handleConfirmGenerateVariants()}
      />
    </>
  );
}

export function DistributionWorkbench(
  props: Omit<StudioDistributionDrawerProps, 'onClose'> & {
    onClose?: () => void;
  },
): JSX.Element | null {
  return <StudioDistributionDrawer {...props} onClose={props.onClose ?? (() => undefined)} />;
}
