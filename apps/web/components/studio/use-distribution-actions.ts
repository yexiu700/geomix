'use client';

import {
  defaultTemplateKeyForProvider,
  isSafeDistributionHttpUrl,
  type DistributionPreflightResult,
  type DistributionVariantTargetInput,
  type GeoArticleRecord,
  type GeoMarket,
  type PublishRecordCreateInput,
} from '@geomix/shared';
import {
  createDistributionIdempotencyKey,
  createDistributionVariantJob,
  createPrShareLink,
  isPreflightBlockedError,
  publishDistributionTask,
  revokePrShareLink,
  runArticlePreflight,
  updateDistributionTask,
  type ArticleDistributionTaskItem,
} from '../../lib/distribution';
import { GatewayApiError } from '../../lib/envelope';
import { invalidateFreshness } from '../../lib/tab-freshness';
import type { UxFeedbackApi } from '../crud/ux-feedback';
import { collectPrTaskMissingFactSlots, formatDrawerError } from './studio-distribution-helpers';
import type { DistributionSession } from './use-distribution-session';

export interface UseDistributionActionsOptions {
  session: DistributionSession;
  article: GeoArticleRecord | null;
  market: GeoMarket;
  draftTitle: string;
  draftMarkdown: string;
  readOnly: boolean;
  feedback: UxFeedbackApi;
  onRefreshWallet?: () => Promise<void> | void;
  onPublishRecordsSynced?: (articleId: string) => Promise<void> | void;
  onCreatePublishRecord?: (input: PublishRecordCreateInput) => Promise<boolean | void>;
}

export function useDistributionActions({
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
}: UseDistributionActionsOptions) {
  const {
    articleMatchesContext,
    showVariantLocaleSelector,
    effectiveArticleLocale,
    variantTargetLocale,
    selectedTargets,
    ackWarnings,
    variantDrafts,
    quickRegisterUrls,
    setDrawerError,
    setPreflight,
    setPreflightLoading,
    setTasks,
    setUnitPrice,
    setSelectedTargetKeys,
    setPointsConfirmOpen,
    setGenerating,
    setActiveVariantJob,
    setSavingTaskId,
    setPublishingTaskId,
    setPublishBlockedNoticeByTask,
    setPrActionTaskId,
    setQuickRegisteringTaskId,
    setGeneratedPrShareByTask,
    setQuickRegisterUrls,
    sessionSeqRef,
    actionCtrlRef,
    taskActionCtrlsRef,
    lastVariantJobDoneCountRef,
    prevPublishingIdsRef,
    generatingRef,
    pendingVariantIdemKeyRef,
    publishingTasksRef,
    prActionTasksRef,
    savingTasksRef,
    quickRegisteringTasksRef,
    bumpPollEpoch,
    finalizeVariantJob,
    buildLocalPreflightFallback,
  } = session;

  const handleRerunPreflight = async () => {
    if (!article || !articleMatchesContext) return;
    setPublishBlockedNoticeByTask({});
    if (readOnly) {
      const fallback = buildLocalPreflightFallback();
      if (fallback) {
        setPreflight(fallback);
        if (fallback.ok) {
          feedback.notifySuccess('发布前体检已通过');
        } else {
          feedback.notifyWarning(`检测到 ${fallback.blockers.length} 项发布前硬拦截项`);
        }
      }
      return;
    }
    const seq = sessionSeqRef.current;
    const ctrl = new AbortController();
    taskActionCtrlsRef.current.add(ctrl);
    setPreflightLoading(true);
    try {
      const res = await runArticlePreflight(
        article.id,
        {
          title: draftTitle || article.title,
          contentMarkdown: draftMarkdown || article.contentMarkdown,
          ...(effectiveArticleLocale ? { targetLocale: effectiveArticleLocale } : {}),
        },
        { storage: window.sessionStorage, signal: ctrl.signal },
      );
      if (ctrl.signal.aborted || seq !== sessionSeqRef.current) return;
      setPreflight(res);
      if (res.ok) {
        feedback.notifySuccess('发布前体检已通过');
      } else {
        feedback.notifyWarning(`检测到 ${res.blockers.length} 项发布前硬拦截项`);
      }
    } catch {
      if (ctrl.signal.aborted || seq !== sessionSeqRef.current) return;
      const fallback = buildLocalPreflightFallback();
      if (fallback) setPreflight(fallback);
    } finally {
      taskActionCtrlsRef.current.delete(ctrl);
      if (!ctrl.signal.aborted && seq === sessionSeqRef.current) {
        setPreflightLoading(false);
      }
    }
  };

  const handleConfirmGenerateVariants = async () => {
    if (
      !article ||
      !articleMatchesContext ||
      selectedTargets.length === 0 ||
      readOnly ||
      generatingRef.current
    )
      return;
    generatingRef.current = true;
    const ctrl = new AbortController();
    actionCtrlRef.current = ctrl;
    const seq = sessionSeqRef.current;
    bumpPollEpoch();

    const payloadTargets: DistributionVariantTargetInput[] = selectedTargets.map((opt) => {
      const resolvedTargetLocale =
        market === 'CN'
          ? opt.targetLocale === 'zh-CN'
            ? 'zh-CN'
            : undefined
          : showVariantLocaleSelector
            ? (variantTargetLocale ?? opt.targetLocale ?? undefined)
            : (opt.targetLocale ?? undefined);
      return {
        provider: opt.provider,
        ...(opt.connectionId ? { connectionId: opt.connectionId } : {}),
        channelLabel: opt.channelLabel,
        ...(opt.targetUrlHint ? { targetUrlHint: opt.targetUrlHint } : {}),
        ...(resolvedTargetLocale ? { targetLocale: resolvedTargetLocale } : {}),
        templateKey: defaultTemplateKeyForProvider(opt.provider),
      };
    });

    setGenerating(true);
    setDrawerError(null);
    try {
      const idempotencyKey =
        pendingVariantIdemKeyRef.current ?? createDistributionIdempotencyKey('var');
      pendingVariantIdemKeyRef.current = idempotencyKey;
      const job = await createDistributionVariantJob(
        article.id,
        { targets: payloadTargets },
        { storage: window.sessionStorage, signal: ctrl.signal, idempotencyKey },
      );
      if (ctrl.signal.aborted || seq !== sessionSeqRef.current) return;

      pendingVariantIdemKeyRef.current = null;
      if (typeof job.unitPrice === 'number' && Number.isFinite(job.unitPrice)) {
        setUnitPrice(job.unitPrice);
      }
      setPointsConfirmOpen(false);
      setSelectedTargetKeys([]);
      bumpPollEpoch();

      lastVariantJobDoneCountRef.current = job.doneCount;
      setActiveVariantJob(job);

      const running = job.status === 'QUEUED' || job.status === 'RUNNING';
      if (running) {
        invalidateFreshness('points');
        void onRefreshWallet?.();
        feedback.notifySuccess(
          job.replayed
            ? '检测到相同生成任务正在进行中，已自动接续查看实时进度'
            : `已提交 ${job.total} 个渠道变体生成任务，正在后台并行生成…`,
        );
      } else {
        await finalizeVariantJob(job, article.id, seq, ctrl.signal);
      }
    } catch (err) {
      if (ctrl.signal.aborted || seq !== sessionSeqRef.current) return;
      if (err instanceof GatewayApiError && err.status >= 400 && err.status !== 504) {
        pendingVariantIdemKeyRef.current = null;
      }
      const msg = formatDrawerError(err, '生成渠道变体失败');
      setDrawerError(msg);
      feedback.notifyError(msg);
    } finally {
      if (actionCtrlRef.current === ctrl) {
        actionCtrlRef.current = null;
      }
      if (seq === sessionSeqRef.current) {
        generatingRef.current = false;
        if (!ctrl.signal.aborted) {
          setGenerating(false);
        }
      }
    }
  };

  const handleSaveVariantDraft = async (task: ArticleDistributionTaskItem) => {
    const draft = variantDrafts[task.id];
    if (!draft || readOnly || savingTasksRef.current.has(task.id)) return;
    savingTasksRef.current.add(task.id);
    const seq = sessionSeqRef.current;
    const ctrl = new AbortController();
    taskActionCtrlsRef.current.add(ctrl);
    bumpPollEpoch();
    setSavingTaskId(task.id);
    setDrawerError(null);
    try {
      const updated = await updateDistributionTask(
        task.id,
        {
          variantTitle: draft.variantTitle.trim() || task.variantTitle,
          variantMarkdown: draft.variantMarkdown,
          ...(task.mode === 'L1_API'
            ? {
                variantSlug: draft.variantSlug.trim() || null,
                variantMetaDesc: draft.variantMetaDesc.trim() || null,
                ...(draft.connectionId !== task.connectionId
                  ? { connectionId: draft.connectionId }
                  : {}),
              }
            : {}),
        },
        { storage: window.sessionStorage, signal: ctrl.signal },
      );
      if (ctrl.signal.aborted || seq !== sessionSeqRef.current) return;
      bumpPollEpoch();
      setTasks((prev) =>
        prev.map((item) => (item.id === updated.id ? { ...item, ...updated } : item)),
      );
      if (updated.preflightJson) {
        setPreflight(updated.preflightJson);
      }
      invalidateFreshness('distributions');
      feedback.notifySuccess(`已保存「${task.channelLabel}」变体修改`);
    } catch (err) {
      if (ctrl.signal.aborted || seq !== sessionSeqRef.current) return;
      const msg = formatDrawerError(err, '保存变体修改失败');
      setDrawerError(msg);
      feedback.notifyError(msg);
    } finally {
      taskActionCtrlsRef.current.delete(ctrl);
      if (seq === sessionSeqRef.current) {
        savingTasksRef.current.delete(task.id);
        if (!ctrl.signal.aborted) {
          setSavingTaskId((prev) => (prev === task.id ? null : prev));
        }
      }
    }
  };

  const handleMarkExtensionTaskReady = async (task: ArticleDistributionTaskItem) => {
    if (readOnly || savingTasksRef.current.has(task.id)) return;
    savingTasksRef.current.add(task.id);
    const seq = sessionSeqRef.current;
    const ctrl = new AbortController();
    taskActionCtrlsRef.current.add(ctrl);
    bumpPollEpoch();
    setSavingTaskId(task.id);
    setDrawerError(null);
    try {
      const updated = await updateDistributionTask(
        task.id,
        { status: 'READY_TO_PUBLISH' },
        { storage: window.sessionStorage, signal: ctrl.signal },
      );
      if (ctrl.signal.aborted || seq !== sessionSeqRef.current) return;
      bumpPollEpoch();
      setTasks((prev) =>
        prev.map((item) => (item.id === updated.id ? { ...item, ...updated } : item)),
      );
      invalidateFreshness('distributions');
      feedback.notifySuccess(`「${task.channelLabel}」已标记为待扩展拉取`);
    } catch (err) {
      if (ctrl.signal.aborted || seq !== sessionSeqRef.current) return;
      const msg = formatDrawerError(err, '更新扩展队列状态失败');
      setDrawerError(msg);
      feedback.notifyError(msg);
    } finally {
      taskActionCtrlsRef.current.delete(ctrl);
      if (seq === sessionSeqRef.current) {
        savingTasksRef.current.delete(task.id);
        if (!ctrl.signal.aborted) {
          setSavingTaskId((prev) => (prev === task.id ? null : prev));
        }
      }
    }
  };

  const handlePublishL1 = async (task: ArticleDistributionTaskItem, publishAsDraft: boolean) => {
    if (!article || readOnly || publishingTasksRef.current.has(task.id)) return;
    publishingTasksRef.current.add(task.id);
    const draft = variantDrafts[task.id];
    const targetConnectionId = draft?.connectionId ?? task.connectionId ?? undefined;
    const seq = sessionSeqRef.current;
    const ctrl = new AbortController();
    taskActionCtrlsRef.current.add(ctrl);
    bumpPollEpoch();
    setPublishingTaskId(task.id);
    setPublishBlockedNoticeByTask((prev) => {
      if (!(task.id in prev)) return prev;
      const next = { ...prev };
      delete next[task.id];
      return next;
    });
    setDrawerError(null);

    try {
      const updated = await publishDistributionTask(
        task.id,
        {
          publishAsDraft,
          ...(targetConnectionId ? { connectionId: targetConnectionId } : {}),
          acknowledgePreflightWarnings: ackWarnings,
        },
        {
          storage: window.sessionStorage,
          signal: ctrl.signal,
          idempotencyKey: createDistributionIdempotencyKey('pub'),
        },
      );
      if (ctrl.signal.aborted || seq !== sessionSeqRef.current) return;

      bumpPollEpoch();
      if (updated.status === 'PUBLISHING') {
        prevPublishingIdsRef.current.add(updated.id);
      }

      setTasks((prev) =>
        prev.map((item) => (item.id === updated.id ? { ...item, ...updated } : item)),
      );
      invalidateFreshness('distributions');

      if (updated.status === 'PUBLISHED') {
        feedback.notifySuccess('已上线发布，正在同步发布记录');
        invalidateFreshness('publish-records', 'articles');
        void onPublishRecordsSynced?.(article.id);
        void onRefreshWallet?.();
      } else if (updated.status === 'DRAFT_PUSHED') {
        feedback.notifySuccess('已推送为站点草稿');
      } else {
        feedback.notifySuccess(
          publishAsDraft
            ? '已提交草稿推送任务，正在同步状态…'
            : '已提交正式发布任务，正在同步状态…',
        );
      }
    } catch (err) {
      if (ctrl.signal.aborted || seq !== sessionSeqRef.current) return;
      if (isPreflightBlockedError(err)) {
        const nextPreflight: DistributionPreflightResult = err.preflight ?? {
          ok: false,
          blockers: err.blockers,
          warnings: err.warnings,
        };
        setPreflight(nextPreflight);
        setPublishBlockedNoticeByTask((prev) => ({
          ...prev,
          [task.id]:
            err.message || '发布前校验未通过，请先返回编辑器补填缺失事实，或勾选风险确认后再推送。',
        }));
        feedback.notifyWarning('发布已被体检门禁拦截，请查看 Step 1 拦截明细');
        return;
      }
      const msg = formatDrawerError(err, '触发站点推送失败');
      setDrawerError(msg);
      feedback.notifyError(msg);
    } finally {
      taskActionCtrlsRef.current.delete(ctrl);
      if (seq === sessionSeqRef.current) {
        publishingTasksRef.current.delete(task.id);
        if (!ctrl.signal.aborted) {
          setPublishingTaskId((prev) => (prev === task.id ? null : prev));
        }
      }
    }
  };

  const handleQuickRegisterUrl = async (task: ArticleDistributionTaskItem) => {
    if (
      !article ||
      readOnly ||
      !onCreatePublishRecord ||
      quickRegisteringTasksRef.current.has(task.id)
    ) {
      return;
    }
    const rawUrl = (quickRegisterUrls[task.id] ?? '').trim();
    if (!isSafeDistributionHttpUrl(rawUrl)) {
      feedback.notifyWarning('请输入有效的 http:// 或 https:// 已发链接');
      return;
    }
    quickRegisteringTasksRef.current.add(task.id);
    const seq = sessionSeqRef.current;
    setQuickRegisteringTaskId(task.id);
    try {
      const ok = await onCreatePublishRecord({
        channel: task.channelLabel.trim().slice(0, 60),
        publishedUrl: rawUrl,
        autoRetest: { enabled: true },
      });
      if (seq !== sessionSeqRef.current) return;
      if (ok !== false) {
        setQuickRegisterUrls((prev) => ({ ...prev, [task.id]: '' }));
        invalidateFreshness('publish-records', 'distributions', 'articles');
        void onPublishRecordsSynced?.(article.id);
      }
    } finally {
      if (seq === sessionSeqRef.current) {
        quickRegisteringTasksRef.current.delete(task.id);
        setQuickRegisteringTaskId((prev) => (prev === task.id ? null : prev));
      }
    }
  };

  const executeCreatePrShare = async (
    task: ArticleDistributionTaskItem,
    allowIncompleteDraft = false,
  ) => {
    if (readOnly || prActionTasksRef.current.has(task.id)) return;
    prActionTasksRef.current.add(task.id);
    const seq = sessionSeqRef.current;
    const ctrl = new AbortController();
    taskActionCtrlsRef.current.add(ctrl);
    bumpPollEpoch();
    setPrActionTaskId(task.id);
    setDrawerError(null);
    try {
      const res = await createPrShareLink(
        task.id,
        allowIncompleteDraft ? { ttlDays: 30, allowIncompleteDraft: true } : { ttlDays: 30 },
        { storage: window.sessionStorage, signal: ctrl.signal },
      );
      if (ctrl.signal.aborted || seq !== sessionSeqRef.current) return;
      bumpPollEpoch();
      setGeneratedPrShareByTask((prev) => ({
        ...prev,
        [task.id]: { shareUrl: res.shareUrl, expiresAt: res.expiresAt },
      }));
      setTasks((prev) =>
        prev.map((item) =>
          item.id === task.id
            ? { ...item, shareLinkActive: true, shareExpiresAt: res.expiresAt }
            : item,
        ),
      );
      invalidateFreshness('distributions');
      feedback.notifySuccess('已生成 30 天免登录外部供稿链接');
    } catch (err) {
      if (ctrl.signal.aborted || seq !== sessionSeqRef.current) return;
      const msg = formatDrawerError(err, '生成外部供稿链接失败');
      setDrawerError(msg);
      feedback.notifyError(msg);
    } finally {
      taskActionCtrlsRef.current.delete(ctrl);
      if (seq === sessionSeqRef.current) {
        prActionTasksRef.current.delete(task.id);
        if (!ctrl.signal.aborted) {
          setPrActionTaskId((prev) => (prev === task.id ? null : prev));
        }
      }
    }
  };

  const handleCreatePrShare = (task: ArticleDistributionTaskItem) => {
    if (readOnly || prActionTasksRef.current.has(task.id)) return;
    const missingSlots = collectPrTaskMissingFactSlots(task, variantDrafts[task.id]);
    if (missingSlots.length === 0) {
      void executeCreatePrShare(task, false);
      return;
    }
    const seq = sessionSeqRef.current;
    const sampleText = missingSlots
      .slice(0, 3)
      .map((slot) => slot.raw)
      .join('、');
    feedback.confirm({
      title: '协作包仍含未补全参数，确定对外分享？',
      content: `当前参考正文包含 ${missingSlots.length} 处未补全占位符（如 ${sampleText}），外部供稿页将标注「未完稿」状态。建议先补填真实数据并保存后再分享。`,
      okText: '仍以未完稿分享',
      cancelText: '返回补填',
      onOk: async () => {
        if (seq !== sessionSeqRef.current) return;
        await executeCreatePrShare(task, true);
      },
    });
  };

  const handleRevokePrShare = (task: ArticleDistributionTaskItem) => {
    if (readOnly || prActionTasksRef.current.has(task.id)) return;
    const seq = sessionSeqRef.current;
    feedback.confirm({
      title: '确认撤销外部供稿链接？',
      content: '撤销后该免登录链接将立即返回 404，外部媒体或 KOL 将无法继续打开或回传链接。',
      okText: '确认撤销',
      cancelText: '取消',
      okButtonProps: { danger: true },
      onOk: async () => {
        if (seq !== sessionSeqRef.current || prActionTasksRef.current.has(task.id)) return;
        prActionTasksRef.current.add(task.id);
        const ctrl = new AbortController();
        taskActionCtrlsRef.current.add(ctrl);
        bumpPollEpoch();
        setPrActionTaskId(task.id);
        try {
          await revokePrShareLink(task.id, {
            storage: window.sessionStorage,
            signal: ctrl.signal,
          });
          if (ctrl.signal.aborted || seq !== sessionSeqRef.current) return;
          bumpPollEpoch();
          setGeneratedPrShareByTask((prev) => {
            const next = { ...prev };
            delete next[task.id];
            return next;
          });
          setTasks((prev) =>
            prev.map((item) =>
              item.id === task.id
                ? { ...item, shareLinkActive: false, shareExpiresAt: null }
                : item,
            ),
          );
          invalidateFreshness('distributions');
          feedback.notifySuccess('已撤销外部供稿链接');
        } catch (err) {
          if (ctrl.signal.aborted || seq !== sessionSeqRef.current) return;
          feedback.notifyError(formatDrawerError(err, '撤销供稿链接失败'));
        } finally {
          taskActionCtrlsRef.current.delete(ctrl);
          if (seq === sessionSeqRef.current) {
            prActionTasksRef.current.delete(task.id);
            if (!ctrl.signal.aborted) {
              setPrActionTaskId((prev) => (prev === task.id ? null : prev));
            }
          }
        }
      },
    });
  };

  return {
    handleRerunPreflight,
    handleConfirmGenerateVariants,
    handleSaveVariantDraft,
    handleMarkExtensionTaskReady,
    handlePublishL1,
    handleQuickRegisterUrl,
    handleCreatePrShare,
    handleRevokePrShare,
  };
}
