//! 移动端正文附件下载命令：复用 `axon_client_core::workspace_media` 分块拉取并写入系统下载目录。

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

#[cfg(test)]
use axon_client_core::workspace_media::{compute_percent, is_allowed_download_mime};
use axon_client_core::workspace_media::{
    download_gateway_media_to_file, media_target, sanitize_attachment_name,
};
use serde::Serialize;
use tauri::{Emitter as _, Manager as _};

/// 前端监听的附件下载进度事件名。
pub const ATTACHMENT_DOWNLOAD_PROGRESS_EVENT: &str = "axon://attachment-download-progress";

/// 前端进度上报最小间隔，避免弱网/高频分块刷屏 IPC。
const PROGRESS_EMIT_INTERVAL: Duration = Duration::from_millis(160);

static TEMP_SEQ: AtomicU64 = AtomicU64::new(1);

/// 下载进度载荷。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct AttachmentDownloadProgress {
    path: String,
    received_bytes: u64,
    total_bytes: u64,
    percent: u8,
}

/// 去掉 MIME 参数后返回规范值，避免 Android MediaStore 拒绝带 charset 的类型。
fn base_mime(raw_mime: &str) -> String {
    raw_mime
        .split(';')
        .next()
        .unwrap_or("application/octet-stream")
        .trim()
        .to_ascii_lowercase()
}

fn temp_part_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_cache_dir()
        .map_err(|error| format!("无法获取缓存目录：{error}"))?
        .join("attachment-downloads");
    fs::create_dir_all(&dir).map_err(|error| format!("无法创建下载缓存目录：{error}"))?;
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);
    let seq = TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
    Ok(dir.join(format!("att-{nanos}-{seq}.part")))
}

/// 把正文里的主机附件分块拉取到应用缓存，再交由系统下载目录保存。
///
/// # Errors
///
/// 路径非法、网关拒读、MIME 不允许、下载中断或系统写入失败时返回中文原因。
#[tauri::command(async)]
pub fn mobile_download_attachment(
    app: tauri::AppHandle,
    path: String,
    file_name: Option<String>,
) -> Result<String, String> {
    crate::android_tls::wait_ready();
    let (_root, remote_name) = media_target(&path)?;
    let display_name = sanitize_attachment_name(file_name.as_deref().unwrap_or(&remote_name));
    let part_path = temp_part_path(&app)?;
    let mut last_emit = Instant::now() - PROGRESS_EMIT_INTERVAL;
    let outcome =
        match download_gateway_media_to_file(&path, &part_path, |received, total, percent| {
            let done = received >= total && total > 0;
            if done || last_emit.elapsed() >= PROGRESS_EMIT_INTERVAL {
                last_emit = Instant::now();
                let _ = app.emit(
                    ATTACHMENT_DOWNLOAD_PROGRESS_EVENT,
                    AttachmentDownloadProgress {
                        path: path.clone(),
                        received_bytes: received,
                        total_bytes: total,
                        percent,
                    },
                );
            }
        }) {
            Ok(mime) => {
                let clean_mime = base_mime(&mime);
                call_native_save_file_to_downloads(&part_path, &display_name, &clean_mime)
                    .map_err(|message| (message, false))
            }
            Err(message) => Err((message, true)),
        };
    let _ = fs::remove_file(&part_path);
    match outcome {
        Ok(()) => Ok(format!("已保存到下载/Axon/{display_name}")),
        Err((message, need_toast)) => {
            if need_toast {
                notify_native_toast(&message);
            }
            Err(message)
        }
    }
}

#[cfg(target_os = "android")]
fn call_native_save_file_to_downloads(
    source_path: &Path,
    name: &str,
    mime: &str,
) -> Result<(), String> {
    use jni::objects::JValue;

    let source = source_path
        .to_str()
        .ok_or_else(|| "临时下载路径不是合法 UTF-8".to_owned())?;
    let saved = crate::android_tls::with_android_bridge(|env, handles| {
        let j_source = env.new_string(source)?;
        let j_name = env.new_string(name)?;
        let j_mime = env.new_string(mime)?;
        let res = env.call_static_method(
            &handles.native_ui_class,
            jni::jni_str!("saveFileToDownloads"),
            jni::jni_sig!(
                "(Landroid/content/Context;Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;)Z"
            ),
            &[
                JValue::Object(handles.app_context.as_ref()),
                JValue::Object(j_source.as_ref()),
                JValue::Object(j_name.as_ref()),
                JValue::Object(j_mime.as_ref()),
            ],
        )?;
        res.z()
    })?;
    if saved {
        Ok(())
    } else {
        Err("保存到系统下载目录失败".to_owned())
    }
}

#[cfg(not(target_os = "android"))]
fn call_native_save_file_to_downloads(
    _source_path: &Path,
    _name: &str,
    _mime: &str,
) -> Result<(), String> {
    Err("当前平台未启用移动端原生下载桥接".to_owned())
}

#[cfg(target_os = "android")]
fn notify_native_toast(message: &str) {
    use jni::objects::JValue;

    let _ = crate::android_tls::with_android_bridge(|env, handles| {
        let j_message = env.new_string(message)?;
        let res = env.call_static_method(
            &handles.native_ui_class,
            jni::jni_str!("showToast"),
            jni::jni_sig!("(Landroid/content/Context;Ljava/lang/String;)V"),
            &[
                JValue::Object(handles.app_context.as_ref()),
                JValue::Object(j_message.as_ref()),
            ],
        )?;
        res.v()
    });
}

#[cfg(not(target_os = "android"))]
fn notify_native_toast(_message: &str) {}

#[cfg(test)]
mod tests {
    use super::{compute_percent, is_allowed_download_mime, sanitize_attachment_name};

    #[test]
    fn reexported_helpers_behave_consistently() {
        assert_eq!(sanitize_attachment_name("a/b/demo.pdf"), "demo.pdf");
        assert!(is_allowed_download_mime("image/png"));
        assert_eq!(compute_percent(50, 100), 50);
    }
}
