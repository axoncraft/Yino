import React from 'react';

import * as ipc from '@yino/ui-core/ipc';
import type { ShortcutRegistrationStatus } from '@yino/ui-core/ipcPreferences';
import {
  isMacPlatform,
  quickShortcutPresetOptions,
} from '@yino/ui-core/platformShortcuts';
import type { IslandPreferences, QuickShortcutPreset } from '@yino/ui-core/types';
import { getShortcutGroups, type ShortcutEntry } from '../../shortcuts';
import { Input, Kbd } from '@yino/ui-core/components/ui/controls';
import { Dialog, Select } from '@yino/ui-core/components/ui/overlays';
import { Text } from '@yino/ui-core/components/ui/surfaces';

/*
 * 全站快捷键弹窗（设置 › 系统 › 快捷键）。
 *
 * 1. 数据只有一份（`src/shortcuts.ts`），按当前平台自动映射 Cmd / Option / Control；
 * 2. 悬浮球专属快捷对话热键也收口在此处调整，并实时回显系统注册状态；
 * 3. 搜索同时命中动作名、键位与说明。
 */

function searchText(entry: ShortcutEntry): string {
  return [entry.label, entry.keys.join(' '), entry.note ?? ''].join(' ').toLowerCase();
}

export interface ShortcutsDialogProps {
  /** 是否打开。 */
  open: boolean;
  /** 关闭。 */
  onClose: () => void;
  /** 当前悬浮球偏好（用于在弹窗内调整快捷对话热键）。 */
  island?: IslandPreferences | null;
  /** 当前平台是否支持悬浮球独立浮窗。 */
  islandSupported?: boolean;
  /** 修改悬浮球快捷对话热键预设。 */
  onChangeQuickShortcut?: (preset: QuickShortcutPreset) => Promise<void>;
}

export const ShortcutsDialog: React.FC<ShortcutsDialogProps> = ({
  open,
  onClose,
  island = null,
  islandSupported = false,
  onChangeQuickShortcut,
}) => {
  const [query, setQuery] = React.useState('');
  const [shortcutStatus, setShortcutStatus] = React.useState<ShortcutRegistrationStatus | null>(null);
  const mac = React.useMemo(() => isMacPlatform(), []);
  const presetOptions = React.useMemo(() => quickShortcutPresetOptions(mac), [mac]);

  // 每次打开都回到干净状态并刷新热键注册回执。
  React.useEffect(() => {
    if (!open) return undefined;
    setQuery('');
    if (!islandSupported) return undefined;
    let cancelled = false;
    void ipc
      .islandShortcutStatus()
      .then((status) => {
        if (!cancelled) setShortcutStatus(status);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [islandSupported, open]);

  const handlePresetChange = React.useCallback(
    async (value: string) => {
      if (!onChangeQuickShortcut) return;
      await onChangeQuickShortcut(value as QuickShortcutPreset);
      void ipc
        .islandShortcutStatus()
        .then((status) => setShortcutStatus(status))
        .catch(() => undefined);
    },
    [onChangeQuickShortcut],
  );

  const quickPreset: QuickShortcutPreset = island?.quickShortcut ?? 'alt-shift-space';
  const keyword = query.trim().toLowerCase();
  const groups = React.useMemo(() => {
    const baseGroups = getShortcutGroups({ mac, quickShortcut: quickPreset });
    return baseGroups
      .map((group) => ({
        ...group,
        entries:
          keyword.length === 0
            ? group.entries
            : group.entries.filter((entry) => searchText(entry).includes(keyword)),
      }))
      .filter((group) => group.entries.length > 0);
  }, [keyword, mac, quickPreset]);

  const orbChatNote = (() => {
    if (!islandSupported) return '当前环境不支持悬浮球独立浮窗';
    if (island !== null && !island.enabled) return '未开启悬浮球，开启后生效';
    if (shortcutStatus?.error) return shortcutStatus.error;
    if (quickPreset === 'off') return '已关闭专属对话热键，可在右侧切换预设';
    if (shortcutStatus?.registered) return '已注册生效，任意窗口按下展开或收起快问';
    return '开启悬浮球时全局有效，展开或收起快问';
  })();

  const orbChatDanger = Boolean(islandSupported && island?.enabled !== false && shortcutStatus?.error);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="快捷键"
      size="lg"
      primary={{ label: '知道了', onClick: onClose }}
    >
      <Input
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="搜索动作或键位"
        aria-label="搜索快捷键"
        onClear={() => setQuery('')}
      />

      {groups.length === 0 ? (
        <div className="py-8 text-center">
          <Text tone="tertiary" size="row">
            没有命中的快捷键
          </Text>
        </div>
      ) : (
        <div className="space-y-1">
          {groups.map((group) => (
            <section key={group.id} aria-label={group.title}>
              <div className="sticky top-0 z-10 flex items-baseline gap-2 bg-surface pb-1 pt-2">
                <Text size="row" strong className="shrink-0">
                  {group.title}
                </Text>
                <Text tone="tertiary" size="micro" className="shrink-0 tabular-nums">
                  {group.entries.length} 条
                </Text>
                <span
                  aria-hidden="true"
                  className="mb-1 flex-1 h-hairline bg-border-hairline self-center"
                />
              </div>
              <div className="ml-1 pl-3 border-l border-border-hairline">
                {group.entries.map((entry) => {
                  const isOrbChat = entry.id === 'orb-chat' && islandSupported && Boolean(onChangeQuickShortcut);
                  return (
                    <div key={entry.id} className="flex items-start gap-3 py-1.5">
                      <div className="min-w-0 flex-1">
                        <Text size="row" className="block">
                          {entry.label}
                        </Text>
                        {isOrbChat ? (
                          <Text
                            tone={orbChatDanger ? 'danger' : 'tertiary'}
                            size="meta"
                            className="mt-0.5 block"
                          >
                            {orbChatNote}
                          </Text>
                        ) : (
                          entry.note !== undefined && (
                            <Text tone="tertiary" size="meta" className="mt-0.5 block">
                              {entry.note}
                            </Text>
                          )
                        )}
                      </div>
                      <span className="shrink-0 pt-px">
                        {isOrbChat ? (
                          <Select
                            label="悬浮球快捷对话热键"
                            value={quickPreset}
                            options={presetOptions}
                            disabled={island === null || !island.enabled}
                            onChange={(value) => void handlePresetChange(value)}
                            className="w-[176px]"
                          />
                        ) : (
                          <Kbd keys={entry.keys} />
                        )}
                      </span>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </Dialog>
  );
};
