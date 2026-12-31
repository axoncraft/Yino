import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BRAND_DISPLAY_NAME, BRAND_SLOGAN } from '../../brand';
import {
  DESKTOP_SPLASH_TIMING,
  MOBILE_SPLASH_TIMING,
  SPLASH_MAX_HOLD_MS,
  SPLASH_SKIP_EXIT_MS,
  type BrandSplashMode,
  type BrandSplashVariant,
} from './brandSplashPolicy';

export interface BrandSplashProps {
  /** 端形态：桌面 01 承托落墨 / 移动 04 声息初醒。 */
  variant: BrandSplashVariant;
  /** 本次开场节奏档位。 */
  mode: Exclude<BrandSplashMode, 'none'>;
  /** 移动端探活等待态：若动画主体收尾时仍未就绪，保持柔和呼吸等待直至上限。 */
  waitingForReady?: boolean;
  /** 移动端在场圆点轻点头时刻的触觉回调。 */
  onWakeBeat?: () => void;
  /** 开场彻底退幕完成回调。 */
  onDone: () => void;
}

/** 拆解为两枚叠放同 viewBox SVG，避免动画 SVG 内部 `<g>`。 */
const CradledYMark: React.FC<{
  sizeClass: string;
  armClass?: string;
  dotClass?: string;
}> = ({ sizeClass, armClass = '', dotClass = '' }) => (
  <span className={`relative inline-flex shrink-0 text-text-primary ${sizeClass}`} aria-hidden="true">
    <svg viewBox="0 0 256 256" className={`absolute inset-0 h-full w-full ${armClass}`} fill="none">
      <path
        d="M 54 52 L 106 104 C 121 119 128 134 128 154 L 128 204"
        className="yino-splash-path"
      />
    </svg>
    <svg viewBox="0 0 256 256" className={`absolute inset-0 h-full w-full ${dotClass}`} fill="none">
      <circle cx="196" cy="60" r="24" className="yino-splash-dot" />
    </svg>
  </span>
);

/**
 * 双端共享品牌开场动画层。
 *
 * - 全部动画仅使用 `transform` 与 `opacity`，零 SVG 几何属性动画；
 * - 任意点击或按键即以 120ms 柔化跳过，绝不阻塞使用。
 */
export const BrandSplash: React.FC<BrandSplashProps> = ({
  variant,
  mode,
  waitingForReady = false,
  onWakeBeat,
  onDone,
}) => {
  const [exiting, setExiting] = useState(false);
  const [waitingVisual, setWaitingVisual] = useState(false);
  const [readyDot, setReadyDot] = useState(false);
  const finishedRef = useRef(false);
  const exitedRef = useRef(false);
  const exitTimerRef = useRef<number | null>(null);
  const waitingRef = useRef(waitingForReady);
  waitingRef.current = waitingForReady;
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  const onWakeBeatRef = useRef(onWakeBeat);
  onWakeBeatRef.current = onWakeBeat;

  const isQuick = mode === 'quick';
  const timingKey = isQuick ? 'quick' : 'full';
  const dTiming = DESKTOP_SPLASH_TIMING[timingKey];
  const mTiming = MOBILE_SPLASH_TIMING[timingKey];
  const exitMs = mode === 'reduced' ? 120 : variant === 'desktop' ? dTiming.exit : mTiming.exit;
  const [exitDurationMs, setExitDurationMs] = useState<number>(exitMs);

  const triggerExit = useCallback((customExitMs?: number) => {
    if (exitedRef.current) return;
    exitedRef.current = true;
    setWaitingVisual(false);
    const delay = customExitMs ?? exitMs;
    setExitDurationMs(delay);
    setExiting(true);
    exitTimerRef.current = window.setTimeout(() => {
      exitTimerRef.current = null;
      if (finishedRef.current) return;
      finishedRef.current = true;
      onDoneRef.current();
    }, delay);
  }, [exitMs]);

  useEffect(() => () => {
    if (exitTimerRef.current !== null) {
      window.clearTimeout(exitTimerRef.current);
      exitTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    const timers: number[] = [];
    const schedule = (fn: () => void, ms: number) => {
      timers.push(window.setTimeout(fn, ms));
    };

    if (mode === 'reduced') {
      schedule(() => triggerExit(120), 160);
      return () => timers.forEach((id) => window.clearTimeout(id));
    }

    if (variant === 'mobile') {
      schedule(() => {
        onWakeBeatRef.current?.();
      }, mTiming.nodDelay);
    }

    const total = variant === 'desktop' ? dTiming.total : mTiming.total;
    const bodyEnd = Math.max(240, total - exitMs);

    schedule(() => {
      if (variant === 'mobile' && waitingRef.current) {
        setWaitingVisual(true);
        return;
      }
      triggerExit();
    }, bodyEnd);

    // 硬上限兜底：避免弱网探活长时间无响应时阻塞进入工作台。
    schedule(() => {
      if (!exitedRef.current) {
        triggerExit(SPLASH_SKIP_EXIT_MS);
      }
    }, SPLASH_MAX_HOLD_MS);

    const onKeyDown = () => triggerExit(SPLASH_SKIP_EXIT_MS);
    window.addEventListener('keydown', onKeyDown, { once: true });

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      timers.forEach((id) => window.clearTimeout(id));
    };
  }, [dTiming.total, exitMs, mTiming.nodDelay, mTiming.total, mode, triggerExit, variant]);

  useEffect(() => {
    if (!waitingVisual || waitingForReady || exitedRef.current) return undefined;
    setWaitingVisual(false);
    setReadyDot(true);
    const timer = window.setTimeout(() => triggerExit(260), 220);
    return () => window.clearTimeout(timer);
  }, [triggerExit, waitingForReady, waitingVisual]);

  const styleVars =
    variant === 'desktop'
      ? ({
          '--yino-splash-exit-ms': `${exitDurationMs}ms`,
          '--yino-d1-arm-delay': `${dTiming.armDelay}ms`,
          '--yino-d1-arm-dur': `${dTiming.armDur}ms`,
          '--yino-d1-dot-delay': `${dTiming.dotDelay}ms`,
          '--yino-d1-dot-dur': `${dTiming.dotDur}ms`,
          '--yino-d1-rip-delay': `${dTiming.ripDelay}ms`,
          '--yino-d1-rip-dur': `${dTiming.ripDur}ms`,
          '--yino-d1-word-delay': `${dTiming.wordDelay}ms`,
          '--yino-d1-word-dur': `${dTiming.wordDur}ms`,
          '--yino-d1-line-delay': `${dTiming.lineDelay}ms`,
          '--yino-d1-line-dur': `${dTiming.lineDur}ms`,
          '--yino-d1-slogan-delay': `${dTiming.sloganDelay}ms`,
          '--yino-d1-slogan-dur': `${dTiming.sloganDur}ms`,
        } as React.CSSProperties)
      : ({
          '--yino-splash-exit-ms': `${exitDurationMs}ms`,
          '--yino-m4-bar-delay': `${mTiming.barDelay}ms`,
          '--yino-m4-bar-step': `${mTiming.barStep}ms`,
          '--yino-m4-bar-dur': `${mTiming.barDur}ms`,
          '--yino-m4-orb-delay': `${mTiming.orbDelay}ms`,
          '--yino-m4-orb-dur': `${mTiming.orbDur}ms`,
          '--yino-m4-halo-delay': `${mTiming.haloDelay}ms`,
          '--yino-m4-halo-gap': `${mTiming.haloGap}ms`,
          '--yino-m4-halo-dur': `${mTiming.haloDur}ms`,
          '--yino-m4-nod-delay': `${mTiming.nodDelay}ms`,
          '--yino-m4-nod-dur': `${mTiming.nodDur}ms`,
          '--yino-m4-word-delay': `${mTiming.wordDelay}ms`,
          '--yino-m4-slogan-delay': `${mTiming.sloganDelay}ms`,
          '--yino-m4-text-dur': `${mTiming.textDur}ms`,
        } as React.CSSProperties);

  const staticMode = mode === 'reduced';

  return (
    <div
      role="status"
      aria-label={`${BRAND_DISPLAY_NAME} 启动中`}
      data-exiting={exiting ? 'true' : 'false'}
      style={styleVars}
      onPointerDown={() => triggerExit(SPLASH_SKIP_EXIT_MS)}
      className="yino-splash-layer fixed inset-0 z-[1200] flex items-center justify-center bg-canvas text-text-primary select-none"
    >
      <span aria-hidden="true" className="noise-underlay absolute inset-0" />

      {variant === 'desktop' ? (
        <div className="relative flex flex-col items-center justify-center px-6 text-center">
          <div className="flex items-center gap-4">
            <span className="relative inline-flex">
              {!staticMode && (
                <span
                  aria-hidden="true"
                  className="yino-d1-ripple pointer-events-none absolute rounded-full border border-splash-ring"
                  style={{ width: 32, height: 32, left: 39, top: 1 }}
                />
              )}
              <CradledYMark
                sizeClass="h-[72px] w-[72px]"
                armClass={staticMode ? '' : 'yino-d1-arm'}
                dotClass={staticMode ? '' : 'yino-d1-dot'}
              />
            </span>
            <span className="overflow-hidden inline-flex">
              <span
                className={`text-[36px] font-semibold tracking-[-0.025em] leading-none text-text-primary ${
                  staticMode ? '' : 'yino-d1-word'
                }`}
              >
                {BRAND_DISPLAY_NAME}
              </span>
            </span>
          </div>
          <span
            aria-hidden="true"
            className={`mt-4 h-[1px] w-44 bg-border-strong ${staticMode ? '' : 'yino-d1-line'}`}
          />
          <p
            className={`mt-3 text-body tracking-wide text-text-secondary ${
              staticMode ? '' : 'yino-d1-slogan'
            }`}
          >
            {BRAND_SLOGAN}
          </p>
        </div>
      ) : (
        <div className="relative flex h-full w-full flex-col items-center justify-center px-6 text-center">
          <div className="relative flex h-28 w-28 items-center justify-center">
            {!staticMode && (
              <div className="pointer-events-none absolute flex h-10 items-center gap-1.5 text-text-primary" aria-hidden="true">
                <span className="yino-m4-bar-1 block h-5 w-[3px] rounded-full bg-current" />
                <span className="yino-m4-bar-2 block h-10 w-[3px] rounded-full bg-current" />
                <span className="yino-m4-bar-3 block h-7 w-[3px] rounded-full bg-current" />
                <span className="yino-m4-bar-4 block h-4 w-[3px] rounded-full bg-current" />
              </div>
            )}
            {!staticMode && (
              <>
                <span
                  aria-hidden="true"
                  className="yino-m4-halo-1 pointer-events-none absolute inset-4 rounded-full border border-splash-ring"
                />
                <span
                  aria-hidden="true"
                  className="yino-m4-halo-2 pointer-events-none absolute inset-4 rounded-full border border-splash-ring-soft"
                />
              </>
            )}
            <span
              aria-hidden="true"
              data-waiting={waitingVisual ? 'true' : 'false'}
              className="yino-m4-wait-ring pointer-events-none absolute inset-3 rounded-full border border-splash-ring opacity-0"
            />
            <div
              className={`relative flex h-[72px] w-[72px] items-center justify-center rounded-full border border-border-strong bg-surface shadow-panel ${
                staticMode ? '' : 'yino-m4-orb'
              }`}
            >
              <CradledYMark
                sizeClass="h-10 w-10"
                dotClass={staticMode ? '' : 'yino-m4-dot-nod'}
              />
              <span
                aria-hidden="true"
                data-ready={readyDot ? 'true' : 'false'}
                className="yino-m4-ok-dot pointer-events-none absolute right-0.5 bottom-0.5 h-3.5 w-3.5 rounded-full border-2 border-canvas bg-ok opacity-0"
              />
            </div>
          </div>
          <span
            className={`mt-2 text-display font-semibold tracking-[-0.02em] text-text-primary ${
              staticMode ? '' : 'yino-m4-word'
            }`}
          >
            {BRAND_DISPLAY_NAME}
          </span>
          <p
            className={`mt-1.5 text-meta text-text-secondary ${
              staticMode ? '' : 'yino-m4-slogan'
            }`}
          >
            {BRAND_SLOGAN}
          </p>
          {waitingVisual && (
            <p className="absolute bottom-12 text-xs text-text-tertiary">正在连接宿主机网关…</p>
          )}
        </div>
      )}
    </div>
  );
};
