import { useCallback, useEffect, useState } from 'react';
import { FOCUS_COMPOSER_WINDOW_EVENT } from '@yino/ui-core/hostBridge';
import {
  readSplashMemory,
  recordFullSplashShown,
  resolveBrandSplashMode,
  type BrandSplashMode,
} from '@yino/ui-core/components/ui/brandSplashPolicy';

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** 桌面端品牌开场动画控制器：仅冷启播放，窗口隐藏启动（如托盘静默）0ms 跳过。 */
export function useDesktopSplash(skip: boolean) {
  const [mode, setMode] = useState<BrandSplashMode>(() => {
    if (typeof window === 'undefined' || skip || document.hidden) return 'none';
    const memory = readSplashMemory();
    return resolveBrandSplashMode({
      nowMs: Date.now(),
      lastFullAtMs: memory.lastFullAtMs,
      lastVersion: memory.lastVersion,
      reducedMotion: prefersReducedMotion(),
      skip: false,
    });
  });

  useEffect(() => {
    if (mode === 'full') {
      recordFullSplashShown(Date.now());
    }
  }, [mode]);

  useEffect(() => {
    if (mode === 'none') return undefined;
    const onFocusComposer = () => setMode('none');
    window.addEventListener(FOCUS_COMPOSER_WINDOW_EVENT, onFocusComposer);
    return () => window.removeEventListener(FOCUS_COMPOSER_WINDOW_EVENT, onFocusComposer);
  }, [mode]);

  const dismiss = useCallback(() => setMode('none'), []);

  return { mode, dismiss };
}
