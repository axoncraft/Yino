import React from 'react';
import { isDesktopHost } from '../../backend';
import {
  buildPromptForIntentId,
  classifyFileIntents,
  classifyTextIntents,
  type CompanionIntentAction,
} from '../../companionIntents';
import type { AttachmentRef } from '../../conversation/transcript';
import { CloseIcon, ImageIcon } from '../../icons';
import { ClipboardIcon } from '../../companionIcons';
import * as ipc from '../../ipc';
import type { ClipboardSummary } from '../../ipcClipboard';
import { Button } from '../ui/controls';

/*
 * 首屏剪贴板感知条（桌面端与移动端共享）。
 *
 * - 桌面端：首屏可见且窗口获焦时按需检查本地剪贴板摘要（零后台轮询、不自动上传）；
 *   识别到文本（使用保留换行的 sample 分类）或图片时呈现实用快捷意图按钮；
 *   点击文本意图读取完整文本并经 buildPromptForIntentId 构造提示词，绝不截断。
 * - 移动端：不自动读取剪贴板（规避系统粘贴提醒弹窗），提供「感知剪贴板内容」按钮，
 *   点击后按需读取文本并原地展开意图芯片。
 */

const dismissedHeroFingerprints = new Set<string>();

export interface HeroClipboardBarProps {
  interactive: boolean;
  busy: boolean;
  onApplyPrompt?: (prompt: string, attachments?: AttachmentRef[]) => void;
  extraAction?: React.ReactNode;
}

export const HeroClipboardBar: React.FC<HeroClipboardBarProps> = ({
  interactive,
  busy,
  onApplyPrompt,
  extraAction,
}) => {
  const desktop = isDesktopHost();
  const [summary, setSummary] = React.useState<ClipboardSummary | null>(null);
  const [mobileText, setMobileText] = React.useState<string | null>(null);
  const [hint, setHint] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);

  const clearHintSoon = React.useCallback((message: string) => {
    setHint(message);
    window.setTimeout(() => {
      setHint((prev) => (prev === message ? null : prev));
    }, 2_600);
  }, []);

  const inspectDesktop = React.useCallback(async (manual: boolean) => {
    if (!desktop) return;
    if (manual) setLoading(true);
    try {
      const next = await ipc.clipboardInspectSummary();
      if (next.kind === 'empty') {
        setSummary(null);
        if (manual) clearHintSoon('剪贴板暂无可用内容');
        return;
      }
      if (!manual && next.fingerprint && dismissedHeroFingerprints.has(next.fingerprint)) {
        setSummary(null);
        return;
      }
      if (manual && next.fingerprint) {
        dismissedHeroFingerprints.delete(next.fingerprint);
      }
      setSummary(next);
    } catch {
      if (manual) clearHintSoon('无法读取剪贴板');
    } finally {
      if (manual) setLoading(false);
    }
  }, [clearHintSoon, desktop]);

  React.useEffect(() => {
    if (!desktop || !interactive) return undefined;
    void inspectDesktop(false);
    const onFocus = (): void => {
      void inspectDesktop(false);
    };
    const onVisibility = (): void => {
      if (!document.hidden) void inspectDesktop(false);
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [desktop, inspectDesktop, interactive]);

  const handleMobileSense = React.useCallback(async () => {
    setLoading(true);
    try {
      const text = (await ipc.clipboardReadText()).trim();
      if (text.length === 0) {
        setMobileText(null);
        clearHintSoon('剪贴板暂无文本内容');
        return;
      }
      setMobileText(text);
    } catch {
      clearHintSoon('无法读取剪贴板');
    } finally {
      setLoading(false);
    }
  }, [clearHintSoon]);

  if (!onApplyPrompt && !extraAction) return null;

  const actions: CompanionIntentAction[] = (() => {
    if (desktop) {
      if (!summary) return [];
      if (summary.kind === 'image') return classifyFileIntents(['clipboard.png']);
      if (summary.kind === 'text') {
        return classifyTextIntents(summary.sample && summary.sample.length > 0 ? summary.sample : summary.preview);
      }
      return [];
    }
    return mobileText ? classifyTextIntents(mobileText) : [];
  })();

  const handlePickAction = async (action: CompanionIntentAction): Promise<void> => {
    if (!onApplyPrompt || busy) return;
    if (desktop && summary?.kind === 'image') {
      setLoading(true);
      try {
        const staged = await ipc.clipboardStageImage();
        if (summary.fingerprint) dismissedHeroFingerprints.add(summary.fingerprint);
        setSummary(null);
        onApplyPrompt(action.prompt, [
          { name: staged.name, path: staged.path, image: true, bytes: staged.size ?? 0 },
        ]);
      } catch {
        clearHintSoon('暂存剪贴板图片失败');
      } finally {
        setLoading(false);
      }
      return;
    }

    let fullText = mobileText ?? '';
    if (desktop) {
      try {
        fullText = (await ipc.clipboardReadText()).trim();
      } catch {
        fullText = summary?.sample ?? summary?.preview ?? '';
      }
      if (fullText.length === 0) {
        fullText = summary?.sample ?? summary?.preview ?? '';
      }
      if (summary?.fingerprint) dismissedHeroFingerprints.add(summary.fingerprint);
      setSummary(null);
    } else {
      setMobileText(null);
    }
    onApplyPrompt(buildPromptForIntentId(action.id, fullText));
  };

  const handleDismiss = (): void => {
    if (desktop) {
      if (summary?.fingerprint) dismissedHeroFingerprints.add(summary.fingerprint);
      setSummary(null);
    } else {
      setMobileText(null);
    }
  };

  const activePreview = desktop
    ? summary?.preview ?? ''
    : mobileText
      ? mobileText.replace(/\s+/g, ' ').slice(0, 72)
      : '';

  const pointerClass = interactive ? 'pointer-events-auto' : 'pointer-events-none';

  if (actions.length > 0 && onApplyPrompt) {
    return (
      <div className={`${pointerClass} flex flex-col items-center gap-2 pt-1`}>
        <div className="inline-flex max-w-full items-center justify-center gap-1.5 text-micro text-text-tertiary">
          {desktop && summary?.kind === 'image' ? (
            <ImageIcon size={12} className="shrink-0" />
          ) : (
            <ClipboardIcon size={12} className="shrink-0" />
          )}
          <span className="truncate max-w-[240px] sm:max-w-[340px]">
            {activePreview ? `剪贴板 · ${activePreview}` : '已识别剪贴板内容'}
          </span>
          <button
            type="button"
            aria-label="忽略此条剪贴板内容"
            onClick={handleDismiss}
            className="yino-touch-target shrink-0 inline-flex items-center justify-center rounded-full p-1 text-text-tertiary hover:text-text-primary hover:bg-hover transition-colors"
          >
            <CloseIcon size={11} />
          </button>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          {actions.slice(0, 3).map((action) => (
            <Button
              key={action.id}
              variant="outline"
              size="sm"
              className="yino-touch-target"
              disabled={busy || loading}
              onClick={() => void handlePickAction(action)}
            >
              {action.label}
            </Button>
          ))}
          {extraAction}
        </div>
        {hint && <span className="text-2xs text-text-tertiary">{hint}</span>}
      </div>
    );
  }

  return (
    <div className={`${pointerClass} flex flex-col items-center gap-1.5 pt-1`}>
      <div className="flex flex-wrap items-center justify-center gap-2">
        {onApplyPrompt && (
          <Button
            variant="outline"
            size="sm"
            className="yino-touch-target"
            disabled={busy || loading}
            onClick={() => void (desktop ? inspectDesktop(true) : handleMobileSense())}
          >
            <ClipboardIcon size={13} className="text-text-secondary" />
            {loading ? '正在感知…' : '感知剪贴板内容'}
          </Button>
        )}
        {extraAction}
      </div>
      {hint && <span className="text-2xs text-text-tertiary">{hint}</span>}
    </div>
  );
};
