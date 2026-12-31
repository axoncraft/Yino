/*
 * 侧栏底栏：连接入口一行，设置行与「新版本」入口一行。
 *
 * 从 `Sidebar` 按职责拆出：底栏讲的是「这台机器此刻挂着什么、连的是哪份档案」，
 * 与会话列表的生命周期无关，因此它自己是一个组件，`Sidebar` 只把读数递进来。
 *
 * 连接胶囊自占一行：设置行右端已被「新版本」入口占用，挤进同一行会把两个入口压成
 * 一条，而胶囊是恒常驻的档案入口，不该跟着更新检测的结论出现或消失。
 */

import React from 'react';
import { SettingsIcon } from '@yino/ui-core/icons';
import type { McpHeaderReading } from '@yino/ui-core/conversation/mcpReading';
import { ConnectionCapsule } from './ConnectionCapsule';
import { UpdateHint } from './UpdateHint';

interface SidebarFooterProps {
  /** MCP 运行态读数；由外壳持有唯一一份，这里只负责呈现。 */
  mcpReading: McpHeaderReading | null;
  /** 已安装技能条数；清单未就绪时为空。 */
  skillCount: number | null;
  /** 打开设置弹窗。 */
  onOpenSettings: () => void;
  /** 打开设置 › 连接。 */
  onOpenConnection: () => void;
}

export const SidebarFooter: React.FC<SidebarFooterProps> = ({
  mcpReading,
  skillCount,
  onOpenSettings,
  onOpenConnection,
}) => (
  <div className="shrink-0 px-2.5 py-2.5 space-y-2 hairline-t border-border-hairline">
    <UpdateHint />
    <div className="flex items-center gap-1 rounded-[10px] bg-surface hairline border-border shadow-card p-1">
      <div className="flex-1 min-w-0">
        <ConnectionCapsule
          onManage={onOpenConnection}
          mcpReading={mcpReading}
          skillCount={skillCount}
        />
      </div>
      <span aria-hidden="true" className="shrink-0 w-hairline h-5 bg-border-hairline" />
      <button
        type="button"
        onClick={onOpenSettings}
        aria-label="设置"
        title="设置"
        className="shrink-0 w-8 h-8 rounded-[8px] flex items-center justify-center text-text-secondary hover:bg-hover hover:text-text-primary active:bg-active transition-colors duration-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus"
      >
        <SettingsIcon size={15} />
      </button>
    </div>
  </div>
);
