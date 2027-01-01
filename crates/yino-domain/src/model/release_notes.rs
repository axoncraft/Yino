//! 发布版本号规范化与更新摘要提取（桌面端与网关共用唯一口径）。

/// 规范化展示版本号：去除首尾空白及可选前导 `v` / `V`。
#[must_use]
pub fn normalize_version_tag(raw: &str) -> String {
    raw.trim().trim_start_matches(['v', 'V']).to_owned()
}

/// 从完整的 GitHub Release Markdown 正文中提取面向客户端展示的更新摘要。
///
/// - 新格式：只取 `\n---\n` + `<details>` 之前的 `## 更新说明` 段落；
/// - 旧模板格式：剔除安装方式、文件校验与平台产物表；若仅剩标题则返回空串；
/// - 最后按字符上限平滑截断，避免撑爆更新弹窗。
#[must_use]
pub fn extract_release_summary(raw: &str, max_chars: usize) -> String {
    let normalized = raw.replace("\r\n", "\n");
    let trimmed = normalized.trim();
    if trimmed.is_empty() {
        return String::new();
    }

    let without_details = strip_details_footer(trimmed);
    let body = extract_summary_heading(without_details)
        .unwrap_or_else(|| strip_legacy_install_tail(without_details));
    let collapsed = collapse_blank_lines(body.trim());
    if is_only_release_title(&collapsed) {
        return String::new();
    }
    truncate_release_notes(&collapsed, max_chars)
}

/// 按字符数上限截断文本（优先在换行处断开）。
#[must_use]
pub fn truncate_release_notes(raw: &str, max_chars: usize) -> String {
    let trimmed = raw.trim();
    if trimmed.chars().count() <= max_chars {
        return trimmed.to_owned();
    }
    let prefix: String = trimmed.chars().take(max_chars).collect();
    let cut = prefix
        .rfind('\n')
        .filter(|idx| *idx >= prefix.len() / 2)
        .map_or(prefix.as_str(), |idx| prefix[..idx].trim_end());
    format!("{cut}…")
}

fn strip_details_footer(text: &str) -> &str {
    if let Some((head, tail)) = text.split_once("\n---\n")
        && tail.trim_start().starts_with("<details")
    {
        return head.trim();
    }
    if let Some((head, _)) = text.split_once("\n<details") {
        return head.trim();
    }
    text
}

fn extract_summary_heading(text: &str) -> Option<&str> {
    let headings = [
        "## 更新说明",
        "### 更新说明",
        "## What's Changed",
        "### What's Changed",
    ];
    let mut start_after = None;
    for line_start in line_starts(text) {
        let rest = &text[line_start..];
        let line = rest.lines().next().unwrap_or_default().trim();
        if headings.contains(&line) {
            let after = line_start + rest.find('\n').map_or(rest.len(), |pos| pos + 1);
            start_after = Some(after);
            break;
        }
    }
    let start = start_after?;
    let tail = &text[start..];
    let end = find_section_end(tail).unwrap_or(tail.len());
    Some(tail[..end].trim())
}

fn strip_legacy_install_tail(text: &str) -> &str {
    let end = find_section_end(text).unwrap_or(text.len());
    text[..end].trim()
}

fn find_section_end(text: &str) -> Option<usize> {
    let stop_prefixes = [
        "## 安装方式",
        "### 安装方式",
        "## 文件校验",
        "### 文件校验",
        "## 平台支持",
        "### 平台支持",
        "## 平台产物",
        "### 平台产物",
        "<details",
    ];
    for offset in line_starts(text) {
        let line = text[offset..].lines().next().unwrap_or_default().trim();
        if line == "---" || stop_prefixes.iter().any(|prefix| line.starts_with(prefix)) {
            return Some(offset);
        }
    }
    None
}

fn line_starts(text: &str) -> Vec<usize> {
    let mut starts = vec![0];
    for (idx, ch) in text.char_indices() {
        if ch == '\n' && idx + 1 < text.len() {
            starts.push(idx + 1);
        }
    }
    starts
}

fn collapse_blank_lines(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut blank_run = 0usize;
    for line in text.lines() {
        if line.trim().is_empty() {
            blank_run += 1;
            if blank_run <= 1 && !out.is_empty() {
                out.push('\n');
            }
        } else {
            blank_run = 0;
            out.push_str(line.trim_end());
            out.push('\n');
        }
    }
    out.trim().to_owned()
}

fn is_only_release_title(text: &str) -> bool {
    let non_empty: Vec<&str> = text
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .collect();
    if non_empty.is_empty() {
        return true;
    }
    non_empty.len() == 1 && non_empty[0].starts_with('#')
}

#[cfg(test)]
mod tests {
    use super::{extract_release_summary, normalize_version_tag, truncate_release_notes};

    #[test]
    fn normalizes_leading_v_prefix() {
        assert_eq!(normalize_version_tag("v0.3.1"), "0.3.1");
        assert_eq!(normalize_version_tag("  V1.2.0 "), "1.2.0");
        assert_eq!(normalize_version_tag("0.3.1"), "0.3.1");
        assert_eq!(normalize_version_tag(""), "");
    }

    #[test]
    fn extracts_new_standard_summary_without_install_details() {
        let body = "\
## 更新说明

### Added
- **办公模式**：支持简洁视图

### Fixed
- **键盘体验**：修复上移空白

---

<details>
<summary>安装方式、文件校验与平台产物（v0.3.1）</summary>

### 安装方式
curl https://example.invalid | sh
</details>
";
        let summary = extract_release_summary(body, 4000);
        assert!(summary.contains("### Added"));
        assert!(summary.contains("支持简洁视图"));
        assert!(summary.contains("修复上移空白"));
        assert!(!summary.contains("## 更新说明"));
        assert!(!summary.contains("安装方式"));
        assert!(!summary.contains("<details>"));
    }

    #[test]
    fn strips_legacy_static_install_template_to_empty() {
        let legacy = "\
## Yino v0.3.1

### 安装方式
**macOS / Linux — 一键安装：**
```sh
curl -fsSL https://example.invalid | sh
```
";
        assert_eq!(extract_release_summary(legacy, 4000), "");
    }

    #[test]
    fn preserves_plain_changelog_notes_and_truncates_cleanly() {
        assert_eq!(
            extract_release_summary("修复多项问题", 4000),
            "修复多项问题"
        );
        let long = "第一行说明\n第二行说明\n第三行说明很长很长";
        let cut = truncate_release_notes(long, 12);
        assert!(cut.ends_with('…'));
        assert!(cut.chars().count() <= 13);
    }
}
