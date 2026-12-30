//! 移动端内嵌视频首帧封面缓存、并发门控与单飞调度。
//!
//! 缓存键基于 `(profile_id, normalized_remote_path)`（无 `remote_path` 时基于去 `#fragment` 的 URL），
//! 不哈希带随机 port/token 的本地回环 URL，以保证跨重启命中磁盘缓存。

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::time::SystemTime;

use serde::{Deserialize, Serialize};
use sha2::{Digest as _, Sha256};

use crate::commands::attachment_store;

/// 封面缩略图长边像素上限。
pub const MAX_POSTER_DIM_PX: i32 = 640;
/// 同时执行的原生 `MediaMetadataRetriever` 抽帧上限。
const MAX_CONCURRENT_EXTRACTIONS: usize = 2;
/// 缓存目录允许保留的最大封面文件数。
const MAX_CACHE_FILES: usize = 200;
/// 缓存目录允许占用的最大总字节数（16 MiB）。
const MAX_CACHE_BYTES: u64 = 16 * 1024 * 1024;
/// 单个封面 JPEG 允许的最大字节数（2 MiB）。
pub const MAX_POSTER_FILE_BYTES: u64 = 2 * 1024 * 1024;

static POSTER_DIR: OnceLock<PathBuf> = OnceLock::new();

/// 返回给前端的视频封面信息。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct VideoPosterDto {
    /// 可直接在 WebView `<img>` 中渲染的本地回环封面地址。
    pub poster_url: String,
    /// 视频时长（毫秒）；未知时为 `0`。
    pub duration_ms: u64,
    /// 封面图片宽度（像素）。
    pub width: u32,
    /// 封面图片高度（像素）。
    pub height: u32,
}

/// 持久化在 `<key>.json` 侧车文件中的封面元信息。
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PosterMeta {
    /// 视频时长（毫秒）；未知时为 `0`。
    #[serde(default)]
    pub duration_ms: u64,
    /// 封面图片宽度（像素）。
    #[serde(default)]
    pub width: u32,
    /// 封面图片高度（像素）。
    #[serde(default)]
    pub height: u32,
}

/// 注册进程级封面缓存目录；重复调用只保留首次写入的值。
pub fn init_cache_dir(dir: PathBuf) {
    let _ = POSTER_DIR.set(dir);
}

/// 读取进程级封面缓存目录。
#[must_use]
pub fn cache_dir() -> Option<&'static PathBuf> {
    POSTER_DIR.get()
}

/// 严格校验缓存键：仅接受 64 位小写十六进制 SHA-256，防止路径穿越。
#[must_use]
pub fn is_valid_cache_key(key: &str) -> bool {
    key.len() == 64 && key.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

/// 根据缓存键返回封面 JPEG 文件路径；键非法或缓存目录未初始化时返回 `None`。
#[must_use]
pub fn poster_file_path(key: &str) -> Option<PathBuf> {
    if !is_valid_cache_key(key) {
        return None;
    }
    cache_dir().map(|dir| dir.join(format!("{key}.jpg")))
}

/// 拼接本地回环 `/poster` 访问地址；代理尚未就绪时返回 `None`。
#[must_use]
pub fn poster_url_for_key(key: &str) -> Option<String> {
    if !is_valid_cache_key(key) {
        return None;
    }
    let port = crate::media_proxy::port()?;
    let token = crate::media_proxy::token()?;
    let query = url::form_urlencoded::Serializer::new(String::new())
        .append_pair("key", key)
        .append_pair("token", token)
        .finish();
    Some(format!("http://127.0.0.1:{port}/poster?{query}"))
}

/// 计算视频封面的稳定缓存键（64 位小写十六进制）。
#[must_use]
pub fn compute_cache_key(
    profile_id: &str,
    remote_path: Option<&str>,
    fallback_url: &str,
) -> String {
    let mut hasher = Sha256::new();
    if let Some(rp) = remote_path.map(str::trim).filter(|s| !s.is_empty()) {
        hasher.update(b"remote\0");
        hasher.update(profile_id.as_bytes());
        hasher.update(b"\0");
        hasher.update(attachment_store::normalize_remote_path(rp).as_bytes());
    } else {
        let clean_url = fallback_url
            .split('#')
            .next()
            .unwrap_or(fallback_url)
            .trim();
        hasher.update(b"url\0");
        hasher.update(clean_url.as_bytes());
    }
    hex::encode(hasher.finalize())
}

struct InFlightSlot {
    done: (Mutex<bool>, Condvar),
}

impl InFlightSlot {
    fn new() -> Self {
        Self {
            done: (Mutex::new(false), Condvar::new()),
        }
    }

    fn wait(&self) {
        let (lock, cv) = &self.done;
        let guard = lock
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        drop(cv.wait_while(guard, |finished| !*finished));
    }

    fn finish(&self) {
        let (lock, cv) = &self.done;
        let mut guard = lock
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        *guard = true;
        cv.notify_all();
    }
}

fn inflight_map() -> &'static Mutex<HashMap<String, Arc<InFlightSlot>>> {
    static MAP: OnceLock<Mutex<HashMap<String, Arc<InFlightSlot>>>> = OnceLock::new();
    MAP.get_or_init(|| Mutex::new(HashMap::new()))
}

struct InFlightGuard {
    key: String,
    slot: Arc<InFlightSlot>,
}

impl Drop for InFlightGuard {
    fn drop(&mut self) {
        {
            let mut map = inflight_map()
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            map.remove(&self.key);
        }
        self.slot.finish();
    }
}

fn extraction_semaphore() -> &'static (Mutex<usize>, Condvar) {
    static SEM: OnceLock<(Mutex<usize>, Condvar)> = OnceLock::new();
    SEM.get_or_init(|| (Mutex::new(0), Condvar::new()))
}

struct ExtractionPermit;

impl ExtractionPermit {
    fn acquire() -> Self {
        let (lock, cv) = extraction_semaphore();
        let mut active = lock
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        while *active >= MAX_CONCURRENT_EXTRACTIONS {
            active = cv
                .wait(active)
                .unwrap_or_else(std::sync::PoisonError::into_inner);
        }
        *active += 1;
        Self
    }
}

impl Drop for ExtractionPermit {
    fn drop(&mut self) {
        let (lock, cv) = extraction_semaphore();
        let mut active = lock
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        *active = active.saturating_sub(1);
        cv.notify_one();
    }
}

fn is_valid_cached_jpeg(path: &Path) -> bool {
    fs::metadata(path).ok().is_some_and(|meta| {
        meta.is_file() && meta.len() >= 1 && meta.len() <= MAX_POSTER_FILE_BYTES
    })
}

fn read_sidecar_meta(dir: &Path, key: &str) -> PosterMeta {
    let meta_path = dir.join(format!("{key}.json"));
    fs::read_to_string(meta_path)
        .ok()
        .and_then(|raw| serde_json::from_str::<PosterMeta>(&raw).ok())
        .unwrap_or_default()
}

fn write_sidecar_meta(dir: &Path, key: &str, meta: &PosterMeta) {
    let meta_path = dir.join(format!("{key}.json"));
    if let Ok(json) = serde_json::to_string(meta) {
        let _ = fs::write(meta_path, json);
    }
}

/// 在指定缓存目录内读取或抽取视频封面（支持测试注入模拟抽取器）。
///
/// # Errors
///
/// 缓存键非法、目录创建失败或抽取器返回错误时返回中文原因。
pub fn get_or_extract_in_dir<F>(
    dir: &Path,
    key: &str,
    source_url: &str,
    local_path: &str,
    extractor: F,
) -> Result<Option<PosterMeta>, String>
where
    F: FnOnce(&str, &str, &str, i32) -> Result<Option<String>, String>,
{
    if !is_valid_cache_key(key) {
        return Err("无效的视频封面缓存键".to_owned());
    }
    fs::create_dir_all(dir).map_err(|error| format!("创建视频封面缓存目录失败：{error}"))?;
    let jpg_path = dir.join(format!("{key}.jpg"));
    if is_valid_cached_jpeg(&jpg_path) {
        return Ok(Some(read_sidecar_meta(dir, key)));
    }

    let flight_guard = loop {
        let wait_slot = {
            let mut map = inflight_map()
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            if let Some(existing) = map.get(key) {
                Some(Arc::clone(existing))
            } else {
                let slot = Arc::new(InFlightSlot::new());
                map.insert(key.to_owned(), Arc::clone(&slot));
                None
            }
        };
        if let Some(slot) = wait_slot {
            slot.wait();
            if is_valid_cached_jpeg(&jpg_path) {
                return Ok(Some(read_sidecar_meta(dir, key)));
            }
            continue;
        }
        let slot = {
            let map = inflight_map()
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            map.get(key)
                .cloned()
                .unwrap_or_else(|| Arc::new(InFlightSlot::new()))
        };
        break InFlightGuard {
            key: key.to_owned(),
            slot,
        };
    };

    if is_valid_cached_jpeg(&jpg_path) {
        drop(flight_guard);
        return Ok(Some(read_sidecar_meta(dir, key)));
    }

    let _permit = ExtractionPermit::acquire();
    let out_str = jpg_path.to_string_lossy().to_string();
    let raw_meta = extractor(source_url, local_path, &out_str, MAX_POSTER_DIM_PX)?;
    drop(_permit);

    if raw_meta.is_none() || !is_valid_cached_jpeg(&jpg_path) {
        let _ = fs::remove_file(&jpg_path);
        drop(flight_guard);
        return Ok(None);
    }

    let meta = raw_meta
        .as_deref()
        .and_then(|raw| serde_json::from_str::<PosterMeta>(raw).ok())
        .unwrap_or_default();
    write_sidecar_meta(dir, key, &meta);
    prune_cache_dir(dir, MAX_CACHE_FILES, MAX_CACHE_BYTES);
    drop(flight_guard);
    Ok(Some(meta))
}

/// 读取或抽取视频封面并包装为前端可直接渲染的 [`VideoPosterDto`]。
///
/// # Errors
///
/// 缓存写入失败或原生抽取器返回错误时返回中文原因。
pub fn get_or_extract_poster<F>(
    dir: &Path,
    key: &str,
    source_url: &str,
    local_path: &str,
    extractor: F,
) -> Result<Option<VideoPosterDto>, String>
where
    F: FnOnce(&str, &str, &str, i32) -> Result<Option<String>, String>,
{
    let Some(meta) = get_or_extract_in_dir(dir, key, source_url, local_path, extractor)? else {
        return Ok(None);
    };
    let Some(poster_url) = poster_url_for_key(key) else {
        return Ok(None);
    };
    Ok(Some(VideoPosterDto {
        poster_url,
        duration_ms: meta.duration_ms,
        width: meta.width,
        height: meta.height,
    }))
}

/// 按修改时间从最旧开始清理超出文件数或总字节上限的封面 JPEG 及其 `.json` 侧车。
pub fn prune_cache_dir(dir: &Path, max_files: usize, max_bytes: u64) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut files: Vec<(PathBuf, SystemTime, u64)> = Vec::new();
    let mut total_bytes = 0u64;
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|ext| ext.to_str()) != Some("jpg") {
            continue;
        }
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        if !meta.is_file() {
            continue;
        }
        let len = meta.len();
        let modified = meta.modified().unwrap_or(SystemTime::UNIX_EPOCH);
        total_bytes = total_bytes.saturating_add(len);
        files.push((path, modified, len));
    }
    if files.len() <= max_files && total_bytes <= max_bytes {
        return;
    }
    files.sort_by_key(|(_, modified, _)| *modified);
    let mut remaining_files = files.len();
    for (path, _, len) in files {
        if remaining_files <= max_files && total_bytes <= max_bytes {
            break;
        }
        let _ = fs::remove_file(&path);
        let sidecar = path.with_extension("json");
        let _ = fs::remove_file(sidecar);
        remaining_files = remaining_files.saturating_sub(1);
        total_bytes = total_bytes.saturating_sub(len);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    fn test_temp_dir(name: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(SystemTime::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("yino-poster-test-{name}-{nanos}"));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    #[test]
    fn validates_sha256_cache_keys_strictly() {
        let valid = "a".repeat(64);
        assert!(is_valid_cache_key(&valid));
        assert!(!is_valid_cache_key(""));
        assert!(!is_valid_cache_key(&"A".repeat(64)));
        assert!(!is_valid_cache_key(&"a".repeat(63)));
        assert!(!is_valid_cache_key(&format!("../{}", "a".repeat(61))));
    }

    #[test]
    fn computes_stable_key_for_remote_path_and_strips_url_fragment() {
        let k1 = compute_cache_key(
            "prof1",
            Some("C:\\media\\clip.mp4"),
            "http://127.0.0.1:1001/media?token=aaa",
        );
        let k2 = compute_cache_key(
            "prof1",
            Some("C:\\media\\clip.mp4"),
            "http://127.0.0.1:2002/media?token=bbb",
        );
        assert_eq!(k1, k2);
        assert!(is_valid_cache_key(&k1));

        let u1 = compute_cache_key("prof1", None, "https://example.com/v.mp4#t=0.1");
        let u2 = compute_cache_key("prof1", None, "https://example.com/v.mp4");
        assert_eq!(u1, u2);
    }

    #[test]
    fn extracts_once_and_hits_disk_cache_on_second_call() {
        let dir = test_temp_dir("hit");
        let key = compute_cache_key("p", Some("/a/b.mp4"), "");
        let calls = AtomicUsize::new(0);

        let first = get_or_extract_in_dir(&dir, &key, "http://x/v.mp4", "", |_u, _l, out, _m| {
            calls.fetch_add(1, Ordering::SeqCst);
            fs::write(out, b"\xff\xd8\xff\xe0test").expect("write jpeg");
            Ok(Some(
                r#"{"durationMs":12345,"width":640,"height":360}"#.to_owned(),
            ))
        })
        .expect("first extract ok")
        .expect("first meta present");
        assert_eq!(first.duration_ms, 12345);
        assert_eq!(first.width, 640);
        assert_eq!(first.height, 360);
        assert_eq!(calls.load(Ordering::SeqCst), 1);

        let second = get_or_extract_in_dir(&dir, &key, "http://x/v.mp4", "", |_u, _l, _o, _m| {
            calls.fetch_add(1, Ordering::SeqCst);
            Ok(None)
        })
        .expect("second hit ok")
        .expect("second meta present");
        assert_eq!(second, first);
        assert_eq!(calls.load(Ordering::SeqCst), 1);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn prunes_oldest_entries_when_exceeding_file_or_byte_limit() {
        let dir = test_temp_dir("prune");
        let k1 = "1".repeat(64);
        let k2 = "2".repeat(64);
        let k3 = "3".repeat(64);

        for (idx, k) in [(&k1, 1u64), (&k2, 2), (&k3, 3)].into_iter().enumerate() {
            let jpg = dir.join(format!("{}.jpg", k.0));
            let json = dir.join(format!("{}.json", k.0));
            fs::write(&jpg, vec![0xAB; 100]).expect("write jpg");
            fs::write(&json, "{}").expect("write json");
            if idx < 2 {
                std::thread::sleep(std::time::Duration::from_millis(25));
            }
        }

        prune_cache_dir(&dir, 2, 1024);
        assert!(!dir.join(format!("{k1}.jpg")).exists());
        assert!(!dir.join(format!("{k1}.json")).exists());
        assert!(dir.join(format!("{k2}.jpg")).exists());
        assert!(dir.join(format!("{k3}.jpg")).exists());

        prune_cache_dir(&dir, 10, 150);
        assert!(!dir.join(format!("{k2}.jpg")).exists());
        assert!(dir.join(format!("{k3}.jpg")).exists());

        let _ = fs::remove_dir_all(&dir);
    }
}
