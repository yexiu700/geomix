'use client';

import {
  defaultTargetFormatForMarket,
  resolveDefaultWordCountTarget,
  resolveEffectiveLocale,
  targetFormatsForMarket,
  type BrandFactRecord,
  type BrandFactsResponse,
  type GeoArticleRecord,
  type GeoBriefRecord,
  type GeoLengthPreset,
  type GeoMarket,
  type GeoOutlineHeading,
  type GeoRecipe,
  type GeoTargetFormat,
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
import { getBrandFacts } from '../../lib/brands';
import { copyTextToClipboard, streamGenerateArticle } from '../../lib/studio';
import { invalidateFreshness } from '../../lib/tab-freshness';
import type { UxFeedbackApi } from '../crud/ux-feedback';
import type { PartialStreamDraft } from './studio-editor-canvas';
import {
  formatStudioError,
  hasValidBrandFacts,
  replaceStudioUrlParam,
  scopeBrandFactsForProductLine,
} from './studio-workspace-helpers';

export interface UseStudioStreamOptions {
  activeBrandId: string | null;
  hasActiveBrandMarket: boolean;
  activeMarket: GeoMarket;
  activeProductLineId: string | null;
  readOnly: boolean;
  linkedBrief: GeoBriefRecord | null;
  activeArticle: GeoArticleRecord | null;
  targetPrompt: string;
  outlineH2: GeoOutlineHeading[];
  targetFanOuts: string[];
  recipe: GeoRecipe;
  targetFormat: GeoTargetFormat;
  lengthPreset: GeoLengthPreset;
  targetLocale: SupportedLocale;
  showLocaleSelector: boolean;
  contextSeqRef: MutableRefObject<number>;
  activeArticleIdRef: MutableRefObject<string | null>;
  brandFactsRef: MutableRefObject<BrandFactRecord[]>;
  brandFactsLoadedRef: MutableRefObject<boolean>;
  brandFactsPromiseRef: MutableRefObject<{
    seq: number;
    promise: Promise<BrandFactRecord[] | null>;
  } | null>;
  skipNextSelfWorkspaceRefreshRef: MutableRefObject<boolean>;
  feedback: UxFeedbackApi;
  refreshWallet?: () => Promise<void> | void;
  setBrandFacts: Dispatch<SetStateAction<BrandFactRecord[]>>;
  setMatchedFactIds: Dispatch<SetStateAction<string[]>>;
  setDraftMarkdown: Dispatch<SetStateAction<string>>;
  setPrewriteExpanded: Dispatch<SetStateAction<boolean>>;
  applyArticleToCanvas: (article: GeoArticleRecord) => void;
  setArticles: Dispatch<SetStateAction<GeoArticleRecord[]>>;
  setBriefs: Dispatch<SetStateAction<GeoBriefRecord[]>>;
  setLinkedBrief: Dispatch<SetStateAction<GeoBriefRecord | null>>;
}

export function useStudioStream({
  activeBrandId,
  hasActiveBrandMarket,
  activeMarket,
  activeProductLineId,
  readOnly,
  linkedBrief,
  activeArticle,
  targetPrompt,
  outlineH2,
  targetFanOuts,
  recipe,
  targetFormat,
  lengthPreset,
  targetLocale,
  showLocaleSelector,
  contextSeqRef,
  activeArticleIdRef,
  brandFactsRef,
  brandFactsLoadedRef,
  brandFactsPromiseRef,
  skipNextSelfWorkspaceRefreshRef,
  feedback,
  refreshWallet,
  setBrandFacts,
  setMatchedFactIds,
  setDraftMarkdown,
  setPrewriteExpanded,
  applyArticleToCanvas,
  setArticles,
  setBriefs,
  setLinkedBrief,
}: UseStudioStreamOptions) {
  const [streaming, setStreaming] = useState(false);
  const [streamMarkdown, setStreamMarkdown] = useState('');
  const [streamError, setStreamError] = useState<string | null>(null);
  const [partialDraft, setPartialDraft] = useState<PartialStreamDraft | null>(null);
  const [quickExtractModalOpen, setQuickExtractModalOpen] = useState(false);

  const streamCtrlRef = useRef<AbortController | null>(null);
  const streamingRef = useRef(false);
  const checkingFactsRef = useRef(false);
  const abortWalletTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const abortStreamResources = useCallback(() => {
    streamCtrlRef.current?.abort();
    if (abortWalletTimerRef.current) {
      clearTimeout(abortWalletTimerRef.current);
      abortWalletTimerRef.current = null;
    }
  }, []);

  const resetStreamOnContextSwitch = useCallback(() => {
    setStreaming(false);
    setStreamMarkdown('');
    setStreamError(null);
    setPartialDraft(null);
    setQuickExtractModalOpen(false);
    checkingFactsRef.current = false;
    streamingRef.current = false;
  }, []);

  const handleCopyPartialDraft = async () => {
    if (!partialDraft?.markdown) return;
    const copied = await copyTextToClipboard(partialDraft.markdown);
    if (copied) {
      feedback.notifySuccess('已复制已生成的正文片段');
    } else {
      feedback.notifyWarning('自动复制失败，请手动选中片段复制');
    }
  };

  const handleDismissPartialDraft = () => {
    setPartialDraft(null);
    if (!activeArticle) {
      setDraftMarkdown('');
    }
  };

  const executeStartStream = async () => {
    if (!activeBrandId || !hasActiveBrandMarket || readOnly || streaming || streamingRef.current) {
      return;
    }
    const promptTrimmed = targetPrompt.trim();
    if (promptTrimmed.length < 2) return;

    streamingRef.current = true;
    streamCtrlRef.current?.abort();
    const ctrl = new AbortController();
    streamCtrlRef.current = ctrl;
    const seq = contextSeqRef.current;

    setStreaming(true);
    setStreamMarkdown('');
    setStreamError(null);
    setPartialDraft(null);

    let completedArticle: GeoArticleRecord | null = null;
    let receivedErrorEvent = false;
    let streamedText = '';
    let failureReason: string | null = null;
    let failureRefunded = false;

    const preservePartialIfAny = (reason: string, refunded: boolean) => {
      if (streamedText.trim().length === 0) return;
      setPartialDraft({ markdown: streamedText, reason, refunded });
      if (!activeArticleIdRef.current) {
        setDraftMarkdown(streamedText);
      }
    };

    try {
      const safeTargetFormat = targetFormatsForMarket(activeMarket).includes(targetFormat)
        ? targetFormat
        : defaultTargetFormatForMarket(activeMarket);
      const effectiveLocale = resolveEffectiveLocale(targetLocale, activeMarket);
      const wordCountTarget = resolveDefaultWordCountTarget(
        safeTargetFormat,
        recipe,
        effectiveLocale,
        lengthPreset,
      );
      const effectiveProductLineId = linkedBrief?.productLineId ?? activeProductLineId ?? undefined;
      const result = await streamGenerateArticle(
        activeBrandId,
        {
          market: activeMarket,
          ...(linkedBrief ? { briefId: linkedBrief.id } : {}),
          ...(effectiveProductLineId ? { productLineId: effectiveProductLineId } : {}),
          ...(linkedBrief?.sourceCitationUrl
            ? { sourceCitationUrl: linkedBrief.sourceCitationUrl }
            : {}),
          recipe,
          targetFormat: safeTargetFormat,
          targetPrompt: promptTrimmed,
          wordCountTarget,
          ...(outlineH2.length > 0 ? { outlineH2 } : {}),
          ...(targetFanOuts.length > 0 ? { targetFanOuts } : {}),
          ...(showLocaleSelector && targetLocale ? { targetLocale } : {}),
        },
        {
          onMeta: (meta) => {
            if (seq !== contextSeqRef.current) return;
            if (Array.isArray(meta.matchedFactIds)) {
              setMatchedFactIds(meta.matchedFactIds);
            }
          },
          onDelta: (delta) => {
            if (seq !== contextSeqRef.current) return;
            streamedText += delta.text;
            setStreamMarkdown(streamedText);
          },
          onComplete: (complete) => {
            if (seq !== contextSeqRef.current) return;
            completedArticle = complete.article;
            setPartialDraft(null);
            setPrewriteExpanded(false);
            applyArticleToCanvas(complete.article);
            setArticles((prev) => [
              complete.article,
              ...prev.filter((a) => a.id !== complete.article.id),
            ]);
            if (linkedBrief) {
              setBriefs((prev) =>
                prev.filter((b) => !(b.id === linkedBrief.id && b.status === 'OPEN')),
              );
              setLinkedBrief(null);
              replaceStudioUrlParam('briefId', null);
            }
          },
          onErrorEvent: (errEv) => {
            if (seq !== contextSeqRef.current) return;
            receivedErrorEvent = true;
            failureRefunded = Boolean(errEv.refunded);
            const suffix = errEv.refunded ? '（已自动退还冻结的 10 点）' : '';
            const msg = `${errEv.msg || '生成失败'}${suffix}`;
            failureReason = msg;
            setStreamError(msg);
            feedback.notifyError(msg);
          },
        },
        { signal: ctrl.signal },
      );

      if (seq !== contextSeqRef.current) return;

      if (result.aborted) {
        const abortMsg = '已中断本次生成并自动退还冻结点数';
        feedback.notifyWarning(abortMsg);
        preservePartialIfAny(abortMsg, true);
        invalidateFreshness('points');
        if (abortWalletTimerRef.current) {
          clearTimeout(abortWalletTimerRef.current);
        }
        abortWalletTimerRef.current = setTimeout(() => {
          abortWalletTimerRef.current = null;
          void refreshWallet?.();
        }, 800);
      } else if (completedArticle) {
        feedback.notifySuccess('GEO 文章生成完成');
        invalidateFreshness('articles', 'briefs', 'points');
      } else if (receivedErrorEvent) {
        preservePartialIfAny(failureReason ?? '流式生成中断', failureRefunded);
        invalidateFreshness('points');
      } else {
        const unexpectedMsg = '流式连接意外结束，请检查余额或重试';
        setStreamError(unexpectedMsg);
        preservePartialIfAny(unexpectedMsg, true);
        invalidateFreshness('points');
      }
      void refreshWallet?.();
    } catch (err) {
      if (seq !== contextSeqRef.current) return;
      const msg = formatStudioError(err, '流式生成文章失败');
      setStreamError(msg);
      feedback.notifyError(msg);
      preservePartialIfAny(msg, true);
      invalidateFreshness('points');
      void refreshWallet?.();
    } finally {
      if (seq === contextSeqRef.current) {
        streamingRef.current = false;
        setStreaming(false);
        setStreamMarkdown('');
      }
    }
  };

  const handleRequestStartStream = async () => {
    if (
      !activeBrandId ||
      !hasActiveBrandMarket ||
      readOnly ||
      streaming ||
      streamingRef.current ||
      checkingFactsRef.current
    ) {
      return;
    }
    const promptTrimmed = targetPrompt.trim();
    if (promptTrimmed.length < 2) return;

    if (brandFactsLoadedRef.current) {
      if (!hasValidBrandFacts(brandFactsRef.current)) {
        setQuickExtractModalOpen(true);
        return;
      }
      void executeStartStream();
      return;
    }

    const seq = contextSeqRef.current;
    checkingFactsRef.current = true;
    let resolvedFacts: BrandFactRecord[] | null = null;
    try {
      const pending = brandFactsPromiseRef.current;
      if (pending && pending.seq === seq) {
        resolvedFacts = await pending.promise;
      } else {
        resolvedFacts = await getBrandFacts(activeBrandId, {
          ...(activeProductLineId ? { productLineId: activeProductLineId } : {}),
        })
          .then((res) => res.items)
          .catch(() => null);
      }
    } finally {
      if (seq === contextSeqRef.current) {
        checkingFactsRef.current = false;
      }
    }

    if (seq !== contextSeqRef.current) return;

    if (resolvedFacts !== null) {
      setBrandFacts(resolvedFacts);
      brandFactsRef.current = resolvedFacts;
      brandFactsLoadedRef.current = true;
      if (!hasValidBrandFacts(resolvedFacts)) {
        setQuickExtractModalOpen(true);
        return;
      }
    }

    void executeStartStream();
  };

  const handleQuickFactsSaved = (saved: BrandFactsResponse) => {
    skipNextSelfWorkspaceRefreshRef.current = true;
    const scopedItems = scopeBrandFactsForProductLine(saved.items, activeProductLineId);
    setBrandFacts(scopedItems);
    brandFactsRef.current = scopedItems;
    brandFactsLoadedRef.current = true;
    setQuickExtractModalOpen(false);
    void executeStartStream();
  };

  const handleAbortStream = () => {
    streamCtrlRef.current?.abort();
  };

  return {
    streaming,
    streamMarkdown,
    streamError,
    setStreamError,
    partialDraft,
    setPartialDraft,
    quickExtractModalOpen,
    setQuickExtractModalOpen,
    abortStreamResources,
    resetStreamOnContextSwitch,
    executeStartStream,
    handleRequestStartStream,
    handleQuickFactsSaved,
    handleAbortStream,
    handleCopyPartialDraft,
    handleDismissPartialDraft,
  };
}
