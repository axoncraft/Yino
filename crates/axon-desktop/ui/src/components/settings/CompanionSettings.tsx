import React, { useEffect, useState } from 'react';
import { Banner } from '@axon/ui-core/components/ui/surfaces';
import { AlertCircleIcon } from '@axon/ui-core/icons';
import * as ipc from '@axon/ui-core/ipc';
import type { IslandCapability, IslandPreferences } from '@axon/ui-core/types';
import { IslandSettingsSection } from './IslandSettingsSection';

/*
 * 设置 › 悬浮球：独立于「系统」分区的悬浮球浮窗与语音唤醒配置页。
 *
 * 所有偏好仅落盘在客户端状态文件 `ClientLayer`，不写入网关 `config.toml`。
 */
export const CompanionSettings: React.FC = () => {
  const [island, setIsland] = useState<IslandPreferences | null>(null);
  const [capability, setCapability] = useState<IslandCapability | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void ipc
      .desktopPreferences()
      .then((value) => {
        if (cancelled) return;
        if (value.island !== undefined) setIsland(value.island);
        if (value.islandCapability !== undefined) setCapability(value.islandCapability);
      })
      .catch((failure: unknown) => {
        if (cancelled) return;
        setError(failure instanceof Error ? failure.message : '读取悬浮球设置失败');
      });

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

  return (
    <div className="space-y-3">
      {error !== null && (
        <Banner tone="danger" icon={<AlertCircleIcon size={13} />} title={`悬浮球设置不可用：${error}`} />
      )}
      <IslandSettingsSection
        island={island}
        capability={capability}
        onChange={setIsland}
        onError={setError}
      />
    </div>
  );
};
