import React from 'react';
import { renderInline, type MarkdownArt } from './MarkdownInline';
import type { TableAlign, TableColumnKind, TableColumnLayout } from './markdownBlocks';

export interface MarkdownTableProps {
  blockKey: string;
  rows: readonly (readonly string[])[];
  alignments?: readonly TableAlign[];
  columnKinds?: readonly TableColumnKind[];
  tableLayout?: TableColumnLayout;
  art: MarkdownArt;
  enterClass?: string;
}

function alignClassOf(align: TableAlign | undefined): string {
  if (align === 'right') return 'text-right tabular-nums';
  if (align === 'center') return 'text-center';
  return 'text-left';
}

function headerWrapClassOf(kind: TableColumnKind | undefined): string {
  return kind === 'compact' ? 'whitespace-nowrap' : 'break-words [overflow-wrap:anywhere]';
}

function columnClassOf(kind: TableColumnKind | undefined): string {
  if (kind === 'compact') return 'whitespace-nowrap';
  if (kind === 'label') return 'font-medium text-text-primary break-words [overflow-wrap:anywhere]';
  return 'break-words [overflow-wrap:anywhere]';
}

interface MarkdownTableRowProps {
  rowKey: string;
  row: readonly string[];
  alignments?: readonly TableAlign[];
  columnKinds?: readonly TableColumnKind[];
  art: MarkdownArt;
}

const MarkdownTableRow = React.memo<MarkdownTableRowProps>(
  ({ rowKey, row, alignments, columnKinds, art }) => (
    <tr className="even:bg-surface-sunken/35 hover:bg-row-hover transition-colors duration-100 last:[&>td]:border-b-0">
      {row.map((cell, cellIndex) => (
        <td
          key={`${rowKey}:${cellIndex}`}
          className={`px-2.5 py-2 sm:px-3.5 sm:py-2.5 align-top leading-[1.6] text-text-prose hairline-b border-border-hairline ${alignClassOf(
            alignments?.[cellIndex],
          )} ${columnClassOf(columnKinds?.[cellIndex])}`}
        >
          {renderInline(cell, `${rowKey}:${cellIndex}`, art)}
        </td>
      ))}
    </tr>
  ),
  (prev, next) =>
    prev.rowKey === next.rowKey &&
    prev.art === next.art &&
    prev.row.length === next.row.length &&
    prev.row.every((cell, index) => cell === next.row[index]) &&
    prev.columnKinds === next.columnKinds &&
    prev.alignments === next.alignments,
);
MarkdownTableRow.displayName = 'MarkdownTableRow';

/**
 * 正文 Markdown 表格：
 * - 采用 `table-fixed` + `<colgroup>` 比例列宽，限制单列上限并自动换行，避免超长单元格拖出无限横向滚动；
 * - 紧凑列保留 `whitespace-nowrap` 防单字竖排挤压，窄屏或多列宽表仅做受控横向滚动（`scroll-visible`）；
 * - 按行 memo 跳过流式表格中已完成行的重渲染。
 */
export const MarkdownTable: React.FC<MarkdownTableProps> = React.memo(
  ({ blockKey, rows, alignments, columnKinds, tableLayout, art, enterClass = '' }) => {
    const [header, ...body] = rows;
    const colCount = header?.length ?? 0;
    const widthPercents =
      tableLayout !== undefined && tableLayout.widthPercents.length === colCount
        ? tableLayout.widthPercents
        : colCount > 0
          ? Array<number>(colCount).fill(Math.round((100 / colCount) * 100) / 100)
          : [];
    const minWidthPx = tableLayout?.minWidthPx ?? 0;

    return (
      <div
        className={`my-4 rounded-md hairline border-border bg-surface shadow-card overflow-hidden ${enterClass}`}
      >
        <div className="overflow-x-auto scroll-visible overscroll-x-contain [touch-action:pan-x_pan-y]">
          <table
            className="w-full table-fixed border-collapse text-row"
            style={minWidthPx > 0 ? { minWidth: `${minWidthPx}px` } : undefined}
          >
            {widthPercents.length > 0 && (
              <colgroup>
                {widthPercents.map((pct, colIndex) => (
                  <col key={`${blockKey}:col:${colIndex}`} style={{ width: `${pct}%` }} />
                ))}
              </colgroup>
            )}
            <thead className="bg-surface-sunken/80">
              <tr>
                {(header ?? []).map((cell, cellIndex) => (
                  <th
                    key={`${blockKey}:h:${cellIndex}`}
                    className={`px-2.5 py-1.5 sm:px-3.5 sm:py-2 text-meta font-semibold text-text-primary align-top hairline-b border-border-strong ${alignClassOf(
                      alignments?.[cellIndex],
                    )} ${headerWrapClassOf(columnKinds?.[cellIndex])}`}
                  >
                    {renderInline(cell, `${blockKey}:h:${cellIndex}`, art)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {body.map((row, rowIndex) => (
                <MarkdownTableRow
                  key={`${blockKey}:r:${rowIndex}`}
                  rowKey={`${blockKey}:r:${rowIndex}`}
                  row={row}
                  alignments={alignments}
                  columnKinds={columnKinds}
                  art={art}
                />
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  },
);
MarkdownTable.displayName = 'MarkdownTable';
