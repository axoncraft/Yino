import React from 'react';
import type { TableAlign, TableColumnKind } from './markdownBlocks';

export interface MarkdownTableProps {
  blockKey: string;
  rows: readonly (readonly string[])[];
  alignments?: readonly TableAlign[];
  columnKinds?: readonly TableColumnKind[];
  renderCell: (text: string, key: string) => React.ReactNode;
  enterClass?: string;
}

function alignClassOf(align: TableAlign | undefined): string {
  if (align === 'right') return 'text-right tabular-nums';
  if (align === 'center') return 'text-center';
  return 'text-left';
}

function columnClassOf(kind: TableColumnKind | undefined): string {
  if (kind === 'compact') return 'whitespace-nowrap';
  if (kind === 'label') return 'min-w-[96px] font-medium text-text-primary';
  return 'min-w-[200px] break-words';
}

/**
 * 正文 Markdown 表格：
 * - 外层卡片容器 + 下沉表头 + 柔和隔行底色与行悬浮高亮 + 末行去双底线；
 * - 依据解析期 `columnKinds` 自动防挤压（紧凑列不折行、标签列保底宽、叙述列舒展换行）；
 * - 横向溢出启用 `scroll-visible`，滚动条清晰可发现。
 */
export const MarkdownTable: React.FC<MarkdownTableProps> = React.memo(
  ({ blockKey, rows, alignments, columnKinds, renderCell, enterClass = '' }) => {
    const [header, ...body] = rows;
    return (
      <div
        className={`my-4 rounded-md hairline border-border bg-surface shadow-card overflow-hidden ${enterClass}`}
      >
        <div className="overflow-x-auto scroll-visible">
          <table className="w-full border-collapse text-row">
            <thead className="bg-surface-sunken/80">
              <tr>
                {(header ?? []).map((cell, cellIndex) => (
                  <th
                    key={`${blockKey}:h:${cellIndex}`}
                    className={`px-3.5 py-2 text-meta font-semibold text-text-primary whitespace-nowrap hairline-b border-border-strong ${alignClassOf(
                      alignments?.[cellIndex],
                    )}`}
                  >
                    {renderCell(cell, `${blockKey}:h:${cellIndex}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {body.map((row, rowIndex) => (
                <tr
                  key={`${blockKey}:r:${rowIndex}`}
                  className="even:bg-surface-sunken/35 hover:bg-row-hover transition-colors duration-100 last:[&>td]:border-b-0"
                >
                  {row.map((cell, cellIndex) => (
                    <td
                      key={`${blockKey}:r:${rowIndex}:${cellIndex}`}
                      className={`px-3.5 py-2.5 align-top leading-[1.6] text-text-prose hairline-b border-border-hairline ${alignClassOf(
                        alignments?.[cellIndex],
                      )} ${columnClassOf(columnKinds?.[cellIndex])}`}
                    >
                      {renderCell(cell, `${blockKey}:r:${rowIndex}:${cellIndex}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  },
);
MarkdownTable.displayName = 'MarkdownTable';
