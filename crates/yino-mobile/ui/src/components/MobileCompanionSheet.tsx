import { useEffect, useState } from 'react';
import { ComposerQuestionCard } from '@yino/ui-core/components/conversation/ComposerQuestionCard';
import type { AnswerItem, PendingQuestion } from '@yino/ui-core/conversation/questions';
import type { AnswerDraftMap } from '@yino/ui-core/conversation/questionDraft';
import {
  classifyTextIntents,
  type CompanionIntentAction,
} from '@yino/ui-core/companionIntents';
import { useCompanionActivities } from '@yino/ui-core/useCompanionActivities';
import {
  Button,
  SegmentedControl,
  type SegmentedOption,
} from '@yino/ui-core/components/ui/controls';
import { StateDot, Text } from '@yino/ui-core/components/ui/surfaces';
import * as ipc from '@yino/ui-core/ipc';
import type { SessionItem, WorkspaceItem } from '@yino/ui-core/types';
import { triggerHaptic } from '../layout/nativeBridge';
import { MobileBottomSheet } from './MobileBottomSheet';

/*
 * 移动端应用内浮窗原地底单：
 * - 「快问」页签：复用 ComposerQuestionCard 原地作答 + 快速发一句 + 显式点击触发剪贴板意图芯片；
 * - 「运行中」页签：仅展示正在运行的会话，支持停止与进入会话（不含后台作业、目标与定时任务）。
 */

export interface MobileCompanionSheetProps {
  open: boolean;
  initialTab?: 'quick' | 'activity';
  workspace: WorkspaceItem | null;
  session: SessionItem | null;
  workspaces?: readonly WorkspaceItem[];
  onClose: () => void;
  onEnterSession: (workspace: WorkspaceItem, session: SessionItem) => void;
  onRefreshWorkspaces?: () => void;
}

const SHEET_TABS: readonly SegmentedOption<'quick' | 'activity'>[] = [
  { value: 'quick', label: '快问' },
  { value: 'activity', label: '运行中' },
];

export const MobileCompanionSheet: React.FC<MobileCompanionSheetProps> = ({
  open,
  initialTab = 'quick',
  workspace,
  session,
  workspaces,
  onClose,
  onEnterSession,
  onRefreshWorkspaces,
}) => {
  const [tab, setTab] = useState<'quick' | 'activity'>(initialTab);
  const [question, setQuestion] = useState<PendingQuestion | null>(null);
  const [draft, setDraft] = useState<AnswerDraftMap>({});
  const [quickText, setQuickText] = useState('');
  const [clipIntents, setClipIntents] = useState<CompanionIntentAction[]>([]);
  const [busy, setBusy] = useState(false);
  const [stoppingId, setStoppingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const activities = useCompanionActivities({
    active: open && tab === 'activity',
    workspaces,
  });

  useEffect(() => {
    if (open) setTab(initialTab);
  }, [initialTab, open]);

  useEffect(() => {
    if (!open || session === null) {
      setQuestion(null);
      setDraft({});
      setFeedback(null);
      setClipIntents([]);
      return undefined;
    }
    let cancelled = false;
    void ipc
      .conversationSessionQuestions(session.id)
      .then((list) => {
        if (cancelled) return;
        const active = list.find(
          (item) =>
            item.status === 'pending' ||
            item.status === 'extended' ||
            item.status === 'suspended',
        );
        setQuestion(active ?? null);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [open, session]);

  const handleSubmitQuestion = async (answers: AnswerItem[]): Promise<void> => {
    if (session === null || question === null || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      await ipc.conversationAnswerQuestion(session.id, question.callId, answers);
      triggerHaptic('selection');
      setQuestion(null);
      setDraft({});
      setFeedback('已提交确认');
    } catch (failure: unknown) {
      setFeedback(failure instanceof Error ? failure.message : '提交确认失败');
    } finally {
      setBusy(false);
    }
  };

  const handleSendQuick = async (): Promise<void> => {
    const trimmed = quickText.trim();
    if (trimmed.length === 0 || workspace === null || session === null || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      await ipc.conversationSubmit(workspace.id, session.id, session.destination, trimmed, []);
      triggerHaptic('selection');
      setQuickText('');
      setClipIntents([]);
      setFeedback('已发送到该会话');
    } catch (failure: unknown) {
      setFeedback(failure instanceof Error ? failure.message : '发送失败');
    } finally {
      setBusy(false);
    }
  };

  const handleReadClipboardIntents = async (): Promise<void> => {
    try {
      const text = await ipc.clipboardReadText();
      const intents = classifyTextIntents(text);
      if (intents.length === 0) {
        setFeedback('剪贴板中暂无可用文本');
        setClipIntents([]);
        return;
      }
      triggerHaptic('selection');
      setClipIntents(intents);
    } catch {
      setFeedback('暂时无法读取剪贴板');
    }
  };

  const handleStopSession = async (sessionId: string): Promise<void> => {
    setStoppingId(sessionId);
    setFeedback(null);
    try {
      triggerHaptic('selection');
      await ipc.conversationInterrupt(sessionId);
      onRefreshWorkspaces?.();
      activities.refresh();
    } catch (failure: unknown) {
      setFeedback(failure instanceof Error ? failure.message : '停止会话失败');
    } finally {
      setStoppingId(null);
    }
  };

  const title = session?.title || workspace?.name || '快捷浮窗';

  return (
    <MobileBottomSheet open={open} onClose={onClose} title={title}>
      <div className="space-y-3 pb-2">
        <SegmentedControl<'quick' | 'activity'>
          label="浮窗面板页签"
          options={SHEET_TABS}
          value={tab}
          onChange={setTab}
        />

        {tab === 'activity' ? (
          <div className="space-y-2 max-h-[320px] overflow-y-auto">
            {activities.runningSessions.length > 0 ? (
              activities.runningSessions.map(({ workspace: ws, session: sess }) => (
                <div
                  key={sess.id}
                  className="w-full min-h-[44px] rounded-xl bg-surface hairline border-border-hairline px-3 py-2 flex items-center justify-between gap-2"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <StateDot state="ongoing" tone="accent" />
                    <div className="min-w-0">
                      <div className="truncate text-row text-text-primary">
                        {sess.title || ws.name}
                      </div>
                      <div className="truncate text-micro text-text-tertiary">{ws.name}</div>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button
                      variant="outline"
                      size="sm"
                      className="min-h-[36px] mobile-pressable"
                      disabled={stoppingId === sess.id}
                      onClick={() => void handleStopSession(sess.id)}
                    >
                      {stoppingId === sess.id ? '停止中' : '停止'}
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      className="min-h-[36px] mobile-pressable"
                      onClick={() => {
                        triggerHaptic('selection');
                        onClose();
                        onEnterSession(ws, sess);
                      }}
                    >
                      进入会话
                    </Button>
                  </div>
                </div>
              ))
            ) : (
              <Text size="xs" tone="tertiary" className="block py-4 text-center">
                当前没有正在运行的会话
              </Text>
            )}
          </div>
        ) : (
          <>
            {question !== null && (
              <ComposerQuestionCard
                question={question}
                busy={busy}
                enterSubmits={false}
                draft={draft}
                onDraftChange={setDraft}
                onSubmit={(answers) => void handleSubmitQuestion(answers)}
                onDismiss={onClose}
              />
            )}

            {clipIntents.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {clipIntents.map((intent) => (
                  <button
                    key={intent.id}
                    type="button"
                    onClick={() => {
                      triggerHaptic('selection');
                      setQuickText(intent.prompt);
                      setClipIntents([]);
                    }}
                    className="min-h-[36px] px-3 rounded-full bg-surface-sunken hairline border-border-input text-micro text-text-primary"
                  >
                    {intent.label}
                  </button>
                ))}
              </div>
            )}

            <div className="space-y-2">
              <textarea
                rows={2}
                value={quickText}
                disabled={busy || session === null}
                placeholder="快速发一句到此会话…"
                onChange={(event) => setQuickText(event.target.value)}
                className="w-full resize-none rounded-xl bg-surface-sunken hairline border-border-input px-3 py-2 text-row text-text-primary placeholder:text-text-placeholder outline-none focus:border-border-strong"
              />
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="md"
                    className="min-h-[44px] mobile-pressable"
                    onClick={() => void handleReadClipboardIntents()}
                  >
                    剪贴板意图
                  </Button>
                  {workspace !== null && session !== null && (
                    <Button
                      variant="outline"
                      size="md"
                      className="min-h-[44px] mobile-pressable"
                      onClick={() => {
                        triggerHaptic('selection');
                        onClose();
                        onEnterSession(workspace, session);
                      }}
                    >
                      进入会话
                    </Button>
                  )}
                </div>
                <Button
                  variant="primary"
                  size="md"
                  className="min-h-[44px] mobile-pressable"
                  disabled={busy || quickText.trim().length === 0 || session === null}
                  onClick={() => void handleSendQuick()}
                >
                  发送
                </Button>
              </div>
            </div>
          </>
        )}

        {feedback !== null && (
          <Text size="xs" tone="secondary" className="block px-1">
            {feedback}
          </Text>
        )}
      </div>
    </MobileBottomSheet>
  );
};
