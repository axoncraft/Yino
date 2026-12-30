import React from 'react';
import { KeyboardIcon, PlusIcon, StopIcon } from '../../icons';
import type { VoicePhase } from '../../speech/voiceProtocol';
import type { HoldToTalkHandlers } from './useHoldToTalk';

/*
 * 移动端语音输入条（豆包风格「按住说话」主形态）：
 * 左侧大面积触控区绑定按住说话手势，右侧提供圆形线框「键盘」切换键与「+ / ×」附件托盘键。
 */

export interface MobileVoiceHoldBarProps {
  enabled: boolean;
  voiceAvailable: boolean;
  voicePhase: VoicePhase;
  showStop: boolean;
  attachOpen?: boolean;
  holdToTalk: {
    pressing: boolean;
    armed: boolean;
    handlers: HoldToTalkHandlers;
  };
  onEnterTextMode: () => void;
  onPickAttachment: () => void;
  onInterrupt: () => void;
}

export const MobileVoiceHoldBar: React.FC<MobileVoiceHoldBarProps> = ({
  enabled,
  voiceAvailable,
  voicePhase,
  showStop,
  attachOpen = false,
  holdToTalk,
  onEnterTextMode,
  onPickAttachment,
  onInterrupt,
}) => {
  const canHold = enabled && voiceAvailable;
  const label =
    holdToTalk.pressing && holdToTalk.armed
      ? '松开取消'
      : holdToTalk.pressing
        ? '松手转文字'
        : '按住说话';

  const holdTone =
    holdToTalk.pressing && holdToTalk.armed
      ? 'bg-danger-soft text-danger'
      : holdToTalk.pressing || voicePhase !== 'idle'
        ? 'bg-focus-soft text-text-link'
        : 'text-text-primary hover:bg-hover/60 active:scale-[0.99]';

  return (
    <div className="flex items-center gap-2 px-2 py-1.5 min-h-[54px]">
      <button
        type="button"
        aria-label="按住说话，松手转文字，上滑取消"
        disabled={!canHold}
        {...holdToTalk.handlers}
        className={`flex-1 min-h-[42px] touch-none select-none rounded-[14px] flex items-center justify-center text-[15px] leading-5 font-medium transition-colors duration-100 disabled:cursor-not-allowed disabled:opacity-45 ${holdTone}`}
      >
        {label}
      </button>

      <div className="flex shrink-0 items-center gap-2 pr-0.5">
        {showStop && (
          <button
            type="button"
            aria-label="停止生成"
            title="停止生成"
            onClick={onInterrupt}
            className="yino-touch-target w-9 h-9 rounded-full flex items-center justify-center bg-primary text-primary-foreground shadow-btn-primary active:scale-95"
          >
            <StopIcon size={15} />
          </button>
        )}

        <button
          type="button"
          aria-label="切换文字输入"
          title="切换文字输入"
          onClick={onEnterTextMode}
          className="yino-touch-target w-9 h-9 rounded-full flex items-center justify-center bg-surface hairline border-border-strong/70 text-text-primary transition-colors duration-100 active:scale-95 hover:bg-hover"
        >
          <KeyboardIcon size={18} />
        </button>

        <button
          type="button"
          aria-label={attachOpen ? '收起更多功能' : '展开更多功能'}
          title={attachOpen ? '收起更多功能' : '展开更多功能'}
          disabled={!enabled}
          onClick={onPickAttachment}
          className="yino-touch-target w-9 h-9 rounded-full flex items-center justify-center bg-surface hairline border-border-strong/70 text-text-primary transition-colors duration-100 active:scale-95 hover:bg-hover disabled:cursor-not-allowed disabled:opacity-40"
        >
          <PlusIcon
            size={17}
            className={`transition-transform duration-150 ${attachOpen ? 'rotate-45' : ''}`}
          />
        </button>
      </div>
    </div>
  );
};
