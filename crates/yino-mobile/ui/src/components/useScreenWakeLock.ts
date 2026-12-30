import { useEffect } from 'react';
import { isMobileNativeHost, mobileSetKeepScreenOn } from '@yino/ui-core/ipcMobileNative';

type WakeLockSentinelLike = {
  release: () => Promise<void>;
  addEventListener: (type: 'release', listener: () => void) => void;
};

type WakeLockLike = {
  request: (type: 'screen') => Promise<WakeLockSentinelLike>;
};

/**
 * 停在会话详情或通话页时保持屏幕常亮。
 *
 * 移动端原生宿主直接设置 Android `WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON`，
 * 避免部分 WebView 中 `navigator.wakeLock` 静默失效；仅纯浏览器预览回退 Web API。
 */
export function useScreenWakeLock(active: boolean): void {
  useEffect(() => {
    if (!active) return undefined;

    if (isMobileNativeHost()) {
      void mobileSetKeepScreenOn(true).catch(() => {});
      return () => {
        void mobileSetKeepScreenOn(false).catch(() => {});
      };
    }

    const wakeLock = (navigator as unknown as { wakeLock?: WakeLockLike }).wakeLock;
    if (wakeLock === undefined) return undefined;

    let sentinel: WakeLockSentinelLike | null = null;
    let disposed = false;

    const acquire = async () => {
      if (disposed || sentinel !== null) return;
      try {
        sentinel = await wakeLock.request('screen');
        sentinel.addEventListener('release', () => {
          sentinel = null;
        });
      } catch {
        // 浏览器拒绝时保持默认熄屏策略。
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') void acquire();
    };

    void acquire();
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      const current = sentinel;
      sentinel = null;
      if (current !== null) void current.release().catch(() => {});
    };
  }, [active]);
}
