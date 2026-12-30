import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Button,
  Switch,
  Textarea,
} from '@yino/ui-core/components/ui/controls';
import { Select, type SelectOption } from '@yino/ui-core/components/ui/overlays';
import { Banner, Panel, Text, ToggleField } from '@yino/ui-core/components/ui/surfaces';
import { AlertCircleIcon } from '@yino/ui-core/icons';
import * as ipc from '@yino/ui-core/ipc';
import type { IslandWakeStatusPayload } from '@yino/ui-core/ipcPreferences';
import {
  ISLAND_SOUND_OPTIONS,
  normalizeIslandSound,
  playIslandCue,
} from '@yino/ui-core/speech/islandCueAudio';
import { openMicrophoneSettings } from '@yino/ui-core/speech/voicePermission';
import { formatWakeWordsText, parseWakeWordsText } from '@yino/ui-core/speech/wakeWord';
import type {
  IslandCapability,
  IslandNotificationSound,
  IslandPreferences,
} from '@yino/ui-core/types';

/*
 * 设置 › 悬浮球：常驻悬浮球、贴边自动隐藏、提示音与语音唤醒配置。
 * 偏好仅落盘在客户端状态文件 ClientLayer，不写入网关 config.toml。
 */

const SOUND_SELECT_OPTIONS: SelectOption[] = ISLAND_SOUND_OPTIONS.map((item) => ({
  value: item.value,
  label: item.label,
}));

export interface IslandSettingsSectionProps {
  /** 灵动岛与唤醒词当前持久化偏好。 */
  island: IslandPreferences | null;
  /** 当前平台的独立浮窗支持结论。 */
  capability: IslandCapability | null;
  /** 回写保存后的偏好快照。 */
  onChange: (next: IslandPreferences) => void;
  /** 写盘失败回执。 */
  onError: (message: string | null) => void;
}

export const IslandSettingsSection: React.FC<IslandSettingsSectionProps> = ({
  island,
  capability,
  onChange,
  onError,
}) => {
  const [draftWakeWords, setDraftWakeWords] = useState('');
  const [testingWake, setTestingWake] = useState(false);
  const [testingNotice, setTestingNotice] = useState(false);
  const [wakeStatus, setWakeStatus] = useState<IslandWakeStatusPayload | null>(null);
  const latestIslandRef = useRef<IslandPreferences | null>(island);
  latestIslandRef.current = island;

  useEffect(() => {
    if (island !== null) {
      setDraftWakeWords(formatWakeWordsText(island.wakeWords));
    }
  }, [island]);

  useEffect(() => {
    let cancelled = false;
    void ipc
      .islandGetWakeStatus()
      .then((status) => {
        if (!cancelled) setWakeStatus(status);
      })
      .catch(() => undefined);
    let unlisten: (() => void) | null = null;
    void ipc
      .listenIslandWakeStatus((next) => {
        if (!cancelled) setWakeStatus(next);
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

  const persist = useCallback(
    async (patch: Partial<IslandPreferences>) => {
      const base = latestIslandRef.current;
      if (base === null) return;
      const optimistic: IslandPreferences = { ...base, ...patch };
      latestIslandRef.current = optimistic;
      onChange(optimistic);
      onError(null);
      try {
        const saved = await ipc.desktopSetIslandPreferences(optimistic);
        if (saved.island !== undefined) {
          latestIslandRef.current = saved.island;
          onChange(saved.island);
        }
      } catch (failure: unknown) {
        onError(failure instanceof Error ? failure.message : '保存悬浮球设置失败');
        try {
          const current = await ipc.desktopPreferences();
          if (current.island !== undefined) {
            latestIslandRef.current = current.island;
            onChange(current.island);
          }
        } catch {
          // 忽略二次读取错误。
        }
      }
    },
    [onChange, onError],
  );

  const resetPosition = useCallback(async () => {
    onError(null);
    try {
      const saved = await ipc.desktopResetIslandPosition();
      if (saved.island !== undefined) onChange(saved.island);
    } catch (failure: unknown) {
      onError(failure instanceof Error ? failure.message : '重置悬浮球位置失败');
    }
  }, [onChange, onError]);

  const commitWakeWords = useCallback(() => {
    if (island === null) return;
    const normalized = parseWakeWordsText(draftWakeWords);
    setDraftWakeWords(formatWakeWordsText(normalized));
    const unchanged =
      normalized.length === island.wakeWords.length &&
      normalized.every((word, idx) => word === island.wakeWords[idx]);
    if (!unchanged) {
      void persist({ wakeWords: normalized });
    }
  }, [draftWakeWords, island, persist]);

  const triggerTestWake = useCallback(async () => {
    setTestingWake(true);
    onError(null);
    try {
      const words = parseWakeWordsText(draftWakeWords);
      await ipc.islandTriggerWakeCall({
        wakeWord: words[0] ?? 'Yino',
        source: 'settings-test',
      });
    } catch (failure: unknown) {
      onError(failure instanceof Error ? failure.message : '试唤悬浮球通话失败');
    } finally {
      setTestingWake(false);
    }
  }, [draftWakeWords, onError]);

  const currentSound: IslandNotificationSound = normalizeIslandSound(island?.notificationSound);

  const chooseNotificationSound = useCallback(
    (nextRaw: string) => {
      const next = normalizeIslandSound(nextRaw);
      void persist({ notificationSound: next });
      if (next !== 'off') {
        void playIslandCue(next, 'ok', { bypassThrottle: true });
      }
    },
    [persist],
  );

  const previewNotification = useCallback(async () => {
    setTestingNotice(true);
    onError(null);
    try {
      if (currentSound !== 'off') {
        void playIslandCue(currentSound, 'ok', { bypassThrottle: true });
      }
      await ipc.islandTestNotification({
        title: '悬浮球消息提醒',
        body: '后台任务完成或需要确认时，将在此以微动画与提示音轻柔送达。',
        tone: 'ok',
        silent: true,
      });
    } catch (failure: unknown) {
      onError(failure instanceof Error ? failure.message : '预览悬浮球消息失败');
    } finally {
      setTestingNotice(false);
    }
  }, [currentSound, onError]);

  const supported = capability?.supported !== false;
  const controlsDisabled = !supported || island === null || !island.enabled;
  const wordCount = parseWakeWordsText(draftWakeWords).length;

  return (
    <div className="space-y-3">
      {!supported && capability?.reason && (
        <Banner tone="danger" icon={<AlertCircleIcon size={13} />} title={capability.reason} />
      )}

      <Panel clip>
        <div className="px-3.5 py-3 hairline-b border-border-hairline">
          <ToggleField
            label="悬浮球"
            description="独立置顶浮窗，主窗口收进托盘后仍常驻桌面"
            control={
              island === null ? (
                <Text tone="tertiary" size="xs">
                  读取中
                </Text>
              ) : (
                <Switch
                  checked={supported && island.enabled}
                  disabled={!supported}
                  onChange={(next) => void persist({ enabled: next })}
                  label="悬浮球"
                />
              )
            }
          />
        </div>

        <div className="px-3.5 py-3 hairline-b border-border-hairline">
          <ToggleField
            label="贴边自动隐藏"
            description="进入主窗口时自动贴边探头隐藏；开启后桌面待机静息时也自动贴边隐藏，鼠标移入边缘立即滑出"
            control={
              <Switch
                checked={island?.autoSleep ?? false}
                disabled={controlsDisabled}
                onChange={(next) => void persist({ autoSleep: next })}
                label="贴边自动隐藏"
              />
            }
          />
        </div>

        <div className="flex items-center justify-between gap-3 px-3.5 py-3 hairline-b border-border-hairline">
          <div className="min-w-0 space-y-0.5">
            <Text size="sm">允许拖拽移动</Text>
            <Text tone="secondary" size="xs" className="block">
              可自由拖拽摆放位置，可在右侧或右键菜单复位默认位置
            </Text>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={controlsDisabled}
              onClick={() => void resetPosition()}
            >
              复位
            </Button>
            <Switch
              checked={island?.draggable ?? true}
              disabled={controlsDisabled}
              onChange={(next) => void persist({ draggable: next })}
              label="允许拖拽移动"
            />
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 px-3.5 py-3 hairline-b border-border-hairline">
          <div className="min-w-0 space-y-0.5">
            <Text size="sm">消息提示音</Text>
            <Text tone="secondary" size="xs" className="block">
              开启悬浮球时接管系统消息，到达时伴随微动画与提示音
            </Text>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Select
              label="悬浮球消息提示音"
              value={currentSound}
              options={SOUND_SELECT_OPTIONS}
              disabled={controlsDisabled}
              onChange={chooseNotificationSound}
              className="w-[140px]"
            />
            <Button
              variant="outline"
              size="sm"
              disabled={controlsDisabled || testingNotice}
              onClick={() => void previewNotification()}
            >
              {testingNotice ? '预览中' : '试听'}
            </Button>
          </div>
        </div>

        <div className="px-3.5 py-3 hairline-b border-border-hairline space-y-2">
          <ToggleField
            label="语音唤醒通话"
            description="识别到唤醒词后自动展开悬浮球并接通语音通话"
            control={
              <Switch
                checked={island?.wakeWordEnabled ?? false}
                disabled={controlsDisabled}
                onChange={(next) => {
                  const normalized = parseWakeWordsText(draftWakeWords);
                  setDraftWakeWords(formatWakeWordsText(normalized));
                  void persist({ wakeWords: normalized, wakeWordEnabled: next });
                }}
                label="语音唤醒通话"
              />
            }
          />
          {supported && island?.enabled === true && island.wakeWordEnabled && wakeStatus !== null && (
            <div className="flex items-center justify-between gap-2 rounded-sm bg-surface-sunken hairline border-border-hairline px-2.5 py-1.5">
              <div className="flex min-w-0 items-center gap-2">
                <span
                  aria-hidden="true"
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    wakeStatus.state === 'listening'
                      ? 'bg-ok'
                      : wakeStatus.state === 'denied' || wakeStatus.state === 'unavailable'
                        ? 'bg-danger'
                        : 'bg-state-idle'
                  }`}
                />
                <Text
                  size="xs"
                  tone={
                    wakeStatus.state === 'denied' || wakeStatus.state === 'unavailable'
                      ? 'danger'
                      : 'secondary'
                  }
                  truncate
                >
                  {wakeStatus.detail}
                </Text>
              </div>
              {wakeStatus.state === 'denied' && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void openMicrophoneSettings().catch(() => undefined)}
                >
                  麦克风设置
                </Button>
              )}
              {wakeStatus.state === 'unavailable' && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    window.dispatchEvent(
                      new CustomEvent('yino:open-settings-section', { detail: 'voice' }),
                    )
                  }
                >
                  前往语音设置
                </Button>
              )}
            </div>
          )}
        </div>

        <div className="px-3.5 py-3 space-y-2">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0 space-y-0.5">
              <Text size="sm">唤醒词</Text>
              <Text tone="secondary" size="xs" className="block">
                一行一个（当前 {wordCount} 个）
              </Text>
            </div>
            <Button
              variant="outline"
              size="sm"
              disabled={!supported || testingWake}
              onClick={() => void triggerTestWake()}
            >
              {testingWake ? '正在唤起' : '试唤通话'}
            </Button>
          </div>

          <Textarea
            rows={3}
            aria-label="唤醒词（每行一个）"
            disabled={!supported || island === null}
            value={draftWakeWords}
            placeholder={'Yino\n你好 Yino'}
            onChange={(event) => setDraftWakeWords(event.target.value)}
            onBlur={commitWakeWords}
            onKeyDown={(event) => {
              if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
                event.preventDefault();
                commitWakeWords();
              }
            }}
          />
        </div>
      </Panel>
    </div>
  );
};
