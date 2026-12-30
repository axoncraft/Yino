import { useEffect, useRef } from 'react';
import { MicrophoneIcon, YinoLogo } from '../../icons';
import { subscribeLevel } from '../../speech/levelBus';
import { BRAND_DISPLAY_NAME } from '../../brand';

export type BrandOrbSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';
export type BrandOrbMood =
  | 'idle'
  | 'listening'
  | 'thinking'
  | 'speaking'
  | 'attention'
  | 'offline';

export interface BrandOrbProps {
  /** 尺寸档位：`xs`=22、`sm`=32、`md`=44、`lg`=68、`xl`=88。 */
  size?: BrandOrbSize;
  /** 语义状态，驱动状态点与声学光环色系。 */
  mood?: BrandOrbMood;
  /** 覆盖像素直径（例如 48px 独立悬浮球）。 */
  diameterPx?: number;
  /** 声学电平源：非空时订阅 `levelBus` 驱动声学光环。 */
  levelSource?: 'mic' | 'tts';
  /** 是否显示右下角语义状态点。 */
  showStatusDot?: boolean;
  /** 是否正在本地监听唤醒词。 */
  wakeListening?: boolean;
  /** 是否允许声学脉冲环响应 `levelBus`。 */
  animate?: boolean;
  className?: string;
}

const SIZE_PX: Record<BrandOrbSize, number> = {
  xs: 22,
  sm: 32,
  md: 44,
  lg: 68,
  xl: 88,
};

const DOT_CLASS: Record<BrandOrbMood, string> = {
  idle: 'bg-text-tertiary',
  listening: 'bg-focus',
  thinking: 'bg-text-primary',
  speaking: 'bg-ok',
  attention: 'bg-gold',
  offline: 'bg-text-tertiary/60',
};

const RING_CLASS: Record<BrandOrbMood, string> = {
  idle: 'border-border-strong/50',
  listening: 'border-focus/70',
  thinking: 'border-text-primary/45',
  speaking: 'border-ok/70',
  attention: 'border-gold/70',
  offline: 'border-border/40',
};

const DOT_LABEL: Record<BrandOrbMood, string> = {
  idle: '待命',
  listening: '聆听中',
  thinking: '思考中',
  speaking: '播报中',
  attention: '待确认',
  offline: '未连接',
};

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * 共享纯矢量 Cradled Y 品牌球。
 *
 * 所有颜色均来自 design tokens，动画仅通过 DOM ref 修改 `transform` 与 `opacity`，
 * 页面不可见或系统开启减弱动效时零空闲开销。
 */
export function BrandOrb({
  size = 'md',
  mood = 'idle',
  diameterPx,
  levelSource,
  showStatusDot = false,
  wakeListening = false,
  animate = true,
  className,
}: BrandOrbProps) {
  const px = diameterPx ?? SIZE_PX[size];
  const logoPx = Math.max(12, Math.round(px * 0.58));
  const haloRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const halo = haloRef.current;
    if (!halo) return undefined;

    const reset = () => {
      halo.style.transform = 'scale(1)';
      halo.style.opacity = '0';
    };

    if (!animate || !levelSource || prefersReducedMotion()) {
      reset();
      return undefined;
    }

    let hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
    const onVisibility = () => {
      hidden = document.visibilityState === 'hidden';
      if (hidden) reset();
    };
    document.addEventListener('visibilitychange', onVisibility);

    const unsubscribe = subscribeLevel((rawLevel) => {
      if (hidden) return;
      const clamped = Math.max(0, Math.min(1, rawLevel));
      if (clamped < 0.02) {
        reset();
        return;
      }
      const scale = 1 + clamped * 0.24;
      const opacity = 0.2 + clamped * 0.55;
      halo.style.transform = `scale(${scale.toFixed(3)})`;
      halo.style.opacity = opacity.toFixed(3);
    });

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      unsubscribe();
      reset();
    };
  }, [animate, levelSource]);

  const dotSize = Math.max(6, Math.min(12, Math.round(px * 0.22)));

  return (
    <span
      className={[
        'relative inline-flex shrink-0 select-none items-center justify-center rounded-full',
        className ?? '',
      ].join(' ')}
      style={{ width: px, height: px }}
      role="img"
      aria-label={`${BRAND_DISPLAY_NAME} · ${DOT_LABEL[mood]}`}
    >
      <span
        ref={haloRef}
        aria-hidden="true"
        className={[
          'pointer-events-none absolute inset-0 rounded-full border-2',
          RING_CLASS[mood],
        ].join(' ')}
        style={{ transform: 'scale(1)', opacity: 0 }}
      />
      <span className="relative inline-flex h-full w-full items-center justify-center rounded-full border border-border-strong/70 bg-surface text-text-primary shadow-panel">
        <YinoLogo size={logoPx} />
      </span>
      {wakeListening ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -top-0.5 -right-0.5 inline-flex h-4 w-4 items-center justify-center rounded-full bg-focus text-primary-foreground shadow-panel"
        >
          <MicrophoneIcon size={9} />
        </span>
      ) : null}
      {showStatusDot ? (
        <span
          aria-hidden="true"
          className={[
            `pointer-events-none absolute right-0 bottom-0 rounded-full border-2 border-border ${DOT_CLASS[mood]}`,
          ].join(' ')}
          style={{ width: dotSize, height: dotSize }}
        />
      ) : null}
    </span>
  );
}
