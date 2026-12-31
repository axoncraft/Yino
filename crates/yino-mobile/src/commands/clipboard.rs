//! 移动端原生系统剪贴板读写与图片感知命令。
//!
//! Android 经 JNI 调用 `YinoNativeUi` / `YinoClipboard` 读写系统 `ClipboardManager`；
//! 非 Android 目标由前端回退到浏览器剪贴板能力，不引入桌面剪贴板依赖。

use serde::{Deserialize, Serialize};
use yino_client_core::conversation::attachment::StagedAttachment;

/// 剪贴板轻量摘要：与桌面端保持完全一致的 camelCase 契约。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardSummary {
    /// 内容类型：`empty` / `text` / `image`。
    pub kind: String,
    /// 内容指纹（SHA-256 前 16 位十六进制）。
    pub fingerprint: String,
    /// 单行文本预览（仅 `text` 类型有值）。
    pub preview: String,
    /// 保留换行的采样文本（前 2048 字符）。
    pub sample: String,
    /// 文本行数。
    pub line_count: usize,
    /// 文本字符数。
    pub char_count: usize,
    /// 图片像素宽（仅 `image` 类型有值）。
    pub width: Option<u32>,
    /// 图片像素高（仅 `image` 类型有值）。
    pub height: Option<u32>,
    /// 轻量图片缩略图 data URL（仅 `image` 类型有值）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thumbnail_data_url: Option<String>,
}

/// 将纯文本写入系统剪贴板。
///
/// # Errors
///
/// 当原生剪贴板服务不可用或写入失败时返回中文错误说明。
#[cfg(target_os = "android")]
#[tauri::command(async)]
pub fn clipboard_write_text(text: String) -> Result<(), String> {
    use jni::objects::JValue;

    let written = crate::android_tls::with_android_bridge(|env, handles| {
        let j_text = env.new_string(&text)?;
        let res = env.call_static_method(
            &handles.native_ui_class,
            jni::jni_str!("writeClipboardText"),
            jni::jni_sig!("(Landroid/content/Context;Ljava/lang/String;)Z"),
            &[
                JValue::Object(handles.app_context.as_ref()),
                JValue::Object(j_text.as_ref()),
            ],
        )?;
        res.z()
    })?;
    if written {
        Ok(())
    } else {
        Err("写入系统剪贴板失败".to_owned())
    }
}

/// 将纯文本写入系统剪贴板（非 Android 宿主占位）。
///
/// # Errors
///
/// 当前平台未启用移动端原生剪贴板桥接时返回中文错误说明。
#[cfg(not(target_os = "android"))]
#[tauri::command(async)]
pub fn clipboard_write_text(_text: String) -> Result<(), String> {
    Err("当前平台未启用移动端原生剪贴板桥接".to_owned())
}

/// 从系统剪贴板读取纯文本；剪贴板为空时返回空串。
///
/// # Errors
///
/// 当原生剪贴板服务不可用或读取失败时返回中文错误说明。
#[cfg(target_os = "android")]
#[tauri::command(async)]
pub fn clipboard_read_text() -> Result<String, String> {
    use jni::objects::{JString, JValue};

    let read = crate::android_tls::with_android_bridge(|env, handles| {
        let value = env.call_static_method(
            &handles.native_ui_class,
            jni::jni_str!("readClipboardText"),
            jni::jni_sig!("(Landroid/content/Context;)Ljava/lang/String;"),
            &[JValue::Object(handles.app_context.as_ref())],
        )?;
        let obj = value.l()?;
        if obj.is_null() {
            return Ok(None);
        }
        let j_str = env.cast_local::<JString>(obj)?;
        j_str.try_to_string(env).map(Some)
    })?;
    read.ok_or_else(|| "读取系统剪贴板失败".to_owned())
}

/// 从系统剪贴板读取纯文本（非 Android 宿主占位）。
///
/// # Errors
///
/// 当前平台未启用移动端原生剪贴板桥接时返回中文错误说明。
#[cfg(not(target_os = "android"))]
#[tauri::command(async)]
pub fn clipboard_read_text() -> Result<String, String> {
    Err("当前平台未启用移动端原生剪贴板桥接".to_owned())
}

/// 检查剪贴板文本或图片摘要（Android 原生桥接）。
///
/// # Errors
///
/// 当原生剪贴板服务不可用或返回 JSON 无法解析时返回中文错误说明。
#[cfg(target_os = "android")]
#[tauri::command(async)]
pub fn clipboard_inspect_summary() -> Result<ClipboardSummary, String> {
    use jni::objects::{JString, JValue};

    let raw = crate::android_tls::with_android_bridge(|env, handles| {
        let value = env.call_static_method(
            &handles.native_ui_class,
            jni::jni_str!("inspectClipboardSummaryJson"),
            jni::jni_sig!("(Landroid/content/Context;)Ljava/lang/String;"),
            &[JValue::Object(handles.app_context.as_ref())],
        )?;
        let obj = value.l()?;
        if obj.is_null() {
            return Ok(None);
        }
        let j_str = env.cast_local::<JString>(obj)?;
        j_str.try_to_string(env).map(Some)
    })?
    .ok_or_else(|| "检查系统剪贴板失败".to_owned())?;
    serde_json::from_str(&raw).map_err(|error| format!("解析剪贴板摘要失败：{error}"))
}

/// 检查剪贴板摘要（非 Android 宿主占位）。
///
/// # Errors
///
/// 当前平台未启用移动端原生剪贴板桥接时返回中文错误说明。
#[cfg(not(target_os = "android"))]
#[tauri::command(async)]
pub fn clipboard_inspect_summary() -> Result<ClipboardSummary, String> {
    Err("当前平台未启用移动端原生剪贴板桥接".to_owned())
}

/// 将系统剪贴板图片暂存为附件（Android 原生桥接）。
///
/// # Errors
///
/// 当剪贴板无图片、读取失败或上传暂存失败时返回中文错误说明。
#[cfg(target_os = "android")]
#[tauri::command(async)]
pub fn clipboard_stage_image() -> Result<StagedAttachment, String> {
    use base64::Engine as _;
    use jni::objects::{JString, JValue};
    use yino_client_core::conversation::attachment;

    #[derive(Deserialize)]
    struct StageResult {
        path: Option<String>,
        name: Option<String>,
        error: Option<String>,
    }

    let raw = crate::android_tls::with_android_bridge(|env, handles| {
        let value = env.call_static_method(
            &handles.native_ui_class,
            jni::jni_str!("stageClipboardImageJson"),
            jni::jni_sig!("(Landroid/content/Context;)Ljava/lang/String;"),
            &[JValue::Object(handles.app_context.as_ref())],
        )?;
        let obj = value.l()?;
        if obj.is_null() {
            return Ok(None);
        }
        let j_str = env.cast_local::<JString>(obj)?;
        j_str.try_to_string(env).map(Some)
    })?
    .ok_or_else(|| "暂存剪贴板图片失败".to_owned())?;

    let parsed: StageResult =
        serde_json::from_str(&raw).map_err(|error| format!("解析剪贴板图片结果失败：{error}"))?;
    if let Some(error) = parsed.error {
        return Err(error);
    }
    let path = parsed
        .path
        .ok_or_else(|| "剪贴板图片临时路径缺失".to_owned())?;
    let name = parsed.name.unwrap_or_else(|| "clipboard.png".to_owned());
    let bytes = std::fs::read(&path);
    let _ = std::fs::remove_file(&path);
    let data = bytes.map_err(|error| format!("读取剪贴板图片失败：{error}"))?;
    let encoded = base64::engine::general_purpose::STANDARD.encode(data);
    attachment::attachment_stage(name, encoded)
}

/// 将系统剪贴板图片暂存为附件（非 Android 宿主占位）。
///
/// # Errors
///
/// 当前平台未启用移动端原生剪贴板桥接时返回中文错误说明。
#[cfg(not(target_os = "android"))]
#[tauri::command(async)]
pub fn clipboard_stage_image() -> Result<StagedAttachment, String> {
    Err("当前平台未启用移动端原生剪贴板桥接".to_owned())
}

#[cfg(test)]
mod tests {
    use super::{
        ClipboardSummary, clipboard_inspect_summary, clipboard_read_text, clipboard_stage_image,
        clipboard_write_text,
    };

    #[cfg(not(target_os = "android"))]
    #[test]
    fn non_android_clipboard_commands_return_readable_chinese_error() {
        let write_err = clipboard_write_text("hello".to_owned())
            .expect_err("non-android write should report unsupported bridge");
        assert!(write_err.contains("移动端原生剪贴板桥接"));

        let read_err =
            clipboard_read_text().expect_err("non-android read should report unsupported bridge");
        assert!(read_err.contains("移动端原生剪贴板桥接"));

        let inspect_err = clipboard_inspect_summary()
            .expect_err("non-android inspect should report unsupported bridge");
        assert!(inspect_err.contains("移动端原生剪贴板桥接"));

        let stage_err = clipboard_stage_image()
            .expect_err("non-android stage should report unsupported bridge");
        assert!(stage_err.contains("移动端原生剪贴板桥接"));
    }

    #[test]
    fn clipboard_summary_round_trips_camelcase_json() {
        let sample = ClipboardSummary {
            kind: "image".to_owned(),
            fingerprint: "0123456789abcdef".to_owned(),
            preview: "图片 100×200".to_owned(),
            sample: String::new(),
            line_count: 0,
            char_count: 0,
            width: Some(100),
            height: Some(200),
            thumbnail_data_url: Some("data:image/jpeg;base64,AA==".to_owned()),
        };
        let json = serde_json::to_string(&sample).expect("serialize");
        assert!(json.contains("thumbnailDataUrl"));
        let decoded: ClipboardSummary = serde_json::from_str(&json).expect("deserialize");
        assert_eq!(decoded, sample);
    }
}
