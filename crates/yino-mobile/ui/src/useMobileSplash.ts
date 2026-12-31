import { useCallback, useEffect, useState } from 'react';
import {
  readSplashMemory,
  recordFullSplashShown,
  resolveBrandSplashMode,
  type BrandSplashMode,
} from '@yino/ui-core/components/ui/brandSplashPolicy';
import { registerNewIntentHandler, registerOpenUpdateHandler } from './layout/nativeBridge';

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** 移动端品牌开场动画控制器：冷启播放一次，后台切回或深链直达不重播。 */
export function useMobileSplash() {
  const [mode, setMode] = useState<BrandSplashMode>(() => {
    if (typeof window === 'undefined') return 'none';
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
    const offIntent = registerNewIntentHandler(() => setMode('none'));
    const offUpdate = registerOpenUpdateHandler(() => setMode('none'));
    return () => {
      offIntent();
      offUpdate();
    };
  }, [mode]);

  const dismiss = useCallback(() => setMode('none'), []);

  return { mode, dismiss };
}
