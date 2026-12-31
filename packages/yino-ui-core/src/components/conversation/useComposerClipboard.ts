import React from 'react';
import { isDesktopHost } from '../../backend';
import { isLargeText } from '../../conversation/textExport';
import type { AttachmentRef } from '../../conversation/transcript';
import * as ipc from '../../ipc';
import type { CaretRange } from './useComposerEditing';

export interface ComposerClipboardCandidate {
  kind: 'text' | 'image';
  fingerprint: string;
  preview: string;
  fullText?: string;
  width?: number | null;
  height?: number | null;
  thumbnailDataUrl?: string | null;
}

const dismissedFingerprints = new Set<string>();
const MOBILE_FOCUS_THROTTLE_MS = 3000;
const AUTO_DISMISS_MS = 5_000;

export interface UseComposerClipboardOptions {
  enabled: boolean;
  sessionKey: string | null;
  currentText: string;
  preparePaste?: (pasted: string, range: CaretRange) => { text: string; caret: number } | null;
  onStageLargeText: (text: string) => void;
  onCommitText: (nextText: string, nextCaret: number) => void;
  onStageImageAttachment: (attachment: AttachmentRef) => void;
  onNotify: (text: string, tone?: 'info' | 'danger') => void;
}

/**
 * 聚焦输入坞时按需感知剪贴板内容（零后台轮询、不自动上传）。
 *
 * - 桌面端调用 `clipboardInspectSummary`，支持文本与图片；
 * - 移动端调用 `clipboardReadText`，带短节流与指纹去重，避免重复弹出系统提示。
 */
export function useComposerClipboard({
  enabled,
  sessionKey,
  currentText,
  preparePaste,
  onStageLargeText,
  onCommitText,
  onStageImageAttachment,
  onNotify,
}: UseComposerClipboardOptions) {
  const desktop = isDesktopHost();
  const [candidate, setCandidate] = React.useState<ComposerClipboardCandidate | null>(null);
  const [busy, setBusy] = React.useState(false);
  const lastMobileReadAtRef = React.useRef(0);
  const currentTextRef = React.useRef(currentText);
  currentTextRef.current = currentText;

  React.useEffect(() => {
    setCandidate(null);
  }, [sessionKey]);

  // 呈现 5 秒后自动收起并标记已忽略，避免同一份剪贴板内容再次聚焦时反复弹出。
  const candidateFingerprint = candidate?.fingerprint ?? null;
  React.useEffect(() => {
    if (candidateFingerprint === null || busy) return undefined;
    const timer = window.setTimeout(() => {
      setCandidate((current) => {
        if (current !== null && current.fingerprint === candidateFingerprint) {
          dismissedFingerprints.add(candidateFingerprint);
          return null;
        }
        return current;
      });
    }, AUTO_DISMISS_MS);
    return () => window.clearTimeout(timer);
  }, [candidateFingerprint, busy]);

  const inspectOnFocus = React.useCallback(async () => {
    if (!enabled) return;
    if (!desktop) {
      const now = Date.now();
      if (now - lastMobileReadAtRef.current < MOBILE_FOCUS_THROTTLE_MS) return;
      lastMobileReadAtRef.current = now;
    }
    try {
      const summary = await ipc.clipboardInspectSummary();
      if (summary.kind === 'empty') {
        setCandidate(null);
        return;
      }
      const fp = summary.fingerprint || `${summary.kind}:${summary.preview}`;
      if (dismissedFingerprints.has(fp)) {
        setCandidate(null);
        return;
      }
      if (summary.kind === 'image') {
        setCandidate({
          kind: 'image',
          fingerprint: fp,
          preview:
            summary.width && summary.height
              ? `图片 ${summary.width}×${summary.height}`
              : '剪贴板图片',
          width: summary.width,
          height: summary.height,
          thumbnailDataUrl: summary.thumbnailDataUrl ?? null,
        });
        return;
      }
      const preview = summary.preview.replace(/\s+/g, ' ').trim();
      const sampleText = summary.sample ?? '';
      const coversFullText =
        sampleText.length > 0 && summary.charCount > 0 && sampleText.length >= summary.charCount;
      const compareText = (coversFullText ? sampleText : preview).replace(/\s+/g, ' ').trim();
      if (
        compareText.length > 0 &&
        compareText === currentTextRef.current.replace(/\s+/g, ' ').trim()
      ) {
        setCandidate(null);
        return;
      }
      setCandidate({
        kind: 'text',
        fingerprint: fp,
        preview,
        fullText: coversFullText ? sampleText : undefined,
      });
    } catch {
      // 无权限或读取失败时静默保持无提示，不干扰正常输入。
    }
  }, [desktop, enabled]);

  const dismiss = React.useCallback(() => {
    setCandidate((current) => {
      if (current !== null) dismissedFingerprints.add(current.fingerprint);
      return null;
    });
  }, []);

  const clear = React.useCallback(() => setCandidate(null), []);

  const applyToComposer = React.useCallback(async () => {
    if (!candidate || busy) return;
    setBusy(true);
    try {
      if (candidate.kind === 'image') {
        const staged = await ipc.clipboardStageImage();
        onStageImageAttachment({
          name: staged.name,
          path: staged.path,
          image: true,
          bytes: staged.size ?? 0,
        });
        dismissedFingerprints.add(candidate.fingerprint);
        setCandidate(null);
        return;
      }
      let fullText = candidate.fullText ?? '';
      if (fullText.length === 0) {
        fullText = (await ipc.clipboardReadText()).trim();
      }
      if (fullText.length > 0) {
        if (isLargeText(fullText)) {
          onStageLargeText(fullText);
        } else {
          const base = currentTextRef.current;
          const projected = preparePaste?.(fullText, { start: base.length, end: base.length });
          if (projected !== null && projected !== undefined) {
            onCommitText(projected.text, projected.caret);
          } else {
            const next = base.length > 0 ? `${base}${base.endsWith('\n') ? '' : '\n'}${fullText}` : fullText;
            onCommitText(next, next.length);
          }
        }
      }
      dismissedFingerprints.add(candidate.fingerprint);
      setCandidate(null);
    } catch {
      onNotify(candidate.kind === 'image' ? '暂存剪贴板图片失败' : '读取剪贴板失败', 'danger');
    } finally {
      setBusy(false);
    }
  }, [busy, candidate, desktop, onCommitText, onNotify, onStageImageAttachment, onStageLargeText, preparePaste]);

  return { candidate, busy, inspectOnFocus, applyToComposer, dismiss, clear };
}
