//! `yino-memory` 混合检索的 `tags`（ANY 命中、忽略大小写、位图预剪枝）与 `since_ms`（起始时间下界）过滤测试。

use yino_domain::MemoryKind;
use yino_memory::{CardWriteDraft, LibraryRuntime, MemoryHybridQuery, MemoryHybridScope};

fn draft(summary: &str, tags: Vec<String>) -> CardWriteDraft {
    CardWriteDraft {
        kind: MemoryKind::Knowledge,
        summary: summary.to_owned(),
        evidence: format!("evidence: {summary}"),
        title: Some(summary.chars().take(24).collect()),
        trigger_cue: Some("排查相关问题".to_owned()),
        anti_pattern: None,
        tags,
        body: None,
        supersedes_ids: Vec::new(),
        confidence_bp: 8_500,
        importance_bp: 8_000,
        source_session: Some("tag-time-filter-test".to_owned()),
        palace_anchor: false,
        palace_loci: Vec::new(),
        modality: None,
        depends_on: Vec::new(),
        derived_from: Vec::new(),
        caused_by: Vec::new(),
    }
}

fn base_query(text: &str, ns: &str, limit: usize, now_ms: u64) -> MemoryHybridQuery {
    MemoryHybridQuery {
        query_text: text.to_owned(),
        query_embedding: None,
        limit,
        now_ms,
        scope: Some(MemoryHybridScope {
            user_ref: None,
            namespace_ref: ns.to_owned(),
        }),
        kinds: None,
        time_range: None,
        max_tokens: None,
        modality: None,
        tags: None,
        since_ms: None,
    }
}

fn open_lib() -> (tempfile::TempDir, std::sync::Arc<LibraryRuntime>) {
    let dir = tempfile::tempdir().unwrap();
    let lib = LibraryRuntime::open(dir.path().join("lib"), false).unwrap();
    (dir, lib)
}

#[test]
fn tags_bitmap_prunes_before_candidate_truncation() {
    let (_dir, lib) = open_lib();
    let vs = yino_memory::embedding::MemoryVectorStore::default();
    let ns = "workspace:tag-prune";
    let base_ts = 1_790_000_000_000_u64;

    // 150 张高权重干扰卡：全部含目标关键词且无目标标签，会把候选截断前 128 个名额占满
    for i in 0..150_u64 {
        let summary = format!("prunetoken sharedneedle noise {i}");
        lib.write_card(
            draft(&summary, vec![format!("other{i}")]),
            base_ts + i * 1_000,
            None,
            ns,
            None,
            false,
        )
        .unwrap();
    }
    let mut shared_ids = Vec::new();
    for i in 0..3_u64 {
        let summary = format!("prunetoken sharedneedle target {i}");
        let out = lib
            .write_card(
                draft(&summary, vec!["shared".to_owned()]),
                base_ts + 500_000 + i * 1_000,
                None,
                ns,
                None,
                false,
            )
            .unwrap();
        shared_ids.push(out.card.card_id);
    }
    assert!(lib.compact_now(true).unwrap());

    for limit in [1_usize, 5] {
        let mut q = base_query("prunetoken", ns, limit, base_ts + 900_000);
        q.tags = Some(vec!["SHARED".to_owned()]);
        let hits = lib.search(&q, None, &vs);
        assert!(!hits.is_empty(), "limit={limit} 应命中带 shared 标签的卡");
        assert!(hits.len() <= limit);
        assert_eq!(hits.len(), shared_ids.len().min(limit), "limit={limit}");
        for hit in &hits {
            assert!(
                shared_ids.contains(&hit.record.record.id.0),
                "limit={limit} 不得召回未带 shared 标签的干扰卡"
            );
            assert!(
                hit.record
                    .tags
                    .iter()
                    .any(|t| t.eq_ignore_ascii_case("shared")),
                "命中的卡必须带 shared 标签"
            );
        }
    }
}

#[test]
fn tags_blank_or_empty_vec_returns_empty() {
    let (_dir, lib) = open_lib();
    let vs = yino_memory::embedding::MemoryVectorStore::default();
    let ns = "workspace:tag-empty";
    let ts = 1_790_100_000_000_u64;

    lib.write_card(
        draft("blanktagtoken shared", vec!["shared".to_owned()]),
        ts,
        None,
        ns,
        None,
        false,
    )
    .unwrap();
    assert!(lib.compact_now(true).unwrap());

    let mut blank = base_query("blanktagtoken", ns, 5, ts + 1_000);
    blank.tags = Some(vec!["   ".to_owned()]);
    assert!(
        lib.search(&blank, None, &vs).is_empty(),
        "纯空白 tags 应返回空"
    );

    let mut empty = base_query("blanktagtoken", ns, 5, ts + 1_000);
    empty.tags = Some(Vec::new());
    assert!(
        lib.search(&empty, None, &vs).is_empty(),
        "空 tags 向量应返回空"
    );

    let mut ok = base_query("blanktagtoken", ns, 5, ts + 1_000);
    ok.tags = Some(vec![" shared ".to_owned()]);
    assert_eq!(lib.search(&ok, None, &vs).len(), 1);
}

#[test]
fn since_ms_lower_bound_and_time_range_max_start() {
    let (_dir, lib) = open_lib();
    let vs = yino_memory::embedding::MemoryVectorStore::default();
    let ns = "workspace:since-bound";
    let token = "sinceboundrift";

    let a = lib
        .write_card(
            draft(&format!("{token} card a"), vec![]),
            1_000,
            None,
            ns,
            None,
            false,
        )
        .unwrap();
    let b = lib
        .write_card(
            draft(&format!("{token} card b"), vec![]),
            1_600,
            None,
            ns,
            None,
            false,
        )
        .unwrap();
    let c = lib
        .write_card(
            draft(&format!("{token} card c"), vec![]),
            1_900,
            None,
            ns,
            None,
            false,
        )
        .unwrap();

    let mut q = base_query(token, ns, 10, 5_000);
    q.since_ms = Some(1_500);
    let hits = lib.search(&q, None, &vs);
    let ids: Vec<u64> = hits.iter().map(|h| h.record.record.id.0).collect();
    assert!(
        ids.contains(&b.card.card_id),
        "B(1600) 应命中 since_ms=1500"
    );
    assert!(
        ids.contains(&c.card.card_id),
        "C(1900) 应命中 since_ms=1500"
    );
    assert!(
        !ids.contains(&a.card.card_id),
        "A(1000) 应被 since_ms=1500 排除"
    );

    let mut q = base_query(token, ns, 10, 5_000);
    q.since_ms = Some(1_500);
    q.time_range = Some((500, 1_800));
    let hits = lib.search(&q, None, &vs);
    let ids: Vec<u64> = hits.iter().map(|h| h.record.record.id.0).collect();
    assert_eq!(
        ids,
        vec![b.card.card_id],
        "max(500,1500)=1500, 上界 1800 且排除 C(1900)"
    );
}

#[test]
fn tags_mixed_case_and_delimiters_match_sidecar_and_overlay() {
    let (_dir, lib) = open_lib();
    let vs = yino_memory::embedding::MemoryVectorStore::default();
    let ns = "workspace:tag-case";
    let base_ts = 1_790_000_000_000_u64;

    let card_a = lib
        .write_card(
            draft("sidetoken mixedcase alpha", vec!["Shared".to_owned()]),
            base_ts,
            None,
            ns,
            None,
            false,
        )
        .unwrap()
        .card
        .card_id;
    let card_b = lib
        .write_card(
            draft("sidetoken mixedcase beta", vec!["#Tag2, other".to_owned()]),
            base_ts + 1_000,
            None,
            ns,
            None,
            false,
        )
        .unwrap()
        .card
        .card_id;
    assert!(lib.compact_now(true).unwrap());

    let card_c = lib
        .write_card(
            draft("overlaytoken gamma", vec!["SHARED".to_owned()]),
            base_ts + 10_000,
            None,
            ns,
            None,
            false,
        )
        .unwrap()
        .card
        .card_id;

    let search_ids = |text: &str, tags: Vec<&str>| -> Vec<u64> {
        let mut q = base_query(text, ns, 10, base_ts + 50_000);
        q.tags = Some(tags.into_iter().map(str::to_owned).collect());
        let mut ids: Vec<u64> = lib
            .search(&q, None, &vs)
            .into_iter()
            .map(|h| h.record.record.id.0)
            .collect();
        ids.sort_unstable();
        ids
    };

    assert_eq!(
        search_ids("sidetoken", vec!["shared"]),
        vec![card_a],
        "侧车标签为混合大小写 Shared 时，小写查询 shared 也必须命中"
    );
    assert_eq!(
        search_ids("sidetoken", vec!["#TAG2"]),
        vec![card_b],
        "带 # 前缀与逗号分隔写入的标签应归一化后命中"
    );
    let mut expected_any = vec![card_a, card_b];
    expected_any.sort_unstable();
    assert_eq!(
        search_ids("sidetoken", vec!["tag2, shared"]),
        expected_any,
        "查询含逗号与空白时拆分后按 ANY 命中"
    );
    assert_eq!(
        search_ids("overlaytoken", vec!["shared"]),
        vec![card_c],
        "overlay 中未压入侧车的大写 SHARED 卡也应被小写 shared 命中"
    );
    assert_eq!(
        search_ids("sidetoken", vec!["shared", "nonexistent-tag"]),
        vec![card_a],
        "多标签 ANY 语义：含不存在标签时仍应命中存在标签的卡片"
    );
    assert!(
        search_ids("sidetoken", vec!["nonexistent-tag"]).is_empty(),
        "不存在的标签应返回空结果"
    );
}
