//! 任务栏 / Dock 原生状态反馈（进度条、未读角标与注意力提醒）。
//!
//! 全部基于 Tauri 2 内置安全 API，零新增依赖、零 `unsafe_code`。

use std::sync::{Mutex, OnceLock};

use tauri::window::{ProgressBarState, ProgressBarStatus};
use tauri::{AppHandle, Manager, UserAttentionType};

use crate::updater::UpdatePhase;

const MAIN_WINDOW: &str = "main";
#[cfg(any(target_os = "windows", test))]
const BADGE_SIZE: u32 = 16;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ProgressKind {
    None,
    Indeterminate,
    Normal(u8),
}

impl ProgressKind {
    fn into_state(self) -> ProgressBarState {
        match self {
            Self::None => ProgressBarState {
                status: Some(ProgressBarStatus::None),
                progress: None,
            },
            Self::Indeterminate => ProgressBarState {
                status: Some(ProgressBarStatus::Indeterminate),
                progress: None,
            },
            Self::Normal(percent) => ProgressBarState {
                status: Some(ProgressBarStatus::Normal),
                progress: Some(u64::from(percent.min(100))),
            },
        }
    }
}

#[derive(Default)]
struct TaskbarCache {
    session_progress: Option<ProgressKind>,
    updater_progress: Option<ProgressKind>,
    last_applied_progress: Option<ProgressKind>,
    last_badge: Option<u32>,
}

static TASKBAR_CACHE: OnceLock<Mutex<TaskbarCache>> = OnceLock::new();

fn taskbar_cache() -> &'static Mutex<TaskbarCache> {
    TASKBAR_CACHE.get_or_init(|| Mutex::new(TaskbarCache::default()))
}

/// 设置主窗口的任务栏 / Dock 状态（带去重缓存，避免多会话高频刷新时重复创建 Win32 HICON）。
#[tauri::command(async)]
pub fn desktop_set_taskbar_state(
    app: AppHandle,
    running: bool,
    progress_percent: Option<u8>,
    badge_count: u32,
    attention: bool,
) -> Result<(), String> {
    let Some(window) = app.get_webview_window(MAIN_WINDOW) else {
        return Ok(());
    };
    let next_session = match progress_percent {
        Some(percent) => ProgressKind::Normal(percent.min(100)),
        None if running => ProgressKind::Indeterminate,
        None => ProgressKind::None,
    };

    let (apply_progress, apply_badge) = {
        let mut cache = taskbar_cache()
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        cache.session_progress = Some(next_session);
        let effective = cache.updater_progress.unwrap_or(next_session);
        let progress_changed = cache.last_applied_progress != Some(effective);
        if progress_changed {
            cache.last_applied_progress = Some(effective);
        }
        let badge_changed = cache.last_badge != Some(badge_count);
        if badge_changed {
            cache.last_badge = Some(badge_count);
        }
        (progress_changed.then_some(effective), badge_changed)
    };

    if let Some(progress) = apply_progress {
        let _ = window.set_progress_bar(progress.into_state());
    }

    if apply_badge {
        #[cfg(not(target_os = "windows"))]
        {
            let _ = window.set_badge_count((badge_count > 0).then(|| i64::from(badge_count)));
        }
        #[cfg(target_os = "windows")]
        {
            let overlay = build_badge_overlay_icon(badge_count);
            let _ = window.set_overlay_icon(overlay);
        }
    }

    if attention && !window.is_focused().unwrap_or(false) {
        let _ = window.request_user_attention(Some(UserAttentionType::Informational));
    }
    Ok(())
}

/// 将桌面自更新下载/校验阶段同步到任务栏进度条（优先于会话进度，完成后自动恢复）。
pub fn sync_updater_progress(app: &AppHandle, phase: UpdatePhase, percent: u8) {
    let Some(window) = app.get_webview_window(MAIN_WINDOW) else {
        return;
    };
    let next_updater = match phase {
        UpdatePhase::Downloading => Some(ProgressKind::Normal(percent.min(100))),
        UpdatePhase::Verifying | UpdatePhase::Installing => Some(ProgressKind::Indeterminate),
        UpdatePhase::Idle
        | UpdatePhase::Checking
        | UpdatePhase::Available
        | UpdatePhase::Ready
        | UpdatePhase::Error => None,
    };
    let apply_progress = {
        let mut cache = taskbar_cache()
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        cache.updater_progress = next_updater;
        let effective = cache
            .updater_progress
            .or(cache.session_progress)
            .unwrap_or(ProgressKind::None);
        if cache.last_applied_progress == Some(effective) {
            None
        } else {
            cache.last_applied_progress = Some(effective);
            Some(effective)
        }
    };
    if let Some(progress) = apply_progress {
        let _ = window.set_progress_bar(progress.into_state());
    }
}

#[cfg(any(target_os = "windows", test))]
fn glyph_rows(ch: char) -> [u8; 5] {
    match ch {
        '0' => [0b111, 0b101, 0b101, 0b101, 0b111],
        '1' => [0b010, 0b110, 0b010, 0b010, 0b111],
        '2' => [0b111, 0b001, 0b111, 0b100, 0b111],
        '3' => [0b111, 0b001, 0b111, 0b001, 0b111],
        '4' => [0b101, 0b101, 0b111, 0b001, 0b001],
        '5' => [0b111, 0b100, 0b111, 0b001, 0b111],
        '6' => [0b111, 0b100, 0b111, 0b101, 0b111],
        '7' => [0b111, 0b001, 0b001, 0b010, 0b010],
        '8' => [0b111, 0b101, 0b111, 0b101, 0b111],
        '9' => [0b111, 0b101, 0b111, 0b001, 0b111],
        _ => [0b010, 0b010, 0b111, 0b010, 0b010],
    }
}

#[cfg(any(target_os = "windows", test))]
fn build_badge_overlay_rgba(count: u32) -> Option<Vec<u8>> {
    if count == 0 {
        return None;
    }
    let size = BADGE_SIZE as usize;
    let mut rgba = vec![0u8; size * size * 4];
    let center = (BADGE_SIZE as f32 - 1.0) / 2.0;
    let radius = 7.0f32;

    for y in 0..size {
        for x in 0..size {
            let dx = x as f32 - center;
            let dy = y as f32 - center;
            let dist = (dx * dx + dy * dy).sqrt();
            if dist <= radius + 0.5 {
                let coverage = (radius + 0.5 - dist).clamp(0.0, 1.0);
                let alpha = (coverage * 255.0).round() as u8;
                let idx = (y * size + x) * 4;
                // 高对比度提醒红底 (#DC2626)。
                rgba[idx] = 220;
                rgba[idx + 1] = 38;
                rgba[idx + 2] = 38;
                rgba[idx + 3] = alpha;
            }
        }
    }

    let glyph = if count >= 10 {
        '+'
    } else {
        char::from_digit(count, 10).unwrap_or('+')
    };
    let rows = glyph_rows(glyph);
    let ox = 6usize;
    let oy = 5usize;
    for (ry, bits) in rows.iter().enumerate() {
        for rx in 0..3usize {
            if (bits >> (2 - rx)) & 1 == 1 {
                let px = ox + rx;
                let py = oy + ry;
                if px < size && py < size {
                    let idx = (py * size + px) * 4;
                    rgba[idx] = 255;
                    rgba[idx + 1] = 255;
                    rgba[idx + 2] = 255;
                    rgba[idx + 3] = 255;
                }
            }
        }
    }
    Some(rgba)
}

#[cfg(target_os = "windows")]
fn build_badge_overlay_icon(count: u32) -> Option<tauri::image::Image<'static>> {
    build_badge_overlay_rgba(count)
        .map(|rgba| tauri::image::Image::new_owned(rgba, BADGE_SIZE, BADGE_SIZE))
}

#[cfg(test)]
mod tests {
    use super::{BADGE_SIZE, build_badge_overlay_rgba};

    #[test]
    fn badge_overlay_returns_none_for_zero() {
        assert!(build_badge_overlay_rgba(0).is_none());
    }

    #[test]
    fn badge_overlay_renders_expected_rgba_size_and_pixels() {
        for count in [1, 5, 12] {
            let rgba = build_badge_overlay_rgba(count).expect("应生成角标像素");
            assert_eq!(rgba.len(), (BADGE_SIZE * BADGE_SIZE * 4) as usize);
            assert!(rgba.as_chunks::<4>().0.iter().any(|px| px[3] > 0));
            assert!(
                rgba.as_chunks::<4>()
                    .0
                    .iter()
                    .any(|px| px[0] == 255 && px[1] == 255 && px[2] == 255 && px[3] == 255)
            );
        }
    }
}
