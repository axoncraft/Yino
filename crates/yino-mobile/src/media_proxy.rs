//! 移动端媒体本地回环代理。
//!
//! `<video>` 只认 HTTP 与 `Range`；隧道档案没有可直连的 HTTP 地址，所以这里在
//! `127.0.0.1` 起一个最小 HTTP/1.1 服务，把播放器的每个区间请求拆成网关的
//! `/api/v1/media/chunk` 分块。直连与隧道共用同一条 JSON 通道，不额外改隧道协议。

use std::io::{BufRead, BufReader, Read as _, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::OnceLock;

use yino_client_core::conversation::attachment::{RangeSpec, parse_range};
use yino_client_core::workspace_media::fetch_media_chunk;

/// 已启动的代理端口；未启动时返回 `None`。
static PORT: OnceLock<u16> = OnceLock::new();
/// 回环服务的进程级随机凭据；同设备其他进程无法猜中。
static TOKEN: OnceLock<String> = OnceLock::new();

/// 已启动的代理端口。
#[must_use]
pub fn port() -> Option<u16> {
    PORT.get().copied()
}

/// 回环服务的进程级随机凭据。
#[must_use]
pub fn token() -> Option<&'static str> {
    TOKEN.get().map(String::as_str)
}

/// 启动回环媒体代理；重复调用只启动一次。
pub fn ensure_started() {
    if PORT.get().is_some() {
        return;
    }
    let Ok(listener) = TcpListener::bind(("127.0.0.1", 0)) else {
        return;
    };
    let Ok(address) = listener.local_addr() else {
        return;
    };
    if PORT.set(address.port()).is_err() {
        return;
    }
    let _ = TOKEN.set(generate_token());
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(stream) = stream else {
                continue;
            };
            std::thread::spawn(move || handle_connection(stream));
        }
    });
}

/// 请求头读取超时。
const READ_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(5);
/// 响应体写入超时；穿透链路持续流式播放大视频时给足余量，客户端主动断开会立即结束。
const WRITE_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(120);
/// 请求行与单个请求头的长度上限。
const MAX_LINE_BYTES: usize = 8 * 1024;
/// 请求头总长度上限。
const MAX_HEADER_BYTES: usize = 32 * 1024;
/// 同时处理的播放器连接上限。
const MAX_CONCURRENT: usize = 64;

/// 单行读取失败。
#[derive(Debug, PartialEq, Eq)]
enum LineReadError {
    /// 底层读失败；调用方直接断开。
    Io,
    /// 读到 `limit` 字节仍无换行。
    TooLarge,
}

/// 最多读 `limit` 字节；读到 `limit + 1` 仍无换行即判超限，避免无界分配。
fn read_line_capped<R: BufRead>(reader: &mut R, limit: usize) -> Result<String, LineReadError> {
    let mut line = String::new();
    reader
        .by_ref()
        .take(limit as u64 + 1)
        .read_line(&mut line)
        .map_err(|_| LineReadError::Io)?;
    if line.len() > limit {
        return Err(LineReadError::TooLarge);
    }
    Ok(line)
}

static ACTIVE: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

/// 连接计数守卫：线程退出时归还名额。
struct ActiveGuard;

impl Drop for ActiveGuard {
    fn drop(&mut self) {
        ACTIVE.fetch_sub(1, std::sync::atomic::Ordering::Relaxed);
    }
}

/// 处理一条播放器连接。
fn handle_connection(mut stream: TcpStream) {
    let _ = stream.set_read_timeout(Some(READ_TIMEOUT));
    let _ = stream.set_write_timeout(Some(WRITE_TIMEOUT));
    if ACTIVE.fetch_add(1, std::sync::atomic::Ordering::Relaxed) >= MAX_CONCURRENT {
        ACTIVE.fetch_sub(1, std::sync::atomic::Ordering::Relaxed);
        write_error(&mut stream, 503, "too_many_connections", "媒体代理连接已满");
        return;
    }
    let _guard = ActiveGuard;
    let Ok(clone) = stream.try_clone() else {
        return;
    };
    let mut reader = BufReader::new(clone);
    let request_line = match read_line_capped(&mut reader, MAX_LINE_BYTES) {
        Ok(line) => line,
        Err(LineReadError::Io) => return,
        Err(LineReadError::TooLarge) => {
            write_error(&mut stream, 431, "request_too_large", "请求行过长");
            return;
        }
    };
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or_default();
    let target = parts.next().unwrap_or_default();
    let is_head = method == "HEAD";
    if method != "GET" && !is_head {
        write_error(&mut stream, 405, "method_not_allowed", "只支持 GET 或 HEAD");
        return;
    }
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    if path != "/media" && path != "/poster" {
        write_error(&mut stream, 404, "not_found", "未知路径");
        return;
    }
    let mut root = String::new();
    let mut name = String::new();
    let mut poster_key = String::new();
    let mut provided_token = String::new();
    let mut download = false;
    for (key, value) in url::form_urlencoded::parse(query.as_bytes()) {
        match key.as_ref() {
            "root" => root = value.into_owned(),
            "path" => name = value.into_owned(),
            "key" => poster_key = value.into_owned(),
            "token" => provided_token = value.into_owned(),
            "download" => download = is_truthy_flag(value.as_ref()),
            _ => {}
        }
    }
    // 鉴权排在读请求头之前：未授权的本机进程连一个字节的 header 都不该被受理。
    let Some(expected) = token() else {
        write_error(&mut stream, 503, "proxy_unavailable", "媒体代理尚未就绪");
        return;
    };
    if provided_token != expected {
        write_error(&mut stream, 403, "forbidden", "媒体代理凭据不匹配");
        return;
    }
    if path == "/poster" {
        if !crate::video_poster::is_valid_cache_key(&poster_key) {
            write_error(&mut stream, 400, "invalid_key", "无效的封面缓存键");
            return;
        }
    } else if root.is_empty() || name.is_empty() {
        write_error(
            &mut stream,
            400,
            "missing_parameter",
            "root 与 path 都是必填参数",
        );
        return;
    }
    let mut range_header = None;
    let mut header_bytes = 0usize;
    loop {
        let line = match read_line_capped(&mut reader, MAX_LINE_BYTES) {
            Ok(line) => line,
            Err(LineReadError::Io) => return,
            Err(LineReadError::TooLarge) => {
                write_error(&mut stream, 431, "request_too_large", "请求头过长");
                return;
            }
        };
        header_bytes = header_bytes.saturating_add(line.len());
        if header_bytes > MAX_HEADER_BYTES {
            write_error(&mut stream, 431, "request_too_large", "请求头过长");
            return;
        }
        let trimmed = line.trim_end();
        if trimmed.is_empty() {
            break;
        }
        let lower = trimmed.to_ascii_lowercase();
        if let Some(value) = lower
            .starts_with("range:")
            .then(|| {
                trimmed
                    .split_once(':')
                    .map(|(_, value)| value.trim().to_owned())
            })
            .flatten()
        {
            range_header = Some(value);
        }
    }
    if path == "/poster" {
        serve_video_poster(&mut stream, &poster_key, is_head);
        return;
    }
    if download {
        serve_attachment_download(&mut stream, &root, &name, is_head);
        return;
    }
    serve_media_stream(&mut stream, &root, &name, range_header.as_deref(), is_head);
}

/// 返回已落盘的视频首帧封面 JPEG。
fn serve_video_poster(stream: &mut TcpStream, key: &str, is_head: bool) {
    let Some(file_path) = crate::video_poster::poster_file_path(key) else {
        write_error(stream, 404, "not_found", "视频封面缓存不可用");
        return;
    };
    let Ok(meta) = std::fs::metadata(&file_path) else {
        write_error(stream, 404, "not_found", "视频封面不存在");
        return;
    };
    let len = meta.len();
    if !meta.is_file() || len == 0 || len > crate::video_poster::MAX_POSTER_FILE_BYTES {
        write_error(stream, 404, "not_found", "视频封面无效");
        return;
    }
    let head = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: image/jpeg\r\nContent-Length: {len}\r\n\
         X-Content-Type-Options: nosniff\r\nCache-Control: private, max-age=86400, immutable\r\n\
         Connection: close\r\n\r\n"
    );
    if stream.write_all(head.as_bytes()).is_err() {
        return;
    }
    if !is_head {
        let Ok(bytes) = std::fs::read(&file_path) else {
            return;
        };
        let _ = stream.write_all(&bytes);
    }
    let _ = stream.flush();
}

const STREAM_CHUNK_LIMIT: usize = 512 * 1024;
const DOWNLOAD_CHUNK_LIMIT: usize = 512 * 1024;

fn parse_range_start_hint(raw: &str) -> Option<u64> {
    let spec = raw.trim().strip_prefix("bytes=")?.trim();
    if spec.contains(',') {
        return None;
    }
    let (start_raw, _) = spec.split_once('-')?;
    let start_raw = start_raw.trim();
    if start_raw.is_empty() {
        return None;
    }
    start_raw.parse::<u64>().ok()
}

/// 连续流式返回媒体字节：不对 Range 响应做 512 KiB/4 MiB 提前截断，
/// 避免 Android `VideoView`/`MediaPlayer` 在开放式 `Range: bytes=N-` 下收到提前 EOF。
fn serve_media_stream(
    stream: &mut TcpStream,
    root: &str,
    name: &str,
    range_header: Option<&str>,
    is_head: bool,
) {
    if is_head {
        let first = match fetch_media_chunk(root, name, 0, 1) {
            Ok(chunk) => chunk,
            Err(error) => {
                write_error(stream, 502, "media_read_failed", &error);
                return;
            }
        };
        let head = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: {}\r\nContent-Length: {}\r\n\
            Accept-Ranges: bytes\r\nCache-Control: private, max-age=3600\r\n\
            Connection: close\r\n\r\n",
            first.mime, first.total_bytes,
        );
        let _ = stream.write_all(head.as_bytes());
        let _ = stream.flush();
        return;
    }

    let (first_chunk, start, end, is_partial) = match range_header {
        None => {
            let first = match fetch_media_chunk(root, name, 0, STREAM_CHUNK_LIMIT) {
                Ok(chunk) => chunk,
                Err(error) => {
                    write_error(stream, 502, "media_read_failed", &error);
                    return;
                }
            };
            let end = first.total_bytes.saturating_sub(1);
            (first, 0, end, false)
        }
        Some(raw) => {
            let hint = parse_range_start_hint(raw);
            let probe = if let Some(hint_start) = hint {
                match fetch_media_chunk(root, name, hint_start, STREAM_CHUNK_LIMIT) {
                    Ok(chunk) if hint_start < chunk.total_bytes => Ok(chunk),
                    _ => fetch_media_chunk(root, name, 0, 1),
                }
            } else {
                fetch_media_chunk(root, name, 0, 1)
            };
            let first = match probe {
                Ok(chunk) => chunk,
                Err(error) => {
                    write_error(stream, 502, "media_read_failed", &error);
                    return;
                }
            };
            match parse_range(raw, first.total_bytes) {
                RangeSpec::Rejected => {
                    write_range_error(stream, first.total_bytes);
                    return;
                }
                RangeSpec::Ignore => {
                    let end = first.total_bytes.saturating_sub(1);
                    (first, 0, end, false)
                }
                RangeSpec::Satisfiable(start, end) => (first, start, end, true),
            }
        }
    };

    let total = first_chunk.total_bytes;
    if total == 0 || end < start {
        write_range_error(stream, total);
        return;
    }
    let content_length = end.saturating_sub(start).saturating_add(1);
    let head = if is_partial {
        format!(
            "HTTP/1.1 206 Partial Content\r\nContent-Type: {}\r\nContent-Length: {content_length}\r\n\
            Content-Range: bytes {start}-{end}/{total}\r\nAccept-Ranges: bytes\r\n\
            Cache-Control: private, max-age=3600\r\nConnection: close\r\n\r\n",
            first_chunk.mime,
        )
    } else {
        format!(
            "HTTP/1.1 200 OK\r\nContent-Type: {}\r\nContent-Length: {total}\r\n\
            Accept-Ranges: bytes\r\nCache-Control: private, max-age=3600\r\n\
            Connection: close\r\n\r\n",
            first_chunk.mime,
        )
    };
    if stream.write_all(head.as_bytes()).is_err() {
        return;
    }

    let mut offset = start;
    if first_chunk.offset == start && !first_chunk.data.is_empty() {
        let take_len = usize::try_from(content_length.min(first_chunk.data.len() as u64))
            .unwrap_or(first_chunk.data.len());
        if stream.write_all(&first_chunk.data[..take_len]).is_err() {
            return;
        }
        offset = offset.saturating_add(take_len as u64);
    }

    while offset <= end {
        let remaining = end.saturating_sub(offset).saturating_add(1);
        let limit =
            usize::try_from(remaining.min(STREAM_CHUNK_LIMIT as u64)).unwrap_or(STREAM_CHUNK_LIMIT);
        let Ok(chunk) = fetch_media_chunk(root, name, offset, limit) else {
            return;
        };
        if chunk.offset != offset || chunk.data.is_empty() {
            return;
        }
        let take_len =
            usize::try_from(remaining.min(chunk.data.len() as u64)).unwrap_or(chunk.data.len());
        if stream.write_all(&chunk.data[..take_len]).is_err() {
            return;
        }
        offset = offset.saturating_add(take_len as u64);
        if chunk.eof && offset <= end {
            break;
        }
    }
    let _ = stream.flush();
}

fn is_truthy_flag(raw: &str) -> bool {
    matches!(raw, "1" | "true" | "yes")
}

fn attachment_disposition(name: &str) -> String {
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

/// 下载模式：经网关 `/api/v1/media/chunk` 透传非音视频附件，避开 `media_mime` 预览限制。
fn serve_attachment_download(stream: &mut TcpStream, root: &str, name: &str, is_head: bool) {
    use yino_client_core::workspace_media::fetch_media_chunk;
    let first_limit = if is_head { 1 } else { DOWNLOAD_CHUNK_LIMIT };
    let first = match fetch_media_chunk(root, name, 0, first_limit) {
        Ok(chunk) => chunk,
        Err(error) => {
            write_error(stream, 502, "attachment_download_failed", &error);
            return;
        }
    };
    let disposition = attachment_disposition(name);
    let head = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: {}\r\nContent-Length: {}\r\n\
        Content-Disposition: {disposition}\r\nX-Content-Type-Options: nosniff\r\n\
        Cache-Control: no-store\r\nConnection: close\r\n\r\n",
        first.mime, first.total_bytes,
    );
    if stream.write_all(head.as_bytes()).is_err() {
        return;
    }
    if is_head {
        let _ = stream.flush();
        return;
    }
    let mut offset = first.data.len() as u64;
    let total = first.total_bytes;
    if !first.data.is_empty() && stream.write_all(&first.data).is_err() {
        return;
    }
    let mut eof = first.eof;
    while !eof && offset < total {
        let Ok(chunk) = fetch_media_chunk(root, name, offset, DOWNLOAD_CHUNK_LIMIT) else {
            return;
        };
        if chunk.offset != offset || chunk.data.is_empty() {
            return;
        }
        if stream.write_all(&chunk.data).is_err() {
            return;
        }
        offset = offset.saturating_add(chunk.data.len() as u64);
        eof = chunk.eof;
    }
    let _ = stream.flush();
}

/// 写一条纯文本错误响应。
fn write_error(stream: &mut TcpStream, status: u16, code: &str, message: &str) {
    let body = format!("{code}: {message}");
    let reason = match status {
        400 => "Bad Request",
        403 => "Forbidden",
        404 => "Not Found",
        405 => "Method Not Allowed",
        416 => "Range Not Satisfiable",
        431 => "Request Header Fields Too Large",
        503 => "Service Unavailable",
        _ => "Bad Gateway",
    };
    let head = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: text/plain; charset=utf-8\r\n\
         Content-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(head.as_bytes());
    let _ = stream.write_all(body.as_bytes());
    let _ = stream.flush();
}

/// 写一条 416，带 `Content-Range: bytes */total`。
fn write_range_error(stream: &mut TcpStream, total: u64) {
    let body = "range_not_satisfiable: 请求区间超出文件大小";
    let head = format!(
        "HTTP/1.1 416 Range Not Satisfiable\r\nContent-Type: text/plain; charset=utf-8\r\n\
         Content-Range: bytes */{total}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(head.as_bytes());
    let _ = stream.write_all(body.as_bytes());
    let _ = stream.flush();
}

/// 用纳秒时钟、进程号与静态地址派生一个不可预测的凭据。
fn generate_token() -> String {
    use sha2::{Digest as _, Sha256};
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);
    let address = (&PORT as *const OnceLock<u16>) as usize;
    let mut hasher = Sha256::new();
    hasher.update(nanos.to_le_bytes());
    hasher.update(address.to_le_bytes());
    hasher.update(std::process::id().to_le_bytes());
    hex::encode(hasher.finalize())
}

#[cfg(test)]
mod tests {
    use super::{LineReadError, read_line_capped};
    use std::io::Cursor;

    #[test]
    fn overlong_line_without_newline_is_rejected() {
        let input = vec![b'a'; 8 * 1024 + 1];
        let mut reader = Cursor::new(input);
        assert_eq!(
            read_line_capped(&mut reader, 8 * 1024),
            Err(LineReadError::TooLarge)
        );
    }

    #[test]
    fn normal_line_with_newline_is_read() {
        let mut reader = Cursor::new(b"Range: bytes=0-\r\n".to_vec());
        assert_eq!(
            read_line_capped(&mut reader, 8 * 1024).unwrap(),
            "Range: bytes=0-\r\n"
        );
    }

    #[test]
    fn parses_download_flag_and_formats_attachment_header() {
        assert!(super::is_truthy_flag("1"));
        assert!(super::is_truthy_flag("true"));
        assert!(!super::is_truthy_flag("0"));
        assert!(
            super::attachment_disposition("报告.apk")
                .starts_with("attachment; filename=\"__.apk\"; filename*=UTF-8''")
        );
    }

    #[test]
    fn parses_range_start_hint_for_streaming() {
        assert_eq!(super::parse_range_start_hint("bytes=0-"), Some(0));
        assert_eq!(super::parse_range_start_hint("bytes=1024-2048"), Some(1024));
        assert_eq!(super::parse_range_start_hint("bytes=-512"), None);
        assert_eq!(super::parse_range_start_hint("bytes=0-1, 2-3"), None);
        assert_eq!(super::parse_range_start_hint("items=0-10"), None);
    }
}
