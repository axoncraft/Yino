import { useCallback, useSyncExternalStore } from 'react';
import { desktopPreferences, desktopSetPresentationMode } from './ipcPreferences';
import type { PresentationMode } from './types';

/**
 * 界面使用模式（全局默认 `everyday` 日常办公 + 单会话内存级临时覆盖）。
 *
 * 性能设计（面向多会话并行）：
 * - 全局与单会话订阅通道分离：临时切换会话 A 只唤醒订阅 A 的组件，零跨会话重渲染；
 * - `useSessionPresentationMode` 仅挂接 1 次 `useSyncExternalStore` 并返回原始字符串快照，
 *   避免每次渲染分配对象或重复注册 3 条订阅；
 * - `sessionOverrides` 按 LRU 上限 64 条有界淘汰，杜绝长周期多会话内存增长。
 */

const STORAGE_KEY = 'yino.presentationMode';
const MAX_SESSION_OVERRIDES = 64;

export interface PresentationModeChoice {
  id: PresentationMode;
  label: string;
  description: string;
}

export const PRESENTATION_MODE_CHOICES: readonly PresentationModeChoice[] = [
  {
    id: 'everyday',
    label: '日常办公',
    description: '聚焦对话与结果，隐藏开发日志、路径与技术指标',
  },
  {
    id: 'engineering',
    label: '软件工程',
    description: '展示完整工具调用、思考过程、文件路径与运行指标',
  },
];

/** 归一化外部输入；仅 `'engineering'` 为软件工程，其余一律回落日常办公。 */
export function normalizePresentationMode(raw: unknown): PresentationMode {
  return raw === 'engineering' ? 'engineering' : 'everyday';
}

function readCachedMode(): PresentationMode {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return 'everyday';
    return normalizePresentationMode(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return 'everyday';
  }
}

function writeCachedMode(mode: PresentationMode): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(STORAGE_KEY, mode);
    }
  } catch {
    // 缓存不可用时只影响下次冷启首帧，当前会话照常。
  }
}

let globalMode: PresentationMode = readCachedMode();
const sessionOverrides = new Map<string, PresentationMode>();
const globalListeners = new Set<() => void>();
const sessionListeners = new Map<string, Set<() => void>>();

function notifyAll(): void {
  globalListeners.forEach((listener) => listener());
  sessionListeners.forEach((bucket) => {
    bucket.forEach((listener) => listener());
  });
}

function notifySession(sessionKey: string): void {
  const bucket = sessionListeners.get(sessionKey);
  if (bucket === undefined) return;
  bucket.forEach((listener) => listener());
}

function subscribeGlobal(listener: () => void): () => void {
  globalListeners.add(listener);
  return () => {
    globalListeners.delete(listener);
  };
}

/** 订阅指定会话的使用模式变化（仅在全局变化或该会话自身覆盖变化时触发）。 */
export function subscribeSessionPresentationMode(
  sessionKey: string | null | undefined,
  listener: () => void,
): () => void {
  if (!sessionKey) return subscribeGlobal(listener);
  let bucket = sessionListeners.get(sessionKey);
  if (bucket === undefined) {
    bucket = new Set();
    sessionListeners.set(sessionKey, bucket);
  }
  bucket.add(listener);
  return () => {
    const current = sessionListeners.get(sessionKey);
    if (current === undefined) return;
    current.delete(listener);
    if (current.size === 0) sessionListeners.delete(sessionKey);
  };
}

/** 获取当前全局默认使用模式。 */
export function getGlobalPresentationMode(): PresentationMode {
  return globalMode;
}

/** 启动读取后端偏好后校正全局默认使用模式。 */
export function hydrateGlobalPresentationMode(raw: unknown): PresentationMode {
  const next = normalizePresentationMode(raw);
  writeCachedMode(next);
  if (next !== globalMode) {
    globalMode = next;
    notifyAll();
  }
  return next;
}

/** 立即更新内存与首帧缓存（不触发落盘）。 */
export function applyGlobalPresentationMode(mode: PresentationMode): void {
  const next = normalizePresentationMode(mode);
  writeCachedMode(next);
  if (next !== globalMode) {
    globalMode = next;
    notifyAll();
  }
}

/** 乐观更新并持久化全局使用模式；落盘失败时回滚到后端真实值。 */
export async function persistGlobalPresentationMode(
  mode: PresentationMode,
): Promise<PresentationMode> {
  const next = normalizePresentationMode(mode);
  const previous = globalMode;
  applyGlobalPresentationMode(next);
  try {
    const saved = await desktopSetPresentationMode(next);
    const resolved = normalizePresentationMode(saved.presentationMode);
    if (resolved !== globalMode) applyGlobalPresentationMode(resolved);
    return resolved;
  } catch (failure) {
    try {
      const current = await desktopPreferences();
      applyGlobalPresentationMode(normalizePresentationMode(current.presentationMode));
    } catch {
      applyGlobalPresentationMode(previous);
    }
    throw failure;
  }
}

/** 设置或清除某个会话的临时使用模式覆盖；与全局默认一致时自动清除覆盖标记。 */
export function setSessionPresentationMode(
  sessionKey: string | null | undefined,
  mode: PresentationMode | null,
): void {
  if (!sessionKey) return;
  if (mode === null) {
    if (sessionOverrides.delete(sessionKey)) notifySession(sessionKey);
    return;
  }
  const next = normalizePresentationMode(mode);
  if (next === globalMode) {
    if (sessionOverrides.delete(sessionKey)) notifySession(sessionKey);
    return;
  }
  if (sessionOverrides.get(sessionKey) !== next) {
    // 刷新插入顺序以维持 LRU 语义，并按上限淘汰最旧会话覆盖。
    sessionOverrides.delete(sessionKey);
    sessionOverrides.set(sessionKey, next);
    if (sessionOverrides.size > MAX_SESSION_OVERRIDES) {
      const oldest = sessionOverrides.keys().next().value;
      if (oldest !== undefined) sessionOverrides.delete(oldest);
    }
    notifySession(sessionKey);
  }
}

/** 解析某会话实际生效的使用模式：单会话覆盖优先于全局默认。 */
export function resolveSessionPresentationMode(
  sessionKey: string | null | undefined,
): PresentationMode {
  if (!sessionKey) return globalMode;
  return sessionOverrides.get(sessionKey) ?? globalMode;
}

/** 查询某会话当前是否存在临时覆盖。 */
export function isSessionPresentationOverridden(
  sessionKey: string | null | undefined,
): boolean {
  if (!sessionKey) return false;
  return sessionOverrides.has(sessionKey);
}

/** 订阅全局默认使用模式。 */
export function useGlobalPresentationMode(): {
  mode: PresentationMode;
  setMode: (next: PresentationMode) => Promise<PresentationMode>;
} {
  const mode = useSyncExternalStore<PresentationMode>(
    subscribeGlobal,
    getGlobalPresentationMode,
    (): PresentationMode => 'everyday',
  );
  return { mode, setMode: persistGlobalPresentationMode };
}

/** 订阅指定会话生效的使用模式（单次订阅 + 原始字符串快照，零跨会话唤醒）。 */
export function useSessionPresentationMode(sessionKey: string | null | undefined): {
  mode: PresentationMode;
  globalMode: PresentationMode;
  isOverridden: boolean;
  setOverride: (next: PresentationMode) => void;
  clearOverride: () => void;
} {
  const key = sessionKey ?? null;
  const subscribe = useCallback(
    (listener: () => void) => subscribeSessionPresentationMode(key, listener),
    [key],
  );
  const packed = useSyncExternalStore(
    subscribe,
    () => {
      const effective = resolveSessionPresentationMode(key);
      const overridden = isSessionPresentationOverridden(key) ? '1' : '0';
      return `${effective}|${globalMode}|${overridden}`;
    },
    () => 'everyday|everyday|0',
  );
  const [effectiveRaw, globalRaw, overriddenFlag] = packed.split('|');
  const setOverride = useCallback(
    (next: PresentationMode) => {
      setSessionPresentationMode(key, next);
    },
    [key],
  );
  const clearOverride = useCallback(() => {
    setSessionPresentationMode(key, null);
  }, [key]);
  return {
    mode: normalizePresentationMode(effectiveRaw),
    globalMode: normalizePresentationMode(globalRaw),
    isOverridden: overriddenFlag === '1',
    setOverride,
    clearOverride,
  };
}

/** 仅用于单元测试重置模块级状态。 */
export function resetPresentationModeStoreForTest(initialGlobal: PresentationMode = 'everyday'): void {
  globalMode = normalizePresentationMode(initialGlobal);
  sessionOverrides.clear();
  notifyAll();
}
