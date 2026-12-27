/*
 * 行内标记的扫描。
 *
 * 与渲染分开：这一层只认文本与位置，产出的记号由渲染层拼成元素。分开的直接原因是
 * 渲染层是 JSX（测试加载器不解析 JSX），而这里正是出过事故的地方，必须能被单测守住。
 *
 * **每次扫描各建一个扫描器**：带 `g` 标志的正则把 `lastIndex` 记在正则对象自己身上，
 * 而强调类记号要递归扫描它的内部文本；共用同一个正则对象时，递归会把 `lastIndex`
 * 改到内层字符串的位置，外层回来继续扫描就从一个更早的位置重新命中同一个记号，
 * 光标不前进、记号无限增长（真机表现为渲染进程内存被吃光、界面卡死）。
 */

/** 行内记号的类别。 */
export type InlineTokenKind = 'image' | 'code' | 'strong' | 'strike' | 'em' | 'link';

/** 一个行内记号。 */
export interface InlineToken {
  /** 记号类别。 */
  kind: InlineTokenKind;
  /** 记号原文（含定界符）。 */
  text: string;
  /** 记号在源文本里的起点。 */
  index: number;
  /** 强调类记号的内部文本；其余类别为空串。 */
  inner: string;
}

/** 行内标记的模式；刻意不带 `g` 标志，扫描器由每次扫描各自新建。 */
export const INLINE_PATTERN =
  /(!\[[^\]]*\]\([^)]+\))|(`[^`]+`)|(\*\*[^*]+\*\*)|(~~[^~]+~~)|(\*[^*]+\*)|(\[[^\]]+\]\([^)]+\))/;

/** 把一个记号分类。 */
export function classifyInlineToken(token: string): InlineTokenKind | null {
  if (token.startsWith('![')) return 'image';
  if (token.startsWith('`')) return 'code';
  if (token.startsWith('**')) return 'strong';
  if (token.startsWith('~~')) return 'strike';
  if (token.startsWith('*')) return 'em';
  if (token.startsWith('[')) return 'link';
  return null;
}

/** 记号的内部文本（去掉定界符）；不适用时为空串。 */
export function inlineTokenInner(token: string, kind: InlineTokenKind): string {
  switch (kind) {
    case 'strong':
      return token.slice(2, -2);
    case 'strike':
      return token.slice(2, -2);
    case 'em':
      return token.slice(1, -1);
    case 'code':
      return token.slice(1, -1);
    default:
      return '';
  }
}

/** 从 `(` 位置起线性匹配对应的 `)`，跳过反斜杠转义；未闭合时返回 -1。 */
function scanBalancedParenEnd(text: string, openIndex: number): number {
  let depth = 0;
  for (let i = openIndex; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '\\' && i + 1 < text.length) {
      i += 1;
      continue;
    }
    if (ch === '(') {
      depth += 1;
    } else if (ch === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** 解析 `[label](url)` 或 `![alt](url)` 形态（支持配对括号），失败返回 null。 */
function matchBracketDestAt(
  text: string,
  start: number,
  isImage: boolean,
): { end: number; label: string; url: string } | null {
  const labelStart = isImage ? start + 2 : start + 1;
  const labelEnd = text.indexOf(']', labelStart);
  if (labelEnd < 0) return null;
  if (!isImage && labelEnd === labelStart) return null;
  if (text[labelEnd + 1] !== '(') return null;
  const parenOpen = labelEnd + 1;
  const parenClose = scanBalancedParenEnd(text, parenOpen);
  if (parenClose <= parenOpen + 1) return null;
  return {
    end: parenClose + 1,
    label: text.slice(labelStart, labelEnd),
    url: text.slice(parenOpen + 1, parenClose),
  };
}

/** 解析一条已切出的 Markdown 链接记号（支持配对括号）。 */
export function parseLinkToken(raw: string): StandaloneLink | null {
  if (!raw.startsWith('[')) return null;
  const matched = matchBracketDestAt(raw, 0, false);
  if (matched === null || matched.end !== raw.length) return null;
  return { label: matched.label, url: matched.url };
}

/** 扫描闭合定界符；要求内部非空。 */
function findSimpleSpanEnd(text: string, start: number, marker: string): number {
  const innerStart = start + marker.length;
  const close = text.indexOf(marker, innerStart);
  if (close <= innerStart) return -1;
  return close + marker.length;
}

/**
 * 扫描一行文本里的行内记号，按出现顺序返回。
 *
 * 采用线性扫描支持括号配对的链接与图片目标（如 `javascript:alert(1)`、含括号的百科地址），
 * 两段记号之间的普通文本由调用方按 `index` 与上一段的结束位置自行补上。
 */
export function scanInline(text: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  let cursor = 0;
  while (cursor < text.length) {
    let kind: InlineTokenKind | null = null;
    let end = -1;
    const ch = text[cursor];
    if (ch === '!' && text[cursor + 1] === '[') {
      const matched = matchBracketDestAt(text, cursor, true);
      if (matched !== null) {
        kind = 'image';
        end = matched.end;
      }
    } else if (ch === '`') {
      const found = findSimpleSpanEnd(text, cursor, '`');
      if (found > cursor) {
        kind = 'code';
        end = found;
      }
    } else if (ch === '*' && text[cursor + 1] === '*') {
      const close = text.indexOf('**', cursor + 2);
      if (close > cursor + 2 && !text.slice(cursor + 2, close).includes('*')) {
        kind = 'strong';
        end = close + 2;
      }
    } else if (ch === '~' && text[cursor + 1] === '~') {
      const close = text.indexOf('~~', cursor + 2);
      if (close > cursor + 2 && !text.slice(cursor + 2, close).includes('~')) {
        kind = 'strike';
        end = close + 2;
      }
    } else if (ch === '*') {
      const found = findSimpleSpanEnd(text, cursor, '*');
      if (found > cursor) {
        kind = 'em';
        end = found;
      }
    } else if (ch === '[') {
      const matched = matchBracketDestAt(text, cursor, false);
      if (matched !== null) {
        kind = 'link';
        end = matched.end;
      }
    }
    if (kind !== null && end > cursor) {
      const raw = text.slice(cursor, end);
      tokens.push({
        kind,
        text: raw,
        index: cursor,
        inner: inlineTokenInner(raw, kind),
      });
      cursor = end;
      continue;
    }
    cursor += 1;
  }
  return tokens;
}

/** 独占一行或一段的 Markdown 链接。 */
export interface StandaloneLink {
  label: string;
  url: string;
}

/** 整行只有一条 Markdown 链接（无前后正文且排除图片语法）时提取标题与地址。 */
export function parseStandaloneLink(raw: string): StandaloneLink | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('[')) return null;
  const tokens = scanInline(trimmed);
  if (tokens.length !== 1 || tokens[0].kind !== 'link') return null;
  if (tokens[0].index !== 0 || tokens[0].text.length !== trimmed.length) return null;
  const parsed = parseLinkToken(trimmed);
  if (parsed === null) return null;
  const label = parsed.label.trim();
  const url = parsed.url.trim();
  if (label.length === 0 || url.length === 0) return null;
  return { label, url };
}

/** 整段由一条或多条独立链接行组成（无混合正文）时按顺序提取全部链接。 */
export function parseStandaloneLinkBlock(text: string): StandaloneLink[] | null {
  const lines = text.split('\n').map((line) => line.trim()).filter((line) => line.length > 0);
  if (lines.length === 0) return null;
  const links: StandaloneLink[] = [];
  for (const line of lines) {
    const parsed = parseStandaloneLink(line);
    if (parsed === null) return null;
    links.push(parsed);
  }
  return links;
}

/** 独占行/段里的单个媒体或附件标记（图片、音频、视频、可下载附件）。 */
export interface StandaloneMediaItem {
  alt: string;
  destination: string;
}

/** 从 `![alt](...)` 的括号内文本提取真实目标（支持尖括号路径与可选标题）。 */
function extractMediaDestination(rawInside: string): string | null {
  const trimmed = rawInside.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.startsWith('<')) {
    const close = trimmed.indexOf('>');
    if (close <= 1) return null;
    const inner = trimmed.slice(1, close).trim();
    return inner.length > 0 ? inner : null;
  }
  // 去掉末尾空白后的 `"标题"` / `'标题'`，保留路径中可能存在的括号与空格。
  const withoutTitle = trimmed.replace(/\s+(?:"[^"]*"|'[^']*')\s*$/, '').trim();
  return withoutTitle.length > 0 ? withoutTitle : null;
}

/**
 * 整行只包含一个或多个 `![alt](dest)`（项间仅允许空白）时按顺序提取全部项。
 * 含任意说明文字或非图片记号时返回 null，避免误吞正文。
 */
export function parseStandaloneMediaLine(raw: string): StandaloneMediaItem[] | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('![')) return null;
  const items: StandaloneMediaItem[] = [];
  let cursor = 0;
  while (cursor < trimmed.length) {
    while (cursor < trimmed.length && /\s/.test(trimmed[cursor])) cursor += 1;
    if (cursor >= trimmed.length) break;
    if (trimmed[cursor] !== '!' || trimmed[cursor + 1] !== '[') return null;
    const matched = matchBracketDestAt(trimmed, cursor, true);
    if (matched === null) return null;
    const destination = extractMediaDestination(matched.url);
    if (destination === null) return null;
    items.push({ alt: matched.label, destination });
    cursor = matched.end;
  }
  return items.length > 0 ? items : null;
}

/** 整段全部由纯媒体/附件行组成时按顺序拍平返回清单。 */
export function parseStandaloneMediaBlock(text: string): StandaloneMediaItem[] | null {
  const lines = text.split('\n').map((line) => line.trim()).filter((line) => line.length > 0);
  if (lines.length === 0) return null;
  const items: StandaloneMediaItem[] = [];
  for (const line of lines) {
    const parsed = parseStandaloneMediaLine(line);
    if (parsed === null) return null;
    items.push(...parsed);
  }
  return items.length > 0 ? items : null;
}
