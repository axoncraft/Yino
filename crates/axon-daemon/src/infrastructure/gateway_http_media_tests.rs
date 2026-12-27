use super::{
    ByteRange, MAX_RANGE_BYTES, attachment_disposition, attachment_mime, media_mime,
    parse_byte_range, resolve_media,
};

/// 与 client-core 共用的媒体规则向量；改这里必须同时过两端的测试。
const MEDIA_RULES: &str = include_str!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../tests/fixtures/media_rules.json"
));

#[test]
fn shared_media_rules_match_gateway() {
    let rules: serde_json::Value = serde_json::from_str(MEDIA_RULES).expect("测试向量是合法 JSON");
    for item in rules["suffixes"].as_array().expect("suffixes") {
        let path = item["path"].as_str().expect("path");
        let mime = item["mime"].as_str().expect("mime");
        assert_eq!(media_mime(std::path::Path::new(path)), Some(mime), "{path}");
    }
    for item in rules["ranges"].as_array().expect("ranges") {
        let header = item["header"].as_str().expect("header");
        let total = item["total"].as_u64().expect("total");
        match item["outcome"].as_str().expect("outcome") {
            "satisfiable" => {
                let start = item["start"].as_u64().expect("start");
                let end = item["end"].as_u64().expect("end");
                let ByteRange::Satisfiable(actual_start, actual_end) =
                    parse_byte_range(header, total)
                else {
                    panic!("{header} 应可满足");
                };
                let capped = actual_end.min(actual_start.saturating_add(MAX_RANGE_BYTES - 1));
                assert_eq!((actual_start, capped), (start, end), "{header}");
            }
            "rejected" => {
                assert_eq!(
                    parse_byte_range(header, total),
                    ByteRange::Rejected,
                    "{header}"
                );
            }
            "ignore" => {
                assert_eq!(
                    parse_byte_range(header, total),
                    ByteRange::Ignore,
                    "{header}"
                );
            }
            other => panic!("未知 outcome：{other}"),
        }
    }
}

#[test]
fn resolves_only_media_inside_the_root() {
    let root = std::env::temp_dir().join(format!("axon-media-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&root).expect("建临时目录");
    let mut media = b"\0\0\0\x08ftyp".to_vec();
    media.extend_from_slice(b"0123456789");
    std::fs::write(root.join("clip.mp4"), &media).expect("写临时媒体");
    let root_text = root.to_string_lossy().to_string();
    let entry = resolve_media(&root_text, "clip.mp4").expect("可播放媒体");
    assert_eq!(entry.mime, "video/mp4");
    assert_eq!(entry.total, 18);
    assert!(!entry.download);
    assert!(entry.canonical.ends_with("clip.mp4"));
    assert!(resolve_media(&root_text, "../clip.mp4").is_none());
    assert!(resolve_media(&root_text, "unknown.bin").is_none());
    std::fs::remove_dir_all(&root).ok();
}

#[test]
fn resolves_download_attachments_with_magic_check() {
    let root = std::env::temp_dir().join(format!("axon-attach-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&root).expect("建临时目录");
    let mut apk = b"PK\x03\x04".to_vec();
    apk.extend_from_slice(b"0123456789");
    std::fs::write(root.join("app.apk"), &apk).expect("写临时 APK");
    std::fs::write(root.join("report.pdf"), b"%PDF-1.7\nbody").expect("写临时 PDF");
    std::fs::write(root.join("notes.md"), "# 说明\n正文").expect("写临时文档");
    std::fs::write(root.join("fake.apk"), b"not a zip").expect("写伪装 APK");
    let root_text = root.to_string_lossy().to_string();
    for (name, mime) in [
        ("app.apk", "application/vnd.android.package-archive"),
        ("report.pdf", "application/pdf"),
        ("notes.md", "text/markdown; charset=utf-8"),
    ] {
        let entry = resolve_media(&root_text, name).unwrap_or_else(|| panic!("{name}"));
        assert!(entry.download, "{name}");
        assert_eq!(entry.mime, mime, "{name}");
    }
    assert!(resolve_media(&root_text, "fake.apk").is_none());
    assert!(attachment_mime(std::path::Path::new("a.exe")).is_none());
    assert_eq!(
        attachment_disposition("报告 v1.apk"),
        "attachment; filename=\"__ v1.apk\"; filename*=UTF-8''%E6%8A%A5%E5%91%8A%20v1.apk"
    );
    std::fs::remove_dir_all(&root).ok();
}
