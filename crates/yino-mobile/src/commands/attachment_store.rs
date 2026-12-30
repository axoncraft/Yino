//! 移动端已下载附件持久化存储、索引与缓存管理。
//!
//! 文件落盘于 `app_data_dir/attachments/<hash>/<sanitized_name>`，避免放在 `cacheDir`
//! 被系统低内存静默回收；索引按 `(profile_id, normalized_remote_path)` 隔离，防止切换
//! 远端主机档案时同名路径串台。

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use yino_client_core::workspace_media::sanitize_attachment_name;

const INDEX_FILE_NAME: &str = "attachment-downloads-index.json";
const ATTACHMENTS_DIR_NAME: &str = "attachments";

/// 已下载附件元数据（供前端展示「已下载 · 体积」与「打开」状态）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadedAttachmentDto {
    /// 远端原始路径。
    pub remote_path: String,
    /// 本机托管绝对路径。
    pub local_path: String,
    /// 显示文件名。
    pub file_name: String,
    /// MIME 类型。
    pub mime: String,
    /// 文件体积（字节）。
    pub size_bytes: u64,
    /// 下载完成时间戳（毫秒）。
    pub downloaded_at_ms: u64,
}

/// 已下载附件缓存统计。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentCacheStatsDto {
    /// 已下载附件数量。
    pub file_count: usize,
    /// 总占用字节数。
    pub total_bytes: u64,
    /// 最近下载条目（按下载时间倒序）。
    pub items: Vec<DownloadedAttachmentDto>,
}

/// 清理全部附件缓存回执。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentCacheClearDto {
    /// 已清理文件数量。
    pub removed_count: usize,
    /// 释放的字节数。
    pub freed_bytes: u64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct IndexFile {
    entries: HashMap<String, DownloadedAttachmentDto>,
}

fn index_lock() -> &'static Mutex<()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

/// 归一化远端路径作为索引键的一部分。
#[must_use]
pub fn normalize_remote_path(raw: &str) -> String {
    raw.trim().replace('\\', "/")
}

/// 构造按档案隔离的索引键。
#[must_use]
pub fn make_index_key(profile_id: &str, remote_path: &str) -> String {
    let profile = if profile_id.trim().is_empty() {
        "default"
    } else {
        profile_id.trim()
    };
    format!("{profile}::{}", normalize_remote_path(remote_path))
}

/// 计算托管文件落盘路径。
#[must_use]
pub fn target_storage_path(
    base_data_dir: &Path,
    profile_id: &str,
    remote_path: &str,
    file_name: &str,
) -> PathBuf {
    let key = make_index_key(profile_id, remote_path);
    let mut hasher = Sha256::new();
    hasher.update(key.as_bytes());
    let digest = hex::encode(hasher.finalize());
    let bucket = &digest[..16];
    let safe_name = sanitize_attachment_name(file_name);
    base_data_dir
        .join(ATTACHMENTS_DIR_NAME)
        .join(bucket)
        .join(safe_name)
}

fn index_path(base_data_dir: &Path) -> PathBuf {
    base_data_dir.join(INDEX_FILE_NAME)
}

fn read_index(base_data_dir: &Path) -> IndexFile {
    let path = index_path(base_data_dir);
    let Ok(raw) = fs::read_to_string(path) else {
        return IndexFile::default();
    };
    serde_json::from_str(&raw).unwrap_or_default()
}

fn write_index(base_data_dir: &Path, index: &IndexFile) -> Result<(), String> {
    fs::create_dir_all(base_data_dir).map_err(|error| format!("无法创建应用数据目录：{error}"))?;
    let target = index_path(base_data_dir);
    let temp = base_data_dir.join(format!("{INDEX_FILE_NAME}.tmp"));
    let json = serde_json::to_string_pretty(index)
        .map_err(|error| format!("序列化附件索引失败：{error}"))?;
    fs::write(&temp, json).map_err(|error| format!("写入附件索引失败：{error}"))?;
    fs::rename(&temp, &target).map_err(|error| format!("提交附件索引失败：{error}"))?;
    Ok(())
}

/// 校验路径位于应用托管的 `attachments/` 目录内，防止路径穿越。
#[must_use]
pub fn validate_managed_attachment_path(base_data_dir: &Path, raw_path: &str) -> Option<PathBuf> {
    let root = fs::canonicalize(base_data_dir.join(ATTACHMENTS_DIR_NAME)).ok()?;
    let target = fs::canonicalize(Path::new(raw_path)).ok()?;
    if target.is_file() && target.starts_with(&root) {
        Some(target)
    } else {
        None
    }
}

/// 将下载完成的 `.part` 临时文件原子提交到持久目录并记录索引。
pub fn commit_downloaded_file(
    base_data_dir: &Path,
    profile_id: &str,
    remote_path: &str,
    part_path: &Path,
    file_name: &str,
    mime: &str,
) -> Result<DownloadedAttachmentDto, String> {
    let _guard = index_lock()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let target = target_storage_path(base_data_dir, profile_id, remote_path, file_name);
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|error| format!("创建附件目录失败：{error}"))?;
    }
    if target.exists() {
        let _ = fs::remove_file(&target);
    }
    if fs::rename(part_path, &target).is_err() {
        fs::copy(part_path, &target).map_err(|error| format!("保存附件文件失败：{error}"))?;
        let _ = fs::remove_file(part_path);
    }
    let size_bytes = fs::metadata(&target).map(|meta| meta.len()).unwrap_or(0);
    if size_bytes == 0 {
        let _ = fs::remove_file(&target);
        return Err("下载到的附件为空".to_owned());
    }
    let dto = DownloadedAttachmentDto {
        remote_path: remote_path.to_owned(),
        local_path: target.to_string_lossy().to_string(),
        file_name: sanitize_attachment_name(file_name),
        mime: mime.to_owned(),
        size_bytes,
        downloaded_at_ms: now_ms(),
    };
    let mut index = read_index(base_data_dir);
    let key = make_index_key(profile_id, remote_path);
    if let Some(previous) = index.entries.insert(key, dto.clone())
        && previous.local_path != dto.local_path
    {
        let _ = fs::remove_file(&previous.local_path);
    }
    write_index(base_data_dir, &index)?;
    Ok(dto)
}

fn entry_exists_on_disk(entry: &DownloadedAttachmentDto) -> bool {
    fs::metadata(&entry.local_path).is_ok_and(|meta| meta.is_file() && meta.len() > 0)
}

/// 查询单个远端附件的本地有效副本；若磁盘文件已失效则自动清理索引。
#[must_use]
pub fn lookup_existing(
    base_data_dir: &Path,
    profile_id: &str,
    remote_path: &str,
) -> Option<DownloadedAttachmentDto> {
    let _guard = index_lock()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let mut index = read_index(base_data_dir);
    let key = make_index_key(profile_id, remote_path);
    let entry = index.entries.get(&key)?.clone();
    if entry_exists_on_disk(&entry) {
        Some(entry)
    } else {
        index.entries.remove(&key);
        let _ = write_index(base_data_dir, &index);
        None
    }
}

/// 批量查询远端附件的本地状态，并自愈失效索引。
#[must_use]
pub fn lookup_batch(
    base_data_dir: &Path,
    profile_id: &str,
    remote_paths: &[String],
) -> HashMap<String, DownloadedAttachmentDto> {
    let _guard = index_lock()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let mut index = read_index(base_data_dir);
    let mut dirty = false;
    let mut out = HashMap::new();
    for remote in remote_paths {
        let key = make_index_key(profile_id, remote);
        if let Some(entry) = index.entries.get(&key).cloned() {
            if entry_exists_on_disk(&entry) {
                out.insert(remote.clone(), entry);
            } else {
                index.entries.remove(&key);
                dirty = true;
            }
        }
    }
    if dirty {
        let _ = write_index(base_data_dir, &index);
    }
    out
}

/// 删除单个已下载附件副本及其索引记录。
pub fn delete_entry(
    base_data_dir: &Path,
    profile_id: &str,
    remote_path: &str,
) -> Result<bool, String> {
    let _guard = index_lock()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let mut index = read_index(base_data_dir);
    let key = make_index_key(profile_id, remote_path);
    let Some(removed) = index.entries.remove(&key) else {
        return Ok(false);
    };
    let path = PathBuf::from(&removed.local_path);
    if path.is_file() {
        let _ = fs::remove_file(&path);
    }
    if let Some(parent) = path.parent()
        && parent != base_data_dir.join(ATTACHMENTS_DIR_NAME)
    {
        let _ = fs::remove_dir(parent);
    }
    write_index(base_data_dir, &index)?;
    Ok(true)
}

/// 读取全部已下载附件缓存统计（自动剔除磁盘已不存在的失效条目）。
#[must_use]
pub fn cache_stats(base_data_dir: &Path) -> AttachmentCacheStatsDto {
    let _guard = index_lock()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let mut index = read_index(base_data_dir);
    let mut dirty = false;
    let mut items = Vec::new();
    let mut total_bytes = 0_u64;
    index.entries.retain(|_, entry| {
        if entry_exists_on_disk(entry) {
            total_bytes = total_bytes.saturating_add(entry.size_bytes);
            items.push(entry.clone());
            true
        } else {
            dirty = true;
            false
        }
    });
    if dirty {
        let _ = write_index(base_data_dir, &index);
    }
    items.sort_by_key(|item| std::cmp::Reverse(item.downloaded_at_ms));
    AttachmentCacheStatsDto {
        file_count: items.len(),
        total_bytes,
        items,
    }
}

/// 一键清空全部已下载附件副本与索引。
pub fn clear_all(base_data_dir: &Path) -> Result<AttachmentCacheClearDto, String> {
    let _guard = index_lock()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let index = read_index(base_data_dir);
    let mut removed_count = 0usize;
    let mut freed_bytes = 0_u64;
    for entry in index.entries.values() {
        let p = Path::new(&entry.local_path);
        if p.is_file() {
            freed_bytes = freed_bytes
                .saturating_add(fs::metadata(p).map(|m| m.len()).unwrap_or(entry.size_bytes));
            removed_count += 1;
        }
    }
    let dir = base_data_dir.join(ATTACHMENTS_DIR_NAME);
    if dir.exists() {
        let _ = fs::remove_dir_all(&dir);
    }
    write_index(base_data_dir, &IndexFile::default())?;
    Ok(AttachmentCacheClearDto {
        removed_count,
        freed_bytes,
    })
}

/// 将旧版 `dataDir` 下的附件索引与文件迁移到 `filesDir`（幂等，无旧索引时立即返回）。
pub fn migrate_legacy_root(legacy_dir: &Path, target_dir: &Path) {
    if legacy_dir == target_dir || !legacy_dir.join(INDEX_FILE_NAME).is_file() {
        return;
    }
    let _guard = index_lock()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let legacy_index_path = index_path(legacy_dir);
    let Ok(raw) = fs::read_to_string(&legacy_index_path) else {
        return;
    };
    let Ok(legacy_index) = serde_json::from_str::<IndexFile>(&raw) else {
        return;
    };
    if legacy_index.entries.is_empty() {
        let _ = fs::remove_file(&legacy_index_path);
        return;
    }
    let mut target_index = read_index(target_dir);
    let mut changed = false;
    for (key, mut entry) in legacy_index.entries {
        if target_index
            .entries
            .get(&key)
            .is_some_and(entry_exists_on_disk)
        {
            let old_path = Path::new(&entry.local_path);
            if old_path.is_file() {
                let _ = fs::remove_file(old_path);
            }
            continue;
        }
        let old_path = Path::new(&entry.local_path);
        if !old_path.is_file() {
            continue;
        }
        let profile_id = key
            .split_once("::")
            .map(|(profile, _)| profile)
            .unwrap_or("default");
        let new_path =
            target_storage_path(target_dir, profile_id, &entry.remote_path, &entry.file_name);
        if let Some(parent) = new_path.parent()
            && fs::create_dir_all(parent).is_err()
        {
            continue;
        }
        if new_path.exists() {
            let _ = fs::remove_file(&new_path);
        }
        if fs::rename(old_path, &new_path).is_err() {
            if fs::copy(old_path, &new_path).is_err() {
                continue;
            }
            let _ = fs::remove_file(old_path);
        }
        entry.local_path = new_path.to_string_lossy().to_string();
        target_index.entries.insert(key, entry);
        changed = true;
    }
    if changed {
        let _ = write_index(target_dir, &target_index);
    }
    let _ = fs::remove_file(&legacy_index_path);
    let legacy_attachments = legacy_dir.join(ATTACHMENTS_DIR_NAME);
    if legacy_attachments.is_dir() {
        let _ = fs::remove_dir_all(&legacy_attachments);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    struct TempDir(PathBuf);
    impl TempDir {
        fn new() -> Self {
            static NEXT_ID: AtomicU64 = AtomicU64::new(0);
            let seq = NEXT_ID.fetch_add(1, Ordering::Relaxed);
            let dir = std::env::temp_dir().join(format!(
                "yino-att-store-{}-{}-{}",
                std::process::id(),
                now_ms(),
                seq
            ));
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(&dir).expect("create temp dir");
            Self(dir)
        }
    }
    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn commits_isolates_profiles_self_heals_and_clears() {
        let dir = TempDir::new();
        let part_a = dir.0.join("a.part");
        fs::write(&part_a, b"hello-apk").expect("write part_a");
        let saved_a = commit_downloaded_file(
            &dir.0,
            "profile-1",
            "E:\\build\\app.apk",
            &part_a,
            "app.apk",
            "application/vnd.android.package-archive",
        )
        .expect("commit a");

        assert!(lookup_existing(&dir.0, "profile-1", "E:/build/app.apk").is_some());
        assert!(lookup_existing(&dir.0, "profile-2", "E:/build/app.apk").is_none());
        assert!(validate_managed_attachment_path(&dir.0, &saved_a.local_path).is_some());
        assert!(validate_managed_attachment_path(&dir.0, "/etc/passwd").is_none());

        let stats = cache_stats(&dir.0);
        assert_eq!(stats.file_count, 1);
        assert_eq!(stats.total_bytes, 9);

        // 模拟磁盘文件被外部清除，验证查询自动自愈。
        fs::remove_file(&saved_a.local_path).expect("remove file");
        assert!(lookup_existing(&dir.0, "profile-1", "E:/build/app.apk").is_none());
        assert_eq!(cache_stats(&dir.0).file_count, 0);

        let part_b = dir.0.join("b.part");
        fs::write(&part_b, b"pdf-content").expect("write part_b");
        commit_downloaded_file(
            &dir.0,
            "profile-1",
            "/tmp/doc.pdf",
            &part_b,
            "doc.pdf",
            "application/pdf",
        )
        .expect("commit b");
        let cleared = clear_all(&dir.0).expect("clear all");
        assert_eq!(cleared.removed_count, 1);
        assert_eq!(cleared.freed_bytes, 11);
        assert_eq!(cache_stats(&dir.0).file_count, 0);
    }

    #[test]
    fn migrates_legacy_root_entries_into_files_dir() {
        let root = TempDir::new();
        let legacy = root.0.join("legacy");
        let target = root.0.join("files");
        fs::create_dir_all(&legacy).expect("create legacy");
        let part = legacy.join("demo.part");
        fs::write(&part, b"apk-bytes").expect("write part");
        let saved = commit_downloaded_file(
            &legacy,
            "profile-1",
            "/tmp/demo.apk",
            &part,
            "demo.apk",
            "application/vnd.android.package-archive",
        )
        .expect("commit legacy");
        assert!(Path::new(&saved.local_path).is_file());

        migrate_legacy_root(&legacy, &target);
        assert!(!legacy.join(INDEX_FILE_NAME).exists());
        let migrated =
            lookup_existing(&target, "profile-1", "/tmp/demo.apk").expect("migrated entry");
        assert!(
            migrated
                .local_path
                .starts_with(&target.to_string_lossy().to_string())
        );
        assert!(Path::new(&migrated.local_path).is_file());

        // 幂等再执行一次不应丢失或破坏数据。
        migrate_legacy_root(&legacy, &target);
        assert!(lookup_existing(&target, "profile-1", "/tmp/demo.apk").is_some());
    }
}
