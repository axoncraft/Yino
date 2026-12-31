/*
 * 非用户 / 系统来源消息识别与结构化解析器（纯函数，零 DOM 依赖）。
 *
 * 后端的后台任务完成唤醒、协作子代理完成、定时任务回执/触发、目标执行/阶段进展、
 * 系统提醒、Webhook 与内部运行时提示均以 `role: 'user'` 的形式进入对话时间线。
 * 本模块在日常办公与软件工程双模式下将它们统一解析为结构化事件摘要，避免以用户气泡
 * 原样铺开 UUID、日志全路径与面向模型的内部提示词。
 *
 * 性能约束：对普通用户消息保持 O(1) 快路径，先做渠道与精确前缀判断，未命中直接返回 null。
 */

export type SystemEventKind =
  | 'job'
  | 'subagent'
  | 'cron'
  | 'goal'
  | 'notification'
  | 'webhook'
  | 'system';

export type SystemEventTone = 'ok' | 'warning' | 'danger' | 'neutral';

export interface SystemEventDetail {
  label: string;
  value: string;
  /** 若为可打开的文件/日志路径，保留完整路径供点击打开。 */
  path?: string;
  /** 编号类字段使用等宽字体呈现。 */
  mono?: boolean;
  /** 多行摘要或任务正文。 */
  multiline?: boolean;
}

export interface SystemUserEvent {
  kind: SystemEventKind;
  sourceLabel: string;
  title: string;
  statusText?: string;
  summary?: string;
  tone: SystemEventTone;
  details: SystemEventDetail[];
  rawText: string;
}

const NON_HUMAN_CHANNELS = new Set(['system', 'cron', 'goal', 'agent', 'webhook', 'internal']);

const JOB_WAKE_PREFIX = '后台任务已结束，跑完后结果已作为一条新消息送到这里。';
const CRON_TRIGGER_PREFIX = '这是用户级 Agent Cron 定时任务。';
const GOAL_PHASE_END_PREFIX = '后台 Goal 阶段结束\n';
const GOAL_EXECUTION_PREFIX = '执行已承诺的 Goal，';
const SYSTEM_NOTICE_PREFIX = '系统通知：';

const JOB_TERMINAL_LABELS: Record<string, { label: string; tone: SystemEventTone }> = {
  任务已完成: { label: '已完成', tone: 'ok' },
  任务未被接受: { label: '未被接受', tone: 'danger' },
  任务执行失败: { label: '执行失败', tone: 'danger' },
  任务已被终止: { label: '已终止', tone: 'warning' },
  任务已因墙钟超时被终止: { label: '执行超时', tone: 'warning' },
  任务已因空闲超时被终止: { label: '无响应已终止', tone: 'warning' },
};

const JOB_HEADER_RE =
  /^(任务已完成|任务未被接受|任务执行失败|任务已被终止|任务已因墙钟超时被终止|任务已因空闲超时被终止)（生产者为 (shell|subagent)）：$/;
const JOB_MERGED_RE = /^另有\s+(\d+)\s+个后台作业已完成，请用\s+job_output\s+逐个读取。$/;
const CRON_WAKE_HEAD_RE = /^定时任务「(.+?)」已执行完成。/;
const EXIT_CODE_ONLY_RE = /^EXIT=(\d+)$/i;
const RUNTIME_NOTE_RE = /^<runtime-note(?:\s+kind="([^"]*)")?\s*>([\s\S]*?)<\/runtime-note>$/;
const CHECKPOINT_RE = /^<conversation-checkpoint>([\s\S]*?)<\/conversation-checkpoint>$/;

const NO_FINAL_MESSAGE = '它没有留下结束语。';

/** 取路径末段文件名，兼容 `/` 与 `\`。 */
export function basenameOfPath(filePath: string): string {
  const trimmed = filePath.trim();
  const lastSlash = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
  if (lastSlash < 0 || lastSlash === trimmed.length - 1) return trimmed;
  return trimmed.slice(lastSlash + 1);
}

/** 截断单行预览文案。 */
function singleLineExcerpt(text: string, maxChars = 80): string {
  const firstLine = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (!firstLine) return '';
  return firstLine.length > maxChars ? `${firstLine.slice(0, maxChars - 1)}…` : firstLine;
}

/** 识别非用户/系统消息并解析为结构化事件；普通用户消息返回 null。 */
export function parseSystemUserMessage(
  text: string,
  channel?: string | null,
): SystemUserEvent | null {
  const trimmed = text.trim();
  if (trimmed.length === 0) return null;

  const normalizedChannel = (channel ?? '').trim().toLowerCase();
  const isNonHumanChannel = NON_HUMAN_CHANNELS.has(normalizedChannel);

  // 1) 后台任务完成唤醒（含裸 CompletionNoticeBatch）
  if (trimmed.startsWith(JOB_WAKE_PREFIX) || trimmed.startsWith('任务')) {
    const parsedJob = parseJobWake(trimmed, text);
    if (parsedJob !== null) return parsedJob;
  }

  // 2) 定时任务完成唤醒
  if (trimmed.startsWith('定时任务「')) {
    const parsedCron = parseCronWake(trimmed, text);
    if (parsedCron !== null) return parsedCron;
  }

  // 3) 定时任务执行触发正文
  if (trimmed.startsWith(CRON_TRIGGER_PREFIX)) {
    const parsedTrigger = parseCronTrigger(trimmed, text);
    if (parsedTrigger !== null) return parsedTrigger;
  }

  // 4) 目标阶段完成通知
  if (trimmed.startsWith(GOAL_PHASE_END_PREFIX)) {
    const parsedGoalEnd = parseGoalPhaseEnd(trimmed, text);
    if (parsedGoalEnd !== null) return parsedGoalEnd;
  }

  // 5) 目标执行触发正文
  if (trimmed.startsWith(GOAL_EXECUTION_PREFIX)) {
    const parsedGoalExec = parseGoalExecution(trimmed, text);
    if (parsedGoalExec !== null) return parsedGoalExec;
  }

  // 6) 系统通知唤醒
  if (trimmed.startsWith(SYSTEM_NOTICE_PREFIX)) {
    if (normalizedChannel === 'system' || trimmed.includes('\n')) {
      return parseSystemNotification(trimmed, text);
    }
  }

  // 7) 运行时内部包装兜底
  if (trimmed.startsWith('<runtime-note') || trimmed.startsWith('<conversation-checkpoint>')) {
    const parsedRuntime = parseRuntimeWrapper(trimmed, text);
    if (parsedRuntime !== null) return parsedRuntime;
  }

  // 8) 其余非人类渠道兜底
  if (isNonHumanChannel) {
    return parseFallbackNonHumanChannel(trimmed, text, normalizedChannel);
  }

  return null;
}

/** 供消息导航条使用的单行简洁标题；普通用户消息返回 null。 */
export function systemUserNavLabel(text: string, channel?: string | null): string | null {
  const event = parseSystemUserMessage(text, channel);
  if (event === null) return null;
  return event.statusText ? `${event.title} · ${event.statusText}` : event.title;
}

interface ParsedNotice {
  headKey: string;
  producer: 'shell' | 'subagent';
  jobRef: string;
  terminal: string;
  exitReason: string;
  artifactRef: string;
  mailboxRef: string;
  bodyLabel: string;
  body: string;
}

function parseJobWake(trimmed: string, rawText: string): SystemUserEvent | null {
  const hasWakePrefix = trimmed.startsWith(JOB_WAKE_PREFIX);
  const lines = trimmed.split(/\r?\n/);

  let startIndex = 0;
  if (hasWakePrefix) {
    const found = lines.findIndex((line) => JOB_HEADER_RE.test(line.trim()));
    if (found < 0) {
      return {
        kind: 'job',
        sourceLabel: '后台任务',
        title: '后台任务已结束',
        tone: 'neutral',
        details: [{ label: '说明', value: trimmed, multiline: true }],
        rawText,
      };
    }
    startIndex = found;
  } else {
    if (!JOB_HEADER_RE.test(lines[0].trim())) return null;
    if (!lines.slice(1, 6).some((line) => line.trim().startsWith('- 作业引用：'))) return null;
  }

  const notices: ParsedNotice[] = [];
  let mergedCount = 0;
  let current: ParsedNotice | null = null;
  let readingBody = false;

  for (let i = startIndex; i < lines.length; i += 1) {
    const rawLine = lines[i];
    const line = rawLine.trim();
    const headerMatch = JOB_HEADER_RE.exec(line);
    if (headerMatch !== null) {
      if (current !== null) notices.push(current);
      current = {
        headKey: headerMatch[1],
        producer: headerMatch[2] === 'subagent' ? 'subagent' : 'shell',
        jobRef: '',
        terminal: '',
        exitReason: '',
        artifactRef: '',
        mailboxRef: '',
        bodyLabel: '',
        body: '',
      };
      readingBody = false;
      continue;
    }

    const mergedMatch = JOB_MERGED_RE.exec(line);
    if (mergedMatch !== null) {
      mergedCount = Number.parseInt(mergedMatch[1], 10) || 0;
      readingBody = false;
      continue;
    }

    if (current === null) continue;

    if (line.startsWith('- 作业引用：')) {
      current.jobRef = line.slice('- 作业引用：'.length).trim();
      readingBody = false;
    } else if (line.startsWith('- 终态：')) {
      current.terminal = line.slice('- 终态：'.length).trim();
      readingBody = false;
    } else if (line.startsWith('- 退出原因：')) {
      current.exitReason = line.slice('- 退出原因：'.length).trim();
      readingBody = false;
    } else if (line.startsWith('- 完整结果：')) {
      current.artifactRef = line.slice('- 完整结果：'.length).trim();
      readingBody = false;
    } else if (line.startsWith('- 待读 mailbox：')) {
      current.mailboxRef = line.slice('- 待读 mailbox：'.length).trim();
      readingBody = false;
    } else if (line.startsWith('除非你再给它发消息，否则它不会做更多工作。')) {
      readingBody = false;
    } else if (line.startsWith('- 结束语：')) {
      current.bodyLabel = '结束语';
      current.body = line.slice('- 结束语：'.length).trim();
      readingBody = true;
    } else if (line.startsWith('- 摘要：')) {
      current.bodyLabel = '摘要';
      current.body = line.slice('- 摘要：'.length).trim();
      readingBody = true;
    } else if (readingBody && line.length > 0) {
      current.body = current.body.length > 0 ? `${current.body}\n${rawLine}` : rawLine;
    }
  }
  if (current !== null) notices.push(current);

  if (notices.length === 0) return null;

  if (notices.length === 1 && mergedCount === 0) {
    const notice = notices[0];
    const isSubagent = notice.producer === 'subagent';
    const meta = JOB_TERMINAL_LABELS[notice.headKey] ?? { label: '已结束', tone: 'neutral' as const };
    let tone = meta.tone;
    if (tone === 'ok' && /退出码\s*[1-9]\d*/.test(notice.exitReason)) {
      tone = 'warning';
    }
    const cleanBody =
      notice.body === NO_FINAL_MESSAGE || notice.body.length === 0 ? '' : notice.body.trim();
    const details: SystemEventDetail[] = [
      { label: '执行类型', value: isSubagent ? '协作子代理' : '后台命令' },
    ];
    if (notice.exitReason.length > 0) {
      details.push({ label: '运行状态', value: notice.exitReason });
    }
    if (notice.artifactRef.length > 0) {
      details.push({
        label: '结果文件',
        value: basenameOfPath(notice.artifactRef),
        path: notice.artifactRef,
      });
    }
    if (notice.jobRef.length > 0) {
      details.push({ label: '作业编号', value: notice.jobRef, mono: true });
    }
    if (cleanBody.length > 0) {
      details.push({
        label: notice.bodyLabel || (isSubagent ? '结束语' : '摘要'),
        value: cleanBody,
        multiline: true,
      });
    }

    return {
      kind: isSubagent ? 'subagent' : 'job',
      sourceLabel: isSubagent ? '协作任务' : '后台任务',
      title: isSubagent ? `协作子代理${meta.label}` : `后台任务${meta.label}`,
      statusText: notice.exitReason.length > 0 ? notice.exitReason : undefined,
      summary: cleanBody.length > 0 ? singleLineExcerpt(cleanBody) : undefined,
      tone,
      details,
      rawText,
    };
  }

  // 多条任务批次
  const allSubagent = notices.every((item) => item.producer === 'subagent');
  const total = notices.length + mergedCount;
  let okCount = 0;
  let badCount = 0;
  const details: SystemEventDetail[] = [];
  for (let i = 0; i < notices.length; i += 1) {
    const notice = notices[i];
    const meta = JOB_TERMINAL_LABELS[notice.headKey] ?? { label: '已结束', tone: 'neutral' as const };
    const isOk = meta.tone === 'ok' && !/退出码\s*[1-9]\d*/.test(notice.exitReason);
    if (isOk) okCount += 1;
    else badCount += 1;
    const prefix = notice.producer === 'subagent' ? '子代理' : '命令';
    const desc = notice.exitReason ? `${prefix}${meta.label} · ${notice.exitReason}` : `${prefix}${meta.label}`;
    details.push({
      label: `任务 ${i + 1}`,
      value: desc,
    });
    if (notice.artifactRef.length > 0) {
      details.push({
        label: `结果 ${i + 1}`,
        value: basenameOfPath(notice.artifactRef),
        path: notice.artifactRef,
      });
    }
  }
  if (mergedCount > 0) {
    details.push({ label: '其余任务', value: `另有 ${mergedCount} 项后台任务已完成` });
  }

  return {
    kind: allSubagent ? 'subagent' : 'job',
    sourceLabel: allSubagent ? '协作任务' : '后台任务',
    title: allSubagent ? `${total} 项协作任务已结束` : `${total} 项后台任务已结束`,
    statusText: badCount > 0 ? `${okCount} 项完成 · ${badCount} 项异常` : '全部完成',
    tone: badCount > 0 ? 'warning' : 'ok',
    details,
    rawText,
  };
}

function parseCronWake(trimmed: string, rawText: string): SystemUserEvent | null {
  const headMatch = CRON_WAKE_HEAD_RE.exec(trimmed);
  if (headMatch === null) return null;
  if (!trimmed.includes('任务 ID：') && !trimmed.includes('运行 ID：')) return null;

  const jobName = headMatch[1].trim();
  const jobIdMatch = /^任务 ID：(.+)$/m.exec(trimmed);
  const runIdMatch = /^运行 ID：(.+)$/m.exec(trimmed);
  const jobId = jobIdMatch?.[1].trim() ?? '';
  const runId = runIdMatch?.[1].trim() ?? '';

  const isFailed = trimmed.includes('本次执行失败，失败原因见运行记录。');
  const isInterrupted = trimmed.includes('本次运行已按用户请求停止，未产生结果。');

  let excerpt = '';
  const summaryIdx = trimmed.indexOf('结果摘要：\n');
  if (summaryIdx >= 0) {
    excerpt = trimmed
      .slice(summaryIdx + '结果摘要：\n'.length)
      .replace(/\n（摘要已截断，完整内容请查询运行记录。）\s*$/, '')
      .trim();
  }

  let tone: SystemEventTone = 'ok';
  let statusText = '已完成';
  let summary: string | undefined;

  if (isFailed) {
    tone = 'danger';
    statusText = '执行失败';
    summary = excerpt.length > 0 ? singleLineExcerpt(excerpt) : undefined;
  } else if (isInterrupted) {
    tone = 'warning';
    statusText = '已停止';
    summary = excerpt.length > 0 ? singleLineExcerpt(excerpt) : undefined;
  } else {
    const exitMatch = EXIT_CODE_ONLY_RE.exec(excerpt);
    if (exitMatch !== null) {
      const code = Number.parseInt(exitMatch[1], 10);
      if (code === 0) {
        tone = 'ok';
        statusText = '执行成功';
      } else {
        tone = 'warning';
        statusText = `退出码 ${code}`;
      }
    } else if (excerpt.length > 0) {
      summary = singleLineExcerpt(excerpt);
    }
  }

  const details: SystemEventDetail[] = [
    { label: '任务名称', value: jobName },
    { label: '执行状态', value: statusText },
  ];
  if (jobId.length > 0) details.push({ label: '任务编号', value: jobId, mono: true });
  if (runId.length > 0) details.push({ label: '运行编号', value: runId, mono: true });
  if (excerpt.length > 0) {
    details.push({ label: '结果摘要', value: excerpt, multiline: true });
  }

  return {
    kind: 'cron',
    sourceLabel: '定时提醒',
    title: `定时任务「${jobName}」`,
    statusText,
    summary,
    tone,
    details,
    rawText,
  };
}

function parseCronTrigger(trimmed: string, rawText: string): SystemUserEvent | null {
  if (!trimmed.includes('任务名称：')) return null;
  const name = /^任务名称：(.+)$/m.exec(trimmed)?.[1].trim() ?? '未命名任务';
  const jobId = /^任务 ID：(.+)$/m.exec(trimmed)?.[1].trim() ?? '';
  const schedule = /^计划表达式：(.+)$/m.exec(trimmed)?.[1].trim() ?? '';
  const skills = /^显式 skills：(.+)$/m.exec(trimmed)?.[1].trim() ?? '';
  const bodyIdx = trimmed.indexOf('任务正文：\n');
  const body = bodyIdx >= 0 ? trimmed.slice(bodyIdx + '任务正文：\n'.length).trim() : '';

  const details: SystemEventDetail[] = [];
  if (schedule.length > 0) details.push({ label: '计划表达式', value: schedule, mono: true });
  if (skills.length > 0 && skills !== '无显式 skills') {
    details.push({ label: '关联技能', value: skills });
  }
  if (jobId.length > 0) details.push({ label: '任务编号', value: jobId, mono: true });
  if (body.length > 0) details.push({ label: '任务指令', value: body, multiline: true });

  return {
    kind: 'cron',
    sourceLabel: '定时触发',
    title: `定时任务「${name}」`,
    statusText: schedule.length > 0 ? schedule : '自动触发',
    summary: body.length > 0 ? singleLineExcerpt(body) : undefined,
    tone: 'neutral',
    details,
    rawText,
  };
}

function parseGoalPhaseEnd(trimmed: string, rawText: string): SystemUserEvent | null {
  if (!trimmed.includes('Goal：')) return null;
  const source = /^来源：(.+)$/m.exec(trimmed)?.[1].trim() ?? '';
  const title = /^Goal：(.+)$/m.exec(trimmed)?.[1].trim() ?? '未命名目标';
  const objective = /^目标：(.+)$/m.exec(trimmed)?.[1].trim() ?? '';
  const phase = /^本阶段：(.+)$/m.exec(trimmed)?.[1].trim() ?? '';
  const result = /^结果：([\s\S]*?)(?:\n结果文档：|$)/m.exec(trimmed)?.[1].trim() ?? '';
  const artifactsRaw = /^结果文档：(.+)$/m.exec(trimmed)?.[1].trim() ?? '';

  const tone: SystemEventTone =
    phase === '成功' ? 'ok' : phase === '失败' ? 'danger' : 'neutral';
  const statusText =
    phase === '成功' ? '阶段成功' : phase === '失败' ? '阶段失败' : '阶段结束';

  const details: SystemEventDetail[] = [];
  if (source.length > 0) details.push({ label: '来源', value: source });
  if (objective.length > 0) details.push({ label: '目标说明', value: objective });
  if (result.length > 0) details.push({ label: '执行结果', value: result, multiline: true });
  if (artifactsRaw.length > 0) {
    for (const ref of artifactsRaw.split('；').map((item) => item.trim()).filter(Boolean)) {
      details.push({ label: '结果文档', value: basenameOfPath(ref), path: ref });
    }
  }

  return {
    kind: 'goal',
    sourceLabel: '目标进展',
    title: `目标「${title}」`,
    statusText,
    summary: result.length > 0 ? singleLineExcerpt(result) : undefined,
    tone,
    details,
    rawText,
  };
}

function parseGoalExecution(trimmed: string, rawText: string): SystemUserEvent | null {
  if (!trimmed.includes('标题：')) return null;
  const title = /^标题：(.+)$/m.exec(trimmed)?.[1].trim() ?? '未命名目标';
  const objective = /^目标：(.+)$/m.exec(trimmed)?.[1].trim() ?? '';
  const steps = /执行步骤：\n([\s\S]*?)(?:\n验收标准：|$)/.exec(trimmed)?.[1].trim() ?? '';
  const acceptanceIdx = trimmed.indexOf('验收标准：\n');
  const acceptance =
    acceptanceIdx >= 0 ? trimmed.slice(acceptanceIdx + '验收标准：\n'.length).trim() : '';

  const details: SystemEventDetail[] = [];
  if (objective.length > 0) details.push({ label: '目标说明', value: objective });
  if (steps.length > 0) details.push({ label: '执行步骤', value: steps, multiline: true });
  if (acceptance.length > 0) details.push({ label: '验收标准', value: acceptance, multiline: true });

  return {
    kind: 'goal',
    sourceLabel: '目标执行',
    title: `目标「${title}」`,
    statusText: '自动执行',
    summary: objective.length > 0 ? singleLineExcerpt(objective) : undefined,
    tone: 'neutral',
    details,
    rawText,
  };
}

function parseSystemNotification(trimmed: string, rawText: string): SystemUserEvent {
  const withoutPrefix = trimmed.slice(SYSTEM_NOTICE_PREFIX.length);
  const nlIdx = withoutPrefix.indexOf('\n');
  const title = (nlIdx >= 0 ? withoutPrefix.slice(0, nlIdx) : withoutPrefix).trim() || '系统提醒';
  const body = nlIdx >= 0 ? withoutPrefix.slice(nlIdx + 1).trim() : '';
  const probe = `${title} ${body}`;
  let tone: SystemEventTone = 'neutral';
  if (/失败|错误|异常/.test(probe)) tone = 'danger';
  else if (/中断|超时|警告|暂停/.test(probe)) tone = 'warning';
  else if (/完成|成功|通过/.test(probe)) tone = 'ok';

  const details: SystemEventDetail[] = [];
  if (body.length > 0) details.push({ label: '提醒内容', value: body, multiline: true });

  return {
    kind: 'notification',
    sourceLabel: '系统提醒',
    title,
    summary: body.length > 0 ? singleLineExcerpt(body) : undefined,
    tone,
    details,
    rawText,
  };
}

function parseRuntimeWrapper(trimmed: string, rawText: string): SystemUserEvent | null {
  const noteMatch = RUNTIME_NOTE_RE.exec(trimmed);
  if (noteMatch !== null) {
    const noteKind = (noteMatch[1] ?? '').trim();
    const body = noteMatch[2].trim();
    return {
      kind: 'system',
      sourceLabel: '系统提示',
      title: noteKind.length > 0 ? `系统提示（${noteKind}）` : '系统提示',
      summary: body.length > 0 ? singleLineExcerpt(body) : undefined,
      tone: 'neutral',
      details: body.length > 0 ? [{ label: '详细内容', value: body, multiline: true }] : [],
      rawText,
    };
  }
  const cpMatch = CHECKPOINT_RE.exec(trimmed);
  if (cpMatch !== null) {
    const body = cpMatch[1]
      .replace(/<\/?facts>/g, '')
      .trim();
    return {
      kind: 'system',
      sourceLabel: '系统提示',
      title: '上下文交接摘要',
      summary: body.length > 0 ? singleLineExcerpt(body) : undefined,
      tone: 'neutral',
      details: body.length > 0 ? [{ label: '交接内容', value: body, multiline: true }] : [],
      rawText,
    };
  }
  return null;
}

function parseFallbackNonHumanChannel(
  trimmed: string,
  rawText: string,
  channel: string,
): SystemUserEvent {
  let kind: SystemEventKind = 'system';
  let sourceLabel = '系统事件';
  if (channel === 'system') {
    kind = 'notification';
    sourceLabel = '系统提醒';
  } else if (channel === 'cron') {
    kind = 'cron';
    sourceLabel = '定时触发';
  } else if (channel === 'webhook') {
    kind = 'webhook';
    sourceLabel = '外部触发';
  } else if (channel === 'agent') {
    kind = 'subagent';
    sourceLabel = '任务委派';
  } else if (channel === 'goal') {
    kind = 'goal';
    sourceLabel = '目标执行';
  }

  const title = singleLineExcerpt(trimmed, 64) || sourceLabel;
  const hasMore = trimmed.includes('\n') || trimmed.length > 64;
  return {
    kind,
    sourceLabel,
    title,
    tone: 'neutral',
    details: hasMore ? [{ label: '详细内容', value: trimmed, multiline: true }] : [],
    rawText,
  };
}
