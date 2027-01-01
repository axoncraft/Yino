//! 头像悬浮球的自由二维坐标双射与四象限智能展开几何引擎（纯计算，无 GUI 依赖）。

use yino_client_core::island_prefs::{FreePosition, MAX_FREE_COORD_PERMILLE};

use crate::companion_island_platform::{
    ALERT_DEFAULT_HEIGHT, ALERT_MAX_HEIGHT, ALERT_MIN_HEIGHT, ALERT_WIDTH, CollapsedFrameSpec,
    EDGE_MARGIN, EXPANDED_DEFAULT_HEIGHT, EXPANDED_DEFAULT_WIDTH, EXPANDED_MAX_HEIGHT,
    EXPANDED_MAX_WIDTH, EXPANDED_MIN_HEIGHT, EXPANDED_MIN_WIDTH, IslandSurfaceMode,
    IslandWindowFrame, TUCK_PEEK_HEIGHT, TUCK_PEEK_WIDTH, WINDOW_SHADOW_PAD, WorkAreaRect,
};

/// 头像悬浮球内容宽度（逻辑像素，容纳左侧扇形放射能力球与外侧浮动标签）。
pub const ASSISTANT_ORB_WIDTH: f64 = 204.0;
/// 头像悬浮球本体直径（逻辑像素）。
pub const ASSISTANT_ORB_SIZE: f64 = 48.0;
/// 头顶轻气泡与扇形放射操作区预留额外高度（逻辑像素）。
pub const ASSISTANT_BUBBLE_EXTRA_H: f64 = 120.0;

/// 收起态参考锚盒宽（逻辑像素，沿用原舞台外框，保证各形态锚点与存量坐标零跳变）。
pub const COLLAPSED_REF_WIDTH: f64 = ASSISTANT_ORB_WIDTH + WINDOW_SHADOW_PAD * 2.0;
/// 收起态参考锚盒高（逻辑像素，沿用原舞台外框）。
pub const COLLAPSED_REF_HEIGHT: f64 =
    ASSISTANT_ORB_SIZE + ASSISTANT_BUBBLE_EXTRA_H + WINDOW_SHADOW_PAD * 2.0;
/// 收起态球体四向基础外扩（48px 球半径 24 + 流光环余量 4，逻辑像素）。
pub const COLLAPSED_ORB_EXTENT: f64 = 28.0;
/// 扇形展开时扇形侧内容外扩（覆盖三键、spring 过冲峰值 83.87 与未缩放边界，逻辑像素）。
pub const COLLAPSED_FAN_SIDE_EXTENT: f64 = 86.0;
/// 浮动标签可见时扇形侧内容外扩（覆盖未缩放外侧标签 120.44 逻辑像素）。
pub const COLLAPSED_FAN_LABEL_EXTENT: f64 = 124.0;
/// 扇形展开时上下内容外扩（覆盖上下卫星球缩放后的光环，逻辑像素）。
pub const COLLAPSED_FAN_VERTICAL_EXTENT: f64 = 78.0;

fn fan_side_is_left(x_permille: u16) -> bool {
    x_permille >= 1_500
}

fn ref_orb_offset_x(fan_side_left: bool) -> f64 {
    if fan_side_left {
        COLLAPSED_REF_WIDTH - 42.0
    } else {
        42.0
    }
}

fn reference_bounds(work_area: WorkAreaRect) -> (f64, f64, f64, f64) {
    movable_bounds(work_area, COLLAPSED_REF_WIDTH, COLLAPSED_REF_HEIGHT)
}

/// 收起态可见内容相对球心的四向外扩 `(left, right, top, bottom)`（不含阴影安全边距）。
///
/// 扇形展开时头顶轻气泡隐藏，不再沿用气泡宽高；悬停命中区仅绑主球与扇形走廊（不含气泡与 18px 阴影留白），
/// 因此收起气泡宽幅不会引发 mouseleave 振荡。标签外扩仅在 `fan_open && fan_label` 时生效。
#[must_use]
pub fn collapsed_stage_extents(
    pos: FreePosition,
    spec: CollapsedFrameSpec,
) -> (f64, f64, f64, f64) {
    let fan_left = fan_side_is_left(pos.clamped().x_permille);
    let mut fan_side_ext = COLLAPSED_ORB_EXTENT;
    let mut top_ext = COLLAPSED_ORB_EXTENT;
    let mut bottom_ext = COLLAPSED_ORB_EXTENT;

    if spec.fan_open {
        fan_side_ext = fan_side_ext.max(COLLAPSED_FAN_SIDE_EXTENT);
        top_ext = COLLAPSED_FAN_VERTICAL_EXTENT;
        bottom_ext = COLLAPSED_FAN_VERTICAL_EXTENT;
        if spec.fan_label {
            fan_side_ext = fan_side_ext.max(COLLAPSED_FAN_LABEL_EXTENT);
        }
    } else if let (Some(bw), Some(bh)) = (spec.bubble_width, spec.bubble_height)
        && bw.is_finite()
        && bw > 0.0
        && bh.is_finite()
        && bh > 0.0
    {
        fan_side_ext = fan_side_ext.max((bw - 20.0).max(COLLAPSED_ORB_EXTENT));
        top_ext = top_ext.max((bh + 38.0).max(COLLAPSED_ORB_EXTENT));
    }

    let away_ext = COLLAPSED_ORB_EXTENT;
    if fan_left {
        (fan_side_ext, away_ext, top_ext, bottom_ext)
    } else {
        (away_ext, fan_side_ext, top_ext, bottom_ext)
    }
}

fn collapsed_reference_win_origin(
    work_area: WorkAreaRect,
    pos: FreePosition,
    edge_peek: bool,
) -> (f64, f64) {
    let clamped = pos.clamped();
    let (min_x, max_x, min_y, max_y) = reference_bounds(work_area);
    let base_x = min_x + (max_x - min_x) * (f64::from(clamped.x_permille) / 10_000.0);
    let base_y = min_y + (max_y - min_y) * (f64::from(clamped.y_permille) / 10_000.0);
    let win_x = if edge_peek {
        if clamped.x_permille >= 5_000 {
            max_x
        } else {
            min_x
        }
    } else {
        base_x
    };
    (win_x, base_y)
}

/// 收起态球心的屏幕逻辑坐标（与旧 240x204 舞台球心完全一致，跨子态恒定）。
#[must_use]
pub fn collapsed_orb_center(
    work_area: WorkAreaRect,
    pos: FreePosition,
    edge_peek: bool,
) -> (f64, f64) {
    let (win_x, base_y) = collapsed_reference_win_origin(work_area, pos, edge_peek);
    let fan_left = fan_side_is_left(pos.clamped().x_permille);
    (
        win_x + ref_orb_offset_x(fan_left),
        base_y + COLLAPSED_REF_HEIGHT / 2.0,
    )
}

/// 悬浮球默认初始坐标（右下角任务栏上方安全位）。
#[must_use]
pub const fn default_assistant_position() -> FreePosition {
    FreePosition {
        x_permille: 9_800,
        y_permille: 9_600,
    }
}

/// 窗口在当前工作区内可合法停留的逻辑左上角边界。
fn movable_bounds(work_area: WorkAreaRect, total_w: f64, total_h: f64) -> (f64, f64, f64, f64) {
    let min_x = work_area.x + EDGE_MARGIN - WINDOW_SHADOW_PAD;
    let max_x =
        (work_area.x + work_area.width - EDGE_MARGIN - total_w + WINDOW_SHADOW_PAD).max(min_x);
    let min_y = work_area.y + EDGE_MARGIN - WINDOW_SHADOW_PAD;
    let max_y =
        (work_area.y + work_area.height - EDGE_MARGIN - total_h + WINDOW_SHADOW_PAD).max(min_y);
    (min_x, max_x, min_y, max_y)
}

/// 计算悬浮球在任意形态下的窗口逻辑像素外框（`0..=10_000` 精确双射）。
#[must_use]
pub fn compute_assistant_frame(
    work_area: WorkAreaRect,
    pos: FreePosition,
    surface: IslandSurfaceMode,
) -> IslandWindowFrame {
    let clamped_pos = pos.clamped();
    let base_w = ASSISTANT_ORB_WIDTH;
    let base_h = ASSISTANT_ORB_SIZE + ASSISTANT_BUBBLE_EXTRA_H;
    let collapsed_w = base_w + WINDOW_SHADOW_PAD * 2.0;
    let collapsed_h = base_h + WINDOW_SHADOW_PAD * 2.0;
    let (base_min_x, base_max_x, base_min_y, base_max_y) =
        movable_bounds(work_area, collapsed_w, collapsed_h);
    let base_x =
        base_min_x + (base_max_x - base_min_x) * (f64::from(clamped_pos.x_permille) / 10_000.0);
    let base_y =
        base_min_y + (base_max_y - base_min_y) * (f64::from(clamped_pos.y_permille) / 10_000.0);

    let (content_w, content_h) = match surface {
        IslandSurfaceMode::Collapsed { edge_peek, spec } => {
            let (orb_cx, orb_cy) = collapsed_orb_center(work_area, pos, edge_peek);
            let (left_ext, right_ext, top_ext, bottom_ext) = collapsed_stage_extents(pos, spec);
            let width = left_ext + right_ext + WINDOW_SHADOW_PAD * 2.0;
            let height = top_ext + bottom_ext + WINDOW_SHADOW_PAD * 2.0;
            return IslandWindowFrame {
                x: (orb_cx - (WINDOW_SHADOW_PAD + left_ext)).round(),
                y: (orb_cy - (WINDOW_SHADOW_PAD + top_ext)).round(),
                width: width.round(),
                height: height.round(),
            };
        }
        IslandSurfaceMode::Tucked => {
            let x = if clamped_pos.x_permille >= 5_000 {
                work_area.x + work_area.width - TUCK_PEEK_WIDTH
            } else {
                work_area.x
            };
            let min_y = work_area.y + EDGE_MARGIN;
            let max_y =
                (work_area.y + work_area.height - EDGE_MARGIN - TUCK_PEEK_HEIGHT).max(min_y);
            let y = (base_y + collapsed_h / 2.0 - TUCK_PEEK_HEIGHT / 2.0).clamp(min_y, max_y);
            return IslandWindowFrame {
                x: x.round(),
                y: y.round(),
                width: TUCK_PEEK_WIDTH.round(),
                height: TUCK_PEEK_HEIGHT.round(),
            };
        }
        IslandSurfaceMode::Alert { content_height } => {
            let h = if content_height.is_finite() {
                content_height.clamp(ALERT_MIN_HEIGHT, ALERT_MAX_HEIGHT)
            } else {
                ALERT_DEFAULT_HEIGHT
            };
            (ALERT_WIDTH, h)
        }
        IslandSurfaceMode::Expanded {
            content_width,
            content_height,
        } => {
            let max_w = (work_area.width - EDGE_MARGIN * 2.0 - WINDOW_SHADOW_PAD * 2.0)
                .clamp(EXPANDED_MIN_WIDTH, EXPANDED_MAX_WIDTH);
            let w = content_width
                .filter(|v| v.is_finite())
                .map_or(EXPANDED_DEFAULT_WIDTH.min(max_w), |v| {
                    v.clamp(EXPANDED_MIN_WIDTH, max_w)
                });
            let max_h = (work_area.height - EDGE_MARGIN * 2.0 - WINDOW_SHADOW_PAD * 2.0)
                .clamp(EXPANDED_MIN_HEIGHT, EXPANDED_MAX_HEIGHT);
            let h = if content_height.is_finite() {
                content_height.clamp(EXPANDED_MIN_HEIGHT, max_h)
            } else {
                EXPANDED_DEFAULT_HEIGHT.min(max_h)
            };
            (w, h)
        }
    };

    let width = content_w + WINDOW_SHADOW_PAD * 2.0;
    let height = content_h + WINDOW_SHADOW_PAD * 2.0;
    let (min_x, max_x, min_y, max_y) = movable_bounds(work_area, width, height);

    // 以真实 188px 悬浮球外框按象限向屏内展开，绝不裁切出屏。
    let raw_x = if clamped_pos.x_permille >= 5_000 {
        base_x + collapsed_w - width
    } else {
        base_x
    };
    let raw_y = if clamped_pos.y_permille >= 5_000 {
        base_y + collapsed_h - height
    } else {
        base_y
    };

    IslandWindowFrame {
        x: raw_x.clamp(min_x, max_x).round(),
        y: raw_y.clamp(min_y, max_y).round(),
        width: width.round(),
        height: height.round(),
    }
}

/// 由拖拽结束时窗口真实逻辑外框反算 `0..=10_000` 坐标，并判断是否超出工作区需钳制。
#[must_use]
pub fn position_from_outer(
    outer_x: f64,
    outer_y: f64,
    width: f64,
    height: f64,
    work_area: WorkAreaRect,
) -> (FreePosition, bool) {
    if !outer_x.is_finite()
        || !outer_y.is_finite()
        || !width.is_finite()
        || !height.is_finite()
        || work_area.width <= 1.0
        || work_area.height <= 1.0
    {
        return (default_assistant_position(), true);
    }

    let (min_x, max_x, min_y, max_y) = movable_bounds(work_area, width, height);
    let tolerance = 1.5;
    let needs_clamp = outer_x < min_x - tolerance
        || outer_x > max_x + tolerance
        || outer_y < min_y - tolerance
        || outer_y > max_y + tolerance;

    let clamped_x = outer_x.clamp(min_x, max_x);
    let clamped_y = outer_y.clamp(min_y, max_y);

    let span_x = (max_x - min_x).max(0.0);
    let span_y = (max_y - min_y).max(0.0);
    let rx = if span_x > f64::EPSILON {
        (clamped_x - min_x) / span_x
    } else {
        0.5
    };
    let ry = if span_y > f64::EPSILON {
        (clamped_y - min_y) / span_y
    } else {
        0.5
    };

    let x_permille = (rx * f64::from(MAX_FREE_COORD_PERMILLE))
        .round()
        .clamp(0.0, f64::from(MAX_FREE_COORD_PERMILLE)) as u16;
    let y_permille = (ry * f64::from(MAX_FREE_COORD_PERMILLE))
        .round()
        .clamp(0.0, f64::from(MAX_FREE_COORD_PERMILLE)) as u16;

    (
        FreePosition {
            x_permille,
            y_permille,
        },
        needs_clamp,
    )
}

/// 由收起态拖拽结束时的窗口外框左上角反算偏好坐标，并判断是否需拉回工作区。
///
/// `current_pos` 为拖拽前持久化的坐标，用于取回当前窗口实际使用的 `left_ext` / `top_ext`，
/// 因此即便拖拽跨越扇形镜像阈值也能精确还原窗内球心。
#[must_use]
pub fn position_from_collapsed_outer(
    outer_x: f64,
    outer_y: f64,
    work_area: WorkAreaRect,
    edge_peek: bool,
    current_pos: FreePosition,
    spec: CollapsedFrameSpec,
) -> (FreePosition, bool) {
    if !outer_x.is_finite()
        || !outer_y.is_finite()
        || work_area.width <= 1.0
        || work_area.height <= 1.0
    {
        return (default_assistant_position(), true);
    }

    let (left_ext, _, top_ext, _) = collapsed_stage_extents(current_pos, spec);
    let orb_cx = outer_x + WINDOW_SHADOW_PAD + left_ext;
    let orb_cy = outer_y + WINDOW_SHADOW_PAD + top_ext;

    let (min_x, max_x, min_y, max_y) = reference_bounds(work_area);
    let span_x = (max_x - min_x).max(0.0);
    let span_y = (max_y - min_y).max(0.0);
    let branch_split_x =
        min_x + span_x * 0.15 + (ref_orb_offset_x(true) + ref_orb_offset_x(false)) / 2.0;
    let fan_left = orb_cx >= branch_split_x;

    let ref_win_x = orb_cx - ref_orb_offset_x(fan_left);
    let ref_win_y = orb_cy - COLLAPSED_REF_HEIGHT / 2.0;
    let rx = if span_x > f64::EPSILON {
        (ref_win_x - min_x) / span_x
    } else {
        0.5
    };
    let ry = if span_y > f64::EPSILON {
        (ref_win_y - min_y) / span_y
    } else {
        0.5
    };

    let max_p = f64::from(MAX_FREE_COORD_PERMILLE);
    let raw_x_p = rx * max_p;
    let raw_y_p = ry * max_p;
    let (lo_x, hi_x) = if fan_left {
        (1_500.0, max_p)
    } else {
        (0.0, 1_499.0)
    };
    let tol_x = if span_x > f64::EPSILON {
        (1.5 / span_x) * max_p + 1.0
    } else {
        0.0
    };
    let tol_y = if span_y > f64::EPSILON {
        (1.5 / span_y) * max_p + 1.0
    } else {
        0.0
    };
    // 边缘探头窗的水平位置由屏边锚定而非 base_x，松手时保留原水平象限归属。
    let needs_clamp_y = raw_y_p < -tol_y || raw_y_p > max_p + tol_y;
    if edge_peek {
        return (
            FreePosition {
                x_permille: current_pos.clamped().x_permille,
                y_permille: raw_y_p.round().clamp(0.0, max_p) as u16,
            },
            needs_clamp_y,
        );
    }
    let needs_clamp = raw_x_p < lo_x - tol_x || raw_x_p > hi_x + tol_x || needs_clamp_y;

    (
        FreePosition {
            x_permille: raw_x_p.round().clamp(lo_x, hi_x) as u16,
            y_permille: raw_y_p.round().clamp(0.0, max_p) as u16,
        },
        needs_clamp,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn collapsed_mode(spec: CollapsedFrameSpec) -> IslandSurfaceMode {
        IslandSurfaceMode::Collapsed {
            edge_peek: false,
            spec,
        }
    }

    fn screen() -> WorkAreaRect {
        WorkAreaRect {
            x: 0.0,
            y: 0.0,
            width: 1440.0,
            height: 900.0,
        }
    }

    #[test]
    fn bijection_round_trips_within_one_pixel() {
        let area = screen();
        let specs = [
            CollapsedFrameSpec::default(),
            CollapsedFrameSpec {
                fan_open: true,
                ..CollapsedFrameSpec::default()
            },
            CollapsedFrameSpec {
                fan_open: true,
                fan_label: true,
                ..CollapsedFrameSpec::default()
            },
            CollapsedFrameSpec {
                bubble_width: Some(160.0),
                bubble_height: Some(36.0),
                ..CollapsedFrameSpec::default()
            },
        ];
        for spec in specs {
            let mode = collapsed_mode(spec);
            for x in [0, 1_500, 5_000, 8_200, 10_000] {
                for y in [0, 2_000, 5_000, 9_600, 10_000] {
                    let pos = FreePosition {
                        x_permille: x,
                        y_permille: y,
                    };
                    let frame = compute_assistant_frame(area, pos, mode);
                    let (round_trip, needs_clamp) =
                        position_from_collapsed_outer(frame.x, frame.y, area, false, pos, spec);
                    assert!(!needs_clamp, "屏内坐标不应触发回弹钳制");
                    let rebuilt = compute_assistant_frame(area, round_trip, mode);
                    assert!((rebuilt.x - frame.x).abs() <= 1.0);
                    assert!((rebuilt.y - frame.y).abs() <= 1.0);
                }
            }
        }
    }

    #[test]
    fn collapsed_idle_frame_is_tight_and_keeps_legacy_orb_center() {
        let area = screen();
        for (x_permille, ref_orb_dx) in [(9_800_u16, 198.0), (1_000_u16, 42.0)] {
            let pos = FreePosition {
                x_permille,
                y_permille: 9_600,
            };
            let (min_x, max_x, min_y, max_y) = reference_bounds(area);
            let ref_win_x = min_x + (max_x - min_x) * (f64::from(x_permille) / 10_000.0);
            let ref_win_y = min_y + (max_y - min_y) * (9_600.0 / 10_000.0);
            let legacy_cx = ref_win_x + ref_orb_dx;
            let legacy_cy = ref_win_y + 102.0;

            let idle =
                compute_assistant_frame(area, pos, collapsed_mode(CollapsedFrameSpec::default()));
            assert_eq!(idle.width, 92.0);
            assert_eq!(idle.height, 92.0);
            let idle_orb_cx = idle.x + WINDOW_SHADOW_PAD + COLLAPSED_ORB_EXTENT;
            let idle_orb_cy = idle.y + WINDOW_SHADOW_PAD + COLLAPSED_ORB_EXTENT;
            assert!((idle_orb_cx - legacy_cx).abs() <= 0.5);
            assert!((idle_orb_cy - legacy_cy).abs() <= 0.5);
        }
    }

    #[test]
    fn collapsed_substate_frames_are_strictly_nested_without_oscillation() {
        let area = screen();
        for x_permille in [800_u16, 5_000, 9_800] {
            let pos = FreePosition {
                x_permille,
                y_permille: 4_000,
            };
            for (bw, bh) in [
                (None, None),
                (Some(70.0), Some(32.0)),
                (Some(192.0), Some(50.0)),
            ] {
                let bubble = CollapsedFrameSpec {
                    bubble_width: bw,
                    bubble_height: bh,
                    ..CollapsedFrameSpec::default()
                };
                let fan = CollapsedFrameSpec {
                    fan_open: true,
                    ..bubble
                };
                let label = CollapsedFrameSpec {
                    fan_open: true,
                    fan_label: true,
                    ..bubble
                };
                let e_bubble = collapsed_stage_extents(pos, bubble);
                let e_fan = collapsed_stage_extents(pos, fan);
                let e_label = collapsed_stage_extents(pos, label);
                // 扇形展开时气泡隐藏，外框不再受历史气泡宽幅撑大；label 仍严格包含 fan。
                let e_fan_bare = collapsed_stage_extents(
                    pos,
                    CollapsedFrameSpec {
                        fan_open: true,
                        ..CollapsedFrameSpec::default()
                    },
                );
                assert_eq!(e_fan, e_fan_bare);
                assert!(e_label.0 >= e_fan.0 && e_label.1 >= e_fan.1);
                assert!(e_label.2 >= e_fan.2 && e_label.3 >= e_fan.3);

                if bw.is_none() {
                    assert!(e_fan.0 >= e_bubble.0 && e_fan.1 >= e_bubble.1);
                    assert!(e_fan.2 >= e_bubble.2 && e_fan.3 >= e_bubble.3);
                }

                let f_fan = compute_assistant_frame(area, pos, collapsed_mode(fan));
                let f_label = compute_assistant_frame(area, pos, collapsed_mode(label));
                let f_bubble = compute_assistant_frame(area, pos, collapsed_mode(bubble));
                assert!(f_label.x <= f_fan.x && f_label.y <= f_fan.y);
                assert!(f_label.x + f_label.width >= f_fan.x + f_fan.width - 1.0);
                assert!(f_label.y + f_label.height >= f_fan.y + f_fan.height - 1.0);
                // 跨子态球心恒定，缩窗时鼠标留在主球上不触发 mouseleave 振荡。
                let (bubble_cx, bubble_cy) = collapsed_orb_center(area, pos, false);
                assert!((f_fan.x + WINDOW_SHADOW_PAD + e_fan.0 - bubble_cx).abs() <= 1.0);
                assert!((f_fan.y + WINDOW_SHADOW_PAD + e_fan.2 - bubble_cy).abs() <= 1.0);
                assert!((f_bubble.x + WINDOW_SHADOW_PAD + e_bubble.0 - bubble_cx).abs() <= 1.0);
                assert!((f_bubble.y + WINDOW_SHADOW_PAD + e_bubble.2 - bubble_cy).abs() <= 1.0);
            }
        }
    }

    #[test]
    fn collapsed_fan_and_label_outer_sizes_match_visible_geometry() {
        let area = screen();
        let pos = FreePosition {
            x_permille: 9_800,
            y_permille: 5_000,
        };
        let fan = compute_assistant_frame(
            area,
            pos,
            collapsed_mode(CollapsedFrameSpec {
                fan_open: true,
                ..CollapsedFrameSpec::default()
            }),
        );
        assert_eq!(fan.width, 86.0 + 28.0 + 36.0);
        assert_eq!(fan.height, 78.0 + 78.0 + 36.0);
        let fan_with_hidden_bubble = compute_assistant_frame(
            area,
            pos,
            collapsed_mode(CollapsedFrameSpec {
                fan_open: true,
                bubble_width: Some(192.0),
                bubble_height: Some(46.0),
                ..CollapsedFrameSpec::default()
            }),
        );
        assert_eq!(fan_with_hidden_bubble, fan);
        let label = compute_assistant_frame(
            area,
            pos,
            collapsed_mode(CollapsedFrameSpec {
                fan_open: true,
                fan_label: true,
                ..CollapsedFrameSpec::default()
            }),
        );
        assert_eq!(label.width, 124.0 + 28.0 + 36.0);
    }

    #[test]
    fn collapsed_offscreen_or_invalid_drop_requests_clamp() {
        let area = screen();
        let pos = default_assistant_position();
        let spec = CollapsedFrameSpec::default();
        let (_, off_left) = position_from_collapsed_outer(-400.0, 200.0, area, false, pos, spec);
        assert!(off_left);
        let (_, off_bottom) = position_from_collapsed_outer(300.0, 1_500.0, area, false, pos, spec);
        assert!(off_bottom);
        let (fallback, invalid) =
            position_from_collapsed_outer(f64::NAN, 0.0, area, false, pos, spec);
        assert!(invalid);
        assert_eq!(fallback, default_assistant_position());
        let bad_bubble = collapsed_stage_extents(
            pos,
            CollapsedFrameSpec {
                bubble_width: Some(f64::INFINITY),
                bubble_height: Some(-10.0),
                ..spec
            },
        );
        assert_eq!(bad_bubble, (28.0, 28.0, 28.0, 28.0));
    }

    #[test]
    fn offscreen_drop_requests_clamp_while_inscreen_drop_does_not() {
        let area = screen();
        let (_, off_left) = position_from_outer(-120.0, 200.0, 224.0, 186.0, area);
        assert!(off_left);
        let (_, off_bottom) = position_from_outer(300.0, 950.0, 224.0, 186.0, area);
        assert!(off_bottom);
        let (_, in_screen) = position_from_outer(300.0, 200.0, 224.0, 186.0, area);
        assert!(!in_screen);
    }

    #[test]
    fn expanded_drawer_never_clips_in_any_quadrant() {
        let area = screen();
        for (x, y) in [(0, 0), (10_000, 0), (0, 10_000), (10_000, 10_000)] {
            let pos = FreePosition {
                x_permille: x,
                y_permille: y,
            };
            let frame = compute_assistant_frame(
                area,
                pos,
                IslandSurfaceMode::Expanded {
                    content_width: None,
                    content_height: 360.0,
                },
            );
            assert!(frame.x >= -WINDOW_SHADOW_PAD);
            assert!(frame.y >= -WINDOW_SHADOW_PAD);
            assert!(frame.x + frame.width <= area.width + WINDOW_SHADOW_PAD);
            assert!(frame.y + frame.height <= area.height + WINDOW_SHADOW_PAD);
        }
    }

    #[test]
    fn tucked_frame_snaps_to_nearest_edge_and_overlaps_edge_peek() {
        let area = screen();
        for (x, expect_right) in [(1_200, false), (8_800, true)] {
            let pos = FreePosition {
                x_permille: x,
                y_permille: 5_000,
            };
            let tucked = compute_assistant_frame(area, pos, IslandSurfaceMode::Tucked);
            let peek = compute_assistant_frame(
                area,
                pos,
                IslandSurfaceMode::Collapsed {
                    edge_peek: true,
                    spec: CollapsedFrameSpec::default(),
                },
            );
            assert_eq!(tucked.width, TUCK_PEEK_WIDTH);
            assert_eq!(tucked.height, TUCK_PEEK_HEIGHT);
            if expect_right {
                assert_eq!(tucked.x, area.width - TUCK_PEEK_WIDTH);
                assert!(peek.x + peek.width >= tucked.x + tucked.width);
            } else {
                assert_eq!(tucked.x, 0.0);
                assert!(peek.x <= tucked.x);
            }
            assert!(peek.y <= tucked.y && peek.y + peek.height >= tucked.y + tucked.height);
        }
    }

    #[test]
    fn expanded_custom_drawer_size_clamps_within_work_area() {
        let area = screen();
        let frame = compute_assistant_frame(
            area,
            default_assistant_position(),
            IslandSurfaceMode::Expanded {
                content_width: Some(1_200.0),
                content_height: 1_400.0,
            },
        );
        assert_eq!(frame.width, EXPANDED_MAX_WIDTH + WINDOW_SHADOW_PAD * 2.0);
        assert_eq!(frame.height, area.height - 12.0);
    }
}
