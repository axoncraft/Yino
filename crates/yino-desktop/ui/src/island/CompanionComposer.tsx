import React, { useEffect, useRef, useState } from 'react';
import { ArrowUpIcon, CloseIcon, FileIcon, PlusIcon, StopIcon } from '@yino/ui-core/icons';
import { ScreenCaptureIcon } from '@yino/ui-core/icons';
import { ORB_SNIP_SHORTCUT_TOKENS, formatShortcutLabel } from '@yino/ui-core/platformShortcuts';
import { IconButton } from '@yino/ui-core/components/ui/controls';
import { ComposerCandidateLayer } from '@yino/ui-core/components/conversation/ComposerCandidateLayer';
import { ComposerPicker } from '@yino/ui-core/components/conversation/ComposerPicker';
import { ComposerWorkingLine } from '@yino/ui-core/components/conversation/ComposerStatus';
import { useSlashCompletion } from '@yino/ui-core/components/conversation/useSlashCompletion';
import { useReferenceCompletion } from '@yino/ui-core/components/conversation/useReferenceCompletion';
import { resolveConfig } from '@yino/ui-core/conversation/viewConfig';
import * as ipc from '@yino/ui-core/ipc';
import type { StagedIslandFile } from './IslandDrawer';
import { DropIntentShelf } from './DropIntentShelf';

/*
 * 独立悬浮球双层同心倒角输入坞：
 * - 上方挂载与主窗同源的 `ComposerWorkingLine`；
 * - 主按钮在「运行中且输入为空」时原地切为停止键，与主窗完全一致；
 * - 模型与推理等级同步主窗当前运行/生效值，修改后即时持久化。
 */

const TEXTAREA_MAX_HEIGHT_PX = 84;
const FOCUS_RING = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus';

/** 模块级配置缓存（10s TTL），先用缓存秒开再后台静默刷新。 */
const COMPOSER_CONFIG_TTL_MS = 10_000;
let cachedComposerConfig: {
  models: string[];
  defaultModel: string;
  defaultEffort: string;
  fetchedAt: number;
} | null = null;

function isImeEnter(event: React.KeyboardEvent<HTMLElement>): boolean {
  return event.nativeEvent.isComposing || event.keyCode === 229;
}

/** 独立 1Hz 叶子计时组件，避免工作状态计时每秒触发整棵微对话重渲染。 */
const IslandWorkingCell: React.FC<{
  primary: string;
  startedAtMs: number | null;
  canInterrupt: boolean;
}> = ({ primary, startedAtMs, canInterrupt }) => {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [startedAtMs]);

  const elapsedMs =
    typeof startedAtMs === 'number' && startedAtMs > 0 ? Math.max(0, nowMs - startedAtMs) : null;

  return (
    <ComposerWorkingLine
      compact
      primary={primary}
      elapsedMs={elapsedMs}
      queued={0}
      interruptible={canInterrupt}
      interruptHint={canInterrupt ? '按 Esc 中断' : null}
    />
  );
};

export interface CompanionComposerSubmitOptions {
  model?: string | null;
  reasoningEffort?: string | null;
  extraAttachments?: readonly string[];
}

export interface CompanionComposerProps {
  enabled: boolean;
  submitting: boolean;
  dragActive: boolean;
  workspacePath: string | null;
  stagedFiles: readonly StagedIslandFile[];
  autoFocus: boolean;
  working?: boolean;
  workingPrimary?: string | null;
  workingStartedAtMs?: number | null;
  canInterrupt?: boolean;
  interrupting?: boolean;
  onInterruptTurn?: () => void;
  draft?: string;
  onDraftChange?: (value: string) => void;
  selectedModel?: string | null;
  onModelChange?: (value: string | null) => void;
  selectedEffort?: string | null;
  onEffortChange?: (value: string | null) => void;
  syncedModel?: string | null;
  syncedEffort?: string | null;
  persistedModel?: string | null;
  persistedEffort?: string | null;
  onDraftPresenceChange: (hasDraft: boolean) => void;
  onPickFiles: () => void;
  onCaptureScreen?: () => void;
  onPasteFiles: (files: FileList) => void;
  onRemoveFile: (path: string) => void;
  onSubmitPrompt: (text: string, options?: CompanionComposerSubmitOptions) => Promise<boolean>;
}

export const CompanionComposer: React.FC<CompanionComposerProps> = ({
  enabled,
  submitting,
  dragActive,
  workspacePath,
  stagedFiles,
  autoFocus,
  working = false,
  workingPrimary = null,
  workingStartedAtMs = null,
  canInterrupt = false,
  interrupting = false,
  onInterruptTurn,
  draft: controlledDraft,
  onDraftChange,
  selectedModel: controlledModel,
  onModelChange,
  selectedEffort: controlledEffort,
  onEffortChange,
  syncedModel = null,
  syncedEffort = null,
  persistedModel = null,
  persistedEffort = null,
  onDraftPresenceChange,
  onPickFiles,
  onCaptureScreen,
  onPasteFiles,
  onRemoveFile,
  onSubmitPrompt,
}) => {
  const [innerDraft, setInnerDraft] = useState('');
  const [caret, setCaret] = useState(0);
  const [modelOptions, setModelOptions] = useState<string[]>(() => cachedComposerConfig?.models ?? []);
  const [defaultModel, setDefaultModel] = useState<string>(() => cachedComposerConfig?.defaultModel ?? '');
  const [defaultEffort, setDefaultEffort] = useState<string>(() => cachedComposerConfig?.defaultEffort ?? '');
  const [innerModel, setInnerModel] = useState<string | null>(null);
  const [innerEffort, setInnerEffort] = useState<string | null>(null);

  const draft = controlledDraft ?? innerDraft;
  const setDraft = (next: string): void => {
    if (onDraftChange) onDraftChange(next);
    else setInnerDraft(next);
  };
  const selectedModel = controlledModel !== undefined ? controlledModel : innerModel;
  const setSelectedModel = (next: string | null): void => {
    if (onModelChange) onModelChange(next);
    else setInnerModel(next);
  };
  const selectedEffort = controlledEffort !== undefined ? controlledEffort : innerEffort;
  const setSelectedEffort = (next: string | null): void => {
    if (onEffortChange) onEffortChange(next);
    else setInnerEffort(next);
  };

  const effectiveModel = selectedModel ?? syncedModel ?? persistedModel ?? defaultModel;
  const effectiveEffort = selectedEffort ?? syncedEffort ?? persistedEffort ?? (defaultEffort || 'medium');

  const cardRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const composingRef = useRef(false);

  const slash = useSlashCompletion({ text: draft, caret });
  const references = useReferenceCompletion({
    text: draft,
    caret,
    workspaceRoot: workspacePath,
  });

  useEffect(() => {
    if (cachedComposerConfig !== null && Date.now() - cachedComposerConfig.fetchedAt < COMPOSER_CONFIG_TTL_MS) {
      return undefined;
    }
    let cancelled = false;
    void ipc
      .readConfig()
      .then((cfg) => {
        if (cancelled) return;
        const resolved = resolveConfig(cfg);
        if (resolved === null) return;
        const prev = cachedComposerConfig;
        const changed =
          prev === null ||
          prev.defaultModel !== resolved.model ||
          prev.defaultEffort !== resolved.reasoningEffort ||
          prev.models.join('\n') !== resolved.models.join('\n');
        cachedComposerConfig = {
          models: resolved.models,
          defaultModel: resolved.model,
          defaultEffort: resolved.reasoningEffort,
          fetchedAt: Date.now(),
        };
        if (changed) {
          setModelOptions(resolved.models);
          setDefaultModel(resolved.model);
          setDefaultEffort(resolved.reasoningEffort);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const syncTextareaHeight = (): void => {
    const el = textareaRef.current;
    if (el === null || composingRef.current) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(TEXTAREA_MAX_HEIGHT_PX, Math.max(36, el.scrollHeight))}px`;
  };

  const hasContent = draft.trim().length > 0 || stagedFiles.length > 0;
  const showStop = working && canInterrupt && !hasContent && Boolean(onInterruptTurn);

  useEffect(() => {
    onDraftPresenceChange(hasContent);
  }, [hasContent, onDraftPresenceChange]);

  useEffect(() => {
    syncTextareaHeight();
  }, [draft]);

  useEffect(() => {
    if (!autoFocus) return undefined;
    const id = window.setTimeout(() => {
      textareaRef.current?.focus();
    }, 30);
    return () => window.clearTimeout(id);
  }, [autoFocus]);

  const sendDraft = async (): Promise<void> => {
    if (submitting || !enabled) return;
    const trimmed = draft.trim();
    if (trimmed.length === 0 && stagedFiles.length === 0) return;
    const ok = await onSubmitPrompt(trimmed, {
      model: effectiveModel || null,
      reasoningEffort: effectiveEffort || null,
    });
    if (ok) {
      setDraft('');
      setCaret(0);
      slash.reset();
    }
  };

  const acceptSlash = (index: number): void => {
    const next = slash.accept(index, draft);
    if (next === null) return;
    setDraft(next.text);
    setCaret(next.caret);
    window.requestAnimationFrame(() => {
      textareaRef.current?.setSelectionRange(next.caret, next.caret);
      textareaRef.current?.focus();
    });
  };

  const acceptReference = (index: number): void => {
    const next = references.accept(index, draft);
    if (next === null) return;
    setDraft(next.text);
    setCaret(next.caret);
    window.requestAnimationFrame(() => {
      textareaRef.current?.setSelectionRange(next.caret, next.caret);
      textareaRef.current?.focus();
    });
  };

  return (
    <div className="space-y-1.5 relative">
      {working && (
        <IslandWorkingCell
          primary={workingPrimary || '正在处理…'}
          startedAtMs={workingStartedAtMs}
          canInterrupt={canInterrupt}
        />
      )}

      {stagedFiles.length > 0 && (
        <div className="space-y-1.5">
          <div className="flex flex-wrap gap-1.5">
            {stagedFiles.map((file) => (
              <span
                key={file.path}
                className="inline-flex max-w-full items-center gap-1 rounded-sm bg-surface hairline border-border-input px-2 py-0.5 text-micro text-text-primary"
              >
                <FileIcon size={11} className="shrink-0 text-text-tertiary" />
                <span className="truncate max-w-[140px]">{file.name}</span>
                <button
                  type="button"
                  aria-label={`移除 ${file.name}`}
                  onClick={() => onRemoveFile(file.path)}
                  className={`rounded text-text-tertiary hover:text-text-primary ${FOCUS_RING}`}
                >
                  <CloseIcon size={11} />
                </button>
              </span>
            ))}
          </div>
          <DropIntentShelf
            files={stagedFiles}
            disabled={submitting || !enabled}
            onTriggerIntent={(prompt) => {
              void onSubmitPrompt(prompt, {
                model: effectiveModel || null,
                reasoningEffort: effectiveEffort || null,
              });
            }}
          />
        </div>
      )}

      <ComposerCandidateLayer
        anchor={cardRef.current}
        slashListId="island-slash-candidates"
        referenceListId="island-ref-candidates"
        slash={slash}
        references={references}
        onAcceptSlash={acceptSlash}
        onAcceptReference={acceptReference}
      />

      {/* 双层同心倒角输入坞 */}
      <div
        ref={cardRef}
        className="rounded-[16px] bg-surface-sunken p-1 hairline border-border-hairline"
      >
        <div className="rounded-[12px] bg-surface hairline border-border-input focus-within:border-border-strong px-2 py-1.5 space-y-1">
          <textarea
            ref={textareaRef}
            rows={2}
            data-allow-native-menu
            value={draft}
            disabled={submitting || !enabled}
            placeholder={dragActive ? '松开以添加文件附件…' : '说点什么，输入 / 用技能，或拖入文件…'}
            onCompositionStart={() => {
              composingRef.current = true;
            }}
            onCompositionEnd={(event) => {
              composingRef.current = false;
              setCaret(event.currentTarget.selectionStart ?? draft.length);
              syncTextareaHeight();
            }}
            onChange={(event) => {
              setDraft(event.target.value);
              setCaret(event.currentTarget.selectionStart ?? event.target.value.length);
            }}
            onClick={(event) => setCaret(event.currentTarget.selectionStart ?? draft.length)}
            onKeyUp={(event) => setCaret(event.currentTarget.selectionStart ?? draft.length)}
            onPaste={(event) => {
              if (event.clipboardData.files.length > 0) {
                event.preventDefault();
                onPasteFiles(event.clipboardData.files);
              }
            }}
            onKeyDown={(event) => {
              if (slash.open) {
                if (event.key === 'ArrowDown') {
                  event.preventDefault();
                  slash.setIndex((slash.index + 1) % slash.options.length);
                  return;
                }
                if (event.key === 'ArrowUp') {
                  event.preventDefault();
                  slash.setIndex((slash.index - 1 + slash.options.length) % slash.options.length);
                  return;
                }
                if ((event.key === 'Enter' || event.key === 'Tab') && !isImeEnter(event)) {
                  event.preventDefault();
                  acceptSlash(slash.index);
                  return;
                }
                if (event.key === 'Escape') {
                  event.preventDefault();
                  event.stopPropagation();
                  slash.dismiss();
                  return;
                }
              }
              if (references.options.length > 0) {
                if (event.key === 'ArrowDown') {
                  event.preventDefault();
                  references.setIndex((references.index + 1) % references.options.length);
                  return;
                }
                if (event.key === 'ArrowUp') {
                  event.preventDefault();
                  references.setIndex(
                    (references.index - 1 + references.options.length) % references.options.length,
                  );
                  return;
                }
                if ((event.key === 'Enter' || event.key === 'Tab') && !isImeEnter(event)) {
                  event.preventDefault();
                  acceptReference(references.index);
                  return;
                }
                if (event.key === 'Escape') {
                  event.preventDefault();
                  event.stopPropagation();
                  references.dismiss();
                  return;
                }
              }
              if (event.key === 'Enter' && !event.shiftKey && !isImeEnter(event)) {
                event.preventDefault();
                void sendDraft();
              }
            }}
            className="w-full min-w-0 max-h-[84px] resize-none bg-transparent border-none outline-none py-0.5 px-0.5 text-row text-text-primary placeholder:text-text-placeholder select-text leading-snug"
          />

          <div className="flex items-center justify-between gap-1.5">
            <div className="flex items-center gap-0.5 shrink-0">
              <IconButton
                label="添加文件附件"
                disabled={submitting || !enabled}
                onClick={onPickFiles}
                className="shrink-0"
              >
                <PlusIcon size={14} />
              </IconButton>
              {onCaptureScreen && (
                <IconButton
                  label={`区域截屏问图（${formatShortcutLabel(ORB_SNIP_SHORTCUT_TOKENS)}）`}
                  disabled={submitting || !enabled}
                  onClick={onCaptureScreen}
                  className="shrink-0"
                >
                  <ScreenCaptureIcon size={13} />
                </IconButton>
              )}
            </div>

            <div className="flex items-center gap-1 min-w-0">
              <ComposerPicker
                model={effectiveModel}
                models={modelOptions}
                effort={effectiveEffort}
                configBusy={false}
                configLocked={!enabled}
                onModelChange={(value) => {
                  setSelectedModel(value);
                  void ipc.desktopSetComposerModel(value).catch(() => undefined);
                }}
                onReasoningEffortChange={(value) => {
                  setSelectedEffort(value);
                  void ipc.desktopSetComposerReasoningEffort(value).catch(() => undefined);
                }}
              />

              <button
                type="button"
                aria-label={showStop ? '停止生成' : '发送'}
                title={showStop ? '停止生成（Esc）' : '发送'}
                disabled={showStop ? interrupting : submitting || !enabled || !hasContent}
                onClick={() => {
                  if (showStop) onInterruptTurn?.();
                  else void sendDraft();
                }}
                className={`btn-tactile w-8 h-8 rounded-full shrink-0 bg-primary text-primary-foreground shadow-btn-primary flex items-center justify-center hover:bg-primary-hover disabled:opacity-40 disabled:cursor-not-allowed ${FOCUS_RING}`}
              >
                {showStop ? <StopIcon size={16} /> : <ArrowUpIcon size={16} />}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
