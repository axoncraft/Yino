import React, { useEffect, useRef } from 'react';
import type { AttachmentRef } from '@yino/ui-core/conversation/transcript';
import type { SessionSelection } from '@yino/ui-core/conversation/useConversation';
import type { VoicePhase } from '@yino/ui-core/speech/voiceProtocol';
import type { VoiceDockControls } from '@yino/ui-core/components/conversation/useVoiceDockBridge';
import { readImeGlide, subscribeImeGlide } from '@yino/ui-core/components/conversation/imeGlideBus';
import type { WorkspaceItem, PresentationMode } from '@yino/ui-core/types';
import {
  CAPABILITY_PENDING_PLACEHOLDER,
  READ_ONLY_PLACEHOLDER,
  UNREGISTERED_SESSION_PLACEHOLDER,
  sessionWriteGate,
  voiceCapabilityPending,
} from '@yino/ui-core/sessionOpening';
import { InputDock, type InputDockProps } from '@yino/ui-core/components/conversation/InputDock';
import { ConversationDockTray } from '@yino/ui-core/components/conversation/ConversationDockTray';
import type { DockDiffSource } from '@yino/ui-core/conversation/dockCells';
import type { NotificationCell, PlanProjection } from '@yino/ui-core/conversation/transcript';
import { MobileAttachTray } from './MobileAttachTray';

type VoiceTargetProps = NonNullable<InputDockProps['voiceTarget']>;

export interface MobileConversationDockProps {
  shownKey: string | null;
  sessionKey: string | null;
  presentationMode?: PresentationMode;
  workspace: WorkspaceItem | null;
  selection: SessionSelection | null;
  gate: ReturnType<typeof sessionWriteGate>;
  enterSubmits: boolean;
  stagedAttachments: AttachmentRef[];
  onRemoveStagedAttachment: (path: string) => void;
  onClearStagedAttachments?: () => void;
  dockPlan: PlanProjection | null;
  dockDiff?: DockDiffSource | null;
  onOpenDiff?: (turnId: string, turnNumber: number, fileIndex: number) => void;
  notifications: NotificationCell[];
  voiceStartToken: number;
  voiceStopToken: number;
  busy: boolean;
  model: string;
  models: string[];
  configLocked: boolean;
  reasoningEffort: string | null;
  onModelChange: (model: string) => void;
  onReasoningEffortChange: (effort: string) => void;
  onSubmit: (text: string, attachments: AttachmentRef[], structuredInput: string) => void;
  onRunCommand: NonNullable<InputDockProps['onRunCommand']>;
  error: string | null;
  working: InputDockProps['working'];
  onInterrupt: () => void;
  activeQuestion: InputDockProps['activeQuestion'];
  onAnswerQuestion: InputDockProps['onAnswerQuestion'];
  reopenToken: number;
  questionError: string | null;
  onDismissQuestionError: () => void;
  onPickAttachment: () => void;
  attachOpen?: boolean;
  onCloseAttach?: () => void;
  onPickMedia?: (mode: 'camera' | 'album' | 'file') => void;
  onStartVoice?: () => void;
  onInputFocus?: () => void;
  ensureVoiceSession: NonNullable<VoiceTargetProps['ensureSession']>;
  onVoiceTurn: NonNullable<VoiceTargetProps['onTurn']>;
  onVoiceCaptionSink: (text: string) => void;
  onVoicePhaseSink?: (phase: VoicePhase) => void;
  onVoiceMutedSink?: (muted: boolean) => void;
  onVoiceStartingSink?: (starting: boolean) => void;
  onVoiceControlsSink?: (controls: VoiceDockControls | null) => void;
  onHoldHaptic?: (kind: 'selection' | 'long_press' | 'confirm') => void;
}

/** 对话页底部停靠区：暂存附件标签、计划卡、通知卡与贴底输入坞。 */
export const MobileConversationDock: React.FC<MobileConversationDockProps> = ({
  shownKey,
  sessionKey,
  presentationMode = 'engineering',
  workspace,
  selection,
  gate,
  enterSubmits,
  stagedAttachments,
  onRemoveStagedAttachment,
  onClearStagedAttachments,
  dockPlan,
  dockDiff = null,
  onOpenDiff,
  notifications,
  voiceStartToken,
  voiceStopToken,
  busy,
  model,
  models,
  configLocked,
  reasoningEffort,
  onModelChange,
  onReasoningEffortChange,
  onSubmit,
  onRunCommand,
  error,
  working,
  onInterrupt,
  activeQuestion,
  onAnswerQuestion,
  reopenToken,
  questionError,
  onDismissQuestionError,
  onPickAttachment,
  attachOpen = false,
  onCloseAttach,
  onPickMedia,
  onStartVoice,
  onInputFocus,
  ensureVoiceSession,
  onVoiceTurn,
  onVoiceCaptionSink,
  onVoicePhaseSink,
  onVoiceMutedSink,
  onVoiceStartingSink,
  onVoiceControlsSink,
  onHoldHaptic,
}) => {
  const dockRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const apply = (state: ReturnType<typeof readImeGlide>): void => {
      const node = dockRef.current;
      if (node === null) return;
      if (state.active && state.offsetPx > 0.1) {
        node.style.willChange = 'transform';
        node.style.transform = `translate3d(0, ${(-state.offsetPx).toFixed(1)}px, 0)`;
        node.dataset.imeGliding = 'true';
      } else {
        node.style.transform = '';
        node.style.willChange = '';
        delete node.dataset.imeGliding;
      }
    };
    apply(readImeGlide());
    return subscribeImeGlide(apply);
  }, []);

  return (
  <div ref={dockRef} className="mobile-conversation-dock relative z-40 shrink-0 bg-canvas">
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 -top-6 h-6"
      style={{
        backgroundImage: 'linear-gradient(to top, var(--color-canvas), transparent)',
      }}
    />
    <ConversationDockTray
      sessionKey={shownKey}
      plan={dockPlan}
      diff={dockDiff}
      notifications={notifications}
      onOpenDiff={onOpenDiff}
      variant="mobile"
    />
    <InputDock
      workspaceRoot={workspace?.path ?? null}
      workspaceId={selection?.workspaceId ?? workspace?.id ?? null}
      replyDestination={selection?.draft === true ? '' : (selection?.destination ?? '')}
      sessionId={selection?.draft === true ? '' : (selection?.sessionId ?? '')}
      voiceTarget={{
        ensureSession: ensureVoiceSession,
        onTurn: onVoiceTurn,
        capabilityPending: voiceCapabilityPending(
          gate,
          selection?.pending === true,
          workspace !== null || selection !== null,
        ),
      }}
      voiceCaptionSink={onVoiceCaptionSink}
      voicePhaseSink={onVoicePhaseSink}
      voiceMutedSink={onVoiceMutedSink}
      voiceStartingSink={onVoiceStartingSink}
      voiceControlsSink={onVoiceControlsSink}
      onHoldHaptic={onHoldHaptic}
      mobile
      enterSubmits={enterSubmits}
      voiceStartToken={voiceStartToken}
      voiceStopToken={voiceStopToken}
      compact={false}
      placeholder={presentationMode === 'everyday' ? '给 Yino 发送消息' : undefined}
      onPickAttachment={onPickAttachment}
      attachOpen={attachOpen}
      onCloseAttach={onCloseAttach}
      onInputFocus={onInputFocus}
      externalAttachments={stagedAttachments}
      onRemoveExternalAttachment={onRemoveStagedAttachment}
      onClearExternalAttachments={onClearStagedAttachments}
      enabled={gate.ready && !gate.readOnly && (workspace !== null || selection !== null)}
      readOnly={gate.readOnly}
      disabledPlaceholder={
        gate.unregistered
          ? UNREGISTERED_SESSION_PLACEHOLDER
          : !gate.ready
            ? CAPABILITY_PENDING_PLACEHOLDER
            : gate.readOnly
              ? READ_ONLY_PLACEHOLDER
              : undefined
      }
      busy={busy}
      hintVisible={false}
      model={model}
      models={models}
      configLocked={configLocked}
      reasoningEffort={reasoningEffort}
      onModelChange={onModelChange}
      onReasoningEffortChange={onReasoningEffortChange}
      onSubmit={onSubmit}
      onRunCommand={onRunCommand}
      error={error}
      working={working}
      onInterrupt={onInterrupt}
      sessionKey={sessionKey}
      activeQuestion={activeQuestion}
      onAnswerQuestion={onAnswerQuestion}
      reopenToken={reopenToken}
      questionError={questionError}
      onDismissQuestionError={onDismissQuestionError}
    />
    {onCloseAttach !== undefined && onPickMedia !== undefined && onStartVoice !== undefined && (
      <MobileAttachTray
        open={attachOpen}
        onClose={onCloseAttach}
        onCamera={() => onPickMedia('camera')}
        onAlbum={() => onPickMedia('album')}
        onFile={() => onPickMedia('file')}
        onStartVoice={onStartVoice}
      />
    )}
  </div>
  );
};
