import React from 'react';
import { classifyFileIntents } from '@yino/ui-core/companionIntents';
import type { StagedIslandFile } from './IslandDrawer';

/*
 * 智能拖放/暂存文件意图托盘：
 * 根据已暂存的文件后缀自动呈现 3 枚直达意图动作芯片。
 */

export interface DropIntentShelfProps {
  files: readonly StagedIslandFile[];
  disabled?: boolean;
  onTriggerIntent: (prompt: string) => void;
}

export const DropIntentShelf: React.FC<DropIntentShelfProps> = ({
  files,
  disabled = false,
  onTriggerIntent,
}) => {
  if (files.length === 0) return null;
  const intents = classifyFileIntents(files.map((item) => item.name));
  if (intents.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-micro text-text-tertiary">快捷意图：</span>
      {intents.map((intent) => (
        <button
          key={intent.id}
          type="button"
          disabled={disabled}
          onClick={() => onTriggerIntent(intent.prompt)}
          className="h-6 px-2 rounded-sm bg-surface-sunken hairline border-border-hairline text-micro text-text-secondary hover:text-text-primary hover:bg-hover transition-colors duration-100 disabled:opacity-50"
        >
          {intent.label}
        </button>
      ))}
    </div>
  );
};
