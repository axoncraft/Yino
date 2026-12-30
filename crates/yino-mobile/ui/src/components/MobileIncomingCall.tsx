import React, { useEffect, useRef, useState } from 'react';
import { BrandOrb } from '@yino/ui-core/components/ui/BrandOrb';
import { useFocusTrap } from '@yino/ui-core/components/ui/useFocusTrap';
import {
  ArrowUpIcon,
  ChevronDownIcon,
  EditIcon,
  MicrophoneIcon,
  PhoneCallIcon,
  StopIcon,
} from '@yino/ui-core/icons';
import {
  registerBackHandler,
  registerBackgroundHandler,
  triggerHaptic,
} from '../layout/nativeBridge';
import {
  markCallStarted,
  triggerCallInterrupt,
  triggerCallToggleMute,
  useCallControlSnapshot,
} from './callControlStore';
import { formatCallClock, useCallPhase } from './callStream';
import {
  CallCaptionStage,
  CallPhasePill,
  moodOfCallPhase,
} from './CallCaptionStage';
import { MicrophoneOffIcon } from './mobileIcons';
import { useScreenWakeLock } from './useScreenWakeLock';

/** 电话听筒：双端统一 1.35px 线框，挂断靠 rotate-[135deg] 呈现。 */
export const PhoneHandsetIcon: React.FC<{ size?: number }> = ({ size = 22 }) => (
  <PhoneCallIcon size={size} />
);

export interface MobileIncomingCallProps {
  open: boolean;
  /** 是否收成顶部随身微岛（保持语音与状态守护，仅隐藏全屏层）。 */
  minimized?: boolean;
  /** 矮屏横屏态：左右分栏避免字幕被压缩。 */
  shortViewport?: boolean;
  /** 助手显示名称。 */
  personaName?: string;
  /** 用户称呼。 */
  userName?: string;
  /** 收成顶部随身微岛，不断开通话。 */
  onMinimize?: () => void;
  /** 通话中补发一句文字消息到当前会话。 */
  onSubmitText?: (text: string) => void;
  /** 挂断：关掉这一层并结束当前语音会话。 */
  onHangup: () => void;
}

/** 独立通话计时器：基于开播时间戳按 1Hz 刷新，最小化再展开不归零。 */
const CallClock: React.FC = () => {
  const { startedAtMs } = useCallControlSnapshot();
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const seconds =
    startedAtMs === null ? 0 : Math.max(0, Math.floor((nowMs - startedAtMs) / 1000));
  return (
    <span className="mt-1 text-[13px] leading-[20px] font-medium tracking-[0.06em] text-text-secondary tabular-nums">
      {formatCallClock(seconds)}
    </span>
  );
};

/** 监控语音会话意外回落：权限拒绝、建连失败、超时或断开时自动收起遮罩，露回底层错误提示。 */
const CallPhaseGuard: React.FC<{ onClosed: () => void }> = ({ onClosed }) => {
  const phase = useCallPhase();
  const { starting } = useCallControlSnapshot();
  const seenEngagedRef = useRef(false);
  const onClosedRef = useRef(onClosed);
  onClosedRef.current = onClosed;

  useEffect(() => {
    if (phase !== 'idle' || starting) {
      seenEngagedRef.current = true;
      return undefined;
    }
    if (seenEngagedRef.current) {
      onClosedRef.current();
      return undefined;
    }
    // 发起通话后若 1500ms 内既未进入起呼准备态也未进入 arming（例如工作区未就绪或运行时缺失），自动收起遮罩。
    const fallbackTimer = window.setTimeout(() => {
      if (!seenEngagedRef.current) {
        onClosedRef.current();
      }
    }, 1500);
    return () => window.clearTimeout(fallbackTimer);
  }, [phase, starting]);

  return null;
};

/** 顶部通话状态头：实时状态呼吸点 + 「与 <人格名> 通话中」 + 独立计时。 */
const CallHeaderStatus: React.FC<{ personaName: string }> = ({ personaName }) => (
  <div className="flex max-w-full flex-col items-center text-center">
    <div className="flex max-w-full items-center justify-center gap-2">
      <span className="relative flex h-2.5 w-2.5 shrink-0 items-center justify-center">
        <span
          aria-hidden="true"
          className="call-live-ring absolute inset-0 rounded-full bg-ok/50"
        />
        <span aria-hidden="true" className="relative h-2 w-2 rounded-full bg-ok" />
      </span>
      <span className="truncate text-[18px] leading-[26px] font-semibold tracking-tight text-text-primary">
        {`与 ${personaName} 通话中`}
      </span>
    </div>
    <CallClock />
  </div>
);

/** 横屏左侧紧凑品牌球座（直接订阅语音与静音状态）。 */
const ShortViewportPortrait: React.FC = () => {
  const phase = useCallPhase();
  const { muted } = useCallControlSnapshot();
  const mood = moodOfCallPhase(phase, muted);
  const waveActive = !muted && (phase === 'listening' || phase === 'speaking');
  return (
    <span className="p-1.5 rounded-full bg-surface/90 shadow-lift hairline border-border inline-flex items-center justify-center">
      <BrandOrb
        size="md"
        mood={mood}
        levelSource={waveActive ? (phase === 'listening' ? 'mic' : 'tts') : undefined}
        showStatusDot
      />
    </span>
  );
};

/** 底部真实控制条：静音、播报中打断、文字插话与红色挂断键。 */
const CallControlBar: React.FC<{
  compact?: boolean;
  canSubmitText: boolean;
  textOpen: boolean;
  onToggleText: () => void;
  onHangup: () => void;
}> = ({ compact = false, canSubmitText, textOpen, onToggleText, onHangup }) => {
  const phase = useCallPhase();
  const { muted } = useCallControlSnapshot();
  const canInterrupt = phase === 'speaking';
  const btnSize = compact ? 'h-11 w-11' : 'h-12 w-12';
  const hangupSize = compact ? 'h-12 w-12' : 'h-14 w-14';

  return (
    <div className="flex items-end justify-center gap-4">
      <div className="flex flex-col items-center gap-1.5">
        <button
          type="button"
          aria-label={muted ? '取消静音' : '静音'}
          aria-pressed={muted}
          className={`mobile-pressable flex ${btnSize} items-center justify-center rounded-full hairline shadow-card ${
            muted
              ? 'bg-danger-soft border-danger/30 text-danger'
              : 'bg-surface/90 border-border text-text-primary'
          }`}
          onClick={() => {
            triggerHaptic('selection');
            triggerCallToggleMute();
          }}
        >
          {muted ? <MicrophoneOffIcon size={18} /> : <MicrophoneIcon size={18} />}
        </button>
        <span className="text-[11px] leading-[15px] text-text-tertiary">
          {muted ? '已静音' : '静音'}
        </span>
      </div>

      <div className="flex flex-col items-center gap-1.5">
        <button
          type="button"
          aria-label="打断当前播报"
          disabled={!canInterrupt}
          className={`mobile-pressable flex ${btnSize} items-center justify-center rounded-full hairline border-border bg-surface/90 text-text-primary shadow-card disabled:opacity-40`}
          onClick={() => {
            triggerHaptic('selection');
            triggerCallInterrupt();
          }}
        >
          <StopIcon size={16} />
        </button>
        <span className="text-[11px] leading-[15px] text-text-tertiary">打断</span>
      </div>

      {canSubmitText && !compact && (
        <div className="flex flex-col items-center gap-1.5">
          <button
            type="button"
            aria-label="文字补发消息"
            aria-pressed={textOpen}
            className={`mobile-pressable flex ${btnSize} items-center justify-center rounded-full hairline shadow-card ${
              textOpen
                ? 'bg-focus-soft border-focus/40 text-text-link'
                : 'bg-surface/90 border-border text-text-primary'
            }`}
            onClick={() => {
              triggerHaptic('selection');
              onToggleText();
            }}
          >
            <EditIcon size={17} />
          </button>
          <span className="text-[11px] leading-[15px] text-text-tertiary">文字</span>
        </div>
      )}

      <div className="flex flex-col items-center gap-1.5">
        <button
          type="button"
          aria-label="挂断"
          className={`mobile-pressable flex ${hangupSize} items-center justify-center rounded-full bg-call-hangup text-white shadow-panel`}
          onClick={onHangup}
        >
          <span className="rotate-[135deg]">
            <PhoneHandsetIcon size={compact ? 20 : 24} />
          </span>
        </button>
        <span className="text-[11px] leading-[15px] text-text-tertiary">挂断</span>
      </div>
    </div>
  );
};

/**
 * 移动端 L2 活态语音通话页：
 *
 * - 支持全屏舞台与顶部「App 内随身微岛」双向无缝切换，切微岛不断开语音且计时连续；
 * - 顶部提供收成微岛键、「与 xx 通话中」与连续计时；
 * - 中部常驻 L2 活态头像（自然眨眼 + 实时口型同步）+ 自上而下流式字幕气泡；
 * - 底部提供实时声波胶囊、真实静音/打断/文字插话控制键与挂断键。
 */
export const MobileIncomingCall: React.FC<MobileIncomingCallProps> = ({
  open,
  minimized = false,
  shortViewport = false,
  personaName = 'Yino',
  userName = '我',
  onMinimize,
  onSubmitText,
  onHangup,
}) => {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const textInputRef = useRef<HTMLInputElement | null>(null);
  const composingRef = useRef(false);
  const [textOpen, setTextOpen] = useState(false);
  const [draftText, setDraftText] = useState('');
  const onHangupRef = useRef(onHangup);
  onHangupRef.current = onHangup;
  const onMinimizeRef = useRef(onMinimize);
  onMinimizeRef.current = onMinimize;
  const textOpenRef = useRef(textOpen);
  textOpenRef.current = textOpen;

  const fullscreenVisible = open && !minimized;
  useFocusTrap(dialogRef, fullscreenVisible);
  useScreenWakeLock(fullscreenVisible);

  useEffect(() => {
    if (open) {
      markCallStarted();
    } else {
      setTextOpen(false);
      setDraftText('');
    }
  }, [open]);

  useEffect(() => {
    if (textOpen) {
      textInputRef.current?.focus();
    }
  }, [textOpen]);

  useEffect(() => {
    if (!open) return undefined;
    const offBg = registerBackgroundHandler(() => {
      onHangupRef.current();
    });
    return offBg;
  }, [open]);

  useEffect(() => {
    if (!fullscreenVisible) return undefined;
    const dismissOrHangup = (): void => {
      if (textOpenRef.current) {
        setTextOpen(false);
        return;
      }
      if (onMinimizeRef.current !== undefined) {
        onMinimizeRef.current();
      } else {
        onHangupRef.current();
      }
    };
    const offBack = registerBackHandler(() => {
      dismissOrHangup();
      return true;
    });
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      dismissOrHangup();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      offBack();
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [fullscreenVisible]);

  if (!open) return null;

  const handleHangupClick = (): void => {
    triggerHaptic('selection');
    onHangup();
  };

  const handleMinimizeClick = (): void => {
    triggerHaptic('selection');
    onMinimize?.();
  };

  const handleSendInjectedText = (event: React.FormEvent): void => {
    event.preventDefault();
    if (composingRef.current) return;
    const cleaned = draftText.trim();
    if (cleaned.length === 0 || onSubmitText === undefined) return;
    triggerHaptic('confirm');
    onSubmitText(cleaned);
    setDraftText('');
    setTextOpen(false);
  };

  return (
    <>
      {/* 固定树位挂载守护器：收成微岛与还原全屏切换期间不卸载，保持 seenEngagedRef 连续。 */}
      <CallPhaseGuard onClosed={onHangup} />
      {!minimized && (
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-label={`与 ${personaName} 语音通话`}
          data-yino-call-modal="true"
          tabIndex={-1}
          className="fixed inset-x-0 top-0 z-[1100] flex flex-col overflow-hidden bg-canvas focus:outline-none"
          style={{
            height: 'var(--app-viewport-height, 100dvh)',
            paddingTop: 'var(--safe-top)',
            paddingBottom: 'var(--effective-safe-bottom, var(--safe-bottom))',
            paddingLeft: 'var(--safe-left)',
            paddingRight: 'var(--safe-right)',
          }}
        >
          {/* 通话背景层：主题托底渐变 + 静态微晶噪点 + 合成层慢速光晕。 */}
      <div aria-hidden="true" className="call-backdrop pointer-events-none absolute inset-0" />
      <div aria-hidden="true" className="noise-underlay pointer-events-none absolute inset-0" />
      <div aria-hidden="true" className="call-glow call-glow-a" />
      <div aria-hidden="true" className="call-glow call-glow-b" />

      {shortViewport ? (
        <div className="relative z-10 flex min-h-0 flex-1 flex-row items-stretch gap-5 px-5 py-3">
          <div className="flex w-56 shrink-0 flex-col items-center justify-between gap-2">
            <div className="flex w-full items-center justify-between">
              {onMinimize !== undefined ? (
                <button
                  type="button"
                  aria-label="收成微岛"
                  className="mobile-pressable inline-flex h-10 w-10 items-center justify-center rounded-full bg-surface/85 hairline border-border text-text-secondary yino-touch-target"
                  onClick={handleMinimizeClick}
                >
                  <ChevronDownIcon size={18} />
                </button>
              ) : (
                <span className="h-10 w-10" />
              )}
              <CallPhasePill />
            </div>
            <ShortViewportPortrait />
            <CallHeaderStatus personaName={personaName} />
            <CallControlBar
              compact
              canSubmitText={false}
              textOpen={false}
              onToggleText={() => {}}
              onHangup={handleHangupClick}
            />
          </div>
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <CallCaptionStage
              personaName={personaName}
              userName={userName}
              hideStickyPortrait
            />
          </div>
        </div>
      ) : (
        <div className="relative z-10 mx-auto flex min-h-0 w-full max-w-[600px] flex-1 flex-col">
          <div className="shrink-0 flex items-start justify-between gap-2 px-4 pb-3 pt-4">
            {onMinimize !== undefined ? (
              <button
                type="button"
                aria-label="收成顶部微岛"
                className="mobile-pressable inline-flex h-11 items-center gap-1 rounded-full bg-surface/85 hairline border-border px-3 text-[12px] font-medium text-text-secondary shadow-card"
                onClick={handleMinimizeClick}
              >
                <ChevronDownIcon size={15} />
                <span>微岛</span>
              </button>
            ) : (
              <span className="w-11 shrink-0" />
            )}
            <div className="min-w-0 flex-1">
              <CallHeaderStatus personaName={personaName} />
            </div>
            <span className="w-11 shrink-0" aria-hidden="true" />
          </div>

          <div className="flex min-h-0 w-full flex-1 flex-col px-4">
            <CallCaptionStage
              personaName={personaName}
              userName={userName}
              hideStickyPortrait={textOpen}
            />
          </div>

          <div
            className={`shrink-0 flex flex-col items-center gap-3 px-5 ${
              textOpen ? 'pb-3 pt-2' : 'pb-6 pt-3'
            }`}
          >
            <CallPhasePill />
            {textOpen && onSubmitText !== undefined && (
              <form
                onSubmit={handleSendInjectedText}
                className="flex w-full items-center gap-2 rounded-2xl bg-surface hairline border-border px-3 py-1.5 shadow-card"
              >
                <input
                  ref={textInputRef}
                  type="text"
                  enterKeyHint="send"
                  value={draftText}
                  onChange={(event) => setDraftText(event.target.value)}
                  onCompositionStart={() => {
                    composingRef.current = true;
                  }}
                  onCompositionEnd={() => {
                    composingRef.current = false;
                  }}
                  onKeyDown={(event) => {
                    if (
                      event.key === 'Enter' &&
                      (composingRef.current || event.nativeEvent.isComposing)
                    ) {
                      event.preventDefault();
                    }
                  }}
                  placeholder="发送代码、链接或补充文字…"
                  className="min-w-0 flex-1 bg-transparent py-1.5 text-text-primary placeholder:text-text-placeholder focus:outline-none"
                />
                <button
                  type="submit"
                  aria-label="发送补充文字"
                  disabled={draftText.trim().length === 0}
                  className="mobile-pressable inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground disabled:opacity-40 yino-touch-target"
                >
                  <ArrowUpIcon size={15} />
                </button>
              </form>
            )}
            <CallControlBar
              canSubmitText={onSubmitText !== undefined}
              textOpen={textOpen}
              onToggleText={() => setTextOpen((prev) => !prev)}
              onHangup={handleHangupClick}
            />
          </div>
        </div>
      )}
        </div>
      )}
    </>
  );
};
