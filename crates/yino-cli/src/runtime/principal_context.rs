//! 本机主代理 principal 加载与本机身份补齐。

use std::{
    collections::HashMap,
    fs,
    io::Write as _,
    path::{Path, PathBuf},
    sync::{Mutex, OnceLock},
};

use serde::{Deserialize, Serialize};
use tempfile::NamedTempFile;
use yino_domain::{RunPrincipalContext, YINO_OWNER_ID_PREFIX, YinoOwnerId};

/// owner identity 相对目录。
pub(crate) const OWNER_IDENTITY_DIRECTORY: &str = "identity";
/// owner identity 文件名。
pub(crate) const OWNER_IDENTITY_FILE: &str = "owner.json";
/// owner identity schema 版本。
const OWNER_IDENTITY_SCHEMA_VERSION: u32 = 1;

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct OwnerIdentityFile {
    schema_version: u32,
    owner_id: String,
}

/// 从受信任的 Yino 配置根加载主代理 principal。
///
/// 身份文件缺失时返回 `Ok(None)`：**读路径不产生副作用**，Personal Memory 上下文注入保持
/// 关闭。身份补齐发生在首次真正需要 Personal scope 的写入点
/// （见 [`load_or_provision_owner_id`]），因此不会扰动启动快照指纹。
pub(crate) fn load_run_principal(
    yino_root: &Path,
    channel_ref: &str,
) -> Result<Option<RunPrincipalContext>, String> {
    let path = owner_identity_path(yino_root);
    let Some(owner_id) = read_owner_identity(&path)? else {
        return Ok(None);
    };
    let owner_id = YinoOwnerId::parse(owner_id).map_err(|error| format!("{error:?}"))?;
    Ok(Some(RunPrincipalContext {
        owner_id,
        actor_ref: None,
        channel_ref: channel_ref.to_owned(),
    }))
}

/// 读取本机所有者标识；缺失时按安装器同一合同补齐（`identity/owner.json`，随机
/// `owner_<uuid>`，原子写入且不覆盖既有身份）。
///
/// 补齐是必要的：打包安装器之外的安装路径（`cargo install --path crates/yino-cli`）
/// 从不写这个文件，缺了它 Personal Memory（`profile` / `preference`）会在整台机器上
/// 永久关闭，且没有任何入口可以恢复。
///
/// # Errors
///
/// 既有身份文件损坏、schema 版本不符，或身份补齐失败时返回中文诊断。
pub(crate) fn load_or_provision_owner_id(yino_root: &Path) -> Result<YinoOwnerId, String> {
    let path = owner_identity_path(yino_root);
    let owner_id = match read_owner_identity(&path)? {
        Some(owner_id) => owner_id,
        None => provision_owner_identity(&path)?,
    };
    YinoOwnerId::parse(owner_id).map_err(|error| format!("{error:?}"))
}

fn owner_identity_path(yino_root: &Path) -> PathBuf {
    yino_root
        .join(OWNER_IDENTITY_DIRECTORY)
        .join(OWNER_IDENTITY_FILE)
}

/// 本机 owner 身份进程内缓存：按运行根路径缓存 owner_id，命中后不再每轮 stat 或读盘。
///
/// 身份文件在运行期视为不变；缺失、损坏或补齐新身份时更新/清除对应条目。
static OWNER_IDENTITY_CACHE: OnceLock<Mutex<HashMap<PathBuf, String>>> = OnceLock::new();

fn owner_identity_cache() -> &'static Mutex<HashMap<PathBuf, String>> {
    OWNER_IDENTITY_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn clear_owner_identity_cache(path: &Path) {
    if let Ok(mut cache) = owner_identity_cache().lock() {
        cache.remove(path);
    }
}

fn remember_owner_identity(path: &Path, owner_id: &str) {
    if let Ok(mut cache) = owner_identity_cache().lock() {
        cache.insert(path.to_path_buf(), owner_id.to_owned());
    }
}

fn read_owner_identity(path: &Path) -> Result<Option<String>, String> {
    if let Ok(cache) = owner_identity_cache().lock()
        && let Some(owner_id) = cache.get(path)
    {
        return Ok(Some(owner_id.clone()));
    }
    let bytes = match fs::read(path) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            clear_owner_identity_cache(path);
            return Ok(None);
        }
        Err(error) => return Err(format!("读取 Yino owner identity 失败：{error}")),
    };
    let identity: OwnerIdentityFile = match serde_json::from_slice(&bytes) {
        Ok(identity) => identity,
        Err(error) => {
            clear_owner_identity_cache(path);
            return Err(format!("解析 Yino owner identity 失败：{error}"));
        }
    };
    if identity.schema_version != OWNER_IDENTITY_SCHEMA_VERSION {
        clear_owner_identity_cache(path);
        return Err("Yino owner identity schema 版本无效".to_owned());
    }
    remember_owner_identity(path, &identity.owner_id);
    Ok(Some(identity.owner_id))
}

/// 原子补齐 `identity/owner.json`；并发补齐时保留先落盘的身份。
fn provision_owner_identity(path: &Path) -> Result<String, String> {
    let directory = path
        .parent()
        .ok_or_else(|| "Yino owner identity 路径缺少父目录".to_owned())?;
    fs::create_dir_all(directory)
        .map_err(|error| format!("创建 Yino identity 目录失败：{error}"))?;
    let owner_id = format!("{YINO_OWNER_ID_PREFIX}{}", uuid::Uuid::new_v4());
    let content = serde_json::to_vec(&OwnerIdentityFile {
        schema_version: OWNER_IDENTITY_SCHEMA_VERSION,
        owner_id: owner_id.clone(),
    })
    .map_err(|error| format!("序列化 Yino owner identity 失败：{error}"))?;
    let mut temporary = NamedTempFile::new_in(directory)
        .map_err(|error| format!("创建 Yino owner identity 临时文件失败：{error}"))?;
    temporary
        .write_all(&content)
        .and_then(|()| temporary.as_file().sync_all())
        .map_err(|error| format!("写入 Yino owner identity 失败：{error}"))?;
    // 另一个进程可能刚刚补齐了身份：后者读取既有身份而不是覆盖它。
    if let Some(existing) = read_owner_identity(path)? {
        return Ok(existing);
    }
    temporary
        .persist(path)
        .map_err(|error| format!("原子写入 Yino owner identity 失败：{}", error.error))?;
    remember_owner_identity(path, &owner_id);
    Ok(owner_id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_identity_loads_no_principal_without_side_effects() {
        let root = yino_test_support::test_temp_dir();
        let principal = load_run_principal(root.path(), "cli").unwrap();

        assert!(principal.is_none());
        assert!(
            !owner_identity_path(root.path()).exists(),
            "读路径不得创建身份文件"
        );
    }

    #[test]
    fn missing_identity_is_provisioned_on_demand_with_installer_contract() {
        let root = yino_test_support::test_temp_dir();
        let owner_id = load_or_provision_owner_id(root.path()).expect("缺失身份应按需补齐");
        let raw = fs::read_to_string(owner_identity_path(root.path())).unwrap();
        let written: OwnerIdentityFile = serde_json::from_str(&raw).unwrap();

        assert_eq!(written.schema_version, OWNER_IDENTITY_SCHEMA_VERSION);
        assert_eq!(written.owner_id, owner_id.as_str());
        assert!(written.owner_id.starts_with(YINO_OWNER_ID_PREFIX));
    }

    #[test]
    fn provisioned_identity_is_stable_across_loads() {
        let root = yino_test_support::test_temp_dir();
        let first = load_or_provision_owner_id(root.path()).unwrap();
        let second = load_or_provision_owner_id(root.path()).unwrap();

        assert_eq!(first, second);
    }

    #[test]
    fn valid_identity_is_loaded() {
        let root = yino_test_support::test_temp_dir();
        let identity_dir = root.path().join(OWNER_IDENTITY_DIRECTORY);
        fs::create_dir_all(&identity_dir).unwrap();
        fs::write(
            identity_dir.join(OWNER_IDENTITY_FILE),
            r#"{"schemaVersion":1,"ownerId":"owner_550e8400-e29b-41d4-a716-446655440000"}"#,
        )
        .unwrap();
        let principal = load_run_principal(root.path(), "cli")
            .expect("应加载 principal")
            .expect("身份存在时应返回 principal");
        assert_eq!(
            principal.owner_id.as_str(),
            "owner_550e8400-e29b-41d4-a716-446655440000"
        );
    }

    #[test]
    fn owner_identity_cache_is_process_scoped_until_invalidated() {
        let root = yino_test_support::test_temp_dir();
        let identity_dir = root.path().join(OWNER_IDENTITY_DIRECTORY);
        fs::create_dir_all(&identity_dir).unwrap();
        let path = identity_dir.join(OWNER_IDENTITY_FILE);
        fs::write(
            &path,
            r#"{"schemaVersion":1,"ownerId":"owner_550e8400-e29b-41d4-a716-446655440000"}"#,
        )
        .unwrap();
        let first = load_run_principal(root.path(), "cli")
            .expect("首次加载")
            .expect("身份应存在");
        assert_eq!(
            first.owner_id.as_str(),
            "owner_550e8400-e29b-41d4-a716-446655440000"
        );

        fs::write(
            &path,
            r#"{ "schemaVersion": 1, "ownerId": "owner_11111111-2222-3333-4444-555555555555" }"#,
        )
        .unwrap();
        let cached = load_run_principal(root.path(), "cli")
            .expect("缓存命中")
            .expect("身份应存在");
        assert_eq!(
            cached.owner_id.as_str(),
            "owner_550e8400-e29b-41d4-a716-446655440000",
            "运行期应命中进程内缓存，不再每轮 stat 读盘"
        );

        clear_owner_identity_cache(&path);
        let second = load_run_principal(root.path(), "cli")
            .expect("清缓存后重读")
            .expect("身份应存在");
        assert_eq!(
            second.owner_id.as_str(),
            "owner_11111111-2222-3333-4444-555555555555",
            "显式失效后必须读到新身份"
        );
    }

    #[test]
    fn corrupted_identity_clears_cache_and_reports_diagnostic() {
        let root = yino_test_support::test_temp_dir();
        let identity_dir = root.path().join(OWNER_IDENTITY_DIRECTORY);
        fs::create_dir_all(&identity_dir).unwrap();
        let path = identity_dir.join(OWNER_IDENTITY_FILE);
        fs::write(
            &path,
            r#"{"schemaVersion":1,"ownerId":"owner_550e8400-e29b-41d4-a716-446655440000"}"#,
        )
        .unwrap();
        load_run_principal(root.path(), "cli")
            .expect("首次加载")
            .expect("身份应存在");

        clear_owner_identity_cache(&path);
        fs::write(&path, b"{not-json").unwrap();
        let error = load_run_principal(root.path(), "cli").expect_err("损坏身份必须报错");
        assert!(error.contains("解析 Yino owner identity 失败"), "{error}");
        let cache = owner_identity_cache().lock().unwrap();
        assert!(
            !cache.contains_key(&path),
            "损坏后不得保留缓存，必须在下一次按磁盘现状重判"
        );
    }

    #[test]
    fn corrupted_identity_reports_diagnostic_instead_of_overwriting() {
        let root = yino_test_support::test_temp_dir();
        let identity_dir = root.path().join(OWNER_IDENTITY_DIRECTORY);
        fs::create_dir_all(&identity_dir).unwrap();
        let path = identity_dir.join(OWNER_IDENTITY_FILE);
        fs::write(&path, b"{\"schemaVersion\":9,\"ownerId\":\"owner_x\"}").unwrap();

        let error = load_or_provision_owner_id(root.path()).expect_err("非法身份必须报错");
        assert!(error.contains("schema 版本无效"));
        assert_eq!(
            fs::read_to_string(&path).unwrap(),
            "{\"schemaVersion\":9,\"ownerId\":\"owner_x\"}"
        );
    }
}
