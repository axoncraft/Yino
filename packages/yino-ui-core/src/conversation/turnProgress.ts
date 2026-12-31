import { everydayFriendlyToolAction, isEverydayHousekeepingTool } from './everydayProcess';
import { lastRunningTurnIndex, workingStatusPrimary } from './transcript/derive';
import type { TurnState } from './transcript/state';
import type { PresentationMode } from '../types';

/*
 * 会话实时运行进展投影与非响应式轻总线（专为桌面灵动岛服务）。
 *
 * - `deriveTurnProgress` 为纯函数，直接复用 `transcript/derive` 的阶段判据，
 *   把「思考中 / 正在执行哪个工具及意图 / 正在回复的实时节选 / 可中断位」
 *   提取成极轻量快照；
 * - 通过模块级 pub/sub 总线投递给 `useCompanionIslandBridge`，流式输出期间完全不触发
 *   `App.tsx` 与侧栏重渲染，零额外网络请求。
 */

/** 会话运行阶段的离散状态枚举，供悬浮球/灵动岛做低频状态机同步。 */
export type TurnStageKind =
  | 'connecting'
  | 'thinking'
  | 'tool'
  | 'replying'
  | 'retrying'
  | 'failover'
  | 'attention'
  | 'queued'
  | 'loading'
  | 'preparing';

export interface TurnProgressSnapshot {
  sessionId: string | null;
  working: boolean;
  /** 离散状态类别（仅在阶段切换时变化，零流式抖动）。 */
  stageKind?: TurnStageKind | null;
  /** 精炼阶段文案（如「正在思考」「正在执行工具」「正在回复」）。 */
  stage: string | null;
  /** 正在执行的工具简短静态标签（意图 > 友好工具名 > 截断命令），非工具阶段为空。 */
  toolLabel?: string | null;
  /** 非流式阶段的低频静态细节（如重试次数「第 2 次」）。 */
  stageDetail?: string | null;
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

const FRIENDLY_TOOL_NAMES: Readonly<Record<string, string>> = {
  shell: '执行命令',
  shell_command: '执行命令',
  exec_command: '执行命令',
  write_stdin: '写入终端',
  read: '读取文件',
  read_file: '读取文件',
  read_dir: '浏览目录',
  read_image: '读取图片',
  view_image: '查看图片',
  search: '搜索内容',
  search_code: '搜索代码',
  grep: '检索文本',
  glob: '查找文件',
  write: '写入文件',
  write_file: '写入文件',
  edit: '编辑文件',
  apply_patch: '应用补丁',
  apply_diff: '应用差异',
  web_search: '联网检索',
  web_fetch: '抓取网页',
  subagent: '委派子代理',
  spawn_agent: '启动子代理',
  update_plan: '更新计划',
  memory_search: '检索记忆',
  memory_write: '写入记忆',
  invoke_skill: '调用技能',
};

function friendlyToolStage(toolName: string): string {
  const key = toolName.trim().toLowerCase();
  if (key === 'ask_user_question' || key === 'request_user_input') return '等待确认中';
  return '正在执行工具';
}

function formatToolBadge(tool: Extract<TurnState['cells'][number], { role: 'tool' }>): string | null {
  const intent = cleanSnippet(tool.intent ?? '', 36, false);
  if (intent !== null) return intent;
  const rawName = (tool.toolName ?? '').trim();
  if (rawName.length > 0) {
    const key = rawName.toLowerCase();
    const mapped = FRIENDLY_TOOL_NAMES[key];
    if (mapped !== undefined) return mapped;
    // MCP 工具形如 mcp__server__tool 或 server.tool，取末尾短名。
    const shortName = rawName.split(/(?:__|\.|\/)/).filter(Boolean).pop() ?? rawName;
    const cleaned = cleanSnippet(shortName, 32, false);
    if (cleaned !== null) return cleaned;
  }
  return cleanSnippet(tool.command || tool.summary || '', 36, false);
}

function classifyActivityPhase(phase: string): {
  kind: TurnStageKind;
  label: string;
  detail: string | null;
} | null {
  const trimmed = phase.trim();
  if (trimmed.length === 0) return null;
  const lower = trimmed.toLowerCase();
  if (lower === 'connecting' || trimmed.startsWith('正在连接')) {
    return { kind: 'connecting', label: '正在连接', detail: null };
  }
  if (lower === 'failover' || trimmed.includes('切换渠道')) {
    return { kind: 'failover', label: '正在切换渠道', detail: null };
  }
  if (lower === 'retrying' || trimmed.includes('重试')) {
    const match = /第\s*\d+\s*次/.exec(trimmed);
    return { kind: 'retrying', label: '正在重试', detail: match ? match[0] : null };
  }
  if (lower === 'failed' || trimmed.startsWith('请求失败')) {
    return { kind: 'retrying', label: '正在重试', detail: null };
  }
  if (
    lower === 'connected' ||
    lower === 'generating' ||
    trimmed === '已连接' ||
    trimmed === '生成中'
  ) {
    return { kind: 'thinking', label: '正在思考', detail: null };
  }
  return null;
}

function cleanSnippet(raw: string, maxChars: number, fromTail = false): string | null {
  // 先裁剪输入窗口再跑正则，避免长文本流式输出时每帧扫描整段字符串。
  const windowLimit = Math.max(maxChars * 4, 160);
  const bounded =
    raw.length <= windowLimit
      ? raw
      : fromTail
        ? raw.slice(-windowLimit)
        : raw.slice(0, windowLimit);
  const plain = bounded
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

function hasNonWhitespace(text: string): boolean {
  return /\S/.test(text);
}

function extractLastReplyPreview(turns: readonly TurnState[]): string | null {
  for (let t = turns.length - 1; t >= 0; t -= 1) {
    const cells = turns[t].cells;
    for (let c = cells.length - 1; c >= 0; c -= 1) {
      const cell = cells[c];
      if (cell.role === 'assistant' && hasNonWhitespace(cell.text)) {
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
  presentationMode?: PresentationMode;
}): TurnProgressSnapshot {
  const {
    sessionId,
    turns,
    working,
    loadingHistory,
    canInterrupt,
    model = null,
    reasoningEffort = null,
    presentationMode = 'engineering',
  } = params;
  const everyday = presentationMode === 'everyday';
  if (sessionId === null) {
    return {
      sessionId: null,
      working: false,
      stageKind: null,
      stage: null,
      toolLabel: null,
      stageDetail: null,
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
      stageKind: null,
      stage: null,
      toolLabel: null,
      stageDetail: null,
      detail: null,
      workingPrimary: null,
      startedAtMs: null,
      canInterrupt: false,
      lastReplyPreview: extractLastReplyPreview(turns),
      model,
      reasoningEffort,
    };
  }

  let stageKind: TurnStageKind = 'preparing';
  let stage: string | null = null;
  let toolLabel: string | null = null;
  let stageDetail: string | null = null;
  let detail: string | null = null;

  if (runningTurn !== null) {
    let activeTool: Extract<TurnState['cells'][number], { role: 'tool' }> | null = null;
    let activeReasoning: Extract<TurnState['cells'][number], { role: 'reasoning' }> | null = null;
    let streamingAssistant: Extract<TurnState['cells'][number], { role: 'assistant' }> | null = null;

    for (const cell of runningTurn.cells) {
      if (cell.role === 'tool' && TOOL_IN_FLIGHT.has(cell.status)) {
        activeTool = cell;
      } else if (cell.role === 'reasoning' && !cell.done) {
        activeReasoning = cell;
      } else if (cell.role === 'assistant' && cell.streaming && hasNonWhitespace(cell.text)) {
        streamingAssistant = cell;
      }
    }

    if (activeTool !== null) {
      const toolKey = activeTool.toolName.trim().toLowerCase();
      if (toolKey === 'ask_user_question' || toolKey === 'request_user_input') {
        stageKind = 'attention';
        stage = '等待确认中';
        toolLabel = null;
        detail = cleanSnippet(activeTool.intent || '', 48, false);
      } else if (everyday && isEverydayHousekeepingTool(activeTool.toolKind, activeTool.toolName)) {
        stageKind = 'thinking';
        stage = '正在整理思路';
        toolLabel = null;
        detail = null;
      } else if (everyday) {
        stageKind = 'tool';
        stage = '正在处理';
        toolLabel = cleanSnippet(
          everydayFriendlyToolAction(
            activeTool.toolKind,
            activeTool.toolName,
            activeTool.intent,
            activeTool.arguments,
          ),
          24,
          false,
        );
        detail = toolLabel;
      } else {
        stageKind = 'tool';
        stage = friendlyToolStage(activeTool.toolName);
        toolLabel = formatToolBadge(activeTool);
        detail = cleanSnippet(activeTool.intent || activeTool.command || activeTool.summary || '', 88, false);
      }
    } else if (activeReasoning !== null) {
      stageKind = 'thinking';
      stage = '正在思考';
      detail = everyday ? null : cleanSnippet(activeReasoning.text, 88, true);
    } else if (streamingAssistant !== null) {
      stageKind = 'replying';
      stage = '正在回复';
      detail = cleanSnippet(streamingAssistant.text, 96, true);
    } else if (runningTurn.status === 'queued') {
      stageKind = 'queued';
      stage = '排队等待中';
    } else {
      const classified =
        runningTurn.activityPhase !== null ? classifyActivityPhase(runningTurn.activityPhase) : null;
      if (classified !== null) {
        stageKind = classified.kind;
        stage = everyday && classified.kind === 'failover' ? '正在切换线路' : classified.label;
        stageDetail = classified.detail;
      } else if (runningTurn.status === 'pending') {
        stageKind = 'connecting';
        stage = '正在连接';
      } else if (loadingHistory) {
        stageKind = 'loading';
        stage = '正在加载会话';
      } else {
        stageKind = 'preparing';
        stage = '正在准备';
      }
    }
  } else {
    stageKind = loadingHistory ? 'loading' : 'preparing';
    stage = loadingHistory ? '正在加载会话' : '正在准备';
  }

  const workingPrimary = workingStatusPrimary(
    runningTurn,
    loadingHistory,
    runningIndex >= 0 ? runningIndex + 1 : 0,
    !everyday,
    everyday,
  );

  return {
    sessionId,
    working: true,
    stageKind,
    stage,
    toolLabel,
    stageDetail,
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
  stageKind: null,
  stage: null,
  toolLabel: null,
  stageDetail: null,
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
    (a.stageKind ?? null) === (b.stageKind ?? null) &&
    a.stage === b.stage &&
    (a.toolLabel ?? null) === (b.toolLabel ?? null) &&
    (a.stageDetail ?? null) === (b.stageDetail ?? null) &&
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
