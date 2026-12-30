/**
 * 移动端软键盘 GPU 平滑滑行总线。
 *
 * 在原生 IME 动画期间只推送纯数字偏移量，由输入坞与对话流内容列直接驱动
 * `transform: translate3d(...)`，全程零 React 重渲染、零逐帧高度回流。
 */

export type ImeGlideDirection = 'idle' | 'opening' | 'closing';

export interface ImeGlideState {
  active: boolean;
  direction: ImeGlideDirection;
  offsetPx: number;
  peakPx: number;
}

const IDLE_STATE: ImeGlideState = {
  active: false,
  direction: 'idle',
  offsetPx: 0,
  peakPx: 0,
};

let currentState: ImeGlideState = IDLE_STATE;
const beforeLayoutListeners = new Set<() => void>();
const glideListeners = new Set<(state: ImeGlideState) => void>();

/** 读取当前 IME 滑行状态快照。 */
export function readImeGlide(): ImeGlideState {
  return currentState;
}

/** 订阅高度一次性变化前的同步快照时机（用于对话流记录展开前滚动位置）。 */
export function subscribeImeBeforeLayout(listener: () => void): () => void {
  beforeLayoutListeners.add(listener);
  return () => {
    beforeLayoutListeners.delete(listener);
  };
}

/** 在执行一次性视口高度变更之前同步通知订阅者。 */
export function notifyImeBeforeLayout(): void {
  for (const listener of beforeLayoutListeners) {
    listener();
  }
}

/** 订阅每帧 GPU 滑行偏移。 */
export function subscribeImeGlide(listener: (state: ImeGlideState) => void): () => void {
  glideListeners.add(listener);
  return () => {
    glideListeners.delete(listener);
  };
}

/** 发布新的 IME GPU 滑行状态。 */
export function publishImeGlide(next: ImeGlideState): void {
  if (
    currentState.active === next.active &&
    currentState.direction === next.direction &&
    Math.abs(currentState.offsetPx - next.offsetPx) < 0.1 &&
    Math.abs(currentState.peakPx - next.peakPx) < 0.1
  ) {
    return;
  }
  currentState = next;
  for (const listener of glideListeners) {
    listener(next);
  }
}
