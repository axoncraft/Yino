//! 剪贴板：桌面端经原生通道读写与按需上下文感知。
//!
//! 刻意不用网页层的 `navigator.clipboard`：它对读取强制弹一次系统授权，
//! 对写入还要求窗口处于焦点，两者都会让右键菜单里的复制粘贴时灵时不灵。
//! 原生通道与系统菜单同源，没有任何网页权限介入。
//!
//! 与 TUI 同一条约束：arboard 的独立实例不共享锁，Windows 上必须在进程内串行。

use base64::Engine as _;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

/// 剪贴板轻量摘要：供悬浮球与首屏按需做本地指纹比对，零后台轮询、不自动上传。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardSummary {
    /// 内容类型：`empty` / `text` / `image`。
    pub kind: String,
    /// 内容指纹（SHA-256 前 16 位十六进制）。
    pub fingerprint: String,
    /// 单行文本预览（仅 `text` 类型有值，最多 160 字符）。
    pub preview: String,
    /// 保留换行的采样文本（前 2048 字符，供前端准确分类多行代码/堆栈）。
    pub sample: String,
    /// 文本行数。
    pub line_count: usize,
    /// 文本字符数。
    pub char_count: usize,
    /// 图片像素宽（仅 `image` 类型有值）。
    pub width: Option<u32>,
    /// 图片像素高（仅 `image` 类型有值）。
    pub height: Option<u32>,
    /// 轻量图片缩略图 data URL（仅 `image` 类型且编码成功时有值）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thumbnail_data_url: Option<String>,
}

/// arboard 的独立实例不共享锁；Windows 原生剪贴板访问必须在进程内串行。
#[cfg(windows)]
static CLIPBOARD_ACCESS: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// 串行进入剪贴板访问。
fn with_clipboard_access<T>(operation: impl FnOnce() -> T) -> T {
    #[cfg(windows)]
    let _clipboard_access = CLIPBOARD_ACCESS
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    operation()
}

fn text_fingerprint(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes.len().to_le_bytes());
    let sample = bytes.len().min(65_536);
    hasher.update(&bytes[..sample]);
    if bytes.len() > sample {
        hasher.update(&bytes[bytes.len() - sample..]);
    }
    hex::encode(&hasher.finalize()[..8])
}

fn image_fingerprint(width: usize, height: usize, bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(width.to_le_bytes());
    hasher.update(height.to_le_bytes());
    hasher.update(bytes.len().to_le_bytes());
    let sample = bytes.len().min(512);
    hasher.update(&bytes[..sample]);
    if bytes.len() > sample {
        hasher.update(&bytes[bytes.len() - sample..]);
    }
    hex::encode(&hasher.finalize()[..8])
}

/// 将 RGBA 像素等比缩放至最大边长 72px 并编码为 PNG data URL（纯安全 Rust，零新依赖）。
fn encode_thumbnail_data_url(width: usize, height: usize, rgba: &[u8]) -> Option<String> {
    if width == 0 || height == 0 || rgba.len() < width.checked_mul(height)?.checked_mul(4)? {
        return None;
    }
    const MAX_SIDE: usize = 72;
    let max_dim = width.max(height);
    let (tw, th) = if max_dim <= MAX_SIDE {
        (width, height)
    } else {
        let nw = (width * MAX_SIDE / max_dim).max(1);
        let nh = (height * MAX_SIDE / max_dim).max(1);
        (nw, nh)
    };
    let mut thumb = vec![0u8; tw * th * 4];
    for y in 0..th {
        let src_y = (y * height / th).min(height - 1);
        for x in 0..tw {
            let src_x = (x * width / tw).min(width - 1);
            let src_idx = (src_y * width + src_x) * 4;
            let dst_idx = (y * tw + x) * 4;
            thumb[dst_idx..dst_idx + 4].copy_from_slice(&rgba[src_idx..src_idx + 4]);
        }
    }
    let tw_u32 = u32::try_from(tw).ok()?;
    let th_u32 = u32::try_from(th).ok()?;
    let png = crate::png_encode::encode_rgba_png(tw_u32, th_u32, &thumb).ok()?;
    let encoded = base64::engine::general_purpose::STANDARD.encode(png);
    Some(format!("data:image/png;base64,{encoded}"))
}

/// 读取当前剪贴板图片指纹（无图片返回 `None`），供截屏轮询对比前后差异。
pub fn current_image_fingerprint() -> Option<String> {
    with_clipboard_access(|| {
        let mut clipboard = arboard::Clipboard::new().ok()?;
        let image = clipboard.get_image().ok()?;
        Some(image_fingerprint(image.width, image.height, &image.bytes))
    })
}

/// 检查剪贴板中是否出现了新图片；若有变化则返回 `(指纹, 宽, 高, RGBA)`，避免截屏轮询重复读取大图。
#[cfg(target_os = "windows")]
pub fn poll_changed_image(before: Option<&str>) -> Option<(String, usize, usize, Vec<u8>)> {
    with_clipboard_access(|| {
        let mut clipboard = arboard::Clipboard::new().ok()?;
        let image = clipboard.get_image().ok()?;
        if image.width == 0 || image.height == 0 {
            return None;
        }
        let fp = image_fingerprint(image.width, image.height, &image.bytes);
        if Some(fp.as_str()) == before {
            return None;
        }
        Some((fp, image.width, image.height, image.bytes.into_owned()))
    })
}

/// 读取剪贴板文本。
///
/// 剪贴板为空或只有图片时返回空串：没有可粘贴的文本不是错误，
/// 界面据此给出「没有内容」的提示即可。
pub fn read_text() -> Result<String, String> {
    with_clipboard_access(|| {
        let mut clipboard =
            arboard::Clipboard::new().map_err(|error| format!("剪贴板不可用：{error}"))?;
        match clipboard.get_text() {
            Ok(text) => Ok(text),
            Err(arboard::Error::ContentNotAvailable) => Ok(String::new()),
            Err(error) => Err(format!("读取剪贴板失败：{error}")),
        }
    })
}

/// 写入剪贴板文本。
pub fn write_text(text: &str) -> Result<(), String> {
    with_clipboard_access(|| {
        let mut clipboard =
            arboard::Clipboard::new().map_err(|error| format!("剪贴板不可用：{error}"))?;
        clipboard
            .set_text(text.to_owned())
            .map_err(|error| format!("写入剪贴板失败：{error}"))
    })
}

/// 检查剪贴板内容摘要（按需触发，不做后台轮询）。
pub fn inspect_summary() -> Result<ClipboardSummary, String> {
    with_clipboard_access(|| {
        let mut clipboard =
            arboard::Clipboard::new().map_err(|error| format!("剪贴板不可用：{error}"))?;
        if let Ok(text) = clipboard.get_text() {
            let trimmed = text.trim();
            if !trimmed.is_empty() {
                let preview: String = trimmed
                    .chars()
                    .take(160)
                    .map(|ch| if ch == '\r' || ch == '\n' { ' ' } else { ch })
                    .collect();
                let sample: String = trimmed.chars().take(2_048).collect();
                let line_count = trimmed.as_bytes().iter().filter(|&&b| b == b'\n').count() + 1;
                let char_count = if trimmed.len() <= 262_144 {
                    trimmed.chars().count()
                } else {
                    trimmed.len()
                };
                return Ok(ClipboardSummary {
                    kind: "text".to_owned(),
                    fingerprint: text_fingerprint(trimmed.as_bytes()),
                    preview,
                    sample,
                    line_count,
                    char_count,
                    width: None,
                    height: None,
                    thumbnail_data_url: None,
                });
            }
        }
        if let Ok(image) = clipboard.get_image()
            && image.width > 0
            && image.height > 0
        {
            let thumbnail_data_url =
                encode_thumbnail_data_url(image.width, image.height, &image.bytes);
            return Ok(ClipboardSummary {
                kind: "image".to_owned(),
                fingerprint: image_fingerprint(image.width, image.height, &image.bytes),
                preview: format!("图片 {}x{}", image.width, image.height),
                sample: String::new(),
                line_count: 0,
                char_count: 0,
                width: u32::try_from(image.width).ok(),
                height: u32::try_from(image.height).ok(),
                thumbnail_data_url,
            });
        }
        Ok(ClipboardSummary {
            kind: "empty".to_owned(),
            fingerprint: String::new(),
            preview: String::new(),
            sample: String::new(),
            line_count: 0,
            char_count: 0,
            width: None,
            height: None,
            thumbnail_data_url: None,
        })
    })
}

/// 将 RGBA 像素编码为 PNG 并直接以原始字节暂存为附件（零 Base64 往返）。
pub fn stage_image_data(
    file_name: &str,
    width: usize,
    height: usize,
    rgba: &[u8],
) -> Result<crate::conversation::attachment::StagedAttachment, String> {
    let w = u32::try_from(width).map_err(|_| "图片宽度超出范围".to_owned())?;
    let h = u32::try_from(height).map_err(|_| "图片高度超出范围".to_owned())?;
    let png = crate::png_encode::encode_rgba_png(w, h, rgba)?;
    crate::conversation::attachment::stage_bytes(file_name, &png)
}

/// 将剪贴板图片编码为 PNG 并暂存为附件（兼容本机与云档案）。
pub fn stage_image(
    file_name: &str,
) -> Result<crate::conversation::attachment::StagedAttachment, String> {
    let (width, height, rgba) = with_clipboard_access(|| {
        let mut clipboard =
            arboard::Clipboard::new().map_err(|error| format!("剪贴板不可用：{error}"))?;
        let image = clipboard
            .get_image()
            .map_err(|error| format!("剪贴板中没有可用图片：{error}"))?;
        Ok::<_, String>((image.width, image.height, image.bytes.into_owned()))
    })?;
    stage_image_data(file_name, width, height, &rgba)
}

/// Tauri IPC 命令：异步读取剪贴板文本（避免在主 UI 线程争抢剪贴板互斥锁）。
#[tauri::command(async)]
pub async fn clipboard_read_text() -> Result<String, String> {
    tokio::task::spawn_blocking(read_text)
        .await
        .map_err(|error| format!("读取剪贴板任务失败：{error}"))?
}

/// Tauri IPC 命令：异步写入剪贴板文本（避免在主 UI 线程争抢剪贴板互斥锁）。
#[tauri::command(async)]
pub async fn clipboard_write_text(text: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || write_text(&text))
        .await
        .map_err(|error| format!("写入剪贴板任务失败：{error}"))?
}

/// Tauri IPC 命令：按需检查剪贴板摘要（不自动上传）。
#[tauri::command(async)]
pub async fn clipboard_inspect_summary() -> Result<ClipboardSummary, String> {
    tokio::task::spawn_blocking(inspect_summary)
        .await
        .map_err(|error| format!("检查剪贴板任务失败：{error}"))?
}

/// Tauri IPC 命令：将剪贴板图片暂存为 PNG 附件。
#[tauri::command(async)]
pub async fn clipboard_stage_image()
-> Result<crate::conversation::attachment::StagedAttachment, String> {
    tokio::task::spawn_blocking(|| stage_image("clipboard.png"))
        .await
        .map_err(|error| format!("暂存剪贴板图片任务失败：{error}"))?
}

#[cfg(test)]
mod tests {
    use super::encode_thumbnail_data_url;

    #[test]
    fn encodes_scaled_thumbnail_data_url_for_valid_image() {
        let rgba = vec![180u8; 200 * 100 * 4];
        let url = encode_thumbnail_data_url(200, 100, &rgba).expect("应生成缩略图 data URL");
        assert!(url.starts_with("data:image/png;base64,"));
        assert!(encode_thumbnail_data_url(0, 100, &[]).is_none());
    }
}
