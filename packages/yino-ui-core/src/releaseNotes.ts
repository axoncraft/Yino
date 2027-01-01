/*
 * 跨端共用的更新版本号规范化与 Release Notes 摘要提取。
 *
 * 桌面端与移动端更新弹窗共用同一份口径：
 * - 展示版本号统一剥离前导 `v` / `V`（徽标等明确需要 `v` 的位置再自行加一次）；
 * - 提取面向客户端展示的 Markdown 更新摘要，剥离冗余外层标题与安装命令、折叠产物表，
 *   交由 Markdown 预览直接渲染。
 */

const STOP_HEADINGS = [
  '## 安装方式',
  '### 安装方式',
  '## 文件校验',
  '### 文件校验',
  '## 平台支持',
  '### 平台支持',
  '## 平台产物',
  '### 平台产物',
  '<details',
];

const SUMMARY_HEADINGS = new Set([
  '## 更新说明',
  '### 更新说明',
  "## What's Changed",
  "### What's Changed",
]);

/** 剥离版本号首尾空白与可选前导 `v` / `V`。 */
export function normalizeVersionTag(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw.trim().replace(/^v+/i, '');
}

/** 从原始 Release 正文中提取更新摘要 Markdown，并剥离安装说明与折叠产物区。 */
export function extractReleaseSummary(raw: string | null | undefined): string {
  if (!raw) return '';
  const normalized = raw.replace(/\r\n/g, '\n').trim();
  if (!normalized) return '';

  let scope = normalized;
  const sepIdx = scope.indexOf('\n---\n');
  if (sepIdx >= 0 && scope.slice(sepIdx + 5).trimStart().startsWith('<details')) {
    scope = scope.slice(0, sepIdx).trim();
  } else {
    const detailsIdx = scope.indexOf('\n<details');
    if (detailsIdx >= 0) scope = scope.slice(0, detailsIdx).trim();
  }

  const lines = scope.split('\n');
  let startIdx = 0;
  const summaryIdx = lines.findIndex((line) => SUMMARY_HEADINGS.has(line.trim()));
  if (summaryIdx >= 0) {
    startIdx = summaryIdx + 1;
  }

  const kept: string[] = [];
  for (let i = startIdx; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (trimmed === '---' || STOP_HEADINGS.some((prefix) => trimmed.startsWith(prefix))) {
      break;
    }
    kept.push(lines[i]);
  }

  const result = kept.join('\n').trim();
  const nonEmpty = result.split('\n').map((l) => l.trim()).filter(Boolean);
  if (nonEmpty.length === 0) return '';
  if (nonEmpty.length === 1 && nonEmpty[0].startsWith('#')) return '';
  return result;
}
