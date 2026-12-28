import React, { useState } from 'react';
import { LivingPortrait } from '@axon/ui-core/components/persona/LivingPortrait';
import { Button } from '@axon/ui-core/components/ui/controls';
import { StateDot } from '@axon/ui-core/components/ui/surfaces';
import type { TurnProgressSnapshot } from '@axon/ui-core/conversation/turnProgress';
import type { PersonaVisualBundle } from '@axon/ui-core/personaAssets';
import type { SessionItem, WorkspaceItem } from '@axon/ui-core/types';
import { triggerHaptic } from '../layout/nativeBridge';
import type { LocalNoticePayload } from './MobileNavigationShell';
import type { MobileNavSection } from './MobileNavDrawer';
import { MobileCallIslandPill } from './MobileCallIslandPill';
import { MobileAlertIslandCard } from './MobileAlertIslandCard';
import { MobileProgressIslandCard } from './MobileProgressIslandCard';
import { resolveMobileIslandState } from './mobileIslandModel';
import { MobileCompanionSheet } from './MobileCompanionSheet';

export interface MobileCompanionIslandProps {
  enabled: boolean;
  isConnected: boolean;
  section: MobileNavSection;
  activeSessionId: string | null;
  inSessionDetail: boolean;
  callActive: boolean;
  callMinimized: boolean;
  shortViewport?: boolean;
  keyboardVisible?: boolean;
  workspaces: readonly WorkspaceItem[];
  localNotice: LocalNoticePayload | null;
  personaName: string;
  visuals: PersonaVisualBundle;
  onRestoreCall: () => void;
  onHangupCall: () => void;
  onOpenNoticeSession: (sessionId: string) => void;
  onSelectWorkspaceSession: (workspace: WorkspaceItem, session: SessionItem) => void;
  onRefreshWorkspaces?: () => void;
  onDismissNotice: () => void;
}

const EMPTY_TURN_PROGRESS: TurnProgressSnapshot = {
  sessionId: null,
  working: false,
  stage: null,
  detail: null,
  startedAtMs: null,
  canInterrupt: false,
  lastReplyPreview: null,
};

/**
 * 移动端「App 内随身微岛」。
 * 静息态彻底隐身（0px 占位、零外部高频订阅与定时器）；仅在活跃事实时按优先级在顶栏下方浮出。
 */
export const MobileCompanionIsland: React.FC<MobileCompanionIslandProps> = React.memo(({
  enabled,
  isConnected,
  section,
  activeSessionId,
  inSessionDetail,
  callActive,
  callMinimized,
  shortViewport = false,
  keyboardVisible = false,
  workspaces,
  localNotice,
  personaName,
  visuals,
  onRestoreCall,
  onHangupCall,
  onOpenNoticeSession,
  onSelectWorkspaceSession,
  onRefreshWorkspaces,
  onDismissNotice,
}) => {
  const [sheetState, setSheetState] = useState<{
    workspace: WorkspaceItem | null;
    session: SessionItem | null;
    tab: 'quick' | 'activity';
  } | null>(null);

  if (!enabled) return null;

  const sheetNode = (
    <MobileCompanionSheet
      open={sheetState !== null}
      initialTab={sheetState?.tab ?? 'activity'}
      workspace={sheetState?.workspace ?? null}
      session={sheetState?.session ?? null}
      workspaces={workspaces}
      onClose={() => setSheetState(null)}
      onEnterSession={onSelectWorkspaceSession}
      onRefreshWorkspaces={onRefreshWorkspaces}
    />
  );

  if (callActive && callMinimized) {
    return (
      <>
        <MobileCallIslandPill
          personaName={personaName}
          visuals={visuals}
          shortViewport={shortViewport}
          onRestoreCall={onRestoreCall}
          onHangupCall={onHangupCall}
        />
        {sheetNode}
      </>
    );
  }

  // 软键盘弹起时仅隐藏顶部横幅，绝不卸载已打开的底单，避免输入焦点反复丢失闪烁。
  if (!isConnected || keyboardVisible) {
    return sheetState !== null ? sheetNode : null;
  }

  const immediateState = resolveMobileIslandState({
    enabled: true,
    isConnected: true,
    section,
    activeSessionId,
    inSessionDetail,
    callActive: false,
    callMinimized: false,
    callPhase: 'idle',
    callMuted: false,
    callStartedAtMs: null,
    workspaces,
    turnProgress: EMPTY_TURN_PROGRESS,
    localNotice,
  });

  if (immediateState?.kind === 'question') {
    const title = immediateState.session.title || immediateState.workspace.name || '待确认会话';
    return (
      <div className={`relative z-20 shrink-0 bg-canvas px-3 ${shortViewport ? 'pt-1 pb-0.5' : 'pt-1.5 pb-1'}`}>
        <div
          role="status"
          aria-live="polite"
          className="mobile-island-in flex items-center gap-2.5 rounded-2xl bg-island-surface hairline border-island-border shadow-island px-2.5 py-2"
        >
          <LivingPortrait
            visuals={visuals}
            name={personaName}
            size="sm"
            mood="attention"
            showStatusDot
          />
          <button
            type="button"
            className="min-w-0 flex-1 text-left mobile-pressable"
            onClick={() => {
              triggerHaptic('selection');
              onSelectWorkspaceSession(immediateState.workspace, immediateState.session);
            }}
          >
            <div className="flex items-center gap-1.5 text-[13px] leading-[18px] font-medium text-text-primary">
              <StateDot state="warning" />
              <span className="truncate">
                {immediateState.totalCount > 1
                  ? `${immediateState.totalCount} 项待确认`
                  : `${personaName} 等待你的确认`}
              </span>
            </div>
            <div className="truncate text-[11px] leading-[15px] text-text-secondary">
              {title}
            </div>
          </button>
          <Button
            variant="primary"
            size="sm"
            className="shrink-0 min-h-[34px] axon-touch-target mobile-pressable"
            onClick={() => {
              triggerHaptic('selection');
              setSheetState({
                workspace: immediateState.workspace,
                session: immediateState.session,
                tab: 'quick',
              });
            }}
          >
            去确认
          </Button>
        </div>
        {sheetNode}
      </div>
    );
  }

  if (immediateState?.kind === 'alert') {
    return (
      <>
        <MobileAlertIslandCard
          notice={immediateState.notice}
          personaName={personaName}
          visuals={visuals}
          shortViewport={shortViewport}
          onOpenNoticeSession={onOpenNoticeSession}
          onDismissNotice={onDismissNotice}
        />
        {sheetNode}
      </>
    );
  }

  return (
    <>
      <MobileProgressIslandCard
        section={section}
        activeSessionId={activeSessionId}
        inSessionDetail={inSessionDetail}
        workspaces={workspaces}
        personaName={personaName}
        visuals={visuals}
        shortViewport={shortViewport}
        onOpenActivitySheet={(workspace, session) => {
          setSheetState({ workspace, session, tab: 'activity' });
        }}
        onOpenNoticeSession={onOpenNoticeSession}
        onSelectWorkspaceSession={onSelectWorkspaceSession}
      />
      {sheetNode}
    </>
  );
});
