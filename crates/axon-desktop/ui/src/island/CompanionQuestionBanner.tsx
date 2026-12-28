import React, { useEffect, useState } from 'react';
import * as ipc from '@axon/ui-core/ipc';
import { ComposerQuestionCard } from '@axon/ui-core/components/conversation/ComposerQuestionCard';
import type { AnswerItem, PendingQuestion } from '@axon/ui-core/conversation/questions';
import type { AnswerDraftMap } from '@axon/ui-core/conversation/questionDraft';
import type { IslandRuntimeSyncState } from '@axon/ui-core/ipcPreferences';
import { Button } from '@axon/ui-core/components/ui/controls';

/*
 * 独立灵动岛待确认提问就地应答卡。
 *
 * 复用 `@axon/ui-core` 的 `ComposerQuestionCard`，完整支持单选、多选、多题翻页、
 * 自定义文本与分级倒计时；拉取完整快照前先展示轻量占位避免闪跳。
 */

export interface CompanionQuestionBannerProps {
  pending: NonNullable<IslandRuntimeSyncState['pendingQuestion']>;
  answering: boolean;
  onSubmitFull: (answers: AnswerItem[]) => Promise<void>;
  onOpenSession: (sessionId: string) => void;
}

export const CompanionQuestionBanner: React.FC<CompanionQuestionBannerProps> = ({
  pending,
  answering,
  onSubmitFull,
  onOpenSession,
}) => {
  const [fullQuestion, setFullQuestion] = useState<PendingQuestion | null>(null);
  const [draft, setDraft] = useState<AnswerDraftMap>({});
  const [loadFailed, setLoadFailed] = useState(false);

  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setFullQuestion(null);
    setDraft({});
    setLoadFailed(false);
    setDismissed(false);
    void ipc
      .conversationSessionQuestions(pending.sessionId)
      .then((list) => {
        if (cancelled) return;
        const matched = list.find((item) => item.callId === pending.callId) ?? null;
        setFullQuestion(matched);
      })
      .catch(() => {
        if (!cancelled) setLoadFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [pending.callId, pending.sessionId]);

  if (dismissed) return null;

  if (fullQuestion !== null) {
    return (
      <div className="px-2.5 py-2 bg-surface-sunken/70 hairline-b border-border-hairline max-h-[260px] overflow-y-auto scroll-visible">
        <ComposerQuestionCard
          question={fullQuestion}
          busy={answering}
          draft={draft}
          onDraftChange={setDraft}
          onSubmit={(answers) => void onSubmitFull(answers)}
          onDismiss={() => setDismissed(true)}
        />
      </div>
    );
  }

  return (
    <div className="px-3.5 py-2.5 bg-surface-sunken/70 hairline-b border-border-hairline space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5 text-micro font-medium text-gold-ink">
          <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-gold shrink-0" />
          <span className="truncate">{pending.header || '等待确认'}</span>
        </div>
        <Button variant="outline" size="sm" onClick={() => onOpenSession(pending.sessionId)}>
          在主窗口作答
        </Button>
      </div>
      <p data-allow-native-menu className="text-row text-text-primary leading-snug select-text">
        {loadFailed ? pending.question : pending.question || '正在载入提问详情…'}
      </p>
    </div>
  );
};
