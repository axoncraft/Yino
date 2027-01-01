import React, { useEffect, useRef } from 'react';
import { BrandOrb, OrbOrbitRing, type BrandOrbMood } from '@yino/ui-core/components/ui/BrandOrb';
import { MicrophoneIcon, ScreenCaptureIcon } from '@yino/ui-core/icons';
import { MessageSquareIcon } from '@yino/ui-core/companionIcons';
import {
  ORB_CALL_SHORTCUT_TOKENS,
  ORB_SNIP_SHORTCUT_TOKENS,
  formatShortcutLabel,
} from '@yino/ui-core/platformShortcuts';
import type { TuckSide } from './assistantTuckModel';
import type { AssistantStage } from './assistantStageModel';
import type { AssistantBubbleState } from './islandModel';
import { AssistantStatusBubble } from './AssistantStatusBubble';

/*
 * 品牌悬浮球（唯一保留的浮窗形态，效率优先）：
 * - 48px 圆形纯矢量 Cradled Y 品牌球，随语音与任务相位呈现状态点；
 * - 悬停时 3 个能力（对话 / 通话 / 截屏）沿左侧扇形轨道错峰放射展开（靠左屏边自动镜像至右侧）；
 * - 聚焦或悬停某枚卫星球时触发脉冲光环、反色徽章放大与外侧浮动标签滑出；
 * - 拖拽采用 Pointer Events + 4px 阈值，松手零回弹不吞点击。
 */

const DRAG_THRESHOLD_PX = 4;
const ORB_SIZE_CLASS = 'w-12 h-12';
const FOCUS_RING = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus';

const MOOD_DOT_CLASS: Record<BrandOrbMood, string> = {
  idle: 'bg-ok',
  listening: 'bg-text-link',
  thinking: 'bg-text-link',
  speaking: 'bg-ok',
  attention: 'bg-gold',
  offline: 'bg-state-idle',
};

const FAN_OFFSETS = [
  { id: 'chat', label: '对话', dx: -42, dy: -46, delayMs: 0 },
  { id: 'call', label: '通话', dx: -60, dy: 0, delayMs: 40 },
  { id: 'snip', label: '截屏', dx: -42, dy: 46, delayMs: 80 },
] as const;

export interface DesktopAssistantProps {
  name: string;
  mood: BrandOrbMood;
  statusLine: string;
  active: boolean;
  working?: boolean;
  wakeListening?: boolean;
  quickShortcutLabel?: string | null;
  draggable: boolean;
  bubble?: AssistantBubbleState | null;
  hovered: boolean;
  tucked: boolean;
  tuckingOut?: boolean;
  emergingFromEdge?: boolean;
  tuckSide: TuckSide;
  fanSide?: 'left' | 'right';
  stage: AssistantStage;
  bubbleRef?: React.RefObject<HTMLDivElement | null>;
  onFanLabelVisibleChange?: (visible: boolean) => void;
  onHoverEnter?: () => void;
  onHoverLeave?: () => void;
  onDraggingChange: (dragging: boolean) => void;
  onExpandChat: () => void;
  onStartCall: () => void;
  onCaptureScreen: () => void;
  onBeginDrag: () => void;
  onEndDrag: () => void;
  onOpenNativeMenu: () => void;
}

export const DesktopAssistant: React.FC<DesktopAssistantProps> = React.memo(({
  name,
  mood,
  statusLine,
  active,
  working = false,
  wakeListening = false,
  quickShortcutLabel = null,
  draggable,
  bubble = null,
  hovered,
  tucked,
  tuckingOut = false,
  emergingFromEdge = false,
  tuckSide,
  fanSide = 'left',
  stage,
  bubbleRef,
  onFanLabelVisibleChange,
  onHoverEnter,
  onHoverLeave,
  onDraggingChange,
  onExpandChat,
  onStartCall,
  onCaptureScreen,
  onBeginDrag,
  onEndDrag,
  onOpenNativeMenu,
}) => {
  const dragOriginRef = useRef<{ x: number; y: number } | null>(null);
  const draggedRef = useRef(false);
  const dragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(
    () => () => {
      dragCleanupRef.current?.();
    },
    [],
  );

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (!draggable || tucked || event.button !== 0) return;
    if ((event.target as HTMLElement | null)?.closest('button') !== null) return;
    dragOriginRef.current = { x: event.clientX, y: event.clientY };
    draggedRef.current = false;

    const handleMove = (moveEvent: PointerEvent): void => {
      const origin = dragOriginRef.current;
      if (origin === null) return;
      if (Math.hypot(moveEvent.clientX - origin.x, moveEvent.clientY - origin.y) >= DRAG_THRESHOLD_PX) {
        draggedRef.current = true;
        onDraggingChange(true);
        window.removeEventListener('pointermove', handleMove);
        onBeginDrag();
      }
    };
    const cleanup = (): void => {
      const didDrag = draggedRef.current;
      dragOriginRef.current = null;
      dragCleanupRef.current = null;
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', cleanup);
      window.removeEventListener('mouseup', cleanup);
      if (didDrag) {
        onDraggingChange(false);
        onEndDrag();
        window.setTimeout(() => {
          draggedRef.current = false;
        }, 80);
      }
    };
    dragCleanupRef.current = cleanup;
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', cleanup);
    window.addEventListener('mouseup', cleanup);
  };

  const handleActivate = (): void => {
    if (draggedRef.current) {
      draggedRef.current = false;
      return;
    }
    onExpandChat();
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onExpandChat();
    }
  };

  const activeBubble = !tucked && !tuckingOut ? bubble : null;
  const fanOpen = hovered && !tuckingOut && !tucked;
  const dirSign = fanSide === 'left' ? 1 : -1;

  if (tucked) {
    return (
      <div
        onMouseEnter={onHoverEnter}
        onMouseLeave={onHoverLeave}
        onContextMenu={(event) => {
          event.preventDefault();
          onOpenNativeMenu();
        }}
        className={`relative w-[28px] h-[56px] overflow-hidden flex items-center select-none ${
          tuckSide === 'right' ? 'justify-start' : 'justify-end'
        }`}
      >
        <div
          className={`relative ${ORB_SIZE_CLASS} shrink-0 rounded-full bg-island-surface hairline border-island-border shadow-island flex items-center justify-center`}
        >
          {working && active && (
            <OrbOrbitRing insetClass="-inset-[3px]" strokeWidth={2.5} showHalo={false} />
          )}
          <BrandOrb size="md" mood={mood} wakeListening={wakeListening} animate={active} />
        </div>
        <span
          aria-hidden="true"
          className={`absolute top-1.5 ${tuckSide === 'right' ? 'left-1.5' : 'right-1.5'} w-2 h-2 rounded-full ring-2 ring-island-surface ${MOOD_DOT_CLASS[mood]}`}
        />
      </div>
    );
  }

  const actions = [
    {
      ...FAN_OFFSETS[0],
      title: quickShortcutLabel ? `对话（${quickShortcutLabel}）` : '对话',
      icon: <MessageSquareIcon size={15} />,
      onClick: onExpandChat,
    },
    {
      ...FAN_OFFSETS[1],
      title: `通话（${formatShortcutLabel(ORB_CALL_SHORTCUT_TOKENS)}）`,
      icon: <MicrophoneIcon size={15} />,
      onClick: onStartCall,
    },
    {
      ...FAN_OFFSETS[2],
      title: `截屏（${formatShortcutLabel(ORB_SNIP_SHORTCUT_TOKENS)}）`,
      icon: <ScreenCaptureIcon size={15} />,
      onClick: onCaptureScreen,
    },
  ];

  const glideClass = tuckingOut
    ? `${tuckSide === 'right' ? 'translate-x-[26px]' : '-translate-x-[26px]'} opacity-70`
    : emergingFromEdge
      ? tuckSide === 'right'
        ? 'island-orb-emerge-right'
        : 'island-orb-emerge-left'
      : 'translate-x-0 opacity-100';

  return (
    <div
      onContextMenu={(event) => {
        event.preventDefault();
        onOpenNativeMenu();
      }}
      onPointerDown={handlePointerDown}
      className="relative select-none"
      style={{ width: stage.contentWidth, height: stage.contentHeight }}
    >
      <div
        style={{ left: stage.orbLeft, top: stage.orbTop }}
        className={`absolute w-12 h-12 transition-[transform,opacity] duration-[170ms] ease-[var(--ease-spring-smooth)] ${glideClass}`}
      >
        {/* 悬停命中区：仅覆盖主球、扇形按钮与紧凑走廊，不含头顶气泡与 18px 透明阴影区 */}
        <div
          onMouseEnter={onHoverEnter}
          onMouseLeave={onHoverLeave}
          className="relative w-12 h-12"
        >
          {fanOpen && (
            <div
              aria-hidden="true"
              className={`absolute -top-[44px] h-[136px] w-[104px] z-0 ${
                fanSide === 'left' ? 'right-0' : 'left-0'
              }`}
            />
          )}

          {/* 静态四分之一圆轨道导轨：仅动 opacity 与 transform */}
          <svg
            aria-hidden="true"
            width="140"
            height="140"
            viewBox="0 0 140 140"
            className={`pointer-events-none absolute top-1/2 -translate-y-1/2 ${
              fanSide === 'left' ? 'right-[24px] origin-right' : 'left-[24px] origin-center -scale-x-100'
            } transition-[opacity,transform] duration-200 ease-[var(--ease-spring-smooth)] ${
              fanOpen ? 'opacity-100 scale-100' : 'opacity-0 scale-75'
            }`}
          >
            <path
              d="M 140 10 A 60 60 0 0 0 80 70 A 60 60 0 0 0 140 130"
              fill="none"
              stroke="var(--color-island-border)"
              strokeWidth="1"
              strokeDasharray="3 4"
            />
          </svg>

          {/* 三枚左侧扇形放射卫星能力球 */}
          {actions.map((item) => {
            const x = item.dx * dirSign;
            const y = item.dy;
            return (
              <div
                key={item.id}
                style={{
                  transform: fanOpen
                    ? `translate3d(${x}px, ${y}px, 0) scale(1)`
                    : 'translate3d(0, 0, 0) scale(0.45)',
                  transitionDelay: fanOpen ? `${item.delayMs}ms` : '0ms',
                }}
                className={`absolute top-1/2 left-1/2 -ml-[18px] -mt-[18px] w-9 h-9 z-10 transition-[transform,opacity] duration-[220ms] ease-[var(--ease-spring-tactile)] ${
                  fanOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
                }`}
              >
                <button
                  type="button"
                  aria-label={item.label}
                  title={item.title}
                  tabIndex={fanOpen ? 0 : -1}
                  onClick={item.onClick}
                  onMouseEnter={() => onFanLabelVisibleChange?.(true)}
                  onMouseLeave={() => onFanLabelVisibleChange?.(false)}
                  onFocus={() => onFanLabelVisibleChange?.(true)}
                  onBlur={() => onFanLabelVisibleChange?.(false)}
                  className={`island-fan-btn peer/fan relative w-9 h-9 rounded-full flex items-center justify-center bg-island-panel text-text-secondary hairline border-island-border shadow-island transition-[transform,background-color,color,border-color] duration-150 ease-[var(--ease-spring-tactile)] hover:scale-[1.14] hover:bg-primary hover:text-primary-foreground hover:border-primary focus-visible:scale-[1.14] focus-visible:bg-primary focus-visible:text-primary-foreground focus-visible:border-primary active:scale-95 ${FOCUS_RING}`}
                >
                  <span
                    aria-hidden="true"
                    className="island-fan-halo pointer-events-none absolute -inset-1 rounded-full bg-focus-soft"
                  />
                  <span className="relative z-10 flex items-center justify-center">{item.icon}</span>
                </button>
                <span
                  aria-hidden="true"
                  className={`pointer-events-none absolute top-1/2 -translate-y-1/2 whitespace-nowrap rounded-full bg-primary text-primary-foreground px-1.5 py-0.5 text-micro font-medium shadow-lift opacity-0 transition-[opacity,transform] duration-150 ease-[var(--ease-spring-smooth)] peer-hover/fan:opacity-100 peer-focus-visible/fan:opacity-100 ${
                    fanSide === 'left'
                      ? 'right-[calc(100%+8px)] translate-x-1.5 peer-hover/fan:translate-x-0 peer-focus-visible/fan:translate-x-0'
                      : 'left-[calc(100%+8px)] -translate-x-1.5 peer-hover/fan:translate-x-0 peer-focus-visible/fan:translate-x-0'
                  }`}
                >
                  {item.label}
                </span>
              </div>
            );
          })}

          {/* 48px 主悬浮球 */}
          <div
            role="button"
            tabIndex={0}
            aria-label={`${name} 悬浮球：${statusLine}`}
            onClick={handleActivate}
            onKeyDown={handleKeyDown}
            className={`relative z-20 ${ORB_SIZE_CLASS} rounded-full bg-island-surface hairline border-island-border hover:border-border-strong shadow-island flex items-center justify-center cursor-pointer transition-transform duration-150 ${
              hovered ? 'scale-[1.04]' : 'scale-100'
            } ${FOCUS_RING}`}
          >
            {working && active && <OrbOrbitRing insetClass="-inset-[4px]" strokeWidth={2.4} showHalo />}
            <BrandOrb
              size="md"
              mood={mood}
              showStatusDot
              wakeListening={wakeListening}
              animate={active}
            />
          </div>
        </div>

        {/* 头顶状态轻气泡：置于悬停命中区外，避免悬停阅读时误展开扇形并隐藏气泡 */}
        {activeBubble !== null && (
          <AssistantStatusBubble
            bubble={activeBubble}
            fanSide={fanSide}
            fanOpen={fanOpen}
            active={active}
            bubbleRef={bubbleRef}
            onActivate={handleActivate}
            onKeyDown={handleKeyDown}
          />
        )}
      </div>
    </div>
  );
});
DesktopAssistant.displayName = 'DesktopAssistant';
