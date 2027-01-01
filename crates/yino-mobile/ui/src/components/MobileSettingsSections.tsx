import React from 'react';
import { BRAND_DISPLAY_NAME, BRAND_SLOGAN } from '@yino/ui-core/brand';
import { normalizeVersionTag } from '@yino/ui-core/releaseNotes';
import { openWebLink } from '@yino/ui-core/conversation/openWebLink';
import { latencyText } from '@yino/ui-core/connectionState';
import type { ConnectionSnapshot } from '@yino/ui-core/connectionTypes';
import * as ipc from '@yino/ui-core/ipc';
import type { SystemInfo, ThemeId, PresentationMode } from '@yino/ui-core/types';
import { useGlobalPresentationMode } from '@yino/ui-core/presentationMode';
import { ThemeCardPicker } from '@yino/ui-core/components/settings/ThemeCardPicker';
import { Button, SegmentedControl, Switch } from '@yino/ui-core/components/ui/controls';
import { Select } from '@yino/ui-core/components/ui/overlays';
import { Banner, Chip, StateDot, Text } from '@yino/ui-core/components/ui/surfaces';
import { AlertCircleIcon, ChevronRightIcon, PlusIcon, YinoLogo } from '@yino/ui-core/icons';
import { UpdateProgressBar } from '@yino/ui-core/components/ui/UpdateProgressBar';
import type { EnterToSendMode } from '../layout/enterToSendPref';
import { triggerHaptic } from '../layout/nativeBridge';
import { MobileAttachmentCacheCard } from './MobileAttachmentCacheCard';
import { MobileDeviceFactsPanel } from './MobileDeviceFactsPanel';
import { MobileProfileList } from './MobileProfileList';
import { checkForUpdate, openUpdatePrompt, useMobileUpdate } from './mobileUpdate';

const INSET_CARD = 'rounded-[14px] bg-surface hairline border-border-hairline overflow-clip';

export const MobileSystemSection: React.FC<{
  compact: boolean;
  theme: ThemeId;
  onSelectTheme?: (next: ThemeId) => void;
  onToggleTheme: () => void;
  mobileIslandEnabled: boolean;
  onToggleIsland: (next: boolean) => void;
  enterToSendMode: EnterToSendMode;
  onChangeEnterToSend: (next: EnterToSendMode) => void;
  notificationsEnabled: boolean;
  onToggleNotifications: () => void;
  notificationPermission: 'granted' | 'denied' | undefined;
}> = ({
  compact,
  theme,
  onSelectTheme,
  onToggleTheme,
  mobileIslandEnabled,
  onToggleIsland,
  enterToSendMode,
  onChangeEnterToSend,
  notificationsEnabled,
  onToggleNotifications,
  notificationPermission,
}) => {
  const { mode: presentationMode, setMode: setPresentationMode } = useGlobalPresentationMode();
  return (
  <div className="space-y-4">
    <section className="space-y-1.5">
      <Text tone="tertiary" size="xs" className="block px-2 font-medium">
        外观
      </Text>
      <div className={`${INSET_CARD} p-3.5`}>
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
      </div>
      <Text tone="tertiary" size="micro" className="block px-2">
        {theme === 'system'
          ? '跟随系统自动同步状态栏与工作台外观'
          : `当前使用${theme === 'paper' ? '素宣' : '曜石'}，切换后立即生效`}
      </Text>
    </section>

    <section className="space-y-1.5">
      <Text tone="tertiary" size="xs" className="block px-2 font-medium">
        交互与提醒
      </Text>
      <div className={`${INSET_CARD} px-3.5 divide-hairline divide-border-hairline`}>
        <div className="min-h-[52px] py-2.5 flex items-center justify-between gap-3">
          <div className="min-w-0 space-y-0.5">
            <Text size="sm" className="block">
              使用模式
            </Text>
            <Text tone="tertiary" size="micro" className="block">
              {presentationMode === 'everyday'
                ? '聚焦对话与结果，隐藏技术日志'
                : '展示完整调用日志、路径与指标'}
            </Text>
          </div>
          {compact ? (
            <Select
              label="使用模式"
              variant="inline"
              value={presentationMode}
              onChange={(next) => {
                triggerHaptic('selection');
                void setPresentationMode(next as PresentationMode).catch(() => undefined);
              }}
              options={[
                { value: 'everyday', label: '日常办公', hint: '简洁过程，聚焦对话与结果' },
                { value: 'engineering', label: '软件工程', hint: '完整工具调用、路径与指标' },
              ]}
            />
          ) : (
            <SegmentedControl<PresentationMode>
              label="使用模式"
              value={presentationMode}
              onChange={(next) => {
                triggerHaptic('selection');
                void setPresentationMode(next).catch(() => undefined);
              }}
              options={[
                { value: 'everyday', label: '日常办公' },
                { value: 'engineering', label: '软件工程' },
              ]}
            />
          )}
        </div>

        <div className="min-h-[52px] py-2.5 flex items-center justify-between gap-3">
          <div className="min-w-0 space-y-0.5">
            <Text size="sm" className="block">
              应用内浮窗
            </Text>
            <Text tone="tertiary" size="micro" className="block">
              通话最小化或后台运行进度提醒
            </Text>
          </div>
          <Switch
            checked={mobileIslandEnabled}
            onChange={(next) => {
              triggerHaptic('selection');
              onToggleIsland(next);
            }}
            label="应用内浮窗"
          />
        </div>

        <div className="min-h-[52px] py-2.5 flex items-center justify-between gap-3">
          <Text size="sm" className="min-w-0 truncate">
            外接键盘回车发送
          </Text>
          {compact ? (
            <Select
              label="外接键盘回车发送"
              variant="inline"
              value={enterToSendMode}
              onChange={(next) => {
                triggerHaptic('selection');
                onChangeEnterToSend(next as EnterToSendMode);
              }}
              options={[
                { value: 'auto', label: '自动', hint: '仅物理键盘回车发送' },
                { value: 'on', label: '开启', hint: '回车直接发送' },
                { value: 'off', label: '关闭', hint: '回车始终换行' },
              ]}
            />
          ) : (
            <SegmentedControl<EnterToSendMode>
              label="外接键盘回车发送"
              value={enterToSendMode}
              onChange={(next) => {
                triggerHaptic('selection');
                onChangeEnterToSend(next);
              }}
              options={[
                { value: 'auto', label: '自动' },
                { value: 'on', label: '开启' },
                { value: 'off', label: '关闭' },
              ]}
            />
          )}
        </div>

        <div className="min-h-[52px] py-2.5 flex items-center justify-between gap-3">
          <Text size="sm" className="min-w-0 truncate">
            后台回复与提问提醒
          </Text>
          <Switch
            checked={notificationsEnabled}
            onChange={() => onToggleNotifications()}
            label="后台回复与提问提醒"
          />
        </div>

        {notificationPermission === 'denied' && (
          <button
            type="button"
            onClick={() => void ipc.mobileOpenAppSettings().catch(() => undefined)}
            className="w-full min-h-[44px] py-2 flex items-center justify-between gap-2 text-left active:opacity-70"
          >
            <Text tone="secondary" size="xs">
              系统通知未授权
            </Text>
            <span className="inline-flex items-center gap-0.5 text-xs text-text-link">
              去开启
              <ChevronRightIcon size={14} />
            </span>
          </button>
        )}
      </div>
    </section>

    <section className="space-y-1.5">
      <Text tone="tertiary" size="xs" className="block px-2 font-medium">
        存储
      </Text>
      <MobileAttachmentCacheCard />
    </section>
  </div>
  );
};

export const MobileConnectionSection: React.FC<{
  snapshot: ConnectionSnapshot | null;
  onOpenHostSheet: () => void;
  onOpenConnect: () => void;
}> = ({ snapshot, onOpenHostSheet, onOpenConnect }) => {
  const latency = latencyText(snapshot?.latencyMs ?? null);
  const activeProfile = snapshot?.profiles.find((p) => p.id === snapshot.activeId) ?? null;

  return (
    <div className="space-y-4">
      <div className={`${INSET_CARD} p-4 space-y-3`}>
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
          {latency !== null && !(snapshot?.health.detail ?? '').includes(latency)
            ? ` · ${latency}`
            : ''}
        </Text>
        {activeProfile !== null && (
          <Text tone="tertiary" size="micro" className="block break-all">
            {activeProfile.endpoint}
          </Text>
        )}
        <div className="flex gap-2.5 pt-1">
          <Button
            variant="outline"
            size="md"
            className="flex-1 min-h-[44px] rounded-[12px] mobile-pressable"
            onClick={onOpenHostSheet}
          >
            切换主机
          </Button>
          <Button
            variant="primary"
            size="md"
            className="flex-1 min-h-[44px] rounded-[12px] mobile-pressable"
            onClick={onOpenConnect}
          >
            <PlusIcon size={14} />
            添加或配对
          </Button>
        </div>
      </div>

      {(snapshot?.profiles.length ?? 0) > 0 && (
        <section className="space-y-1.5">
          <div className="flex items-center justify-between gap-2 px-2">
            <Text tone="tertiary" size="xs" className="font-medium">
              已保存的连接档案 ({snapshot?.profiles.length ?? 0})
            </Text>
            <Text tone="tertiary" size="micro">
              非当前可删除
            </Text>
          </div>
          <div className={`${INSET_CARD} px-1`}>
            <MobileProfileList
              profiles={snapshot?.profiles ?? []}
              activeProfileId={snapshot?.activeId ?? null}
              switchingId={null}
              onSwitch={onOpenHostSheet}
            />
          </div>
        </section>
      )}

      <section className="space-y-1.5">
        <Text tone="tertiary" size="xs" className="block px-2 font-medium">
          这台设备
        </Text>
        <MobileDeviceFactsPanel hostOnline={snapshot?.health.dot === 'done'} />
      </section>
    </div>
  );
};

export const MobileAboutPanel: React.FC<{ sysInfo: SystemInfo | null }> = ({ sysInfo }) => {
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
    <div className="space-y-5 pt-6 pb-4">
      <div className="flex flex-col items-center gap-3 text-center">
        <YinoLogo size={52} />
        <div className="space-y-1">
          <Text size="base" strong className="block">
            {BRAND_DISPLAY_NAME}
          </Text>
          <Text tone="secondary" size="sm" className="block">
            {BRAND_SLOGAN}
          </Text>
          <Text tone="tertiary" size="xs" className="block tabular-nums">
            客户端版本 {sysInfo?.app_version ?? '未知'}
            {sysInfo?.github ? ` · ${sysInfo.github.license}` : ''}
          </Text>
        </div>
      </div>

      {sysInfo?.github !== undefined && sysInfo.github !== null && (
        <div className={`${INSET_CARD} divide-hairline divide-border-hairline`}>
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
              className="w-full min-h-[48px] px-4 flex items-center justify-between gap-2 text-left active:bg-hover disabled:opacity-45"
            >
              <Text size="sm">{link.label}</Text>
              <ChevronRightIcon size={15} className="shrink-0 text-text-tertiary" />
            </button>
          ))}
        </div>
      )}

      <div className="space-y-2.5">
        {update.error !== null ? (
          <Banner tone="danger" icon={<AlertCircleIcon size={14} />} title={update.error} />
        ) : update.phase === 'downloading' ? (
          <div className={`${INSET_CARD} p-3.5 text-left`}>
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
          </div>
        ) : update.acting !== null ? (
          <Text tone="secondary" size="xs" className="block text-center">
            {update.acting}
          </Text>
        ) : update.result !== null ? (
          <Text tone="secondary" size="xs" className="block text-center">
            {update.result.update_available
              ? `发现新版本 ${normalizeVersionTag(update.result.latest)}`
              : `已是最新版本 ${update.result.current}`}
          </Text>
        ) : null}
        <Button
          variant={update.result?.update_available ? 'primary' : 'outline'}
          className="w-full min-h-[46px] rounded-[12px] mobile-pressable"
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
