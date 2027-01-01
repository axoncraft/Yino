use super::render_tool_result;
use crate::surface::{
    cell::{RenderCellAction, RenderCellData},
    cell_event_data::AgentRenderExecStatus,
};
use yino_protocol::wire::{WireLifecycleStatus, WireToolResult};

#[test]
fn resume_replay_settles_legacy_running_tool_result() {
    let record = render_tool_result(WireToolResult {
        part_id: "shell:resume".to_owned(),
        tool_call_id: "call-resume".to_owned(),
        tool_name: Some("builtin.shell_command".to_owned()),
        tool_kind: Some("shell".to_owned()),
        status: WireLifecycleStatus::Running,
        summary: "shell command=ls".to_owned(),
        output_preview: None,
        stream: None,
        sequence: None,
        progress_phase: None,
        items_completed: None,
        items_total: None,
        current_item: None,
        duration_ms: None,
        metadata: Some(serde_json::json!({
            "status": "running",
            "argumentsPreview": "ls",
        })),
        error_type: None,
        filesystem_write_performed: false,
    });

    assert_eq!(
        record.action,
        RenderCellAction::Ran,
        "回放旧 running 回执不能再画成执行中"
    );
    let Some(RenderCellData::Exec(cell)) = record.data else {
        panic!("工具回执应还原为 exec cell");
    };
    assert_eq!(cell.status, AgentRenderExecStatus::Completed);
}
