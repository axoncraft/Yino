/**
 * 收起态悬浮球舞台几何（纯函数）。
 *
 * 几何单一事实源为 Rust `companion_floating_platform.rs` 的 `collapsed_stage_extents`；
 * 本文件常量与其一一对应，并由 `tests/assistantStage.test.mjs` 钉死防漂移。
 * 前端按同一外扩公式摆放 DOM 内容盒与 48px 球心，Rust 按同一公式下发窗口外框，
 * 使外框内边距（18px 阴影安全区）内紧贴可见元素，透明留白不再吞底层点击。
 */
export const STAGE_ORB_EXTENT = 28;
export const STAGE_FAN_SIDE_EXTENT = 86;
export const STAGE_FAN_LABEL_EXTENT = 124;
export const STAGE_FAN_VERTICAL_EXTENT = 78;
export const STAGE_ORB_RADIUS = 24;

export interface AssistantStageInput {
  fanOpen: boolean;
  fanLabel?: boolean;
  bubbleWidth?: number | null;
  bubbleHeight?: number | null;
  fanSide: 'left' | 'right';
}

export interface AssistantStage {
  contentWidth: number;
  contentHeight: number;
  orbLeft: number;
  orbTop: number;
}

export function computeAssistantStage(input: AssistantStageInput): AssistantStage {
  const fanSideLeft = input.fanSide === 'left';
  let fanSideExt = STAGE_ORB_EXTENT;
  let topExt = STAGE_ORB_EXTENT;
  let bottomExt = STAGE_ORB_EXTENT;

  if (input.fanOpen) {
    fanSideExt = Math.max(fanSideExt, STAGE_FAN_SIDE_EXTENT);
    topExt = STAGE_FAN_VERTICAL_EXTENT;
    bottomExt = STAGE_FAN_VERTICAL_EXTENT;
    if (input.fanLabel) {
      fanSideExt = Math.max(fanSideExt, STAGE_FAN_LABEL_EXTENT);
    }
  } else {
    const bw = input.bubbleWidth;
    const bh = input.bubbleHeight;
    if (
      typeof bw === 'number' &&
      typeof bh === 'number' &&
      Number.isFinite(bw) &&
      Number.isFinite(bh) &&
      bw > 0 &&
      bh > 0
    ) {
      fanSideExt = Math.max(fanSideExt, bw - 20, STAGE_ORB_EXTENT);
      topExt = Math.max(topExt, bh + 38, STAGE_ORB_EXTENT);
    }
  }

  const leftExt = fanSideLeft ? fanSideExt : STAGE_ORB_EXTENT;
  const rightExt = fanSideLeft ? STAGE_ORB_EXTENT : fanSideExt;
  return {
    contentWidth: leftExt + rightExt,
    contentHeight: topExt + bottomExt,
    orbLeft: leftExt - STAGE_ORB_RADIUS,
    orbTop: topExt - STAGE_ORB_RADIUS,
  };
}
