import React from 'react';
import { IconButton } from '@yino/ui-core/components/ui/controls';
import { Text, type StateDotState } from '@yino/ui-core/components/ui/surfaces';
import {
  AgentIcon,
  ChecklistIcon,
  ChevronDownIcon,
  GaugeIcon,
  IconCompose,
  MenuLinesIcon,
  MoreIcon,
  RefreshIcon,
  TerminalIcon,
} from '@yino/ui-core/icons';
import type { MobileWindowClass } from '../layout/windowClass';
import { isMobileNativeHost, mobileShowActionSheet } from '@yino/ui-core/ipcMobileNative';
import { useSessionPresentationMode } from '@yino/ui-core/presentationMode';
import { registerBackHandler, triggerHaptic } from '../layout/nativeBridge';
import { PhoneHandsetIcon } from './MobileIncomingCall';
import {
  entryAriaLabel,
  formatEntryBadgeCount,
  moreAriaLabel,
  resolveTopBarSessionEntries,
  type SessionEntryKey,
} from './mobileTopBarEntries';

export interface MobileTopBarProps {
  windowClass: MobileWindowClass;
  /** 矮屏横屏态：顶栏压缩为 44px 并把指标详情收入右上角图标入口。 */
  shortViewport?: boolean;
  /** 超窄竖屏（<360px 折叠外屏/分屏）：会话详情且已有角标时避让顶栏电话键，避免挤压标题。 */
  ultraCompact?: boolean;
  onToggleNav: () => void;
  title: string;
  statusDot?: StateDotState;
  onOpenHostSheet: () => void;
  /** 仅主会话与首屏在左侧紧邻折叠键显示「新建会话」撰写按钮。 */
  showNewChat: boolean;
  /** 是否为首屏（居中显示 Yino 标识）。 */
  isHome?: boolean;
  /** 是否在对话页允许显示后台任务、子代理与目标入口。 */
  showSessionBadges: boolean;
  /** 非对话页或未连接时在右侧显示刷新动作。 */
  showRefresh: boolean;
  /** 二级页面（设置、用量、记忆等）：左侧换成返回，标题点击也返回，不再弹主机面板。 */
  showBack?: boolean;
  onBack?: () => void;
  /** 首屏打电话：从顶栏直接发起语音通话，与输入坞里的「打电话」同一动作。 */
  onStartCall?: () => void;
  inSessionDetail: boolean;
  sessionKey?: string | null;
  goalCount: number;
  goalRunningCount?: number;
  subagentCount: number;
  subagentRunningCount?: number;
  jobCount: number;
  jobRunningCount?: number;
  refreshBusy: boolean;
  onCreateDraft: () => void;
  onOpenGoals: () => void;
  onOpenSubagents: () => void;
  onOpenJobs: () => void;
  onOpenMetrics?: () => void;
  onRefresh: () => void;
}

/** 叠在右上角入口图标上的运行中数量角标；没有运行中任务时不渲染。 */
const EntryBadge: React.FC<{ count: number }> = ({ count }) => {
  const text = formatEntryBadgeCount(count);
  if (text === null) return null;
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute top-1.5 right-1.5 min-w-[16px] h-4 px-1 rounded-full bg-primary text-primary-foreground text-[10px] leading-4 text-center tabular-nums"
    >
      {text}
    </span>
  );
};

const ENTRY_ICON: Record<SessionEntryKey, React.ReactNode> = {
  jobs: <TerminalIcon size={18} />,
  subagents: <AgentIcon size={18} />,
  goals: <ChecklistIcon size={18} />,
};

/** 移动端唯一 52px 原生顶部应用栏：左侧合并侧栏切换与新建撰写，右侧按需展示角标或刷新。 */
export const MobileTopBar: React.FC<MobileTopBarProps> = ({
  windowClass,
  shortViewport = false,
  onToggleNav,
  title,
  onOpenHostSheet,
  showNewChat,
  isHome: isHomeProp,
  showSessionBadges,
  showRefresh,
  showBack = false,
  onBack,
  onStartCall,
  inSessionDetail,
  sessionKey = null,
  goalCount,
  goalRunningCount = 0,
  subagentCount,
  subagentRunningCount = 0,
  jobCount,
  jobRunningCount = 0,
  refreshBusy,
  onCreateDraft,
  onOpenGoals,
  onOpenSubagents,
  onOpenJobs,
  onOpenMetrics,
  onRefresh,
}) => {
  const {
    mode: presentationMode,
    isOverridden,
    setOverride,
    clearOverride,
  } = useSessionPresentationMode(sessionKey);
  const [moreOpen, setMoreOpen] = React.useState(false);
  const moreRootRef = React.useRef<HTMLDivElement | null>(null);
  const entryPlan = resolveTopBarSessionEntries(
    showSessionBadges && inSessionDetail,
    {
      goalCount,
      goalRunningCount,
      subagentCount,
      subagentRunningCount,
      jobCount,
      jobRunningCount,
    },
    presentationMode,
  );
  const onOpenByKey: Record<SessionEntryKey, () => void> = {
    jobs: onOpenJobs,
    subagents: onOpenSubagents,
    goals: onOpenGoals,
  };
  const showSessionMenu = showSessionBadges && inSessionDetail;
  const onlyEntry = showSessionMenu ? null : entryPlan.singleEntry;
  const showMore = showSessionMenu || entryPlan.mode === 'more';
  const showMetricsInMenu =
    onOpenMetrics !== undefined && (presentationMode === 'everyday' || shortViewport);

  React.useEffect(() => {
    if (!moreOpen) return undefined;
    if (!showMore) {
      setMoreOpen(false);
      return undefined;
    }
    const closeOnOutsidePointer = (event: PointerEvent): void => {
      const target = event.target;
      if (target instanceof Node && moreRootRef.current?.contains(target) === true) return;
      setMoreOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setMoreOpen(false);
    };
    const offBack = registerBackHandler(() => {
      setMoreOpen(false);
      return true;
    });
    document.addEventListener('pointerdown', closeOnOutsidePointer, true);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      offBack();
      document.removeEventListener('pointerdown', closeOnOutsidePointer, true);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [moreOpen, showMore]);

  const isHome = isHomeProp ?? (!showBack && !inSessionDetail && showSessionBadges);

  return (
  <header
    className={`relative shrink-0 ${shortViewport ? 'h-[44px]' : 'h-[52px]'} px-2.5 bg-canvas flex items-center justify-between gap-2 ${
      isHome ? '' : 'hairline-b border-border-hairline'
    }`}
  >
    <div className="flex items-center gap-0.5 min-w-0 flex-1">
      {showBack ? (
        <IconButton
          label="返回"
          className="min-w-[44px] min-h-[44px] shrink-0 mobile-pressable"
          onClick={() => {
            triggerHaptic('selection');
            onBack?.();
          }}
        >
          <ChevronDownIcon size={18} className="rotate-90" />
        </IconButton>
      ) : (
        windowClass !== 'medium' && (
          <IconButton
            label="打开导航抽屉"
            className="min-w-[44px] min-h-[44px] shrink-0 mobile-pressable"
            onClick={() => {
              triggerHaptic('selection');
              onToggleNav();
            }}
          >
            <MenuLinesIcon size={20} />
          </IconButton>
        )
      )}
      {!isHome && !inSessionDetail && showNewChat && (
        <IconButton
          label="新建会话"
          className="min-w-[44px] min-h-[44px] shrink-0 mobile-pressable"
          onClick={onCreateDraft}
        >
          <IconCompose size={18} />
        </IconButton>
      )}

      {isHome ? (
        <button
          type="button"
          aria-label="Yino"
          onClick={() => {
            triggerHaptic('selection');
            onOpenHostSheet();
          }}
          className="pointer-events-auto absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 min-h-[44px] px-3 inline-flex items-center justify-center rounded-lg mobile-pressable"
        >
          <span className="text-[17px] font-semibold tracking-[-0.015em] text-text-primary">
            Yino
          </span>
        </button>
      ) : (
        <button
          type="button"
          aria-label={title}
          title={title}
          className="flex items-center gap-2 min-w-0 flex-1 text-left min-h-[44px] px-1 rounded-lg mobile-pressable"
          onClick={() => {
            triggerHaptic('selection');
            if (showBack) {
              onBack?.();
              return;
            }
            onOpenHostSheet();
          }}
        >
          <Text size="sm" strong className="min-w-0 flex-1 truncate">
            {title}
          </Text>
        </button>
      )}
    </div>

    <div className="flex items-center gap-0.5 shrink-0">
      {shortViewport && showSessionBadges && inSessionDetail && !showSessionMenu && onOpenMetrics !== undefined && (
        <IconButton
          label="指标详情"
          className="min-w-[44px] min-h-[44px] mobile-pressable"
          onClick={() => {
            triggerHaptic('selection');
            onOpenMetrics();
          }}
        >
          <GaugeIcon size={17} />
        </IconButton>
      )}
      {showSessionBadges && !inSessionDetail && onStartCall !== undefined && (
        <IconButton
          label="打电话"
          className="min-w-[44px] min-h-[44px] mobile-pressable"
          onClick={() => {
            triggerHaptic('selection');
            onStartCall();
          }}
        >
          <PhoneHandsetIcon size={18} />
        </IconButton>
      )}
      {onlyEntry !== null && (
        <IconButton
          label={entryAriaLabel(onlyEntry.label, onlyEntry.runningCount, onlyEntry.totalCount)}
          className="relative min-w-[44px] min-h-[44px] mobile-pressable"
          onClick={() => {
            triggerHaptic('selection');
            onOpenByKey[onlyEntry.key]();
          }}
        >
          {ENTRY_ICON[onlyEntry.key]}
          <EntryBadge count={onlyEntry.runningCount} />
        </IconButton>
      )}
      {showMore && (
        <div ref={moreRootRef} className="relative">
          <IconButton
            label={moreAriaLabel(entryPlan.totalRunningCount, entryPlan.entries.length)}
            aria-haspopup="menu"
            aria-expanded={moreOpen}
            className="relative min-w-[44px] min-h-[44px] mobile-pressable"
            onClick={() => {
              triggerHaptic('selection');
              if (isMobileNativeHost()) {
                const modeItems = showSessionMenu
                  ? [
                      {
                        id: 'mode:everyday',
                        label: '日常办公',
                        subtitle: '简洁过程与结果',
                        section: 'mode',
                        icon: 'everyday',
                        selected: presentationMode === 'everyday',
                      },
                      {
                        id: 'mode:engineering',
                        label: '软件工程',
                        subtitle: '完整日志与指标',
                        section: 'mode',
                        icon: 'engineering',
                        selected: presentationMode === 'engineering',
                      },
                      ...(isOverridden
                        ? [
                            {
                              id: 'mode:reset',
                              label: '恢复默认',
                              section: 'mode_reset',
                            },
                          ]
                        : []),
                    ]
                  : [];
                const activityItems = entryPlan.entries.map((entry) => ({
                  id: entry.key,
                  label: entry.label,
                  icon: entry.key,
                  badge: formatEntryBadgeCount(entry.runningCount) ?? undefined,
                }));
                const metricsItems = showMetricsInMenu
                  ? [
                      {
                        id: 'metrics',
                        label: '会话指标',
                        icon: 'metrics',
                      },
                    ]
                  : [];
                void mobileShowActionSheet({
                  title: '会话菜单',
                  layout: 'grid',
                  items: [...modeItems, ...activityItems, ...metricsItems],
                })
                  .then((choice) => {
                    if (choice === 'mode:everyday') setOverride('everyday');
                    else if (choice === 'mode:engineering') setOverride('engineering');
                    else if (choice === 'mode:reset') clearOverride();
                    else if (choice === 'metrics') onOpenMetrics?.();
                    else if (choice === 'jobs' || choice === 'subagents' || choice === 'goals') {
                      onOpenByKey[choice]();
                    }
                  })
                  .catch(() => setMoreOpen((open) => !open));
                return;
              }
              setMoreOpen((open) => !open);
            }}
          >
            <MoreIcon size={18} />
            <EntryBadge count={entryPlan.totalRunningCount} />
          </IconButton>
          {moreOpen && (
            <div
              role="menu"
              className="absolute right-0 top-[calc(100%+4px)] z-[900] w-52 rounded-xl border border-border-hairline bg-surface p-1 shadow-panel"
            >
              {showSessionMenu && (
                <div className="px-2 pt-1.5 pb-1.5 mb-1 hairline-b border-border-hairline space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <Text tone="tertiary" size="micro">
                      显示模式
                    </Text>
                    {isOverridden && (
                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic('selection');
                          clearOverride();
                          setMoreOpen(false);
                        }}
                        className="text-micro text-text-tertiary hover:text-text-primary"
                      >
                        恢复默认
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    role="menuitemradio"
                    aria-checked={presentationMode === 'everyday'}
                    onClick={() => {
                      triggerHaptic('selection');
                      setOverride('everyday');
                      setMoreOpen(false);
                    }}
                    className={`w-full min-h-[40px] px-2 flex items-center justify-between rounded-lg text-left text-row ${
                      presentationMode === 'everyday'
                        ? 'bg-active text-text-primary font-medium'
                        : 'text-text-secondary hover:bg-hover'
                    }`}
                  >
                    <span>日常办公</span>
                    {presentationMode === 'everyday' && <span className="text-micro">当前</span>}
                  </button>
                  <button
                    type="button"
                    role="menuitemradio"
                    aria-checked={presentationMode === 'engineering'}
                    onClick={() => {
                      triggerHaptic('selection');
                      setOverride('engineering');
                      setMoreOpen(false);
                    }}
                    className={`w-full min-h-[40px] px-2 flex items-center justify-between rounded-lg text-left text-row ${
                      presentationMode === 'engineering'
                        ? 'bg-active text-text-primary font-medium'
                        : 'text-text-secondary hover:bg-hover'
                    }`}
                  >
                    <span>软件工程</span>
                    {presentationMode === 'engineering' && <span className="text-micro">当前</span>}
                  </button>
                </div>
              )}
              {entryPlan.entries.map((entry) => {
                const badgeText = formatEntryBadgeCount(entry.runningCount);
                return (
                  <button
                    key={entry.key}
                    type="button"
                    role="menuitem"
                    aria-label={entryAriaLabel(entry.label, entry.runningCount, entry.totalCount)}
                    className="w-full min-h-[44px] px-2.5 py-2 flex items-center gap-2 rounded-lg text-left transition-colors duration-100 hover:bg-hover mobile-pressable"
                    onClick={() => {
                      triggerHaptic('selection');
                      setMoreOpen(false);
                      onOpenByKey[entry.key]();
                    }}
                  >
                    <span className="shrink-0 text-text-secondary">{ENTRY_ICON[entry.key]}</span>
                    <Text size="sm" className="min-w-0 flex-1 truncate">
                      {entry.label}
                    </Text>
                    {badgeText !== null && (
                      <span
                        aria-hidden="true"
                        className="shrink-0 min-w-[20px] h-5 px-1.5 rounded-full bg-primary text-primary-foreground text-[11px] leading-5 text-center tabular-nums"
                      >
                        {badgeText}
                      </span>
                    )}
                  </button>
                );
              })}
              {showMetricsInMenu && (
                <button
                  type="button"
                  role="menuitem"
                  className="w-full min-h-[44px] px-2.5 py-2 flex items-center gap-2 rounded-lg text-left transition-colors duration-100 hover:bg-hover mobile-pressable"
                  onClick={() => {
                    triggerHaptic('selection');
                    setMoreOpen(false);
                    onOpenMetrics?.();
                  }}
                >
                  <span className="shrink-0 text-text-secondary">
                    <GaugeIcon size={17} />
                  </span>
                  <Text size="sm" className="min-w-0 flex-1 truncate">
                    会话指标
                  </Text>
                </button>
              )}
            </div>
          )}
        </div>
      )}
      {showRefresh && (
        <IconButton
          label="重新探测与刷新"
          disabled={refreshBusy}
          className="min-w-[44px] min-h-[44px] mobile-pressable"
          onClick={() => {
            triggerHaptic('selection');
            onRefresh();
          }}
        >
          <RefreshIcon size={17} />
        </IconButton>
      )}
    </div>
  </header>
  );
};
