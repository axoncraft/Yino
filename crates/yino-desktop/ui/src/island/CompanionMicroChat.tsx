import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AttachmentTile } from '@yino/ui-core/components/conversation/AttachmentTile';
import { ImageLightbox } from '@yino/ui-core/components/conversation/ImageLightbox';
import { Markdown } from '@yino/ui-core/components/conversation/Markdown';
import { UserText } from '@yino/ui-core/components/conversation/UserText';
import { parseSystemUserMessage } from '@yino/ui-core/conversation/systemUserMessage';
import {
  ConversationActionsProvider,
  type ConversationActions,
} from '@yino/ui-core/components/conversation/actions';
import { Button } from '@yino/ui-core/components/ui/controls';
import {
  BellIcon,
  BrainIcon,
  CheckIcon,
  ChevronDownIcon,
  ClockIcon,
  CopyIcon,
  OpenInAppIcon,
  TerminalIcon,
} from '@yino/ui-core/icons';
import * as ipc from '@yino/ui-core/ipc';
import type { MicroChatTurn } from './microChatModel';

/*
 * 悬浮球抽屉内嵌可滚动微对话区：
 * - 仅展示用户消息（含附件）和助手回复正文，不展示工具徽章；
 * - 注入 ConversationActionsProvider，使 Markdown 内嵌图片、音视频、附件与主窗完全一致；
 * - 向上滚动查看历史时不自动贴底，并浮出「回到最底部」圆形图标按钮。
 */

const UNLOCK_DISTANCE_PX = 36;

export interface CompanionMicroChatProps {
  turns: readonly MicroChatTurn[];
  hasEarlier: boolean;
  loading: boolean;
  sessionId?: string | null;
  workspacePath?: string | null;
  sessionTitle?: string | null;
  followToken?: number;
  fillHeight?: boolean;
  onOpenMain: () => void;
}

export const CompanionMicroChat: React.FC<CompanionMicroChatProps> = ({
  turns,
  hasEarlier,
  loading,
  sessionId = null,
  workspacePath = null,
  sessionTitle = null,
  followToken = 0,
  fillHeight = false,
  onOpenMain,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const [atBottom, setAtBottom] = useState(true);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [previewingImage, setPreviewingImage] = useState<string | null>(null);

  const atBottomRef = useRef(atBottom);
  atBottomRef.current = atBottom;

  const scrollToBottom = useCallback(() => {
    const node = scrollRef.current;
    if (node === null) return;
    node.scrollTop = node.scrollHeight;
  }, []);

  useEffect(() => {
    const sentinel = sentinelRef.current;
    const root = scrollRef.current;
    if (sentinel === null || root === null || typeof IntersectionObserver !== 'function') {
      return undefined;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry !== undefined) setAtBottom(entry.isIntersecting);
      },
      { root, threshold: 0, rootMargin: `0px 0px ${UNLOCK_DISTANCE_PX}px 0px` },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [turns.length > 0]);

  useEffect(() => {
    const content = contentRef.current;
    if (content === null || typeof ResizeObserver !== 'function') return undefined;
    const ro = new ResizeObserver(() => {
      if (atBottomRef.current) scrollToBottom();
    });
    ro.observe(content);
    return () => ro.disconnect();
  }, [scrollToBottom, turns.length > 0]);

  useEffect(() => {
    setAtBottom(true);
    scrollToBottom();
  }, [followToken, scrollToBottom, sessionId]);

  useEffect(() => {
    if (atBottomRef.current) scrollToBottom();
  }, [scrollToBottom, turns]);

  useEffect(() => {
    if (copiedId === null) return undefined;
    const timer = window.setTimeout(() => setCopiedId(null), 1_500);
    return () => window.clearTimeout(timer);
  }, [copiedId]);

  useEffect(() => {
    if (savedId === null) return undefined;
    const timer = window.setTimeout(() => setSavedId(null), 2_000);
    return () => window.clearTimeout(timer);
  }, [savedId]);

  const onOpenMainRef = useRef(onOpenMain);
  onOpenMainRef.current = onOpenMain;

  const microActions = useMemo<ConversationActions>(
    () => ({
      retry: () => undefined,
      openFile: (path) => {
        if (workspacePath && workspacePath.length > 0) {
          void ipc.openWorkspaceFile(workspacePath, path).catch(() => {
            onOpenMainRef.current();
          });
          return;
        }
        onOpenMainRef.current();
      },
      openChanges: () => onOpenMainRef.current(),
      openQuestion: () => undefined,
      resolvePath: (path) => path,
      unfoldTurn: () => undefined,
      collapseTurn: () => undefined,
      workspaceRoot: workspacePath,
      sessionId: sessionId && sessionId.length > 0 ? sessionId : null,
    }),
    [sessionId, workspacePath],
  );

  if (loading && turns.length === 0) {
    return (
      <div className="rounded-sm bg-surface-sunken hairline border-border-hairline px-3 py-3 text-meta text-text-tertiary">
        正在载入最近对话…
      </div>
    );
  }

  if (turns.length === 0) {
    return null;
  }

  const handleCopy = async (turn: MicroChatTurn): Promise<void> => {
    try {
      await ipc.clipboardWriteText(turn.assistantText);
      setCopiedId(turn.interactionId);
    } catch {
      // 剪贴板不可用时静默忽略。
    }
  };

  const handleSaveMemory = async (turn: MicroChatTurn): Promise<void> => {
    const summary = turn.assistantText.replace(/\s+/g, ' ').trim().slice(0, 120);
    if (summary.length === 0) return;
    const systemEvent =
      turn.userAttachments.length === 0 ? parseSystemUserMessage(turn.userText) : null;
    try {
      await ipc.memoryWrite({
        memoryKind: 'knowledge',
        title: sessionTitle || systemEvent?.title || turn.userText.slice(0, 32) || '悬浮球快问笔记',
        summary,
        evidence: turn.assistantText.slice(0, 800),
        body: turn.assistantText,
        workspacePath: workspacePath ?? undefined,
      });
      setSavedId(turn.interactionId);
    } catch {
      // 写入失败时不伪造成功反馈。
    }
  };

  return (
    <ConversationActionsProvider value={microActions}>
      <div className={fillHeight ? 'relative flex-1 min-h-0 flex flex-col' : 'relative'}>
        <div
          ref={scrollRef}
          data-allow-native-menu
          className={`${
            fillHeight ? 'flex-1 min-h-0' : 'max-h-[260px]'
          } overflow-y-auto overflow-x-hidden scroll-visible pr-0.5 select-text`}
        >
          <div ref={contentRef} className="space-y-2.5">
            {hasEarlier && (
              <div className="flex justify-center">
                <Button variant="ghost" size="sm" onClick={onOpenMain}>
                  在主窗口查看更早历史
                </Button>
              </div>
            )}

            {turns.map((turn, index) => {
              const isLatest = index === turns.length - 1;
              const systemEvent =
                turn.userAttachments.length === 0 ? parseSystemUserMessage(turn.userText) : null;
              const hasUserBlock = turn.userText.trim().length > 0 || turn.userAttachments.length > 0;
              return (
                <div key={turn.interactionId} className="space-y-1.5">
                  {systemEvent !== null ? (
                    <div className="rounded-sm bg-surface-sunken hairline border-border-hairline px-2.5 py-1.5 flex items-center gap-1.5 text-micro text-text-secondary">
                      <span className="shrink-0 text-text-tertiary">
                        {systemEvent.kind === 'cron' ? (
                          <ClockIcon size={12} />
                        ) : systemEvent.kind === 'job' ? (
                          <TerminalIcon size={12} />
                        ) : (
                          <BellIcon size={12} />
                        )}
                      </span>
                      <span className="min-w-0 flex-1 truncate">{systemEvent.title}</span>
                      {systemEvent.statusText && (
                        <span className="shrink-0 text-text-tertiary">{systemEvent.statusText}</span>
                      )}
                    </div>
                  ) : hasUserBlock && (
                    <div className="flex flex-col items-end gap-1.5">
                      {turn.userAttachments.length > 0 && (
                        <div className="flex flex-wrap justify-end gap-1.5 max-w-[88%]">
                          {turn.userAttachments.map((attachment) => (
                            <AttachmentTile
                              key={attachment.path}
                              attachment={attachment}
                              onOpen={
                                attachment.image
                                  ? () => setPreviewingImage(attachment.path)
                                  : () => microActions.openFile(attachment.path)
                              }
                            />
                          ))}
                        </div>
                      )}
                      {turn.userText.trim().length > 0 && (
                        <div className="max-w-[88%] rounded-[12px] bg-bubble px-2.5 py-1.5 text-meta text-text-primary leading-[18px] whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                          <UserText text={turn.userText} />
                        </div>
                      )}
                    </div>
                  )}

                  {turn.assistantText.trim().length > 0 && (
                    <div className="min-w-0 rounded-sm bg-surface hairline border-border-hairline px-2.5 py-2 space-y-1.5">
                      <div className="min-w-0 text-meta text-text-prose leading-[20px] break-words [overflow-wrap:anywhere]">
                        <Markdown source={turn.assistantText} streaming={turn.streaming} />
                      </div>
                      {isLatest && !turn.streaming && (
                        <div className="flex items-center justify-end gap-1 pt-1 hairline-t border-border-hairline">
                          <button
                            type="button"
                            onClick={() => void handleCopy(turn)}
                            className="inline-flex items-center gap-1 h-6 px-2 rounded-sm text-micro text-text-secondary hover:text-text-primary hover:bg-hover transition-colors duration-100"
                          >
                            {copiedId === turn.interactionId ? <CheckIcon size={11} /> : <CopyIcon size={11} />}
                            <span>{copiedId === turn.interactionId ? '已复制' : '复制'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleSaveMemory(turn)}
                            className="inline-flex items-center gap-1 h-6 px-2 rounded-sm text-micro text-text-secondary hover:text-text-primary hover:bg-hover transition-colors duration-100"
                          >
                            {savedId === turn.interactionId ? <CheckIcon size={11} /> : <BrainIcon size={11} />}
                            <span>{savedId === turn.interactionId ? '已存记忆' : '存记忆'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={onOpenMain}
                            className="inline-flex items-center gap-1 h-6 px-2 rounded-sm text-micro text-text-secondary hover:text-text-primary hover:bg-hover transition-colors duration-100"
                          >
                            <OpenInAppIcon size={11} />
                            <span>主窗</span>
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}

            <div ref={sentinelRef} className="h-px shrink-0 pointer-events-none" />
          </div>
        </div>

        {!atBottom && (
          <button
            type="button"
            aria-label="回到最底部"
            title="回到最底部"
            onClick={() => {
              setAtBottom(true);
              scrollToBottom();
            }}
            className="popover-up-in absolute bottom-2 right-2 z-10 w-7 h-7 rounded-full bg-island-surface hairline border-border-strong shadow-lift flex items-center justify-center text-text-secondary hover:text-text-primary hover:bg-surface transition-transform duration-100 active:scale-95"
          >
            <ChevronDownIcon size={14} />
          </button>
        )}

        {previewingImage !== null && (
          <ImageLightbox path={previewingImage} onClose={() => setPreviewingImage(null)} />
        )}
      </div>
    </ConversationActionsProvider>
  );
};
