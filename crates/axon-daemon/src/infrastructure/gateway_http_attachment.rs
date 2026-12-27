//! 正文附件下载的后缀白名单与下载响应头构造（从 `gateway_http_media` 拆出以守 700 行上限）。

use std::path::Path;

/// 正文附件下载的后缀白名单；与前端 `attachmentKindOf` 保持一致。
pub(super) fn attachment_mime(path: &Path) -> Option<&'static str> {
    let extension = path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    match extension.as_str() {
        "apk" => Some("application/vnd.android.package-archive"),
        "pdf" => Some("application/pdf"),
        "zip" => Some("application/zip"),
        "docx" => Some("application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
        "xlsx" => Some("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
        "pptx" => Some("application/vnd.openxmlformats-officedocument.presentationml.presentation"),
        "epub" => Some("application/epub+zip"),
        "7z" => Some("application/x-7z-compressed"),
        "gz" => Some("application/gzip"),
        "tar" => Some("application/x-tar"),
        "md" => Some("text/markdown; charset=utf-8"),
        "txt" => Some("text/plain; charset=utf-8"),
        "json" => Some("application/json; charset=utf-8"),
        "csv" => Some("text/csv; charset=utf-8"),
        "log" => Some("text/plain; charset=utf-8"),
        _ => None,
    }
}

/// 构造 RFC 6266 / RFC 5987 下载响应头；文件名先做安全清洗，避免注入与路径分隔。
pub(super) fn attachment_disposition(name: &str) -> String {
    let ascii: String = name
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || matches!(ch, '.' | '-' | '_' | ' ') {
                ch
            } else {
                '_'
            }
        })
        .take(128)
        .collect();
    let mut encoded = String::with_capacity(name.len() * 3);
    for byte in name.as_bytes() {
        let safe = byte.is_ascii_alphanumeric()
            || matches!(
                byte,
                b'!' | b'#' | b'$' | b'&' | b'+' | b'-' | b'.' | b'^' | b'_' | b'`' | b'|' | b'~'
            );
        if safe {
            encoded.push(*byte as char);
        } else {
            encoded.push_str(&format!("%{byte:02X}"));
        }
    }
    format!("attachment; filename=\"{ascii}\"; filename*=UTF-8''{encoded}")
}
