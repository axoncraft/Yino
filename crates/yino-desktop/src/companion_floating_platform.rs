//! 头像悬浮球的自由二维坐标双射与四象限智能展开几何引擎（纯计算，无 GUI 依赖）。

use yino_client_core::island_prefs::{FreePosition, MAX_FREE_COORD_PERMILLE};

use crate::companion_island_platform::{
    ALERT_DEFAULT_HEIGHT, ALERT_MAX_HEIGHT, ALERT_MIN_HEIGHT, ALERT_WIDTH, EDGE_MARGIN,
    EXPANDED_DEFAULT_HEIGHT, EXPANDED_DEFAULT_WIDTH, EXPANDED_MAX_HEIGHT, EXPANDED_MAX_WIDTH,
    EXPANDED_MIN_HEIGHT, EXPANDED_MIN_WIDTH, IslandSurfaceMode, IslandWindowFrame,
    TUCK_PEEK_HEIGHT, TUCK_PEEK_WIDTH, WINDOW_SHADOW_PAD, WorkAreaRect,
};

/// 头像悬浮球内容宽度（逻辑像素，容纳左侧扇形放射能力球与外侧浮动标签）。
pub const ASSISTANT_ORB_WIDTH: f64 = 204.0;
/// 头像悬浮球本体直径（逻辑像素）。
pub const ASSISTANT_ORB_SIZE: f64 = 48.0;
/// 头顶轻气泡与扇形放射操作区预留额外高度（逻辑像素）。
pub const ASSISTANT_BUBBLE_EXTRA_H: f64 = 120.0;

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
        IslandSurfaceMode::Collapsed { edge_peek } => {
            let x = if edge_peek {
                if clamped_pos.x_permille >= 5_000 {
                    base_max_x
                } else {
                    base_min_x
                }
            } else {
                base_x
            };
            return IslandWindowFrame {
                x: x.round(),
                y: base_y.round(),
                width: collapsed_w.round(),
                height: collapsed_h.round(),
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

#[cfg(test)]
mod tests {
    use super::*;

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
        for x in [0, 1_500, 5_000, 8_200, 10_000] {
            for y in [0, 2_000, 5_000, 9_600, 10_000] {
                let pos = FreePosition {
                    x_permille: x,
                    y_permille: y,
                };
                let frame = compute_assistant_frame(
                    area,
                    pos,
                    IslandSurfaceMode::Collapsed { edge_peek: false },
                );
                let (round_trip, needs_clamp) =
                    position_from_outer(frame.x, frame.y, frame.width, frame.height, area);
                assert!(!needs_clamp, "屏内坐标不应触发回弹钳制");
                let rebuilt = compute_assistant_frame(
                    area,
                    round_trip,
                    IslandSurfaceMode::Collapsed { edge_peek: false },
                );
                assert!((rebuilt.x - frame.x).abs() <= 1.0);
                assert!((rebuilt.y - frame.y).abs() <= 1.0);
            }
        }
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
                IslandSurfaceMode::Collapsed { edge_peek: true },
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
