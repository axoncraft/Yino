import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BRAND_DISPLAY_NAME, BRAND_SLOGAN } from '@yino/ui-core/brand';
import { openWebLink } from '@yino/ui-core/conversation/openWebLink';
import { latencyText } from '@yino/ui-core/connectionState';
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
import { ThemeCardPicker } from '@yino/ui-core/components/settings/ThemeCardPicker';
import { VoiceSettings } from '@yino/ui-core/components/settings/VoiceSettings';
import { LocationSettings } from '@yino/ui-core/components/settings/LocationSettings';
import { UsageStatistics } from '@yino/ui-core/components/usage/UsageStatistics';
import { Button, IconButton, SegmentedControl, Switch } from '@yino/ui-core/components/ui/controls';
import {
  Banner,
  Chip,
  EmptyState,
  HairlineStack,
  LoadingState,
  Panel,
  StateDot,
  Text,
  ToggleField,
} from '@yino/ui-core/components/ui/surfaces';
import { AlertCircleIcon, YinoLogo, ChevronLeftIcon, PlusIcon } from '@yino/ui-core/icons';
import { UpdateProgressBar } from '@yino/ui-core/components/ui/UpdateProgressBar';
import { useEnterToSendMode, type EnterToSendMode } from '../layout/enterToSendPref';
import { registerBackHandler, triggerHaptic } from '../layout/nativeBridge';
import type { MobileWindowClass } from '../layout/windowClass';
import { MobileAttachmentCacheCard } from './MobileAttachmentCacheCard';
import { MobileProfileList } from './MobileProfileList';
import { MobileDeviceFactsPanel } from './MobileDeviceFactsPanel';
import { useMobileIslandEnabled } from './mobileIslandPrefs';
import { checkForUpdate, openUpdatePrompt, useMobileUpdate } from './mobileUpdate';

const MobileAboutPanel: React.FC<{ sysInfo: SystemInfo | null }> = ({ sysInfo }) => {
  const update = useMobileUpdate();
  const totalBytes = update.totalBytes > 0 ? update.totalBytes : (update.result?.asset_size ?? 0);
  const busy =
    update.phase === 'checking' ||
    update.phase === 'verifying' ||
    update.phase === 'installing' ||
    update.cancelling;

  let buttonLabel = '检查更新';
  if (update.cancelling) buttonLabel = '正在取消…';
  else if (update.phase === 'checking') buttonLabel = '正在检测…';
  else if (update.phase === 'downloading') buttonLabel = `查看进度（${update.percent}%）`;
  else if (update.phase === 'ready') buttonLabel = '安装新版本';
  else if (update.phase === 'waiting_permission') buttonLabel = '继续安装';
  else if (update.result?.update_available) buttonLabel = '立即更新';

  return (
    <div className="flex flex-col items-center justify-center gap-4 py-8 text-center">
      <YinoLogo size={44} />
      <div className="space-y-1">
        <Text size="base" strong className="block">
          {BRAND_DISPLAY_NAME}
        </Text>
        <Text size="sm" className="block">
          {BRAND_SLOGAN}
        </Text>
        <Text tone="secondary" size="xs" className="block">
          客户端版本 {sysInfo?.app_version ?? '未知'}
          {sysInfo?.github ? ` · ${sysInfo.github.license}` : ''}
        </Text>
      </div>
      {sysInfo?.github !== undefined && sysInfo.github !== null && (
        <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
          {[
            { label: '项目主页', url: sysInfo.github.repository_url },
            { label: '发布说明', url: sysInfo.github.releases_url },
            { label: '问题反馈', url: sysInfo.github.issues_url },
          ].map((link) => (
            <button
              key={link.label}
              type="button"
              disabled={!link.url}
              onClick={() => {
                triggerHaptic('selection');
                void openWebLink(link.url);
              }}
              className="text-row text-text-link hover:underline disabled:text-text-tertiary disabled:no-underline min-h-[36px] px-1"
            >
              {link.label}
            </button>
          ))}
        </div>
      )}

      {/* 关于页是主动入口：仅本分区订阅更新事实，避免下载进度刷屏导致其他设置分区重渲染。 */}
      <div className="w-full max-w-[320px] space-y-2.5 pt-1">
        {update.error !== null ? (
          <Banner tone="danger" icon={<AlertCircleIcon size={14} />} title={update.error} />
        ) : update.phase === 'downloading' ? (
          <Panel className="p-3 text-left">
            <UpdateProgressBar
              downloadedBytes={update.downloadedBytes}
              totalBytes={totalBytes}
              percent={update.percent}
              speedBps={update.speedBps}
              stageLabel={
                update.cancelling
                  ? '正在取消下载…'
                  : update.source === 'proxy'
                    ? '正在经主机代理下载…'
                    : '正在直连下载安装包…'
              }
            />
          </Panel>
        ) : update.acting !== null ? (
          <Text tone="secondary" size="xs" className="block">
            {update.acting}
          </Text>
        ) : update.result !== null ? (
          <Text tone="secondary" size="xs" className="block">
            {update.result.update_available
              ? `发现新版本 ${update.result.latest}`
              : `已是最新版本 ${update.result.current}`}
          </Text>
        ) : null}
        <Button
          variant={update.result?.update_available ? 'primary' : 'outline'}
          className="w-full min-h-[44px]"
          disabled={busy}
          onClick={() => {
            triggerHaptic('selection');
            if (update.result?.update_available) openUpdatePrompt();
            else void checkForUpdate();
          }}
        >
          {buttonLabel}
        </Button>
      </div>
    </div>
  );
};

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

/** 移动端二级设置详情页：复用桌面端全部 `@yino/ui-core` 设置模块并适配系统返回栈。 */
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
  /** 系统通知权限：打开「系统」分区时读取，回到前台再核一次。 */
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

  const latency = latencyText(snapshot?.latencyMs ?? null);
  const activeProfile = snapshot?.profiles.find((p) => p.id === snapshot.activeId) ?? null;

  return (
    <div className={`flex-1 min-h-0 flex flex-col bg-surface${embedded ? '' : ' mobile-detail-enter'}`}>
      <header className="shrink-0 px-3 py-2.5 bg-surface hairline-b border-border-hairline space-y-1">
        <div className="flex items-center justify-between gap-2">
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
        </div>
        <div className={`${embedded ? '' : 'pl-1 '}flex items-center justify-between gap-2`}>
          <Text tone="secondary" size="xs" className="min-w-0">
            {spec.description}
          </Text>
          <div ref={setStatusSlot} className="shrink-0 flex items-center gap-1.5" />
        </div>
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-4">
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
                <div className="space-y-3">
                  <Panel clip className="p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <StateDot state={snapshot?.health.dot ?? 'idle'} />
                        <Text size="sm" strong className="truncate">
                          {snapshot?.activeLabel ?? '未连接主机'}
                        </Text>
                      </div>
                      <Chip>{snapshot?.mode ?? '未建档'}</Chip>
                    </div>
                    <Text tone="secondary" size="xs" className="block">
                      {snapshot?.health.detail ?? '尚未选择宿主网关档案'}
                      {latency !== null ? ` · ${latency}` : ''}
                    </Text>
                    {activeProfile !== null && (
                      <Text tone="tertiary" size="micro" className="block break-all">
                        目标地址：{activeProfile.endpoint}
                      </Text>
                    )}
                    <div className="flex flex-wrap gap-2 pt-1">
                      <Button
                        variant="outline"
                        size="md"
                        className="flex-1 min-h-[44px] mobile-pressable"
                        onClick={onOpenHostSheet}
                      >
                        切换主机档案
                      </Button>
                      <Button
                        variant="primary"
                        size="md"
                        className="flex-1 min-h-[44px] mobile-pressable"
                        onClick={onOpenConnect}
                      >
                        <PlusIcon size={14} />
                        添加或配对主机
                      </Button>
                    </div>
                  </Panel>

                  {(snapshot?.profiles.length ?? 0) > 0 && (
                    <Panel clip className="p-3 space-y-2">
                      <div className="flex items-center justify-between gap-2 px-1">
                        <Text size="xs" strong>
                          已保存的连接档案 ({snapshot?.profiles.length ?? 0})
                        </Text>
                        <Text tone="tertiary" size="micro">
                          非当前档案可直接删除
                        </Text>
                      </div>
                      <MobileProfileList
                        profiles={snapshot?.profiles ?? []}
                        activeProfileId={snapshot?.activeId ?? null}
                        switchingId={null}
                        onSwitch={onOpenHostSheet}
                      />
                    </Panel>
                  )}
                  <MobileDeviceFactsPanel hostOnline={snapshot?.health.dot === 'done'} />
                </div>
              )}

              {section === 'models' && config !== null && (
                <div className="overflow-x-auto">
                  <ModelsSettings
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
              {section === 'mcp' && <McpSettings />}
              {section === 'skills' && <SkillsSettings />}
              {section === 'pricing' && (
                <div className="overflow-x-auto">
                  <PricingSettings compact={isCompact} />
                </div>
              )}
              {section === 'usage' && (
                <div className="overflow-x-auto">
                  <UsageStatistics mobile={isCompact} />
                </div>
              )}

              {section === 'agents' && (
                <div className="min-h-[420px] flex flex-col">
                  <DocumentEditor
                    documentId="agents"
                    placeholder="写下必须遵守的行为约束与工程规范"
                  />
                </div>
              )}

              {section === 'system' && (
                <div className="space-y-3">
                  <Panel clip className="p-4 space-y-3">
                    <div className="min-w-0 space-y-0.5">
                      <Text size="sm" strong className="block">
                        界面主题
                      </Text>
                      <Text tone="secondary" size="xs" className="block">
                        {theme === 'system'
                          ? '当前跟随系统，自动同步状态栏与工作台外观'
                          : `当前使用${theme === 'paper' ? '素宣' : '曜石'}，选择后立即同步状态栏与工作台外观`}
                      </Text>
                    </div>
                    <ThemeCardPicker
                      layout="grid"
                      value={theme}
                      onChange={(next) => {
                        if (next !== theme) {
                          if (onSelectTheme) onSelectTheme(next);
                          else onToggleTheme();
                        }
                      }}
                    />
                  </Panel>
                  <Panel clip className="p-4">
                    <ToggleField
                      label="应用内浮窗"
                      description="静息时自动隐藏；通话最小化、后台运行进度或跨会话待确认时提醒"
                      control={
                        <Switch
                          checked={mobileIslandEnabled}
                          onChange={(next) => {
                            triggerHaptic('selection');
                            setMobileIslandEnabled(next);
                          }}
                          label="应用内浮窗"
                        />
                      }
                    />
                  </Panel>
                  <Panel clip className="p-4">
                    <ToggleField
                      label="外接键盘回车发送"
                      description="自动模式下仅在接入外接物理键盘时用 Enter 发送（Shift+Enter 换行）；触屏虚拟键盘始终保持换行"
                      control={
                        <SegmentedControl<EnterToSendMode>
                          label="外接键盘回车发送"
                          value={enterToSendMode}
                          onChange={(next) => {
                            triggerHaptic('selection');
                            setEnterToSendMode(next);
                          }}
                          options={[
                            { value: 'auto', label: '自动' },
                            { value: 'on', label: '开启' },
                            { value: 'off', label: '关闭' },
                          ]}
                        />
                      }
                    />
                  </Panel>
                  <Panel clip className="p-4">
                    <ToggleField
                      label="后台回复与提问提醒"
                      description="后台收到回复或提问时提醒"
                      control={
                        <Switch
                          checked={notificationsEnabled}
                          onChange={() => onToggleNotifications()}
                          label="后台回复与提问提醒"
                        />
                      }
                    />
                    {notificationPermission === 'denied' && (
                      <div className="mt-2 flex items-center justify-between gap-2">
                        <Text tone="secondary" size="xs">
                          系统通知未授权
                        </Text>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => void ipc.mobileOpenAppSettings().catch(() => undefined)}
                        >
                          去开启
                        </Button>
                      </div>
                    )}
                  </Panel>
                  <MobileAttachmentCacheCard />
                </div>
              )}

              {section === 'about' && <MobileAboutPanel sysInfo={sysInfo} />}

              {PREFIX_SETTINGS_SECTIONS.has(section) &&
                (fields.length === 0 ? (
                  <EmptyState
                    title="该分区下没有可配置项"
                    description="配置文件里没有与这个分区匹配的键"
                  />
                ) : (
                  <HairlineStack>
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
                  </HairlineStack>
                ))}
            </>
          )}
          </SettingsHeaderProvider>
        </div>
      </div>
    </div>
  );
};
