//! 桌面端原生系统模态确认框（基于 `tauri-plugin-dialog`）。
//!
//! 仅用于纯短文本二次确认（如切换档案丢草稿、移除工作区、删除技能/记忆）；
//! 含表单输入或实时运行态列表的复杂弹窗仍保留 Web `<Dialog>`。

use tauri::AppHandle;
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

fn resolve_kind(raw: Option<&str>) -> MessageDialogKind {
    match raw.map(str::trim).unwrap_or("info") {
        "warning" | "warn" => MessageDialogKind::Warning,
        "error" | "danger" => MessageDialogKind::Error,
        _ => MessageDialogKind::Info,
    }
}

/// 弹出系统原生模态确认对话框，返回用户是否点击主确认按钮。
#[tauri::command(async)]
pub async fn desktop_confirm_dialog(
    app: AppHandle,
    title: String,
    message: String,
    confirm_label: Option<String>,
    cancel_label: Option<String>,
    kind: Option<String>,
) -> Result<bool, String> {
    let confirm = confirm_label
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or("确定")
        .to_owned();
    let cancel = cancel_label
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or("取消")
        .to_owned();
    let dialog_kind = resolve_kind(kind.as_deref());
    let (tx, rx) = tokio::sync::oneshot::channel::<bool>();

    app.dialog()
        .message(message)
        .title(title)
        .kind(dialog_kind)
        .buttons(MessageDialogButtons::OkCancelCustom(confirm, cancel))
        .show(move |confirmed| {
            let _ = tx.send(confirmed);
        });

    Ok(rx.await.unwrap_or(false))
}

#[cfg(test)]
mod tests {
    use super::resolve_kind;
    use tauri_plugin_dialog::MessageDialogKind;

    #[test]
    fn maps_dialog_kind_strings() {
        assert!(matches!(
            resolve_kind(Some("warning")),
            MessageDialogKind::Warning
        ));
        assert!(matches!(
            resolve_kind(Some("danger")),
            MessageDialogKind::Error
        ));
        assert!(matches!(resolve_kind(None), MessageDialogKind::Info));
    }
}
