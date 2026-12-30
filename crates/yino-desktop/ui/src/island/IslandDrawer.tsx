import React from 'react';
import {
  AlertCircleIcon,
  CloseIcon,
  OpenInAppIcon,
} from '@yino/ui-core/icons';
import { PinIcon } from '@yino/ui-core/companionIcons';
import { BrandOrb, type BrandOrbMood } from '@yino/ui-core/components/ui/BrandOrb';
import type { ComposerVoice } from '@yino/ui-core/components/conversation/useComposerVoice';
import type { AnswerItem } from '@yino/ui-core/conversation/questions';
import type { IslandRuntimeSyncState } from '@yino/ui-core/ipcPreferences';
import type { WakeListenerStatus } from '@yino/ui-core/speech/wakeWord';
import { Button, IconButton, SegmentedControl, type SegmentedOption } from '@yino/ui-core/components/ui/controls';
import { Banner } from '@yino/ui-core/components/ui/surfaces';
import type { IslandResizeDirection } from '@yino/ui-core/types';
import { IslandCallStage } from './IslandCallStage';
import { IslandResizeHandles } from './IslandResizeHandles';
import { CompanionActivityView } from './CompanionActivityView';
import { ClipboardSenseChip } from './ClipboardSenseChip';
import { CompanionComposer, type CompanionComposerSubmitOptions } from './CompanionComposer';
import { CompanionMicroChat } from './CompanionMicroChat';
import { CompanionQuestionBanner } from './CompanionQuestionBanner';
import { CompanionSessionBar, type SelectedOrbSession } from './CompanionSessionBar';
import { useIslandMicroChat } from './useIslandMicroChat';

/*
 * 独立悬浮球展开态面板（固定 396px 宽，按停靠方向向屏内展开）：
 * - 顶栏支持原生鼠标拖拽、双击居中复位与图钉钉住；
 * - 内嵌「对话 / 运行中 / 通话」三页签，支持会话自由切换、纯正文微对话、
 *   输入坞上方工作状态条与发送/停止键原位切换。
 */

export type IslandDrawerTab = 'chat' | 'activity' | 'call';

const TAB_OPTIONS: readonly SegmentedOption<IslandDrawerTab>[] = [
  { value: 'chat', label: '对话' },
  { value: 'activity', label: '运行中' },
  { value: 'call', label: '通话' },
];

const HEADER_DRAG_THRESHOLD_PX = 5;

export interface StagedIslandFile {
  name: string;
  path: string;
}

export interface IslandRecentNotice {
  seq?: number;
  status: string;
  title: string;
  body?: string;
  sessionId: string;
  action?: string | null;
  settingsSection?: string | null;
}

export interface IslandAnswerPayload {
  selected: string[];
  custom: string | null;
}

export interface IslandDrawerProps {
  name: string;
  mood: BrandOrbMood;
  tab: IslandDrawerTab;
  sessionMode: 'follow-main' | 'session' | 'new';
  sessionLabel: string;
  onFollowMainSession: () => void;
  onSelectOrbSession: (target: SelectedOrbSession) => void;
  onNewChat: () => void;
  active: boolean;
  draggable: boolean;
  dragActive: boolean;
  onTabChange: (tab: IslandDrawerTab) => void;
  syncState: IslandRuntimeSyncState;
  activeWorkspaceId: string | null;
  activeWorkspacePath: string | null;
  activeSessionId: string;
  microChatRefreshTick: number;
  followToken: number;
  recentNotice: IslandRecentNotice | null;
  voice: ComposerVoice;
  wakeStatus: WakeListenerStatus;
  lastWakeWord: string | null;
  stagedFiles: readonly StagedIslandFile[];
  submitting: boolean;
  answering: boolean;
  feedback: string | null;
  error: string | null;
  drawerRef: React.RefObject<HTMLDivElement | null>;
  composerDraft: string;
  onComposerDraftChange: (value: string) => void;
  selectedModel: string | null;
  onSelectedModelChange: (value: string | null) => void;
  selectedEffort: string | null;
  onSelectedEffortChange: (value: string | null) => void;
  persistedModel?: string | null;
  persistedEffort?: string | null;
  onDraftPresenceChange: (hasDraft: boolean) => void;
  onPickFiles: () => void;
  onCaptureScreen?: () => void;
  onStageClipboardImage?: (staged: StagedIslandFile, prompt?: string) => void;
  onPasteFiles: (files: FileList) => void;
  onRemoveFile: (path: string) => void;
  onSubmitPrompt: (text: string, options?: CompanionComposerSubmitOptions) => Promise<boolean>;
  onAnswerQuestion: (answer: IslandAnswerPayload) => Promise<void>;
  onAnswerFullQuestion: (answers: AnswerItem[]) => Promise<void>;
  onOpenNoticeSession: (sessionId: string) => void;
  onOpenNoticeSettings?: (section: string) => void;
  onDismissNotice: () => void;
  onInterruptTurn?: () => void;
  interrupting?: boolean;
  pinned?: boolean;
  onTogglePinned?: () => void;
  onBeginDrag: () => void;
  onEndDrag?: () => void;
  onBeginResize?: (direction: IslandResizeDirection) => void;
  onEndResize?: () => void;
  fillHeight?: boolean;
  onResetPosition: () => void;
  onOpenMain: () => void;
  onCollapse: () => void;
  onHeaderContextMenu?: () => void;
  onWorkingStateChange?: (working: boolean, canInterrupt: boolean) => void;
}

export const IslandDrawer: React.FC<IslandDrawerProps> = ({
  name,
  mood,
  tab,
  sessionMode,
  sessionLabel,
  onFollowMainSession,
  onSelectOrbSession,
  onNewChat,
  active,
  draggable,
  dragActive,
  onTabChange,
  syncState,
  activeWorkspaceId,
  activeWorkspacePath,
  activeSessionId,
  microChatRefreshTick,
  followToken,
  recentNotice,
  voice,
  wakeStatus,
  lastWakeWord,
  stagedFiles,
  submitting,
  answering,
  feedback,
  error,
  drawerRef,
  composerDraft,
  onComposerDraftChange,
  selectedModel,
  onSelectedModelChange,
  selectedEffort,
  onSelectedEffortChange,
  persistedModel = null,
  persistedEffort = null,
  onDraftPresenceChange,
  onPickFiles,
  onCaptureScreen,
  onStageClipboardImage,
  onPasteFiles,
  onRemoveFile,
  onSubmitPrompt,
  onAnswerFullQuestion,
  onOpenNoticeSession,
  onOpenNoticeSettings,
  onDismissNotice,
  onInterruptTurn,
  interrupting = false,
  pinned = false,
  onTogglePinned,
  onBeginDrag,
  onEndDrag,
  onBeginResize,
  onEndResize,
  fillHeight = false,
  onResetPosition,
  onOpenMain,
  onCollapse,
  onHeaderContextMenu,
  onWorkingStateChange,
}) => {
  const pending = syncState.pendingQuestion;
  const wakeListening = wakeStatus.state === 'listening';

  const microChat = useIslandMicroChat({
    active: tab === 'chat' && activeSessionId.length > 0 && activeWorkspaceId !== null,
    workspaceId: activeWorkspaceId,
    sessionId: activeSessionId.length > 0 ? activeSessionId : null,
    sessionTitle: sessionLabel,
    refreshTick: microChatRefreshTick,
  });

  const followingMainSession =
    sessionMode === 'follow-main' &&
    activeSessionId.length > 0 &&
    activeSessionId === syncState.sessionId;
  const effectiveWorking = followingMainSession
    ? syncState.working || microChat.working
    : sessionMode === 'session' && microChat.working;
  const effectiveWorkingPrimary = followingMainSession
    ? (syncState.workingText ?? microChat.workingPrimary ?? '准备中')
    : (microChat.workingPrimary ?? '准备中');
  const effectiveStartedAtMs = followingMainSession
    ? (syncState.workingStartedAtMs ?? microChat.startedAtMs)
    : microChat.startedAtMs;
  const effectiveCanInterrupt = followingMainSession
    ? Boolean(syncState.canInterrupt || microChat.working)
    : sessionMode === 'session' && microChat.working;
  React.useEffect(() => {
    onWorkingStateChange?.(effectiveWorking, effectiveCanInterrupt);
  }, [effectiveCanInterrupt, effectiveWorking, onWorkingStateChange]);
  const syncedModel = followingMainSession
    ? (syncState.activeModel ?? microChat.sessionModel)
    : sessionMode === 'session'
      ? microChat.sessionModel
      : syncState.activeModel;
  const syncedEffort = followingMainSession ? syncState.activeReasoningEffort : null;

  const handleHeaderPointerDown = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (!draggable || event.button !== 0) return;
    if ((event.target as HTMLElement | null)?.closest('button, [role="group"]') !== null) return;
    const origin = { x: event.clientX, y: event.clientY };
    let started = false;
    const handleMove = (moveEvent: PointerEvent): void => {
      if (Math.hypot(moveEvent.clientX - origin.x, moveEvent.clientY - origin.y) >= HEADER_DRAG_THRESHOLD_PX) {
        started = true;
        window.removeEventListener('pointermove', handleMove);
        onBeginDrag();
      }
    };
    const cleanup = (): void => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', cleanup);
      window.removeEventListener('mouseup', cleanup);
      if (started) onEndDrag?.();
    };
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', cleanup);
    window.addEventListener('mouseup', cleanup);
  };

  return (
    <div
      ref={drawerRef}
      className={`island-panel-in relative w-full ${
        fillHeight ? 'h-full' : ''
      } rounded-lg bg-island-panel hairline shadow-island overflow-clip select-none flex flex-col ${
        dragActive ? 'border-focus' : 'border-island-border'
      }`}
    >
      {onBeginResize && onEndResize && (
        <IslandResizeHandles onBeginResize={onBeginResize} onEndResize={onEndResize} />
      )}
      {/* 顶栏（40px 全站统一高度，空白处支持原生拖拽、双击复位与原生右键菜单） */}
      <div
        onPointerDown={handleHeaderPointerDown}
        onContextMenu={(event) => {
          event.preventDefault();
          event.stopPropagation();
          onHeaderContextMenu?.();
        }}
        onDoubleClick={(event) => {
          if ((event.target as HTMLElement | null)?.closest('button, [role="group"]') !== null) return;
          if (draggable) onResetPosition();
        }}
        className="h-10 px-3 flex items-center justify-between gap-2 hairline-b border-border-hairline"
      >
        <div className="flex min-w-0 items-center gap-2">
          <BrandOrb
            size="sm"
            mood={mood}
            showStatusDot
            wakeListening={wakeListening}
            levelSource={
              voice.phase === 'listening'
                ? 'mic'
                : voice.phase === 'speaking'
                  ? 'tts'
                  : undefined
            }
            animate={active}
          />
          <span className="truncate text-row font-medium text-text-primary">{name}</span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <SegmentedControl<IslandDrawerTab>
            label="悬浮球视图"
            options={TAB_OPTIONS}
            value={tab}
            onChange={onTabChange}
          />
          {onTogglePinned && (
            <IconButton
              label={pinned ? '取消钉住（失焦自动收起）' : '钉住抽屉（失焦不收起）'}
              onClick={onTogglePinned}
              className={pinned ? 'text-text-link bg-focus-soft' : ''}
            >
              <PinIcon size={13} />
            </IconButton>
          )}
          <IconButton label="打开主窗口" onClick={onOpenMain}>
            <OpenInAppIcon size={13} />
          </IconButton>
          <IconButton label="收起悬浮球（Esc）" onClick={onCollapse}>
            <CloseIcon size={13} />
          </IconButton>
        </div>
      </div>

      {/* 待确认提问完整就地应答卡（复用 ComposerQuestionCard） */}
      {pending !== null && (
        <CompanionQuestionBanner
          pending={pending}
          answering={answering}
          onSubmitFull={onAnswerFullQuestion}
          onOpenSession={onOpenNoticeSession}
        />
      )}

      {tab === 'call' ? (
        <IslandCallStage
          name={name}
          voice={voice}
          wakeStatus={wakeStatus}
          lastWakeWord={lastWakeWord}
          active={active}
        />
      ) : tab === 'activity' ? (
        <CompanionActivityView
          active={active}
          fillHeight={fillHeight}
          onEnterSession={(target) => {
            onSelectOrbSession(target);
            onTabChange('chat');
          }}
        />
      ) : (
        <div className={fillHeight ? 'flex-1 min-h-0 flex flex-col gap-2.5 p-3' : 'p-3 space-y-2.5'}>
          {onStageClipboardImage && (
            <ClipboardSenseChip
              open={tab === 'chat'}
              onApplyTextIntent={(prompt) => {
                void onSubmitPrompt(prompt);
              }}
              onStageClipboardImage={(staged, prompt) => {
                onStageClipboardImage(staged, prompt);
              }}
            />
          )}

          {/* 会话切换条：自由切会话、跟随主窗或新建对话 */}
          <CompanionSessionBar
            mode={sessionMode}
            label={sessionLabel}
            working={effectiveWorking}
            gatewayAvailable={syncState.gatewayAvailable}
            activeSessionId={activeSessionId}
            onFollowMain={onFollowMainSession}
            onSelectSession={onSelectOrbSession}
            onNewChat={onNewChat}
          />

          {/* 纯净微对话区（仅用户消息+附件与回复正文，支持滚动解锁与回到最底部） */}
          <CompanionMicroChat
            turns={microChat.turns}
            hasEarlier={microChat.hasEarlier}
            loading={microChat.loading}
            sessionId={activeSessionId.length > 0 ? activeSessionId : null}
            workspacePath={activeWorkspacePath}
            sessionTitle={sessionLabel}
            followToken={followToken}
            fillHeight={fillHeight}
            onOpenMain={onOpenMain}
          />

          {/* 刚结束的轮次回执或接管的系统消息 */}
          {recentNotice !== null && !effectiveWorking && (
            <div
              key={recentNotice.seq ?? `${recentNotice.sessionId}:${recentNotice.title}`}
              className="island-notice-in rounded-sm bg-surface hairline border-border px-2.5 py-1.5 flex items-center justify-between gap-2"
            >
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      recentNotice.status === 'failed'
                        ? 'bg-danger'
                        : recentNotice.status === 'interrupted'
                          ? 'bg-gold'
                          : 'bg-ok'
                    }`}
                  />
                  <span className="truncate text-meta font-medium text-text-primary">
                    {recentNotice.body ? recentNotice.title : `已完成：${recentNotice.title}`}
                  </span>
                </div>
                {recentNotice.body && (
                  <p className="truncate text-micro text-text-secondary pl-3">
                    {recentNotice.body}
                  </p>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {recentNotice.sessionId.length > 0 ? (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => onOpenNoticeSession(recentNotice.sessionId)}
                  >
                    查看
                  </Button>
                ) : recentNotice.action === 'open_settings' && onOpenNoticeSettings ? (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => onOpenNoticeSettings(recentNotice.settingsSection ?? 'about')}
                  >
                    前往
                  </Button>
                ) : null}
                <IconButton label="关闭提示" onClick={onDismissNotice}>
                  <CloseIcon size={11} />
                </IconButton>
              </div>
            </div>
          )}

          {error !== null && (
            <Banner tone="danger" icon={<AlertCircleIcon size={13} />} title={error} />
          )}

          {feedback !== null && error === null && (
            <div className="text-meta text-text-secondary px-0.5">{feedback}</div>
          )}

          <CompanionComposer
            enabled={syncState.gatewayAvailable}
            submitting={submitting}
            dragActive={dragActive}
            workspacePath={activeWorkspacePath}
            stagedFiles={stagedFiles}
            autoFocus={tab === 'chat'}
            working={effectiveWorking}
            workingPrimary={effectiveWorkingPrimary}
            workingStartedAtMs={effectiveStartedAtMs}
            canInterrupt={effectiveCanInterrupt}
            interrupting={interrupting}
            onInterruptTurn={onInterruptTurn}
            draft={composerDraft}
            onDraftChange={onComposerDraftChange}
            selectedModel={selectedModel}
            onModelChange={onSelectedModelChange}
            selectedEffort={selectedEffort}
            onEffortChange={onSelectedEffortChange}
            syncedModel={syncedModel}
            syncedEffort={syncedEffort}
            persistedModel={persistedModel}
            persistedEffort={persistedEffort}
            onDraftPresenceChange={onDraftPresenceChange}
            onPickFiles={onPickFiles}
            onCaptureScreen={onCaptureScreen}
            onPasteFiles={onPasteFiles}
            onRemoveFile={onRemoveFile}
            onSubmitPrompt={onSubmitPrompt}
          />
        </div>
      )}
    </div>
  );
};
