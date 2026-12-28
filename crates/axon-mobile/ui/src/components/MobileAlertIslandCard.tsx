import React, { useEffect, useRef, useState } from 'react';
import { LivingPortrait } from '@axon/ui-core/components/persona/LivingPortrait';
import { StateDot } from '@axon/ui-core/components/ui/surfaces';
import { CloseIcon } from '@axon/ui-core/icons';
import type { PersonaVisualBundle } from '@axon/ui-core/personaAssets';
import { triggerHaptic } from '../layout/nativeBridge';
import type { LocalNoticePayload } from './MobileNavigationShell';

const ALERT_AUTO_DISMISS_MS = 6500;

/**
 * 应用内活态消息横幅：6.5 秒自动收口（带底部 scaleX 进度轨）、按住暂停倒计时，
 * 并支持纯 DOM 合成层驱动的原生上滑关闭手势（拖动期间零 React 重渲染）。
 */
export const MobileAlertIslandCard: React.FC<{
  notice: LocalNoticePayload;
  personaName: string;
  visuals: PersonaVisualBundle;
  shortViewport?: boolean;
  onOpenNoticeSession: (sessionId: string) => void;
  onDismissNotice: () => void;
}> = ({
  notice,
  personaName,
  visuals,
  shortViewport = false,
  onOpenNoticeSession,
  onDismissNotice,
}) => {
  const isQuestion = notice.status?.startsWith('question_') === true;
  const noticeKey = `${notice.sessionId}|${notice.status ?? ''}|${notice.title}|${notice.body}`;
  const cardRef = useRef<HTMLDivElement | null>(null);
  const onDismissRef = useRef(onDismissNotice);
  onDismissRef.current = onDismissNotice;
  const remainingRef = useRef(ALERT_AUTO_DISMISS_MS);
  const timerStartRef = useRef(Date.now());
  const [paused, setPaused] = useState(false);
  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    lastY: number;
    startedAt: number;
    axis: 'unknown' | 'y' | 'x';
  }>({ active: false, startX: 0, startY: 0, lastY: 0, startedAt: 0, axis: 'unknown' });

  useEffect(() => {
    remainingRef.current = ALERT_AUTO_DISMISS_MS;
    setPaused(false);
    if (cardRef.current !== null) {
      cardRef.current.style.transition = '';
      cardRef.current.style.transform = '';
      cardRef.current.style.opacity = '';
    }
  }, [noticeKey]);

  useEffect(() => {
    if (paused) return undefined;
    timerStartRef.current = Date.now();
    const waitMs = Math.max(200, remainingRef.current);
    const timer = window.setTimeout(() => {
      onDismissRef.current();
    }, waitMs);
    return () => {
      window.clearTimeout(timer);
      remainingRef.current = Math.max(
        0,
        remainingRef.current - (Date.now() - timerStartRef.current),
      );
    };
  }, [noticeKey, paused]);

  const handleTouchStart = (event: React.TouchEvent<HTMLDivElement>): void => {
    if (event.touches.length !== 1) return;
    const touch = event.touches[0];
    dragRef.current = {
      active: true,
      startX: touch.clientX,
      startY: touch.clientY,
      lastY: touch.clientY,
      startedAt: performance.now(),
      axis: 'unknown',
    };
    setPaused(true);
  };

  const handleTouchMove = (event: React.TouchEvent<HTMLDivElement>): void => {
    const drag = dragRef.current;
    if (!drag.active || event.touches.length !== 1) return;
    const touch = event.touches[0];
    const dx = touch.clientX - drag.startX;
    const dy = touch.clientY - drag.startY;
    if (drag.axis === 'unknown') {
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
      drag.axis = Math.abs(dy) > Math.abs(dx) ? 'y' : 'x';
    }
    if (drag.axis !== 'y') return;
    drag.lastY = touch.clientY;
    const clamped = Math.min(8, Math.max(-88, dy));
    const el = cardRef.current;
    if (el !== null) {
      el.style.transition = 'none';
      el.style.transform = `translate3d(0, ${clamped.toFixed(1)}px, 0)`;
      el.style.opacity = clamped < 0 ? String(Math.max(0.25, 1 + clamped / 96)) : '1';
    }
  };

  const handleTouchEnd = (): void => {
    const drag = dragRef.current;
    if (!drag.active) return;
    drag.active = false;
    const dy = drag.lastY - drag.startY;
    const dt = Math.max(16, performance.now() - drag.startedAt);
    const velocity = Math.abs(dy) / dt;
    const shouldDismiss = drag.axis === 'y' && (dy <= -28 || (dy <= -16 && velocity > 0.35));
    if (shouldDismiss) {
      triggerHaptic('selection');
      onDismissNotice();
      return;
    }
    const el = cardRef.current;
    if (el !== null) {
      el.style.transition = 'transform 180ms var(--ease-spring-smooth), opacity 180ms ease';
      el.style.transform = '';
      el.style.opacity = '';
    }
    setPaused(false);
  };

  return (
    <div className={`relative z-20 shrink-0 bg-canvas px-3 ${shortViewport ? 'pt-1 pb-0.5' : 'pt-1.5 pb-1'}`}>
      <div
        ref={cardRef}
        role="status"
        aria-live="polite"
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        className="mobile-island-in relative overflow-hidden flex items-center gap-2.5 rounded-2xl bg-island-surface hairline border-island-border shadow-island px-2.5 py-2"
      >
        <LivingPortrait
          visuals={visuals}
          name={personaName}
          size="sm"
          mood={isQuestion ? 'attention' : 'idle'}
          showStatusDot
        />
        <button
          type="button"
          className="min-w-0 flex-1 text-left mobile-pressable"
          onClick={() => {
            triggerHaptic('selection');
            const sessionId = notice.sessionId;
            onDismissNotice();
            onOpenNoticeSession(sessionId);
          }}
        >
          <div className="flex items-center gap-1.5 text-[13px] leading-[18px] font-medium text-text-primary">
            <StateDot state={isQuestion ? 'warning' : 'done'} />
            <span className="truncate">{notice.title}</span>
          </div>
          <div className="truncate text-[11px] leading-[15px] text-text-secondary">
            {notice.body}
          </div>
        </button>
        <button
          type="button"
          aria-label="关闭提醒"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-text-tertiary hover:bg-hover axon-touch-target"
          onClick={() => {
            triggerHaptic('selection');
            onDismissNotice();
          }}
        >
          <CloseIcon size={14} />
        </button>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[2.5px] bg-surface-sunken/70"
        >
          <div
            key={noticeKey}
            className={`mobile-island-timer h-full w-full ${isQuestion ? 'bg-gold' : 'bg-focus'}`}
            style={{ animationPlayState: paused ? 'paused' : 'running' }}
          />
        </div>
      </div>
    </div>
  );
};
