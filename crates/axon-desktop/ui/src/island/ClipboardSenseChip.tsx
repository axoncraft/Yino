import React, { useEffect, useState } from 'react';
import { CloseIcon } from '@axon/ui-core/icons';
import { ClipboardIcon } from '@axon/ui-core/companionIcons';
import {
  buildPromptForIntentId,
  classifyFileIntents,
  classifyTextIntents,
  type CompanionIntentAction,
} from '@axon/ui-core/companionIntents';
import * as ipc from '@axon/ui-core/ipc';
import type { ClipboardSummary } from '@axon/ui-core/ipcClipboard';
import type { StagedIslandFile } from './IslandDrawer';

/*
 * 悬浮球剪贴板上下文雷达（默认开启，零开关，零后台轮询，绝不自动上传）。
 * 仅在抽屉打开时执行一次本地指纹检查；忽略过的指纹在本次运行内不再重复打扰。
 */

const dismissedFingerprints = new Set<string>();

/** 登记已忽略的剪贴板指纹（例如刚由区域截屏写入的截图），避免重复提示。 */
export function dismissClipboardFingerprint(fingerprint: string): void {
  if (fingerprint.length > 0) {
    dismissedFingerprints.add(fingerprint);
  }
}

export interface ClipboardSenseChipProps {
  open: boolean;
  onApplyTextIntent: (prompt: string) => void;
  onStageClipboardImage: (staged: StagedIslandFile, prompt?: string) => void;
}

export const ClipboardSenseChip: React.FC<ClipboardSenseChipProps> = ({
  open,
  onApplyTextIntent,
  onStageClipboardImage,
}) => {
  const [summary, setSummary] = useState<ClipboardSummary | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    void ipc
      .clipboardInspectSummary()
      .then((next) => {
        if (cancelled) return;
        if (next.kind === 'empty' || next.fingerprint.length === 0) {
          setSummary(null);
          return;
        }
        if (dismissedFingerprints.has(next.fingerprint)) {
          setSummary(null);
          return;
        }
        setSummary(next);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [open]);

  if (summary === null) return null;

  const actions: CompanionIntentAction[] =
    summary.kind === 'image'
      ? classifyFileIntents(['clipboard.png'])
      : classifyTextIntents(
          summary.sample && summary.sample.length > 0 ? summary.sample : summary.preview,
        );

  const dismiss = (): void => {
    dismissedFingerprints.add(summary.fingerprint);
    setSummary(null);
  };

  const handleAction = async (action: CompanionIntentAction): Promise<void> => {
    if (busy) return;
    if (summary.kind === 'text') {
      dismiss();
      try {
        const fullText = await ipc.clipboardReadText();
        onApplyTextIntent(buildPromptForIntentId(action.id, fullText));
      } catch {
        onApplyTextIntent(buildPromptForIntentId(action.id, summary.sample ?? summary.preview));
      }
      return;
    }
    setBusy(true);
    try {
      const staged = await ipc.clipboardStageImage();
      dismiss();
      onStageClipboardImage({ name: staged.name, path: staged.path }, action.prompt);
    } catch {
      dismiss();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-sm bg-surface-sunken hairline border-border-hairline px-2.5 py-2 space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5 text-micro text-text-secondary">
          <ClipboardIcon size={12} className="shrink-0 text-text-link" />
          <span className="truncate">
            {summary.kind === 'image'
              ? `检测到剪贴板图片（${summary.width ?? 0}x${summary.height ?? 0}）`
              : `剪贴板：${summary.preview}`}
          </span>
        </div>
        <button
          type="button"
          aria-label="忽略剪贴板提示"
          onClick={dismiss}
          className="rounded p-0.5 text-text-tertiary hover:text-text-primary hover:bg-hover shrink-0"
        >
          <CloseIcon size={11} />
        </button>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {actions.map((action) => (
          <button
            key={action.id}
            type="button"
            disabled={busy}
            onClick={() => void handleAction(action)}
            className="h-6 px-2 rounded-sm bg-surface hairline border-border-input text-micro text-text-primary hover:bg-hover transition-colors duration-100 disabled:opacity-50"
          >
            {action.label}
          </button>
        ))}
      </div>
    </div>
  );
};
