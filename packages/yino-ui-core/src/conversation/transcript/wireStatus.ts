import type { WireToolResult } from '../wire';

/**
 * 工具结果帧落定后的生命周期状态。
 *
 * 最终回执（不带 `stream` / `progressPhase`）到达即表示这次工具调用已经结束。
 * 旧记录会把 shell 会话的后台运行态（`running`）写进最终回执，界面据此会把
 * 已经结束的一行永远画成执行中；流式分片与进度帧仍按原状态保留。
 */
export function settledToolResultStatus(result: WireToolResult): WireToolResult['status'] {
  if (result.stream !== undefined || result.progressPhase !== undefined) return result.status;
  switch (result.status) {
    case 'started':
    case 'running':
    case 'waiting':
      return 'completed';
    default:
      return result.status;
  }
}
