import React from 'react';
import { CloseIcon, MicrophoneIcon, SpinnerIcon } from '../../icons';
import type { VoicePhase } from '../../speech/voiceProtocol';
import { StateDot } from '../ui/surfaces';
import { VoiceWave } from './VoiceWave';

/*
 * 移动端「按住说话」全屏空间录音舞台（豆包/旗帜级交互质感）：
 * 1. 柔和全屏渐变遮罩聚焦当下语音输入；
 * 2. 悬浮实时声学卡展示 7 柱声波、实时识别字幕与等宽计时；
 * 3. 上滑时独立红色取消圆标按 cancelProgress 平滑放大，进入取消区整卡与圆标同步切换危险态；
 * 4. 底部锚定圆形「松手转文字」释放弧，所有动效仅作用于 transform / opacity。
 */

function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1_000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export interface VoiceHoldToTalkLayerProps {
  /** 是否显示浮层。 */
  open: boolean;
  /** 语音控制器相位：arming 建连中，listening 正在收音。 */
  phase: VoicePhase;
  /** 实时中间转写文本；有内容时在浮层内即时回显。 */
  partial?: string;
  /** 已录时长。 */
  elapsedMs: number;
  /** 手指已滑入取消区。 */
  cancelArmed: boolean;
  /** 上滑取消进度（0..1）。 */
  cancelProgress?: number;
  /** 已松手、正在等待定稿落草稿。 */
  transcribing: boolean;
  /** 单轮上限，用于临近结束的软化提示。 */
  limitMs: number;
}

export const VoiceHoldToTalkLayer: React.FC<VoiceHoldToTalkLayerProps> = ({
  open,
  phase,
  partial = '',
  elapsedMs,
  cancelArmed,
  cancelProgress = 0,
  transcribing,
  limitMs,
}) => {
  if (!open) return null;

  const arming = phase === 'arming';
  const nearLimit = !transcribing && elapsedMs >= limitMs - 10_000;
  const trimmedPartial = partial.trim();
  const statusLabel = cancelArmed
    ? '松开取消'
    : transcribing
      ? '正在整理文字…'
      : arming
        ? '正在连接语音…'
        : '正在聆听';
  const cancelScale = cancelArmed ? 1.15 : 1 + Math.max(0, Math.min(1, cancelProgress)) * 0.14;

  return (
    <div
      role="status"
      aria-live="polite"
      data-voice-hold={cancelArmed ? 'cancel' : transcribing ? 'transcribing' : 'recording'}
      className="pointer-events-none fixed inset-0 z-50 flex flex-col justify-end"
      style={{
        backgroundImage:
          'linear-gradient(to bottom, transparent 0%, var(--color-scrim) 55%, var(--color-canvas) 100%)',
      }}
    >
      <div className="px-5 pb-6">
        <div
          className={`popover-up-in mx-auto w-full max-w-[356px] rounded-[24px] px-5 py-4 shadow-dock hairline transition-colors duration-150 ${
            cancelArmed
              ? 'bg-danger-soft border-danger/35'
              : 'bg-island-surface border-island-border'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 min-w-0">
              {cancelArmed ? (
                <StateDot state="error" />
              ) : transcribing ? (
                <StateDot state="ongoing" tone="default" />
              ) : (
                <StateDot state="ongoing" tone="accent" />
              )}
              <span
                className={`truncate text-meta font-medium ${
                  cancelArmed ? 'text-danger' : 'text-text-secondary'
                }`}
              >
                {statusLabel}
              </span>
            </span>
            {!transcribing && (
              <span
                className={`shrink-0 font-mono text-meta font-medium tabular-nums ${
                  cancelArmed
                    ? 'text-danger'
                    : nearLimit
                      ? 'text-gold-ink'
                      : 'text-text-tertiary'
                }`}
              >
                {formatDuration(elapsedMs)}
              </span>
            )}
          </div>

          <div className="mt-3.5 flex flex-col items-center gap-2.5 min-h-[54px] justify-center">
            {cancelArmed ? (
              <p className="text-row font-medium text-danger">
                松开手指，取消本次语音
              </p>
            ) : (
              <>
                <span className={transcribing || arming ? 'text-text-tertiary' : 'text-text-link'}>
                  <VoiceWave active={!transcribing && !arming} size="md" />
                </span>
                <p
                  className={`w-full text-center break-words line-clamp-3 ${
                    trimmedPartial.length > 0
                      ? 'text-body leading-5 text-text-primary'
                      : 'text-meta text-text-tertiary'
                  }`}
                >
                  {trimmedPartial.length > 0
                    ? trimmedPartial
                    : transcribing
                      ? '正在识别并写入输入框'
                      : arming
                        ? '正在建立语音通道'
                        : '请直接说话…'}
                </p>
              </>
            )}
          </div>
        </div>
      </div>

      {!transcribing && (
        <div className="flex flex-col items-center gap-2 pb-5">
          <div
            aria-hidden="true"
            style={{ transform: `scale(${cancelScale.toFixed(3)})` }}
            className={`flex h-14 w-14 items-center justify-center rounded-full hairline transition-transform duration-150 ${
              cancelArmed
                ? 'bg-danger-solid border-danger-solid text-danger-foreground shadow-dock'
                : 'bg-surface border-border text-text-secondary shadow-card'
            }`}
          >
            <CloseIcon size={20} />
          </div>
          <span
            className={`text-meta font-medium ${
              cancelArmed ? 'text-danger' : 'text-text-secondary'
            }`}
          >
            {cancelArmed ? '松开取消' : '上滑取消'}
          </span>
        </div>
      )}

      <div
        className={`rounded-t-[32px] hairline border-t px-6 pt-4 pb-[calc(var(--effective-safe-bottom,var(--safe-bottom))+18px)] flex items-center justify-center gap-2 transition-colors duration-150 ${
          cancelArmed
            ? 'bg-surface-sunken border-border-hairline text-text-tertiary opacity-65'
            : transcribing
              ? 'bg-surface border-border text-text-secondary shadow-dock'
              : 'bg-surface border-focus/35 text-text-link shadow-dock'
        }`}
      >
        {transcribing ? (
          <SpinnerIcon size={16} className="state-spinner" />
        ) : (
          <MicrophoneIcon size={16} />
        )}
        <span className="text-[15px] leading-5 font-medium">
          {transcribing ? '正在整理文字…' : cancelArmed ? '移回下方继续' : '松手转文字'}
        </span>
      </div>
    </div>
  );
};
