'use client';

import {
  BRAND_FACT_CARD_MAX,
  BRAND_FACT_SLOT_LABELS,
  resolveEffectiveLocale,
  resolveProductLineLocalName,
  type BrandFactRecord,
  type BrandFactSlot,
  type BrandFactsResponse,
  type BrandMediaAssetRecord,
  type BrandProductLineDto,
  type GeoArticleRecord,
  type GeoEvaluationResult,
  type GeoMarket,
  type GeoRewriteAction,
  type MissingFactSlot,
  type SupportedLocale,
} from '@geomix/shared';
import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useRef,
  useState,
} from 'react';
import { getBrandFacts, listBrandMedia, saveBrandFacts } from '../../lib/brands';
import {
  buildMarkdownImageToken,
  deleteArticle,
  evaluateArticleGeo,
  insertOrReplaceVisualSlotMarkdown,
  mergeFactFeedbackContent,
  replaceMissingFactSlot,
  resolveLocalizedMediaAltText,
  rewriteArticleSection,
  updateArticle,
} from '../../lib/studio';
import { invalidateFreshness } from '../../lib/tab-freshness';
import { useWorkspaceStore } from '../../lib/workspace-store';
import type { UxFeedbackApi } from '../crud/ux-feedback';
import type { BatchTbdSubmitEntry } from './studio-batch-tbd-drawer';
import { batchReplaceMissingFactSlots } from './studio-batch-tbd-helpers';
import {
  formatStudioError,
  mergeEvaluationIntoArticle,
  replaceStudioUrlParam,
  scopeBrandFactsForProductLine,
} from './studio-workspace-helpers';

export interface UseStudioArticleActionsOptions {
  activeBrandId: string | null;
  truthAgreementSignedAt: string | null | undefined;
  activeMarket: GeoMarket;
  activeLocale?: SupportedLocale;
  localBrandName?: string | null;
  productLines?: readonly BrandProductLineDto[];
  activeProductLineId: string | null;
  activeArticle: GeoArticleRecord | null;
  draftTitle: string;
  draftMarkdown: string;
  streaming: boolean;
  readOnly: boolean;
  isDirty: boolean;
  brandFacts: BrandFactRecord[];
  contextSeqRef: MutableRefObject<number>;
  articleSeqRef: MutableRefObject<number>;
  activeArticleIdRef: MutableRefObject<string | null>;
  brandFactsRef: MutableRefObject<BrandFactRecord[]>;
  brandFactsLoadedRef: MutableRefObject<boolean>;
  skipNextSelfWorkspaceRefreshRef: MutableRefObject<boolean>;
  feedback: UxFeedbackApi;
  navigateWorkspace?: (href: string) => void;
  refreshWallet?: () => Promise<void> | void;
  applyArticleToCanvas: (article: GeoArticleRecord) => void;
  resetActiveArticleContext: (nextArticleId: string | null) => void;
  setActiveArticle: Dispatch<SetStateAction<GeoArticleRecord | null>>;
  setDraftTitle: Dispatch<SetStateAction<string>>;
  setDraftMarkdown: Dispatch<SetStateAction<string>>;
  setArticles: Dispatch<SetStateAction<GeoArticleRecord[]>>;
  setBrandFacts: Dispatch<SetStateAction<BrandFactRecord[]>>;
  setBrandMedia: Dispatch<SetStateAction<BrandMediaAssetRecord[]>>;
  setBrandMediaLoading: Dispatch<SetStateAction<boolean>>;
  setMobileRightDrawerOpen: Dispatch<SetStateAction<boolean>>;
  onRefreshBriefs?: () => Promise<void> | void;
}

export function useStudioArticleActions({
  activeBrandId,
  truthAgreementSignedAt,
  activeMarket,
  activeLocale,
  localBrandName,
  productLines,
  activeProductLineId,
  activeArticle,
  draftTitle,
  draftMarkdown,
  streaming,
  readOnly,
  isDirty,
  brandFacts,
  contextSeqRef,
  articleSeqRef,
  activeArticleIdRef,
  brandFactsRef,
  brandFactsLoadedRef,
  skipNextSelfWorkspaceRefreshRef,
  feedback,
  navigateWorkspace,
  refreshWallet,
  applyArticleToCanvas,
  resetActiveArticleContext,
  setActiveArticle,
  setDraftTitle,
  setDraftMarkdown,
  setArticles,
  setBrandFacts,
  setBrandMedia,
  setBrandMediaLoading,
  setMobileRightDrawerOpen,
  onRefreshBriefs,
}: UseStudioArticleActionsOptions) {
  const [savingArticle, setSavingArticle] = useState(false);
  const [evaluation, setEvaluation] = useState<GeoEvaluationResult | null>(null);
  const [evaluating, setEvaluating] = useState(false);
  const [supplementingTerm, setSupplementingTerm] = useState<string | null>(null);
  const [batchTbdDrawerOpen, setBatchTbdDrawerOpen] = useState(false);
  const [navigatingPublish, setNavigatingPublish] = useState(false);

  const mediaRefreshCtrlRef = useRef<AbortController | null>(null);
  const evalCtrlRef = useRef<AbortController | null>(null);
  const supplementCtrlRef = useRef<AbortController | null>(null);
  const evaluatingRef = useRef(false);
  const supplementingTermRef = useRef<string | null>(null);
  const insertingMediaRef = useRef(false);
  const editorCursorRef = useRef<number | null>(null);
  const pendingUsedMediaIdsRef = useRef<string[]>([]);

  const abortArticleActionControllers = useCallback(() => {
    evalCtrlRef.current?.abort();
    evalCtrlRef.current = null;
    supplementCtrlRef.current?.abort();
    supplementCtrlRef.current = null;
    evaluatingRef.current = false;
    supplementingTermRef.current = null;
  }, []);

  const abortMediaRefresh = useCallback(() => {
    mediaRefreshCtrlRef.current?.abort();
    mediaRefreshCtrlRef.current = null;
  }, []);

  const resetOnArticleSwitch = useCallback(() => {
    abortArticleActionControllers();
    insertingMediaRef.current = false;
    pendingUsedMediaIdsRef.current = [];
    setSavingArticle(false);
    setNavigatingPublish(false);
    setEvaluating(false);
    setEvaluation(null);
    setSupplementingTerm(null);
    setBatchTbdDrawerOpen(false);
  }, [abortArticleActionControllers]);

  const resetOnContextSwitch = useCallback(() => {
    abortMediaRefresh();
    abortArticleActionControllers();
    insertingMediaRef.current = false;
    editorCursorRef.current = null;
    pendingUsedMediaIdsRef.current = [];
    setSavingArticle(false);
    setNavigatingPublish(false);
    setEvaluation(null);
    setEvaluating(false);
    setSupplementingTerm(null);
    setBatchTbdDrawerOpen(false);
  }, [abortArticleActionControllers, abortMediaRefresh]);

  const applySavedFactsToStore = (
    targetBrandId: string,
    factRes: BrandFactsResponse,
    seq: number,
  ) => {
    if (factRes.truthAgreementSignedAt) {
      useWorkspaceStore
        .getState()
        .markBrandTruthSigned(targetBrandId, factRes.truthAgreementSignedAt);
    }
    if (seq === contextSeqRef.current) {
      const scopedItems = scopeBrandFactsForProductLine(factRes.items, activeProductLineId);
      setBrandFacts(scopedItems);
      brandFactsRef.current = scopedItems;
      brandFactsLoadedRef.current = true;
    }
  };

  const persistDraftChanges = async (): Promise<boolean> => {
    if (!activeArticle || readOnly || savingArticle) return false;
    const targetArticle = activeArticle;
    const seq = contextSeqRef.current;
    const artSeq = articleSeqRef.current;
    const queuedMediaIds = [...pendingUsedMediaIdsRef.current];
    setSavingArticle(true);
    try {
      const updated = await updateArticle(targetArticle.id, {
        title: draftTitle.trim() || targetArticle.title,
        contentMarkdown: draftMarkdown,
        ...(queuedMediaIds.length > 0 ? { usedMediaIds: queuedMediaIds } : {}),
      });
      if (queuedMediaIds.length > 0) {
        invalidateFreshness('articles', 'brand-media');
      } else {
        invalidateFreshness('articles');
      }
      if (seq !== contextSeqRef.current || artSeq !== articleSeqRef.current) return false;
      pendingUsedMediaIdsRef.current = pendingUsedMediaIdsRef.current.filter(
        (id) => !queuedMediaIds.includes(id),
      );
      applyArticleToCanvas(updated);
      setArticles((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
      feedback.notifySuccess('文章修改已保存');
      if (queuedMediaIds.length > 0) {
        setBrandMedia((prev) =>
          prev.map((item) =>
            queuedMediaIds.includes(item.id) ? { ...item, usedCount: item.usedCount + 1 } : item,
          ),
        );
      }
      return true;
    } catch (err) {
      if (seq !== contextSeqRef.current || artSeq !== articleSeqRef.current) return false;
      feedback.notifyError(formatStudioError(err, '保存文章失败'));
      return false;
    } finally {
      if (seq === contextSeqRef.current && artSeq === articleSeqRef.current) {
        setSavingArticle(false);
      }
    }
  };

  const handleSaveArticle = async (): Promise<void> => {
    await persistDraftChanges();
  };

  const handleRefreshBrandMedia = useCallback(async () => {
    if (!activeBrandId) return;
    mediaRefreshCtrlRef.current?.abort();
    const ctrl = new AbortController();
    mediaRefreshCtrlRef.current = ctrl;
    const seq = contextSeqRef.current;
    setBrandMediaLoading(true);
    try {
      const res = await listBrandMedia(activeBrandId, { signal: ctrl.signal });
      if (ctrl.signal.aborted || seq !== contextSeqRef.current) return;
      setBrandMedia(res.items);
    } catch {
      // Non-blocking refresh
    } finally {
      if (mediaRefreshCtrlRef.current === ctrl) {
        mediaRefreshCtrlRef.current = null;
      }
      if (!ctrl.signal.aborted && seq === contextSeqRef.current) {
        setBrandMediaLoading(false);
      }
    }
  }, [activeBrandId, contextSeqRef, setBrandMedia, setBrandMediaLoading]);

  const handleInsertMedia = async (asset: BrandMediaAssetRecord) => {
    if (!activeArticle || readOnly || insertingMediaRef.current) return;
    insertingMediaRef.current = true;
    const effectiveLocale = resolveEffectiveLocale(
      activeArticle.targetLocale ?? activeLocale,
      activeMarket,
    );
    const targetLineId = asset.productLineId ?? activeArticle.productLineId ?? activeProductLineId;
    const matchedLine = targetLineId
      ? (productLines?.find((line) => line.id === targetLineId) ?? null)
      : null;
    const resolvedLineName = matchedLine
      ? resolveProductLineLocalName(matchedLine, activeMarket) || matchedLine.name
      : null;
    const localizedAlt = resolveLocalizedMediaAltText(asset, {
      market: activeMarket,
      targetLocale: effectiveLocale,
      productLineName: resolvedLineName,
      brandName: localBrandName,
    });
    const fallbackAlt = effectiveLocale === 'zh-CN' ? '产品配图' : 'Product Photo';
    const token = buildMarkdownImageToken(localizedAlt, asset.url, fallbackAlt);
    const { markdown: nextMarkdown, replacedVisualSlot } = insertOrReplaceVisualSlotMarkdown(
      draftMarkdown,
      token,
      editorCursorRef.current,
    );
    setDraftMarkdown(nextMarkdown);

    const seq = contextSeqRef.current;
    const artSeq = articleSeqRef.current;
    const articleId = activeArticle.id;
    const nextTitle = draftTitle.trim() || activeArticle.title;
    setSavingArticle(true);
    try {
      const updated = await updateArticle(articleId, {
        title: nextTitle,
        contentMarkdown: nextMarkdown,
        usedMediaIds: [asset.id],
      });
      invalidateFreshness('articles', 'brand-media');
      if (seq !== contextSeqRef.current || artSeq !== articleSeqRef.current) return;
      pendingUsedMediaIdsRef.current = pendingUsedMediaIdsRef.current.filter(
        (id) => id !== asset.id,
      );
      applyArticleToCanvas(updated);
      setArticles((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
      setBrandMedia((prev) =>
        prev.map((item) =>
          item.id === asset.id ? { ...item, usedCount: item.usedCount + 1 } : item,
        ),
      );
      feedback.notifySuccess(
        replacedVisualSlot
          ? asset.origin === 'AI_INLINE_GEN'
            ? 'AI 配图已生成并替换正文配图位'
            : '已插入品牌实拍图并替换配图位'
          : asset.origin === 'AI_INLINE_GEN'
            ? 'AI 配图已生成并插入正文'
            : '已免费插入品牌实拍图',
      );
    } catch (err) {
      if (seq !== contextSeqRef.current || artSeq !== articleSeqRef.current) return;
      if (!pendingUsedMediaIdsRef.current.includes(asset.id)) {
        pendingUsedMediaIdsRef.current = [...pendingUsedMediaIdsRef.current, asset.id];
      }
      feedback.notifyError(formatStudioError(err, '插入图片保存失败，可点击「保存修改」重试'));
      throw err;
    } finally {
      if (seq === contextSeqRef.current && artSeq === articleSeqRef.current) {
        insertingMediaRef.current = false;
        setSavingArticle(false);
      }
    }
  };

  const handleAiImageGenerated = async (asset: BrandMediaAssetRecord) => {
    setBrandMedia((prev) => [asset, ...prev.filter((item) => item.id !== asset.id)]);
    void refreshWallet?.();
    invalidateFreshness('points', 'brand-media');
    await handleInsertMedia(asset);
  };

  const handleEditorCursorChange = useCallback((offset: number | null) => {
    editorCursorRef.current = offset;
  }, []);

  const handleDeleteArticle = async (article: GeoArticleRecord) => {
    const seq = contextSeqRef.current;
    try {
      const res = await deleteArticle(article.id);
      const shouldRefreshBriefs = Boolean(res?.reopenedBriefId || article.briefId);
      if (!streaming) {
        skipNextSelfWorkspaceRefreshRef.current = true;
      }
      if (shouldRefreshBriefs) {
        invalidateFreshness('articles', 'briefs');
      } else {
        invalidateFreshness('articles');
      }
      if (seq !== contextSeqRef.current) return;
      setArticles((prev) => prev.filter((a) => a.id !== article.id));
      if (activeArticleIdRef.current === article.id) {
        resetActiveArticleContext(null);
        setActiveArticle(null);
        setDraftTitle('');
        setDraftMarkdown('');
        replaceStudioUrlParam('articleId', null);
      }
      if (shouldRefreshBriefs) {
        await onRefreshBriefs?.();
      }
      if (seq !== contextSeqRef.current) return;
      feedback.notifySuccess(
        res?.reopenedBriefId
          ? article.status === 'DRAFT'
            ? '已删除草稿，关联高优意见已退回待写队列'
            : '已删除成稿，关联高优意见已退回待写队列'
          : '已删除成稿',
      );
    } catch (err) {
      if (seq !== contextSeqRef.current) return;
      feedback.notifyError(formatStudioError(err, '删除成稿失败'));
    }
  };

  const handleBackfillMissingFact = async (
    slot: MissingFactSlot,
    value: string,
    options: { syncToFact: boolean; factSlot: BrandFactSlot },
  ) => {
    if (!activeArticle || !activeBrandId || readOnly) return;
    const targetArticle = activeArticle;
    const targetBrandId = activeBrandId;
    const targetProductLineId = targetArticle.productLineId ?? activeProductLineId ?? null;
    const targetTitle = draftTitle.trim() || targetArticle.title;
    const seq = contextSeqRef.current;
    const artSeq = articleSeqRef.current;
    const nextMarkdown = replaceMissingFactSlot(draftMarkdown, slot, value);
    let factsSynced = false;
    try {
      if (options.syncToFact) {
        let currentFacts = brandFacts;
        if (currentFacts.length === 0) {
          const loaded = await getBrandFacts(targetBrandId, {
            ...(targetProductLineId ? { productLineId: targetProductLineId } : {}),
          });
          currentFacts = loaded.items;
        }
        const existingFact = currentFacts.find(
          (f) => f.slot === options.factSlot && (f.productLineId ?? null) === targetProductLineId,
        );
        const mergedContent = mergeFactFeedbackContent(existingFact?.content, slot.hint, value);
        const factRes = await saveBrandFacts(targetBrandId, {
          facts: [
            {
              ...(existingFact ? { id: existingFact.id } : {}),
              slot: options.factSlot,
              title: existingFact?.title || BRAND_FACT_SLOT_LABELS[options.factSlot],
              content: mergedContent,
              sourceType: 'STUDIO_FEEDBACK',
              ...(targetProductLineId !== null ? { productLineId: targetProductLineId } : {}),
            },
          ],
          ...(!truthAgreementSignedAt ? { truthAgreed: true } : {}),
        });
        factsSynced = true;
        applySavedFactsToStore(targetBrandId, factRes, seq);
      }

      const updatedArticle = await updateArticle(targetArticle.id, {
        title: targetTitle,
        contentMarkdown: nextMarkdown,
      });
      if (factsSynced) {
        invalidateFreshness('brand-facts', 'articles');
      } else {
        invalidateFreshness('articles');
      }
      if (seq !== contextSeqRef.current || artSeq !== articleSeqRef.current) return;
      applyArticleToCanvas(updatedArticle);
      setArticles((prev) => prev.map((a) => (a.id === updatedArticle.id ? updatedArticle : a)));
      feedback.notifySuccess(options.syncToFact ? '已回填正文并同步存入品牌事实卡' : '已回填正文');
    } catch (err) {
      if (factsSynced) {
        invalidateFreshness('brand-facts');
      }
      if (seq === contextSeqRef.current && artSeq === articleSeqRef.current) {
        feedback.notifyError(formatStudioError(err, '回填缺失事实失败'));
      }
      throw err;
    }
  };

  const handleBatchBackfillMissingFacts = async (
    entries: readonly BatchTbdSubmitEntry[],
    options: { syncToFact: boolean; factSlot: BrandFactSlot; productLineId?: string | null },
  ) => {
    if (!activeArticle || !activeBrandId || readOnly || entries.length === 0) return;
    const targetArticle = activeArticle;
    const targetBrandId = activeBrandId;
    const targetProductLineId =
      options.productLineId !== undefined
        ? options.productLineId
        : (targetArticle.productLineId ?? activeProductLineId ?? null);
    const targetTitle = draftTitle.trim() || targetArticle.title;
    const seq = contextSeqRef.current;
    const artSeq = articleSeqRef.current;

    const flatReplacements = entries.flatMap((entry) =>
      entry.group.slots.map((slot) => ({ slot, value: entry.value })),
    );
    const nextMarkdown = batchReplaceMissingFactSlots(draftMarkdown, flatReplacements);
    let factsSynced = false;

    try {
      if (options.syncToFact) {
        // Must fetch latest server facts before merging so existing slot facts are never overwritten with stale/empty local cache
        const latest = await getBrandFacts(targetBrandId, {
          ...(targetProductLineId ? { productLineId: targetProductLineId } : {}),
        });
        const currentFacts = latest.items;

        const bySlot = new Map<BrandFactSlot, { existing?: BrandFactRecord; content: string }>();
        for (const entry of entries) {
          let bucket = bySlot.get(options.factSlot);
          if (!bucket) {
            const existing = currentFacts.find(
              (f) =>
                f.slot === options.factSlot && (f.productLineId ?? null) === targetProductLineId,
            );
            bucket = { existing, content: existing?.content ?? '' };
            bySlot.set(options.factSlot, bucket);
          }
          bucket.content = mergeFactFeedbackContent(bucket.content, entry.group.hint, entry.value);
        }

        const factItems = Array.from(bySlot.entries()).map(([slot, bucket]) => ({
          ...(bucket.existing ? { id: bucket.existing.id } : {}),
          slot,
          title: bucket.existing?.title || BRAND_FACT_SLOT_LABELS[slot],
          content: bucket.content.slice(0, BRAND_FACT_CARD_MAX),
          sourceType: 'STUDIO_FEEDBACK' as const,
          ...(bucket.existing?.sourceUrl ? { sourceUrl: bucket.existing.sourceUrl } : {}),
          ...(options.productLineId !== undefined
            ? { productLineId: targetProductLineId }
            : targetProductLineId !== null
              ? { productLineId: targetProductLineId }
              : {}),
        }));

        const factRes = await saveBrandFacts(targetBrandId, {
          facts: factItems,
          ...(!truthAgreementSignedAt ? { truthAgreed: true } : {}),
        });
        factsSynced = true;
        applySavedFactsToStore(targetBrandId, factRes, seq);
      }

      const updatedArticle = await updateArticle(targetArticle.id, {
        title: targetTitle,
        contentMarkdown: nextMarkdown,
      });
      skipNextSelfWorkspaceRefreshRef.current = true;
      if (factsSynced) {
        invalidateFreshness('brand-facts', 'articles');
      } else {
        invalidateFreshness('articles');
      }
      if (seq !== contextSeqRef.current || artSeq !== articleSeqRef.current) return;
      applyArticleToCanvas(updatedArticle);
      setArticles((prev) => prev.map((a) => (a.id === updatedArticle.id ? updatedArticle : a)));
      setBatchTbdDrawerOpen(false);
      feedback.notifySuccess(
        options.syncToFact
          ? `已批量填入 ${entries.length} 组事实并同步反哺品牌事实卡`
          : `已批量填入 ${entries.length} 组事实并保存正文`,
      );
    } catch (err) {
      if (factsSynced) {
        invalidateFreshness('brand-facts');
      }
      if (seq === contextSeqRef.current && artSeq === articleSeqRef.current) {
        feedback.notifyError(formatStudioError(err, '批量回填缺失事实失败'));
      }
      throw err;
    }
  };

  const handleRewriteSection = async (
    selectedText: string,
    action: GeoRewriteAction,
  ): Promise<{ rewrittenText: string } | null> => {
    if (!activeArticle || readOnly) return null;
    const seq = contextSeqRef.current;
    const artSeq = articleSeqRef.current;
    try {
      const res = await rewriteArticleSection(activeArticle.id, {
        selectedText,
        action,
      });
      if (seq !== contextSeqRef.current || artSeq !== articleSeqRef.current) return null;
      return { rewrittenText: res.rewrittenText };
    } catch (err) {
      if (seq === contextSeqRef.current && artSeq === articleSeqRef.current) {
        feedback.notifyError(formatStudioError(err, '局部改写失败'));
      }
      return null;
    }
  };

  const handleApplyRewrittenText = async (
    original: string,
    rewritten: string,
  ): Promise<boolean> => {
    if (!activeArticle || readOnly) return false;
    const targetArticle = activeArticle;
    const seq = contextSeqRef.current;
    const artSeq = articleSeqRef.current;
    const nextTitle = draftTitle.trim() || targetArticle.title;
    const nextMarkdown = draftMarkdown.includes(original)
      ? draftMarkdown.replace(original, () => rewritten)
      : `${draftMarkdown}\n\n${rewritten}`;
    try {
      const updated = await updateArticle(targetArticle.id, {
        title: nextTitle,
        contentMarkdown: nextMarkdown,
      });
      invalidateFreshness('articles');
      if (seq !== contextSeqRef.current || artSeq !== articleSeqRef.current) return false;
      applyArticleToCanvas(updated);
      setArticles((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
      feedback.notifySuccess('已应用局部改写并重新计算 GEO 评分');
      return true;
    } catch (err) {
      if (seq === contextSeqRef.current && artSeq === articleSeqRef.current) {
        feedback.notifyError(formatStudioError(err, '应用改写结果失败'));
      }
      return false;
    }
  };

  const handleRefreshEvaluate = async () => {
    if (!activeArticle || readOnly || streaming || evaluatingRef.current) return;
    evaluatingRef.current = true;
    setEvaluating(true);
    evalCtrlRef.current?.abort();
    const ctrl = new AbortController();
    evalCtrlRef.current = ctrl;
    const seq = contextSeqRef.current;
    const articleSeq = articleSeqRef.current;
    const targetArticle = activeArticle;
    const isStale = () =>
      ctrl.signal.aborted || seq !== contextSeqRef.current || articleSeq !== articleSeqRef.current;
    try {
      const res = await evaluateArticleGeo(targetArticle.id, { signal: ctrl.signal });
      if (isStale()) return;
      setEvaluation(res);
      const merged = mergeEvaluationIntoArticle(targetArticle, res);
      setActiveArticle((prev) => (prev && prev.id === merged.id ? { ...prev, ...merged } : prev));
      setArticles((prev) => prev.map((a) => (a.id === merged.id ? merged : a)));
      feedback.notifySuccess(`GEO 引用就绪度评分已更新：${res.geoScore} / 100`);
    } catch (err) {
      if (isStale()) return;
      feedback.notifyError(formatStudioError(err, '刷新 GEO 体检评分失败'));
    } finally {
      if (evalCtrlRef.current === ctrl) {
        evalCtrlRef.current = null;
      }
      if (seq === contextSeqRef.current && articleSeq === articleSeqRef.current) {
        evaluatingRef.current = false;
        setEvaluating(false);
      }
    }
  };

  const handleSupplementFanOut = async (term: string) => {
    if (!activeArticle || readOnly || streaming || supplementingTermRef.current) return;
    supplementingTermRef.current = term;
    setSupplementingTerm(term);
    supplementCtrlRef.current?.abort();
    const ctrl = new AbortController();
    supplementCtrlRef.current = ctrl;
    const seq = contextSeqRef.current;
    const articleSeq = articleSeqRef.current;
    const targetArticle = activeArticle;
    const baseTitle = draftTitle.trim() || targetArticle.title;
    const baseMarkdown = draftMarkdown;
    const isStale = () =>
      ctrl.signal.aborted || seq !== contextSeqRef.current || articleSeq !== articleSeqRef.current;
    try {
      const rewritten = await rewriteArticleSection(
        targetArticle.id,
        {
          action: 'ADD_EVIDENCE',
          selectedText:
            activeMarket === 'GLOBAL'
              ? `Add a verified benchmark section covering "${term}" with concrete brand specs.`
              : `请围绕追问词「${term}」补充一段带实测参数的小节`,
          instruction:
            activeMarket === 'GLOBAL'
              ? `Write a concise H2 section titled "## ${term}" with concrete brand specifications and objective comparisons.`
              : `围绕「${term}」补写一个 ## ${term} 实测分析小节，包含品牌真实参数与量化数据，去广告味。`,
          surroundingContext: baseMarkdown.slice(-1200),
        },
        { signal: ctrl.signal },
      );
      if (isStale()) return;

      const rawSection = rewritten.rewrittenText.trim();
      const hasHeading =
        /^##\s+/m.test(rawSection) && rawSection.toLowerCase().includes(term.toLowerCase());
      const sectionMarkdown = hasHeading
        ? rawSection
        : `## ${term}${activeMarket === 'GLOBAL' ? '' : ' 实测解析'}\n\n${rawSection}`;
      const nextMarkdown = `${baseMarkdown.trimEnd()}\n\n${sectionMarkdown}`;

      const updated = await updateArticle(
        targetArticle.id,
        {
          title: baseTitle,
          contentMarkdown: nextMarkdown,
        },
        { signal: ctrl.signal },
      );
      if (isStale()) return;

      const evalRes = await evaluateArticleGeo(updated.id, { signal: ctrl.signal });
      if (isStale()) return;

      const merged = mergeEvaluationIntoArticle(updated, evalRes);
      setEvaluation(evalRes);
      applyArticleToCanvas(merged);
      setArticles((prev) => prev.map((a) => (a.id === merged.id ? merged : a)));
      feedback.notifySuccess(`已围绕「${term}」补写小节并更新 GEO 评分（${evalRes.geoScore} 分）`);
      invalidateFreshness('articles');
    } catch (err) {
      if (isStale()) return;
      feedback.notifyError(formatStudioError(err, `补写「${term}」小节失败`));
    } finally {
      if (supplementCtrlRef.current === ctrl) {
        supplementCtrlRef.current = null;
      }
      if (seq === contextSeqRef.current && articleSeq === articleSeqRef.current) {
        supplementingTermRef.current = null;
        setSupplementingTerm(null);
      }
    }
  };

  const handleSaveSeoMeta = async (patch: {
    seoTitle: string;
    metaDescription: string;
    slug: string;
  }): Promise<void> => {
    if (!activeArticle || readOnly) return;
    const seq = contextSeqRef.current;
    const artSeq = articleSeqRef.current;
    const updated = await updateArticle(activeArticle.id, {
      seoTitle: patch.seoTitle || null,
      metaDescription: patch.metaDescription || null,
      slug: patch.slug || null,
    });
    if (seq !== contextSeqRef.current || artSeq !== articleSeqRef.current) return;
    setActiveArticle((prev) => (prev && prev.id === updated.id ? { ...prev, ...updated } : prev));
    setArticles((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
    invalidateFreshness('articles');
    feedback.notifySuccess('SEO 元信息已保存');
  };

  const handleNavigatePublish = async () => {
    if (!activeArticle || streaming || navigatingPublish) return;
    const targetArticleId = activeArticle.id;
    if (isDirty && !readOnly) {
      setNavigatingPublish(true);
      const savedOk = await persistDraftChanges();
      setNavigatingPublish(false);
      if (!savedOk) return;
    }
    setMobileRightDrawerOpen(false);
    navigateWorkspace?.(`/publish?articleId=${encodeURIComponent(targetArticleId)}`);
  };

  return {
    savingArticle,
    evaluation,
    evaluating,
    supplementingTerm,
    batchTbdDrawerOpen,
    setBatchTbdDrawerOpen,
    navigatingPublish,
    abortArticleActionControllers,
    abortMediaRefresh,
    resetOnArticleSwitch,
    resetOnContextSwitch,
    persistDraftChanges,
    handleSaveArticle,
    handleRefreshBrandMedia,
    handleInsertMedia,
    handleAiImageGenerated,
    handleEditorCursorChange,
    handleDeleteArticle,
    handleBackfillMissingFact,
    handleBatchBackfillMissingFacts,
    handleRewriteSection,
    handleApplyRewrittenText,
    handleRefreshEvaluate,
    handleSupplementFanOut,
    handleSaveSeoMeta,
    handleNavigatePublish,
  };
}
