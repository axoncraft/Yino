//! 桌面端原生文件拖放（OS 真实路径零 Base64 拷贝）。
//!
//! 监听 Tauri 2 `WindowEvent::DragDrop`，在 Rust 侧直接对文件执行
//! `conversation::attachment::adopt` 暂存，并把目录列表回传前端提示注册为工作区。

use std::path::PathBuf;

use serde::Serialize;
use tauri::{DragDropEvent, Emitter, WebviewWindow, WindowEvent};

use crate::conversation::attachment::StagedAttachment;

/// 原生拖放悬停状态变化事件（布尔值：是否正在拖入）。
pub const NATIVE_DRAG_STATE_EVENT: &str = "yino://native-drag-state";
/// 原生拖放完成事件（附带已暂存附件、目录列表与失败说明）。
pub const NATIVE_FILES_DROPPED_EVENT: &str = "yino://native-files-dropped";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct NativeDropPayload {
    attachments: Vec<StagedAttachment>,
    directories: Vec<String>,
    errors: Vec<String>,
}

/// 为指定窗口挂载原生文件拖放监听（主窗口与悬浮球共用）。
pub fn install(window: &WebviewWindow) {
    let handle = window.clone();
    window.on_window_event(move |event| {
        if let WindowEvent::DragDrop(drop_event) = event {
            match drop_event {
                DragDropEvent::Enter { .. } => {
                    let _ = handle.emit_to(handle.label(), NATIVE_DRAG_STATE_EVENT, true);
                }
                DragDropEvent::Leave => {
                    let _ = handle.emit_to(handle.label(), NATIVE_DRAG_STATE_EVENT, false);
                }
                DragDropEvent::Drop { paths, .. } => {
                    let _ = handle.emit_to(handle.label(), NATIVE_DRAG_STATE_EVENT, false);
                    let owned_paths: Vec<PathBuf> = paths.clone();
                    let target = handle.clone();
                    tauri::async_runtime::spawn_blocking(move || {
                        let payload = process_dropped_paths(&owned_paths);
                        let _ = target.emit_to(target.label(), NATIVE_FILES_DROPPED_EVENT, payload);
                    });
                }
                _ => {}
            }
        }
    });
}

fn process_dropped_paths(paths: &[PathBuf]) -> NativeDropPayload {
    let mut attachments = Vec::new();
    let mut directories = Vec::new();
    let mut errors = Vec::new();
    for path in paths {
        let display = path.to_string_lossy().to_string();
        if path.is_dir() {
            directories.push(display);
        } else if path.is_file() {
            match crate::conversation::attachment::adopt(&display) {
                Ok(staged) => attachments.push(staged),
                Err(error) => errors.push(error),
            }
        } else {
            errors.push(format!("无法读取拖入路径：{display}"));
        }
    }
    NativeDropPayload {
        attachments,
        directories,
        errors,
    }
}
