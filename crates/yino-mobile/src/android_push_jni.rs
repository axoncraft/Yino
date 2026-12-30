//! Android Kotlin 后台保活引擎与 Rust 之间的 JNI 导出接口。
//!
//! 本模块仅在 `target_os = "android"` 下编译，为 `com.yino.mobile.YinoPushNativeBridge`
//! 提供无 WebView 冷启初始化、前后台状态同步、网络变化通知与 `WorkManager` 补偿入口。

use jni::EnvUnowned;
use jni::objects::{JClass, JObject, JString};
use jni::sys::{jboolean, jstring};

use crate::{android_tls, background_push, notifications};

/// 从 `YinoApplication`、`YinoPushService` 或 `YinoPushWorker` 完成无 WebView 冷启初始化。
#[unsafe(no_mangle)]
pub extern "system" fn Java_com_yino_mobile_YinoPushNativeBridge_nativeInitBackgroundBridge<
    'local,
>(
    mut unowned_env: EnvUnowned<'local>,
    _cls: JClass<'local>,
    context: JObject<'local>,
    data_dir: JString<'local>,
) -> jboolean {
    let outcome = unowned_env
        .with_env(|env| -> Result<bool, jni::errors::Error> {
            let dir_str = data_dir.try_to_string(env)?;
            Ok(android_tls::init_from_background_jni(env, &context, &dir_str).is_ok())
        })
        .into_outcome();
    match outcome {
        jni::Outcome::Ok(ok) => ok,
        jni::Outcome::Err(err) => {
            eprintln!("WARNING: nativeInitBackgroundBridge 执行失败：{err}");
            false
        }
        jni::Outcome::Panic(_) => {
            eprintln!("WARNING: nativeInitBackgroundBridge 发生异常中断");
            false
        }
    }
}

/// 同步由 `ProcessLifecycleOwner` 或 `MainActivity` 观测到的原生前后台状态。
#[unsafe(no_mangle)]
pub extern "system" fn Java_com_yino_mobile_YinoPushNativeBridge_nativeSetForeground<'local>(
    mut unowned_env: EnvUnowned<'local>,
    _cls: JClass<'local>,
    foreground: jboolean,
) {
    let _ = unowned_env
        .with_env(|_env| -> Result<(), jni::errors::Error> {
            notifications::set_foreground(foreground);
            Ok(())
        })
        .into_outcome();
}

/// 登记当前活跃的 `MainActivity` 全局引用（供重建后恢复 Activity 级桥接）。
#[unsafe(no_mangle)]
pub extern "system" fn Java_com_yino_mobile_YinoPushNativeBridge_nativeSetActivityContext<
    'local,
>(
    mut unowned_env: EnvUnowned<'local>,
    _cls: JClass<'local>,
    activity: JObject<'local>,
) {
    let _ = unowned_env
        .with_env(|env| -> Result<(), jni::errors::Error> {
            android_tls::set_activity_context(env, &activity);
            Ok(())
        })
        .into_outcome();
}

/// 仅当槽位仍指向传入的已销毁 `MainActivity` 实例时清空全局引用。
#[unsafe(no_mangle)]
pub extern "system" fn Java_com_yino_mobile_YinoPushNativeBridge_nativeClearActivityContext<
    'local,
>(
    mut unowned_env: EnvUnowned<'local>,
    _cls: JClass<'local>,
    activity: JObject<'local>,
) {
    let _ = unowned_env
        .with_env(|env| -> Result<(), jni::errors::Error> {
            android_tls::clear_activity_context(env, &activity);
            Ok(())
        })
        .into_outcome();
}

/// 查询当前通知总开关与活跃主机配置是否允许后台运行推送服务。
#[unsafe(no_mangle)]
pub extern "system" fn Java_com_yino_mobile_YinoPushNativeBridge_nativeShouldRunBackgroundPush<
    'local,
>(
    mut unowned_env: EnvUnowned<'local>,
    _cls: JClass<'local>,
) -> jboolean {
    let outcome = unowned_env
        .with_env(|_env| -> Result<bool, jni::errors::Error> {
            Ok(background_push::should_run_background_push())
        })
        .into_outcome();
    match outcome {
        jni::Outcome::Ok(allow) => allow,
        _ => false,
    }
}

/// 启动或重连 Rust 侧全局 `/api/v1/mobile/push/ws` 实时流消费任务。
#[unsafe(no_mangle)]
pub extern "system" fn Java_com_yino_mobile_YinoPushNativeBridge_nativeStartPushStream<'local>(
    mut unowned_env: EnvUnowned<'local>,
    _cls: JClass<'local>,
    reason: JString<'local>,
) {
    let _ = unowned_env
        .with_env(|env| -> Result<(), jni::errors::Error> {
            let reason_str = reason
                .try_to_string(env)
                .unwrap_or_else(|_| "android".to_owned());
            background_push::start_or_reconnect(&reason_str);
            Ok(())
        })
        .into_outcome();
}

/// 停止 Rust 侧全局推送流消费任务。
#[unsafe(no_mangle)]
pub extern "system" fn Java_com_yino_mobile_YinoPushNativeBridge_nativeStopPushStream<'local>(
    mut unowned_env: EnvUnowned<'local>,
    _cls: JClass<'local>,
) {
    let _ = unowned_env
        .with_env(|_env| -> Result<(), jni::errors::Error> {
            background_push::stop();
            Ok(())
        })
        .into_outcome();
}

/// 通知 Rust 推送流当前系统默认网络可用性发生变化（Wi-Fi / 5G 切换或恢复）。
#[unsafe(no_mangle)]
pub extern "system" fn Java_com_yino_mobile_YinoPushNativeBridge_nativeOnNetworkChanged<'local>(
    mut unowned_env: EnvUnowned<'local>,
    _cls: JClass<'local>,
    available: jboolean,
) {
    let _ = unowned_env
        .with_env(|_env| -> Result<(), jni::errors::Error> {
            background_push::on_network_changed(available);
            Ok(())
        })
        .into_outcome();
}

/// 执行一次 `/api/v1/mobile/push/inbox` 增量补偿拉取并返回处置码。
#[unsafe(no_mangle)]
pub extern "system" fn Java_com_yino_mobile_YinoPushNativeBridge_nativeSyncInboxOnce<'local>(
    mut unowned_env: EnvUnowned<'local>,
    _cls: JClass<'local>,
) -> jni::sys::jint {
    let outcome = unowned_env
        .with_env(|_env| -> Result<i32, jni::errors::Error> {
            Ok(background_push::sync_inbox_once())
        })
        .into_outcome();
    match outcome {
        jni::Outcome::Ok(code) => code,
        _ => background_push::SYNC_TRANSIENT_ERROR,
    }
}

/// 后台更新检查：同步请求网关 `/update/check` 并原样返回 JSON；失败返回空串。
///
/// 由 `YinoPushWorker` 在 `WorkManager` 周期任务里调用，结果交给 Kotlin 侧解析并弹通知。
/// 放在 Rust 侧是为了复用已有的网关地址、Token 与传输层（直连/隧道）分流。
#[unsafe(no_mangle)]
pub extern "system" fn Java_com_yino_mobile_YinoPushNativeBridge_nativeCheckUpdateJson<'local>(
    mut unowned_env: EnvUnowned<'local>,
    _cls: JClass<'local>,
) -> jstring {
    let outcome = unowned_env
        .with_env(|env| -> Result<jstring, jni::errors::Error> {
            let body = crate::commands::update::check_update_blocking();
            Ok(env.new_string(body)?.into_raw())
        })
        .into_outcome();
    match outcome {
        jni::Outcome::Ok(raw) => raw,
        jni::Outcome::Err(err) => {
            eprintln!("WARNING: nativeCheckUpdateJson 执行失败：{err}");
            std::ptr::null_mut()
        }
        jni::Outcome::Panic(_) => {
            eprintln!("WARNING: nativeCheckUpdateJson 发生异常中断");
            std::ptr::null_mut()
        }
    }
}
