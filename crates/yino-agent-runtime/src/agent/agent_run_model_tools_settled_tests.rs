use super::*;
use crate::agent_run_model_tools_tests::shell_receipt;

#[test]
fn shell_running_receipt_settles_as_completed_with_runtime_metadata() {
    let tool_call = ProviderToolCall::new("call-1", "builtin.shell_command", "{}");
    let running = agent_run_shell_tool_receipt(
        &tool_call,
        &shell_receipt(ShellCommandExecutionStatus::Running),
    );
    assert_eq!(
        running.status, "completed",
        "会话转后台只说明 shell 仍在跑，工具调用已经拿到回执并结束"
    );
    assert_eq!(
        running
            .metadata
            .as_ref()
            .and_then(|value| value.get("status"))
            .and_then(serde_json::Value::as_str),
        Some("running"),
        "shell 会话状态必须留在 metadata.status，供终端交互标签判断"
    );
}

#[test]
fn write_stdin_receipt_settles_as_completed_with_runtime_metadata() {
    let tool_call = ProviderToolCall::new("call-stdin", "builtin.write_stdin", "{}");
    let mut receipt = shell_receipt(ShellCommandExecutionStatus::Running);
    receipt.session_id = Some("session-1".to_owned());
    receipt.interaction = Some(ShellCommandInteraction {
        kind: ShellCommandInteractionKind::Input,
        stdin: "yes\n".to_owned(),
    });

    let projection = agent_run_shell_tool_receipt(&tool_call, &receipt);
    assert_eq!(
        projection.status, "completed",
        "write_stdin 轮询返回即代表这次调用完成，会话仍在运行只属于 metadata"
    );
    let metadata = projection.metadata.expect("write_stdin metadata");
    assert_eq!(metadata["status"], "running");
    assert_eq!(metadata["argumentsPreview"], "sh -c echo yino");
}
