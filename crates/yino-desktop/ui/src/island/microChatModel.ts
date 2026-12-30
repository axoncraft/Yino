import type { HistoryFrame } from '@yino/ui-core/ipc';
import { attachedFilePaths, visibleUserText } from '@yino/ui-core/conversation/references';
import { attachmentsFromPaths } from '@yino/ui-core/conversation/transcript/derive';
import type { AttachmentRef } from '@yino/ui-core/conversation/transcript';

/*
 * 悬浮球微对话纯解析与窗口化模块。
 *
 * - 只保留用户消息（含剥离结构化块后的正文与附件）和助手回复正文，不渲染工具卡片；
 * - 实时提取 `workingStage` / `providerRoute` / `model` / `startedAtMs`，供输入坞上方工作状态条与模型同步使用；
 * - 严格对齐 `packages/yino-ui-core/src/conversation/wire.ts` 真实协议帧。
 */

export const MAX_MICRO_CHAT_TURNS = 3;

export interface MicroChatTurn {
  interactionId: string;
  userText: string;
  userAttachments: AttachmentRef[];
  assistantText: string;
  streaming: boolean;
  activeToolCount: number;
  startedAtMs: number | null;
  workingStage: string | null;
  providerRoute: string | null;
  model: string | null;
}

function parseJsonObject(raw: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed !== null && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function extractString(obj: Record<string, unknown> | null, key: string): string {
  if (obj === null) return '';
  const value = obj[key];
  return typeof value === 'string' ? value : '';
}

function mergeUniqueAttachments(
  existing: readonly AttachmentRef[],
  incoming: readonly AttachmentRef[],
): AttachmentRef[] {
  if (incoming.length === 0) return [...existing];
  const merged = [...existing];
  for (const item of incoming) {
    if (!merged.some((entry) => entry.path === item.path)) {
      merged.push(item);
    }
  }
  return merged;
}

/** 将单条事件帧归约到 MicroChatTurn（纯函数，便于单测锁定）。 */
export function applyFrameToMicroTurn(
  turn: MicroChatTurn,
  eventType: string,
  payloadJson: string,
): MicroChatTurn {
  if (eventType === 'turn_completed') {
    const payload = parseJsonObject(payloadJson);
    const response = extractString(payload, 'response');
    const gen = payload?.generation as Record<string, unknown> | undefined;
    const genModel = extractString(gen ?? null, 'model');
    return {
      ...turn,
      assistantText: response.trim().length > 0 ? response : turn.assistantText,
      streaming: false,
      activeToolCount: 0,
      workingStage: null,
      model: genModel.length > 0 ? genModel : turn.model,
    };
  }
  if (
    eventType === 'turn_failed' ||
    eventType === 'turn_interrupted' ||
    eventType === 'turn_uncertain'
  ) {
    const payload = parseJsonObject(payloadJson);
    const fallback =
      extractString(payload, 'error') ||
      extractString(payload, 'message') ||
      (eventType === 'turn_interrupted'
        ? '本轮已中断'
        : eventType === 'turn_uncertain'
          ? '本轮状态待确认'
          : '本轮执行失败');
    return {
      ...turn,
      assistantText: turn.assistantText.trim().length > 0 ? turn.assistantText : fallback,
      streaming: false,
      activeToolCount: 0,
      workingStage: null,
    };
  }
  if (eventType !== 'wire_event') return turn;

  const envelope = parseJsonObject(payloadJson);
  const kind = envelope?.kind as Record<string, unknown> | undefined;
  const kindType = typeof kind?.type === 'string' ? kind.type : '';
  const payload = (kind?.payload ?? null) as Record<string, unknown> | null;
  if (payload === null) return turn;

  if (kindType === 'userMessage') {
    const rawContent = extractString(payload, 'content');
    const visible = visibleUserText(rawContent);
    const declared = attachmentsFromPaths(attachedFilePaths(rawContent));
    return {
      ...turn,
      userText: visible.trim().length > 0 ? visible : turn.userText,
      userAttachments: mergeUniqueAttachments(turn.userAttachments, declared),
    };
  }
  if (kindType === 'assistantMessage') {
    const content = extractString(payload, 'content');
    if (payload.delta === true) {
      return content.length > 0
        ? {
            ...turn,
            assistantText: `${turn.assistantText}${content}`,
            streaming: true,
            workingStage: '正在回复',
          }
        : turn;
    }
    const streaming = payload.streaming === true;
    return {
      ...turn,
      assistantText: content.length > 0 ? content : turn.assistantText,
      streaming,
      workingStage: streaming ? '正在回复' : turn.workingStage,
    };
  }
  if (kindType === 'providerStatus') {
    const provider = extractString(payload, 'provider');
    const model = extractString(payload, 'model');
    const phase = extractString(payload, 'phase');
    const route = provider && model ? `${provider}/${model}` : model || provider || turn.providerRoute;
    let nextStage = turn.workingStage;
    if (phase === 'connecting') nextStage = '连接模型中';
    else if (phase === 'retrying') nextStage = '重试中';
    else if (phase === 'failover') nextStage = '切换渠道中';
    else if (phase === 'connected' || phase === 'generating') {
      if (turn.activeToolCount > 0) nextStage = turn.workingStage;
      else if (turn.workingStage === '正在回复') nextStage = '正在回复';
      else nextStage = '思考中';
    }
    return {
      ...turn,
      providerRoute: route,
      model: model || turn.model,
      workingStage: nextStage,
    };
  }
  if (kindType === 'reasoningDelta') {
    return turn.streaming && turn.activeToolCount === 0
      ? { ...turn, workingStage: '思考中' }
      : turn;
  }
  if (kindType === 'toolCall') {
    const toolName = extractString(payload, 'toolName').trim().toLowerCase();
    return turn.streaming
      ? {
          ...turn,
          activeToolCount: turn.activeToolCount + 1,
          workingStage: toolName === 'ask_user_question' ? '等待确认中' : '调用工具中',
        }
      : turn;
  }
  if (kindType === 'toolResult') {
    const nextCount = Math.max(0, turn.activeToolCount - 1);
    return {
      ...turn,
      activeToolCount: nextCount,
      workingStage: nextCount === 0 && turn.streaming ? '思考中' : turn.workingStage,
    };
  }
  if (kindType === 'turnLifecycle') {
    const lifecycleKind = extractString(payload, 'kind');
    const rawStatus = extractString(payload, 'status');
    const startedAtMs =
      typeof payload.startedAtMs === 'number' && Number.isFinite(payload.startedAtMs) && payload.startedAtMs > 0
        ? payload.startedAtMs
        : turn.startedAtMs;
    if (
      lifecycleKind === 'RunLifecycle' &&
      (rawStatus === 'completed' || rawStatus === 'failed' || rawStatus === 'interrupted')
    ) {
      return {
        ...turn,
        startedAtMs,
        streaming: false,
        activeToolCount: 0,
        workingStage: null,
      };
    }
    if (startedAtMs !== turn.startedAtMs) {
      return { ...turn, startedAtMs };
    }
  }
  return turn;
}

/** 将一段历史帧页解析为单轮 MicroChatTurn（纯函数）。 */
export function buildMicroTurnFromHistory(
  interactionId: string,
  events: readonly HistoryFrame[],
  initialUserText = '',
  initialRunning = false,
  initialStartedAtMs: number | null = null,
  initialStage?: string | null,
): MicroChatTurn {
  let turn: MicroChatTurn = {
    interactionId,
    userText: initialUserText,
    userAttachments: [],
    assistantText: '',
    streaming: initialRunning,
    activeToolCount: 0,
    startedAtMs: initialStartedAtMs,
    workingStage: initialStage !== undefined ? initialStage : initialRunning ? '准备中' : null,
    providerRoute: null,
    model: null,
  };
  for (const frame of events) {
    turn = applyFrameToMicroTurn(turn, frame.eventType, frame.payloadJson);
  }
  return turn;
}

/** 将微对话轮次裁剪到窗口上限（最多保留最近 MAX_MICRO_CHAT_TURNS 轮）。 */
export function windowMicroTurns(
  turns: readonly MicroChatTurn[],
  limit = MAX_MICRO_CHAT_TURNS,
): MicroChatTurn[] {
  const safeLimit = Math.max(1, limit);
  if (turns.length <= safeLimit) return [...turns];
  return turns.slice(turns.length - safeLimit);
}
