import React from 'react';
import {
  CheckIcon,
  PulseIcon,
  SlidersIcon,
  ViewGroupFlatIcon,
  ViewGroupTreeIcon,
  ViewGroupWorkspaceIcon,
  ViewOrderManualIcon,
  ViewOrderUpdatedIcon,
} from '../icons';
import type { GroupMode } from '../sessionGrouping';
import { IconButton } from './ui/controls';
import { Dropdown } from './ui/overlays';

/*
 * 视图选项浮层：2×2 分组磁贴栅格 + 下沉凹槽式排序/归档分段胶囊。
 * 三组参数均即时生效，非默认态右上角提供「恢复默认」快捷复位。
 */

/** 分组方式（定义并持久化于 `../sessionGrouping`，此处再导出保持导入路径稳定）。 */
export type { GroupMode };

/** 排序方式。 */
export type OrderMode = 'manual' | 'updated';

/** 归档筛选。 */
export type ArchivedFilter = 'hide' | 'show' | 'only';

/** 侧栏标题文案随分组方式变化。 */
export function groupModeTitle(mode: GroupMode): string {
  if (mode === 'flat') return '会话';
  if (mode === 'status') return '会话状态';
  return '工作区';
}

interface ViewOptionsMenuProps {
  /** 当前分组方式。 */
  groupBy: GroupMode;
  /** 当前排序方式；未传时不展示「排序方式」分组（例如移动端无拖拽重排）。 */
  orderBy?: OrderMode;
  /** 当前归档筛选。 */
  archivedFilter: ArchivedFilter;
  /** 分组方式变化。 */
  onGroupPick: (mode: GroupMode) => void;
  /** 排序方式变化；需与 orderBy 同时传入才展示排序选项。 */
  onOrderPick?: (mode: OrderMode) => void;
  /** 归档筛选变化。 */
  onArchivedPick: (filter: ArchivedFilter) => void;
  /** 触发按钮附加样式（例如移动端 32px 紧凑热区）。 */
  triggerClassName?: string;
  /** 触发按钮图标大小。 */
  iconSize?: number;
  /** 非默认视图筛选/分组时高亮触发按钮。 */
  highlightActive?: boolean;
  /** 选中条目后自动收起菜单。 */
  closeOnSelect?: boolean;
}

const GROUP_OPTIONS: Array<{ value: GroupMode; label: string; icon: React.ReactNode }> = [
  { value: 'workspace', label: '按工作区', icon: <ViewGroupWorkspaceIcon size={14} /> },
  { value: 'workspaceTree', label: '按工作区树', icon: <ViewGroupTreeIcon size={14} /> },
  { value: 'status', label: '按状态', icon: <PulseIcon size={14} /> },
  { value: 'flat', label: '单列表', icon: <ViewGroupFlatIcon size={14} /> },
];

const ORDER_OPTIONS: Array<{ value: OrderMode; label: string; icon: React.ReactNode }> = [
  { value: 'updated', label: '最近更新', icon: <ViewOrderUpdatedIcon size={13} /> },
  { value: 'manual', label: '手动排序', icon: <ViewOrderManualIcon size={13} /> },
];

const ARCHIVE_OPTIONS: Array<{ value: ArchivedFilter; short: string; label: string }> = [
  { value: 'hide', short: '未归档', label: '隐藏已归档' },
  { value: 'show', short: '全部', label: '全部对话（显示已归档）' },
  { value: 'only', short: '已归档', label: '仅显示已归档' },
];

export const ViewOptionsMenu: React.FC<ViewOptionsMenuProps> = ({
  groupBy,
  orderBy,
  archivedFilter,
  onGroupPick,
  onOrderPick,
  onArchivedPick,
  triggerClassName = '',
  iconSize = 14,
  highlightActive = false,
  closeOnSelect = false,
}) => {
  const showOrder = orderBy !== undefined && onOrderPick !== undefined;
  const isCustom =
    groupBy !== 'workspace' || (showOrder && orderBy !== 'updated') || archivedFilter !== 'hide';
  const active = highlightActive && isCustom;

  const handleReset = () => {
    onGroupPick('workspace');
    if (showOrder) onOrderPick('updated');
    onArchivedPick('hide');
  };

  return (
    <Dropdown
      align="end"
      panelRole="dialog"
      closeOnSelect={closeOnSelect}
      surfaceClassName="visible bg-surface rounded-[14px] shadow-menu hairline border-border-hairline popover-up-in"
      menuClassName="w-[260px] p-3"
      trigger={({ toggle, open }) => (
        <IconButton
          label="视图选项"
          className={`${triggerClassName} ${
            active ? 'bg-focus-soft text-text-link' : open ? 'bg-hover text-text-primary' : ''
          }`}
          onClick={toggle}
        >
          <SlidersIcon size={iconSize} />
        </IconButton>
      )}
    >
      <div className="flex items-center justify-between pb-2.5">
        <span className="text-meta font-semibold text-text-primary">视图设置</span>
        {isCustom && (
          <button
            type="button"
            onClick={handleReset}
            className="text-micro font-medium text-text-link hover:underline cursor-pointer"
          >
            恢复默认
          </button>
        )}
      </div>

      <div>
        <div className="mb-1.5 text-micro font-medium text-text-tertiary">分组方式</div>
        <div className="grid grid-cols-2 gap-1.5">
          {GROUP_OPTIONS.map((option) => {
            const selected = groupBy === option.value;
            return (
              <button
                key={option.value}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                onClick={() => onGroupPick(option.value)}
                className={`h-9 px-2.5 rounded-[10px] flex items-center gap-2 text-meta transition-colors duration-100 active:scale-[0.98] cursor-pointer ${
                  selected
                    ? 'bg-surface-sunken hairline border-focus/45 text-text-primary font-medium shadow-lift'
                    : 'bg-transparent hairline border-border-hairline text-text-secondary hover:bg-hover hover:text-text-primary'
                }`}
              >
                <span className={`shrink-0 flex ${selected ? 'text-text-link' : 'text-text-tertiary'}`}>
                  {option.icon}
                </span>
                <span className="truncate">{option.label}</span>
                {selected && <CheckIcon size={12} className="ml-auto shrink-0 text-text-link" />}
              </button>
            );
          })}
        </div>
      </div>

      {showOrder && (
        <div className="mt-3 pt-3 border-t border-border-hairline">
          <div className="mb-1.5 text-micro font-medium text-text-tertiary">排序方式</div>
          <div className="grid grid-cols-2 gap-1 p-1 rounded-[10px] bg-surface-sunken hairline border-border-hairline">
            {ORDER_OPTIONS.map((option) => {
              const selected = orderBy === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="menuitemradio"
                  aria-checked={selected}
                  onClick={() => onOrderPick(option.value)}
                  className={`h-7 px-2 rounded-[7px] flex items-center justify-center gap-1.5 text-meta transition-colors duration-100 cursor-pointer ${
                    selected
                      ? 'bg-surface text-text-primary font-medium shadow-lift hairline border-border-hairline'
                      : 'text-text-secondary hover:text-text-primary'
                  }`}
                >
                  <span className={`shrink-0 flex ${selected ? 'text-text-link' : 'text-text-tertiary'}`}>
                    {option.icon}
                  </span>
                  <span className="truncate">{option.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="mt-3 pt-3 border-t border-border-hairline">
        <div className="mb-1.5 text-micro font-medium text-text-tertiary">筛选会话</div>
        <div className="grid grid-cols-3 gap-1 p-1 rounded-[10px] bg-surface-sunken hairline border-border-hairline">
          {ARCHIVE_OPTIONS.map((option) => {
            const selected = archivedFilter === option.value;
            return (
              <button
                key={option.value}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                aria-label={option.label}
                title={option.label}
                onClick={() => onArchivedPick(option.value)}
                className={`h-7 px-1.5 rounded-[7px] flex items-center justify-center text-meta transition-colors duration-100 cursor-pointer ${
                  selected
                    ? 'bg-surface text-text-primary font-medium shadow-lift hairline border-border-hairline'
                    : 'text-text-secondary hover:text-text-primary'
                }`}
              >
                <span className="truncate">{option.short}</span>
              </button>
            );
          })}
        </div>
      </div>
    </Dropdown>
  );
};
