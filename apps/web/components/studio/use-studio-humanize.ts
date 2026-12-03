'use client';

import {
  defaultHumanizePresetForFormat,
  type GeoArticleRecord,
  type GeoHumanizeArticleResponse,
  type HumanizePreset,
} from '@geomix/shared';
import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useRef,
  useState,
} from 'react';
import { humanizeArticle, updateArticle } from '../../lib/studio';
import { invalidateFreshness } from '../../lib/tab-freshness';
import type { UxFeedbackApi } from '../crud/ux-feedback';
import { formatStudioError } from './studio-workspace-helpers';

export interface UseStudioHumanizeOptions {
  activeArticle: GeoArticleRecord | null;
  draftTitle: string;
  draftMarkdown: string;
  streaming: boolean;
  readOnly: boolean;
  isDirty: boolean;
  contextSeqRef: MutableRefObject<number>;
  articleSeqRef: MutableRefObject<number>;
  articlesRef: MutableRefObject<GeoArticleRecord[]>;
  feedback: UxFeedbackApi;
  persistDraftChanges: () => Promise<boolean>;
  applyArticleToCanvas: (article: GeoArticleRecord) => void;
  setArticles: Dispatch<SetStateAction<GeoArticleRecord[]>>;
}

export function useStudioHumanize({
  activeArticle,
  draftTitle,
  draftMarkdown,
  streaming,
  readOnly,
  isDirty,
  contextSeqRef,
  articleSeqRef,
  articlesRef,
  feedback,
  persistDraftChanges,
  applyArticleToCanvas,
  setArticles,
}: UseStudioHumanizeOptions) {
  const [humanizeOpen, setHumanizeOpen] = useState(false);
  const [humanizePreset, setHumanizePreset] = useState<HumanizePreset>('EDITORIAL');
  const [humanizeLoading, setHumanizeLoading] = useState(false);
  const [humanizeApplying, setHumanizeApplying] = useState(false);
  const [humanizeResult, setHumanizeResult] = useState<GeoHumanizeArticleResponse | null>(null);
  const [humanizeError, setHumanizeError] = useState<string | null>(null);
  const [humanizeBaselineMarkdown, setHumanizeBaselineMarkdown] = useState('');
  const humanizeCtrlRef = useRef<AbortController | null>(null);

  const abortHumanize = useCallback(() => {
    humanizeCtrlRef.current?.abort();
    humanizeCtrlRef.current = null;
  }, []);

  const resetHumanizeState = useCallback(() => {
    setHumanizeOpen(false);
    setHumanizeLoading(false);
    setHumanizeApplying(false);
    setHumanizeResult(null);
    setHumanizeError(null);
    setHumanizeBaselineMarkdown('');
  }, []);

  const closeHumanize = useCallback(() => {
    abortHumanize();
    setHumanizeOpen(false);
  }, [abortHumanize]);

  const handleRunHumanize = async (
    targetArticle: GeoArticleRecord,
    preset: HumanizePreset,
    baselineMarkdown: string,
  ) => {
    humanizeCtrlRef.current?.abort();
    const ctrl = new AbortController();
    humanizeCtrlRef.current = ctrl;
    const seq = contextSeqRef.current;
    const artSeq = articleSeqRef.current;
    const isStale = () =>
      ctrl.signal.aborted || seq !== contextSeqRef.current || artSeq !== articleSeqRef.current;

    setHumanizeLoading(true);
    setHumanizeError(null);
    try {
      const res = await humanizeArticle(targetArticle.id, { preset }, { signal: ctrl.signal });
      if (isStale()) return;
      setHumanizeBaselineMarkdown(baselineMarkdown);
      setHumanizeResult(res);
    } catch (err) {
      if (isStale()) return;
      setHumanizeError(formatStudioError(err, '全文去 AI 味失败'));
    } finally {
      if (humanizeCtrlRef.current === ctrl) {
        humanizeCtrlRef.current = null;
      }
      if (seq === contextSeqRef.current && artSeq === articleSeqRef.current) {
        setHumanizeLoading(false);
      }
    }
  };

  const handleOpenHumanize = async () => {
    if (!activeArticle || streaming || readOnly) return;
    let targetArticle = activeArticle;
    let baselineMarkdown = draftMarkdown;
    if (isDirty) {
      const savedOk = await persistDraftChanges();
      if (!savedOk) return;
      const latest = articlesRef.current.find((a) => a.id === activeArticle.id);
      if (latest) {
        targetArticle = latest;
        baselineMarkdown = latest.contentMarkdown;
      }
    }
    const initialPreset = defaultHumanizePresetForFormat(targetArticle.targetFormat);
    setHumanizePreset(initialPreset);
    setHumanizeResult(null);
    setHumanizeError(null);
    setHumanizeBaselineMarkdown(baselineMarkdown);
    setHumanizeOpen(true);
    void handleRunHumanize(targetArticle, initialPreset, baselineMarkdown);
  };

  const handleApplyHumanize = async (nextMarkdown: string) => {
    if (!activeArticle || streaming || readOnly || humanizeApplying) return;
    const targetArticle = activeArticle;
    const seq = contextSeqRef.current;
    const artSeq = articleSeqRef.current;
    const nextTitle = draftTitle.trim() || targetArticle.title;
    setHumanizeApplying(true);
    try {
      const updated = await updateArticle(targetArticle.id, {
        title: nextTitle,
        contentMarkdown: nextMarkdown,
      });
      invalidateFreshness('articles');
      if (seq !== contextSeqRef.current || artSeq !== articleSeqRef.current) return;
      applyArticleToCanvas(updated);
      setArticles((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
      setHumanizeOpen(false);
      setHumanizeResult(null);
      setHumanizeError(null);
      feedback.notifySuccess('已应用去 AI 味润色');
    } catch (err) {
      if (seq !== contextSeqRef.current || artSeq !== articleSeqRef.current) return;
      feedback.notifyError(formatStudioError(err, '应用去 AI 味润色失败'));
    } finally {
      if (seq === contextSeqRef.current && artSeq === articleSeqRef.current) {
        setHumanizeApplying(false);
      }
    }
  };

  const handlePresetChange = (nextPreset: HumanizePreset) => {
    setHumanizePreset(nextPreset);
    if (activeArticle && !humanizeLoading) {
      void handleRunHumanize(activeArticle, nextPreset, humanizeBaselineMarkdown);
    }
  };

  const handleRerunHumanize = (selectedPreset: HumanizePreset) => {
    if (activeArticle) {
      void handleRunHumanize(activeArticle, selectedPreset, humanizeBaselineMarkdown);
    }
  };

  return {
    humanizeOpen,
    humanizePreset,
    humanizeLoading,
    humanizeApplying,
    humanizeResult,
    humanizeError,
    humanizeBaselineMarkdown,
    abortHumanize,
    resetHumanizeState,
    closeHumanize,
    handleOpenHumanize,
    handleApplyHumanize,
    handlePresetChange,
    handleRerunHumanize,
  };
}
