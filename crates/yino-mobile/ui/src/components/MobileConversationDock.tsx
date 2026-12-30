import React, { useEffect, useRef } from 'react';
import type { AttachmentRef } from '@yino/ui-core/conversation/transcript';
import type { SessionSelection } from '@yino/ui-core/conversation/useConversation';
import type { VoicePhase } from '@yino/ui-core/speech/voiceProtocol';
import type { VoiceDockControls } from '@yino/ui-core/components/conversation/useVoiceDockBridge';
import { readImeGlide, subscribeImeGlide } from '@yino/ui-core/components/conversation/imeGlideBus';
import type { WorkspaceItem } from '@yino/ui-core/types';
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
import { dispatchInsertComposerDraft } from '@yino/ui-core/hostBridge';
import { Button } from '@yino/ui-core/components/ui/controls';
import { Panel, Text } from '@yino/ui-core/components/ui/surfaces';
import { triggerHaptic } from '../layout/nativeBridge';
import { MobileAttachTray } from './MobileAttachTray';

type VoiceTargetProps = NonNullable<InputDockProps['voiceTarget']>;

export interface MobileConversationDockProps {
  shownKey: string | null;
  sessionKey: string | null;
  workspace: WorkspaceItem | null;
  selection: SessionSelection | null;
  gate: ReturnType<typeof sessionWriteGate>;
  enterSubmits: boolean;
  stagedAttachments: AttachmentRef[];
  onRemoveStagedAttachment: (path: string) => void;
  onClearStagedAttachments?: () => void;
  incomingShareText: string | null;
  incomingShareSource?: 'share' | 'clipboard';
  onClearIncomingShareText?: () => void;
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
  onClipboardText?: (text: string) => void;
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

interface ShareIntentAction {
  readonly key: string;
  readonly label: string;
  readonly buildPrompt: (raw: string) => string;
}

const SHARE_INTENT_ACTIONS: readonly ShareIntentAction[] = [
  {
    key: 'summarize',
    label: '提炼要点',
    buildPrompt: (raw) => `请提炼以下内容的核心要点与待办结论：\n\n${raw}`,
  },
  {
    key: 'debug',
    label: '排查报错',
    buildPrompt: (raw) => `请分析以下报错或异常上下文，定位可能根因并给出修复建议：\n\n${raw}`,
  },
  {
    key: 'remember',
    label: '记入记忆',
    buildPrompt: (raw) => `请将以下信息整理后记入长期记忆，并简述已沉淀的要点：\n\n${raw}`,
  },
];

/** 对话页底部停靠区：暂存附件标签、分享确认条、计划卡、通知卡与贴底输入坞。 */
export const MobileConversationDock: React.FC<MobileConversationDockProps> = ({
  shownKey,
  sessionKey,
  workspace,
  selection,
  gate,
  enterSubmits,
  stagedAttachments,
  onRemoveStagedAttachment,
  onClearStagedAttachments,
  incomingShareText,
  incomingShareSource = 'share',
  onClearIncomingShareText,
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
  onClipboardText,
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
    {incomingShareText !== null && incomingShareText.length > 0 && (
      <div className="px-3 pb-2">
        <Panel clip className="p-2.5 space-y-2">
          <Text size="xs" strong className="block">
            {incomingShareSource === 'clipboard' ? '已读取剪贴板内容' : '已收到系统分享内容'}
          </Text>
          <Text tone="secondary" size="micro" className="block line-clamp-3">
            {incomingShareText}
          </Text>
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            {SHARE_INTENT_ACTIONS.map((intent) => (
              <Button
                key={intent.key}
                variant="outline"
                size="sm"
                className="min-h-[38px] yino-touch-target mobile-pressable"
                disabled={!gate.ready || gate.readOnly || busy}
                onClick={() => {
                  triggerHaptic('confirm');
                  const text = incomingShareText;
                  onClearIncomingShareText?.();
                  onSubmit(intent.buildPrompt(text), [], '');
                }}
              >
                {intent.label}
              </Button>
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              variant="ghost"
              size="sm"
              className="min-h-[40px] yino-touch-target"
              onClick={() => {
                triggerHaptic('selection');
                onClearIncomingShareText?.();
              }}
            >
              忽略
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="min-h-[40px] yino-touch-target mobile-pressable"
              disabled={!gate.ready || gate.readOnly || busy}
              onClick={() => {
                triggerHaptic('selection');
                const text = incomingShareText;
                onClearIncomingShareText?.();
                dispatchInsertComposerDraft(text);
              }}
            >
              填入输入框
            </Button>
            <Button
              variant="primary"
              size="sm"
              className="min-h-[40px] yino-touch-target mobile-pressable"
              disabled={!gate.ready || gate.readOnly || busy}
              onClick={() => {
                triggerHaptic('confirm');
                const text = incomingShareText;
                onClearIncomingShareText?.();
                onSubmit(text, [], '');
              }}
            >
              直接发送
            </Button>
          </div>
        </Panel>
      </div>
    )}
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
        onClipboardText={onClipboardText}
      />
    )}
  </div>
  );
};
