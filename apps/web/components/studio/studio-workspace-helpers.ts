import type {
  BrandFactRecord,
  GeoArticleRecord,
  GeoEvaluationResult,
  GeoMarket,
  PreflightItemCode,
  PromptPreferenceRecord,
} from '@geomix/shared';
import type { MutableRefObject } from 'react';
import { GatewayApiError } from '../../lib/envelope';
import { useWorkspaceStore } from '../../lib/workspace-store';
import type { UxFeedbackApi } from '../crud/ux-feedback';

export const EMPTY_PREF: PromptPreferenceRecord = {
  customToneNote: null,
  customForbiddenWords: [],
  recipeOverrides: null,
  updatedAt: null,
};

export interface StudioUrlParams {
  brandId: string | null;
  market: string | null;
  productLineId: string | null;
  briefId: string | null;
  articleId: string | null;
  batchJobId: string | null;
  fixCode: string | null;
  locateTerm: string | null;
}

export function readStudioUrlParams(): StudioUrlParams {
  if (typeof window === 'undefined') {
    return {
      brandId: null,
      market: null,
      productLineId: null,
      briefId: null,
      articleId: null,
      batchJobId: null,
      fixCode: null,
      locateTerm: null,
    };
  }
  const sp = new URLSearchParams(window.location.search);
  const rawMarket = sp.get('market')?.trim().toUpperCase() || null;
  return {
    brandId: sp.get('brandId')?.trim() || null,
    market: rawMarket === 'CN' || rawMarket === 'GLOBAL' ? rawMarket : null,
    productLineId: sp.get('productLineId')?.trim() || null,
    briefId: sp.get('briefId')?.trim() || null,
    articleId: sp.get('articleId')?.trim() || null,
    batchJobId: sp.get('batchJobId')?.trim() || null,
    fixCode: sp.get('fixCode')?.trim() || null,
    locateTerm: sp.get('locateTerm')?.trim() || null,
  };
}

export function replaceStudioUrlParam(
  key: 'briefId' | 'articleId' | 'batchJobId' | 'fixCode' | 'locateTerm',
  value: string | null,
): void {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
    const nextUrl = `${url.pathname}${url.search}${url.hash}`;
    const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (nextUrl !== currentUrl) {
      window.history.replaceState(window.history.state, '', nextUrl);
    }
  } catch {
    // Ignore history restrictions in constrained test environments
  }
}

export function formatStudioError(err: unknown, fallback: string): string {
  if (err instanceof GatewayApiError) {
    return err.message || fallback;
  }
  if (err instanceof Error && err.message.trim()) {
    return err.message;
  }
  return fallback;
}

export function hasValidBrandFacts(items: readonly BrandFactRecord[]): boolean {
  return items.some((fact) => fact.content.trim().length > 0);
}

export function scopeBrandFactsForProductLine(
  items: BrandFactRecord[],
  activeProductLineId: string | null,
): BrandFactRecord[] {
  if (!activeProductLineId) return items;
  return items.filter(
    (item) => item.productLineId == null || item.productLineId === activeProductLineId,
  );
}

export function mergeEvaluationIntoArticle(
  article: GeoArticleRecord,
  evalRes: GeoEvaluationResult,
): GeoArticleRecord {
  return {
    ...article,
    geoScore: evalRes.geoScore,
    geoScoreDetail: evalRes.geoScoreDetail as unknown as Record<string, unknown>,
    schemaJsonLd: evalRes.schemaJsonLd,
    llmsTxtSnippet: evalRes.llmsTxtSnippet,
  };
}

export function resolveFetchedDeepLinkArticle(params: {
  fetched: GeoArticleRecord;
  targetArticleId: string;
  brandId: string;
  market: GeoMarket;
  productLineId: string | null;
  pendingAutoSwitchArticleIdRef: MutableRefObject<string | null>;
  lastNotifiedInvalidArticleIdRef: MutableRefObject<string | null>;
  feedback: UxFeedbackApi;
  onMatched: (article: GeoArticleRecord) => void;
}): void {
  const {
    fetched,
    targetArticleId,
    brandId,
    market,
    productLineId,
    pendingAutoSwitchArticleIdRef,
    lastNotifiedInvalidArticleIdRef,
    feedback,
    onMatched,
  } = params;

  const productLineMatches = !productLineId || (fetched.productLineId ?? null) === productLineId;
  if (fetched.brandId === brandId && fetched.market === market && productLineMatches) {
    lastNotifiedInvalidArticleIdRef.current = null;
    onMatched(fetched);
    return;
  }

  // Bare /studio?articleId=... (or non-conflicting URL): auto-switch to article's brand/market if owned
  const curParams = readStudioUrlParams();
  const hasConflictingBrand = Boolean(curParams.brandId && curParams.brandId !== fetched.brandId);
  const hasConflictingMarket = Boolean(curParams.market && curParams.market !== fetched.market);
  const hasConflictingProductLine = Boolean(
    curParams.productLineId && (fetched.productLineId ?? null) !== curParams.productLineId,
  );
  const needsBrandOrMarketSwitch = fetched.brandId !== brandId || fetched.market !== market;
  const targetBrand = useWorkspaceStore
    .getState()
    .brands.find(
      (b) => b.id === fetched.brandId && b.markets.some((m) => m.market === fetched.market),
    );
  if (
    needsBrandOrMarketSwitch &&
    !hasConflictingBrand &&
    !hasConflictingMarket &&
    !hasConflictingProductLine &&
    targetBrand
  ) {
    pendingAutoSwitchArticleIdRef.current = fetched.id;
    useWorkspaceStore
      .getState()
      .setActiveBrand(fetched.brandId, fetched.market, window.localStorage, {
        preserveItemParams: true,
      });
    return;
  }

  replaceStudioUrlParam('articleId', null);
  if (lastNotifiedInvalidArticleIdRef.current !== targetArticleId) {
    lastNotifiedInvalidArticleIdRef.current = targetArticleId;
    feedback.notifyWarning(
      !productLineMatches && fetched.brandId === brandId && fetched.market === market
        ? '该文章不属于当前产品线，已清除链接中的文章参数'
        : '该文章不属于当前品牌或市场，已清除链接中的文章参数',
    );
  }
}

export function notifyInvalidDeepLinkArticle(params: {
  targetArticleId: string;
  lastNotifiedInvalidArticleIdRef: MutableRefObject<string | null>;
  feedback: UxFeedbackApi;
}): void {
  replaceStudioUrlParam('articleId', null);
  if (params.lastNotifiedInvalidArticleIdRef.current !== params.targetArticleId) {
    params.lastNotifiedInvalidArticleIdRef.current = params.targetArticleId;
    params.feedback.notifyWarning('未找到链接指定的文章（可能已删除或无权访问），已清除失效参数');
  }
}

export function focusStudioEditorForFix(params: {
  centerPaneRef: MutableRefObject<HTMLElement | null>;
  returnFocusTimerRef: MutableRefObject<ReturnType<typeof setTimeout> | null>;
  editorFocusTimerRef: MutableRefObject<ReturnType<typeof setTimeout> | null>;
  feedback: UxFeedbackApi;
  code?: PreflightItemCode;
  locateTerm?: string;
}): void {
  const { centerPaneRef, returnFocusTimerRef, editorFocusTimerRef, feedback, code, locateTerm } =
    params;

  if (returnFocusTimerRef.current) {
    clearTimeout(returnFocusTimerRef.current);
  }
  if (editorFocusTimerRef.current) {
    clearTimeout(editorFocusTimerRef.current);
    editorFocusTimerRef.current = null;
  }
  const trimmedTerm = locateTerm?.trim() || '';
  returnFocusTimerRef.current = setTimeout(() => {
    returnFocusTimerRef.current = null;
    const pane = centerPaneRef.current;
    if (!pane) return;
    const missingPill = pane.querySelector<HTMLElement>('[data-testid="missing-fact-pill"]');
    const missingBar = pane.querySelector<HTMLElement>('[data-testid="studio-missing-fact-bar"]');
    if ((code === 'MISSING_FACT_SLOTS' || (!code && !trimmedTerm)) && missingPill) {
      if (missingBar && typeof missingBar.scrollIntoView === 'function') {
        missingBar.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      missingPill.focus();
      feedback.notifyWarning('已定位到待补充事实胶囊，点击即可行内补填');
      return;
    }
    const focusAndSelect = (target: HTMLTextAreaElement | HTMLInputElement | null): boolean => {
      if (!target) return false;
      if (typeof target.scrollIntoView === 'function') {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      target.focus();
      if (trimmedTerm && typeof target.setSelectionRange === 'function') {
        const idx = target.value.toLowerCase().indexOf(trimmedTerm.toLowerCase());
        if (idx >= 0) {
          target.setSelectionRange(idx, idx + trimmedTerm.length);
          return true;
        }
      }
      return false;
    };
    const focusBestField = (currentPane: HTMLElement) => {
      const textarea = currentPane.querySelector<HTMLTextAreaElement>(
        'textarea[aria-label="文章 Markdown 正文"]',
      );
      const titleInput = currentPane.querySelector<HTMLInputElement>(
        'input[aria-label="文章标题"]',
      );
      if (trimmedTerm) {
        if (textarea && textarea.value.toLowerCase().includes(trimmedTerm.toLowerCase())) {
          focusAndSelect(textarea);
          return;
        }
        if (titleInput && titleInput.value.toLowerCase().includes(trimmedTerm.toLowerCase())) {
          focusAndSelect(titleInput);
          return;
        }
      }
      focusAndSelect(textarea ?? titleInput);
    };
    const textarea = pane.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="文章 Markdown 正文"]',
    );
    if (textarea) {
      focusBestField(pane);
    } else {
      const editLabel = Array.from(pane.querySelectorAll<HTMLElement>('.ant-segmented-item')).find(
        (el) => el.textContent?.includes('源码'),
      );
      if (editLabel) {
        editLabel.click();
        if (editorFocusTimerRef.current) {
          clearTimeout(editorFocusTimerRef.current);
        }
        editorFocusTimerRef.current = setTimeout(() => {
          editorFocusTimerRef.current = null;
          const currentPane = centerPaneRef.current;
          if (!currentPane) return;
          focusBestField(currentPane);
        }, 40);
      } else {
        focusBestField(pane);
      }
    }
    feedback.notifyWarning(
      trimmedTerm
        ? `已定位到「${trimmedTerm}」，请修改后重新体检`
        : '请修正发布前体检阻断项后再前往发布',
    );
  }, 50);
}
