import {
  COMPOSER_SNIP_SHORTCUT_TOKENS,
  NEW_SESSION_SHORTCUT_TOKENS,
  ORB_CALL_SHORTCUT_TOKENS,
  ORB_SNIP_SHORTCUT_TOKENS,
  formatShortcutKeys,
  isMacPlatform,
  quickShortcutPresetTokens,
} from '@yino/ui-core/platformShortcuts';
import type { QuickShortcutPreset } from '@yino/ui-core/types';

/*
 * 快捷键速查的唯一事实源。
 *
 * 这里只登记代码里真正注册过的键位，并按平台输出准确键帽：
 * - macOS: Cmd / Option / Control
 * - Windows / Linux: Ctrl / Alt
 *
 * 实现处索引：
 * - 命令面板与浏览器动作压制：`desktopGuards.ts`
 * - 侧栏折叠、设置：`App.tsx`
 * - 新建会话：`Sidebar.tsx`
 * - 中断当前轮、工作区文件、新建终端：`conversation/useConversationShortcuts.ts`
 * - 输入坞的发送、换行、历史、撤销、候选：`conversation/composerKeys.ts`
 * - 输入坞区域截屏：`conversation/useComposerAttachments.ts`
 * - 语音连续对话长按唤醒与 Esc 关麦：`conversation/useSpaceHold.ts`、`conversation/useVoiceWindowGuards.ts`
 * - 主窗系统级唤回：`desktop_shell.rs` 的 `GLOBAL_SHORTCUT`
 * - 悬浮球全局热键：`companion_shortcut.rs`
 */

/** 一条快捷键。 */
export interface ShortcutEntry {
  /** 稳定标识。 */
  id: string;
  /** 这个键做什么。 */
  label: string;
  /** 键位序列；多键组合按顺序给出，界面自动用 `+` 连接。 */
  keys: readonly string[];
  /** 补充说明（同效键、生效条件等）。 */
  note?: string;
}

/** 一组快捷键。 */
export interface ShortcutGroup {
  /** 稳定标识。 */
  id: string;
  /** 分组标题。 */
  title: string;
  /** 组内条目。 */
  entries: readonly ShortcutEntry[];
}

export interface ShortcutGroupsOptions {
  mac?: boolean;
  quickShortcut?: QuickShortcutPreset;
}

/** 按平台与当前悬浮球快捷热键预设生成全站快捷键清单。 */
export function getShortcutGroups(options?: ShortcutGroupsOptions): readonly ShortcutGroup[] {
  const mac = options?.mac ?? isMacPlatform();
  const quickPreset = options?.quickShortcut ?? 'alt-shift-space';
  const modLabel = mac ? 'Cmd' : 'Ctrl';
  const quickTokens = quickShortcutPresetTokens(quickPreset);
  const quickKeys = quickTokens === null ? ['已关闭'] : formatShortcutKeys(quickTokens, mac);

  return [
    {
      id: 'global',
      title: '全局',
      entries: [
        {
          id: 'command-palette',
          label: '打开命令面板',
          keys: formatShortcutKeys(['Mod', 'K'], mac),
          note: `${modLabel} + F 同效，用于跳转页面、设置分区、主题与会话`,
        },
        {
          id: 'sidebar-toggle',
          label: '展开 / 收起侧栏',
          keys: formatShortcutKeys(['Mod', 'B'], mac),
        },
        {
          id: 'settings',
          label: '打开设置',
          keys: formatShortcutKeys(['Mod', ','], mac),
        },
        {
          id: 'new-session',
          label: '新建会话',
          keys: formatShortcutKeys(NEW_SESSION_SHORTCUT_TOKENS, mac),
        },
        {
          id: 'wake',
          label: '唤回窗口并聚焦输入坞',
          keys: formatShortcutKeys(['Ctrl', 'Alt', 'Space'], mac),
          note: '系统级热键，窗口收进托盘时同样有效',
        },
        {
          id: 'open-workspace-file',
          label: '打开工作区文件',
          keys: formatShortcutKeys(['Mod', 'Alt', 'P'], mac),
        },
        {
          id: 'new-terminal',
          label: '新建终端',
          keys: formatShortcutKeys(['Mod', '`'], mac),
        },
      ],
    },
    {
      id: 'orb',
      title: '悬浮球',
      entries: [
        {
          id: 'orb-chat',
          label: '悬浮球快捷对话',
          keys: quickKeys,
          note:
            quickTokens === null
              ? '已关闭专属对话热键，可在右侧切换预设'
              : '开启悬浮球时全局有效，展开或收起快问',
        },
        {
          id: 'orb-call',
          label: '悬浮球语音通话',
          keys: formatShortcutKeys(ORB_CALL_SHORTCUT_TOKENS, mac),
          note: '开启悬浮球时全局有效，立即展开并接通语音通话',
        },
        {
          id: 'orb-snip',
          label: '悬浮球区域截屏问图',
          keys: formatShortcutKeys(ORB_SNIP_SHORTCUT_TOKENS, mac),
          note: '开启悬浮球时全局有效，截取屏幕区域并带图进入快问',
        },
      ],
    },
    {
      id: 'conversation',
      title: '对话',
      entries: [
        {
          id: 'voice-hold-space',
          label: '唤醒 / 结束连续语音对话',
          keys: ['长按 Space'],
          note: '输入坞为空且非输入焦点时长按 3 秒；任意活跃态按 Esc、切走窗口或隐藏页面立即关麦',
        },
        {
          id: 'interrupt',
          label: '中断当前一轮',
          keys: ['Esc'],
          note: '语音开启时优先关闭语音；语音关闭且有轮次在跑时中断本轮，排队消息随中断立即送出；输入法组合中不触发',
        },
        { id: 'send', label: '发送消息', keys: ['Enter'] },
        { id: 'newline', label: '输入框内换行', keys: ['Shift', 'Enter'] },
      ],
    },
    {
      id: 'composer',
      title: '输入坞',
      entries: [
        {
          id: 'history',
          label: '翻输入历史',
          keys: ['↑', '↓'],
          note: '光标在首行按 ↑、末行按 ↓ 才翻历史，其余情况移动光标',
        },
        {
          id: 'undo',
          label: '撤销',
          keys: formatShortcutKeys(['Mod', 'Z'], mac),
        },
        mac
          ? {
              id: 'redo',
              label: '恢复',
              keys: formatShortcutKeys(['Mod', 'Shift', 'Z'], mac),
            }
          : {
              id: 'redo',
              label: '恢复',
              keys: ['Ctrl', 'Y'],
              note: 'Ctrl + Shift + Z 同效',
            },
        {
          id: 'select-all',
          label: '全选正文',
          keys: formatShortcutKeys(['Mod', 'A'], mac),
        },
        {
          id: 'screen-capture',
          label: '区域截屏问图',
          keys: formatShortcutKeys(COMPOSER_SNIP_SHORTCUT_TOKENS, mac),
        },
        { id: 'reference', label: '引用工作区文件', keys: ['@'] },
        { id: 'slash', label: '调出指令与技能', keys: ['/'] },
        {
          id: 'candidates',
          label: '选择候选',
          keys: ['↑', '↓'],
          note: '候选展开时 ↑ ↓ 移动、Enter 或 Tab 采纳、Esc 收起',
        },
      ],
    },
    {
      id: 'lists',
      title: '列表与浮层',
      entries: [
        {
          id: 'palette-nav',
          label: '命令面板内移动与执行',
          keys: ['↑', '↓', 'Enter'],
          note: 'Esc 收起面板',
        },
        { id: 'close-overlay', label: '关闭最上层弹窗', keys: ['Esc'] },
      ],
    },
  ];
}

/** 默认当前平台的全站快捷键速查。 */
export const SHORTCUT_GROUPS: readonly ShortcutGroup[] = getShortcutGroups();
