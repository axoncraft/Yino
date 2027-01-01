import type { TranscriptCell } from './transcript/state';

/**
 * 日常办公模式下的过程投影引擎（纯函数、无 DOM 依赖）。
 *
 * 将研发向的原始过程单元（思考碎片、命令行、便签换窗、路径、毫秒耗时）投影为
 * 面向普通用户的简洁中文进度步骤，绝不改动底层事件流。
 * 对不可变工具单元的结果使用 `WeakMap` 缓存，避免多会话流式重算反复解析 JSON 与拼文案。
 */

const FAILED_STATUSES = new Set([
  'failed',
  'error',
  'rejected',
  'interrupted',
  'cancelled',
  'canceled',
]);
const RUNNING_STATUSES = new Set(['running', 'pending', 'in_progress', 'ongoing', 'started']);
const TOOL_ACTION_CACHE = new WeakMap<TranscriptCell, EverydayToolAction>();

/** 步骤归类：只用于抬头摘要与统计，不进入展示文案。 */
export type EverydayActionCategory = 'read' | 'edit' | 'command' | 'background' | 'search' | 'other';

/** 单次工具调用的结构化中文动作。 */
export interface EverydayToolAction {
  /** 完成态主文案：动作 + 了 + 对象。 */
  label: string;
  /** 进行态主文案：正在 + 动作 + 对象。 */
  activeLabel: string;
  /** 模型原始 intent 等灰色副文案，未做改写；无则为 null。 */
  detail: string | null;
  /** 摘要归类。 */
  category: EverydayActionCategory;
  /** 工具直接改写的文件名（用于与 fileChange 去重）。 */
  changedFile?: string;
}

export interface EverydayStep {
  id: string;
  /** 完成态主文案。 */
  label: string;
  /** 进行态主文案。 */
  activeLabel: string;
  /** 灰色副文案（模型原始 intent），没有为 null。 */
  detail: string | null;
  /** 摘要归类。 */
  category: EverydayActionCategory;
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

function parseToolArguments(argumentsText: string): Record<string, unknown> | null {
  const text = argumentsText.trim();
  if (!text.startsWith('{')) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed === 'object' && parsed !== null) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    return null;
  }
  return null;
}

function extractToolFilePath(argumentsText: string): string | null {
  const text = argumentsText.trim();
  if (!text) return null;
  const parsed = parseToolArguments(argumentsText);
  if (parsed !== null) {
    for (const key of ['path', 'file_path', 'filePath', 'file', 'filename']) {
      const candidate = parsed[key];
      if (typeof candidate === 'string' && candidate.trim()) {
        return candidate.trim();
      }
    }
    return null;
  }
  return !/[\r\n]/.test(text) && !text.startsWith('{') ? text : null;
}

function extractToolArgumentString(argumentsText: string, keys: readonly string[]): string | null {
  const parsed = parseToolArguments(argumentsText);
  if (parsed === null) return null;
  for (const key of keys) {
    const candidate = parsed[key];
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
  }
  return null;
}

function isToolFailed(status: string, exitCode: number | null): boolean {
  return (exitCode !== null && exitCode !== 0) || FAILED_STATUSES.has(status.toLowerCase());
}

function isToolRunning(status: string): boolean {
  return RUNNING_STATUSES.has(status.toLowerCase());
}

/** 中文与拉丁之间留一个半角空格；中文对象直接相连。 */
function joinObject(object: string): string {
  return /^[A-Za-z0-9]/.test(object) ? ` ${object}` : object;
}

function buildAction(
  verb: string,
  object: string,
  detail: string | null,
  category: EverydayActionCategory,
  changedFile?: string,
): EverydayToolAction {
  const tail = object ? joinObject(object) : '';
  const action: EverydayToolAction = {
    label: object ? `${verb}了${tail}` : `${verb}了`,
    activeLabel: object ? `正在${verb}${tail}` : `正在${verb}`,
    detail,
    category,
  };
  if (changedFile !== undefined) action.changedFile = changedFile;
  return action;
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

/**
 * 将单次工具调用映射为结构化的中文动作（主文案 + 灰色副文案）。
 *
 * 主文案固定为「动作了 + 对象」，进行态固定为「正在 + 动作 + 对象」；
 * 模型写的 intent 原样放进 detail 作为副文案，不再直接顶替主文案。
 */
export function everydayToolAction(
  toolKind: string,
  toolName: string,
  intent: string,
  argumentsText: string,
): EverydayToolAction {
  const kind = toolKind.trim().toLowerCase();
  const rawName = toolName.trim();
  const name = rawName.replace(/^builtin\./, '').toLowerCase();
  const detail = intent.trim().length > 0 ? intent.trim() : null;
  const filePath = extractToolFilePath(argumentsText);
  const base = filePath ? fileBaseName(filePath) : null;

  if (name === 'read_image') {
    return buildAction('查看', base ?? '图片', null, 'read');
  }
  if (kind === 'read_file' || name === 'read_file' || name === 'read') {
    return buildAction('查阅', base ?? '文件', null, 'read');
  }
  if (kind === 'write_file' || name === 'write_file' || name === 'write') {
    return buildAction('更新', base ?? '文件', null, 'edit', base ?? undefined);
  }
  if (kind === 'edit' || name === 'edit_file' || name === 'edit' || name === 'apply_patch') {
    return buildAction('修改', base ?? '文件', null, 'edit', base ?? undefined);
  }
  if (kind === 'search' || kind === 'glob' || name === 'search' || name === 'glob') {
    return buildAction('检索', '相关内容', null, 'search');
  }
  if (kind === 'memory_search' || name === 'memory_search') {
    return buildAction('检索', '历史记忆', null, 'other');
  }
  if (kind === 'memory_read' || name === 'memory_read') {
    return buildAction('查看', '历史记忆', null, 'other');
  }
  if (kind === 'memory_write' || name === 'memory_write') {
    return buildAction('记录', '相关信息', null, 'other');
  }
  if (kind === 'invoke_skill' || name === 'invoke_skill') {
    const skill = extractToolArgumentString(argumentsText, ['skill_name', 'skill', 'name']);
    const object = skill ? `技能「${skill}」` : '技能';
    return buildAction('调用', object, detail !== null && detail !== skill ? detail : null, 'other');
  }
  if (kind === 'mcp' || rawName.startsWith('mcp__')) {
    return buildAction('调用', '外部服务', detail, 'other');
  }
  if (
    kind === 'mcp_resource' ||
    name === 'list_mcp_resources' ||
    name === 'read_mcp_resource'
  ) {
    return buildAction('查看', '外部资源', detail, 'other');
  }
  if (name === 'web_search' || name === 'search_web' || name === 'web_search_query') {
    return buildAction('搜索', '网上资料', detail, 'search');
  }
  if (name === 'web_fetch' || name === 'fetch_url' || name === 'scrape_url') {
    return buildAction('读取', '网页', detail, 'other');
  }
  if (kind === 'subagent' || kind === 'task_tool') {
    if (name === 'send_message') return buildAction('发送', '协作消息', detail, 'other');
    if (name === 'list_agents') return buildAction('查看', '并行任务', detail, 'other');
    return buildAction('发起', '并行协作', detail, 'other');
  }
  if (kind === 'goal') {
    if (name === 'goal_create') return buildAction('创建', '目标任务', detail, 'other');
    if (name === 'goal_update') return buildAction('更新', '目标任务', detail, 'other');
    if (name === 'goal_start') return buildAction('启动', '目标任务', detail, 'other');
    if (name === 'goal_cancel') return buildAction('取消', '目标任务', detail, 'other');
    return buildAction('查看', '目标任务', detail, 'other');
  }
  if (kind === 'update_plan' || name === 'update_plan') {
    return buildAction('更新', '任务计划', null, 'other');
  }
  if (kind === 'turn_trace' || name === 'turn_trace') {
    return buildAction('回看', '执行记录', detail, 'other');
  }
  if (
    kind === 'ask_user_question' ||
    name === 'ask_user_question' ||
    name === 'request_user_input'
  ) {
    return buildAction('向你确认', '一件事', detail, 'other');
  }
  if (name === 'write_stdin' || kind === 'write_stdin') {
    return buildAction('等待', '命令输出', detail, 'command');
  }
  if (kind === 'job' || name === 'job_output' || name === 'job_kill') {
    if (name === 'job_kill') return buildAction('停止', '后台任务', null, 'background');
    return buildAction('查看', '后台任务', detail, 'background');
  }
  if (
    kind === 'shell' ||
    name === 'shell' ||
    name === 'shell_command' ||
    name === 'exec_command' ||
    name === 'bash' ||
    name === 'exec'
  ) {
    return buildAction('运行', '命令', detail, 'command');
  }
  if (name.startsWith('cron_')) {
    return buildAction('管理', '定时任务', detail, 'other');
  }
  if (name.startsWith('todo_')) {
    return buildAction('管理', '待办事项', detail, 'other');
  }
  return buildAction('调用', rawName.replace(/^builtin\./, '') || '工具', detail, 'other');
}

function cachedToolAction(cell: Extract<TranscriptCell, { role: 'tool' }>): EverydayToolAction {
  const hit = TOOL_ACTION_CACHE.get(cell);
  if (hit !== undefined) return hit;
  const computed = everydayToolAction(
    cell.toolKind,
    cell.toolName,
    cell.intent,
    cell.arguments,
  );
  TOOL_ACTION_CACHE.set(cell, computed);
  return computed;
}

interface RawStep extends EverydayStep {
  source: 'tool' | 'fileChange';
  fileKey: string | null;
}

/** 将一组过程单元投影为日常办公模式下的单卡进度摘要。 */
export function projectEverydayProcessGroup(
  cells: readonly TranscriptCell[],
  turnSettledOk: boolean,
): EverydayProcessProjection {
  let durationSum = 0;
  let hasDuration = false;
  const reasoningCells: Extract<TranscriptCell, { role: 'reasoning' }>[] = [];
  const rawSteps: RawStep[] = [];
  const changedByTools = new Set<string>();

  for (const cell of cells) {
    if (isEverydayHiddenCell(cell)) continue;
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
      const action = cachedToolAction(cell);
      if (action.changedFile !== undefined) changedByTools.add(action.changedFile);
      const running = isToolRunning(cell.status);
      const failed = isToolFailed(cell.status, cell.exitCode);
      let tone: EverydayStep['tone'] = 'default';
      let note: string | undefined;
      if (failed) {
        if (turnSettledOk) {
          tone = 'muted';
          note = '未成功';
        } else {
          tone = 'danger';
          note = '未完成';
        }
      }
      rawSteps.push({
        id: cell.id,
        label: action.label,
        activeLabel: action.activeLabel,
        detail: action.detail,
        category: action.category,
        count: 1,
        running,
        tone,
        note,
        source: 'tool',
        fileKey: action.changedFile ?? null,
      });
      continue;
    }

    if (cell.role === 'fileChange') {
      const base = fileBaseName(cell.path);
      const action = buildAction('更新', base, null, 'edit');
      rawSteps.push({
        id: cell.id,
        label: action.label,
        activeLabel: action.activeLabel,
        detail: null,
        category: 'edit',
        count: 1,
        running: false,
        tone: 'default',
        source: 'fileChange',
        fileKey: base,
      });
    }
  }

  const steps: RawStep[] = [];
  const seenFileChanges = new Set<string>();
  for (const step of rawSteps) {
    if (step.source === 'fileChange' && step.fileKey !== null) {
      if (changedByTools.has(step.fileKey) || seenFileChanges.has(step.fileKey)) continue;
      seenFileChanges.add(step.fileKey);
    }
    steps.push(step);
  }

  const totalDurationMs = hasDuration && durationSum > 0 ? durationSum : null;
  if (steps.length === 0) {
    const visible = reasoningCells.length > 0;
    if (!visible) {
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
    const running = reasoningCells.some((cell) => !cell.done);
    const lastText = reasoningCells[reasoningCells.length - 1].text.trim();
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

  // 合并重复步骤：同一主副文案与状态只留一行并累计次数，跨相邻项也合并；
  // 不同 intent 的命令主文案相同但副文案不同，不会互相吞并。
  const mergedSteps: EverydayStep[] = [];
  const mergedByKey = new Map<string, number>();
  for (const step of steps) {
    if (!step.running) {
      const key = `${step.label}\u0000${step.activeLabel}\u0000${step.detail ?? ''}\u0000${step.tone}\u0000${step.note ?? ''}`;
      const existingIndex = mergedByKey.get(key);
      if (existingIndex !== undefined) {
        const target = mergedSteps[existingIndex];
        if (!target.running) {
          target.count += step.count;
          continue;
        }
      }
      const next: EverydayStep = {
        id: step.id,
        label: step.label,
        activeLabel: step.activeLabel,
        detail: step.detail,
        category: step.category,
        count: step.count,
        running: step.running,
        tone: step.tone,
      };
      if (step.note !== undefined) next.note = step.note;
      mergedByKey.set(key, mergedSteps.length);
      mergedSteps.push(next);
      continue;
    }
    const next: EverydayStep = {
      id: step.id,
      label: step.label,
      activeLabel: step.activeLabel,
      detail: step.detail,
      category: step.category,
      count: step.count,
      running: step.running,
      tone: step.tone,
    };
    if (step.note !== undefined) next.note = step.note;
    mergedSteps.push(next);
  }

  let runningStep: EverydayStep | undefined;
  for (let index = mergedSteps.length - 1; index >= 0; index -= 1) {
    if (mergedSteps[index].running) {
      runningStep = mergedSteps[index];
      break;
    }
  }
  const running = runningStep !== undefined;
  const totalActions = steps.length;
  const headline = runningStep !== undefined
    ? runningStep.activeLabel
    : mergedSteps.length === 1 && mergedSteps[0].count === 1
      ? `已完成 · ${mergedSteps[0].label}`
      : buildCompletedHeadline(steps, mergedSteps.length);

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

const SUMMARY_ORDER: readonly Exclude<EverydayActionCategory, 'other'>[] = [
  'command',
  'read',
  'edit',
  'search',
  'background',
];

const SUMMARY_PHRASES: Record<Exclude<EverydayActionCategory, 'other'>, (count: number) => string> = {
  command: (count) => `运行了 ${count} 次命令`,
  read: (count) => `查阅了 ${count} 次文件`,
  edit: (count) => `修改了 ${count} 次文件`,
  search: (count) => `检索了 ${count} 次内容`,
  background: (count) => `查看了 ${count} 次后台任务`,
};

function buildCompletedHeadline(steps: readonly RawStep[], mergedCount: number): string {
  const counts = new Map<Exclude<EverydayActionCategory, 'other'>, number>();
  for (const step of steps) {
    if (step.category === 'other') continue;
    counts.set(step.category, (counts.get(step.category) ?? 0) + step.count);
  }
  const fragments = SUMMARY_ORDER.filter((category) => (counts.get(category) ?? 0) > 0)
    .sort(
      (left, right) =>
        (counts.get(right) ?? 0) - (counts.get(left) ?? 0) ||
        SUMMARY_ORDER.indexOf(left) - SUMMARY_ORDER.indexOf(right),
    )
    .slice(0, 2)
    .map((category) => SUMMARY_PHRASES[category](counts.get(category) ?? 0));
  if (fragments.length > 0) return `已完成：${fragments.join(' · ')}`;
  return `已完成 ${mergedCount} 项处理`;
}
