import React, { useEffect, useRef } from 'react';
import {
  LivingPortrait,
  type LivingPortraitMood,
} from '@axon/ui-core/components/persona/LivingPortrait';
import { MicrophoneIcon } from '@axon/ui-core/icons';
import { MessageSquareIcon, ScissorsIcon } from '@axon/ui-core/companionIcons';
import {
  ORB_CALL_SHORTCUT_TOKENS,
  ORB_SNIP_SHORTCUT_TOKENS,
  formatShortcutLabel,
} from '@axon/ui-core/platformShortcuts';
import type { PersonaVisualBundle } from '@axon/ui-core/personaAssets';
import type { TuckSide } from './assistantTuckModel';

/*
 * 头像悬浮球（唯一保留的浮窗形态，效率优先）：
 * - 48px 圆形活态头像，随语音与任务相位呈现表情与状态点；
 * - 单击悬浮球或头顶带尖角的轻气泡直接展开快问抽屉；悬停浮出 3 键条（对话 / 通话 / 截屏）；
 * - 拖拽采用 Pointer Events + 4px 阈值，松手零回弹不吞点击；
 * - 进入主窗口或静息时贴近屏边收拢为半球探头，鼠标移入立即滑出。
 */

const DRAG_THRESHOLD_PX = 4;
const ORB_SIZE_CLASS = 'w-12 h-12';
const FOCUS_RING = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus';

const MOOD_DOT_CLASS: Record<LivingPortraitMood, string> = {
  idle: 'bg-ok',
  listening: 'bg-text-link',
  thinking: 'bg-text-link',
  speaking: 'bg-ok',
  attention: 'bg-gold',
  offline: 'bg-state-idle',
};

export interface DesktopAssistantProps {
  visuals: PersonaVisualBundle;
  name: string;
  mood: LivingPortraitMood;
  statusLine: string;
  active: boolean;
  wakeListening?: boolean;
  quickShortcutLabel?: string | null;
  draggable: boolean;
  bubbleText?: string | null;
  hovered: boolean;
  tucked: boolean;
  tuckSide: TuckSide;
  onDraggingChange: (dragging: boolean) => void;
  onExpandChat: () => void;
  onStartCall: () => void;
  onCaptureScreen: () => void;
  onBeginDrag: () => void;
  onEndDrag: () => void;
  onOpenNativeMenu: () => void;
}

const BAR_BUTTON_CLASS = `whitespace-nowrap shrink-0 h-6 px-2 rounded-full inline-flex items-center gap-1 text-micro text-text-secondary hover:text-text-primary hover:bg-hover ${FOCUS_RING}`;

export const DesktopAssistant: React.FC<DesktopAssistantProps> = ({
  visuals,
  name,
  mood,
  statusLine,
  active,
  wakeListening = false,
  quickShortcutLabel = null,
  draggable,
  bubbleText = null,
  hovered,
  tucked,
  tuckSide,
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

  const activeBubble = !tucked ? bubbleText : null;

  if (tucked) {
    return (
      <div
        onContextMenu={(event) => {
          event.preventDefault();
          onOpenNativeMenu();
        }}
        className={`relative w-[28px] h-[56px] overflow-hidden flex items-center select-none ${
          tuckSide === 'right' ? 'justify-start' : 'justify-end'
        }`}
      >
        <div
          className={`${ORB_SIZE_CLASS} shrink-0 rounded-full bg-island-surface hairline border-island-border shadow-island flex items-center justify-center`}
        >
          <LivingPortrait
            visuals={visuals}
            name={name}
            size="md"
            mood={mood}
            wakeListening={wakeListening}
            active={active}
          />
        </div>
        <span
          aria-hidden="true"
          className={`absolute top-1.5 ${tuckSide === 'right' ? 'left-1.5' : 'right-1.5'} w-2 h-2 rounded-full ring-2 ring-island-surface ${MOOD_DOT_CLASS[mood]}`}
        />
      </div>
    );
  }

  return (
    <div
      onContextMenu={(event) => {
        event.preventDefault();
        onOpenNativeMenu();
      }}
      onPointerDown={handlePointerDown}
      className="flex flex-col items-center gap-1.5 select-none"
    >
      {activeBubble !== null && (
        <div className="relative flex flex-col items-center">
          <div
            role="button"
            tabIndex={0}
            onClick={handleActivate}
            onKeyDown={handleKeyDown}
            className={`max-w-[180px] rounded-[12px] bg-island-panel hairline border-island-border shadow-island px-2.5 py-1.5 cursor-pointer ${FOCUS_RING}`}
          >
            <span className="block line-clamp-2 text-micro text-text-primary leading-[16px]">
              {activeBubble}
            </span>
          </div>
          <span
            aria-hidden="true"
            className="w-2 h-2 -mt-1 rotate-45 bg-island-panel border-r border-b border-island-border"
          />
        </div>
      )}

      <div
        role="button"
        tabIndex={0}
        aria-label={`${name} 悬浮球：${statusLine}`}
        onClick={handleActivate}
        onKeyDown={handleKeyDown}
        className={`${ORB_SIZE_CLASS} rounded-full bg-island-surface hairline border-island-border hover:border-border-strong shadow-island flex items-center justify-center cursor-pointer transition-transform duration-150 ${
          hovered ? '-translate-y-0.5' : 'translate-y-0'
        } ${FOCUS_RING}`}
      >
        <LivingPortrait
          visuals={visuals}
          name={name}
          size="md"
          mood={mood}
          showStatusDot
          wakeListening={wakeListening}
          active={active}
        />
      </div>

      <div className="h-8 flex items-center justify-center">
        <div
          className={`whitespace-nowrap shrink-0 rounded-full bg-island-panel hairline border-island-border shadow-island px-1.5 py-1 flex items-center gap-1 transition-[opacity,transform] duration-150 ${
            hovered ? 'opacity-100 translate-y-0 pointer-events-auto' : 'opacity-0 translate-y-1 pointer-events-none'
          }`}
        >
          <button
            type="button"
            aria-label="对话"
            title={quickShortcutLabel ? `对话（${quickShortcutLabel}）` : '对话'}
            tabIndex={hovered ? 0 : -1}
            onClick={onExpandChat}
            className={BAR_BUTTON_CLASS}
          >
            <MessageSquareIcon size={11} />
            <span>对话</span>
          </button>
          <button
            type="button"
            aria-label="通话"
            title={`通话（${formatShortcutLabel(ORB_CALL_SHORTCUT_TOKENS)}）`}
            tabIndex={hovered ? 0 : -1}
            onClick={onStartCall}
            className={BAR_BUTTON_CLASS}
          >
            <MicrophoneIcon size={11} />
            <span>通话</span>
          </button>
          <button
            type="button"
            aria-label="截屏"
            title={`截屏（${formatShortcutLabel(ORB_SNIP_SHORTCUT_TOKENS)}）`}
            tabIndex={hovered ? 0 : -1}
            onClick={onCaptureScreen}
            className={BAR_BUTTON_CLASS}
          >
            <ScissorsIcon size={11} />
            <span>截屏</span>
          </button>
        </div>
      </div>
    </div>
  );
};
