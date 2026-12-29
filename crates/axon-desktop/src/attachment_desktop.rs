//! 桌面端正文附件原生打开闭环。
//!
//! 本机档案直接校验并复用真实路径；云档案 / HTTP / data 地址下载至应用缓存受管目录
//! （按路径 SHA-256 前 16 位隔离），并通过原生 OS `popup_menu` 提供：
//! 系统默认应用打开、应用内预览、用其他应用打开（`axon_shell_assoc`）、在文件管理器中显示与另存为。

use std::collections::HashMap;
use std::fs::{self, File};
use std::io::Read as _;
use std::path::Path;
use std::sync::atomic::{AtomicU8, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use axon_client_core::workspace_media::{MAX_DOWNLOAD_BYTES, download_gateway_media_to_file};
use base64::Engine as _;
use serde::Serialize;
use sha2::{Digest, Sha256};
use tauri::menu::{CheckMenuItem, IsMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

const ATTACHMENT_PROGRESS_EVENT: &str = "axon://attachment-download-progress";
const MAX_TOKEN_CACHE: usize = 8;

/// 已准备完毕、可供原生打开的附件元数据。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopPreparedAttachment {
    /// 本地真实绝对路径。
    pub local_path: String,
    /// 展示文件名。
    pub file_name: String,
    /// 字节大小。
    pub size_bytes: u64,
    /// 是否为云档案/远程受管缓存副本。
    pub is_cloud_cache: bool,
}

#[derive(Default)]
struct MenuAppCache {
    order: Vec<String>,
    by_token: HashMap<String, Vec<String>>,
}

static MENU_APPS: OnceLock<Mutex<MenuAppCache>> = OnceLock::new();

fn remember_token_apps(token: &str, app_ids: Vec<String>) {
    let mut cache = MENU_APPS
        .get_or_init(|| Mutex::new(MenuAppCache::default()))
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    cache.order.retain(|item| item != token);
    cache.order.push(token.to_owned());
    cache.by_token.insert(token.to_owned(), app_ids);
    while cache.order.len() > MAX_TOKEN_CACHE {
        let removed = cache.order.remove(0);
        cache.by_token.remove(&removed);
    }
}

fn lookup_token_app(token: &str, index: usize) -> Option<String> {
    let cache = MENU_APPS
        .get_or_init(|| Mutex::new(MenuAppCache::default()))
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    cache.by_token.get(token)?.get(index).cloned()
}

fn short_source_hash(source: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(source.as_bytes());
    hex::encode(&hasher.finalize()[..8])
}

/// 准备桌面端附件本地路径：本机直用，云档案/远程文件受管缓存原子下载（带进度节流与超时）。
#[tauri::command(async)]
pub fn desktop_attachment_prepare(
    app: AppHandle,
    window: WebviewWindow,
    source: String,
    file_name: Option<String>,
) -> Result<DesktopPreparedAttachment, String> {
    let trimmed = source.trim();
    if trimmed.is_empty() {
        return Err("附件地址为空".to_owned());
    }
    let is_remote = trimmed.starts_with("http://")
        || trimmed.starts_with("https://")
        || trimmed.starts_with("data:")
        || axon_client_core::conversation::attachment::is_gateway_source();
    if !is_remote {
        let canonical = Path::new(trimmed)
            .canonicalize()
            .map_err(|error| format!("读取本地附件失败：{error}"))?;
        let meta =
            fs::metadata(&canonical).map_err(|error| format!("读取本地附件失败：{error}"))?;
        if !meta.is_file() {
            return Err("附件不存在或不是普通文件".to_owned());
        }
        let name = canonical
            .file_name()
            .and_then(|value| value.to_str())
            .unwrap_or("attachment")
            .to_owned();
        return Ok(DesktopPreparedAttachment {
            local_path: canonical.to_string_lossy().to_string(),
            file_name: name,
            size_bytes: meta.len(),
            is_cloud_cache: false,
        });
    }

    let safe_file = crate::export::resolve_download_filename(trimmed, file_name.as_deref());
    let cache_dir = app
        .path()
        .app_cache_dir()
        .map_err(|error| format!("获取缓存目录失败：{error}"))?
        .join("attachments")
        .join(short_source_hash(trimmed));
    fs::create_dir_all(&cache_dir).map_err(|error| format!("创建附件缓存目录失败：{error}"))?;
    let dest = cache_dir.join(&safe_file);

    if dest.is_file()
        && let Ok(meta) = fs::metadata(&dest)
        && meta.len() > 0
    {
        return Ok(DesktopPreparedAttachment {
            local_path: dest.to_string_lossy().to_string(),
            file_name: safe_file,
            size_bytes: meta.len(),
            is_cloud_cache: true,
        });
    }

    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let part = cache_dir.join(format!("{safe_file}.part.{nonce}"));
    let target_label = window.label().to_owned();
    let emit_source = trimmed.to_owned();
    let last_percent = AtomicU8::new(u8::MAX);
    let outcome = if let Some((_, payload)) = trimmed
        .strip_prefix("data:")
        .and_then(|r| r.split_once(','))
    {
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(payload.trim())
            .map_err(|error| format!("解码附件数据失败：{error}"))?;
        fs::write(&part, &bytes).map_err(|error| format!("写入附件缓存失败：{error}"))
    } else if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        let agent = ureq::Agent::config_builder()
            .timeout_global(Some(Duration::from_secs(60)))
            .build()
            .new_agent();
        let response = agent
            .get(trimmed)
            .call()
            .map_err(|error| format!("下载附件失败：{error}"))?;
        let mut reader = response
            .into_body()
            .into_reader()
            .take(MAX_DOWNLOAD_BYTES + 1);
        let mut file = File::create(&part).map_err(|error| format!("创建附件缓存失败：{error}"))?;
        let copied = std::io::copy(&mut reader, &mut file)
            .map_err(|error| format!("写入附件缓存失败：{error}"))?;
        if copied > MAX_DOWNLOAD_BYTES {
            Err("附件超过 512 MB 下载上限".to_owned())
        } else {
            Ok(())
        }
    } else {
        download_gateway_media_to_file(trimmed, &part, |_, _, percent| {
            let clamped = percent.min(100);
            if last_percent.swap(clamped, Ordering::Relaxed) == clamped {
                return;
            }
            let _ = window.emit_to(
                &target_label,
                ATTACHMENT_PROGRESS_EVENT,
                serde_json::json!({
                    "path": emit_source,
                    "percent": clamped,
                }),
            );
        })
        .map(|_| ())
    };
    if let Err(error) = outcome {
        let _ = fs::remove_file(&part);
        return Err(error);
    }
    if let Err(error) = fs::rename(&part, &dest) {
        if dest.is_file() && fs::metadata(&dest).map(|m| m.len() > 0).unwrap_or(false) {
            let _ = fs::remove_file(&part);
        } else {
            let _ = fs::remove_file(&part);
            return Err(format!("提交附件缓存失败：{error}"));
        }
    }
    let size_bytes = fs::metadata(&dest).map(|m| m.len()).unwrap_or(0);
    Ok(DesktopPreparedAttachment {
        local_path: dest.to_string_lossy().to_string(),
        file_name: safe_file,
        size_bytes,
        is_cloud_cache: true,
    })
}

/// 弹出桌面原生附件操作菜单（默认打开、预览、其他应用打开、定位、另存为）。
#[tauri::command(async)]
pub fn desktop_attachment_open_menu(
    window: WebviewWindow,
    token: String,
    local_path: String,
    can_preview: bool,
) -> Result<(), String> {
    let path = Path::new(local_path.trim());
    if !path.is_file() {
        return Err("本地附件不存在".to_owned());
    }
    let apps = axon_shell_assoc::applications_for(path).unwrap_or_default();
    let preferred = apps.iter().find(|app| app.default).or_else(|| apps.first());
    let default_label = preferred.map_or_else(
        || "用系统默认应用打开".to_owned(),
        |app| format!("用 {} 打开", app.name),
    );

    let menu = Menu::new(&window).map_err(|error| format!("创建附件菜单失败：{error}"))?;
    let open_default = MenuItem::with_id(
        &window,
        format!("ctx:{token}:open_default"),
        default_label,
        true,
        None::<&str>,
    )
    .map_err(|error| format!("创建菜单项失败：{error}"))?;
    menu.append(&open_default as &dyn IsMenuItem<tauri::Wry>)
        .map_err(|error| format!("追加菜单项失败：{error}"))?;

    if can_preview {
        let preview = MenuItem::with_id(
            &window,
            format!("ctx:{token}:preview"),
            "应用内预览",
            true,
            None::<&str>,
        )
        .map_err(|error| format!("创建预览菜单项失败：{error}"))?;
        menu.append(&preview as &dyn IsMenuItem<tauri::Wry>)
            .map_err(|error| format!("追加菜单项失败：{error}"))?;
    }

    let mut verified_ids = Vec::with_capacity(apps.len());
    if !apps.is_empty() {
        let sep = PredefinedMenuItem::separator(&window)
            .map_err(|error| format!("创建分隔线失败：{error}"))?;
        menu.append(&sep as &dyn IsMenuItem<tauri::Wry>)
            .map_err(|error| format!("追加分隔线失败：{error}"))?;
        for (idx, app) in apps.iter().enumerate() {
            verified_ids.push(app.id.clone());
            let label = if app.default {
                format!("{}（默认）", app.name)
            } else {
                app.name.clone()
            };
            let item = CheckMenuItem::with_id(
                &window,
                format!("ctx:{token}:open_with:{idx}"),
                label,
                true,
                app.default,
                None::<&str>,
            )
            .map_err(|error| format!("创建应用菜单项失败：{error}"))?;
            menu.append(&item as &dyn IsMenuItem<tauri::Wry>)
                .map_err(|error| format!("追加应用菜单项失败：{error}"))?;
        }
    }
    remember_token_apps(&token, verified_ids);

    let sep2 = PredefinedMenuItem::separator(&window)
        .map_err(|error| format!("创建分隔线失败：{error}"))?;
    menu.append(&sep2 as &dyn IsMenuItem<tauri::Wry>)
        .map_err(|error| format!("追加分隔线失败：{error}"))?;

    let reveal = MenuItem::with_id(
        &window,
        format!("ctx:{token}:reveal"),
        "在文件夹中显示",
        true,
        None::<&str>,
    )
    .map_err(|error| format!("创建定位菜单项失败：{error}"))?;
    let save_as = MenuItem::with_id(
        &window,
        format!("ctx:{token}:save_as"),
        "另存为…",
        true,
        None::<&str>,
    )
    .map_err(|error| format!("创建另存为菜单项失败：{error}"))?;
    menu.append(&reveal as &dyn IsMenuItem<tauri::Wry>)
        .map_err(|error| format!("追加菜单项失败：{error}"))?;
    menu.append(&save_as as &dyn IsMenuItem<tauri::Wry>)
        .map_err(|error| format!("追加菜单项失败：{error}"))?;

    window
        .popup_menu(&menu)
        .map_err(|error| format!("弹出附件菜单失败：{error}"))
}

/// 执行用户在原生附件菜单中选中的本机动作。
#[tauri::command(async)]
pub fn desktop_attachment_execute(
    token: String,
    local_path: String,
    action: String,
) -> Result<(), String> {
    let path = Path::new(local_path.trim());
    if !path.is_file() {
        return Err("本地附件不存在".to_owned());
    }
    if action == "open_default" {
        return crate::process::open_path(path);
    }
    if action == "reveal" {
        return crate::process::reveal(path);
    }
    if let Some(raw_idx) = action.strip_prefix("open_with:") {
        let idx = raw_idx
            .parse::<usize>()
            .map_err(|_| "打开方式索引无效".to_owned())?;
        let app_id = lookup_token_app(&token, idx)
            .ok_or_else(|| "打开方式已失效，请重新打开菜单".to_owned())?;
        return axon_shell_assoc::open_with(path, &app_id);
    }
    Err("不支持的附件操作".to_owned())
}

#[cfg(test)]
mod tests {
    use super::{lookup_token_app, remember_token_apps, short_source_hash};

    #[test]
    fn hashes_source_deterministically() {
        let a = short_source_hash("/tmp/report.pdf");
        let b = short_source_hash("/tmp/report.pdf");
        let c = short_source_hash("/tmp/other.pdf");
        assert_eq!(a.len(), 16);
        assert_eq!(a, b);
        assert_ne!(a, c);
    }

    #[test]
    fn caches_and_looks_up_verified_app_ids() {
        remember_token_apps(
            "unit-tok-1",
            vec!["app.alpha".to_owned(), "app.beta".to_owned()],
        );
        assert_eq!(
            lookup_token_app("unit-tok-1", 0).as_deref(),
            Some("app.alpha")
        );
        assert_eq!(
            lookup_token_app("unit-tok-1", 1).as_deref(),
            Some("app.beta")
        );
        assert_eq!(lookup_token_app("unit-tok-1", 2), None);
    }
}
