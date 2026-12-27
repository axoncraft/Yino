//! 移动端正文附件下载命令：经网关分块接口流式拉取并写入系统下载目录。
//!
//! 穿透隧道与直连档案共用 `/api/v1/media/chunk` JSON 通道，不在 JS 堆里攒整包
//! Base64，也不走 `<a href>` 触发 WebView 导航（避免 502 错误把页面替成白屏）。

use std::fs::{self, File};
use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use axon_client_core::workspace_media::{fetch_media_chunk, media_target};
use serde::Serialize;
use tauri::{Emitter as _, Manager as _};

/// 前端监听的附件下载进度事件名。
pub const ATTACHMENT_DOWNLOAD_PROGRESS_EVENT: &str = "axon://attachment-download-progress";

/// 单次分块大小（512 KiB，与隧道更新下载同档）。
const CHUNK_LIMIT: usize = 512 * 1024;
/// 单个附件允许下载的最大字节数（512 MiB）。
const MAX_DOWNLOAD_BYTES: u64 = 512 * 1024 * 1024;
/// 前端进度上报最小间隔，避免弱网/高频分块刷屏 IPC。
const PROGRESS_EMIT_INTERVAL: Duration = Duration::from_millis(160);

static TEMP_SEQ: AtomicU64 = AtomicU64::new(1);

/// 允许落盘到系统下载目录的 MIME 类型集合（拒绝可脚本执行的 HTML/SVG）。
const ALLOWED_DOWNLOAD_MIMES: [&str; 25] = [
    "application/vnd.android.package-archive",
    "application/pdf",
    "application/zip",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "application/epub+zip",
    "application/x-7z-compressed",
    "application/gzip",
    "application/x-tar",
    "text/markdown",
    "text/plain",
    "application/json",
    "text/csv",
    "audio/mpeg",
    "audio/wav",
    "audio/mp4",
    "audio/aac",
    "audio/ogg",
    "audio/flac",
    "audio/opus",
    "video/mp4",
    "video/x-m4v",
    "video/quicktime",
    "video/webm",
];

/// 下载进度载荷。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct AttachmentDownloadProgress {
    path: String,
    received_bytes: u64,
    total_bytes: u64,
    percent: u8,
}

/// 清洗下载文件名：剔除目录分隔与非法字符，保留合法扩展名。
pub fn sanitize_attachment_name(name: &str) -> String {
    let tail = name.rsplit(['\\', '/']).next().unwrap_or(name).trim();
    let filtered: String = tail
        .chars()
        .filter(|ch| {
            ch.is_alphanumeric() || matches!(ch, '_' | '-' | ' ' | '.' | '\u{4e00}'..='\u{9fff}')
        })
        .take(120)
        .collect();
    let cleaned = filtered.trim_matches(|ch: char| ch == ' ' || ch == '.');
    if cleaned.is_empty() {
        "axon-attachment".to_owned()
    } else {
        cleaned.to_owned()
    }
}

/// 判断网关返回的 MIME 是否允许作为下载附件落盘。
#[must_use]
pub fn is_allowed_download_mime(raw_mime: &str) -> bool {
    let base = raw_mime
        .split(';')
        .next()
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase();
    ALLOWED_DOWNLOAD_MIMES.contains(&base.as_str())
        || base.starts_with("image/") && base != "image/svg+xml"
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

fn compute_percent(received: u64, total: u64) -> u8 {
    if total == 0 {
        return 0;
    }
    ((received.min(total) as u128 * 100) / total as u128) as u8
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
    let (root, remote_name) = media_target(&path)?;
    let display_name = sanitize_attachment_name(file_name.as_deref().unwrap_or(&remote_name));
    let part_path = temp_part_path(&app)?;
    let outcome = match fetch_to_temp_file(&app, &path, &root, &remote_name, &part_path) {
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

fn fetch_to_temp_file(
    app: &tauri::AppHandle,
    logical_path: &str,
    root: &str,
    remote_name: &str,
    part_path: &Path,
) -> Result<String, String> {
    let mut file =
        File::create(part_path).map_err(|error| format!("创建临时下载文件失败：{error}"))?;
    let mut offset = 0_u64;
    let mut expected_total: Option<u64> = None;
    let mut resolved_mime = String::new();
    let mut last_emit = Instant::now() - PROGRESS_EMIT_INTERVAL;

    loop {
        let chunk = fetch_media_chunk(root, remote_name, offset, CHUNK_LIMIT)?;
        if chunk.offset != offset {
            return Err("下载分块偏移异常，已中止保存".to_owned());
        }
        if chunk.total_bytes == 0 || chunk.total_bytes > MAX_DOWNLOAD_BYTES {
            return Err("附件为空或超过 512 MB 下载上限".to_owned());
        }
        if expected_total.is_none() {
            if !is_allowed_download_mime(&chunk.mime) {
                return Err("该附件类型不支持下载".to_owned());
            }
            resolved_mime = chunk.mime.clone();
            expected_total = Some(chunk.total_bytes);
        } else if expected_total != Some(chunk.total_bytes) {
            return Err("下载期间附件大小发生变化，请重试".to_owned());
        }
        let total = chunk.total_bytes;
        if chunk.data.is_empty() && !chunk.eof {
            return Err("网关返回空分块，已中止下载".to_owned());
        }
        if !chunk.data.is_empty() {
            file.write_all(&chunk.data)
                .map_err(|error| format!("写入临时下载文件失败：{error}"))?;
            offset = offset.saturating_add(chunk.data.len() as u64);
        }
        if offset > total {
            return Err("下载数据超出预期大小，已中止保存".to_owned());
        }
        let done = chunk.eof || offset >= total;
        if done || last_emit.elapsed() >= PROGRESS_EMIT_INTERVAL {
            last_emit = Instant::now();
            let _ = app.emit(
                ATTACHMENT_DOWNLOAD_PROGRESS_EVENT,
                AttachmentDownloadProgress {
                    path: logical_path.to_owned(),
                    received_bytes: offset,
                    total_bytes: total,
                    percent: compute_percent(offset, total),
                },
            );
        }
        if done {
            if offset != total {
                return Err("下载内容不完整，请重试".to_owned());
            }
            break;
        }
    }
    file.flush()
        .map_err(|error| format!("刷新临时下载文件失败：{error}"))?;
    Ok(resolved_mime)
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
    fn sanitizes_attachment_name_preserving_extension() {
        assert_eq!(
            sanitize_attachment_name("a/b/app-universal-release.apk"),
            "app-universal-release.apk"
        );
        assert_eq!(sanitize_attachment_name("..\\bad:name?.pdf"), "badname.pdf");
        assert_eq!(sanitize_attachment_name("..."), "axon-attachment");
    }

    #[test]
    fn allows_safe_attachment_mimes_and_blocks_scriptable_ones() {
        assert!(is_allowed_download_mime(
            "application/vnd.android.package-archive"
        ));
        assert!(is_allowed_download_mime("text/markdown; charset=utf-8"));
        assert!(is_allowed_download_mime("image/png"));
        assert!(!is_allowed_download_mime("text/html; charset=utf-8"));
        assert!(!is_allowed_download_mime("image/svg+xml"));
        assert!(!is_allowed_download_mime("application/javascript"));
    }

    #[test]
    fn bounds_download_percent() {
        assert_eq!(compute_percent(0, 0), 0);
        assert_eq!(compute_percent(25, 100), 25);
        assert_eq!(compute_percent(150, 100), 100);
    }
}
