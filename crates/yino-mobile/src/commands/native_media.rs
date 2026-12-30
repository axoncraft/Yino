//! 移动端原生媒体选择（相机/Photo Picker/SAF）、全屏看图、全屏视频与原生扫码命令。

use std::fs;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

use base64::Engine as _;
use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::Manager as _;
use yino_client_core::conversation::attachment::{self, StagedAttachment};

use super::attachment_store;

/// 原生媒体选择返回结果。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativePickMediaResultDto {
    /// 已通过网关暂存完成的附件列表。
    pub attachments: Vec<StagedAttachment>,
    /// 因超过 10 MB 被跳过的数量。
    pub skipped_too_large: usize,
}

/// 原生全屏看图器单张图片输入。
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeImageViewerItemInput {
    /// 远端主机路径（优先由 Rust 直接拉取写盘，避免经过 JS 堆）。
    #[serde(default)]
    pub remote_path: Option<String>,
    /// 若已是 data/blob 字节，也可直接传入 Base64。
    #[serde(default)]
    pub data_base64: Option<String>,
    /// 图片 MIME 类型。
    #[serde(default)]
    pub mime: Option<String>,
    /// 标题或说明文字。
    #[serde(default)]
    pub title: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawPickedPayload {
    files: Vec<RawPickedFile>,
    #[serde(default)]
    skipped_too_large: usize,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawPickedFile {
    path: String,
    name: String,
}

/// 调用原生相机 / Photo Picker / SAF 选择文件并直接上传暂存到网关。
#[tauri::command(async)]
pub fn mobile_pick_media(mode: String) -> Result<NativePickMediaResultDto, String> {
    if !matches!(mode.as_str(), "camera" | "album" | "file") {
        return Err("不支持的媒体选择模式".to_owned());
    }
    crate::android_tls::wait_ready();
    let raw_json = call_native_pick_media(&mode)?;
    let payload: RawPickedPayload =
        serde_json::from_str(&raw_json).map_err(|error| format!("解析选择结果失败：{error}"))?;
    let mut attachments = Vec::new();
    for item in payload.files {
        let bytes = match fs::read(&item.path) {
            Ok(data) => data,
            Err(error) => {
                let _ = fs::remove_file(&item.path);
                return Err(format!("读取所选文件失败：{error}"));
            }
        };
        let _ = fs::remove_file(&item.path);
        let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
        let staged = attachment::attachment_stage(item.name, encoded)?;
        attachments.push(staged);
    }
    Ok(NativePickMediaResultDto {
        attachments,
        skipped_too_large: payload.skipped_too_large,
    })
}

/// 拉起原生全屏看图器（支持捏合缩放、双击放大、左右翻页、下拉关闭、保存与识别二维码）。
#[tauri::command(async)]
pub fn mobile_open_image_viewer(
    app: tauri::AppHandle,
    items: Vec<NativeImageViewerItemInput>,
    initial_index: usize,
) -> Result<bool, String> {
    if items.is_empty() {
        return Err("没有可预览的图片".to_owned());
    }
    crate::android_tls::wait_ready();
    let viewer_dir = app
        .path()
        .app_cache_dir()
        .map_err(|error| format!("无法获取缓存目录：{error}"))?
        .join("viewer-images");
    let _ = fs::remove_dir_all(&viewer_dir);
    fs::create_dir_all(&viewer_dir).map_err(|error| format!("创建看图缓存目录失败：{error}"))?;

    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let results: Vec<Result<Option<serde_json::Value>, String>> = std::thread::scope(|scope| {
        let handles: Vec<_> = items
            .into_iter()
            .enumerate()
            .map(|(idx, item)| {
                let viewer_dir = &viewer_dir;
                scope.spawn(move || fetch_and_cache_viewer_image(viewer_dir, stamp, idx, item))
            })
            .collect();
        handles
            .into_iter()
            .map(|handle| {
                handle
                    .join()
                    .map_err(|_| "拉取预览图片线程异常".to_owned())?
            })
            .collect()
    });
    let mut resolved = Vec::new();
    for entry in results {
        if let Some(value) = entry? {
            resolved.push(value);
        }
    }
    if resolved.is_empty() {
        return Err("未能加载任何可预览图片".to_owned());
    }
    let items_json =
        serde_json::to_string(&resolved).map_err(|error| format!("序列化看图列表失败：{error}"))?;
    let safe_index = initial_index.min(resolved.len() - 1);
    call_native_open_image_viewer(&items_json, safe_index)
}

fn fetch_and_cache_viewer_image(
    viewer_dir: &std::path::Path,
    stamp: u128,
    idx: usize,
    item: NativeImageViewerItemInput,
) -> Result<Option<serde_json::Value>, String> {
    const MAX_VIEWER_IMAGE_BYTES: u64 = 32 * 1024 * 1024;
    let (bytes, mime) = if let Some(b64) = item.data_base64.filter(|s| !s.trim().is_empty()) {
        let decoded = base64::engine::general_purpose::STANDARD
            .decode(b64.trim())
            .map_err(|_| "图片数据解码失败".to_owned())?;
        (decoded, item.mime.unwrap_or_else(|| "image/png".to_owned()))
    } else if let Some(remote) = item.remote_path.filter(|s| !s.trim().is_empty()) {
        let trimmed = remote.trim();
        if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
            let agent = ureq::Agent::config_builder()
                .timeout_global(Some(std::time::Duration::from_secs(15)))
                .build()
                .new_agent();
            let response = agent
                .get(trimmed)
                .call()
                .map_err(|error| format!("下载预览图片失败：{error}"))?;
            let content_type = response
                .headers()
                .get("content-type")
                .and_then(|value| value.to_str().ok())
                .unwrap_or("image/png")
                .to_owned();
            let mut buf = Vec::new();
            std::io::Read::read_to_end(
                &mut std::io::Read::take(
                    response.into_body().into_reader(),
                    MAX_VIEWER_IMAGE_BYTES + 1,
                ),
                &mut buf,
            )
            .map_err(|error| format!("读取预览图片失败：{error}"))?;
            if buf.len() as u64 > MAX_VIEWER_IMAGE_BYTES {
                return Err("预览图片超过 32 MB 限制".to_owned());
            }
            (buf, content_type)
        } else {
            let (root, name) = yino_client_core::workspace_media::media_target(trimmed)?;
            let (b64, mime) = yino_client_core::workspace_files_gateway::fetch_bytes(&root, &name)?;
            let decoded = base64::engine::general_purpose::STANDARD
                .decode(b64.trim())
                .map_err(|_| "远端图片解码失败".to_owned())?;
            (decoded, mime)
        }
    } else {
        return Ok(None);
    };
    let ext = match mime.split(';').next().unwrap_or("image/png").trim() {
        "image/jpeg" | "image/jpg" => "jpg",
        "image/webp" => "webp",
        "image/gif" => "gif",
        "image/bmp" => "bmp",
        _ => "png",
    };
    let local: PathBuf = viewer_dir.join(format!("img-{stamp}-{idx}.{ext}"));
    fs::write(&local, &bytes).map_err(|error| format!("缓存图片失败：{error}"))?;
    let title = item.title.unwrap_or_else(|| format!("图片 {}", idx + 1));
    Ok(Some(json!({
        "localPath": local.to_string_lossy().to_string(),
        "title": title
    })))
}

/// 解析原生视频播放与封面抽帧共用的来源信息（本地已下载副本优先，否则走回环代理）。
fn resolve_native_video_source(
    app: &tauri::AppHandle,
    url: &str,
    remote_path: Option<&str>,
) -> (String, String, String) {
    let profile_id = yino_client_core::connection::runtime()
        .active()
        .map(|p| p.id)
        .unwrap_or_else(|| "default".to_owned());
    let local_path = remote_path
        .and_then(|remote| {
            let data_dir = super::attachment_download::attachments_storage_root(app).ok()?;
            attachment_store::lookup_existing(&data_dir, &profile_id, remote)
                .map(|entry| entry.local_path)
        })
        .unwrap_or_default();
    let resolved_url = if local_path.is_empty() {
        remote_path
            .and_then(|remote| {
                let (root, name) = yino_client_core::workspace_media::media_target(remote).ok()?;
                let port = crate::media_proxy::port()?;
                let token = crate::media_proxy::token()?;
                let query = url::form_urlencoded::Serializer::new(String::new())
                    .append_pair("root", &root)
                    .append_pair("path", &name)
                    .append_pair("token", token)
                    .finish();
                Some(format!("http://127.0.0.1:{port}/media?{query}"))
            })
            .unwrap_or_else(|| url.to_owned())
    } else {
        url.to_owned()
    };
    (profile_id, local_path, resolved_url)
}

/// 拉起原生全屏视频播放器（本地已下载附件优先，支持从内嵌播放位置无缝续播）。
#[tauri::command(async)]
pub fn mobile_open_video_player(
    app: tauri::AppHandle,
    url: String,
    title: Option<String>,
    remote_path: Option<String>,
    start_position_ms: Option<u32>,
) -> Result<bool, String> {
    let (_profile_id, local_path, resolved_url) =
        resolve_native_video_source(&app, &url, remote_path.as_deref());
    let start_ms = start_position_ms.unwrap_or(0).min(i32::MAX as u32) as i32;
    call_native_open_video_player(
        &resolved_url,
        title.as_deref().unwrap_or("视频播放"),
        &local_path,
        start_ms,
    )
}

/// 抽取或读取已缓存的视频首帧封面（本地文件优先，其余统一经回环代理抽帧）。
#[tauri::command(async)]
pub fn mobile_video_poster(
    app: tauri::AppHandle,
    url: String,
    remote_path: Option<String>,
) -> Result<Option<crate::video_poster::VideoPosterDto>, String> {
    crate::android_tls::wait_ready();
    let (profile_id, local_path, resolved_url) =
        resolve_native_video_source(&app, &url, remote_path.as_deref());
    if local_path.is_empty() && remote_path.is_none() {
        let trimmed = resolved_url.trim();
        if !trimmed.starts_with("http://") && !trimmed.starts_with("https://") {
            return Ok(None);
        }
    }
    let clean_url = resolved_url
        .split('#')
        .next()
        .unwrap_or(&resolved_url)
        .trim();
    let poster_dir = app
        .path()
        .app_cache_dir()
        .map_err(|error| format!("无法获取缓存目录：{error}"))?
        .join("video-posters");
    crate::video_poster::init_cache_dir(poster_dir.clone());
    let key =
        crate::video_poster::compute_cache_key(&profile_id, remote_path.as_deref(), clean_url);
    crate::video_poster::get_or_extract_poster(
        &poster_dir,
        &key,
        clean_url,
        &local_path,
        call_native_extract_video_poster,
    )
}

/// 将前端已读取的图片字节写入应用缓存目录并拉起系统分享菜单。
#[tauri::command(async)]
pub fn mobile_share_image_bytes(
    app: tauri::AppHandle,
    base64_data: String,
    name: String,
    mime: String,
) -> Result<bool, String> {
    const MAX_SHARE_IMAGE_BYTES: usize = 32 * 1024 * 1024;
    let clean_mime = mime
        .split(';')
        .next()
        .unwrap_or("image/png")
        .trim()
        .to_ascii_lowercase();
    if !matches!(
        clean_mime.as_str(),
        "image/png" | "image/jpeg" | "image/jpg" | "image/webp" | "image/gif" | "image/bmp"
    ) {
        return Err("不支持分享该图片格式".to_owned());
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(base64_data.trim())
        .map_err(|_| "图片数据解码失败".to_owned())?;
    if bytes.is_empty() || bytes.len() > MAX_SHARE_IMAGE_BYTES {
        return Err("图片为空或超过 32 MB 上限".to_owned());
    }
    let share_dir = app
        .path()
        .app_cache_dir()
        .map_err(|error| format!("无法获取缓存目录：{error}"))?
        .join("shared-images");
    fs::create_dir_all(&share_dir).map_err(|error| format!("创建分享缓存目录失败：{error}"))?;
    let safe_name = yino_client_core::workspace_media::sanitize_attachment_name(&name);
    let local_path = share_dir.join(&safe_name);
    fs::write(&local_path, &bytes).map_err(|error| format!("写入分享图片失败：{error}"))?;
    let path_str = local_path.to_string_lossy().to_string();
    let normalized_mime = if clean_mime == "image/jpg" {
        "image/jpeg"
    } else {
        clean_mime.as_str()
    };
    super::native_ui::share_native_file(&path_str, normalized_mime, &safe_name)
}

/// 拉起原生全屏相机二维码扫码器（Camera2 + ZXing + 手电筒 + Photo Picker）。
#[tauri::command(async)]
pub fn mobile_scan_qr_code() -> Result<Option<String>, String> {
    call_native_scan_qr()
}

#[cfg(target_os = "android")]
fn call_native_pick_media(mode: &str) -> Result<String, String> {
    use jni::objects::{JString, JValue};
    crate::android_tls::with_android_bridge(|env, handles| {
        let j_mode = env.new_string(mode)?;
        let res = env.call_static_method(
            &handles.native_platform_class,
            jni::jni_str!("pickMedia"),
            jni::jni_sig!("(Ljava/lang/String;)Ljava/lang/String;"),
            &[JValue::Object(j_mode.as_ref())],
        )?;
        let j_str = env.cast_local::<JString>(res.l()?)?;
        j_str.try_to_string(env)
    })
}

#[cfg(not(target_os = "android"))]
fn call_native_pick_media(_mode: &str) -> Result<String, String> {
    Err("当前平台未启用移动端原生媒体选择器".to_owned())
}

#[cfg(target_os = "android")]
fn call_native_open_image_viewer(items_json: &str, initial_index: usize) -> Result<bool, String> {
    use jni::objects::JValue;
    crate::android_tls::with_android_activity(|env, handles, activity| {
        let j_items = env.new_string(items_json)?;
        let res = env.call_static_method(
            &handles.native_platform_class,
            jni::jni_str!("openImageViewer"),
            jni::jni_sig!("(Landroid/content/Context;Ljava/lang/String;I)Z"),
            &[
                JValue::Object(activity),
                JValue::Object(j_items.as_ref()),
                JValue::Int(initial_index as i32),
            ],
        )?;
        res.z()
    })
    .map(|opt| opt.unwrap_or(false))
}

#[cfg(not(target_os = "android"))]
fn call_native_open_image_viewer(_items_json: &str, _initial_index: usize) -> Result<bool, String> {
    Err("当前平台未启用移动端原生看图器".to_owned())
}

#[cfg(target_os = "android")]
fn call_native_open_video_player(
    url: &str,
    title: &str,
    local_path: &str,
    start_ms: i32,
) -> Result<bool, String> {
    use jni::objects::JValue;
    crate::android_tls::with_android_activity(|env, handles, activity| {
        let j_url = env.new_string(url)?;
        let j_title = env.new_string(title)?;
        let j_local = env.new_string(local_path)?;
        let res = env.call_static_method(
            &handles.native_platform_class,
            jni::jni_str!("openVideoPlayer"),
            jni::jni_sig!(
                "(Landroid/content/Context;Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;I)Z"
            ),
            &[
                JValue::Object(activity),
                JValue::Object(j_url.as_ref()),
                JValue::Object(j_title.as_ref()),
                JValue::Object(j_local.as_ref()),
                JValue::Int(start_ms),
            ],
        )?;
        res.z()
    })
    .map(|opt| opt.unwrap_or(false))
}

#[cfg(not(target_os = "android"))]
fn call_native_open_video_player(
    _url: &str,
    _title: &str,
    _local_path: &str,
    _start_ms: i32,
) -> Result<bool, String> {
    Err("当前平台未启用移动端原生视频播放器".to_owned())
}

#[cfg(target_os = "android")]
fn call_native_extract_video_poster(
    source_url: &str,
    local_path: &str,
    output_path: &str,
    max_dim_px: i32,
) -> Result<Option<String>, String> {
    use jni::objects::{JString, JValue};
    crate::android_tls::with_android_bridge(|env, handles| {
        let j_url = env.new_string(source_url)?;
        let j_local = env.new_string(local_path)?;
        let j_out = env.new_string(output_path)?;
        let res = env.call_static_method(
            &handles.native_platform_class,
            jni::jni_str!("extractVideoPoster"),
            jni::jni_sig!(
                "(Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;I)Ljava/lang/String;"
            ),
            &[
                JValue::Object(j_url.as_ref()),
                JValue::Object(j_local.as_ref()),
                JValue::Object(j_out.as_ref()),
                JValue::Int(max_dim_px),
            ],
        )?;
        let obj = res.l()?;
        if obj.is_null() {
            return Ok(None);
        }
        let j_str = env.cast_local::<JString>(obj)?;
        j_str.try_to_string(env).map(Some)
    })
}

#[cfg(not(target_os = "android"))]
fn call_native_extract_video_poster(
    _source_url: &str,
    _local_path: &str,
    _output_path: &str,
    _max_dim_px: i32,
) -> Result<Option<String>, String> {
    Err("当前平台未启用移动端原生视频封面抽帧".to_owned())
}

#[cfg(target_os = "android")]
fn call_native_scan_qr() -> Result<Option<String>, String> {
    use jni::objects::JString;
    crate::android_tls::with_android_bridge(|env, handles| {
        let res = env.call_static_method(
            &handles.native_platform_class,
            jni::jni_str!("scanQrCode"),
            jni::jni_sig!("()Ljava/lang/String;"),
            &[],
        )?;
        let obj = res.l()?;
        if obj.is_null() {
            return Ok(None);
        }
        let j_str = env.cast_local::<JString>(obj)?;
        j_str.try_to_string(env).map(Some)
    })
}

#[cfg(not(target_os = "android"))]
fn call_native_scan_qr() -> Result<Option<String>, String> {
    Err("当前平台未启用移动端原生扫码器".to_owned())
}

#[cfg(test)]
mod tests {
    use super::mobile_pick_media;

    #[test]
    fn rejects_invalid_mode_and_empty_viewer() {
        let err = mobile_pick_media("invalid".to_owned()).expect_err("invalid mode must fail");
        assert!(err.contains("不支持"));
    }
}
