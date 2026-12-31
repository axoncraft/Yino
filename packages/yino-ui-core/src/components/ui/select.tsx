import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CheckIcon, ChevronDownIcon, ChevronRightIcon } from '../../icons';
import { isMobileNativeHost, mobileShowActionSheet } from '../../ipcMobileNative';
import { Modal } from './modal';

/** 卡片外观：白底、8px 圆角、描边加柔光。 */
const CARD =
  'visible bg-surface rounded-sm shadow-menu hairline border-border-hairline';

/** 条目外观：13px 文本、8px 圆角、悬浮与选中都是同一档浅灰底。 */
const ITEM =
  'w-full flex items-center gap-2 px-2.5 h-8 rounded-xs text-row text-left transition-colors duration-100 cursor-pointer select-none';

export interface SelectOption {
  /** 选项值。 */
  value: string;
  /** 选项显示文本。 */
  label: string;
  /** 是否不可选；不可选项仍然列出，并说明原因。 */
  disabled?: boolean;
  /** 选项右侧的补充说明（例如「当前不可用」）。 */
  hint?: string;
}

export interface SelectProps {
  /** 当前值。 */
  value: string;
  /** 候选项。 */
  options: SelectOption[];
  /** 选中回调。 */
  onChange: (value: string) => void;
  /** 无障碍名称。 */
  label: string;
  /** 禁用态。 */
  disabled?: boolean;
  /** 控件形态：桌面描边输入框 `box`，或移动端设置行内无边框右对齐 `inline`。 */
  variant?: 'box' | 'inline';
  /** 控件宽度类名。 */
  className?: string;
}

function isCompactMobileViewport(): boolean {
  return (
    typeof document !== 'undefined' &&
    document.documentElement.dataset.layoutClass === 'compact'
  );
}

/**
 * 单选选择器：
 * - 移动端原生宿主：拉起系统原生 `BottomSheetDialog`（`mobileShowActionSheet`）；
 * - 移动端紧凑预览：拉起底部表单单选清单（`Modal`）；
 * - 桌面端：维持原有固定定位下拉列表。
 */
export const Select: React.FC<SelectProps> = ({
  value,
  options,
  onChange,
  label,
  disabled = false,
  variant = 'box',
  className = '',
}) => {
  const [open, setOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [placement, setPlacement] = useState<{
    left: number;
    top: number;
    width: number;
    above: boolean;
    maxHeight: number;
  } | null>(null);

  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    if (!open) return undefined;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      const insideTrigger = containerRef.current?.contains(target) ?? false;
      const insideMenu = menuRef.current?.contains(target) ?? false;
      if (!insideTrigger && !insideMenu) close();
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [open, close]);

  const currentIndex = options.findIndex((option) => option.value === value);
  const current = currentIndex >= 0 ? options[currentIndex] : undefined;

  useEffect(() => {
    if (open) setActiveIndex(currentIndex >= 0 ? currentIndex : 0);
  }, [open, currentIndex]);

  const computePlacement = () => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (rect === undefined) return null;
    const vv = window.visualViewport;
    const vpWidth = vv?.width ?? window.innerWidth;
    const vpHeight = vv?.height ?? window.innerHeight;
    const below = vpHeight - rect.bottom - 16;
    const above = rect.top - 16;
    const useAbove = below < 220 && above > below;
    const width = Math.max(rect.width, 160);
    const left = Math.min(Math.max(rect.left, 12), Math.max(12, vpWidth - width - 12));
    return {
      left,
      top: useAbove ? rect.top - 4 : rect.bottom + 4,
      width,
      above: useAbove,
      maxHeight: Math.max(120, Math.min(256, useAbove ? above : below)),
    };
  };

  useEffect(() => {
    if (!open) return undefined;
    const reposition = () => {
      const next = computePlacement();
      if (next !== null) setPlacement(next);
    };
    const handleOutsideMove = (event: Event) => {
      if (menuRef.current?.contains(event.target as Node) === true) return;
      setOpen(false);
    };
    window.addEventListener('resize', reposition);
    window.visualViewport?.addEventListener('resize', reposition);
    window.addEventListener('wheel', handleOutsideMove, { passive: true });
    window.addEventListener('touchmove', handleOutsideMove, { passive: true });
    return () => {
      window.removeEventListener('resize', reposition);
      window.visualViewport?.removeEventListener('resize', reposition);
      window.removeEventListener('wheel', handleOutsideMove);
      window.removeEventListener('touchmove', handleOutsideMove);
    };
  }, [open]);

  const openMenu = () => {
    if (isMobileNativeHost()) {
      void mobileShowActionSheet({
        title: label,
        cancelLabel: '取消',
        items: options.map((option) => ({
          id: option.value,
          label: option.label,
          subtitle: option.hint,
          selected: option.value === value,
          disabled: option.disabled === true,
        })),
      })
        .then((choice) => {
          if (choice === null) return;
          const picked = options.find((item) => item.value === choice);
          if (picked !== undefined && picked.disabled !== true) {
            onChange(picked.value);
          }
        })
        .catch(() => {
          setSheetOpen(true);
        });
      return;
    }
    if (isCompactMobileViewport()) {
      setSheetOpen(true);
      return;
    }
    const next = computePlacement();
    if (next === null) return;
    setPlacement(next);
    setOpen(true);
  };

  const commit = (index: number) => {
    const option = options[index];
    if (option !== undefined && option.disabled !== true) {
      onChange(option.value);
    }
    setOpen(false);
  };

  const move = (delta: number): void => {
    if (options.length === 0) return;
    let next = activeIndex;
    for (let step = 0; step < options.length; step += 1) {
      next = (next + delta + options.length) % options.length;
      if (options[next]?.disabled !== true) {
        setActiveIndex(next);
        return;
      }
    }
  };

  const stopLabelActivation = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (!open && (event.key === 'Enter' || event.key === ' ' || event.key === 'ArrowDown')) {
      event.preventDefault();
      openMenu();
      return;
    }
    if (!open) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      move(1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      move(-1);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      commit(activeIndex);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setOpen(false);
    }
  };

  const isInline = variant === 'inline';

  return (
    <div className={`relative ${className}`} ref={containerRef}>
      <button
        ref={buttonRef}
        type="button"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open || sheetOpen}
        disabled={disabled}
        onClick={(event) => {
          stopLabelActivation(event);
          if (open) {
            setOpen(false);
          } else {
            openMenu();
          }
        }}
        onKeyDown={handleKeyDown}
        className={
          isInline
            ? 'inline-flex items-center justify-end gap-1 min-h-[44px] max-w-[200px] pl-2 text-row text-text-secondary hover:text-text-primary disabled:cursor-not-allowed disabled:opacity-50'
            : `yino-select-trigger w-full h-8 flex items-center justify-between gap-2 px-2 rounded-sm bg-surface hairline text-row text-text-primary transition-colors duration-100 disabled:cursor-not-allowed disabled:opacity-50 ${
                open ? 'border-focus' : 'border-border-input hover:border-border-strong'
              }`
        }
      >
        <span className="truncate">{current?.label ?? value}</span>
        {isInline ? (
          <ChevronRightIcon size={15} className="shrink-0 text-text-tertiary" />
        ) : (
          <ChevronDownIcon
            size={14}
            className={`shrink-0 text-text-tertiary transition-transform duration-150 ${
              open ? 'rotate-180' : ''
            }`}
          />
        )}
      </button>

      {sheetOpen && (
        <Modal
          open={sheetOpen}
          onClose={() => setSheetOpen(false)}
          title={label}
          variant="bar"
          panelClassName="w-full max-w-md"
        >
          <div className="w-full max-h-[60vh] overflow-y-auto px-3 py-2 divide-hairline divide-border-hairline">
            {options.length === 0 ? (
              <div className="py-6 text-center text-row text-text-tertiary">暂无可选项</div>
            ) : (
              options.map((option) => {
                const selected = option.value === value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    disabled={option.disabled === true}
                    onClick={() => {
                      if (option.disabled !== true) {
                        onChange(option.value);
                      }
                      setSheetOpen(false);
                    }}
                    className={`w-full min-h-[48px] px-2 flex items-center gap-3 text-left transition-colors duration-100 active:bg-hover disabled:opacity-40 ${
                      selected ? 'font-medium text-text-primary' : 'text-text-primary'
                    }`}
                  >
                    <div className="flex-1 min-w-0">
                      <span className="block truncate text-sm">{option.label}</span>
                      {option.hint !== undefined && (
                        <span className="block truncate text-xs text-text-tertiary">
                          {option.hint}
                        </span>
                      )}
                    </div>
                    {selected && <CheckIcon size={16} className="shrink-0 text-text-link" />}
                  </button>
                );
              })
            )}
          </div>
        </Modal>
      )}

      {open &&
        placement !== null &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            aria-label={label}
            className={`fixed z-[1100] p-1 overflow-y-auto scroll-visible ${CARD}`}
            style={{
              left: placement.left,
              top: placement.top,
              width: placement.width,
              maxHeight: placement.maxHeight,
              transform: placement.above ? 'translateY(-100%)' : undefined,
            }}
          >
            {options.length === 0 ? (
              <div className="px-2 py-1.5 text-row leading-4 text-text-tertiary">暂无可选项</div>
            ) : (
              options.map((option, index) => (
                <button
                  key={option.value}
                  type="button"
                  role="option"
                  aria-selected={option.value === value}
                  aria-disabled={option.disabled === true ? true : undefined}
                  disabled={option.disabled === true}
                  onMouseEnter={() => {
                    if (option.disabled !== true) setActiveIndex(index);
                  }}
                  onClick={(event) => {
                    stopLabelActivation(event);
                    commit(index);
                  }}
                  className={`yino-menu-item ${ITEM} ${
                    option.value === value ? 'bg-active font-medium' : 'hover:bg-hover'
                  } ${index === activeIndex && option.value !== value ? 'bg-hover' : ''} ${
                    option.disabled === true ? 'cursor-not-allowed opacity-40' : ''
                  }`}
                >
                  <span className="flex-1 min-w-0 truncate">{option.label}</span>
                  {option.hint !== undefined && (
                    <span className="shrink-0 text-code text-text-tertiary">{option.hint}</span>
                  )}
                  {option.value === value && (
                    <CheckIcon size={13} className="shrink-0 text-text-link" />
                  )}
                </button>
              ))
            )}
          </div>,
          document.body,
        )}
    </div>
  );
};
