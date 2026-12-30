/*
 * 头像悬浮球的边缘探头（自动贴边隐藏）纯逻辑。
 *
 * 零 DOM 依赖，供 Node 单测直接锁定全部边界。
 */

export type TuckSide = 'left' | 'right';

export interface ShouldTuckParams {
  expanded: boolean;
  hasAlert: boolean;
  hovered: boolean;
  dragOver: boolean;
  dragging: boolean;
  voiceActive: boolean;
  mainFocused: boolean;
  autoSleep: boolean;
  working: boolean;
  hasPendingQuestion: boolean;
}

/** 判断头像悬浮球是否应当收拢为边缘探头形态。 */
export function shouldTuckAssistant(params: ShouldTuckParams): boolean {
  if (
    params.expanded ||
    params.hasAlert ||
    params.hovered ||
    params.dragOver ||
    params.dragging ||
    params.voiceActive
  ) {
    return false;
  }
  if (params.mainFocused) return true;
  return params.autoSleep && !params.working && !params.hasPendingQuestion;
}

/** 根据水平万分比坐标决定贴合左边缘还是右边缘。 */
export function resolveTuckSide(xPermille?: number | null): TuckSide {
  if (typeof xPermille !== 'number' || !Number.isFinite(xPermille)) return 'right';
  return xPermille >= 5_000 ? 'right' : 'left';
}
