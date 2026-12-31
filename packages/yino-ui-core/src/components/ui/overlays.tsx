import React, { useCallback, useRef, useState, useEffect } from 'react';
import { CheckIcon } from '../../icons';
import { createPortal } from 'react-dom';
import { focusableElements } from './useFocusTrap';
/*
 * 浮层基元：模态壳、单选下拉、气泡菜单。
 * 三者共享同一套卡片外观（白底、圆角、半像素描边加柔光）与同一套
 * 条目状态（悬浮浅灰底、选中浅灰底加对勾），保证全站观感一致。
 */

/** 卡片外观：白底、8px 圆角、描边加柔光；显式声明可见性，避免被行内隐藏容器连带隐藏。 */
const CARD =
  'visible bg-surface rounded-sm shadow-menu hairline border-border-hairline';

/** 条目外观：13px 文本、8px 圆角、悬浮与选中都是同一档浅灰底。 */
const ITEM =
  'w-full flex items-center gap-2 px-2.5 h-8 rounded-xs text-row text-left transition-colors duration-100 cursor-pointer select-none';

/**
 * 菜单项选择器：键盘导航只在菜单项之间移动。
 *
 * 菜单挂在 body 上、不在触发区的 DOM 子树里，Tab 从触发区根本走不进它；
 * 因此这一族浮层必须自己给键盘一条路。
 */
const MENU_ITEM = '[role="menuitem"]';

/**
 * 点击外部关闭。
 *
 * `containsExtra` 让调用方声明「除了触发区，还有哪些节点算内部」：菜单是挂在
 * document.body 上的浮层，不在触发区的 DOM 子树里，只认触发区会把「点菜单里的
 * 按钮」判成点外部，mousedown 先关掉菜单、click 落空，菜单里的每一项就都点不动了。
 */
function useDismiss(
  active: boolean,
  onDismiss: () => void,
  containsExtra?: (target: Node) => boolean,
) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!active) return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      const insideTrigger = ref.current !== null && ref.current.contains(target);
      const insideExtra = containsExtra?.(target) ?? false;
      if (!insideTrigger && !insideExtra) {
        onDismiss();
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [active, onDismiss, containsExtra]);
  return ref;
}

export interface MenuLabelProps {
  children: React.ReactNode;
}

export const MenuLabel: React.FC<MenuLabelProps> = ({ children }) => (
  <div className="px-2 pt-2 pb-1 text-code leading-4 font-medium text-text-tertiary">{children}</div>
);

export const MenuSeparator: React.FC = () => (
  <div className="my-1 h-hairline bg-border-hairline" role="separator" />
);

export interface MenuItemProps {
  /** 是否为当前选中项。 */
  selected?: boolean;
  /** 选中回调。 */
  onSelect: () => void;
  /** 前置图标。 */
  icon?: React.ReactNode;
  /** 右侧快捷键或附加文本。 */
  hint?: string;
  /** 危险操作样式。 */
  danger?: boolean;
  children: React.ReactNode;
}

export const MenuItem: React.FC<MenuItemProps> = ({
  selected = false,
  onSelect,
  icon,
  hint,
  danger = false,
  children,
}) => (
  <button
    type="button"
    role="menuitem"
    onClick={onSelect}
    className={`yino-menu-item ${ITEM} ${selected ? 'bg-active font-medium' : danger ? 'hover:bg-danger-soft' : 'hover:bg-hover'} ${
      danger ? 'text-danger' : 'text-text-primary'
    }`}
  >
    {icon !== undefined && (
      <span className={`shrink-0 flex ${danger ? 'text-danger' : 'text-text-secondary'}`}>{icon}</span>
    )}
    <span className="flex-1 min-w-0 truncate">{children}</span>
    {hint !== undefined && (
      <span className="shrink-0 text-code text-text-tertiary font-mono">{hint}</span>
    )}
    {selected && <CheckIcon size={13} className="shrink-0 text-text-link" />}
  </button>
);

export interface DropdownProps {
  /** 触发区渲染函数，拿到展开状态与切换回调。 */
  trigger: (state: { open: boolean; toggle: () => void }) => React.ReactNode;
  /** 菜单内容；可传渲染函数以按需主动收起浮层。 */
  children: React.ReactNode | ((api: { close: () => void }) => React.ReactNode);
  /** 对齐方式。 */
  align?: 'start' | 'end';
  /**
   * 展开方向。默认向下；贴着窗口下缘的锚点（侧栏底栏）用向上：
   * 向下展开时菜单会被下缘夹取，压在窗口边上并盖住被点的那一行。
   */
  placement?: 'below' | 'above' | 'right';
  /** 菜单最小宽度类名。 */
  menuClassName?: string;
  /**
   * 整块卡片的外观；缺省用全站统一的白底描边卡片。
   *
   * 只有圆角或材质需要按浮层档位走时（例如对齐既有工作台产品的 16px 浮层圆角）才覆盖，
   * 覆盖值必须仍然是完整的一套外观类，否则会得到一个没有底色或没有柔光的浮层。
   */
  surfaceClassName?: string;
  /** 触发区容器附加类名，仅用于布局（例如让触发区在窄列里可被压缩）。 */
  className?: string;
  /** 浮层语义角色：菜单用 menu，读数明细这类内容用 dialog。 */
  panelRole?: 'menu' | 'dialog';
  /**
   * 选中即收起。
   *
   * 单选类菜单（模型、推理等级、排序）选完不需要留在原处。菜单挂在 body 上，
   * 点菜单项不会被判成点外部，因此收起必须由这一位显式声明；收起时焦点同样
   * 还给触发区，指针与键盘两条路径的手感一致。
   */
  closeOnSelect?: boolean;
  /** 展开状态变化回调，供外层保持触发区可见。 */
  onOpenChange?: (open: boolean) => void;
}

export const Dropdown: React.FC<DropdownProps> = ({
  trigger,
  children,
  align = 'start',
  placement = 'below',
  menuClassName = 'min-w-[200px]',
  surfaceClassName = CARD,
  className = '',
  panelRole = 'menu',
  closeOnSelect = false,
  onOpenChange,
}) => {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const menuRef = useRef<HTMLDivElement>(null);
  // 菜单本身也算内部节点，否则点菜单里的按钮会被判成点外部而先关闭。
  const insideMenu = useCallback(
    (target: Node) => menuRef.current?.contains(target) ?? false,
    [],
  );
  const ref = useDismiss(open, close, insideMenu);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  /** 这一次展开是否已经把焦点交给菜单；位置重算不该把焦点拽回第一项。 */
  const focusHandedOver = useRef(false);

  /** 把焦点还给触发区：菜单收起后它自己就从 DOM 里消失了，焦点不能就这么掉到 body。 */
  const returnFocusToTrigger = useCallback(() => {
    focusableElements(ref.current)[0]?.focus({ preventScroll: true });
  }, [ref]);

  // 仅在 open 真值翻转时通知外层：调用方传内联回调也不会在重渲染时误触发重置。
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;
  const prevOpenRef = useRef(open);
  useEffect(() => {
    if (prevOpenRef.current === open) return;
    prevOpenRef.current = open;
    onOpenChangeRef.current?.(open);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [open, close]);

  // 菜单挂到 body 并以固定定位摆放：锚点间距 4px，按锚点左右边对齐，
  // 再以 12px 边距夹取到窗口内。夹取基准是窗口而不是侧栏，
  // 因此菜单可以越过侧栏边缘，同时永远不会溢出窗口或被侧栏裁掉。
  useEffect(() => {
    if (!open) {
      setPosition(null);
      return;
    }
    const place = () => {
      const anchorRect = ref.current?.getBoundingClientRect();
      const menu = menuRef.current;
      if (anchorRect === undefined || menu === null) return;
      const margin = 12;
      const gap = 4;
      const menuWidth = menu.offsetWidth;
      const menuHeight = menu.offsetHeight;
      let left: number;
      let top: number;
      if (placement === 'right') {
        // 收轨图标轨贴着窗口左缘：卡片从锚点右缘外展开，顶端与图标齐平。
        left = anchorRect.right + gap;
        top = anchorRect.top;
      } else {
        left = align === 'end' ? anchorRect.right - menuWidth : anchorRect.left;
        top = placement === 'above' ? anchorRect.top - menuHeight - gap : anchorRect.bottom + gap;
      }
      const vv = window.visualViewport;
      const vpWidth = vv?.width ?? window.innerWidth;
      const vpHeight = vv?.height ?? window.innerHeight;
      if (menuWidth > 0) {
        left = Math.min(Math.max(left, margin), Math.max(margin, vpWidth - menuWidth - margin));
      }
      if (menuHeight > 0) {
        top = Math.min(Math.max(top, margin), Math.max(margin, vpHeight - menuHeight - margin));
      }
      setPosition((current) =>
        current?.left === left && current.top === top ? current : { left, top },
      );
    };
    place();
    const resizeObserver =
      typeof ResizeObserver !== 'undefined' && menuRef.current !== null
        ? new ResizeObserver(() => place())
        : null;
    if (resizeObserver !== null && menuRef.current !== null) {
      resizeObserver.observe(menuRef.current);
    }
    window.addEventListener('resize', place);
    window.visualViewport?.addEventListener('resize', place);
    // 滚动时关闭而不是跟随重排：契约禁止 scroll 监听，而菜单挂在 body 上，
    // 跟随重排本就需要滚动事件。关闭更简单，也不会让菜单与锚点脱节。
    // 例外是菜单内部自己的滚动：作业列表与输出区本来就要滚，滚它们不该关掉菜单。
    const closeOnExternalMove = (event: Event) => {
      const target = event.target;
      if (target instanceof Node && menuRef.current?.contains(target) === true) return;
      close();
    };
    window.addEventListener('wheel', closeOnExternalMove, { passive: true });
    window.addEventListener('touchmove', closeOnExternalMove, { passive: true });
    return () => {
      resizeObserver?.disconnect();
      window.removeEventListener('resize', place);
      window.visualViewport?.removeEventListener('resize', place);
      window.removeEventListener('wheel', closeOnExternalMove);
      window.removeEventListener('touchmove', closeOnExternalMove);
    };
  }, [open, align, placement, ref, close]);

  /*
   * 展开后把焦点交给第一个菜单项。
   *
   * 等位置算好再移：菜单在定位完成前是 `visibility: hidden`，那时的元素接不住焦点。
   * 只交接一次：窗口缩放会让位置重算，那次重算不该把已经用方向键走远的焦点拽回来。
   * 没有菜单项的浮层（读数明细这类 `dialog` 面板）不抢焦点。
   */
  useEffect(() => {
    if (!open) {
      focusHandedOver.current = false;
      return;
    }
    if (position === null || focusHandedOver.current) return;
    const items = focusableElements(menuRef.current, MENU_ITEM);
    if (items.length === 0) return;
    focusHandedOver.current = true;
    items[0].focus({ preventScroll: true });
  }, [open, position]);

  /**
   * 菜单内的键盘行为。
   *
   * 上下循环移动、Home / End 到两端；Enter 与空格按菜单项自己的动作激活，
   * 然后收起并把焦点交还触发区。Esc 仍归文档级监听（行为不变），
   * 这里只补上「收起后焦点落在哪里」。
   */
  const handleMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    const items = focusableElements(menuRef.current, MENU_ITEM);
    if (items.length === 0) return;
    const current = document.activeElement;
    const index = current === null ? -1 : items.indexOf(current as HTMLElement);
    const moveTo = (next: number): void => {
      event.preventDefault();
      items[(next + items.length) % items.length].focus({ preventScroll: true });
    };
    switch (event.key) {
      case 'ArrowDown':
        moveTo(index + 1);
        return;
      case 'ArrowUp':
        moveTo(index <= 0 ? items.length - 1 : index - 1);
        return;
      case 'Home':
        moveTo(0);
        return;
      case 'End':
        moveTo(items.length - 1);
        return;
      case 'Enter':
      case ' ': {
        event.preventDefault();
        if (index >= 0) items[index].click();
        close();
        returnFocusToTrigger();
        return;
      }
      case 'Escape':
        event.preventDefault();
        close();
        returnFocusToTrigger();
        return;
      default:
        return;
    }
  };

  return (
    <div className={`relative inline-flex ${className}`} ref={ref}>
      {trigger({ open, toggle: () => setOpen((value) => !value) })}
      {open &&
        createPortal(
          <div
            ref={menuRef}
            role={panelRole}
            onKeyDown={handleMenuKeyDown}
            onClick={
              closeOnSelect
                ? (event) => {
                    const target = event.target;
                    if (!(target instanceof HTMLElement)) return;
                    if (target.closest('[role="menuitem"]') === null) return;
                    close();
                    returnFocusToTrigger();
                  }
                : undefined
            }
            style={{
              position: 'fixed',
              left: position?.left ?? 0,
              top: position?.top ?? 0,
              maxHeight: 'calc(var(--app-viewport-height, 100dvh) - 24px)',
              overflowY: 'auto',
              visibility: position === null ? 'hidden' : 'visible',
            }}
            className={`z-[1100] p-1 ${surfaceClassName} ${menuClassName}`}
          >
            {typeof children === 'function' ? children({ close }) : children}
          </div>,
          document.body,
        )}
    </div>
  );
};

/* 单选选择器在 `select.tsx`，模态与对话框在 `modal.tsx`，确认弹窗在 `ConfirmDialog.tsx`，这里统一转发出口。 */
export { Select } from './select';
export type { SelectOption, SelectProps } from './select';
export { Dialog, Modal } from './modal';
export type { DialogAction, DialogProps, DialogSize, ModalProps } from './modal';
export { ConfirmDialog, ConfirmHost } from './ConfirmDialog';
export type { ConfirmDialogProps, ConfirmTone } from './ConfirmDialog';
