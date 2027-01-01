/*
 * 跨端共用的更新版本号规范化与 Release Notes 结构化解析。
 *
 * 桌面端与移动端更新弹窗共用同一份口径：
 * - 展示版本号统一剥离前导 `v` / `V`（徽标等明确需要 `v` 的位置再自行加一次）；
 * - 自动兜底剥离历史 Release 里混入的安装命令与产物表；
 * - 将 Keep a Changelog 条目拆解为结构化分组，供无 HTML 注入的 JSX 安全渲染。
 */

export type ReleaseNoteTone = 'added' | 'changed' | 'fixed' | 'security' | 'neutral';

export interface ReleaseNoteItem {
  /** 粗体前缀标题（如「桌面端 · 启动体验」）。 */
  lead?: string;
  /** 正文说明。 */
  text: string;
}

export interface ReleaseNoteSection {
  /** 分组标题（已本地化为中文）。 */
  title: string;
  /** 分组视觉语义。 */
  tone: ReleaseNoteTone;
  /** 分组下的条目列表。 */
  items: ReleaseNoteItem[];
}

export interface InlineCodeSegment {
  code: boolean;
  text: string;
}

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

const SECTION_META: Record<string, { title: string; tone: ReleaseNoteTone }> = {
  added: { title: '新增', tone: 'added' },
  新增: { title: '新增', tone: 'added' },
  changed: { title: '变更', tone: 'changed' },
  变更: { title: '变更', tone: 'changed' },
  fixed: { title: '修复', tone: 'fixed' },
  修复: { title: '修复', tone: 'fixed' },
  security: { title: '安全', tone: 'security' },
  安全: { title: '安全', tone: 'security' },
  removed: { title: '移除', tone: 'changed' },
  移除: { title: '移除', tone: 'changed' },
  deprecated: { title: '废弃', tone: 'changed' },
  废弃: { title: '废弃', tone: 'changed' },
};

/** 剥离版本号首尾空白与可选前导 `v` / `V`。 */
export function normalizeVersionTag(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw.trim().replace(/^v+/i, '');
}

/** 从原始 Release 正文中剥离安装说明与折叠产物区。 */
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

function parseNoteItem(rawLine: string): ReleaseNoteItem {
  const body = rawLine.replace(/^[-*]\s+/, '').trim();
  const match = /^\*\*([^*]+)\*\*\s*[:：]\s*(.+)$/.exec(body);
  if (match) {
    return { lead: match[1].trim(), text: match[2].trim() };
  }
  return { text: body };
}

function mapSectionHeading(rawHeading: string): { title: string; tone: ReleaseNoteTone } {
  const clean = rawHeading.replace(/^#{2,4}\s+/, '').trim();
  return SECTION_META[clean.toLowerCase()] ?? { title: clean, tone: 'neutral' };
}

/** 将更新摘要解析为结构化分组（零 HTML 拼接）。 */
export function parseReleaseNotes(raw: string | null | undefined): ReleaseNoteSection[] {
  const summary = extractReleaseSummary(raw);
  if (!summary) return [];

  const sections: ReleaseNoteSection[] = [];
  let current: ReleaseNoteSection | null = null;

  const ensureSection = (): ReleaseNoteSection => {
    if (current === null) {
      current = { title: '', tone: 'neutral', items: [] };
      sections.push(current);
    }
    return current;
  };

  for (const rawLine of summary.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^##\s+/.test(line) && !/^###/.test(line)) {
      // 忽略冗余顶层版本标题（例如 `## Yino v0.3.1` 或 `## [0.3.1] - 2026-12-31`）。
      continue;
    }
    if (/^#{3,4}\s+/.test(line)) {
      const meta = mapSectionHeading(line);
      current = { title: meta.title, tone: meta.tone, items: [] };
      sections.push(current);
      continue;
    }
    if (/^[-*]\s+/.test(line)) {
      ensureSection().items.push(parseNoteItem(line));
      continue;
    }
    ensureSection().items.push({ text: line });
  }

  return sections.filter((section) => section.items.length > 0);
}

/** 将行内反引号拆分为纯文本与代码片段，供安全 JSX 渲染。 */
export function formatInlineCodeParts(text: string): InlineCodeSegment[] {
  const parts: InlineCodeSegment[] = [];
  const regex = /`([^`]+)`/g;
  let cursor = 0;
  let match: RegExpExecArray | null = regex.exec(text);
  while (match !== null) {
    if (match.index > cursor) {
      parts.push({ code: false, text: text.slice(cursor, match.index) });
    }
    parts.push({ code: true, text: match[1] });
    cursor = match.index + match[0].length;
    match = regex.exec(text);
  }
  if (cursor < text.length) {
    parts.push({ code: false, text: text.slice(cursor) });
  }
  return parts;
}
