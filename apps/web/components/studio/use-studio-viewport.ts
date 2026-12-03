'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

export function useStudioViewport(hasActiveArticle: boolean) {
  const [isCompactRailViewport, setIsCompactRailViewport] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia('(min-width: 921px) and (max-width: 1359px)').matches;
  });
  const [isNarrowDrawerViewport, setIsNarrowDrawerViewport] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia('(max-width: 920px)').matches;
  });
  const [leftCollapsed, setLeftCollapsed] = useState<boolean>(false);
  const [prewriteExpanded, setPrewriteExpanded] = useState<boolean>(false);
  const [focusMode, setFocusMode] = useState<boolean>(false);
  const [mobileLeftDrawerOpen, setMobileLeftDrawerOpen] = useState<boolean>(false);
  const [mobileRightDrawerOpen, setMobileRightDrawerOpen] = useState<boolean>(false);
  const leftCollapseManualRef = useRef(false);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const compactMq = window.matchMedia('(min-width: 921px) and (max-width: 1359px)');
    const narrowMq = window.matchMedia('(max-width: 920px)');
    const syncBreakpoints = () => {
      setIsCompactRailViewport(compactMq.matches);
      setIsNarrowDrawerViewport(narrowMq.matches);
      if (narrowMq.matches) {
        setFocusMode(false);
      } else {
        setMobileLeftDrawerOpen(false);
        setMobileRightDrawerOpen(false);
      }
    };
    syncBreakpoints();
    compactMq.addEventListener('change', syncBreakpoints);
    narrowMq.addEventListener('change', syncBreakpoints);
    return () => {
      compactMq.removeEventListener('change', syncBreakpoints);
      narrowMq.removeEventListener('change', syncBreakpoints);
    };
  }, []);

  useEffect(() => {
    if (leftCollapseManualRef.current) return;
    if (isCompactRailViewport && hasActiveArticle) {
      setLeftCollapsed(true);
    } else if (!isCompactRailViewport) {
      setLeftCollapsed(false);
    }
  }, [isCompactRailViewport, hasActiveArticle]);

  const toggleLeftCollapse = useCallback(() => {
    leftCollapseManualRef.current = true;
    setLeftCollapsed((v) => !v);
  }, []);

  const resetViewportOnContextSwitch = useCallback(() => {
    setPrewriteExpanded(false);
    setFocusMode(false);
    setMobileLeftDrawerOpen(false);
    setMobileRightDrawerOpen(false);
  }, []);

  return {
    isCompactRailViewport,
    isNarrowDrawerViewport,
    leftCollapsed,
    prewriteExpanded,
    setPrewriteExpanded,
    focusMode,
    setFocusMode,
    mobileLeftDrawerOpen,
    setMobileLeftDrawerOpen,
    mobileRightDrawerOpen,
    setMobileRightDrawerOpen,
    toggleLeftCollapse,
    resetViewportOnContextSwitch,
  };
}
