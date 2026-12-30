import { useCallback, useEffect, useState } from 'react';

const STORAGE_KEY = 'yino.mobile.companionIsland.enabled';
const CHANGE_EVENT = 'yino:mobile-island-pref-change';

/** 读取移动端「App 内随身微岛」开关（默认开启，仅本地存储）。 */
export function isMobileIslandEnabled(): boolean {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === '0' || raw === 'false') return false;
    return true;
  } catch {
    return true;
  }
}

/** 写入移动端「App 内随身微岛」开关并同步当前视图。 */
export function setMobileIslandEnabled(enabled: boolean): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // 隐私模式写盘失败时忽略。
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: enabled }));
  }
}

/** 订阅移动端「App 内随身微岛」开关状态。 */
export function useMobileIslandEnabled(): [boolean, (enabled: boolean) => void] {
  const [enabled, setEnabledState] = useState<boolean>(() => isMobileIslandEnabled());

  useEffect(() => {
    const onChange = (event: Event): void => {
      const detail = (event as CustomEvent<boolean>).detail;
      if (typeof detail === 'boolean') {
        setEnabledState(detail);
      } else {
        setEnabledState(isMobileIslandEnabled());
      }
    };
    const onStorage = (event: StorageEvent): void => {
      if (event.key === STORAGE_KEY) {
        setEnabledState(isMobileIslandEnabled());
      }
    };
    window.addEventListener(CHANGE_EVENT, onChange);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(CHANGE_EVENT, onChange);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const update = useCallback((next: boolean) => {
    setEnabledState(next);
    setMobileIslandEnabled(next);
  }, []);

  return [enabled, update];
}
