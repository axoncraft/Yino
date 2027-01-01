#!/usr/bin/env python3
"""Release Notes 单一事实源生成与防漂移门禁。

职责：
1. `render`: 从 `CHANGELOG.md` 提取目标版本段落，生成顶置更新摘要、折叠安装模板、
   真实产物文件名（无 `v` 前缀）与条件签名表的 Release 正文。
2. `check`: 校验 `CHANGELOG.md` 结构/链接/用户化用语、`.github/workflows/release.yml`
   契约，以及桌面/移动更新端的关键防回归不变量，杜绝后续漂移。
"""

from __future__ import annotations

import argparse
import datetime as dt
import re
import sys
from pathlib import Path

for _stream in (sys.stdout, sys.stderr):
    if hasattr(_stream, "reconfigure"):
        _stream.reconfigure(encoding="utf-8", errors="replace")

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_REPO_URL = "https://github.com/axoncraft/Yino"
RELEASE_HEADING_RE = re.compile(r"^## \[(\d+\.\d+\.\d+)\] - (\d{4}-\d{2}-\d{2})\s*$")
UNRELEASED_HEADING_RE = re.compile(r"^## \[Unreleased\]\s*$")
ANY_H2_RE = re.compile(r"^## ")
LINK_REF_RE = re.compile(r"^\[([^\]]+)\]:\s*(\S+)\s*$")
SEMVER_RE = re.compile(r"^\d+\.\d+\.\d+$")

# 面向用户的 CHANGELOG 禁止混入内部工程与单测术语。
FORBIDDEN_CHANGELOG_PATTERNS = (
    (re.compile(r"锁外\s*fsync", re.I), "避免暴露内部实现细节「锁外 fsync」"),
    (re.compile(r"人格读缓存"), "避免暴露内部实现细节「人格读缓存」"),
    (re.compile(r"健康审计\s*P\d", re.I), "避免暴露内部审计编号"),
    (re.compile(r"原子量"), "避免暴露测试并发实现细节「原子量」"),
    (re.compile(r"加锁串行"), "避免暴露测试并发实现细节「加锁串行」"),
    (re.compile(r"单测|单元测试"), "避免将内部单测改动写入用户发行说明"),
    (re.compile(r"\b(?:TODO|FIXME)\b"), "CHANGELOG 不得包含未完成标记"),
    (re.compile(r"\bcargo\s+(?:test|clippy|fmt)\b|\bpytest\b"), "CHANGELOG 不得包含内部构建/测试命令"),
)


def fail(message: str) -> None:
    print(f"::error::{message}", file=sys.stderr)
    raise SystemExit(1)


def normalize_version(raw: str) -> str:
    cleaned = raw.strip().lstrip("vV")
    if not SEMVER_RE.match(cleaned):
        fail(f"版本号必须为 x.y.z（可带前导 v）：{raw!r}")
    return cleaned


def parse_changelog(content: str) -> tuple[list[tuple[str, str, str]], dict[str, str], list[str]]:
    """解析 CHANGELOG：返回 ([(version, date, body)], link_refs, errors)。"""
    errors: list[str] = []
    lines = content.splitlines()
    has_unreleased = False
    seen_link_ref = False
    link_refs: dict[str, str] = {}
    versions: list[tuple[str, str, int, int]] = []

    current_ver: str | None = None
    current_date = ""
    current_start = 0

    for idx, line in enumerate(lines):
        ref_match = LINK_REF_RE.match(line)
        if ref_match:
            seen_link_ref = True
            if current_ver is not None:
                versions.append((current_ver, current_date, current_start, idx))
                current_ver = None
            key, url = ref_match.group(1), ref_match.group(2)
            if key in link_refs:
                errors.append(f"CHANGELOG.md:{idx + 1}: 重复的引用链接 [{key}]")
            link_refs[key] = url
            continue

        if seen_link_ref and line.strip():
            errors.append(f"CHANGELOG.md:{idx + 1}: 底部引用链接区后不得再出现正文内容：{line[:40]}")

        if UNRELEASED_HEADING_RE.match(line):
            has_unreleased = True
            if current_ver is not None:
                versions.append((current_ver, current_date, current_start, idx))
                current_ver = None
            continue

        rel_match = RELEASE_HEADING_RE.match(line)
        if rel_match:
            if current_ver is not None:
                versions.append((current_ver, current_date, current_start, idx))
            ver, date_str = rel_match.group(1), rel_match.group(2)
            try:
                dt.date.fromisoformat(date_str)
            except ValueError:
                errors.append(f"CHANGELOG.md:{idx + 1}: 非法发布日期 {date_str}")
            current_ver = ver
            current_date = date_str
            current_start = idx + 1
            continue

        if ANY_H2_RE.match(line):
            if current_ver is not None:
                versions.append((current_ver, current_date, current_start, idx))
                current_ver = None
            if line.strip() == "## 版本记录":
                errors.append(f"CHANGELOG.md:{idx + 1}: 请勿将「## 版本记录」插在版本条目与底部引用链接之间")

    if current_ver is not None:
        versions.append((current_ver, current_date, current_start, len(lines)))

    if not has_unreleased:
        errors.append("CHANGELOG.md: 缺少 `## [Unreleased]` 段落")
    if not versions:
        errors.append("CHANGELOG.md: 至少需要一个 `## [x.y.z] - YYYY-MM-DD` 发行段落")

    sections: list[tuple[str, str, str]] = []
    seen_versions: set[str] = set()
    for ver, date_str, start, end in versions:
        if ver in seen_versions:
            errors.append(f"CHANGELOG.md: 重复版本段落 [{ver}]")
        seen_versions.add(ver)
        body = "\n".join(lines[start:end]).strip()
        if not body:
            errors.append(f"CHANGELOG.md: 版本 [{ver}] 更新说明不能为空")
        for offset, body_line in enumerate(lines[start:end], start=start + 1):
            for pattern, reason in FORBIDDEN_CHANGELOG_PATTERNS:
                if pattern.search(body_line):
                    errors.append(f"CHANGELOG.md:{offset}: [{ver}] {reason}")
        sections.append((ver, date_str, body))

    if versions:
        latest_ver = sections[0][0]
        expected_unreleased = f"{DEFAULT_REPO_URL}/compare/v{latest_ver}...HEAD"
        if link_refs.get("Unreleased") != expected_unreleased:
            errors.append(
                f"CHANGELOG.md: [Unreleased] 链接应为 {expected_unreleased}，"
                f"当前为 {link_refs.get('Unreleased', '<缺失>')}"
            )
        for ver, _, _ in sections:
            url = link_refs.get(ver)
            if not url:
                errors.append(f"CHANGELOG.md: 缺少底部版本链接 [{ver}]")
            elif not url.startswith(f"{DEFAULT_REPO_URL}/"):
                errors.append(f"CHANGELOG.md: [{ver}] 链接必须指向 {DEFAULT_REPO_URL}/：{url}")

    return sections, link_refs, errors


def build_release_body(version: str, section_body: str, has_gpg_sig: bool) -> str:
    """生成 Release 正文：更新说明置顶，安装命令与产物表折叠收口。"""
    tag = f"v{version}"
    msi_name = f"yino-{version}-x86_64-pc-windows-msvc.msi"
    apk_name = f"yino-{version}-aarch64.apk"

    checksum_rows = ["| `SHA256SUMS` | 所有文件校验和 |"]
    if has_gpg_sig:
        checksum_rows.append("| `SHA256SUMS.asc` | GPG 分离签名 |")

    checksum_section = "\n".join(checksum_rows)
    verify_note = (
        "下载 `SHA256SUMS` 后运行："
        + ("\n```sh\nsha256sum --check SHA256SUMS\ngpg --verify SHA256SUMS.asc SHA256SUMS\n```"
           if has_gpg_sig
           else "\n```sh\nsha256sum --check SHA256SUMS\n```")
    )

    return (
        f"## 更新说明\n\n"
        f"{section_body.strip()}\n\n"
        f"---\n\n"
        f"<details>\n"
        f"<summary>安装方式、文件校验与平台产物（{tag}）</summary>\n\n"
        f"### 安装方式\n\n"
        f"**macOS / Linux 一键安装：**\n"
        f"```sh\n"
        f"curl -fsSL https://raw.githubusercontent.com/axoncraft/Yino/master/scripts/install.sh | sh\n"
        f"```\n\n"
        f"**Windows PowerShell 一键安装：**\n"
        f"```powershell\n"
        f"irm https://raw.githubusercontent.com/axoncraft/Yino/master/scripts/install.ps1 | iex\n"
        f"```\n\n"
        f"**Windows MSI 安装包：**\n"
        f"下载下方 `{msi_name}` 双击安装。\n\n"
        f"**macOS .pkg 安装包：**\n"
        f"下载下方对应架构的 `.pkg` 文件双击安装。\n\n"
        f"**Linux .deb 安装包：**\n"
        f"```sh\n"
        f"sudo dpkg -i yino-{version}-*.deb\n"
        f"```\n\n"
        f"**Android APK：**\n"
        f"下载 `{apk_name}` 安装；首次安装需在系统设置里允许该应用安装未知来源。\n\n"
        f"**Homebrew：**\n"
        f"```sh\n"
        f"brew tap axoncraft/tap\n"
        f"brew install yino\n"
        f"```\n\n"
        f"### 文件校验\n\n"
        f"{verify_note}\n\n"
        f"### 平台产物\n\n"
        f"产物按**后端（CLI / Daemon）**与**桌面端（GUI）**分开打包，按需下载：\n\n"
        f"| 文件 | 平台 |\n"
        f"|------|------|\n"
        f"| `yino-{version}-x86_64-pc-windows-msvc.zip` | Windows x64 后端 (portable) |\n"
        f"| `yino-desktop-{version}-x86_64-pc-windows-msvc.zip` | Windows x64 桌面端 (GUI) |\n"
        f"| `{msi_name}` | Windows x64 安装包 (后端 + 桌面端) |\n"
        f"| `yino-{version}-aarch64-apple-darwin.tar.gz` | macOS Apple Silicon 后端 |\n"
        f"| `yino-desktop-{version}-aarch64-apple-darwin.tar.gz` | macOS Apple Silicon 桌面端 |\n"
        f"| `yino-{version}-x86_64-apple-darwin.tar.gz` | macOS Intel 后端 |\n"
        f"| `yino-desktop-{version}-x86_64-apple-darwin.tar.gz` | macOS Intel 桌面端 |\n"
        f"| `yino-{version}-x86_64-unknown-linux-gnu.tar.gz` | Linux x64 后端 (glibc) |\n"
        f"| `yino-desktop-{version}-x86_64-unknown-linux-gnu.tar.gz` | Linux x64 桌面端 |\n"
        f"| `yino-{version}-aarch64-unknown-linux-gnu.tar.gz` | Linux ARM64 后端 |\n"
        f"| `yino-desktop-{version}-aarch64-unknown-linux-gnu.tar.gz` | Linux ARM64 桌面端 |\n"
        f"| `yino-{version}-x86_64-unknown-linux-musl.tar.gz` | Linux x64 后端 (musl/静态链接，仅后端) |\n"
        f"| `yino-{version}-x86_64-unknown-linux-gnu.deb` | Linux x64 (.deb, 后端) |\n"
        f"| `yino-{version}-aarch64-unknown-linux-gnu.deb` | Linux ARM64 (.deb, 后端) |\n"
        f"| `yino-{version}-aarch64-apple-darwin.pkg` | macOS Apple Silicon (.pkg, 后端) |\n"
        f"| `yino-{version}-x86_64-apple-darwin.pkg` | macOS Intel (.pkg, 后端) |\n"
        f"| `{apk_name}` | Android (aarch64, 移动端) |\n"
        f"{checksum_section}\n\n"
        f"</details>\n"
    )


def check_release_workflow(root: Path) -> list[str]:
    path = root / ".github" / "workflows" / "release.yml"
    if not path.is_file():
        return [f"缺少工作流文件：{path.relative_to(root)}"]
    text = path.read_text(encoding="utf-8")
    errors: list[str] = []
    if "tools/release-notes.py render" not in text:
        errors.append("release.yml: 必须调用 tools/release-notes.py render 生成 Release 正文")
    if "tools/release-notes.py check" not in text:
        errors.append("release.yml: 必须调用 tools/release-notes.py check --require-version 守卫 CHANGELOG")
    if "body_path:" not in text:
        errors.append("release.yml: 发布步骤必须使用 body_path 传入生成的 Release 正文，不得写死静态模板")
    if "yino-${{ github.ref_name }}-" in text:
        errors.append("release.yml: 禁止用 github.ref_name（带 v）拼装安装包文件名")
    if "| `SHA256SUMS.asc` |" in text:
        errors.append("release.yml: 禁止在工作流里无条件写死 SHA256SUMS.asc 表格行")
    return errors


def check_client_invariants(root: Path) -> list[str]:
    """守卫桌面端与移动端更新界面的已修复契约，避免回归漂移。"""
    errors: list[str] = []
    checks: tuple[tuple[str, str, bool, str], ...] = (
        (
            "crates/yino-desktop/ui/src/tray/TrayMenuApp.tsx",
            "v{state.updateVersion}",
            False,
            "托盘菜单不得直接拼接 `v{state.updateVersion}`，必须先剥离前导 v",
        ),
        (
            "crates/yino-desktop/ui/src/tray/TrayMenuApp.tsx",
            "version: '0.",
            False,
            "托盘菜单初始占位版本不得写死具体版本号，留空等待后端下发，避免发版漂移",
        ),
        (
            "crates/yino-desktop/ui/src/components/UpdateDialog.tsx",
            "snapshot.hasChecked",
            True,
            "桌面更新弹窗必须区分 hasChecked，避免未检测时误报「已是最新版本」",
        ),
        (
            "crates/yino-mobile/ui/src/components/MobileUpdateHint.tsx",
            "-&gt;",
            False,
            "移动端更新提示不得使用 ASCII `->` 箭头",
        ),
        (
            "crates/yino-mobile/ui/src/components/MobileUpdateHint.tsx",
            "MobileBottomSheet",
            False,
            "移动端更新确认弹窗应使用居中卡片，不应退回 BottomSheet",
        ),
        (
            "crates/yino-mobile/ui/src/components/MobileSettingsSections.tsx",
            "update.result.latest}",
            False,
            "移动端关于页必须规范化最新版本号，不得直接输出原始 tag",
        ),
        (
            "crates/yino-mobile/gen/android/app/src/main/java/com/yino/mobile/YinoUpdateCheck.kt",
            "\"发现新版本 v$latest\"",
            False,
            "Android 后台更新通知应与 UI 口径一致，不额外加 v 前缀",
        ),
        (
            "crates/yino-desktop/src/desktop_shell.rs",
            "show_update_dialog(",
            False,
            "托盘检查更新必须统一拉起主窗口 UpdateDialog，不得退回系统原生模态框",
        ),
    )
    for rel_path, token, must_exist, reason in checks:
        path = root / rel_path
        if not path.is_file():
            errors.append(f"缺少客户端文件：{rel_path}")
            continue
        text = path.read_text(encoding="utf-8")
        found = token in text
        if must_exist and not found:
            errors.append(f"{rel_path}: {reason}")
        if not must_exist and found:
            errors.append(f"{rel_path}: {reason}")
    return errors


def cmd_render(args: argparse.Namespace) -> int:
    version = normalize_version(args.version)
    changelog_path = Path(args.changelog)
    if not changelog_path.is_file():
        fail(f"找不到 CHANGELOG 文件：{changelog_path}")
    raw = changelog_path.read_text(encoding="utf-8")
    sections, _, errors = parse_changelog(raw)
    if errors:
        fail("CHANGELOG 校验未通过：\n" + "\n".join(errors))
    matched = next((item for item in sections if item[0] == version), None)
    if matched is None:
        fail(f"CHANGELOG.md 中未找到版本 [{version}] 的发行说明")

    has_gpg_sig = args.has_gpg_sig
    if args.dist_dir:
        dist_root = Path(args.dist_dir)
        if not dist_root.is_dir():
            fail(f"产物目录不存在：{dist_root}")
        has_gpg_sig = (dist_root / "SHA256SUMS.asc").is_file()
        required = (
            f"yino-{version}-x86_64-pc-windows-msvc.msi",
            f"yino-{version}-aarch64.apk",
        )
        for name in required:
            if not (dist_root / name).is_file():
                fail(f"产物目录缺少正文引用的安装包：{name}")

    rendered = build_release_body(version, matched[2], has_gpg_sig=has_gpg_sig)
    if args.output:
        out = Path(args.output)
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(rendered, encoding="utf-8", newline="\n")
        print(f"rendered release notes for v{version} -> {out} (gpg_sig={has_gpg_sig})")
    else:
        sys.stdout.write(rendered)
    return 0


def cmd_check(args: argparse.Namespace) -> int:
    root = Path(args.repo_root).resolve()
    changelog_path = root / "CHANGELOG.md"
    if not changelog_path.is_file():
        fail("缺少根级 CHANGELOG.md")
    raw_bytes = changelog_path.read_bytes()
    if raw_bytes.startswith(b"\xef\xbb\xbf"):
        fail("CHANGELOG.md 不得包含 UTF-8 BOM")
    sections, _, errors = parse_changelog(raw_bytes.decode("utf-8"))
    if args.require_version:
        req = normalize_version(args.require_version)
        if not any(item[0] == req for item in sections):
            errors.append(f"CHANGELOG.md: 发布版本 [{req}] 缺少对应发行说明")
    errors.extend(check_release_workflow(root))
    errors.extend(check_client_invariants(root))
    if errors:
        fail("发布规范与防漂移门禁未通过：\n" + "\n".join(errors))
    print(f"release checks ok: {len(sections)} changelog release(s) verified")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)

    p_render = sub.add_parser("render", help="渲染 GitHub Release 正文")
    p_render.add_argument("--version", required=True, help="目标版本号（x.y.z 或 vx.y.z）")
    p_render.add_argument("--changelog", default=str(REPO_ROOT / "CHANGELOG.md"))
    p_render.add_argument("--dist-dir", default="", help="产物目录；用于校验文件名并检测 SHA256SUMS.asc")
    p_render.add_argument("--has-gpg-sig", action="store_true", help="无 dist-dir 时显式声明存在 SHA256SUMS.asc")
    p_render.add_argument("--output", default="", help="输出文件路径；省略则打印到 stdout")
    p_render.set_defaults(func=cmd_render)

    p_check = sub.add_parser("check", help="执行 CHANGELOG、Release 工作流与客户端契约门禁")
    p_check.add_argument("--repo-root", default=str(REPO_ROOT))
    p_check.add_argument("--require-version", default="", help="要求 CHANGELOG 必须包含该版本")
    p_check.set_defaults(func=cmd_check)

    args = parser.parse_args()
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
