//! 云档案媒体：网关 Range 地址、分块拉取、流式下载与本地代理目标。
//!
//! 直连档案的播放器可以直接向 `/api/v1/media` 发 Range；隧道档案没有可直连的
//! HTTP 地址，改由本机回环代理解析 Range 后逐块调用 `/api/v1/media/chunk`。
//! 桌面端与移动端的网关附件下载共用 [`download_gateway_media_to_file`]。

use std::fs::{self, File};
use std::io::Write as _;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};

use super::workspace_files_gateway::{
    FileSource, failure_message, file_source, get, parse_reply, preview_target, query_string,
};

/// 单次下载分块大小（512 KiB，与隧道更新下载同档）。
pub const DOWNLOAD_CHUNK_LIMIT: usize = 512 * 1024;
/// 单个附件允许下载的最大字节数（512 MiB）。
pub const MAX_DOWNLOAD_BYTES: u64 = 512 * 1024 * 1024;

/// 允许落盘下载的 MIME 类型集合（拒绝可脚本执行的 HTML/SVG）。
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

/// 媒体分块回执。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MediaChunk {
    /// 本次分块在文件中的起始偏移。
    pub offset: u64,
    /// 请求的分块长度（服务端可能按上限截断）。
    pub length: usize,
    /// 文件总字节数。
    pub total_bytes: u64,
    /// 由扩展名判定的 MIME 类型。
    pub mime: String,
    /// 是否已到文件末尾。
    pub eof: bool,
    /// 本块原始字节。
    pub data: Vec<u8>,
}

/// 清洗下载文件名：剔除目录分隔与非法字符，保留合法扩展名。
#[must_use]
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

/// 计算下载百分比并夹取在 `0..=100`。
#[must_use]
pub fn compute_percent(received: u64, total: u64) -> u8 {
    if total == 0 {
        return 0;
    }
    ((received.min(total) as u128 * 100) / total as u128) as u8
}

/// 云档案下媒体播放地址：拼出带查询串凭据的 `/api/v1/media` URL。
///
/// 本机档案返回 `None`，由桌面端自定义协议接管；云档案直连返回完整 URL，
/// 移动端 `<video>` 直接按 Range 拉取，不再把整段字节读进 JS 堆。隧道档案
/// 同样返回 `None`，由移动端本地回环代理接管。
///
/// # Errors
///
/// 路径无法映射成内容路由的入参，或云档案缺少网关凭据。
pub fn attachment_media_url(path: &str) -> Result<Option<String>, String> {
    if file_source(crate::connection::active_is_cloud()) == FileSource::Local {
        return Ok(None);
    }
    let (root, name) = preview_target(path)?;
    let token = crate::connection::endpoint::api_token()
        .filter(|value| !value.trim().is_empty())
        .ok_or_else(|| "云档案缺少网关凭据，无法生成媒体地址".to_string())?;
    let base = crate::connection::runtime().endpoints().http_base;
    if !(base.starts_with("http://") || base.starts_with("https://")) {
        // 隧道端点只有 Noise/WS 通道，`<video>` 拿不到可直连的 HTTP 基地址。
        return Ok(None);
    }
    let query =
        query_string(&[("root", &root), ("path", &name), ("token", &token)]).unwrap_or_default();
    Ok(Some(format!(
        "{}/api/v1/media?{query}",
        base.trim_end_matches('/')
    )))
}

/// 经网关读取一段媒体字节；直连与隧道共用同一条 JSON 分块通道。
///
/// # Errors
///
/// 网关不可达、凭据不匹配、目标不是可播放媒体、偏移越界或回执不是合法 base64。
pub fn fetch_media_chunk(
    root: &str,
    name: &str,
    offset: u64,
    limit: usize,
) -> Result<MediaChunk, String> {
    let offset_text = offset.to_string();
    let limit_text = limit.to_string();
    let (status, body) = get(
        "/api/v1/media/chunk",
        &[
            ("root", root),
            ("path", name),
            ("offset", &offset_text),
            ("limit", &limit_text),
        ],
    )?;
    if !(200..300).contains(&status) {
        return Err(failure_message(status, &body));
    }
    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct ChunkReply {
        offset: u64,
        length: usize,
        total_bytes: u64,
        mime: String,
        eof: bool,
        data_base64: String,
    }
    let reply: ChunkReply = crate::config_gateway::decode(parse_reply(&body)?)?;
    use base64::Engine as _;
    let data = base64::engine::general_purpose::STANDARD
        .decode(reply.data_base64.trim())
        .map_err(|error| format!("媒体分块不是合法的 base64：{error}"))?;
    Ok(MediaChunk {
        offset: reply.offset,
        length: reply.length,
        total_bytes: reply.total_bytes,
        mime: reply.mime,
        eof: reply.eof,
        data,
    })
}

/// 把媒体绝对路径拆成 `(父目录, 文件名)`，供本地回环代理拼查询串。
///
/// # Errors
///
/// 路径不是绝对路径、缺少父目录或文件名，或含上级跳转段。
pub fn media_target(path: &str) -> Result<(String, String), String> {
    preview_target(path)
}

/// 通过网关分块接口将远端附件流式下载到指定目标文件，失败时清理半成品。
///
/// # Errors
///
/// 路径非法、MIME 不允许、网关返回异常分块、超过 512 MB 上限或写盘失败时返回中文原因。
pub fn download_gateway_media_to_file<F>(
    path: &str,
    dest_path: &Path,
    on_progress: F,
) -> Result<String, String>
where
    F: FnMut(u64, u64, u8),
{
    let never_cancel = AtomicBool::new(false);
    download_gateway_media_to_file_cancellable(path, dest_path, &never_cancel, on_progress)
}

/// 可取消版本的网关附件分块下载：每个分块前与写入后检查取消标记，取消或失败时清理半成品。
///
/// # Errors
///
/// 路径非法、MIME 不允许、被取消、网关返回异常分块、超过 512 MB 上限或写盘失败时返回中文原因。
pub fn download_gateway_media_to_file_cancellable<F>(
    path: &str,
    dest_path: &Path,
    cancel: &AtomicBool,
    mut on_progress: F,
) -> Result<String, String>
where
    F: FnMut(u64, u64, u8),
{
    let (root, remote_name) = media_target(path)?;
    let result = (|| -> Result<String, String> {
        let mut file =
            File::create(dest_path).map_err(|error| format!("创建临时下载文件失败：{error}"))?;
        let mut offset = 0_u64;
        let mut expected_total: Option<u64> = None;
        let mut resolved_mime = String::new();

        loop {
            if cancel.load(Ordering::Acquire) {
                return Err("已取消下载".to_owned());
            }
            let chunk = fetch_media_chunk(&root, &remote_name, offset, DOWNLOAD_CHUNK_LIMIT)?;
            if cancel.load(Ordering::Acquire) {
                return Err("已取消下载".to_owned());
            }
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
                    .map_err(|error| format!("写入下载文件失败：{error}"))?;
                offset = offset.saturating_add(chunk.data.len() as u64);
            }
            if offset > total {
                return Err("下载数据超出预期大小，已中止保存".to_owned());
            }
            on_progress(offset, total, compute_percent(offset, total));
            if cancel.load(Ordering::Acquire) {
                return Err("已取消下载".to_owned());
            }
            let done = chunk.eof || offset >= total;
            if done {
                if offset != total {
                    return Err("下载内容不完整，请重试".to_owned());
                }
                break;
            }
        }
        file.flush()
            .map_err(|error| format!("刷新下载文件失败：{error}"))?;
        Ok(resolved_mime)
    })();
    if result.is_err() {
        let _ = fs::remove_file(dest_path);
    }
    result
}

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

    #[test]
    fn cancellable_download_aborts_immediately_without_leaving_file() {
        let dest = std::env::temp_dir().join(format!(
            "axon-media-cancel-test-{}.part",
            std::process::id()
        ));
        let cancel = super::AtomicBool::new(true);
        let err = super::download_gateway_media_to_file_cancellable(
            "/tmp/sample.pdf",
            &dest,
            &cancel,
            |_, _, _| {},
        )
        .expect_err("pre-cancelled download must fail");
        assert!(err.contains("已取消下载"));
        assert!(!dest.exists());
    }
}
