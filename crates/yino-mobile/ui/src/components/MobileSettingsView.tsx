import React, { useEffect, useRef, useState } from 'react';
import type { ConnectionSnapshot } from '@yino/ui-core/connectionTypes';
import { useGlobalPresentationMode } from '@yino/ui-core/presentationMode';
import type { SettingsSection, ThemeId } from '@yino/ui-core/types';
import { SETTINGS_SECTION_GROUPS, SETTINGS_SECTIONS } from '@yino/ui-core/components/settings/settingsSections';
import { ChevronRightIcon } from '@yino/ui-core/icons';
import { ListRow, Text } from '@yino/ui-core/components/ui/surfaces';
import type { MobileWindowClass } from '../layout/windowClass';
import { triggerHaptic } from '../layout/nativeBridge';
import { MobileSettingsDetail } from './MobileSettingsDetail';

export interface MobileSettingsViewProps {
  /** 窗口尺寸分级：expanded 下启用 Master-Detail 双栏布局。 */
  windowClass: MobileWindowClass;
  /** 写入远端配置后通知对话输入坞刷新模型与推理选项。 */
  onConfigChanged?: () => void;
  /** 当前主机连接快照。 */
  snapshot: ConnectionSnapshot | null;
  /** 打开主机切换弹出面板。 */
  onOpenHostSheet: () => void;
  /** 打开新增或配对主机页面。 */
  onOpenConnect: () => void;
  /** 当前界面主题。 */
  theme: ThemeId;
  /** 选择主题（三态）。 */
  onSelectTheme?: (next: ThemeId) => void;
  /** 切换主题回调。 */
  onToggleTheme: () => void;
  /** 系统通知开关状态。 */
  notificationsEnabled: boolean;
  /** 切换系统通知开关。 */
  onToggleNotifications: () => void;
  /** 从外部直达指定设置子分区。 */
  initialSection?: SettingsSection | null;
  /** 消费完外部直达分区后回调清空。 */
  onConsumeInitialSection?: () => void;
  /** 单栏推入详情页显隐变化，供外层宿主机隐藏双顶栏。 */
  onDetailOpenChange?: (open: boolean) => void;
}

const SECTION_GROUPS = SETTINGS_SECTION_GROUPS.map((group) => ({
  title: group.title,
  ids: group.ids.filter((id) => id !== 'companion'),
}));

/** 移动端与平板设置页：Compact/Medium 走推入式单栏，Expanded 走左侧导航 + 右侧详情双栏。 */
export const MobileSettingsView: React.FC<MobileSettingsViewProps> = ({
  windowClass,
  onConfigChanged,
  snapshot,
  onOpenHostSheet,
  onOpenConnect,
  theme,
  onSelectTheme,
  onToggleTheme,
  notificationsEnabled,
  onToggleNotifications,
  initialSection = null,
  onConsumeInitialSection,
  onDetailOpenChange,
}) => {
  const [activeSection, setActiveSection] = useState<SettingsSection | null>(initialSection);
  const { mode: presentationMode } = useGlobalPresentationMode();
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState<number | null>(null);

  useEffect(() => {
    if (initialSection === null) return;
    setActiveSection(initialSection);
    onConsumeInitialSection?.();
  }, [initialSection, onConsumeInitialSection]);

  useEffect(() => {
    const node = hostRef.current;
    if (node === null || typeof ResizeObserver === 'undefined') return undefined;
    const sync = (): void => setContainerWidth(node.getBoundingClientRect().width);
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const splitMode = containerWidth === null ? windowClass === 'expanded' : containerWidth >= 680;
  const detailPushed = !splitMode && activeSection !== null;

  useEffect(() => {
    onDetailOpenChange?.(detailPushed);
    return () => {
      onDetailOpenChange?.(false);
    };
  }, [detailPushed, onDetailOpenChange]);
  const currentSection: SettingsSection = activeSection ?? 'connection';
  const detailCompact = splitMode
    ? containerWidth !== null && containerWidth - 232 < 560
    : windowClass === 'compact';
  const showList = splitMode || activeSection === null;
  const showDetail = splitMode || activeSection !== null;

  return (
    <div
      ref={hostRef}
      className={
        splitMode
          ? 'flex-1 min-h-0 flex flex-row bg-sidebar overflow-clip'
          : 'flex-1 min-h-0 flex flex-col bg-sidebar overflow-clip'
      }
    >
      {showList && (
        <nav
          aria-label="设置分区"
          className={
            splitMode
              ? 'w-[232px] shrink-0 h-full overflow-y-auto px-3 py-3.5 hairline-r border-border-hairline bg-sidebar'
              : 'flex-1 min-h-0 overflow-y-auto px-3.5 py-3 bg-sidebar'
          }
        >
          <div className="space-y-4">
            {SECTION_GROUPS.map((group) => (
              <section key={group.title} className="space-y-1.5">
                <Text tone="tertiary" size="xs" className="block px-2 font-medium">
                  {group.title}
                </Text>
                <div className="rounded-[14px] bg-surface hairline border-border-hairline divide-hairline divide-border-hairline overflow-clip">
                  {group.ids.map((id) => {
                    const spec = SETTINGS_SECTIONS.find((item) => item.id === id);
                    if (spec === undefined) return null;
                    const Icon = spec.icon;
                    const selected = splitMode && currentSection === spec.id;
                    return (
                      <ListRow
                        key={spec.id}
                        selected={selected}
                        onClick={() => {
                          triggerHaptic('selection');
                          setActiveSection(spec.id);
                        }}
                        className={`${splitMode ? 'min-h-[44px]' : 'min-h-[52px]'} px-3.5 py-2.5 gap-3 border-b-0 mobile-pressable`}
                      >
                        <Icon size={16} className="shrink-0 text-text-secondary" />
                        <div className="min-w-0 flex-1">
                          <Text size="sm" strong={selected || !splitMode} className="block truncate">
                            {spec.label}
                          </Text>
                        </div>
                        {!splitMode && spec.id === 'system' && (
                          <Text tone="tertiary" size="xs" className="shrink-0 max-w-[140px] truncate">
                            {`${theme === 'system' ? '跟随系统' : theme === 'paper' ? '素宣' : '曜石'} · ${
                              presentationMode === 'everyday' ? '日常办公' : '软件工程'
                            }`}
                          </Text>
                        )}
                        {!splitMode && spec.id === 'connection' && (
                          <Text tone="tertiary" size="xs" className="shrink-0 max-w-[100px] truncate">
                            {snapshot?.activeLabel ?? '未连接'}
                          </Text>
                        )}
                        {!splitMode && <ChevronRightIcon size={15} className="shrink-0 text-text-tertiary" />}
                      </ListRow>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        </nav>
      )}
      {showDetail && (
        <div className={splitMode ? 'flex-1 min-w-0 min-h-0 flex flex-col bg-surface' : 'flex-1 min-h-0 flex flex-col'}>
          <MobileSettingsDetail
            section={splitMode ? currentSection : (activeSection as SettingsSection)}
            windowClass={windowClass}
            compactContent={detailCompact}
            embedded={splitMode}
            onBack={() => setActiveSection(null)}
            onConfigChanged={onConfigChanged}
            snapshot={snapshot}
            onOpenHostSheet={onOpenHostSheet}
            onOpenConnect={onOpenConnect}
            theme={theme}
            onSelectTheme={onSelectTheme}
            onToggleTheme={onToggleTheme}
            notificationsEnabled={notificationsEnabled}
            onToggleNotifications={onToggleNotifications}
          />
        </div>
      )}
    </div>
  );
};
