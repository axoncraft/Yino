//! 悬浮球浮窗与唤醒词的客户端偏好模型。
//!
//! 这些字段属于桌面外壳级体验偏好（与后端 Agent 运行配置 `config.toml` 无关），
//! 随 [`crate::connection::store::ClientLayer`] 落盘在 `~/.yino-desktop/desktop-state.v2.json`。
//! 生动度恒为 L2 并随形象资产自动无感降级，因此不对外暴露档位开关。

use std::collections::HashSet;

use serde::{Deserialize, Serialize};

/// 单条唤醒词的字符上限，防止误粘贴整段文本。
pub const MAX_WAKE_WORD_CHARS: usize = 32;
/// 唤醒词总条数上限。
pub const MAX_WAKE_WORDS: usize = 20;

/// 自由摆放坐标万分比下限（0%，完整贴合工作区边界）。
pub const MIN_FREE_COORD_PERMILLE: u16 = 0;
/// 自由摆放坐标万分比上限（100%，完整贴合工作区边界）。
pub const MAX_FREE_COORD_PERMILLE: u16 = 10_000;

/// 展开态抽屉自定义内容最小宽度（逻辑像素）。
pub const MIN_DRAWER_WIDTH: u16 = 360;
/// 展开态抽屉自定义内容最大宽度（逻辑像素）。
pub const MAX_DRAWER_WIDTH: u16 = 760;
/// 展开态抽屉自定义内容最小高度（逻辑像素）。
pub const MIN_DRAWER_HEIGHT: u16 = 300;
/// 展开态抽屉自定义内容最大高度（逻辑像素）。
pub const MAX_DRAWER_HEIGHT: u16 = 860;

/// 展开态抽屉持久化尺寸（逻辑内容像素，不含透明阴影安全边距）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DrawerSize {
    /// 内容区宽度（逻辑像素）。
    pub width: u16,
    /// 内容区高度（逻辑像素）。
    pub height: u16,
}

impl DrawerSize {
    /// 夹取尺寸到安全区间。
    #[must_use]
    pub const fn clamped(self) -> Self {
        let width = if self.width < MIN_DRAWER_WIDTH {
            MIN_DRAWER_WIDTH
        } else if self.width > MAX_DRAWER_WIDTH {
            MAX_DRAWER_WIDTH
        } else {
            self.width
        };
        let height = if self.height < MIN_DRAWER_HEIGHT {
            MIN_DRAWER_HEIGHT
        } else if self.height > MAX_DRAWER_HEIGHT {
            MAX_DRAWER_HEIGHT
        } else {
            self.height
        };
        Self { width, height }
    }
}

/// 浮窗专属全局唤出热键预设档。
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum QuickShortcutPreset {
    /// 关闭专属热键。
    Off,
    /// `Alt + Shift + Space`（默认，避开 Windows 系统菜单冲突）。
    #[default]
    AltShiftSpace,
    /// `Ctrl + Shift + Space`。
    CtrlShiftSpace,
    /// `Alt + Space`。
    AltSpace,
}

impl QuickShortcutPreset {
    /// 转换为 Tauri global-shortcut 加速器字符串；`Off` 返回 `None`。
    #[must_use]
    pub const fn as_accelerator(self) -> Option<&'static str> {
        match self {
            Self::Off => None,
            Self::AltShiftSpace => Some("alt+shift+space"),
            Self::CtrlShiftSpace => Some("ctrl+shift+space"),
            Self::AltSpace => Some("alt+space"),
        }
    }
}

/// 悬浮球自由二维坐标（相对当前显示器工作区可移动区间的万分比双射）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FreePosition {
    /// 水平相对位置（`0..=10000`）。
    pub x_permille: u16,
    /// 垂直相对位置（`0..=10000`）。
    pub y_permille: u16,
}

impl FreePosition {
    /// 夹取坐标至 `0..=10000` 安全区间。
    #[must_use]
    pub const fn clamped(self) -> Self {
        let x = if self.x_permille > MAX_FREE_COORD_PERMILLE {
            MAX_FREE_COORD_PERMILLE
        } else {
            self.x_permille
        };
        let y = if self.y_permille > MAX_FREE_COORD_PERMILLE {
            MAX_FREE_COORD_PERMILLE
        } else {
            self.y_permille
        };
        Self {
            x_permille: x,
            y_permille: y,
        }
    }
}

/// 悬浮球接收消息时的本地提示音风格。
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum IslandNotificationSound {
    /// 水滴气泡（轻快上扬水滴音，默认）。
    #[default]
    Bubble,
    /// 轻叩双响（类似经典即时通讯提示）。
    Knock,
    /// 清脆双音（现代桌面上升五度清音）。
    Chime,
    /// 柔铃提醒（温和玻璃铃声）。
    Bell,
    /// 静音（仅展示悬浮球接收微动画）。
    Off,
}

impl IslandNotificationSound {
    /// 归一化外部字符串；未知值安全回落为 `Bubble`。
    #[must_use]
    pub fn from_token(raw: &str) -> Self {
        match raw.trim().to_ascii_lowercase().as_str() {
            "knock" => Self::Knock,
            "chime" => Self::Chime,
            "bell" => Self::Bell,
            "off" => Self::Off,
            _ => Self::Bubble,
        }
    }
}

/// 悬浮球与唤醒词偏好。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct IslandPreferences {
    /// 是否启用独立系统级悬浮球浮窗。
    pub enabled: bool,
    /// 是否允许通过鼠标拖拽悬浮球自由摆放。
    pub draggable: bool,
    /// 悬浮球接收消息时的本地提示音风格。
    pub notification_sound: IslandNotificationSound,
    /// 是否开启语音唤醒词直通悬浮球通话。
    pub wake_word_enabled: bool,
    /// 唤醒词列表（系统设置中一行一个，已去空白与去重）。
    pub wake_words: Vec<String>,
    /// 浮窗专属全局唤出热键预设档。
    pub quick_shortcut: QuickShortcutPreset,
    /// 进入主窗口默认自动贴边隐藏；开启本项后桌面待机静息时也自动贴边探头隐藏。
    pub auto_sleep: bool,
    /// 上次停靠的显示器标识（隐式记忆）。
    pub monitor_id: Option<String>,
    /// 悬浮球自由坐标（隐式记忆）。
    pub assistant_position: Option<FreePosition>,
    /// 展开态抽屉自定义内容尺寸（隐式记忆）。
    pub drawer_size: Option<DrawerSize>,
    /// 抽屉顶栏图钉态（隐式记忆，钉住后失焦不自动收起）。
    pub drawer_pinned: bool,
    /// 临时勿扰截止时间戳（毫秒，隐式记忆）。
    pub dnd_until_ms: Option<u64>,
}

impl Default for IslandPreferences {
    fn default() -> Self {
        Self {
            enabled: true,
            draggable: true,
            notification_sound: IslandNotificationSound::Bubble,
            wake_word_enabled: false,
            wake_words: default_wake_words(),
            quick_shortcut: QuickShortcutPreset::AltShiftSpace,
            auto_sleep: false,
            monitor_id: None,
            assistant_position: None,
            drawer_size: None,
            drawer_pinned: false,
            dnd_until_ms: None,
        }
    }
}

impl IslandPreferences {
    /// 返回合法化后的副本：夹取自由坐标并归一化唤醒词清单。
    #[must_use]
    pub fn normalized(mut self) -> Self {
        self.wake_words = normalize_wake_words(&self.wake_words);
        self.monitor_id = self
            .monitor_id
            .map(|value| value.trim().to_owned())
            .filter(|value| !value.is_empty());
        self.assistant_position = self.assistant_position.map(FreePosition::clamped);
        self.drawer_size = self.drawer_size.map(DrawerSize::clamped);
        self
    }
}

/// 默认唤醒词清单。
#[must_use]
pub fn default_wake_words() -> Vec<String> {
    vec!["Yino".to_owned()]
}

/// 归一化唤醒词清单：拆分多行、去首尾空白、去空行、截断超长项并大小写无关去重。
#[must_use]
pub fn normalize_wake_words(raw: &[String]) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut output = Vec::new();
    for entry in raw {
        for line in entry.split(['\r', '\n']) {
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            let bounded: String = trimmed.chars().take(MAX_WAKE_WORD_CHARS).collect();
            let dedup_key = bounded.to_lowercase();
            if seen.insert(dedup_key) {
                output.push(bounded);
                if output.len() >= MAX_WAKE_WORDS {
                    return output;
                }
            }
        }
    }
    output
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_enable_assistant_with_wake_disabled() {
        let prefs = IslandPreferences::default();
        assert!(prefs.enabled);
        assert!(prefs.draggable);
        assert_eq!(prefs.notification_sound, IslandNotificationSound::Bubble);
        assert!(!prefs.wake_word_enabled);
        assert_eq!(prefs.wake_words, vec!["Yino"]);
        assert_eq!(prefs.quick_shortcut, QuickShortcutPreset::AltShiftSpace);
        assert!(!prefs.auto_sleep);
    }

    #[test]
    fn notification_sound_normalizes_known_and_unknown_tokens() {
        assert_eq!(
            IslandNotificationSound::from_token("chime"),
            IslandNotificationSound::Chime
        );
        assert_eq!(
            IslandNotificationSound::from_token("KNOCK"),
            IslandNotificationSound::Knock
        );
        assert_eq!(
            IslandNotificationSound::from_token("bell"),
            IslandNotificationSound::Bell
        );
        assert_eq!(
            IslandNotificationSound::from_token("off"),
            IslandNotificationSound::Off
        );
        assert_eq!(
            IslandNotificationSound::from_token("unknown"),
            IslandNotificationSound::Bubble
        );
    }

    #[test]
    fn normalize_splits_lines_trims_and_deduplicates() {
        let words = normalize_wake_words(&[
            "  Yino \n\n  Hey Yino  ".to_owned(),
            "hey yino".to_owned(),
            "   ".to_owned(),
            "你好 Yino".to_owned(),
        ]);
        assert_eq!(words, vec!["Yino", "Hey Yino", "你好 Yino"]);
    }

    #[test]
    fn deserializes_missing_fields_gracefully() {
        let parsed: IslandPreferences = serde_json::from_str("{}").expect("空对象应按默认反序列化");
        assert_eq!(parsed, IslandPreferences::default());
    }

    #[test]
    fn normalizes_free_positions_and_monitor_id() {
        let prefs = IslandPreferences {
            monitor_id: Some("   ".to_owned()),
            assistant_position: Some(FreePosition {
                x_permille: 0,
                y_permille: 12_000,
            }),
            ..IslandPreferences::default()
        }
        .normalized();
        assert_eq!(prefs.monitor_id, None);
        assert_eq!(
            prefs.assistant_position,
            Some(FreePosition {
                x_permille: MIN_FREE_COORD_PERMILLE,
                y_permille: MAX_FREE_COORD_PERMILLE,
            })
        );
        assert_eq!(
            QuickShortcutPreset::AltShiftSpace.as_accelerator(),
            Some("alt+shift+space")
        );
        assert_eq!(QuickShortcutPreset::Off.as_accelerator(), None);
    }

    #[test]
    fn drawer_size_clamps_bounds_and_defaults_to_none() {
        let clamped = DrawerSize {
            width: 120,
            height: 2_000,
        }
        .clamped();
        assert_eq!(
            clamped,
            DrawerSize {
                width: MIN_DRAWER_WIDTH,
                height: MAX_DRAWER_HEIGHT,
            }
        );
        let parsed: IslandPreferences = serde_json::from_str("{}").expect("空对象应按默认反序列化");
        assert_eq!(parsed.drawer_size, None);
    }
}
