import React, { useState } from 'react';
import { Dropdown, MenuItem, MenuSeparator } from '@axon/ui-core/components/ui/overlays';
import { StateDot } from '@axon/ui-core/components/ui/surfaces';
import { CheckIcon, ChevronDownIcon, PlusIcon } from '@axon/ui-core/icons';
import * as ipc from '@axon/ui-core/ipc';
import type { SessionItem, WorkspaceItem } from '@axon/ui-core/types';

/*
 * 悬浮球小窗顶部会话切换条：
 * - 单行下拉菜单实时列出跨工作区会话（运行中与待确认置顶），支持随时切换对话；
 * - 支持一键「跟随主窗会话」或「新建对话」。
 */

export interface SelectedOrbSession {
  workspaceId: string;
  workspaceName: string;
  workspacePath: string | null;
  sessionId: string;
  title: string;
  destination: string;
}

export interface CompanionSessionBarProps {
  mode: 'follow-main' | 'session' | 'new';
  label: string;
  working: boolean;
  gatewayAvailable: boolean;
  activeSessionId: string;
  onFollowMain: () => void;
  onSelectSession: (target: SelectedOrbSession) => void;
  onNewChat: () => void;
}

interface SessionOption {
  workspace: WorkspaceItem;
  session: SessionItem;
}

export const CompanionSessionBar: React.FC<CompanionSessionBarProps> = ({
  mode,
  label,
  working,
  gatewayAvailable,
  activeSessionId,
  onFollowMain,
  onSelectSession,
  onNewChat,
}) => {
  const [options, setOptions] = useState<SessionOption[]>([]);
  const [loading, setLoading] = useState(false);

  const loadSessions = async (): Promise<void> => {
    setLoading(true);
    try {
      const workspaces = await ipc.fetchWorkspaces();
      const collected: SessionOption[] = [];
      for (const workspace of workspaces) {
        for (const session of workspace.sessions) {
          if (session.archived || session.draft) continue;
          collected.push({ workspace, session });
        }
      }
      collected.sort((a, b) => {
        const aPri = a.session.running ? 2 : (a.session.pending_question_count ?? 0) > 0 ? 1 : 0;
        const bPri = b.session.running ? 2 : (b.session.pending_question_count ?? 0) > 0 ? 1 : 0;
        return bPri - aPri;
      });
      setOptions(collected.slice(0, 14));
    } catch {
      // 拉取失败保持既有列表。
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex items-center justify-between gap-2">
      <Dropdown
        className="min-w-0 flex-1"
        align="start"
        placement="below"
        closeOnSelect
        menuClassName="min-w-[260px] max-w-[340px] max-h-[260px] overflow-y-auto"
        trigger={({ open, toggle }) => (
          <button
            type="button"
            onClick={() => {
              if (!open) void loadSessions();
              toggle();
            }}
            className="max-w-full h-6 px-2 rounded-sm bg-surface-sunken hairline border-border-hairline hover:bg-hover inline-flex items-center gap-1.5 text-micro font-medium text-text-primary transition-colors duration-100"
          >
            {working ? (
              <StateDot state="ongoing" tone="accent" />
            ) : (
              <span
                aria-hidden="true"
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  gatewayAvailable ? 'bg-ok' : 'bg-danger'
                }`}
              />
            )}
            <span className="truncate">{label}</span>
            <ChevronDownIcon
              size={11}
              className={`shrink-0 text-text-tertiary transition-transform duration-150 ${
                open ? 'rotate-180' : ''
              }`}
            />
          </button>
        )}
      >
        <MenuItem icon={<PlusIcon size={12} />} onSelect={onNewChat}>
          新建对话
        </MenuItem>
        <MenuItem
          icon={mode === 'follow-main' ? <CheckIcon size={12} /> : undefined}
          onSelect={onFollowMain}
        >
          跟随主窗会话
        </MenuItem>
        <MenuSeparator />
        {loading && options.length === 0 ? (
          <div className="px-2.5 py-2 text-micro text-text-tertiary">正在读取会话…</div>
        ) : options.length === 0 ? (
          <div className="px-2.5 py-2 text-micro text-text-tertiary">暂无可选会话</div>
        ) : (
          options.map(({ workspace, session }) => {
            const selected = mode === 'session' && session.id === activeSessionId;
            return (
              <MenuItem
                key={session.id}
                icon={
                  session.running ? (
                    <StateDot state="ongoing" tone="accent" />
                  ) : (session.pending_question_count ?? 0) > 0 ? (
                    <StateDot state="warning" />
                  ) : selected ? (
                    <CheckIcon size={12} />
                  ) : undefined
                }
                hint={workspace.name}
                onSelect={() =>
                  onSelectSession({
                    workspaceId: workspace.id,
                    workspaceName: workspace.name,
                    workspacePath: workspace.path ?? null,
                    sessionId: session.id,
                    title: session.title || workspace.name,
                    destination: session.destination,
                  })
                }
              >
                <span className="truncate">{session.title || '未命名会话'}</span>
              </MenuItem>
            );
          })
        )}
      </Dropdown>

      <button
        type="button"
        onClick={onNewChat}
        className="shrink-0 h-6 px-2 rounded-sm bg-surface-sunken hairline border-border-hairline text-micro text-text-secondary hover:text-text-primary hover:bg-hover inline-flex items-center gap-1 transition-colors duration-100"
      >
        <PlusIcon size={11} />
        <span>新对话</span>
      </button>
    </div>
  );
};
