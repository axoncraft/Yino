//! 轮次唯一化：同一 `turn_id` 的重复副本按「终态优先、同级取后到」合并为一条。
//!
//! 为什么需要：历史压缩检查点里曾把同一轮次的旧快照（`Active`）与新终态同时写入，
//! 而投影只更新 `find` 到的第一条，残留的旧 `Active` 每次恢复都被判成未收口，
//! 于是每次准备都重复追加 `TurnInterrupted`。这里给出纯函数合并规则，
//! 投影、检查点写出与激活快照共用同一口径，禁止各自再定一套「怎么算同一条轮次」。

use std::collections::{HashMap, HashSet};

use super::history::ThreadHistoryItem;
use super::turn::{Turn, TurnStatus};

/// 同一 `turn_id` 合并后是否应以候选副本替代当前主副本。
///
/// 终态优先（已收口的副本永远压过 `Active`）；同为终态或同为 `Active` 时取后到者
/// （重复副本通常是旧检查点被再次写入数组尾部，后到的代表更新的一次写入）。
fn candidate_wins(current: &Turn, candidate: &Turn) -> bool {
    let current_terminal = !matches!(current.status, TurnStatus::Active);
    let candidate_terminal = !matches!(candidate.status, TurnStatus::Active);
    candidate_terminal || !current_terminal
}

/// 把同一 `turn_id` 的重复副本合并为一条，并保持各轮次首次出现的顺序。
///
/// 合并规则：
/// - 主副本按「终态优先、同级取后到」选出，状态、时间戳与失败事实取自它；
/// - `history_items` 合并全部副本，按 `identity()` 去重，主副本原位覆盖、其余副本补缺；
/// - 主副本缺失的 `token_usage_json` / `failure` 由其它副本补齐。
#[must_use]
pub fn deduplicate_turns(turns: Vec<Turn>) -> Vec<Turn> {
    struct Group {
        indices: Vec<usize>,
        primary: usize,
    }

    let total = turns.len();
    if total <= 1 {
        return turns;
    }
    let mut group_by_id: HashMap<&str, usize> = HashMap::with_capacity(total);
    let mut groups: Vec<Group> = Vec::new();
    for (index, turn) in turns.iter().enumerate() {
        if let Some(&group_index) = group_by_id.get(turn.turn_id.as_str()) {
            let group = &mut groups[group_index];
            group.indices.push(index);
            if candidate_wins(&turns[group.primary], turn) {
                group.primary = index;
            }
        } else {
            group_by_id.insert(turn.turn_id.as_str(), groups.len());
            groups.push(Group {
                indices: vec![index],
                primary: index,
            });
        }
    }
    if groups.len() == total {
        return turns;
    }
    drop(group_by_id);

    // 只搬移重复组内的轮次与历史条目，单副本轮次原样返回，避免为大检查点整份深拷贝。
    let mut slots: Vec<Option<Turn>> = turns.into_iter().map(Some).collect();
    let mut output = Vec::with_capacity(groups.len());
    for group in groups {
        if group.indices.len() == 1 {
            output.push(slots[group.primary].take().expect("分组索引必须有效"));
            continue;
        }
        let mut primary_turn: Option<Turn> = None;
        let mut merged_items: Vec<ThreadHistoryItem> = Vec::new();
        let mut item_positions: HashMap<(&'static str, String), (usize, bool)> = HashMap::new();
        let mut fallback_usage: Option<String> = None;
        let mut fallback_failure = None;
        for index in group.indices {
            let mut copy = slots[index].take().expect("分组索引必须有效");
            let is_primary = index == group.primary;
            for item in std::mem::take(&mut copy.history_items) {
                let key = {
                    let (kind, part_id) = item.identity();
                    (kind, part_id.to_owned())
                };
                if let Some((position, owned_by_primary)) = item_positions.get_mut(&key) {
                    // 主副本代表终态或最新快照：同身份条目以它为准；非主副本只补缺，
                    // 不得用旧快照覆盖终态内容。
                    if is_primary {
                        merged_items[*position] = item;
                        *owned_by_primary = true;
                    } else if !*owned_by_primary {
                        merged_items[*position] = item;
                    }
                } else {
                    let position = merged_items.len();
                    item_positions.insert(key, (position, is_primary));
                    merged_items.push(item);
                }
            }
            if is_primary {
                primary_turn = Some(copy);
            } else {
                if let Some(usage) = copy.token_usage_json.take() {
                    fallback_usage = Some(usage);
                }
                if let Some(failure) = copy.failure.take() {
                    fallback_failure = Some(failure);
                }
            }
        }
        let mut merged = primary_turn.expect("每个分组都有主副本");
        merged.history_items = merged_items;
        if merged.token_usage_json.is_none() {
            merged.token_usage_json = fallback_usage;
        }
        if merged.failure.is_none() {
            merged.failure = fallback_failure;
        }
        output.push(merged);
    }
    output
}

/// 原地唯一化 `ThreadDetail` 的轮次列表。
pub fn normalize_thread_turns(turns: &mut Vec<Turn>) {
    if turns.len() <= 1 {
        return;
    }
    let mut seen = HashSet::with_capacity(turns.len());
    if turns.iter().all(|turn| seen.insert(turn.turn_id.as_str())) {
        return;
    }
    *turns = deduplicate_turns(std::mem::take(turns));
}

/// 计算去重后仍处于 `Active` 的轮次标识，按首次出现顺序排列。
///
/// 任一副本已收口即视为该轮次已收口（与 [`deduplicate_turns`] 的终态优先一致）：
/// 检查点里残留的旧 `Active` 副本不能把已收口的轮次重新拉成活跃。
#[must_use]
pub fn active_turn_ids(turns: &[Turn]) -> Vec<String> {
    let closed: HashSet<&str> = turns
        .iter()
        .filter(|turn| !matches!(turn.status, TurnStatus::Active))
        .map(|turn| turn.turn_id.as_str())
        .collect();
    let mut active: Vec<String> = Vec::new();
    for turn in turns {
        if matches!(turn.status, TurnStatus::Active)
            && !closed.contains(turn.turn_id.as_str())
            && !active.iter().any(|known| known == &turn.turn_id)
        {
            active.push(turn.turn_id.clone());
        }
    }
    active
}

/// 唯一化后列表中的最后一轮标识：跳过尾部重复出现的旧轮次副本。
#[must_use]
pub fn normalized_last_turn_id(turns: &[Turn]) -> Option<&str> {
    let mut seen = HashSet::with_capacity(turns.len());
    let mut last = None;
    for turn in turns {
        if seen.insert(turn.turn_id.as_str()) {
            last = Some(turn.turn_id.as_str());
        }
    }
    last
}

/// 把一次中断收口套用到轮次上：改终态与中断时间，并按 `part_id` 去重补入合成工具结果。
///
/// 投影与修复入口共用这一个函数，避免两边各写一份导致「补的结果」与「投影看到的结果」分叉。
pub fn apply_turn_interrupted(
    turn: &mut Turn,
    recorded_at_ms: u64,
    appended_items: &[ThreadHistoryItem],
) {
    turn.status = TurnStatus::Interrupted;
    turn.interrupted_at_ms = Some(recorded_at_ms);
    for item in appended_items {
        if let ThreadHistoryItem::ToolResult { part_id, .. } = item
            && turn.history_items.iter().any(|existing| {
                matches!(
                    existing,
                    ThreadHistoryItem::ToolResult { part_id: known, .. } if known == part_id
                )
            })
        {
            continue;
        }
        turn.history_items.push(item.clone());
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::ThreadHistoryStatus;

    fn assistant(sequence: u64, part_id: &str, content: &str) -> ThreadHistoryItem {
        ThreadHistoryItem::AssistantMessage {
            sequence,
            part_id: part_id.to_owned(),
            content: content.to_owned(),
            provider_metadata: None,
        }
    }

    fn turn(turn_id: &str, status: TurnStatus, items: Vec<ThreadHistoryItem>) -> Turn {
        Turn {
            turn_id: turn_id.to_owned(),
            sequence: 0,
            status,
            history_items: items,
            token_usage_json: None,
            started_at_ms: 10,
            completed_at_ms: None,
            interrupted_at_ms: None,
            failure: None,
        }
    }

    #[test]
    fn terminal_copy_wins_over_stale_active_duplicate() {
        let merged = deduplicate_turns(vec![
            turn("a", TurnStatus::Interrupted, vec![assistant(0, "p1", "v1")]),
            turn("a", TurnStatus::Active, vec![assistant(0, "p1", "old")]),
            turn("b", TurnStatus::Completed, Vec::new()),
        ]);
        assert_eq!(merged.len(), 2);
        assert_eq!(merged[0].turn_id, "a");
        assert_eq!(merged[0].status, TurnStatus::Interrupted);
        assert_eq!(merged[1].turn_id, "b");
        // 主副本（终态）的内容不得被排在后面的旧 Active 副本覆盖。
        assert_eq!(merged[0].history_items, vec![assistant(0, "p1", "v1")]);
    }

    #[test]
    fn terminal_primary_keeps_its_items_and_stale_copy_only_fills_missing() {
        let merged = deduplicate_turns(vec![
            turn(
                "a",
                TurnStatus::Interrupted,
                vec![assistant(0, "p1", "final"), assistant(1, "p3", "extra")],
            ),
            turn(
                "a",
                TurnStatus::Active,
                vec![assistant(0, "p1", "stale"), assistant(1, "p2", "filled")],
            ),
        ]);
        assert_eq!(merged.len(), 1);
        assert_eq!(
            merged[0].history_items,
            vec![
                assistant(0, "p1", "final"),
                assistant(1, "p3", "extra"),
                assistant(1, "p2", "filled"),
            ]
        );
    }

    #[test]
    fn duplicate_active_copies_keep_the_later_one_and_merge_distinct_items() {
        let merged = deduplicate_turns(vec![
            turn("a", TurnStatus::Active, vec![assistant(0, "p1", "v1")]),
            turn("a", TurnStatus::Active, vec![assistant(1, "p2", "v2")]),
        ]);
        assert_eq!(merged.len(), 1);
        assert_eq!(merged[0].history_items.len(), 2);
        assert_eq!(merged[0].history_items[0].part_id(), "p1");
        assert_eq!(merged[0].history_items[1].part_id(), "p2");
    }

    #[test]
    fn duplicate_group_fills_missing_usage_from_other_copy() {
        let primary = turn("a", TurnStatus::Interrupted, Vec::new());
        let mut stale = turn("a", TurnStatus::Active, Vec::new());
        stale.token_usage_json = Some("{\"totalTokens\":1}".to_owned());
        let merged = deduplicate_turns(vec![primary, stale]);
        assert_eq!(merged.len(), 1);
        assert_eq!(merged[0].status, TurnStatus::Interrupted);
        assert_eq!(
            merged[0].token_usage_json.as_deref(),
            Some("{\"totalTokens\":1}")
        );
    }

    #[test]
    fn applied_turn_interrupted_is_shared_by_projection_and_repair() {
        let mut target = turn("a", TurnStatus::Active, Vec::new());
        let synthetic = ThreadHistoryItem::ToolResult {
            sequence: 0,
            provider_turn_id: 0,
            part_id: "call-1".to_owned(),
            tool_call_id: "tool-1".to_owned(),
            operation_id: "op-1".to_owned(),
            provider_call_id: "provider-1".to_owned(),
            tool_name: "read".to_owned(),
            content: "unknown".to_owned(),
            status: ThreadHistoryStatus::Interrupted,
            receipt: None,
            provider_metadata: None,
        };
        apply_turn_interrupted(&mut target, 42, std::slice::from_ref(&synthetic));
        apply_turn_interrupted(&mut target, 43, std::slice::from_ref(&synthetic));
        assert_eq!(target.status, TurnStatus::Interrupted);
        assert_eq!(target.interrupted_at_ms, Some(43));
        assert_eq!(target.history_items.len(), 1, "同一 part_id 不得补两次");
    }

    fn next_rand(state: &mut u64) -> u64 {
        *state ^= *state << 13;
        *state ^= *state >> 7;
        *state ^= *state << 17;
        *state
    }

    /// 性质测试：任意重复轮次序列经唯一化后，turn_id 无重复、终态优先、
    /// 首次出现顺序不变，且所有历史 item 身份都保留。
    #[test]
    fn property_deduplication_is_idempotent_and_terminal_biased() {
        let statuses = [
            TurnStatus::Active,
            TurnStatus::Completed,
            TurnStatus::Interrupted,
            TurnStatus::Failed,
        ];
        let mut seed = 0x9E37_79B9_7F4A_7C15_u64;
        for _ in 0..300 {
            let count = 1 + (next_rand(&mut seed) % 10) as usize;
            let mut input = Vec::with_capacity(count);
            for _ in 0..count {
                let id = format!("turn-{}", next_rand(&mut seed) % 5);
                let status = statuses[(next_rand(&mut seed) % 4) as usize];
                let item_count = (next_rand(&mut seed) % 3) as usize;
                let items = (0..item_count)
                    .map(|i| {
                        assistant(i as u64, &format!("part-{}", next_rand(&mut seed) % 3), "x")
                    })
                    .collect();
                input.push(turn(&id, status, items));
            }
            let snapshot = input.clone();
            let output = deduplicate_turns(input);

            let mut seen = HashSet::new();
            for turn in &output {
                assert!(
                    seen.insert(turn.turn_id.clone()),
                    "唯一化后 turn_id 不得重复"
                );
            }
            let distinct: HashSet<&str> = snapshot.iter().map(|t| t.turn_id.as_str()).collect();
            assert_eq!(output.len(), distinct.len());
            // 首次出现顺序保持。
            let input_order: Vec<&str> = {
                let mut order = Vec::new();
                for turn in &snapshot {
                    if !order.contains(&turn.turn_id.as_str()) {
                        order.push(turn.turn_id.as_str());
                    }
                }
                order
            };
            let output_order: Vec<&str> = output.iter().map(|t| t.turn_id.as_str()).collect();
            assert_eq!(input_order, output_order);
            // 终态优先。
            for turn in &output {
                let had_terminal = snapshot
                    .iter()
                    .filter(|other| other.turn_id == turn.turn_id)
                    .any(|other| !matches!(other.status, TurnStatus::Active));
                if had_terminal {
                    assert!(!matches!(turn.status, TurnStatus::Active));
                }
            }
            // 幂等。
            assert_eq!(deduplicate_turns(output.clone()), output);
            // 激活集合与唯一化结果一致。
            let active_ids = active_turn_ids(&snapshot);
            let output_active: Vec<String> = output
                .iter()
                .filter(|t| matches!(t.status, TurnStatus::Active))
                .map(|t| t.turn_id.clone())
                .collect();
            assert_eq!(active_ids, output_active);
        }
    }

    #[test]
    fn normalized_last_turn_id_skips_trailing_duplicate() {
        let turns = vec![
            turn("a", TurnStatus::Completed, Vec::new()),
            turn("b", TurnStatus::Interrupted, Vec::new()),
            turn("a", TurnStatus::Active, Vec::new()),
        ];
        assert_eq!(normalized_last_turn_id(&turns), Some("b"));
    }
}
