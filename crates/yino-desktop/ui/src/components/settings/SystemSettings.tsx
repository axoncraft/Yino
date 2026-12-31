import React, { useCallback, useEffect, useState } from 'react';
import { Button, SegmentedControl, Switch } from '@yino/ui-core/components/ui/controls';
import { Banner, Panel, Text, ToggleField } from '@yino/ui-core/components/ui/surfaces';
import { ThemeCardPicker } from '@yino/ui-core/components/settings/ThemeCardPicker';
import * as ipc from '@yino/ui-core/ipc';
import {
  hydrateGlobalPresentationMode,
  useGlobalPresentationMode,
} from '@yino/ui-core/presentationMode';
import { applyTheme } from '@yino/ui-core/theme';
import { AlertCircleIcon } from '@yino/ui-core/icons';
import type {
  IslandCapability,
  IslandPreferences,
  PresentationMode,
  QuickShortcutPreset,
  ThemeId,
} from '@yino/ui-core/types';
import { ShortcutsDialog } from './ShortcutsDialog';

/*
 * 系统设置：只放桌面外壳自身的偏好，即「改了立刻生效、且与运行态无关」的开关。
 *
 * 运行态读数（后台服务状态、租约与排队、往返延迟、能力摘要）与连接档案都在
 * 设置 › 连接 分区，网关端口监听与配置目录这类本机实现细节不再出现在界面上；
 * 产品身份与发布渠道属于「关于」。
 */

function themeDisplayName(theme: ThemeId): string {
  if (theme === 'obsidian') return '曜石';
  if (theme === 'system') return '跟随系统';
  return '素宣';
}

export const SystemSettings: React.FC = () => {
  const [notifications, setNotifications] = useState<boolean | null>(null);
  /** 快捷键速查弹窗是否打开。 */
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [theme, setTheme] = useState<ThemeId | null>(null);
  const { mode: presentationMode, setMode: setPresentationMode } = useGlobalPresentationMode();
  const [island, setIsland] = useState<IslandPreferences | null>(null);
  const [islandCapability, setIslandCapability] = useState<IslandCapability | null>(null);
  const [autostart, setAutostart] = useState<ipc.AutostartStatus | null>(null);
  const [deepLink, setDeepLink] = useState<ipc.DeepLinkStatus | null>(null);
  const [registeringDeepLink, setRegisteringDeepLink] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void ipc
      .desktopPreferences()
      .then((value) => {
        if (cancelled) return;
        setNotifications(value.notificationsEnabled);
        setTheme(value.theme);
        hydrateGlobalPresentationMode(value.presentationMode);
        if (value.island !== undefined) setIsland(value.island);
        if (value.islandCapability !== undefined) setIslandCapability(value.islandCapability);
      })
      .catch((failure: unknown) => {
        if (cancelled) return;
        setError(failure instanceof Error ? failure.message : '读取系统设置失败');
      });

    void ipc
      .desktopAutostartStatus()
      .then((value) => {
        if (!cancelled) setAutostart(value);
      })
      .catch(() => undefined);

    void ipc
      .desktopDeepLinkStatus()
      .then((value) => {
        if (!cancelled) setDeepLink(value);
      })
      .catch(() => undefined);

    let unlisten: (() => void) | null = null;
    void ipc
      .listenIslandPreferencesChanged((next) => {
        if (!cancelled) setIsland(next);
      })
      .then((dispose) => {
        if (cancelled) dispose();
        else unlisten = dispose;
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  const toggleNotifications = useCallback(async (next: boolean) => {
    setNotifications(next);
    setError(null);
    try {
      const saved = await ipc.desktopSetNotifications(next);
      setNotifications(saved.notificationsEnabled);
    } catch (failure: unknown) {
      setError(failure instanceof Error ? failure.message : '保存系统设置失败');
      // 写入失败就回到磁盘上的真实值，不能让开关停在未生效的状态上。
      try {
        const current = await ipc.desktopPreferences();
        setNotifications(current.notificationsEnabled);
      } catch {
        setNotifications(null);
      }
    }
  }, []);

  const chooseTheme = useCallback(async (next: ThemeId) => {
    if (next === theme) return;
    // 先上屏再落盘：主题是纯外观，等待往返只会让切换显得迟钝。
    setTheme(next);
    applyTheme(next);
    setError(null);
    try {
      const saved = await ipc.desktopSetTheme(next);
      setTheme(saved.theme);
      if (saved.theme !== next) applyTheme(saved.theme);
    } catch (failure: unknown) {
      setError(failure instanceof Error ? failure.message : '保存主题失败');
      // 写入失败回到磁盘上的真实主题，界面与服务端不能各说一套。
      try {
        const current = await ipc.desktopPreferences();
        setTheme(current.theme);
        applyTheme(current.theme);
      } catch {
        setTheme(null);
      }
    }
  }, [theme]);

  const changeQuickShortcut = useCallback(
    async (preset: QuickShortcutPreset) => {
      if (island === null) return;
      const optimistic: IslandPreferences = { ...island, quickShortcut: preset };
      setIsland(optimistic);
      setError(null);
      try {
        const saved = await ipc.desktopSetIslandPreferences(optimistic);
        if (saved.island !== undefined) setIsland(saved.island);
      } catch (failure: unknown) {
        setError(failure instanceof Error ? failure.message : '保存悬浮球快捷键失败');
        try {
          const current = await ipc.desktopPreferences();
          if (current.island !== undefined) setIsland(current.island);
        } catch {
          // 忽略二次读取失败。
        }
      }
    },
    [island],
  );

  const updateAutostart = useCallback(async (enabled: boolean, minimized: boolean) => {
    setError(null);
    try {
      const saved = await ipc.desktopSetAutostart(enabled, minimized);
      setAutostart(saved);
    } catch (failure: unknown) {
      setError(failure instanceof Error ? failure.message : '保存开机自启动设置失败');
    }
  }, []);

  const registerDeepLink = useCallback(async () => {
    setRegisteringDeepLink(true);
    setError(null);
    try {
      const saved = await ipc.desktopRegisterDeepLink();
      setDeepLink(saved);
    } catch (failure: unknown) {
      setError(failure instanceof Error ? failure.message : '注册深链协议失败');
    } finally {
      setRegisteringDeepLink(false);
    }
  }, []);

  return (
    <div className="space-y-3">
      {error !== null && (
        <Banner tone="danger" icon={<AlertCircleIcon size={13} />} title={`系统设置不可用：${error}`} />
      )}

      <Panel clip>
        <div className="px-3.5 py-3 hairline-b border-border-hairline">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0 space-y-0.5">
              <Text size="sm">主题</Text>
              <Text tone="secondary" size="xs" className="block">
                {theme === null ? '读取中' : `当前使用${themeDisplayName(theme)}`}
              </Text>
            </div>
            <ThemeCardPicker value={theme} onChange={(next) => void chooseTheme(next)} />
          </div>
        </div>

        <div className="px-3.5 py-3 hairline-b border-border-hairline">
          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0 space-y-0.5">
              <Text size="sm">使用模式</Text>
              <Text tone="secondary" size="xs" className="block">
                {presentationMode === 'everyday'
                  ? '聚焦对话与结果，隐藏开发日志、路径与技术指标'
                  : '展示完整工具调用、思考过程、文件路径与运行指标'}
              </Text>
            </div>
            <SegmentedControl<PresentationMode>
              label="使用模式"
              value={presentationMode}
              onChange={(next) => {
                setError(null);
                void setPresentationMode(next).catch((failure: unknown) => {
                  setError(failure instanceof Error ? failure.message : '保存使用模式失败');
                });
              }}
              options={[
                { value: 'everyday', label: '日常办公' },
                { value: 'engineering', label: '软件工程' },
              ]}
            />
          </div>
        </div>

        {/*
          快捷键速查：只读清单，点开是「有哪些键可按」，不做键位自定义。
          放在系统设置最前：它是外壳自身的操作约定，与下面的通知开关同一层级。
        */}
        <div className="flex items-center justify-between gap-3 px-3.5 py-3 hairline-b border-border-hairline">
          <div className="min-w-0 space-y-0.5">
            <Text size="sm">快捷键</Text>
            <Text tone="secondary" size="xs" className="block">
              查看全部快捷键并调整悬浮球对话热键
            </Text>
          </div>
          <Button variant="outline" size="sm" onClick={() => setShortcutsOpen(true)}>
            查看快捷键
          </Button>
        </div>
        <div className="px-3.5 py-3 hairline-b border-border-hairline">
          <ToggleField
            label="消息通知"
            description={
              islandCapability?.supported !== false && island?.enabled === true
                ? '已开启悬浮球：后台消息改为悬浮球轻提示与提示音送达；关闭后不再提醒'
                : '轮次结束时发送系统通知，标题区分完成、失败与已中断；关闭后不再发送'
            }
            control={
              notifications === null ? (
                <Text tone="tertiary" size="xs">
                  读取中
                </Text>
              ) : (
                <Switch
                  checked={notifications}
                  onChange={(next) => void toggleNotifications(next)}
                  label="消息通知"
                />
              )
            }
          />
        </div>

        {autostart !== null && autostart.supported && (
          <div className="px-3.5 py-3 hairline-b border-border-hairline space-y-3">
            <ToggleField
              label="开机自启动"
              description="登录系统后自动启动 Yino 桌面工作台"
              control={
                <Switch
                  checked={autostart.enabled}
                  onChange={(next) => void updateAutostart(next, autostart.minimized)}
                  label="开机自启动"
                />
              }
            />
            {autostart.enabled && (
              <ToggleField
                label="启动时静默驻留托盘"
                description="开启后开机不弹出主窗口，需要时从托盘、快捷键或深链唤起"
                control={
                  <Switch
                    checked={autostart.minimized}
                    onChange={(next) => void updateAutostart(true, next)}
                    label="启动时静默驻留托盘"
                  />
                }
              />
            )}
          </div>
        )}

        {deepLink !== null && deepLink.supported && (
          <div className="flex items-center justify-between gap-3 px-3.5 py-3">
            <div className="min-w-0 space-y-0.5">
              <Text size="sm">深链协议（yino://）</Text>
              <Text tone="secondary" size="xs" className="block">
                {deepLink.registered
                  ? '已注册，可从外部链接直接唤起会话或设置页'
                  : '注册后可通过 yino://session/<id> 直接唤起指定会话'}
              </Text>
            </div>
            <Button
              variant="outline"
              size="sm"
              disabled={registeringDeepLink}
              onClick={() => void registerDeepLink()}
            >
              {registeringDeepLink ? '注册中…' : deepLink.registered ? '重新注册' : '立即注册'}
            </Button>
          </div>
        )}

        <ShortcutsDialog
          open={shortcutsOpen}
          onClose={() => setShortcutsOpen(false)}
          island={island}
          islandSupported={islandCapability?.supported !== false}
          onChangeQuickShortcut={changeQuickShortcut}
        />
      </Panel>
    </div>
  );
};
