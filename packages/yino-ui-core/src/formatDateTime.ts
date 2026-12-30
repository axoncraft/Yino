/*
 * 统一日期与时长格式化（单一事实来源）。
 *
 * 规则：
 * - 当天：`HH:mm`
 * - 同年：`MM/DD HH:mm`
 * - 跨年：`YYYY/MM/DD`
 * 月/日/时/分一律两位补零，避免双端出现 `12/5`、`12月24日`、`12-20` 等分裂格式。
 */

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/** 格式化毫秒时间戳；无效或缺失时返回空串。 */
export function formatDateTime(ms: number | null | undefined, nowMs: number = Date.now()): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return '';
  const date = new Date(ms);
  const now = new Date(nowMs);
  const sameYear = date.getFullYear() === now.getFullYear();
  const sameDay =
    sameYear && date.getMonth() === now.getMonth() && date.getDate() === now.getDate();

  const hours = pad2(date.getHours());
  const minutes = pad2(date.getMinutes());
  if (sameDay) return `${hours}:${minutes}`;

  const month = pad2(date.getMonth() + 1);
  const day = pad2(date.getDate());
  if (sameYear) return `${month}/${day} ${hours}:${minutes}`;

  return `${date.getFullYear()}/${month}/${day}`;
}

/** 格式化耗时（毫秒）：<1s 用 ms，<60s 用一位小数秒，>=60s 用分秒。 */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '0ms';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const totalSeconds = Math.round(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return seconds > 0 ? `${minutes}分${seconds}秒` : `${minutes}分`;
}
