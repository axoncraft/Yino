//! 正文导出与桌面端媒体/附件另存为下载。
//!
//! 另存为对话框在 Rust 侧直接调官方插件，因此渲染层不必拥有文件系统权限；
//! 写入一律 UTF-8 无 BOM，云档案附件复用 `axon_client_core::workspace_media` 分块下载核心。

use std::fs::{self, File};
use std::io::Read as _;
use std::path::Path;

use axon_client_core::workspace_media::{MAX_DOWNLOAD_BYTES, download_gateway_media_to_file};
use base64::Engine as _;
use tauri_plugin_dialog::DialogExt;

use crate::conversation::attachment::safe_name;

/// 把建议名收敛成以 `.md` 结尾的安全文件名。
fn markdown_file_name(suggested: &str) -> String {
    let name = safe_name(suggested);
    if name.to_ascii_lowercase().ends_with(".md") {
        name
    } else {
        format!("{name}.md")
    }
}

fn ext_from_mime(mime: &str) -> Option<&'static str> {
    let base = mime.split(';').next()?.trim().to_ascii_lowercase();
    match base.as_str() {
        "image/png" => Some("png"),
        "image/jpeg" | "image/jpg" => Some("jpg"),
        "image/webp" => Some("webp"),
        "image/gif" => Some("gif"),
        "image/bmp" => Some("bmp"),
        "image/svg+xml" => Some("svg"),
        "video/mp4" => Some("mp4"),
        "video/webm" => Some("webm"),
        "video/quicktime" => Some("mov"),
        "audio/mpeg" => Some("mp3"),
        "audio/wav" => Some("wav"),
        "audio/mp4" => Some("m4a"),
        "audio/ogg" => Some("ogg"),
        "application/pdf" => Some("pdf"),
        _ => None,
    }
}

fn ext_of_name(name: &str) -> Option<&str> {
    let clean = name.split(['?', '#']).next().unwrap_or(name);
    let leaf = clean.rsplit(['/', '\\']).next().unwrap_or(clean);
    let dot = leaf.rfind('.')?;
    let ext = &leaf[dot + 1..];
    if ext.is_empty() || ext.len() > 10 || !ext.chars().all(|c| c.is_ascii_alphanumeric()) {
        return None;
    }
    Some(ext)
}

/// 推导桌面另存为的默认文件名，优先保留源文件真实扩展名。
pub(crate) fn resolve_download_filename(source: &str, suggested_name: Option<&str>) -> String {
    let source_ext = if let Some(rest) = source.strip_prefix("data:") {
        let header = rest.split(',').next().unwrap_or("");
        ext_from_mime(header)
    } else {
        ext_of_name(source)
    };
    let candidate = suggested_name
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .or_else(|| {
            if source.starts_with("data:") {
                None
            } else {
                let clean = source.split(['?', '#']).next().unwrap_or(source);
                clean.rsplit(['/', '\\']).next()
            }
        })
        .unwrap_or("attachment");
    let cleaned = safe_name(candidate);
    if ext_of_name(&cleaned).is_some() {
        return cleaned;
    }
    match source_ext {
        Some(ext) => format!("{cleaned}.{ext}"),
        None => cleaned,
    }
}

fn write_data_url_to_file(data_url: &str, dest_path: &Path) -> Result<(), String> {
    let (_, payload) = data_url
        .split_once(',')
        .ok_or_else(|| "数据地址格式无效".to_owned())?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(payload.trim())
        .map_err(|error| format!("解码图片数据失败：{error}"))?;
    fs::write(dest_path, &bytes).map_err(|error| format!("写入文件失败：{error}"))
}

fn download_http_to_file(url: &str, dest_path: &Path) -> Result<(), String> {
    let response = ureq::get(url)
        .call()
        .map_err(|error| format!("下载远程文件失败：{error}"))?;
    let mut reader = response
        .into_body()
        .into_reader()
        .take(MAX_DOWNLOAD_BYTES + 1);
    let mut file = File::create(dest_path).map_err(|error| format!("创建文件失败：{error}"))?;
    let copied =
        std::io::copy(&mut reader, &mut file).map_err(|error| format!("写入文件失败：{error}"))?;
    if copied > MAX_DOWNLOAD_BYTES {
        let _ = fs::remove_file(dest_path);
        return Err("文件超过 512 MB 下载上限".to_owned());
    }
    Ok(())
}

fn copy_local_to_file(source: &str, dest_path: &Path) -> Result<(), String> {
    let canonical = Path::new(source.trim())
        .canonicalize()
        .map_err(|error| format!("读取源文件失败：{error}"))?;
    let metadata = fs::metadata(&canonical).map_err(|error| format!("读取源文件失败：{error}"))?;
    if !metadata.is_file() {
        return Err("源文件不存在或不是普通文件".to_owned());
    }
    if dest_path.canonicalize().ok().as_ref() == Some(&canonical) {
        return Ok(());
    }
    fs::copy(&canonical, dest_path).map_err(|error| format!("保存文件失败：{error}"))?;
    Ok(())
}

/// Tauri IPC 命令：把正文另存为 Markdown 文件。
#[tauri::command(async)]
pub fn export_markdown(
    app: tauri::AppHandle,
    suggested_name: String,
    content: String,
) -> Result<Option<String>, String> {
    if content.trim().is_empty() {
        return Err("正文为空，无需导出".to_string());
    }
    let chosen = app
        .dialog()
        .file()
        .set_title("导出为 Markdown")
        .set_file_name(markdown_file_name(&suggested_name))
        .add_filter("Markdown", &["md"])
        .blocking_save_file();
    let Some(path) = chosen.and_then(|selected| selected.into_path().ok()) else {
        return Ok(None);
    };
    fs::write(&path, content.as_bytes()).map_err(|error| format!("写入文件失败：{error}"))?;
    Ok(Some(path.to_string_lossy().to_string()))
}

/// Tauri IPC 命令：将正文内嵌的图片、音视频或附件另存为到本地指定路径。
#[tauri::command(async)]
pub fn attachment_save_as(
    app: tauri::AppHandle,
    source: String,
    suggested_name: Option<String>,
) -> Result<Option<String>, String> {
    let trimmed = source.trim();
    if trimmed.is_empty() {
        return Err("下载地址为空".to_owned());
    }
    let default_name = resolve_download_filename(trimmed, suggested_name.as_deref());
    let chosen = app
        .dialog()
        .file()
        .set_title("下载保存")
        .set_file_name(default_name)
        .blocking_save_file();
    let Some(dest_path) = chosen.and_then(|selected| selected.into_path().ok()) else {
        return Ok(None);
    };
    let result = if trimmed.starts_with("data:") {
        write_data_url_to_file(trimmed, &dest_path)
    } else if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        download_http_to_file(trimmed, &dest_path)
    } else if axon_client_core::conversation::attachment::is_gateway_source() {
        download_gateway_media_to_file(trimmed, &dest_path, |_, _, _| {}).map(|_| ())
    } else {
        copy_local_to_file(trimmed, &dest_path)
    };
    if let Err(error) = result {
        let _ = fs::remove_file(&dest_path);
        return Err(error);
    }
    Ok(Some(dest_path.to_string_lossy().to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn suggested_names_are_reduced_to_a_safe_markdown_file() {
        assert_eq!(
            markdown_file_name("assistant-20260101-120000.md"),
            "assistant-20260101-120000.md"
        );
        assert_eq!(markdown_file_name("../../etc/passwd"), "passwd.md");
        assert_eq!(markdown_file_name("C:\\tmp\\reply.MD"), "reply.MD");
        assert_eq!(markdown_file_name("   "), "attachment.md");
        assert!(!markdown_file_name("a:b*c?.md").contains([':', '*', '?']));
    }

    #[test]
    fn resolves_download_filename_preserving_source_extension() {
        assert_eq!(
            resolve_download_filename("C:\\media\\cover_vertical_hd.jpg", Some("竖封面")),
            "竖封面.jpg"
        );
        assert_eq!(
            resolve_download_filename("C:\\media\\ep10.mp4", Some("ep10.mp4")),
            "ep10.mp4"
        );
        assert_eq!(
            resolve_download_filename("data:image/png;base64,AAAA", Some("预览图")),
            "预览图.png"
        );
        assert_eq!(
            resolve_download_filename("https://example.com/a/b.webm?token=1", None),
            "b.webm"
        );
    }

    #[test]
    fn local_copy_handles_normal_and_same_path() {
        let dir = std::env::temp_dir().join(format!("axon-export-test-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).expect("create temp dir");
        let src = dir.join("src.txt");
        let dst = dir.join("dst.txt");
        fs::write(&src, b"hello").expect("write src");

        copy_local_to_file(&src.to_string_lossy(), &src).expect("same path ok");
        assert_eq!(fs::read(&src).expect("read src"), b"hello");

        copy_local_to_file(&src.to_string_lossy(), &dst).expect("copy ok");
        assert_eq!(fs::read(&dst).expect("read dst"), b"hello");

        let _ = fs::remove_dir_all(&dir);
    }
}
