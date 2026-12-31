import type { TranscriptCell } from './transcript/state';

/**
 * 日常办公模式下的过程投影引擎（纯函数、无 DOM 依赖）。
 *
 * 将研发向的原始过程单元（思考碎片、命令行、便签换窗、路径、毫秒耗时）投影为
 * 面向普通用户的简洁中文进度步骤，绝不改动底层事件流。
 * 对不可变工具单元的友好标题使用 `WeakMap` 缓存，避免多会话流式重算反复解析 JSON。
 */

const CJK_RE = /[\u4e00-\u9fff]/;
const FAILED_STATUSES = new Set([
  'failed',
  'error',
  'rejected',
  'interrupted',
  'cancelled',
  'canceled',
]);
const RUNNING_STATUSES = new Set(['running', 'pending', 'in_progress', 'ongoing', 'started']);
const TOOL_LABEL_CACHE = new WeakMap<TranscriptCell, string>();

export interface EverydayStep {
  id: string;
  label: string;
  count: number;
  running: boolean;
  tone: 'default' | 'muted' | 'danger';
  note?: string;
}

export interface EverydayProcessProjection {
  visible: boolean;
  running: boolean;
  headline: string;
  stepCount: number;
  totalDurationMs: number | null;
  steps: EverydayStep[];
  reasoningOnlyText: string | null;
}

function fileBaseName(rawPath: string): string {
  const cleaned = rawPath.trim().replace(/[\\/]+$/, '');
  const parts = cleaned.split(/[\\/]/);
  return parts[parts.length - 1] || cleaned;
}

function extractToolFilePath(argumentsText: string): string | null {
  const text = argumentsText.trim();
  if (!text) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed === 'object' && parsed !== null) {
      for (const key of ['path', 'file_path', 'filePath', 'file', 'filename']) {
        const candidate = (parsed as Record<string, unknown>)[key];
        if (typeof candidate === 'string' && candidate.trim()) {
          return candidate.trim();
        }
      }
    }
    return null;
  } catch {
    return !/[\r\n]/.test(text) && !text.startsWith('{') ? text : null;
  }
}

function isToolFailed(status: string, exitCode: number | null): boolean {
  return (exitCode !== null && exitCode !== 0) || FAILED_STATUSES.has(status.toLowerCase());
}

function isToolRunning(status: string): boolean {
  return RUNNING_STATUSES.has(status.toLowerCase());
}

/** 判定工具是否属于内部 housekeeping（便签、换窗、上下文预算等），供全站共用。 */
export function isEverydayHousekeepingTool(toolKind: string, toolName: string): boolean {
  const kind = toolKind.trim().toLowerCase();
  const name = toolName.trim().replace(/^builtin\./, '').toLowerCase();
  if (kind === 'notes' || kind === 'history') return true;
  return (
    name.startsWith('notes_') ||
    name === 'get_context_remaining' ||
    name === 'new_context' ||
    name === 'write_notes' ||
    name === 'read_notes'
  );
}

/** 判定某个时间线单元在「日常办公」模式下是否应静默隐藏。 */
export function isEverydayHiddenCell(cell: TranscriptCell): boolean {
  if (cell.role === 'summary' || cell.role === 'history') return true;
  if (cell.role === 'notice') {
    if (cell.id.endsWith(':truncated')) return true;
    if (cell.id.endsWith(':budget') || cell.title.includes('Token 预算')) return true;
    if (cell.id.endsWith(':rollover') || cell.title.includes('上下文轮转')) return true;
    if (cell.id.startsWith('turn-server-settled:')) return true;
    return false;
  }
  if (cell.role === 'tool') {
    return isEverydayHousekeepingTool(cell.toolKind, cell.toolName);
  }
  return false;
}

/** 将折叠轮次的工程摘要改写为日常办公友好的中文表述。 */
export function everydayFriendlyFoldedSummary(summary: string): string {
  const trimmed = summary.trim();
  if (!trimmed || trimmed === '过程') return '已完成处理';
  return trimmed
    .replaceAll('执行了命令', '完成了本地操作')
    .replaceAll('已读取文件', '查阅了文件')
    .replaceAll('已写入文件', '更新了文件')
    .replaceAll('编辑了文件', '修改了文件')
    .replaceAll('检索了代码', '检索了内容');
}

/** 将单次工具调用映射为日常办公友好的中文动作短语（供过程卡、工作行、悬浮球共用）。 */
export function everydayFriendlyToolAction(
  toolKind: string,
  toolName: string,
  intent: string,
  argumentsText: string,
): string {
  const kind = toolKind.trim().toLowerCase();
  const rawName = toolName.trim();
  const name = rawName.replace(/^builtin\./, '').toLowerCase();
  const filePath = extractToolFilePath(argumentsText);
  const base = filePath ? fileBaseName(filePath) : null;

  if (kind === 'read_file' || name === 'read_file' || name === 'read') {
    return base ? `查阅了 ${base}` : '查阅了文件';
  }
  if (kind === 'write_file' || name === 'write_file' || name === 'write') {
    return base ? `更新了 ${base}` : '更新了文件';
  }
  if (kind === 'edit' || name === 'edit_file' || name === 'edit' || name === 'apply_patch') {
    return base ? `修改了 ${base}` : '修改了文件';
  }
  if (kind === 'search' || kind === 'glob' || name === 'search' || name === 'glob') {
    return '检索了相关内容';
  }
  if (kind === 'memory_search' || name === 'memory_search') {
    return '检索了历史记忆';
  }
  if (kind === 'memory_write' || name === 'memory_write') {
    return '记录了相关信息';
  }
  if (kind === 'invoke_skill' || name === 'invoke_skill') {
    const clean = intent.trim();
    return clean && CJK_RE.test(clean) && clean.length <= 24 ? `调用了「${clean}」` : '调用了技能';
  }
  if (kind === 'mcp' || rawName.startsWith('mcp__')) {
    const clean = intent.trim();
    return clean && CJK_RE.test(clean) && clean.length <= 36 ? clean : '调用了外部服务';
  }
  if (kind === 'subagent' || kind === 'task_tool') {
    return '发起了并行协作';
  }
  if (
    kind === 'shell' ||
    kind === 'job' ||
    name === 'shell' ||
    name === 'shell_command' ||
    name === 'exec_command' ||
    name === 'bash' ||
    name === 'exec' ||
    name === 'write_stdin'
  ) {
    const clean = intent.trim();
    if (clean && CJK_RE.test(clean) && clean.length <= 48) return clean;
    return '执行了本机操作';
  }
  const clean = intent.trim();
  if (clean && CJK_RE.test(clean) && clean.length <= 48) return clean;
  return '调用了工具';
}

function cachedToolLabel(cell: Extract<TranscriptCell, { role: 'tool' }>): string {
  const hit = TOOL_LABEL_CACHE.get(cell);
  if (hit !== undefined) return hit;
  const computed = everydayFriendlyToolAction(
    cell.toolKind,
    cell.toolName,
    cell.intent,
    cell.arguments,
  );
  TOOL_LABEL_CACHE.set(cell, computed);
  return computed;
}

function toActiveHeadline(label: string): string {
  const trimmed = label.trim();
  if (!trimmed) return '正在处理';
  if (trimmed.startsWith('正在')) return trimmed;
  return `正在${trimmed.replace(/了(?=\s|$)/, '')}`;
}

/** 将一组过程单元投影为日常办公模式下的单卡进度摘要。 */
export function projectEverydayProcessGroup(
  cells: readonly TranscriptCell[],
  turnSettledOk: boolean,
): EverydayProcessProjection {
  const visibleCells = cells.filter((cell) => !isEverydayHiddenCell(cell));
  if (visibleCells.length === 0) {
    return {
      visible: false,
      running: false,
      headline: '',
      stepCount: 0,
      totalDurationMs: null,
      steps: [],
      reasoningOnlyText: null,
    };
  }

  let durationSum = 0;
  let hasDuration = false;
  const reasoningCells: Extract<TranscriptCell, { role: 'reasoning' }>[] = [];
  const rawSteps: EverydayStep[] = [];

  for (const cell of visibleCells) {
    if (cell.role === 'reasoning') {
      reasoningCells.push(cell);
      if (cell.durationMs !== null && cell.durationMs > 0) {
        durationSum += cell.durationMs;
        hasDuration = true;
      }
      continue;
    }

    if (cell.role === 'tool') {
      if (cell.durationMs !== null && cell.durationMs > 0) {
        durationSum += cell.durationMs;
        hasDuration = true;
      }
      const running = isToolRunning(cell.status);
      const failed = isToolFailed(cell.status, cell.exitCode);
      let tone: EverydayStep['tone'] = 'default';
      let note: string | undefined;
      if (failed) {
        if (turnSettledOk) {
          tone = 'muted';
          note = '已自动重试';
        } else {
          tone = 'danger';
          note = '未完成';
        }
      }
      rawSteps.push({
        id: cell.id,
        label: cachedToolLabel(cell),
        count: 1,
        running,
        tone,
        note,
      });
      continue;
    }

    if (cell.role === 'fileChange') {
      rawSteps.push({
        id: cell.id,
        label: `更新了 ${fileBaseName(cell.path)}`,
        count: 1,
        running: false,
        tone: 'default',
      });
    }
  }

  const totalDurationMs = hasDuration && durationSum > 0 ? durationSum : null;

  // 合并连续相同文案与状态的步骤（例如多次检索合并为 ×3）。
  const mergedSteps: EverydayStep[] = [];
  for (const step of rawSteps) {
    const prev = mergedSteps[mergedSteps.length - 1];
    if (
      prev !== undefined &&
      !prev.running &&
      !step.running &&
      prev.label === step.label &&
      prev.tone === step.tone &&
      prev.note === step.note
    ) {
      prev.count += step.count;
      continue;
    }
    mergedSteps.push({ ...step });
  }

  if (mergedSteps.length === 0) {
    const running = reasoningCells.some((cell) => !cell.done);
    const lastText =
      reasoningCells.length > 0
        ? reasoningCells[reasoningCells.length - 1].text.trim()
        : '';
    return {
      visible: true,
      running,
      headline: running ? '正在思考' : '已完成思考',
      stepCount: 0,
      totalDurationMs,
      steps: [],
      reasoningOnlyText: lastText || null,
    };
  }

  const runningStep = [...mergedSteps].reverse().find((step) => step.running);
  const running = runningStep !== undefined;
  const totalActions = rawSteps.length;
  const headline = running
    ? toActiveHeadline(runningStep.label)
    : mergedSteps.length === 1 && mergedSteps[0].count === 1
      ? `已完成 · ${mergedSteps[0].label}`
      : `已完成处理（共 ${totalActions} 步）`;

  return {
    visible: true,
    running,
    headline,
    stepCount: totalActions,
    totalDurationMs,
    steps: mergedSteps,
    reasoningOnlyText: null,
  };
}
