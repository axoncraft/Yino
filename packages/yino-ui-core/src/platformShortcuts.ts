import type { QuickShortcutPreset } from './types';

/*
 * 跨平台快捷键显示与预设映射的唯一事实源。
 *
 * - `Mod` 代表跟随平台的主修饰键：macOS 为 Cmd，Windows / Linux 为 Ctrl；
 * - `Ctrl` 代表字面 Control 键（例如 Tauri global-shortcut 的 `ctrl+alt+space`）；
 * - `Alt` 在 macOS 上显示为 Option，在 Windows / Linux 上显示为 Alt。
 */

export const ORB_CALL_SHORTCUT_TOKENS = ['Alt', 'Shift', 'V'] as const;
export const ORB_SNIP_SHORTCUT_TOKENS = ['Alt', 'Shift', 'A'] as const;
export const COMPOSER_SNIP_SHORTCUT_TOKENS = ['Mod', 'Alt', 'A'] as const;
export const NEW_SESSION_SHORTCUT_TOKENS = ['Mod', 'Alt', 'N'] as const;

export interface NavigatorLike {
  userAgentData?: { platform?: string };
  platform?: string;
  userAgent?: string;
}

/** 判断当前运行环境是否为 macOS。 */
export function isMacPlatform(nav?: NavigatorLike | null): boolean {
  const target =
    nav !== undefined ? nav : typeof navigator !== 'undefined' ? (navigator as NavigatorLike) : null;
  if (target === null) return false;
  const raw = target.userAgentData?.platform || target.platform || target.userAgent || '';
  return /mac|darwin/i.test(raw);
}

/** 把逻辑键位标记翻译为当前平台可读的键帽标签数组。 */
export function formatShortcutKeys(tokens: readonly string[], mac = isMacPlatform()): string[] {
  return tokens.map((token) => {
    if (token === 'Mod') return mac ? 'Cmd' : 'Ctrl';
    if (token === 'Ctrl') return mac ? 'Control' : 'Ctrl';
    if (token === 'Alt') return mac ? 'Option' : 'Alt';
    return token;
  });
}

/** 把逻辑键位标记拼接为当前平台可读的组合键文本。 */
export function formatShortcutLabel(tokens: readonly string[], mac = isMacPlatform()): string {
  return formatShortcutKeys(tokens, mac).join(' + ');
}

/** 返回悬浮球快捷对话预设对应的逻辑键位标记；关闭时返回 null。 */
export function quickShortcutPresetTokens(preset: QuickShortcutPreset): readonly string[] | null {
  switch (preset) {
    case 'alt-shift-space':
      return ['Alt', 'Shift', 'Space'];
    case 'ctrl-shift-space':
      return ['Ctrl', 'Shift', 'Space'];
    case 'alt-space':
      return ['Alt', 'Space'];
    case 'off':
      return null;
  }
}

/** 返回悬浮球快捷对话预设在当前平台下的显示文案。 */
export function quickShortcutPresetLabel(
  preset: QuickShortcutPreset,
  mac = isMacPlatform(),
): string {
  const tokens = quickShortcutPresetTokens(preset);
  if (tokens === null) return '关闭';
  return formatShortcutLabel(tokens, mac);
}

/** 返回悬浮球快捷对话热键下拉选项。 */
export function quickShortcutPresetOptions(
  mac = isMacPlatform(),
): Array<{ value: QuickShortcutPreset; label: string }> {
  return [
    { value: 'alt-shift-space', label: quickShortcutPresetLabel('alt-shift-space', mac) },
    { value: 'ctrl-shift-space', label: quickShortcutPresetLabel('ctrl-shift-space', mac) },
    { value: 'alt-space', label: quickShortcutPresetLabel('alt-space', mac) },
    { value: 'off', label: '关闭' },
  ];
}
