import React, { useEffect, useState } from 'react';
import {
  LivingPortrait,
  type LivingPortraitMood,
} from '@axon/ui-core/components/persona/LivingPortrait';
import { VoiceWave } from '@axon/ui-core/components/conversation/VoiceWave';
import { MicrophoneIcon } from '@axon/ui-core/icons';
import type { PersonaVisualBundle } from '@axon/ui-core/personaAssets';
import type { VoicePhase } from '@axon/ui-core/speech/voiceProtocol';
import { triggerHaptic } from '../layout/nativeBridge';
import {
  triggerCallInterrupt,
  triggerCallToggleMute,
  useCallControlSnapshot,
} from './callControlStore';
import { formatCallClock, useCallPhase, useCallStream } from './callStream';
import { MicrophoneOffIcon } from './mobileIcons';
import { PhoneHandsetIcon } from './MobileIncomingCall';

const CALL_PHASE_SHORT: Record<VoicePhase, string> = {
  idle: '待机',
  arming: '连接中',
  listening: '聆听中',
  thinking: '思考中',
  speaking: '回复中',
  interrupted: '请继续说',
};

function moodOfCall(phase: VoicePhase, muted: boolean): LivingPortraitMood {
  if (phase === 'speaking') return 'speaking';
  if (phase === 'thinking') return 'thinking';
  if (phase === 'listening' || phase === 'interrupted') {
    return muted ? 'idle' : 'listening';
  }
  return 'idle';
}

const CallPillClock: React.FC<{ startedAtMs: number | null }> = ({ startedAtMs }) => {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const elapsed =
    startedAtMs === null ? 0 : Math.max(0, Math.floor((nowMs - startedAtMs) / 1000));
  return <span className="tabular-nums">{formatCallClock(elapsed)}</span>;
};

/** 仅在语音通话被收成微岛时挂载，展示单行实时字幕、一键打断、静音与挂断。 */
export const MobileCallIslandPill: React.FC<{
  personaName: string;
  visuals: PersonaVisualBundle;
  shortViewport?: boolean;
  onRestoreCall: () => void;
  onHangupCall: () => void;
}> = ({ personaName, visuals, shortViewport = false, onRestoreCall, onHangupCall }) => {
  const phase = useCallPhase();
  const stream = useCallStream();
  const { muted, startedAtMs } = useCallControlSnapshot();
  const waveActive = !muted && (phase === 'listening' || phase === 'speaking');
  const mood = moodOfCall(phase, muted);
  const phaseText = muted ? '已静音' : CALL_PHASE_SHORT[phase];
  const latestLine =
    stream.draft?.text.trim() ||
    (stream.lines.length > 0 ? stream.lines[stream.lines.length - 1].text.trim() : '');

  return (
    <div className={`relative z-20 shrink-0 bg-canvas px-3 ${shortViewport ? 'pt-1 pb-0.5' : 'pt-1.5 pb-1'}`}>
      <div
        role="region"
        aria-label="语音通话随身微岛"
        className="mobile-island-in flex items-center gap-2 rounded-2xl bg-island-surface hairline border-island-border shadow-island px-2.5 py-1.5"
      >
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-2.5 min-h-[44px] text-left mobile-pressable"
          onClick={() => {
            triggerHaptic('selection');
            onRestoreCall();
          }}
        >
          <LivingPortrait
            visuals={visuals}
            name={personaName}
            size="sm"
            mood={mood}
            audioReactive={waveActive}
            showStatusDot
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 text-[13px] leading-[18px] font-medium text-text-primary">
              <span className="truncate">
                {latestLine.length > 0 ? latestLine : `与 ${personaName} 通话中`}
              </span>
              <VoiceWave
                active={waveActive}
                size="xs"
                className={
                  phase === 'speaking' ? 'text-ok-ink shrink-0' : 'text-text-link shrink-0'
                }
              />
            </div>
            <div className="flex items-center gap-1.5 text-[11px] leading-[15px] text-text-secondary">
              <span>{phaseText}</span>
              <span aria-hidden="true">·</span>
              <CallPillClock startedAtMs={startedAtMs} />
              <span aria-hidden="true">·</span>
              <span>轻点展开</span>
            </div>
          </div>
        </button>

        {phase === 'speaking' && (
          <button
            type="button"
            aria-label="打断播报"
            className="mobile-pressable inline-flex h-9 shrink-0 items-center justify-center rounded-full bg-surface-sunken hairline border-border-hairline px-2.5 text-[12px] font-medium text-text-primary axon-touch-target"
            onClick={() => {
              triggerHaptic('selection');
              triggerCallInterrupt();
            }}
          >
            打断
          </button>
        )}

        <button
          type="button"
          aria-label={muted ? '取消静音' : '麦克风静音'}
          aria-pressed={muted}
          className={`mobile-pressable inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full hairline axon-touch-target ${
            muted
              ? 'bg-danger-soft border-danger/30 text-danger'
              : 'bg-surface-sunken border-border-hairline text-text-primary'
          }`}
          onClick={() => {
            triggerHaptic('selection');
            triggerCallToggleMute();
          }}
        >
          {muted ? <MicrophoneOffIcon size={15} /> : <MicrophoneIcon size={15} />}
        </button>

        <button
          type="button"
          aria-label="挂断语音通话"
          className="mobile-pressable inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-call-hangup text-white axon-touch-target"
          onClick={() => {
            triggerHaptic('selection');
            onHangupCall();
          }}
        >
          <span className="rotate-[135deg]">
            <PhoneHandsetIcon size={15} />
          </span>
        </button>
      </div>
    </div>
  );
};
