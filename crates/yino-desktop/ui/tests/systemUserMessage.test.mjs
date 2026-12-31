import assert from 'node:assert/strict';
import test from 'node:test';
import {
  basenameOfPath,
  parseSystemUserMessage,
  systemUserNavLabel,
} from '../../../../packages/yino-ui-core/src/conversation/systemUserMessage.ts';

test('basenameOfPath 同时兼容正斜杠与反斜杠', () => {
  assert.equal(basenameOfPath('data\\logs\\tee\\job-24.shell.log'), 'job-24.shell.log');
  assert.equal(basenameOfPath('logs/tee/job-24.shell.log'), 'job-24.shell.log');
  assert.equal(basenameOfPath('job-24.shell.log'), 'job-24.shell.log');
});

test('解析后台 Shell 任务完成唤醒并剥离内部引导话术', () => {
  const raw = [
    '后台任务已结束，跑完后结果已作为一条新消息送到这里。',
    '请结合下方终态与「完整结果」路径继续处理并向用户汇报。完整输出直接读下方路径；作业终态只在短窗口内可经 builtin.job_output 读取，过期即回收。',
    '',
    '任务已完成（生产者为 shell）：',
    '- 作业引用：00962530-715a-48c0-85f7-b0a0fe111fa0:24',
    '- 终态：completed',
    '- 退出原因：正常结束',
    '- 完整结果：data\\logs\\tee\\job-24.shell.log',
  ].join('\n');

  const event = parseSystemUserMessage(raw, 'desktop');
  assert.ok(event !== null);
  assert.equal(event.kind, 'job');
  assert.equal(event.sourceLabel, '后台任务');
  assert.equal(event.title, '后台任务已完成');
  assert.equal(event.statusText, '正常结束');
  assert.equal(event.tone, 'ok');
  const fileDetail = event.details.find((d) => d.label === '结果文件');
  assert.ok(fileDetail);
  assert.equal(fileDetail.value, 'job-24.shell.log');
  assert.equal(fileDetail.path, 'data\\logs\\tee\\job-24.shell.log');
  assert.equal(event.summary, undefined);
  assert.equal(systemUserNavLabel(raw, 'desktop'), '后台任务已完成 · 正常结束');
});

test('后台 Shell 任务退出码非零与失败/终止分别映射 warning 与 danger', () => {
  const warnRaw = [
    '任务已完成（生产者为 shell）：',
    '- 作业引用：ref-1:22',
    '- 终态：completed',
    '- 退出原因：退出码 1',
    '- 完整结果：logs/tee/job-22.shell.log',
  ].join('\n');
  const warnEvent = parseSystemUserMessage(warnRaw, 'desktop');
  assert.equal(warnEvent?.tone, 'warning');
  assert.equal(warnEvent?.statusText, '退出码 1');

  const failRaw = [
    '任务执行失败（生产者为 shell）：',
    '- 作业引用：ref-1:23',
    '- 终态：failed',
    '- 退出原因：进程异常退出',
  ].join('\n');
  assert.equal(parseSystemUserMessage(failRaw)?.tone, 'danger');
});

test('解析后台 Subagent 与多任务批次', () => {
  const subRaw = [
    '任务已完成（生产者为 subagent）：',
    '- 作业引用：ref-2:8',
    '- 终态：completed',
    '- 退出原因：正常结束',
    '- 结束语：它没有留下结束语。',
  ].join('\n');
  const subEvent = parseSystemUserMessage(subRaw, 'desktop');
  assert.equal(subEvent?.kind, 'subagent');
  assert.equal(subEvent?.title, '协作子代理已完成');
  assert.equal(subEvent?.summary, undefined);

  const batchRaw = [
    '后台任务已结束，跑完后结果已作为一条新消息送到这里。',
    '',
    '任务已完成（生产者为 shell）：',
    '- 作业引用：ref-3:1',
    '- 终态：completed',
    '- 退出原因：正常结束',
    '- 完整结果：logs/job-1.log',
    '',
    '任务执行失败（生产者为 shell）：',
    '- 作业引用：ref-3:2',
    '- 终态：failed',
    '- 退出原因：退出码 2',
    '',
    '另有 3 个后台作业已完成，请用 job_output 逐个读取。',
  ].join('\n');
  const batchEvent = parseSystemUserMessage(batchRaw, 'desktop');
  assert.equal(batchEvent?.title, '5 项后台任务已结束');
  assert.equal(batchEvent?.statusText, '1 项完成 · 1 项异常');
  assert.equal(batchEvent?.tone, 'warning');
});

test('解析定时任务完成唤醒并智能提炼 EXIT 码与终态', () => {
  const exit1 = [
    '定时任务「ep12-douyin-comments-verify」已执行完成。',
    '任务 ID：cron-052d2455876cb300',
    '运行 ID：cron-run-0a76b0537a1bd4a2',
    '',
    '结果摘要：',
    'EXIT=1',
  ].join('\n');
  const e1 = parseSystemUserMessage(exit1, 'cron');
  assert.equal(e1?.kind, 'cron');
  assert.equal(e1?.sourceLabel, '定时提醒');
  assert.equal(e1?.title, '定时任务「ep12-douyin-comments-verify」');
  assert.equal(e1?.statusText, '退出码 1');
  assert.equal(e1?.tone, 'warning');
  assert.equal(e1?.summary, undefined);
  assert.equal(systemUserNavLabel(exit1, 'cron'), '定时任务「ep12-douyin-comments-verify」 · 退出码 1');

  const exit0 = [
    '定时任务「daily-check」已执行完成。',
    '任务 ID：cron-1',
    '运行 ID：cron-run-1',
    '',
    '结果摘要：',
    'EXIT=0',
  ].join('\n');
  const e0 = parseSystemUserMessage(exit0, 'cron');
  assert.equal(e0?.statusText, '执行成功');
  assert.equal(e0?.tone, 'ok');

  const failed = [
    '定时任务「sync」已执行完成。',
    '任务 ID：cron-2',
    '运行 ID：cron-run-2',
    '本次执行失败，失败原因见运行记录。',
  ].join('\n');
  assert.equal(parseSystemUserMessage(failed, 'cron')?.tone, 'danger');

  const stopped = [
    '定时任务「sync」已执行完成。',
    '任务 ID：cron-3',
    '运行 ID：cron-run-3',
    '本次运行已按用户请求停止，未产生结果。',
  ].join('\n');
  assert.equal(parseSystemUserMessage(stopped, 'cron')?.statusText, '已停止');
  assert.equal(parseSystemUserMessage(stopped, 'cron')?.tone, 'warning');
});

test('解析定时任务触发正文、Goal 通知与系统提醒', () => {
  const cronTrigger = [
    '这是用户级 Agent Cron 定时任务。必须遵守：不得创建、修改 cron。',
    '',
    '任务名称：晨间简报',
    '任务 ID：cron-morning',
    '计划表达式：0 9 * * *',
    '显式 skills：无显式 skills',
    '',
    '任务正文：',
    '汇总今日待办事项。',
  ].join('\n');
  const ct = parseSystemUserMessage(cronTrigger, 'cron');
  assert.equal(ct?.kind, 'cron');
  assert.equal(ct?.sourceLabel, '定时触发');
  assert.equal(ct?.summary, '汇总今日待办事项。');

  const goalEnd = [
    '后台 Goal 阶段结束',
    '来源：一次性 Goal',
    'Goal：整理周报',
    '目标：汇总本周进展',
    'Goal 状态：Completed',
    '本阶段：成功',
    '结果：已完成全部章节。',
    '结果文档：reports/week.md；reports/summary.txt',
  ].join('\n');
  const ge = parseSystemUserMessage(goalEnd, 'system');
  assert.equal(ge?.kind, 'goal');
  assert.equal(ge?.statusText, '阶段成功');
  assert.equal(ge?.tone, 'ok');
  assert.equal(ge?.details.filter((d) => d.label === '结果文档').length, 2);

  const sysNotice = '系统通知：索引已重建\n所有历史文档已完成同步。';
  const sn = parseSystemUserMessage(sysNotice, 'system');
  assert.equal(sn?.kind, 'notification');
  assert.equal(sn?.title, '索引已重建');
  assert.equal(sn?.summary, '所有历史文档已完成同步。');
});

test('解析运行时包装与非人类渠道兜底', () => {
  const note = parseSystemUserMessage('<runtime-note kind="tool-feedback">\n请检查参数\n</runtime-note>');
  assert.equal(note?.kind, 'system');
  assert.equal(note?.summary, '请检查参数');

  const hook = parseSystemUserMessage('PR #42 已合并\n流水线全部通过', 'webhook');
  assert.equal(hook?.kind, 'webhook');
  assert.equal(hook?.sourceLabel, '外部触发');
  assert.equal(hook?.title, 'PR #42 已合并');
});

test('防误伤：普通用户消息一律返回 null', () => {
  assert.equal(parseSystemUserMessage('帮我改一下定时任务「周报」的文案', 'desktop'), null);
  assert.equal(parseSystemUserMessage('定时任务「周报」帮我改下', 'desktop'), null);
  assert.equal(parseSystemUserMessage('后台任务已结束了吗', 'desktop'), null);
  assert.equal(parseSystemUserMessage('系统通知：帮我写句文案', 'desktop'), null);
  assert.equal(systemUserNavLabel('你好，今天天气怎么样', 'desktop'), null);
});
