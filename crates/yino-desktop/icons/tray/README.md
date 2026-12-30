# 托盘菜单图形

三枚系统托盘图标为预栅格化的 32×32 原始 RGBA 资源。两套墨色分浅色菜单与深色菜单：
原生菜单跟随的是系统主题而不是应用主题，深色菜单上深墨图标会不可见，因此按菜单底色各出一套，
运行期按窗口主题选择，并在主题切换时重建菜单（见 `src/desktop_shell.rs`）。

| 用途 | 浅色菜单（深墨） | 深色菜单（浅墨） |
|---|---|---|
| 显示主界面 | `show-on-light.rgba` | `show-on-dark.rgba` |
| 检查更新 | `update-on-light.rgba` | `update-on-dark.rgba` |
| 退出 | `quit-on-light.rgba` | `quit-on-dark.rgba` |

## 格式

32×32 原始 RGBA：每像素按 R、G、B、A 四字节，行优先，自上而下，共 4096 字节。
直接交给 `tauri::image::Image::new_owned`，**因此不需要任何图像解码依赖**，也不随构建期新增 crate。
墨色取值：浅色菜单用深墨 `#1F1F1F`，深色菜单用浅墨 `#E8E8E8`。

## 再生成方法

1. 使用 `viewBox="0 0 16 16"`、`width/height=32` 的矢量 SVG 画布绘制对应图标（描边类线宽 1，填充类按比例居中）。
2. 用画布栅格化成 32×32 位图，再把像素导成原始 RGBA。
   窗体自身的 WebView 就能做这件事：用 `tools/cdp-eval.ps1` 执行一段 canvas 栅格化并读回像素，
   无需引入构建期图形依赖。
3. 逐字节写入 `*-on-light.rgba` 与 `*-on-dark.rgba`；尺寸由
   `desktop_shell.rs` 的测试 `tray_icon_assets_match_the_declared_size` 守住。
