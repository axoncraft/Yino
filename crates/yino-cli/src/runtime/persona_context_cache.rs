//! 人格库只读连接池与按 `style_revision` 跨连接共享的稳定段缓存。

use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{Mutex, OnceLock, RwLock},
    time::Instant,
};

use yino_agent_runtime::{
    AgentModelMessage, PromptFragment, PromptFragmentMetadata, PromptFragmentPipeline,
    SESSION_STABLE_SOUL_END_MARKER, SESSION_STABLE_SOUL_START_MARKER,
};
use yino_persona::{
    PersonaCore, PersonaState,
    domain::scene_frame::Channel,
    infrastructure::{PersonaStore, PublishedStyle, persona_store_path},
    render_stable,
};

use super::{StateLoadSegments, elapsed_us};

/// 进程内人格库只读连接池上限。
const PERSONA_STORE_POOL_CAP: usize = 16;
/// 进程内共享稳定段缓存上限。
const LAST_STABLE_CAP: usize = 16;

/// 同一连接上最近一次按数据版本缓存的查询结果。
struct CachedPersonaSnapshot {
    owner: String,
    data_version: i64,
    state: Option<PersonaState>,
    style: PublishedStyle,
    stable: Option<AgentModelMessage>,
}

/// 一次状态与风格读取的聚合返回。
pub(super) struct LoadedPersonaSnapshot {
    pub(super) owner: String,
    pub(super) state: PersonaState,
    pub(super) style: PublishedStyle,
    pub(super) stable: Option<AgentModelMessage>,
    pub(super) segments: StateLoadSegments,
}

/// 进程内常驻的人格库只读连接。
///
/// 复用连接意味着 schema 身份校验只在打开时做一次；状态按 `data_version` 缓存，
/// 已发布风格额外按 `persona_style_publication.revision` 跨连接共享，避免每轮状态结算
/// 令所有并发会话重查 `persona_learned_style` 并重渲染稳定段。
struct CachedPersonaStore {
    path: PathBuf,
    store: PersonaStore,
    snapshot: Option<CachedPersonaSnapshot>,
}

struct CachedPublishedStable {
    revision: u64,
    style: PublishedStyle,
    stable: Option<AgentModelMessage>,
}

type StableCacheMap = HashMap<(PathBuf, String), CachedPublishedStable>;

static PERSONA_STORE_CACHE: OnceLock<Mutex<Vec<CachedPersonaStore>>> = OnceLock::new();
static LAST_STABLE: OnceLock<RwLock<StableCacheMap>> = OnceLock::new();

fn persona_store_cache() -> &'static Mutex<Vec<CachedPersonaStore>> {
    PERSONA_STORE_CACHE.get_or_init(|| Mutex::new(Vec::new()))
}

fn stable_cache() -> &'static RwLock<StableCacheMap> {
    LAST_STABLE.get_or_init(|| RwLock::new(HashMap::new()))
}

/// 从池中取一条同路径连接；取走后锁即释放，SQLite 查询不占全局锁。
fn take_cached_store(path: &Path) -> Option<CachedPersonaStore> {
    let mut pool = persona_store_cache()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let index = pool.iter().position(|cached| cached.path == path)?;
    Some(pool.swap_remove(index))
}

/// 归还一条可复用的连接；池满时丢弃新归还项，保留已驻留连接（O(1)）。
fn return_cached_store(cached: CachedPersonaStore) {
    let mut pool = persona_store_cache()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    if pool.len() >= PERSONA_STORE_POOL_CAP {
        return;
    }
    pool.push(cached);
}

/// 复用池化只读连接执行一次短查询；闭包在全局锁外运行，完成后归还连接。
///
/// 返回 `None` 表示库尚不存在或只读连接打开失败；闭包自身的返回值原样包装在 `Some` 中返回。
pub(crate) fn with_cached_persona_store<T>(
    root: &Path,
    use_store: impl FnOnce(&PersonaStore) -> T,
) -> Option<T> {
    let path = persona_store_path(root);
    if !path.exists() {
        return None;
    }
    let cached = match take_cached_store(&path) {
        Some(cached) => cached,
        None => CachedPersonaStore {
            path: path.clone(),
            store: PersonaStore::open_read_only(&path).ok()?,
            snapshot: None,
        },
    };
    let out = use_store(&cached.store);
    return_cached_store(cached);
    Some(out)
}

/// 丢弃某路径的全部池化连接与共享稳定段（库被删除或重建时调用）。
pub(super) fn clear_cached_stores(root: &Path, path: &Path) {
    let mut pool = persona_store_cache()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    pool.retain(|cached| cached.path != path);
    if let Ok(mut cache) = stable_cache().write() {
        cache.retain(|(cached_root, _), _| cached_root != root);
    }
}

#[cfg(test)]
pub(super) fn clear_persona_store_cache_for_path(path: &Path) {
    let mut pool = persona_store_cache()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    pool.retain(|cached| cached.path != path);
}

/// 读取同一 `(root, owner)` 且发布版本严格匹配 `style_revision` 的共享稳定段缓存。
fn lookup_shared_style(
    root: &Path,
    owner: &str,
    style_revision: u64,
) -> Option<(PublishedStyle, Option<AgentModelMessage>)> {
    let key = (root.to_path_buf(), owner.to_owned());
    let cache = stable_cache().read().ok()?;
    cache
        .get(&key)
        .filter(|entry| entry.revision == style_revision)
        .map(|entry| (entry.style.clone(), entry.stable.clone()))
}

/// 写入共享稳定段缓存；同版本已存在时仅拿读锁直接返回，容量满时仅淘汰一个非目标键。
pub(super) fn remember_stable(
    root: &Path,
    owner: &str,
    style: &PublishedStyle,
    stable: &Option<AgentModelMessage>,
) {
    let key = (root.to_path_buf(), owner.to_owned());
    if let Ok(cache) = stable_cache().read()
        && cache
            .get(&key)
            .is_some_and(|entry| entry.revision == style.revision)
    {
        return;
    }
    if let Ok(mut cache) = stable_cache().write() {
        if cache.len() >= LAST_STABLE_CAP
            && !cache.contains_key(&key)
            && let Some(evict_key) = cache.keys().next().cloned()
        {
            cache.remove(&evict_key);
        }
        cache.insert(
            key,
            CachedPublishedStable {
                revision: style.revision,
                style: style.clone(),
                stable: stable.clone(),
            },
        );
    }
}

/// 取同一 `(运行根, owner)` 上一轮装配出的稳定段；不匹配时返回 `None`。
pub(super) fn cached_stable(root: &Path, owner: &str) -> Option<Option<AgentModelMessage>> {
    let key = (root.to_path_buf(), owner.to_owned());
    let cache = stable_cache().read().ok()?;
    cache.get(&key).map(|entry| entry.stable.clone())
}

pub(super) fn stable_message(
    core: &PersonaCore,
    style: &PublishedStyle,
) -> Option<AgentModelMessage> {
    let body = render_stable(core, style);
    let fragment = StablePersonaFragment { content: body };
    let mut pipeline = PromptFragmentPipeline::new();
    pipeline.push_fragment(Box::new(fragment));
    pipeline.into_messages().into_iter().next()
}

pub(super) fn load_state_and_style(
    root: &Path,
    channel: Channel,
) -> Result<LoadedPersonaSnapshot, String> {
    let now_ms = yino_time::unix_now_ms();
    let path = persona_store_path(root);
    if !path.exists() {
        clear_cached_stores(root, &path);
        return Ok(LoadedPersonaSnapshot {
            owner: String::new(),
            state: PersonaState::baseline(now_ms),
            style: PublishedStyle::default(),
            stable: None,
            segments: StateLoadSegments::default(),
        });
    }
    let mut segments = StateLoadSegments::default();
    let principal_started = Instant::now();
    let owner = crate::runtime_principal_context::load_run_principal(root, channel.as_token())
        .map_err(|error| format!("本机 owner 身份不可用：{error}"))?
        .map(|principal| principal.owner_id.as_str().to_owned());
    segments.principal_us = elapsed_us(principal_started);
    let Some(owner) = owner else {
        return Err("本机尚无 owner 身份".to_owned());
    };
    for attempt in 0..2 {
        let mut cached = match take_cached_store(&path) {
            Some(cached) => {
                segments.connect_us = 0;
                cached
            }
            None => {
                let connect_started = Instant::now();
                let store = PersonaStore::open_read_only(&path)
                    .map_err(|error| format!("人格库不可用：{error}"))?;
                segments.connect_us = elapsed_us(connect_started);
                CachedPersonaStore {
                    path: path.clone(),
                    store,
                    snapshot: None,
                }
            }
        };
        let data_version = match cached.store.data_version() {
            Ok(version) => version,
            Err(error) => {
                if attempt == 0 {
                    continue;
                }
                return Err(format!("读取人格库数据版本失败：{error}"));
            }
        };
        let cached_hit = cached
            .snapshot
            .as_ref()
            .filter(|snapshot| snapshot.owner == owner && snapshot.data_version == data_version)
            .map(|snapshot| {
                (
                    snapshot.state.clone(),
                    snapshot.style.clone(),
                    snapshot.stable.clone(),
                )
            });
        let (state, style, stable) = if let Some(hit) = cached_hit {
            segments.state_us = 0;
            segments.style_us = 0;
            hit
        } else {
            let state_started = Instant::now();
            let state = match cached.store.load_state(&owner) {
                Ok(state) => state,
                Err(error) => {
                    if attempt == 0 {
                        continue;
                    }
                    return Err(format!("读取人格状态失败：{error}"));
                }
            };
            segments.state_us = elapsed_us(state_started);
            let style_rev = match cached.store.published_style_revision(&owner) {
                Ok(rev) => rev,
                Err(error) => {
                    if attempt == 0 {
                        continue;
                    }
                    return Err(format!("读取习得风格版本失败：{error}"));
                }
            };
            let local_style = cached
                .snapshot
                .as_ref()
                .filter(|snapshot| snapshot.owner == owner && snapshot.style.revision == style_rev)
                .map(|snapshot| (snapshot.style.clone(), snapshot.stable.clone()));
            let (style, stable) = if let Some(reuse) = local_style {
                segments.style_us = 0;
                reuse
            } else if let Some(shared) = lookup_shared_style(root, &owner, style_rev) {
                segments.style_us = 0;
                shared
            } else {
                let style_started = Instant::now();
                let style = match cached.store.published_style(&owner) {
                    Ok(style) => style,
                    Err(error) => {
                        if attempt == 0 {
                            continue;
                        }
                        return Err(format!("读取习得风格失败：{error}"));
                    }
                };
                segments.style_us = elapsed_us(style_started);
                let stable = stable_message(&PersonaCore::builtin_default(), &style);
                remember_stable(root, &owner, &style, &stable);
                (style, stable)
            };
            cached.snapshot = Some(CachedPersonaSnapshot {
                owner: owner.clone(),
                data_version,
                state: state.clone(),
                style: style.clone(),
                stable: stable.clone(),
            });
            (state, style, stable)
        };
        return_cached_store(cached);
        return Ok(LoadedPersonaSnapshot {
            owner,
            state: state.unwrap_or_else(|| PersonaState::baseline(now_ms)),
            style,
            stable,
            segments,
        });
    }
    Err("读取人格状态失败：重试耗尽".to_owned())
}

#[derive(Debug)]
struct StablePersonaFragment {
    content: String,
}

impl PromptFragment for StablePersonaFragment {
    fn metadata(&self) -> PromptFragmentMetadata {
        PromptFragmentMetadata::stable_system()
    }

    fn markers(&self) -> (&'static str, &'static str) {
        Self::type_markers()
    }

    fn type_markers() -> (&'static str, &'static str) {
        (
            SESSION_STABLE_SOUL_START_MARKER,
            SESSION_STABLE_SOUL_END_MARKER,
        )
    }

    fn body(&self) -> String {
        format!("\n{}\n", self.content)
    }
}
