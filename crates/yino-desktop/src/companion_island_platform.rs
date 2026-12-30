//! 悬浮球的跨平台能力探测与基础几何类型（纯计算，无 GUI 依赖）。
//!
//! Windows、macOS 与 Linux X11 支持独立透明置顶浮窗的精确定位；
//! Linux Wayland 合成器禁止客户端自行定位顶层浮窗，本模块在运行期探测并显式汇报，
//! 由设置页向用户诚实展示原因并安全关闭浮窗开关，绝不静默失效。

use serde::{Deserialize, Serialize};

/// 透明窗口四周预留的阴影安全边距（逻辑像素），与 `.shadow-island` 扩散半径匹配避免裁切。
pub const WINDOW_SHADOW_PAD: f64 = 18.0;
/// 悬浮球与屏幕工作区边缘的视觉呼吸间距（逻辑像素）。
pub const EDGE_MARGIN: f64 = 6.0;

/// 展开态抽屉最小内容宽度（逻辑像素）。
pub const EXPANDED_MIN_WIDTH: f64 = 360.0;
/// 展开态抽屉默认内容宽度（逻辑像素）。
pub const EXPANDED_DEFAULT_WIDTH: f64 = 396.0;
/// 展开态抽屉最大内容宽度（逻辑像素）。
pub const EXPANDED_MAX_WIDTH: f64 = 760.0;
/// 展开态抽屉默认内容宽度别名（兼容既有引用）。
pub const EXPANDED_WIDTH: f64 = EXPANDED_DEFAULT_WIDTH;
/// 展开态抽屉最小内容高度（逻辑像素，确保空对话也可完整容纳两列模型/推理等级菜单）。
pub const EXPANDED_MIN_HEIGHT: f64 = 300.0;
/// 展开态抽屉默认内容高度（逻辑像素）。
pub const EXPANDED_DEFAULT_HEIGHT: f64 = 368.0;
/// 展开态抽屉最大内容高度（逻辑像素）。
pub const EXPANDED_MAX_HEIGHT: f64 = 860.0;

/// 边缘探头态窗口宽度（逻辑像素，紧贴屏边无阴影外边距）。
pub const TUCK_PEEK_WIDTH: f64 = 28.0;
/// 边缘探头态窗口高度（逻辑像素）。
pub const TUCK_PEEK_HEIGHT: f64 = 56.0;

/// 消息横幅固定内容宽度（逻辑像素）。
pub const ALERT_WIDTH: f64 = 316.0;
/// 消息横幅最小内容高度（逻辑像素）。
pub const ALERT_MIN_HEIGHT: f64 = 68.0;
/// 消息横幅默认内容高度（逻辑像素）。
pub const ALERT_DEFAULT_HEIGHT: f64 = 80.0;
/// 消息横幅最大内容高度（逻辑像素）。
pub const ALERT_MAX_HEIGHT: f64 = 132.0;

/// 当前桌面平台的独立悬浮球浮窗支持结论。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IslandCapability {
    /// 是否支持独立系统级浮窗精确定位。
    pub supported: bool,
    /// 当前操作系统或显示协议标识（`windows` / `macos` / `linux-x11` / `linux-wayland`）。
    pub platform: String,
    /// 不支持时的中文原因说明；支持时为 `None`。
    pub reason: Option<String>,
}

/// 逻辑像素坐标系下的屏幕工作区（已扣除任务栏 / 菜单栏 / Dock）。
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct WorkAreaRect {
    /// 左上角 X（逻辑像素）。
    pub x: f64,
    /// 左上角 Y（逻辑像素）。
    pub y: f64,
    /// 工作区宽度（逻辑像素）。
    pub width: f64,
    /// 工作区高度（逻辑像素）。
    pub height: f64,
}

/// 独立悬浮球窗口的目标逻辑几何。
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct IslandWindowFrame {
    /// 窗口外框左上角 X（逻辑像素）。
    pub x: f64,
    /// 窗口外框左上角 Y（逻辑像素）。
    pub y: f64,
    /// 窗口内容总宽（含阴影安全边距，逻辑像素）。
    pub width: f64,
    /// 窗口内容总高（含阴影安全边距，逻辑像素）。
    pub height: f64,
}

/// 收起态窗口的内容贴合规格（由前端实测轻气泡尺寸与扇形可见状态上报）。
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct CollapsedFrameSpec {
    /// 扇形能力球是否展开（指针悬停悬浮球）。
    pub fan_open: bool,
    /// 是否有扇形浮动标签正在显示（悬停或键盘聚焦某枚能力球）。
    pub fan_label: bool,
    /// 轻气泡实测外宽（无轻气泡或尺寸未就绪时为 `None`）。
    pub bubble_width: Option<f64>,
    /// 轻气泡实测外高（无轻气泡或尺寸未就绪时为 `None`）。
    pub bubble_height: Option<f64>,
}

/// 悬浮球当前的视觉形态（四态：收起 / 边缘探头 / 横幅 / 展开抽屉）。
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum IslandSurfaceMode {
    /// 收起态头像悬浮球（头顶轻气泡与悬停 3 键条按需浮出）。
    Collapsed {
        /// 为真表示从边缘探头态因鼠标悬停原位滑出，水平贴合对应屏边以防悬停抖动。
        edge_peek: bool,
        /// 当前可见元素的内容外扩规格，窗口外框仅紧贴这些内容。
        spec: CollapsedFrameSpec,
    },
    /// 边缘探头态（紧贴最近左/右屏边，零阴影外边距）。
    Tucked,
    /// 紧凑消息横幅态（接管系统通知时弹出，不抢焦点）。
    Alert {
        /// 请求的消息横幅内容高度（会被夹取到安全范围）。
        content_height: f64,
    },
    /// 展开态抽屉面板，附带请求的内容宽度与高度（逻辑像素）。
    Expanded {
        /// 请求的抽屉内容宽度（为空时使用偏好或默认宽度）。
        content_width: Option<f64>,
        /// 请求的抽屉内容高度（会被夹取到安全范围）。
        content_height: f64,
    },
}

/// 探测当前运行环境的独立浮窗能力。
#[must_use]
pub fn detect_capability() -> IslandCapability {
    #[cfg(target_os = "windows")]
    {
        IslandCapability {
            supported: true,
            platform: "windows".to_owned(),
            reason: None,
        }
    }
    #[cfg(target_os = "macos")]
    {
        IslandCapability {
            supported: true,
            platform: "macos".to_owned(),
            reason: None,
        }
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        detect_linux_capability(
            std::env::var("XDG_SESSION_TYPE").ok().as_deref(),
            std::env::var("WAYLAND_DISPLAY").ok().as_deref(),
            std::env::var("DISPLAY").ok().as_deref(),
        )
    }
}

/// Linux 会话类型能力判定（纯函数，便于跨平台单测）。
#[must_use]
pub fn detect_linux_capability(
    xdg_session_type: Option<&str>,
    wayland_display: Option<&str>,
    x11_display: Option<&str>,
) -> IslandCapability {
    let session = xdg_session_type
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase();
    let has_wayland = wayland_display.is_some_and(|value| !value.trim().is_empty());
    let has_x11 = x11_display.is_some_and(|value| !value.trim().is_empty());
    let is_wayland = session == "wayland" || (session.is_empty() && has_wayland && !has_x11);
    if is_wayland {
        return IslandCapability {
            supported: false,
            platform: "linux-wayland".to_owned(),
            reason: Some(
                "当前 Linux Wayland 合成器不允许应用精确定位独立置顶浮窗，已自动关闭悬浮球（切换到 X11 会话即可启用）".to_owned(),
            ),
        };
    }
    IslandCapability {
        supported: true,
        platform: "linux-x11".to_owned(),
        reason: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn linux_wayland_reports_unsupported_with_clear_reason() {
        let wayland = detect_linux_capability(Some("wayland"), Some("wayland-0"), Some(":0"));
        assert!(!wayland.supported);
        assert_eq!(wayland.platform, "linux-wayland");
        assert!(
            wayland
                .reason
                .as_deref()
                .is_some_and(|text| text.contains("Wayland"))
        );

        let x11 = detect_linux_capability(Some("x11"), None, Some(":0"));
        assert!(x11.supported);
        assert_eq!(x11.platform, "linux-x11");
        assert!(x11.reason.is_none());
    }
}
