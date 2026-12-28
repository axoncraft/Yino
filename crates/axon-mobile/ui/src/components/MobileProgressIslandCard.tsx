import React, { useCallback, useSyncExternalStore } from 'react';
import {
  currentTurnProgress,
  subscribeTurnProgress,
  type TurnProgressSnapshot,
} from '@axon/ui-core/conversation/turnProgress';
import { LivingPortrait } from '@axon/ui-core/components/persona/LivingPortrait';
import { StateDot } from '@axon/ui-core/components/ui/surfaces';
import { ChevronRightIcon } from '@axon/ui-core/icons';
import type { PersonaVisualBundle } from '@axon/ui-core/personaAssets';
import type { SessionItem, WorkspaceItem } from '@axon/ui-core/types';
import { triggerHaptic } from '../layout/nativeBridge';
import type { MobileNavSection } from './MobileNavDrawer';
import { resolveMobileIslandState } from './mobileIslandModel';

const EMPTY_TURN_PROGRESS: TurnProgressSnapshot = {
  sessionId: null,
  working: false,
  stage: null,
  detail: null,
  startedAtMs: null,
  canInterrupt: false,
  lastReplyPreview: null,
};

function useCrossSessionTurnProgress(viewingSessionId: string | null): TurnProgressSnapshot {
  const readFiltered = useCallback((): TurnProgressSnapshot => {
    const snap = currentTurnProgress();
    if (!snap.working || snap.sessionId === null || snap.sessionId === viewingSessionId) {
      return EMPTY_TURN_PROGRESS;
    }
    return snap;
  }, [viewingSessionId]);

  return useSyncExternalStore(
    subscribeTurnProgress,
    readFiltered,
    () => EMPTY_TURN_PROGRESS,
  );
}

/** 仅在无最小化通话/待确认/新提醒时订阅跨页后台运行进度。 */
export const MobileProgressIslandCard: React.FC<{
  section: MobileNavSection;
  activeSessionId: string | null;
  inSessionDetail: boolean;
  workspaces: readonly WorkspaceItem[];
  personaName: string;
  visuals: PersonaVisualBundle;
  shortViewport?: boolean;
  onOpenActivitySheet?: (workspace: WorkspaceItem | null, session: SessionItem | null) => void;
  onOpenNoticeSession: (sessionId: string) => void;
  onSelectWorkspaceSession: (workspace: WorkspaceItem, session: SessionItem) => void;
}> = ({
  section,
  activeSessionId,
  inSessionDetail,
  workspaces,
  personaName,
  visuals,
  shortViewport = false,
  onOpenActivitySheet,
  onOpenNoticeSession,
  onSelectWorkspaceSession,
}) => {
  const viewingSessionId = section === 'chat' && inSessionDetail ? activeSessionId : null;
  const turnProgress = useCrossSessionTurnProgress(viewingSessionId);

  const state = resolveMobileIslandState({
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
    turnProgress,
    localNotice: null,
  });

  if (state === null || state.kind !== 'progress') return null;

  const subtitle = state.detail ?? state.title;
  return (
    <div className={`relative z-20 shrink-0 bg-canvas px-3 ${shortViewport ? 'pt-1 pb-0.5' : 'pt-1.5 pb-1'}`}>
      <div
        role="status"
        aria-live="polite"
        className="mobile-island-in rounded-2xl bg-island-surface hairline border-island-border shadow-island px-2.5 py-2"
      >
        <button
          type="button"
          className="flex w-full items-center gap-2.5 text-left mobile-pressable"
          onClick={() => {
            triggerHaptic('selection');
            if (onOpenActivitySheet) {
              onOpenActivitySheet(state.workspace, state.session);
            } else if (state.workspace !== null && state.session !== null) {
              onSelectWorkspaceSession(state.workspace, state.session);
            } else {
              onOpenNoticeSession(state.sessionId);
            }
          }}
        >
          <LivingPortrait
            visuals={visuals}
            name={personaName}
            size="sm"
            mood="thinking"
            showStatusDot
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 text-[13px] leading-[18px] font-medium text-text-primary">
              <StateDot state="ongoing" tone="accent" />
              <span className="truncate">{state.stage}</span>
              {state.runningCount > 1 && (
                <span className="shrink-0 rounded-full bg-surface-sunken hairline border-border-hairline px-1.5 text-[10px] leading-[14px] text-text-secondary">
                  +{state.runningCount - 1}
                </span>
              )}
            </div>
            <div className="truncate text-[11px] leading-[15px] text-text-secondary">
              {subtitle}
            </div>
          </div>
          <span className="inline-flex shrink-0 items-center gap-0.5 text-[12px] font-medium text-text-secondary">
            <span>查看</span>
            <ChevronRightIcon size={13} />
          </span>
        </button>
      </div>
    </div>
  );
};
