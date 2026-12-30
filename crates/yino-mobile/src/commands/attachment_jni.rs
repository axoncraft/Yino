//! 附件打开、安装、PDF 阅读与系统下载导出的 Android JNI 调用适配层。

use std::path::Path;

#[cfg(target_os = "android")]
pub(super) fn call_native_open_default(
    path: &str,
    mime: &str,
    name: &str,
) -> Result<String, String> {
    use jni::objects::{JString, JValue};
    crate::android_tls::with_android_activity(|env, handles, activity| {
        let j_path = env.new_string(path)?;
        let j_mime = env.new_string(mime)?;
        let j_name = env.new_string(name)?;
        let res = env.call_static_method(
            &handles.native_platform_class,
            jni::jni_str!("openFileDefault"),
            jni::jni_sig!("(Landroid/content/Context;Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;)Ljava/lang/String;"),
            &[
                JValue::Object(activity),
                JValue::Object(j_path.as_ref()),
                JValue::Object(j_mime.as_ref()),
                JValue::Object(j_name.as_ref()),
            ],
        )?;
        let j_str = env.cast_local::<JString>(res.l()?)?;
        j_str.try_to_string(env)
    })
    .map(|opt| opt.unwrap_or_else(|| "failed".to_owned()))
}

#[cfg(not(target_os = "android"))]
pub(super) fn call_native_open_default(
    _path: &str,
    _mime: &str,
    _name: &str,
) -> Result<String, String> {
    Err("当前平台未启用移动端原生文件打开桥接".to_owned())
}

#[cfg(target_os = "android")]
pub(super) fn call_native_open_chooser(
    path: &str,
    mime: &str,
    name: &str,
) -> Result<String, String> {
    use jni::objects::{JString, JValue};
    crate::android_tls::with_android_activity(|env, handles, activity| {
        let j_path = env.new_string(path)?;
        let j_mime = env.new_string(mime)?;
        let j_name = env.new_string(name)?;
        let res = env.call_static_method(
            &handles.native_platform_class,
            jni::jni_str!("openFileChooser"),
            jni::jni_sig!("(Landroid/content/Context;Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;)Ljava/lang/String;"),
            &[
                JValue::Object(activity),
                JValue::Object(j_path.as_ref()),
                JValue::Object(j_mime.as_ref()),
                JValue::Object(j_name.as_ref()),
            ],
        )?;
        let j_str = env.cast_local::<JString>(res.l()?)?;
        j_str.try_to_string(env)
    })
    .map(|opt| opt.unwrap_or_else(|| "failed".to_owned()))
}

#[cfg(not(target_os = "android"))]
pub(super) fn call_native_open_chooser(
    _path: &str,
    _mime: &str,
    _name: &str,
) -> Result<String, String> {
    Err("当前平台未启用移动端原生应用选择器".to_owned())
}

#[cfg(target_os = "android")]
pub(super) fn call_native_install_apk(path: &str) -> Result<String, String> {
    use jni::objects::{JString, JValue};
    crate::android_tls::with_android_activity(|env, handles, activity| {
        let j_path = env.new_string(path)?;
        let res = env.call_static_method(
            &handles.native_platform_class,
            jni::jni_str!("installAttachmentApk"),
            jni::jni_sig!("(Landroid/content/Context;Ljava/lang/String;)Ljava/lang/String;"),
            &[JValue::Object(activity), JValue::Object(j_path.as_ref())],
        )?;
        let j_str = env.cast_local::<JString>(res.l()?)?;
        j_str.try_to_string(env)
    })
    .map(|opt| opt.unwrap_or_else(|| "failed".to_owned()))
}

#[cfg(not(target_os = "android"))]
pub(super) fn call_native_install_apk(_path: &str) -> Result<String, String> {
    Err("当前平台未启用移动端 APK 安装器".to_owned())
}

#[cfg(target_os = "android")]
pub(super) fn call_native_open_pdf(path: &str, title: &str) -> Result<bool, String> {
    use jni::objects::JValue;
    crate::android_tls::with_android_activity(|env, handles, activity| {
        let j_path = env.new_string(path)?;
        let j_title = env.new_string(title)?;
        let res = env.call_static_method(
            &handles.native_platform_class,
            jni::jni_str!("openPdfViewer"),
            jni::jni_sig!("(Landroid/content/Context;Ljava/lang/String;Ljava/lang/String;)Z"),
            &[
                JValue::Object(activity),
                JValue::Object(j_path.as_ref()),
                JValue::Object(j_title.as_ref()),
            ],
        )?;
        res.z()
    })
    .map(|opt| opt.unwrap_or(false))
}

#[cfg(not(target_os = "android"))]
pub(super) fn call_native_open_pdf(_path: &str, _title: &str) -> Result<bool, String> {
    Err("当前平台未启用移动端原生 PDF 阅读器".to_owned())
}

#[cfg(target_os = "android")]
pub(super) fn call_native_save_file_to_downloads(
    source_path: &Path,
    name: &str,
    mime: &str,
) -> Result<(), String> {
    use jni::objects::JValue;

    let source = source_path
        .to_str()
        .ok_or_else(|| "附件路径不是合法 UTF-8".to_owned())?;
    let saved = crate::android_tls::with_android_bridge(|env, handles| {
        let j_source = env.new_string(source)?;
        let j_name = env.new_string(name)?;
        let j_mime = env.new_string(mime)?;
        let res = env.call_static_method(
            &handles.native_ui_class,
            jni::jni_str!("saveFileToDownloads"),
            jni::jni_sig!(
                "(Landroid/content/Context;Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;)Z"
            ),
            &[
                JValue::Object(handles.app_context.as_ref()),
                JValue::Object(j_source.as_ref()),
                JValue::Object(j_name.as_ref()),
                JValue::Object(j_mime.as_ref()),
            ],
        )?;
        res.z()
    })?;
    if saved {
        Ok(())
    } else {
        Err("保存到系统下载目录失败".to_owned())
    }
}

#[cfg(not(target_os = "android"))]
pub(super) fn call_native_save_file_to_downloads(
    _source_path: &Path,
    _name: &str,
    _mime: &str,
) -> Result<(), String> {
    Err("当前平台未启用移动端原生下载桥接".to_owned())
}
