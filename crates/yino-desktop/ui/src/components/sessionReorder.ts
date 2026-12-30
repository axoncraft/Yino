/**
 * 侧栏会话 Pointer Events 拖拽重排纯计算。
 *
 * `tauri.conf.json` 开启原生文件拖放（`dragDropEnabled: true`）后，WebView2 会拦截
 * HTML5 `draggable` 拖放；会话排序改用 Pointer Events，避免与外部文件拖入冲突。
 */

/** 启动拖拽重排前的最小指针位移（像素），防止普通点击被误判为拖拽。 */
export const REORDER_DRAG_THRESHOLD_PX = 6;

/** 判断当前指针位移是否达到启动拖拽重排的阈值。 */
export function shouldActivatePointerDrag(
  startX: number,
  startY: number,
  currentX: number,
  currentY: number,
  thresholdPx = REORDER_DRAG_THRESHOLD_PX,
): boolean {
  return Math.hypot(currentX - startX, currentY - startY) >= thresholdPx;
}

/** 计算指针相对目标行的上半区或下半区。 */
export function computeDropHalf(
  clientY: number,
  rectTop: number,
  rectHeight: number,
): 'before' | 'after' {
  return clientY - rectTop < rectHeight / 2 ? 'before' : 'after';
}

/**
 * 计算拖拽落位后的完整会话 ID 列表；
 * 找不到节点、拖到自身或最终顺序未变化时返回 `null`。
 */
export function computeReorderedSessionIds(
  ids: readonly string[],
  draggedId: string,
  targetId: string,
  half: 'before' | 'after',
): string[] | null {
  if (draggedId === targetId) return null;
  if (!ids.includes(draggedId)) return null;
  const without = ids.filter((id) => id !== draggedId);
  const targetAt = without.indexOf(targetId);
  if (targetAt < 0) return null;
  const insertAt = half === 'before' ? targetAt : targetAt + 1;
  const next = [...without.slice(0, insertAt), draggedId, ...without.slice(insertAt)];
  return next.join('\u0000') === ids.join('\u0000') ? null : next;
}

/** 判断按下事件是否发生在行内交互控件上（这些元素不应触发整行拖拽）。 */
export function isInteractiveDragTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest('button, input, textarea, a, [role="menuitem"]') !== null
  );
}
