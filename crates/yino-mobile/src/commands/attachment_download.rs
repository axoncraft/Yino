//! 移动端正文附件下载、状态管理、缓存统计与原生打开方式（方案 A + 标准 ACTION_VIEW）。

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use serde_json::json;
use tauri::{Emitter as _, Manager as _};
use yino_client_core::workspace_media::{
    download_gateway_media_to_file_cancellable, media_target, sanitize_attachment_name,
};

use super::attachment_jni::{
    call_native_install_apk, call_native_open_chooser, call_native_open_default,
    call_native_open_pdf, call_native_save_file_to_downloads,
};
use super::attachment_store::{
    self, AttachmentCacheClearDto, AttachmentCacheStatsDto, DownloadedAttachmentDto,
};

/// 前端监听的附件下载进度事件名。
pub const ATTACHMENT_DOWNLOAD_PROGRESS_EVENT: &str = "yino://attachment-download-progress";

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

/// 打开已下载附件的结构化回执。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentOpenOutcomeDto {
    /// 执行动作：`opened` | `preview` | `redownload` | `deleted` | `saved` | `shared` | `cancelled` | `missing`。
    pub action: String,
    /// 原生执行状态：`launched` | `permission_required` | `fallback_shared` | `missing_file` | `no_app` | `failed` | `ok`。
    pub status: String,
    /// 中文提示文案。
    pub message: String,
}

fn active_cancel_flags() -> &'static Mutex<HashMap<String, Arc<AtomicBool>>> {
    static MAP: OnceLock<Mutex<HashMap<String, Arc<AtomicBool>>>> = OnceLock::new();
    MAP.get_or_init(|| Mutex::new(HashMap::new()))
}

fn active_profile_id() -> String {
    yino_client_core::connection::runtime()
        .active()
        .map(|profile| profile.id)
        .unwrap_or_else(|| "default".to_owned())
}

pub(crate) fn attachments_storage_root(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let data_dir = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("无法获取应用数据目录：{error}"))?;
    #[cfg(target_os = "android")]
    {
        // Tauri PathPlugin::getDataDir 返回 context.dataDir，而 FileProvider 的 <files-path>
        // 指向 context.filesDir（即 dataDir/files）。统一落盘到 files/ 并在首次访问时迁移旧数据。
        let files_root = data_dir.join("files");
        static MIGRATED: OnceLock<()> = OnceLock::new();
        MIGRATED.get_or_init(|| {
            attachment_store::migrate_legacy_root(&data_dir, &files_root);
        });
        Ok(files_root)
    }
    #[cfg(not(target_os = "android"))]
    {
        Ok(data_dir)
    }
}

/// 去掉 MIME 参数后返回规范值。
fn base_mime(raw_mime: &str) -> String {
    raw_mime
        .split(';')
        .next()
        .unwrap_or("application/octet-stream")
        .trim()
        .to_ascii_lowercase()
}

fn format_bytes(bytes: u64) -> String {
    if bytes < 1024 {
        format!("{bytes} B")
    } else if bytes < 1024 * 1024 {
        format!("{:.1} KB", bytes as f64 / 1024.0)
    } else {
        format!("{:.1} MB", bytes as f64 / (1024.0 * 1024.0))
    }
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

/// 把正文里的主机附件分块拉取到应用私有持久目录并记录索引。
#[tauri::command(async)]
pub fn mobile_download_attachment(
    app: tauri::AppHandle,
    path: String,
    file_name: Option<String>,
) -> Result<DownloadedAttachmentDto, String> {
    crate::android_tls::wait_ready();
    let (_root, remote_name) = media_target(&path)?;
    let display_name = sanitize_attachment_name(file_name.as_deref().unwrap_or(&remote_name));
    let part_path = temp_part_path(&app)?;
    let data_dir = attachments_storage_root(&app)?;
    let profile_id = active_profile_id();

    let cancel_flag = Arc::new(AtomicBool::new(false));
    let norm_key = attachment_store::normalize_remote_path(&path);
    {
        let mut map = active_cancel_flags()
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        map.insert(norm_key.clone(), Arc::clone(&cancel_flag));
    }

    let mut last_emit = Instant::now() - PROGRESS_EMIT_INTERVAL;
    let outcome = download_gateway_media_to_file_cancellable(
        &path,
        &part_path,
        &cancel_flag,
        |received, total, percent| {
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
        },
    )
    .and_then(|mime| {
        let clean_mime = base_mime(&mime);
        attachment_store::commit_downloaded_file(
            &data_dir,
            &profile_id,
            &path,
            &part_path,
            &display_name,
            &clean_mime,
        )
    });

    {
        let mut map = active_cancel_flags()
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        map.remove(&norm_key);
    }

    match outcome {
        Ok(dto) => {
            notify_native_toast(&format!("已下载：{}", dto.file_name));
            Ok(dto)
        }
        Err(message) => {
            let _ = fs::remove_file(&part_path);
            if message != "已取消下载" {
                notify_native_toast(&message);
            }
            Err(message)
        }
    }
}

/// 取消指定附件的下载任务。
#[tauri::command(async)]
pub fn mobile_cancel_attachment_download(path: String) {
    let key = attachment_store::normalize_remote_path(&path);
    if let Some(flag) = active_cancel_flags()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .get(&key)
    {
        flag.store(true, Ordering::Release);
    }
}

/// 批量查询远端附件的本地已下载状态。
#[tauri::command(async)]
pub fn mobile_attachment_status(
    app: tauri::AppHandle,
    paths: Vec<String>,
) -> Result<HashMap<String, DownloadedAttachmentDto>, String> {
    let data_dir = attachments_storage_root(&app)?;
    let profile_id = active_profile_id();
    Ok(attachment_store::lookup_batch(
        &data_dir,
        &profile_id,
        &paths,
    ))
}

/// 删除单个已下载附件副本。
#[tauri::command(async)]
pub fn mobile_delete_downloaded_attachment(
    app: tauri::AppHandle,
    path: String,
) -> Result<bool, String> {
    let data_dir = attachments_storage_root(&app)?;
    let profile_id = active_profile_id();
    let removed = attachment_store::delete_entry(&data_dir, &profile_id, &path)?;
    if removed {
        notify_native_toast("已清理本地附件副本");
    }
    Ok(removed)
}

/// 读取已下载附件缓存统计。
#[tauri::command(async)]
pub fn mobile_attachment_cache_stats(
    app: tauri::AppHandle,
) -> Result<AttachmentCacheStatsDto, String> {
    let data_dir = attachments_storage_root(&app)?;
    Ok(attachment_store::cache_stats(&data_dir))
}

/// 一键清空全部已下载附件缓存。
#[tauri::command(async)]
pub fn mobile_clear_attachment_cache(
    app: tauri::AppHandle,
) -> Result<AttachmentCacheClearDto, String> {
    let data_dir = attachments_storage_root(&app)?;
    let outcome = attachment_store::clear_all(&data_dir)?;
    notify_native_toast(&format!(
        "已清理 {} 个附件，释放 {}",
        outcome.removed_count,
        format_bytes(outcome.freed_bytes)
    ));
    Ok(outcome)
}

/// 打开已下载附件：默认弹出方案 A 原生 Material 3「选择打开方式」操作单。
#[tauri::command(async)]
pub fn mobile_open_attachment(
    app: tauri::AppHandle,
    path: String,
    mode: Option<String>,
    can_preview_text: Option<bool>,
) -> Result<AttachmentOpenOutcomeDto, String> {
    let data_dir = attachments_storage_root(&app)?;
    let profile_id = active_profile_id();
    let Some(entry) = attachment_store::lookup_existing(&data_dir, &profile_id, &path) else {
        return Ok(AttachmentOpenOutcomeDto {
            action: "missing".to_owned(),
            status: "missing_file".to_owned(),
            message: "本地文件已失效，请重新下载".to_owned(),
        });
    };

    let ext = Path::new(&entry.file_name)
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    let is_apk = ext == "apk";
    let is_pdf = ext == "pdf";
    let text_preview = can_preview_text.unwrap_or(false) && !is_pdf;

    let selected = match mode.as_deref() {
        Some("sheet") | None => {
            let spec = build_attachment_action_sheet_json(&entry, is_apk, is_pdf, text_preview);
            match super::native_ui::show_native_action_sheet(&spec)? {
                Some(choice) => choice,
                None => {
                    return Ok(AttachmentOpenOutcomeDto {
                        action: "cancelled".to_owned(),
                        status: "ok".to_owned(),
                        message: String::new(),
                    });
                }
            }
        }
        Some(other) => other.to_owned(),
    };

    execute_attachment_action(&data_dir, &profile_id, &entry, &selected)
}

fn build_attachment_action_sheet_json(
    entry: &DownloadedAttachmentDto,
    is_apk: bool,
    is_pdf: bool,
    text_preview: bool,
) -> String {
    let ext = Path::new(&entry.file_name)
        .extension()
        .and_then(|v| v.to_str())
        .unwrap_or("文件")
        .to_ascii_uppercase();
    let subtitle = format!("{} · {}", ext, format_bytes(entry.size_bytes));
    let mut items = Vec::new();
    if is_apk {
        items.push(json!({
            "id": "install",
            "label": "安装应用",
            "icon": "install"
        }));
    } else if is_pdf {
        items.push(json!({
            "id": "preview_pdf",
            "label": "内置阅读",
            "icon": "read"
        }));
    } else if text_preview {
        items.push(json!({
            "id": "preview",
            "label": "内置预览",
            "icon": "preview"
        }));
    }
    items.push(json!({
        "id": "open_external",
        "label": "其他应用",
        "icon": "open_external"
    }));
    items.push(json!({
        "id": "share",
        "label": "分享文件",
        "icon": "share"
    }));
    items.push(json!({
        "id": "save_downloads",
        "label": "存到下载",
        "icon": "download"
    }));
    items.push(json!({
        "id": "redownload",
        "label": "重新下载",
        "icon": "refresh"
    }));
    items.push(json!({
        "id": "delete",
        "label": "清理文件",
        "icon": "trash",
        "danger": true
    }));

    json!({
        "layout": "grid",
        "badge": ext,
        "title": entry.file_name,
        "subtitle": subtitle,
        "items": items
    })
    .to_string()
}

fn execute_attachment_action(
    data_dir: &Path,
    profile_id: &str,
    entry: &DownloadedAttachmentDto,
    action: &str,
) -> Result<AttachmentOpenOutcomeDto, String> {
    match action {
        "preview" => Ok(AttachmentOpenOutcomeDto {
            action: "preview".to_owned(),
            status: "ok".to_owned(),
            message: String::new(),
        }),
        "redownload" => Ok(AttachmentOpenOutcomeDto {
            action: "redownload".to_owned(),
            status: "ok".to_owned(),
            message: String::new(),
        }),
        "delete" => {
            let _ = attachment_store::delete_entry(data_dir, profile_id, &entry.remote_path)?;
            notify_native_toast("已清理本地附件副本");
            Ok(AttachmentOpenOutcomeDto {
                action: "deleted".to_owned(),
                status: "ok".to_owned(),
                message: "已清理本地附件副本".to_owned(),
            })
        }
        "install" => {
            let status = call_native_install_apk(&entry.local_path)?;
            let message = match status.as_str() {
                "launched" => "已拉起系统安装器",
                "permission_required" => "请先允许安装未知应用，授权返回后将自动继续安装",
                "missing_file" => "安装包文件不存在，请重新下载",
                _ => "系统未接受安装请求，请重试",
            };
            Ok(AttachmentOpenOutcomeDto {
                action: "opened".to_owned(),
                status,
                message: message.to_owned(),
            })
        }
        "preview_pdf" => {
            let ok = call_native_open_pdf(&entry.local_path, &entry.file_name)?;
            Ok(AttachmentOpenOutcomeDto {
                action: "opened".to_owned(),
                status: if ok { "launched" } else { "failed" }.to_owned(),
                message: if ok {
                    "已打开原生 PDF 阅读器"
                } else {
                    "打开 PDF 阅读器失败"
                }
                .to_owned(),
            })
        }
        "open_external" => {
            let status =
                call_native_open_default(&entry.local_path, &entry.mime, &entry.file_name)?;
            let message = match status.as_str() {
                "launched" => "已调起系统打开方式",
                "permission_required" => "请先允许安装未知应用，授权返回后将自动继续安装",
                "fallback_shared" => "未找到直接打开的应用，已调起系统分享",
                "missing_file" => "本地文件不存在，请重新下载",
                _ => "没有找到可打开此文件的应用",
            };
            Ok(AttachmentOpenOutcomeDto {
                action: "opened".to_owned(),
                status,
                message: message.to_owned(),
            })
        }
        "open_chooser" => {
            let status =
                call_native_open_chooser(&entry.local_path, &entry.mime, &entry.file_name)?;
            let message = match status.as_str() {
                "launched" => "已调起应用选择器",
                "permission_required" => "请先允许安装未知应用，授权返回后将自动继续安装",
                "missing_file" => "本地文件不存在，请重新下载",
                "no_app" => "没有找到可打开此文件的应用",
                _ => "调起应用选择器失败，请重试",
            };
            Ok(AttachmentOpenOutcomeDto {
                action: "opened".to_owned(),
                status,
                message: message.to_owned(),
            })
        }
        "share" => {
            let ok = super::native_ui::share_native_file(
                &entry.local_path,
                &entry.mime,
                &entry.file_name,
            )?;
            Ok(AttachmentOpenOutcomeDto {
                action: "shared".to_owned(),
                status: if ok { "launched" } else { "failed" }.to_owned(),
                message: if ok {
                    "已打开系统分享"
                } else {
                    "打开分享失败"
                }
                .to_owned(),
            })
        }
        "save_downloads" => {
            call_native_save_file_to_downloads(
                Path::new(&entry.local_path),
                &entry.file_name,
                &entry.mime,
            )?;
            Ok(AttachmentOpenOutcomeDto {
                action: "saved".to_owned(),
                status: "ok".to_owned(),
                message: format!("已保存到下载/Yino/{}", entry.file_name),
            })
        }
        _ => Ok(AttachmentOpenOutcomeDto {
            action: "cancelled".to_owned(),
            status: "ok".to_owned(),
            message: String::new(),
        }),
    }
}

#[cfg(target_os = "android")]
fn notify_native_toast(message: &str) {
    super::native_ui::show_native_toast(message);
}

#[cfg(not(target_os = "android"))]
fn notify_native_toast(_message: &str) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn apk_action_sheet_uses_grid_layout_with_single_external_open() {
        let entry = DownloadedAttachmentDto {
            remote_path: "/tmp/Yino.apk".to_owned(),
            local_path: "/data/user/0/com.yino.mobile/files/attachments/hash/Yino.apk".to_owned(),
            file_name: "Yino.apk".to_owned(),
            mime: "application/vnd.android.package-archive".to_owned(),
            size_bytes: 31_352_422,
            downloaded_at_ms: 1,
        };
        let raw = build_attachment_action_sheet_json(&entry, true, false, false);
        let parsed: serde_json::Value = serde_json::from_str(&raw).expect("valid json");
        assert_eq!(parsed["layout"], "grid");
        assert_eq!(parsed["badge"], "APK");
        let items = parsed["items"].as_array().expect("items array");
        assert_eq!(items.len(), 6);
        let ids: Vec<&str> = items
            .iter()
            .filter_map(|item| item["id"].as_str())
            .collect();
        assert!(ids.contains(&"install"));
        assert!(ids.contains(&"open_external"));
        assert!(!ids.contains(&"open_chooser"));
    }
}
