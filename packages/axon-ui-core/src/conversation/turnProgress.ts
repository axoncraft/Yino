import { lastRunningTurnIndex, workingStatusPrimary } from './transcript/derive';
import type { TurnState } from './transcript/state';

/*
 * 会话实时运行进展投影与非响应式轻总线（专为桌面灵动岛服务）。
 *
 * - `deriveTurnProgress` 为纯函数，直接复用 `transcript/derive` 的阶段判据，
 *   把「思考中 / 正在执行哪个工具及意图 / 正在回复的实时节选 / 可中断位」
 *   提取成极轻量快照；
 * - 通过模块级 pub/sub 总线投递给 `useCompanionIslandBridge`，流式输出期间完全不触发
 *   `App.tsx` 与侧栏重渲染，零额外网络请求。
 */

export interface TurnProgressSnapshot {
  sessionId: string | null;
  working: boolean;
  /** 精炼阶段文案（如「思考中」「执行命令」「正在回复」）。 */
  stage: string | null;
  /** 实时细节摘要（正在调用的工具意图/命令，或流式正文/思考尾部节选）。 */
  detail: string | null;
  /** 与主窗口工作状态行同源的主文案（含轮次序号与渠道）。 */
  workingPrimary?: string | null;
  /** 本轮开始时间戳（毫秒），供悬浮球本地渲染实时耗时。 */
  startedAtMs: number | null;
  /** 当前会话是否允许原位中断。 */
  canInterrupt: boolean;
  /** 静息态最近一条助手回复的简短预览。 */
  lastReplyPreview: string | null;
  /** 主窗口当前生效/运行中的模型名。 */
  model?: string | null;
  /** 主窗口当前生效/运行中的推理强度。 */
  reasoningEffort?: string | null;
}

const TOOL_IN_FLIGHT: ReadonlySet<string> = new Set(['running', 'started', 'waiting']);

function friendlyToolStage(toolName: string): string {
  const key = toolName.trim().toLowerCase();
  if (key === 'ask_user_question') return '等待确认中';
  return '调用工具中';
}

function cleanSnippet(raw: string, maxChars: number, fromTail = false): string | null {
  const plain = raw
    .replace(/```[\s\S]*?```/g, ' [代码] ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\*\*|__|~~/g, '')
    .replace(/(^|\s)[#>*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (plain.length === 0) return null;
  const chars = Array.from(plain);
  if (chars.length <= maxChars) return plain;
  if (fromTail) {
    return `…${chars.slice(chars.length - maxChars).join('').trimStart()}`;
  }
  return `${chars.slice(0, maxChars).join('').trimEnd()}…`;
}

function extractLastReplyPreview(turns: readonly TurnState[]): string | null {
  for (let t = turns.length - 1; t >= 0; t -= 1) {
    const cells = turns[t].cells;
    for (let c = cells.length - 1; c >= 0; c -= 1) {
      const cell = cells[c];
      if (cell.role === 'assistant' && cell.text.trim().length > 0) {
        return cleanSnippet(cell.text, 84, false);
      }
    }
  }
  return null;
}

/** 从当前会话转录投影派生灵动岛实时进度与预览（纯函数）。 */
export function deriveTurnProgress(params: {
  sessionId: string | null;
  turns: readonly TurnState[];
  working: boolean;
  loadingHistory: boolean;
  canInterrupt: boolean;
  model?: string | null;
  reasoningEffort?: string | null;
}): TurnProgressSnapshot {
  const {
    sessionId,
    turns,
    working,
    loadingHistory,
    canInterrupt,
    model = null,
    reasoningEffort = null,
  } = params;
  if (sessionId === null) {
    return {
      sessionId: null,
      working: false,
      stage: null,
      detail: null,
      workingPrimary: null,
      startedAtMs: null,
      canInterrupt: false,
      lastReplyPreview: null,
      model: null,
      reasoningEffort: null,
    };
  }

  const runningIndex = lastRunningTurnIndex(turns);
  const runningTurn = runningIndex >= 0 ? turns[runningIndex] : null;

  if (!working) {
    return {
      sessionId,
      working: false,
      stage: null,
      detail: null,
      workingPrimary: null,
      startedAtMs: null,
      canInterrupt: false,
      lastReplyPreview: extractLastReplyPreview(turns),
      model,
      reasoningEffort,
    };
  }

  let stage: string | null = null;
  let detail: string | null = null;

  if (runningTurn !== null) {
    let activeTool: Extract<TurnState['cells'][number], { role: 'tool' }> | null = null;
    let activeReasoning: Extract<TurnState['cells'][number], { role: 'reasoning' }> | null = null;
    let latestAssistant: Extract<TurnState['cells'][number], { role: 'assistant' }> | null = null;

    for (const cell of runningTurn.cells) {
      if (cell.role === 'tool' && activeTool === null && TOOL_IN_FLIGHT.has(cell.status)) {
        activeTool = cell;
      } else if (cell.role === 'reasoning' && !cell.done) {
        activeReasoning = cell;
      } else if (cell.role === 'assistant' && cell.text.trim().length > 0) {
        latestAssistant = cell;
      }
    }

    if (activeTool !== null) {
      stage = friendlyToolStage(activeTool.toolName);
      detail = cleanSnippet(activeTool.intent || activeTool.command || activeTool.summary || '', 88, false);
    } else if (activeReasoning !== null) {
      stage = '思考中';
      detail = cleanSnippet(activeReasoning.text, 88, true);
    } else if (latestAssistant !== null) {
      stage = '正在回复';
      detail = cleanSnippet(latestAssistant.text, 96, true);
    } else if (runningTurn.activityPhase === 'connecting') {
      stage = '连接模型中';
    } else if (runningTurn.activityPhase === 'retrying') {
      stage = '重试中';
    } else if (runningTurn.activityPhase === 'failover') {
      stage = '切换渠道中';
    } else if (runningTurn.activityPhase === 'connected' || runningTurn.activityPhase === 'generating') {
      stage = '思考中';
    } else if (runningTurn.status === 'pending') {
      stage = '排队等待中';
    } else {
      stage = loadingHistory ? '加载会话中' : '准备中';
    }
  } else {
    stage = loadingHistory ? '加载会话中' : '准备中';
  }

  const workingPrimary = workingStatusPrimary(
    runningTurn,
    loadingHistory,
    runningIndex >= 0 ? runningIndex + 1 : 0,
    true,
  );

  return {
    sessionId,
    working: true,
    stage,
    detail,
    workingPrimary,
    startedAtMs: runningTurn?.startedAtMs ?? null,
    canInterrupt: canInterrupt && !loadingHistory,
    lastReplyPreview: null,
    model,
    reasoningEffort,
  };
}

type TurnProgressListener = (snapshot: TurnProgressSnapshot) => void;

const EMPTY_PROGRESS: TurnProgressSnapshot = {
  sessionId: null,
  working: false,
  stage: null,
  detail: null,
  workingPrimary: null,
  startedAtMs: null,
  canInterrupt: false,
  lastReplyPreview: null,
  model: null,
  reasoningEffort: null,
};

let latestProgress: TurnProgressSnapshot = EMPTY_PROGRESS;
const listeners = new Set<TurnProgressListener>();

function sameProgress(a: TurnProgressSnapshot, b: TurnProgressSnapshot): boolean {
  return (
    a.sessionId === b.sessionId &&
    a.working === b.working &&
    a.stage === b.stage &&
    a.detail === b.detail &&
    (a.workingPrimary ?? null) === (b.workingPrimary ?? null) &&
    a.startedAtMs === b.startedAtMs &&
    a.canInterrupt === b.canInterrupt &&
    a.lastReplyPreview === b.lastReplyPreview &&
    (a.model ?? null) === (b.model ?? null) &&
    (a.reasoningEffort ?? null) === (b.reasoningEffort ?? null)
  );
}

/** 发布最新会话实时进展快照（无变化时静默跳过）。 */
export function publishTurnProgress(next: TurnProgressSnapshot): void {
  if (sameProgress(latestProgress, next)) return;
  latestProgress = next;
  for (const listener of listeners) {
    listener(next);
  }
}

/** 读取当前缓存的会话实时进展快照。 */
export function currentTurnProgress(): TurnProgressSnapshot {
  return latestProgress;
}

/** 订阅会话实时进展快照。 */
export function subscribeTurnProgress(listener: TurnProgressListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
