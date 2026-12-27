#!/usr/bin/env python3
"""感知 Axon Mobile 会话外链直达与二维码长按识别机制的完整性。

跨会话时先跑这条命令，不必依赖对话记忆：
    python tools/mobile-deeplink-doctor.py
    python tools/mobile-deeplink-doctor.py --json

只做只读核验，不修改任何文件或运行态。
"""

import argparse
import json
import os
import re
import shutil
import subprocess
import xml.etree.ElementTree as ET
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
MOBILE = REPO / "crates" / "axon-mobile"
CORE = REPO / "packages" / "axon-ui-core"
WEB_SCHEMES = {"http", "https"}
SYSTEM_SCHEMES = {"mailto", "tel"}
ANDROID_NS = "{http://schemas.android.com/apk/res/android}"


def read_text(path):
    return path.read_text(encoding="utf-8") if path.exists() else ""


def extract_schemes():
    rust = read_text(MOBILE / "src/commands/connection.rs")
    rust_block = re.search(r"const EXTERNAL_URL_SCHEMES:[^=]*=\s*\[(.*?)\];", rust, re.S)
    rust_schemes = re.findall(r'"([a-z0-9.+-]+)"', rust_block.group(1)) if rust_block else []

    ui = read_text(CORE / "src/conversation/openWebLink.ts")
    ui_block = re.search(r"export const EXTERNAL_APP_SCHEMES\s*=\s*\[(.*?)\]\s*as const", ui, re.S)
    ui_schemes = re.findall(r"'([a-z0-9.+-]+)'", ui_block.group(1)) if ui_block else []

    manifest = MOBILE / "gen/android/app/src/main/AndroidManifest.xml"
    android_schemes = []
    manifest_errors = []
    if manifest.exists():
        root = ET.parse(manifest).getroot()
        for intent in root.findall("./queries/intent"):
            datas = intent.findall("data")
            if len(datas) > 1:
                manifest_errors.append("Android <queries><intent> 含多个 <data>，安装会报 INSTALL_PARSE_FAILED_MANIFEST_MALFORMED")
            for data in intent.findall("data"):
                scheme = data.get(f"{ANDROID_NS}scheme")
                if scheme:
                    android_schemes.append(scheme)

    plist = MOBILE / "Info.plist"
    ios_schemes = []
    if plist.exists():
        root = ET.parse(plist).getroot()
        children = list(root.find("dict"))
        for idx, child in enumerate(children[:-1]):
            if (child.tag == "key" and child.text == "LSApplicationQueriesSchemes"
                    and children[idx + 1].tag == "array"):
                ios_schemes = [s.text for s in children[idx + 1].findall("string") if s.text]
                break

    return {
        "rust": sorted(rust_schemes),
        "ui": sorted(ui_schemes),
        "android": sorted(set(android_schemes)),
        "ios": sorted(ios_schemes),
        "manifest_errors": manifest_errors,
    }


def check_wiring():
    checks = {
        "markdown_inline_open_link": "openLink" in read_text(
            CORE / "src/components/conversation/MarkdownInline.tsx"
        ),
        "markdown_art_injects_open_link": "openLink" in read_text(
            CORE / "src/components/conversation/Markdown.tsx"
        ),
        "qr_frame_decoder": "createQrFrameDecoder" in read_text(
            MOBILE / "ui/src/layout/nativeBridge.ts"
        ),
        "qr_decode_on_long_press": "decodeQrFromImage" in read_text(
            MOBILE / "ui/src/App.tsx"
        ),
        "external_link_confirm": "setExternalLinkConfirm" in read_text(
            MOBILE / "ui/src/App.tsx"
        ),
        "open_link_sheet": (MOBILE / "ui/src/components/MobileOpenLinkSheet.tsx").exists(),
    }
    return checks


def find_mumu_cli():
    env_root = os.environ.get("MUMU_ROOT")
    bases = [Path(env_root)] if env_root else []
    program_dirs = {os.environ[v] for v in ("ProgramFiles", "ProgramFiles(x86)") if os.environ.get(v)}
    if os.name == "nt":
        for letter in "CDEFGH":
            drive = Path(f"{letter}:\\")
            if drive.exists():
                program_dirs.add(str(drive / "Program Files"))
                program_dirs.add(str(drive / "Program Files (x86)"))
    for base_str in sorted(program_dirs):
        base = Path(base_str)
        bases += [base / "Netease" / "MuMu Player 12", base / "MuMuPlayer-12.0"]
    for base in bases:
        candidate = base / "nx_main" / "mumu-cli.exe"
        if candidate.exists():
            return candidate
    return None


def run(cmd):
    try:
        return subprocess.run(cmd, capture_output=True, text=True, timeout=15, encoding="utf-8", errors="replace")
    except (OSError, subprocess.TimeoutExpired):
        return None


def check_emulator():
    cli = find_mumu_cli()
    result = {"available": cli is not None, "cli": str(cli) if cli else None, "instances": [], "adb": None, "app": None}
    if cli is None:
        return result
    info = run([str(cli), "info", "--vmindex", "all"])
    if info and info.returncode == 0:
        try:
            data = json.loads(info.stdout)
            result["instances"] = [
                {"index": v.get("index"), "name": v.get("name"),
                 "android": v.get("android_version"), "started": v.get("is_android_started"),
                 "state": v.get("player_state"), "adb_port": v.get("adb_port")}
                for v in data.values() if isinstance(v, dict)
            ]
        except json.JSONDecodeError:
            pass
    adb = cli.parent / "adb.exe"
    if not adb.exists():
        return result
    devices = run([str(adb), "devices"])
    lines = [ln for ln in (devices.stdout or "").splitlines()[1:] if "\tdevice" in ln] if devices else []
    result["adb"] = [ln.split("\t")[0] for ln in lines]
    if result["adb"]:
        serial = result["adb"][0]
        ver = run([str(adb), "-s", serial, "shell", "dumpsys", "package", "com.axon.mobile"])
        if ver:
            m = re.search(r"versionName=(\S+)", ver.stdout or "")
            result["app"] = {"installed": "versionName=" in (ver.stdout or ""), "version": m.group(1) if m else None}
    return result


def doctor():
    schemes = extract_schemes()
    app_schemes = set(schemes["ui"]) | SYSTEM_SCHEMES
    expected_platform = set(schemes["ui"]) - SYSTEM_SCHEMES
    issues = []
    if set(schemes["rust"]) != (app_schemes | WEB_SCHEMES):
        issues.append(f"Rust 白名单与前端不一致: {sorted((app_schemes | WEB_SCHEMES) ^ set(schemes['rust']))}")
    if set(schemes["android"]) != expected_platform:
        issues.append(f"Android queries 与前端不一致: {sorted(expected_platform ^ set(schemes['android']))}")
    if set(schemes["ios"]) != expected_platform:
        issues.append(f"iOS LSApplicationQueriesSchemes 与前端不一致: {sorted(expected_platform ^ set(schemes['ios']))}")
    wiring = check_wiring()
    issues += [f"缺失接线: {k}" for k, ok in wiring.items() if not ok]
    issues += schemes["manifest_errors"]
    return {
        "ok": not issues,
        "schemes": schemes,
        "wiring": wiring,
        "emulator": check_emulator(),
        "issues": issues,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--json", action="store_true", help="输出结构化 JSON")
    args = parser.parse_args()
    result = doctor()
    if args.json:
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return
    s = result["schemes"]
    e = result["emulator"]
    print(f"机制完整性: {'OK' if result['ok'] else '有缺口'}")
    print(f"白名单: Rust {len(s['rust'])} / 前端 {len(s['ui'])} / Android {len(s['android'])} / iOS {len(s['ios'])}")
    print(f"前端接线: {sum(result['wiring'].values())}/{len(result['wiring'])}")
    started = [f"{i['index']}:{i['name']}({i['android']})" for i in e["instances"] if i["started"]]
    print(f"MuMu: {'在线 ' + ', '.join(started) if started else '未启动'} | adb={','.join(e['adb'] or [])} | com.axon.mobile={e['app']}")
    for issue in result["issues"]:
        print(f"  ! {issue}")


if __name__ == "__main__":
    main()
