//! 移动端共用原生 UI 桥接命令（操作单、确认弹窗、Toast、系统分享、屏幕常亮）。

use serde::{Deserialize, Serialize};

/// 原生底部操作单条目。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeActionSheetItem {
    /// 条目唯一标识（选中时原样返回）。
    pub id: String,
    /// 主标题。
    pub label: String,
    /// 可选副标题。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub subtitle: Option<String>,
    /// 可选分组标题。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub section: Option<String>,
    /// 是否显示选中对勾。
    #[serde(default)]
    pub selected: bool,
    /// 是否显示右侧箭头。
    #[serde(default)]
    pub chevron: bool,
    /// 是否危险操作（红色警示）。
    #[serde(default)]
    pub danger: bool,
    /// 是否禁用。
    #[serde(default)]
    pub disabled: bool,
    /// 宫格布局下的图标语义键（如 `install` / `read` / `preview` / `open_external` / `share` / `download` / `refresh` / `trash`）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    /// 宫格卡片右上角的短角标文案（如运行中数量）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub badge: Option<String>,
}

/// 原生底部操作单配置。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeActionSheetSpec {
    /// 操作单标题。
    pub title: String,
    /// 可选副标题。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub subtitle: Option<String>,
    /// 取消按钮文案。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cancel_label: Option<String>,
    /// 布局形态：`list`（默认列表）或 `grid`（4 列圆角卡片宫格）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub layout: Option<String>,
    /// 宫格头部左侧的短类型角标（如 `APK`、`PDF`）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub badge: Option<String>,
    /// 操作条目。
    pub items: Vec<NativeActionSheetItem>,
}

/// 原生确认弹窗配置。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeConfirmDialogSpec {
    /// 弹窗标题。
    pub title: String,
    /// 说明正文。
    pub message: String,
    /// 确认按钮文案。
    pub confirm_label: String,
    /// 取消按钮文案。
    #[serde(default)]
    pub cancel_label: Option<String>,
    /// 是否危险确认（红色按钮）。
    #[serde(default)]
    pub danger: bool,
}

/// 原生输入弹窗配置。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeInputDialogSpec {
    /// 弹窗标题。
    pub title: String,
    /// 可选说明正文。
    #[serde(default)]
    pub message: Option<String>,
    /// 初始文本。
    #[serde(default)]
    pub initial_value: Option<String>,
    /// 占位提示。
    #[serde(default)]
    pub placeholder: Option<String>,
    /// 确认按钮文案。
    #[serde(default)]
    pub confirm_label: Option<String>,
    /// 取消按钮文案。
    #[serde(default)]
    pub cancel_label: Option<String>,
    /// 最大字符数（0 或省略表示不限制）。
    #[serde(default)]
    pub max_length: u32,
}

/// 弹出原生 Material 3 输入弹窗。
#[tauri::command(async)]
pub fn mobile_show_input_dialog(spec: NativeInputDialogSpec) -> Result<Option<String>, String> {
    let json =
        serde_json::to_string(&spec).map_err(|error| format!("序列化输入弹窗配置失败：{error}"))?;
    #[cfg(target_os = "android")]
    {
        use jni::objects::{JString, JValue};
        crate::android_tls::with_android_activity(|env, handles, activity| {
            let j_spec = env.new_string(&json)?;
            let res = env.call_static_method(
                &handles.native_platform_class,
                jni::jni_str!("showInputDialog"),
                jni::jni_sig!("(Landroid/content/Context;Ljava/lang/String;)Ljava/lang/String;"),
                &[JValue::Object(activity), JValue::Object(j_spec.as_ref())],
            )?;
            let obj = res.l()?;
            if obj.is_null() {
                return Ok(None);
            }
            let j_str = env.cast_local::<JString>(obj)?;
            j_str.try_to_string(env).map(Some)
        })
        .map(Option::flatten)
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = json;
        Err("当前平台未启用移动端原生输入弹窗".to_owned())
    }
}

/// 弹出原生 Material 3 Snackbar 轻提示。
#[tauri::command(async)]
pub fn mobile_show_snackbar(message: String, action_label: Option<String>) -> Result<bool, String> {
    #[cfg(target_os = "android")]
    {
        use jni::objects::JValue;
        crate::android_tls::with_android_activity(|env, handles, activity| {
            let j_message = env.new_string(&message)?;
            let j_action = env.new_string(action_label.as_deref().unwrap_or(""))?;
            let res = env.call_static_method(
                &handles.native_platform_class,
                jni::jni_str!("showSnackbar"),
                jni::jni_sig!("(Landroid/content/Context;Ljava/lang/String;Ljava/lang/String;)Z"),
                &[
                    JValue::Object(activity),
                    JValue::Object(j_message.as_ref()),
                    JValue::Object(j_action.as_ref()),
                ],
            )?;
            res.z()
        })
        .map(|opt| opt.unwrap_or(false))
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (message, action_label);
        Err("当前平台未启用移动端原生 Snackbar 提示".to_owned())
    }
}

/// 弹出 Android 原生 Material 3 底部操作单并返回选中项 id。
pub fn show_native_action_sheet(spec_json: &str) -> Result<Option<String>, String> {
    #[cfg(target_os = "android")]
    {
        use jni::objects::{JString, JValue};
        crate::android_tls::with_android_activity(|env, handles, activity| {
            let j_spec = env.new_string(spec_json)?;
            let res = env.call_static_method(
                &handles.native_platform_class,
                jni::jni_str!("showActionSheet"),
                jni::jni_sig!("(Landroid/content/Context;Ljava/lang/String;)Ljava/lang/String;"),
                &[JValue::Object(activity), JValue::Object(j_spec.as_ref())],
            )?;
            let obj = res.l()?;
            if obj.is_null() {
                return Ok(None);
            }
            let j_str = env.cast_local::<JString>(obj)?;
            j_str.try_to_string(env).map(Some)
        })
        .map(Option::flatten)
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = spec_json;
        Err("当前平台未启用移动端原生操作单".to_owned())
    }
}

/// 弹出原生 Material 3 底部操作单。
#[tauri::command(async)]
pub fn mobile_show_action_sheet(spec: NativeActionSheetSpec) -> Result<Option<String>, String> {
    let json =
        serde_json::to_string(&spec).map_err(|error| format!("序列化操作单配置失败：{error}"))?;
    show_native_action_sheet(&json)
}

/// 弹出原生 Material 3 确认弹窗。
#[tauri::command(async)]
pub fn mobile_show_confirm_dialog(spec: NativeConfirmDialogSpec) -> Result<bool, String> {
    let json =
        serde_json::to_string(&spec).map_err(|error| format!("序列化确认弹窗配置失败：{error}"))?;
    #[cfg(target_os = "android")]
    {
        use jni::objects::JValue;
        crate::android_tls::with_android_activity(|env, handles, activity| {
            let j_spec = env.new_string(&json)?;
            let res = env.call_static_method(
                &handles.native_platform_class,
                jni::jni_str!("showConfirmDialog"),
                jni::jni_sig!("(Landroid/content/Context;Ljava/lang/String;)Z"),
                &[JValue::Object(activity), JValue::Object(j_spec.as_ref())],
            )?;
            res.z()
        })
        .map(|opt| opt.unwrap_or(false))
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = json;
        Err("当前平台未启用移动端原生确认弹窗".to_owned())
    }
}

/// 显示系统原生轻提示 Toast。
pub fn show_native_toast(message: &str) {
    #[cfg(target_os = "android")]
    {
        use jni::objects::JValue;
        let _ = crate::android_tls::with_android_bridge(|env, handles| {
            let j_message = env.new_string(message)?;
            let res = env.call_static_method(
                &handles.native_ui_class,
                jni::jni_str!("showToast"),
                jni::jni_sig!("(Landroid/content/Context;Ljava/lang/String;)V"),
                &[
                    JValue::Object(handles.app_context.as_ref()),
                    JValue::Object(j_message.as_ref()),
                ],
            )?;
            res.v()
        });
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = message;
    }
}

/// IPC：显示系统原生轻提示 Toast。
#[tauri::command(async)]
pub fn mobile_show_toast(message: String) {
    show_native_toast(&message);
}

/// 分享本地文件到系统 Share Sheet。
pub fn share_native_file(path: &str, mime: &str, name: &str) -> Result<bool, String> {
    #[cfg(target_os = "android")]
    {
        use jni::objects::JValue;
        crate::android_tls::with_android_activity(|env, handles, activity| {
            let j_path = env.new_string(path)?;
            let j_mime = env.new_string(mime)?;
            let j_name = env.new_string(name)?;
            let res = env.call_static_method(
                &handles.native_platform_class,
                jni::jni_str!("shareFile"),
                jni::jni_sig!("(Landroid/content/Context;Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;)Z"),
                &[
                    JValue::Object(activity),
                    JValue::Object(j_path.as_ref()),
                    JValue::Object(j_mime.as_ref()),
                    JValue::Object(j_name.as_ref()),
                ],
            )?;
            res.z()
        })
        .map(|opt| opt.unwrap_or(false))
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (path, mime, name);
        Err("当前平台未启用移动端原生文件分享".to_owned())
    }
}

/// IPC：分享本地文件到系统 Share Sheet。
#[tauri::command(async)]
pub fn mobile_share_file(
    path: String,
    mime: Option<String>,
    name: Option<String>,
) -> Result<bool, String> {
    share_native_file(
        &path,
        mime.as_deref().unwrap_or("application/octet-stream"),
        name.as_deref().unwrap_or(""),
    )
}

/// IPC：分享文本到系统 Share Sheet。
#[tauri::command(async)]
pub fn mobile_share_text(text: String, title: Option<String>) -> Result<bool, String> {
    #[cfg(target_os = "android")]
    {
        use jni::objects::JValue;
        crate::android_tls::with_android_activity(|env, handles, activity| {
            let j_text = env.new_string(&text)?;
            let j_title = env.new_string(title.as_deref().unwrap_or(""))?;
            let res = env.call_static_method(
                &handles.native_platform_class,
                jni::jni_str!("shareText"),
                jni::jni_sig!("(Landroid/content/Context;Ljava/lang/String;Ljava/lang/String;)Z"),
                &[
                    JValue::Object(activity),
                    JValue::Object(j_text.as_ref()),
                    JValue::Object(j_title.as_ref()),
                ],
            )?;
            res.z()
        })
        .map(|opt| opt.unwrap_or(false))
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (text, title);
        Err("当前平台未启用移动端原生文本分享".to_owned())
    }
}

/// IPC：设置当前窗口屏幕常亮（原生 FLAG_KEEP_SCREEN_ON）。
#[tauri::command(async)]
pub fn mobile_set_keep_screen_on(enabled: bool) -> Result<bool, String> {
    #[cfg(target_os = "android")]
    {
        use jni::objects::JValue;
        crate::android_tls::with_android_activity(|env, handles, activity| {
            let res = env.call_static_method(
                &handles.native_platform_class,
                jni::jni_str!("setKeepScreenOn"),
                jni::jni_sig!("(Landroid/content/Context;Z)Z"),
                &[JValue::Object(activity), JValue::Bool(enabled)],
            )?;
            res.z()
        })
        .map(|opt| opt.unwrap_or(false))
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = enabled;
        Ok(false)
    }
}

/// Android 下打开 HTTP(S) 网页优先走 Chrome Custom Tabs。
#[cfg(target_os = "android")]
pub fn open_web_custom_tab(url: &str, dark: bool) -> Result<bool, String> {
    use jni::objects::JValue;
    crate::android_tls::with_android_activity(|env, handles, activity| {
        let j_url = env.new_string(url)?;
        let res = env.call_static_method(
            &handles.native_platform_class,
            jni::jni_str!("openWebUrlCustomTab"),
            jni::jni_sig!("(Landroid/content/Context;Ljava/lang/String;Z)Z"),
            &[
                JValue::Object(activity),
                JValue::Object(j_url.as_ref()),
                JValue::Bool(dark),
            ],
        )?;
        res.z()
    })
    .map(|opt| opt.unwrap_or(false))
}

/// Android 下打开白名单外部协议链接。
#[cfg(target_os = "android")]
pub fn open_external_scheme(url: &str) -> Result<bool, String> {
    use jni::objects::JValue;
    crate::android_tls::with_android_activity(|env, handles, activity| {
        let j_url = env.new_string(url)?;
        let res = env.call_static_method(
            &handles.native_platform_class,
            jni::jni_str!("openExternalScheme"),
            jni::jni_sig!("(Landroid/content/Context;Ljava/lang/String;)Z"),
            &[JValue::Object(activity), JValue::Object(j_url.as_ref())],
        )?;
        res.z()
    })
    .map(|opt| opt.unwrap_or(false))
}
