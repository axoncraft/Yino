import React from 'react';
import type { IslandResizeDirection } from '@yino/ui-core/types';

export interface IslandResizeHandlesProps {
  onBeginResize: (direction: IslandResizeDirection) => void;
  onEndResize: () => void;
}

const HANDLES: readonly { dir: IslandResizeDirection; className: string; label: string }[] = [
  { dir: 'n', label: '上边缩放', className: 'top-0 inset-x-3 h-[6px] cursor-ns-resize' },
  { dir: 's', label: '下边缩放', className: 'bottom-0 inset-x-3 h-[6px] cursor-ns-resize' },
  { dir: 'e', label: '右边缩放', className: 'right-0 inset-y-3 w-[6px] cursor-ew-resize' },
  { dir: 'w', label: '左边缩放', className: 'left-0 inset-y-3 w-[6px] cursor-ew-resize' },
  { dir: 'nw', label: '左上角缩放', className: 'top-0 left-0 w-3 h-3 cursor-nwse-resize' },
  { dir: 'ne', label: '右上角缩放', className: 'top-0 right-0 w-3 h-3 cursor-nesw-resize' },
  { dir: 'sw', label: '左下角缩放', className: 'bottom-0 left-0 w-3 h-3 cursor-nesw-resize' },
  { dir: 'se', label: '右下角缩放', className: 'bottom-0 right-0 w-3.5 h-3.5 cursor-nwse-resize' },
];

/**
 * 悬浮球抽屉原生 OS 八向拖拽缩放热区。
 *
 * 直接调用宿主 `start_resize_dragging`，零前端尺寸轮询；松手立即通知落盘。
 */
export const IslandResizeHandles: React.FC<IslandResizeHandlesProps> = ({
  onBeginResize,
  onEndResize,
}) => {
  const start = (
    event: React.PointerEvent<HTMLDivElement>,
    direction: IslandResizeDirection,
  ): void => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const finish = (): void => {
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('mouseup', finish);
      onEndResize();
    };
    window.addEventListener('pointerup', finish, { once: true });
    window.addEventListener('mouseup', finish, { once: true });
    onBeginResize(direction);
  };

  return (
    <>
      {HANDLES.map((handle) => (
        <div
          key={handle.dir}
          aria-hidden="true"
          title={handle.label}
          onPointerDown={(event) => start(event, handle.dir)}
          className={`group/resize absolute z-30 ${handle.className}`}
        >
          {handle.dir === 'se' && (
            <span className="pointer-events-none absolute bottom-1 right-1 w-2 h-2 border-r border-b border-border-strong rounded-br-[2px] opacity-0 transition-opacity duration-150 group-hover/resize:opacity-70" />
          )}
        </div>
      ))}
    </>
  );
};
