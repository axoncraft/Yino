//! 一条车道上仍在运行的后台作业名册。
//!
//! 界面里的作业行来自 transcript 投影或首屏快照：进程重启后不会自己消失。
//! 这份名册给出后端此刻真正持有的作业，界面据此对账：
//! 不在这份名册里的行不再显示为「运行中」，也不能被停止。

use serde::{Deserialize, Serialize};

use crate::conversation::wire::SESSIONS_PATH;
use crate::gateway;

/// 活作业名册。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionJobsRoster {
    /// 目标车道。
    pub session_id: String,
    /// 后端进程代际；重启即变化，用于识别过期作业行。
    #[serde(default)]
    pub epoch: String,
    /// 仍在运行的作业标识。
    #[serde(default)]
    pub job_ids: Vec<String>,
}
/// 读取某条车道的活作业名册。
pub fn session_jobs(session_id: &str) -> Result<SessionJobsRoster, String> {
    let session_id = session_id.trim();
    if session_id.is_empty() {
        return Err("车道标识不能为空".to_string());
    }
    let payload = gateway::get_json_at(&roster_path(session_id))?;
    serde_json::from_value::<SessionJobsRoster>(payload)
        .map_err(|error| format!("解析作业名册失败：{error}"))
}

/// 名册请求路径。
fn roster_path(session_id: &str) -> String {
    format!("{SESSIONS_PATH}/{session_id}/jobs")
}

#[cfg(test)]
mod tests {
    use super::roster_path;

    #[test]
    fn empty_session_id_is_rejected_before_any_request() {
        assert!(super::session_jobs("   ").is_err());
    }

    #[test]
    fn roster_path_has_no_query_string() {
        assert_eq!(roster_path("s1"), "/api/v1/sessions/s1/jobs");
    }

    #[test]
    fn roster_parses_live_job_ids() {
        let payload = serde_json::json!({
            "sessionId": "s1",
            "epoch": "e",
            "jobIds": ["3"],
        });
        let roster: super::SessionJobsRoster =
            serde_json::from_value(payload).expect("名册必须可解析");
        assert_eq!(roster.job_ids, vec!["3".to_owned()]);
    }
}
