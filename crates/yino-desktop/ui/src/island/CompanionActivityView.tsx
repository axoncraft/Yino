import React, { useState } from 'react';
import { Button } from '@yino/ui-core/components/ui/controls';
import { StateDot } from '@yino/ui-core/components/ui/surfaces';
import { useCompanionActivities } from '@yino/ui-core/useCompanionActivities';
import * as ipc from '@yino/ui-core/ipc';
import type { SelectedOrbSession } from './CompanionSessionBar';

/*
 * 悬浮球「运行中」面板：
 * - 仅展示跨工作区正在运行的会话（已移除后台作业、子代理、目标与定时任务）；
 * - 每条支持「停止」与「进入会话」（直接在悬浮球对话页签切到该会话）。
 */

export interface CompanionActivityViewProps {
  active: boolean;
  fillHeight?: boolean;
  onEnterSession: (target: SelectedOrbSession) => void;
}

export const CompanionActivityView: React.FC<CompanionActivityViewProps> = ({
  active,
  fillHeight = false,
  onEnterSession,
}) => {
  const activities = useCompanionActivities({ active });
  const [stoppingId, setStoppingId] = useState<string | null>(null);

  const stopSession = async (sessionId: string): Promise<void> => {
    setStoppingId(sessionId);
    try {
      await ipc.conversationInterrupt(sessionId);
      void ipc.islandNotifySessionChanged(sessionId).catch(() => undefined);
      activities.refresh();
    } catch {
      // 失败保留列表以便重试。
    } finally {
      setStoppingId(null);
    }
  };

  const empty = activities.runningSessions.length === 0;

  return (
    <div
      className={`p-3 ${
        fillHeight ? 'flex-1 min-h-0' : 'max-h-[340px]'
      } overflow-y-auto scroll-visible space-y-2.5 select-text`}
    >
      <div className="flex items-center justify-between">
        <span className="text-micro font-medium text-text-secondary">正在运行的会话</span>
        <Button variant="ghost" size="sm" onClick={activities.refresh}>
          刷新
        </Button>
      </div>

      {activities.loading && empty && (
        <div className="text-meta text-text-tertiary py-3 text-center">正在读取运行中会话…</div>
      )}

      {!activities.loading && empty && (
        <div className="rounded-sm bg-surface-sunken hairline border-border-hairline px-3 py-4 text-center text-meta text-text-tertiary">
          当前没有正在运行的会话
        </div>
      )}

      {activities.runningSessions.length > 0 && (
        <div className="space-y-1.5">
          {activities.runningSessions.map(({ workspace, session }) => (
            <div
              key={session.id}
              className="rounded-sm bg-surface hairline border-border-hairline px-2.5 py-2 flex items-center justify-between gap-2"
            >
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <StateDot state="ongoing" tone="accent" />
                <div className="min-w-0">
                  <div className="truncate text-meta font-medium text-text-primary">
                    {session.title || workspace.name}
                  </div>
                  <div className="truncate text-2xs text-text-tertiary">{workspace.name}</div>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={stoppingId === session.id}
                  onClick={() => void stopSession(session.id)}
                >
                  {stoppingId === session.id ? '停止中' : '停止'}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    onEnterSession({
                      workspaceId: workspace.id,
                      workspaceName: workspace.name,
                      workspacePath: workspace.path ?? null,
                      sessionId: session.id,
                      title: session.title || workspace.name,
                      destination: session.destination,
                    })
                  }
                >
                  进入
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
