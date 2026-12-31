import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ConnectionSnapshot } from '@yino/ui-core/connectionTypes';
import * as ipc from '@yino/ui-core/ipc';
import { selectableChatModels, selectableEmbeddingModels } from '@yino/ui-core/modelCatalog';
import type { ConfigReadResult, SettingsSection, SystemInfo, ThemeId } from '@yino/ui-core/types';
import { ConfigFieldRow } from '@yino/ui-core/components/settings/ConfigFieldRow';
import { DocumentEditor } from '@yino/ui-core/components/settings/DocumentEditor';
import { McpSettings } from '@yino/ui-core/components/settings/McpSettings';
import { PricingSettings } from '@yino/ui-core/components/settings/PricingSettings';
import { ModelsSettings } from '@yino/ui-core/components/settings/ProviderProfileCard';
import { SettingsHeaderProvider } from '@yino/ui-core/components/settings/SettingsHeaderSlot';
import { SkillsSettings } from '@yino/ui-core/components/settings/SkillsSettings';
import {
  PREFIX_SETTINGS_SECTIONS,
  SETTINGS_SECTIONS,
  filterSectionConfigSpecs,
  toEditableConfigString,
} from '@yino/ui-core/components/settings/settingsSections';
import { VoiceSettings } from '@yino/ui-core/components/settings/VoiceSettings';
import { LocationSettings } from '@yino/ui-core/components/settings/LocationSettings';
import { UsageStatistics } from '@yino/ui-core/components/usage/UsageStatistics';
import { Button, IconButton } from '@yino/ui-core/components/ui/controls';
import { Banner, EmptyState, LoadingState, Text } from '@yino/ui-core/components/ui/surfaces';
import { AlertCircleIcon, ChevronLeftIcon } from '@yino/ui-core/icons';
import { useEnterToSendMode } from '../layout/enterToSendPref';
import { registerBackHandler, triggerHaptic } from '../layout/nativeBridge';
import type { MobileWindowClass } from '../layout/windowClass';
import { useMobileIslandEnabled } from './mobileIslandPrefs';
import {
  MobileAboutPanel,
  MobileConnectionSection,
  MobileSystemSection,
} from './MobileSettingsSections';

export interface MobileSettingsDetailProps {
  /** 当前打开的设置分区。 */
  section: SettingsSection;
  /** 窗口尺寸分级。 */
  windowClass?: MobileWindowClass;
  /** 作为桌面/平板 Master-Detail 右栏嵌出时隐藏返回键。 */
  embedded?: boolean;
  /** 详情正文内容区是否应按紧凑态布局（分栏右侧窄窗时可能小于全局断点）。 */
  compactContent?: boolean;
  /** 返回设置分区清单。 */
  onBack: () => void;
  /** 写入远端配置后通知会话输入坞刷新模型目录。 */
  onConfigChanged?: () => void;
  /** 当前连接快照。 */
  snapshot: ConnectionSnapshot | null;
  /** 打开主机档案面板。 */
  onOpenHostSheet: () => void;
  /** 打开新增/配对主机页面。 */
  onOpenConnect: () => void;
  /** 当前主题。 */
  theme: ThemeId;
  /** 选择主题（支持三态）。 */
  onSelectTheme?: (next: ThemeId) => void;
  /** 切换主题回调。 */
  onToggleTheme: () => void;
  /** 是否开启后台完成与提问系统通知。 */
  notificationsEnabled: boolean;
  /** 切换通知开关。 */
  onToggleNotifications: () => void;
}

/** 移动端二级设置详情页：复用 `@yino/ui-core` 设置模块并以原生分组清单呈现。 */
export const MobileSettingsDetail: React.FC<MobileSettingsDetailProps> = ({
  section,
  windowClass = 'compact',
  embedded = false,
  compactContent,
  onBack,
  onConfigChanged,
  snapshot,
  onOpenHostSheet,
  onOpenConnect,
  theme,
  onSelectTheme,
  onToggleTheme,
  notificationsEnabled,
  onToggleNotifications,
}) => {
  const isCompact = compactContent ?? windowClass === 'compact';
  const [enterToSendMode, setEnterToSendMode] = useEnterToSendMode();
  const [mobileIslandEnabled, setMobileIslandEnabled] = useMobileIslandEnabled();
  const [config, setConfig] = useState<ConfigReadResult | null>(null);
  const [sysInfo, setSysInfo] = useState<SystemInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionSlot, setActionSlot] = useState<HTMLElement | null>(null);
  const [statusSlot, setStatusSlot] = useState<HTMLElement | null>(null);
  const [notificationPermission, setNotificationPermission] = useState<
    'granted' | 'denied' | undefined
  >(undefined);

  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;

  useEffect(() => {
    if (embedded) return undefined;
    return registerBackHandler(() => {
      onBackRef.current();
      return true;
    });
  }, [embedded]);

  const spec = SETTINGS_SECTIONS.find((item) => item.id === section) ?? SETTINGS_SECTIONS[0];
  const needsConfig = PREFIX_SETTINGS_SECTIONS.has(section) || section === 'models';

  const loadConfig = useCallback(async () => {
    setLoading(true);
    try {
      setConfig(await ipc.readConfig());
      setError(null);
    } catch (failure: unknown) {
      setError(failure instanceof Error ? failure.message : '读取配置失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (needsConfig) {
      void loadConfig();
    } else if (section === 'about') {
      void ipc
        .systemInfo()
        .then((info) => {
          setSysInfo(info);
          setError(null);
        })
        .catch((failure: unknown) => {
          setError(failure instanceof Error ? failure.message : '读取版本信息失败');
        });
    } else {
      setError(null);
    }
  }, [needsConfig, section, loadConfig]);

  useEffect(() => {
    if (section !== 'system') return undefined;
    const load = (): void => {
      void ipc
        .mobileNotificationPrefs()
        .then((prefs) => setNotificationPermission(prefs.permission))
        .catch(() => setNotificationPermission(undefined));
    };
    load();
    const onVisible = (): void => {
      if (document.visibilityState === 'visible') load();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [section]);

  const fields = useMemo(() => {
    if (config === null) return [];
    return filterSectionConfigSpecs(config.specs, spec);
  }, [config, spec]);

  const embeddingModelNames = useMemo(
    () =>
      selectableEmbeddingModels(config?.models ?? [], config?.providers ?? null).map(
        (item) => item.name,
      ),
    [config],
  );
  const modelNames = useMemo(
    () =>
      selectableChatModels(config?.models ?? [], config?.providers ?? null).map((item) => item.name),
    [config],
  );

  const applyValue = async (key: string, value: string): Promise<void> => {
    setBusyKey(key);
    setError(null);
    try {
      await ipc.applyConfigValues({ [key]: value });
      onConfigChanged?.();
      await loadConfig();
    } catch (failure: unknown) {
      setError(failure instanceof Error ? failure.message : '写入配置失败');
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className={`flex-1 min-h-0 flex flex-col bg-sidebar${embedded ? '' : ' mobile-detail-enter'}`}>
      <header className="shrink-0 h-[52px] px-3 bg-sidebar flex items-center justify-between gap-2">
        <div className="flex items-center gap-1 min-w-0">
          {!embedded && (
            <IconButton
              label="返回设置清单"
              className="min-w-[44px] min-h-[44px] -ml-1.5 shrink-0 mobile-pressable"
              onClick={() => {
                triggerHaptic('selection');
                onBack();
              }}
            >
              <ChevronLeftIcon size={18} />
            </IconButton>
          )}
          <Text size="base" strong truncate className="min-w-0">
            {spec.label}
          </Text>
        </div>
        <div ref={setActionSlot} className="shrink-0 flex items-center gap-1.5" />
      </header>
      <div ref={setStatusSlot} className="hidden" />

      <div className="flex-1 min-h-0 overflow-y-auto px-3.5 pb-6 pt-1">
        <div
          className={`mx-auto w-full space-y-4 ${
            section === 'usage' || section === 'pricing' || section === 'models'
              ? 'max-w-[960px]'
              : 'max-w-[720px]'
          }`}
        >
          {error !== null && (
            <Banner
              tone="danger"
              icon={<AlertCircleIcon size={14} />}
              title={`配置操作失败：${error}`}
              action={
                <Button variant="ghost" size="sm" onClick={() => setError(null)}>
                  知道了
                </Button>
              }
            />
          )}

          <SettingsHeaderProvider actionSlot={actionSlot} statusSlot={statusSlot}>
            {needsConfig && config === null ? (
              loading ? (
                <LoadingState label="正在读取配置" />
              ) : (
                <EmptyState title="无法读取配置" description={error ?? '配置暂时不可用'} />
              )
            ) : (
              <>
                {section === 'connection' && (
                  <MobileConnectionSection
                    snapshot={snapshot}
                    onOpenHostSheet={onOpenHostSheet}
                    onOpenConnect={onOpenConnect}
                  />
                )}

                {section === 'models' && config !== null && (
                  <div className={isCompact ? undefined : 'overflow-x-auto'}>
                    <ModelsSettings
                      compact={isCompact}
                      providers={config.providers}
                      models={config.models}
                      protocols={config.provider_protocols}
                      wireTransports={config.provider_wire_transports}
                      onChanged={() => {
                        void loadConfig();
                        onConfigChanged?.();
                      }}
                    />
                  </div>
                )}

                {section === 'voice' && (
                  <VoiceSettings compact={isCompact} onChanged={onConfigChanged} />
                )}
                {section === 'location' && (
                  <LocationSettings compact={isCompact} onChanged={onConfigChanged} />
                )}
                {section === 'mcp' && <McpSettings compact={isCompact} />}
                {section === 'skills' && <SkillsSettings compact={isCompact} />}
                {section === 'pricing' && (
                  <div className={isCompact ? undefined : 'overflow-x-auto'}>
                    <PricingSettings compact={isCompact} />
                  </div>
                )}
                {section === 'usage' && (
                  <div className={isCompact ? undefined : 'overflow-x-auto'}>
                    <UsageStatistics mobile={isCompact} />
                  </div>
                )}

                {section === 'agents' && (
                  <div className="min-h-[420px] flex flex-col">
                    <DocumentEditor
                      compact={isCompact}
                      documentId="agents"
                      placeholder="写下必须遵守的行为约束与工程规范"
                    />
                  </div>
                )}

                {section === 'system' && (
                  <MobileSystemSection
                    compact={isCompact}
                    theme={theme}
                    onSelectTheme={onSelectTheme}
                    onToggleTheme={onToggleTheme}
                    mobileIslandEnabled={mobileIslandEnabled}
                    onToggleIsland={setMobileIslandEnabled}
                    enterToSendMode={enterToSendMode}
                    onChangeEnterToSend={setEnterToSendMode}
                    notificationsEnabled={notificationsEnabled}
                    onToggleNotifications={onToggleNotifications}
                    notificationPermission={notificationPermission}
                  />
                )}

                {section === 'about' && <MobileAboutPanel sysInfo={sysInfo} />}

                {PREFIX_SETTINGS_SECTIONS.has(section) &&
                  (fields.length === 0 ? (
                    <EmptyState
                      title="该分区下没有可配置项"
                      description="配置文件里没有与这个分区匹配的键"
                    />
                  ) : (
                    <div className="rounded-[14px] bg-surface hairline border-border-hairline px-3.5 divide-hairline divide-border-hairline overflow-clip">
                      {fields.map((item) => (
                        <ConfigFieldRow
                          key={item.key}
                          spec={item}
                          value={toEditableConfigString(config?.flat_values[item.key])}
                          modelNames={modelNames}
                          embeddingModelNames={embeddingModelNames}
                          busy={busyKey !== null}
                          hideDetail
                          onChange={(next) => void applyValue(item.key, next)}
                        />
                      ))}
                    </div>
                  ))}
              </>
            )}
          </SettingsHeaderProvider>
        </div>
      </div>
    </div>
  );
};
