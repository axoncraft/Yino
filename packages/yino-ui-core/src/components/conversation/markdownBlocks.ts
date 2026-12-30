import { isImagePath } from './localImage';
import {
  parseStandaloneMediaBlock,
  parseStandaloneMediaLine,
  type StandaloneMediaItem,
} from './markdownInlineScan';

/*
 * Markdown 块级解析纯函数层（无 React 依赖，供单测直接验证）：
 * - 每个 Block 携带精确的源切片 `raw`，供流式渲染按块做 O(1) 相等跳过；
 * - 表格支持转义竖线 `\|`、行内代码内竖线、左/中/右对齐解析、行列归一，
 *   以及零 DOM 测量的解析期列宽分类（compact / label / prose）；
 * - 标题支持 H1-H6；任务列表修复全未勾选时丢失复选框的问题；
 * - 引用块支持 GitHub 风格 callout（NOTE/TIP/IMPORTANT/WARNING/CAUTION）并合并段落。
 */

export type TableAlign = 'left' | 'center' | 'right';
export type TableColumnKind = 'compact' | 'label' | 'prose';
export type CalloutTone = 'note' | 'tip' | 'important' | 'warning' | 'caution';

export interface TableColumnLayout {
  kinds: TableColumnKind[];
  /** 每列占表宽的百分比（总和为 100），写入 `<colgroup><col style={{ width }} />`。 */
  widthPercents: number[];
  /** 表格整体最小宽度（像素）：窄屏或列数过多时触发受控横向滚动，避免列被压扁。 */
  minWidthPx: number;
}

export interface Block {
  kind: 'paragraph' | 'heading' | 'list' | 'quote' | 'code' | 'table' | 'divider' | 'media';
  /** 当前块的源文本切片，流式期间未变化的块据此跳过重渲染。 */
  raw: string;
  level?: number;
  mediaItems?: StandaloneMediaItem[];
  language?: string;
  ordered?: boolean;
  items?: string[];
  rows?: string[][];
  alignments?: TableAlign[];
  columnKinds?: TableColumnKind[];
  tableLayout?: TableColumnLayout;
  taskChecks?: boolean[];
  closed?: boolean;
  depths?: number[];
  callout?: CalloutTone;
  paragraphs?: string[];
  text: string;
}

const FENCE = '```';
const MAX_LIST_DEPTH = 4;
const TABLE_DIVIDER = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const CALLOUT_HEAD = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(.*)$/i;
const COLUMN_SAMPLE_LIMIT = 24;

function listMediaItems(item: string): StandaloneMediaItem[] | null {
  const parsed = parseStandaloneMediaLine(item);
  if (parsed !== null) return parsed;
  const trimmed = item.trim();
  return isImagePath(trimmed) ? [{ alt: '', destination: trimmed }] : null;
}

/** 估算纯文本显示宽度（CJK 全角计 2，ASCII 计 1），剔除常见行内标记。 */
function estimateDisplayWidth(cell: string): number {
  const plain = cell
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\*\*|__|~~/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .trim();
  let width = 0;
  for (const ch of plain) {
    width += ch.charCodeAt(0) > 0x7f ? 2 : 1;
  }
  return width;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * 计算固定布局（`table-layout: fixed`）表格的列分类、百分比列宽与受控最小表宽。
 * 单列超长文本只会限制在自身列宽内自动换行，不会把整张表撑出无限横向滚动。
 */
export function computeTableLayout(rows: readonly (readonly string[])[]): TableColumnLayout {
  const header = rows[0] ?? [];
  const colCount = header.length;
  if (colCount === 0) return { kinds: [], widthPercents: [], minWidthPx: 0 };

  const bodyRows = rows.slice(1, 1 + COLUMN_SAMPLE_LIMIT);
  const kinds: TableColumnKind[] = [];
  const minPx: number[] = [];
  const prefPx: number[] = [];
  const CHAR_PX = 7.2;
  const CELL_PAD_PX = 26;
  const proseMin = colCount >= 6 ? 116 : colCount >= 4 ? 124 : 132;
  const proseMax = colCount <= 2 ? 480 : colCount <= 5 ? 320 : 260;

  for (let col = 0; col < colCount; col += 1) {
    const headerWidth = estimateDisplayWidth(header[col] ?? '');
    const widths: number[] = [];
    let maxBodyWidth = 0;
    let totalBodyWidth = 0;
    let maxTokenLen = 0;
    let nonEmpty = 0;
    for (const row of bodyRows) {
      const value = row[col] ?? '';
      const width = estimateDisplayWidth(value);
      widths.push(width);
      if (width > maxBodyWidth) maxBodyWidth = width;
      totalBodyWidth += width;
      if (width > 0) nonEmpty += 1;
      const trimmed = value.replace(/`/g, '').trim();
      if (!/\s/.test(trimmed) && trimmed.length > maxTokenLen) {
        maxTokenLen = trimmed.length;
      }
    }
    const avgBodyWidth = nonEmpty > 0 ? totalBodyWidth / nonEmpty : 0;
    const sortedWidths = [...widths].sort((a, b) => a - b);
    const p85BodyWidth =
      sortedWidths.length > 0
        ? sortedWidths[Math.min(sortedWidths.length - 1, Math.floor(sortedWidths.length * 0.85))]
        : 0;

    let kind: TableColumnKind;
    if (bodyRows.length === 0) {
      kind = headerWidth <= 8 ? 'label' : 'prose';
    } else if (headerWidth <= 8 && maxBodyWidth <= 12 && maxTokenLen <= 14) {
      kind = 'compact';
    } else if (headerWidth <= 16 && maxBodyWidth <= 24 && avgBodyWidth <= 20) {
      kind = 'label';
    } else {
      kind = 'prose';
    }
    kinds.push(kind);

    if (kind === 'compact') {
      const px = clamp(Math.ceil(Math.max(headerWidth, maxBodyWidth) * CHAR_PX + 28), 52, 108);
      minPx.push(px);
      prefPx.push(px);
    } else if (kind === 'label') {
      const minW = clamp(Math.ceil(Math.max(headerWidth, Math.min(maxBodyWidth, 14)) * CHAR_PX + CELL_PAD_PX), 76, 128);
      const prefW = clamp(Math.ceil(Math.max(headerWidth, Math.min(maxBodyWidth, 22)) * CHAR_PX + CELL_PAD_PX), minW, 172);
      minPx.push(minW);
      prefPx.push(prefW);
    } else {
      const targetCh = Math.max(Math.min(headerWidth, 24), p85BodyWidth, Math.min(maxBodyWidth, 40));
      const prefW = clamp(Math.ceil(targetCh * CHAR_PX + CELL_PAD_PX), proseMin, proseMax);
      minPx.push(proseMin);
      prefPx.push(prefW);
    }
  }

  if (colCount === 1) {
    return { kinds, widthPercents: [100], minWidthPx: 0 };
  }

  const totalMinPx = minPx.reduce((sum, w) => sum + w, 0);
  const refWidth = Math.max(720, totalMinPx);
  const allocated = [...minPx];
  const spare = refWidth - totalMinPx;
  if (spare > 0) {
    const grows = prefPx.map((p, i) => Math.max(0, p - minPx[i]));
    const sumGrow = grows.reduce((sum, g) => sum + g, 0);
    const firstPass = Math.min(spare, sumGrow);
    if (firstPass > 0 && sumGrow > 0) {
      for (let i = 0; i < colCount; i += 1) {
        allocated[i] += (firstPass * grows[i]) / sumGrow;
      }
    }
    const rem = spare - firstPass;
    if (rem > 0) {
      const weights = kinds.map((kind, i) =>
        kind === 'prose' ? prefPx[i] * 3 : kind === 'label' ? prefPx[i] : prefPx[i] * 0.25,
      );
      const sumWeights = weights.reduce((sum, w) => sum + w, 0);
      if (sumWeights > 0) {
        for (let i = 0; i < colCount; i += 1) {
          allocated[i] += (rem * weights[i]) / sumWeights;
        }
      }
    }
  }

  const totalW = allocated.reduce((sum, w) => sum + w, 0);
  const widthPercents = allocated.map((w) => Math.round((w / totalW) * 10000) / 100);
  const prefixSum = widthPercents.slice(0, -1).reduce((sum, p) => sum + p, 0);
  widthPercents[colCount - 1] = Math.round((100 - prefixSum) * 100) / 100;

  return {
    kinds,
    widthPercents,
    minWidthPx: Math.round(totalMinPx),
  };
}

/** 按列内容长度分类表格列宽角色，避免短状态列被挤成单字竖排。 */
export function classifyTableColumns(rows: readonly (readonly string[])[]): TableColumnKind[] {
  return computeTableLayout(rows).kinds;
}

/** 解析表格分隔行的列对齐方式。 */
export function parseTableAlignments(dividerLine: string): TableAlign[] {
  const rawCells = splitTableRow(dividerLine);
  return rawCells.map((cell) => {
    const trimmed = cell.trim();
    const left = trimmed.startsWith(':');
    const right = trimmed.endsWith(':');
    if (left && right) return 'center';
    if (right) return 'right';
    return 'left';
  });
}

/** 拆分一行表格：识别转义 `\|` 与行内等长反引号（含 `` ``a | b`` ``）中的竖线。 */
export function splitTableRow(line: string): string[] {
  let content = line.trim();
  if (content.startsWith('|')) content = content.slice(1);
  if (content.endsWith('|') && !content.endsWith('\\|')) content = content.slice(0, -1);
  const cells: string[] = [];
  let current = '';
  let codeFenceLen = 0;
  for (let i = 0; i < content.length; i += 1) {
    const ch = content[i];
    if (ch === '\\' && content[i + 1] === '|') {
      current += '|';
      i += 1;
      continue;
    }
    if (ch === '`') {
      let run = 1;
      while (content[i + run] === '`') run += 1;
      if (codeFenceLen === 0) codeFenceLen = run;
      else if (run === codeFenceLen) codeFenceLen = 0;
      current += content.slice(i, i + run);
      i += run - 1;
      continue;
    }
    if (ch === '|' && codeFenceLen === 0) {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  return cells;
}

/** 把表格每行归一化到表头列数，缺列补空串、多列收敛。 */
function normalizeTableRows(rawRows: string[][]): string[][] {
  const colCount = rawRows[0]?.length ?? 0;
  return rawRows.map((row) => {
    if (row.length === colCount) return row;
    if (row.length > colCount) return row.slice(0, colCount);
    return row.concat(Array<string>(colCount - row.length).fill(''));
  });
}

/** 把引用块行切分为干净段落并识别 GitHub callout 标记。 */
function parseQuoteBlock(lines: string[], raw: string): Block {
  let callout: CalloutTone | undefined;
  let body = lines;
  const firstNonEmpty = lines.findIndex((line) => line.trim().length > 0);
  if (firstNonEmpty >= 0) {
    const match = CALLOUT_HEAD.exec(lines[firstNonEmpty].trim());
    if (match !== null) {
      callout = match[1].toLowerCase() as CalloutTone;
      const rest = match[2].trim();
      body = lines.slice(firstNonEmpty + 1);
      if (rest.length > 0) body = [rest, ...body];
    }
  }
  const paragraphs: string[] = [];
  let current: string[] = [];
  const flush = () => {
    if (current.length === 0) return;
    paragraphs.push(current.join('\n'));
    current = [];
  };
  for (const line of body) {
    if (line.trim().length === 0) {
      flush();
    } else {
      current.push(line);
    }
  }
  flush();
  return {
    kind: 'quote',
    callout,
    paragraphs,
    text: body.join('\n'),
    raw,
  };
}

/** 把连续纯媒体/附件段落或纯媒体列表合并成横向货架块。 */
function groupMediaBlocks(blocks: Block[]): Block[] {
  const out: Block[] = [];
  let run: StandaloneMediaItem[] = [];
  let runRaw: string[] = [];
  const flushRun = () => {
    if (run.length === 0) return;
    out.push({ kind: 'media', text: '', raw: runRaw.join('\n'), mediaItems: run });
    run = [];
    runRaw = [];
  };
  for (const block of blocks) {
    if (block.kind === 'paragraph') {
      const media = parseStandaloneMediaBlock(block.text);
      if (media !== null) {
        run = run.concat(media);
        runRaw.push(block.raw);
        continue;
      }
    }
    if (block.kind === 'list' && block.taskChecks === undefined) {
      const items = block.items ?? [];
      if (items.length > 0) {
        const collected: StandaloneMediaItem[] = [];
        let allMedia = true;
        for (const item of items) {
          const parsed = listMediaItems(item);
          if (parsed === null) {
            allMedia = false;
            break;
          }
          collected.push(...parsed);
        }
        if (allMedia && collected.length > 0) {
          run = run.concat(collected);
          runRaw.push(block.raw);
          continue;
        }
      }
    }
    flushRun();
    out.push(block);
  }
  flushRun();
  return out;
}

/** 把 Markdown 源文本解析为块级数组（已合并连续媒体块）。 */
export function parseMarkdownBlocks(source: string): Block[] {
  const lines = source.replaceAll('\r\n', '\n').split('\n');
  const blocks: Block[] = [];
  let paragraph: string[] = [];

  const flushParagraph = () => {
    if (paragraph.length === 0) return;
    const text = paragraph.join('\n');
    blocks.push({ kind: 'paragraph', text, raw: text });
    paragraph = [];
  };

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (line.trimStart().startsWith(FENCE)) {
      flushParagraph();
      const start = index;
      const language = line.trim().slice(FENCE.length).trim();
      const body: string[] = [];
      index += 1;
      while (index < lines.length && !lines[index].trimStart().startsWith(FENCE)) {
        body.push(lines[index]);
        index += 1;
      }
      const closed = index < lines.length;
      const raw = lines.slice(start, Math.min(index + 1, lines.length)).join('\n');
      blocks.push({ kind: 'code', language, text: body.join('\n'), closed, raw });
      continue;
    }
    const heading = /^ {0,3}(#{1,6})\s+(.*)$/.exec(line);
    if (heading !== null) {
      flushParagraph();
      blocks.push({ kind: 'heading', level: heading[1].length, text: heading[2], raw: line });
      continue;
    }
    if (/^\s*>\s?/.test(line)) {
      flushParagraph();
      const start = index;
      const body: string[] = [];
      while (index < lines.length && /^\s*>\s?/.test(lines[index])) {
        body.push(lines[index].replace(/^\s*>\s?/, ''));
        index += 1;
      }
      index -= 1;
      blocks.push(parseQuoteBlock(body, lines.slice(start, index + 1).join('\n')));
      continue;
    }
    if (
      line.includes('|') &&
      index + 1 < lines.length &&
      lines[index + 1].includes('|') &&
      TABLE_DIVIDER.test(lines[index + 1])
    ) {
      flushParagraph();
      const start = index;
      const alignments = parseTableAlignments(lines[index + 1]);
      const rawRows: string[][] = [splitTableRow(line)];
      index += 2;
      while (index < lines.length && lines[index].includes('|') && lines[index].trim() !== '') {
        rawRows.push(splitTableRow(lines[index]));
        index += 1;
      }
      index -= 1;
      const rows = normalizeTableRows(rawRows);
      const tableLayout = computeTableLayout(rows);
      blocks.push({
        kind: 'table',
        rows,
        alignments,
        columnKinds: tableLayout.kinds,
        tableLayout,
        text: '',
        raw: lines.slice(start, index + 1).join('\n'),
      });
      continue;
    }
    if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      flushParagraph();
      blocks.push({ kind: 'divider', text: '', raw: line });
      continue;
    }
    const bullet = /^\s*[-*+]\s+/.test(line);
    const ordered = /^\s*\d+[.)]\s+/.test(line);
    if (bullet || ordered) {
      flushParagraph();
      const start = index;
      const items: string[] = [];
      const checked: boolean[] = [];
      const depths: number[] = [];
      let sawTask = false;
      while (
        index < lines.length &&
        (bullet ? /^\s*[-*+]\s+/.test(lines[index]) : /^\s*\d+[.)]\s+/.test(lines[index]))
      ) {
        const current = lines[index];
        const indent = /^[\t ]*/.exec(current)?.[0] ?? '';
        const depth = Math.min(
          MAX_LIST_DEPTH,
          indent.split('\t').length - 1 + Math.floor(indent.replace(/\t/g, '').length / 2),
        );
        const rawItem = current.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '');
        const task = /^\[([ xX])\]\s*(.*)$/.exec(rawItem);
        if (task !== null) {
          sawTask = true;
          checked.push(task[1].toLowerCase() === 'x');
          items.push(task[2]);
        } else {
          checked.push(false);
          items.push(rawItem);
        }
        depths.push(depth);
        index += 1;
      }
      index -= 1;
      blocks.push({
        kind: 'list',
        ordered,
        items,
        taskChecks: sawTask ? checked : undefined,
        depths,
        text: '',
        raw: lines.slice(start, index + 1).join('\n'),
      });
      continue;
    }
    if (line.trim().length === 0) {
      flushParagraph();
      continue;
    }
    paragraph.push(line);
  }
  flushParagraph();
  return groupMediaBlocks(blocks);
}
