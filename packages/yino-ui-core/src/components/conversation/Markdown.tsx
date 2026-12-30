import React from 'react';
import { useConversationActions } from './actions';
import { CodeBlock } from './CodeBlock';
import { CheckIcon } from '../../icons';
import { renderInline, type MarkdownArt } from './MarkdownInline';
import { isImagePath } from './localImage';
import { externalLinkScheme, openWebLink } from '../../conversation/openWebLink';
import { MarkdownLinkCard } from './MarkdownLinkCard';
import { MarkdownMediaShelf } from './MarkdownMediaShelf';
import { MarkdownTable } from './MarkdownTable';
import {
  parseMarkdownBlocks,
  type Block,
  type CalloutTone,
} from './markdownBlocks';
import {
  parseStandaloneLink,
  parseStandaloneLinkBlock,
  type StandaloneLink,
} from './markdownInlineScan';

/*
 * 对话正文 Markdown 渲染器。
 *
 * 块级解析收在 `markdownBlocks.ts`，表格视图收在 `MarkdownTable.tsx`。
 * 流式输出时每个已完成块通过 `block.raw` 做 O(1) memo 跳过，避免每帧重复扫描整段正文。
 */

const IMAGE_BLOCK_HINT = /^\s*!\[[^\]]*\]\([^)]+\)\s*$/;
const LIST_INDENT_PX = 16;

const CALLOUT_STYLE: Record<CalloutTone, { border: string; label: string; text: string }> = {
  note: { border: 'border-text-link', label: '说明', text: 'text-text-link' },
  tip: { border: 'border-ok', label: '建议', text: 'text-ok-ink' },
  important: { border: 'border-primary', label: '重要', text: 'text-text-primary' },
  warning: { border: 'border-gold', label: '注意', text: 'text-gold-ink' },
  caution: { border: 'border-danger', label: '警示', text: 'text-danger' },
};

function isImageOnlyItem(text: string): boolean {
  return IMAGE_BLOCK_HINT.test(text) || isImagePath(text.trim());
}

function whitelistedStandaloneLink(text: string): StandaloneLink | null {
  const parsed = parseStandaloneLink(text);
  if (parsed === null || externalLinkScheme(parsed.url) === null) return null;
  return parsed;
}

function whitelistedStandaloneLinks(text: string): StandaloneLink[] | null {
  const links = parseStandaloneLinkBlock(text);
  if (links === null) return null;
  if (links.some((link) => externalLinkScheme(link.url) === null)) return null;
  return links;
}

interface MarkdownBlockItemProps {
  block: Block;
  blockKey: string;
  streamingCode: boolean;
  enterClass: string;
  art: MarkdownArt;
  tableArt: MarkdownArt;
  openLink: (url: string, label?: string) => void;
}

const MarkdownBlockItem = React.memo<MarkdownBlockItemProps>(
  ({ block, blockKey, streamingCode, enterClass, art, tableArt, openLink }) => {
    const render = (text: string, key: string) => renderInline(text, key, art);

    if (block.kind === 'code') {
      return (
        <div className={enterClass || undefined}>
          <CodeBlock
            code={block.text}
            language={block.language ?? null}
            streaming={streamingCode}
          />
        </div>
      );
    }
    if (block.kind === 'heading') {
      const level = Math.min(6, Math.max(1, block.level ?? 1)) as 1 | 2 | 3 | 4 | 5 | 6;
      const Tag = `h${level}` as const;
      const style =
        level === 1
          ? 'heading-precision mt-6 mb-3 first:mt-0 text-heading-1 font-bold tracking-[-0.02em] text-text-primary'
          : level === 2
            ? 'heading-precision mt-6 mb-2.5 first:mt-0 text-heading-3 font-bold tracking-[-0.015em] text-text-primary'
            : level === 3
              ? 'mt-4 mb-2 first:mt-0 text-heading-4 font-bold tracking-[-0.01em] text-text-primary'
              : level === 4
                ? 'mt-4 mb-1.5 first:mt-0 text-content font-semibold text-text-primary'
                : 'mt-3.5 mb-1 first:mt-0 text-row font-semibold text-text-secondary';
      return <Tag className={`${style} break-words [overflow-wrap:anywhere] ${enterClass}`}>{render(block.text, blockKey)}</Tag>;
    }
    if (block.kind === 'quote') {
      const callout = block.callout !== undefined ? CALLOUT_STYLE[block.callout] : null;
      const paragraphs = block.paragraphs ?? (block.text ? [block.text] : []);
      return (
        <blockquote
          className={`my-3.5 rounded-r-md border-l-[3px] ${
            callout !== null ? callout.border : 'border-border-selected'
          } bg-surface-sunken/70 pl-4 pr-3.5 py-2.5 text-text-secondary space-y-1.5 ${enterClass}`}
        >
          {callout !== null && (
            <div className={`text-meta font-semibold leading-[18px] ${callout.text}`}>
              {callout.label}
            </div>
          )}
          {paragraphs.map((paragraph, pIndex) => (
            <p key={`${blockKey}:${pIndex}`} className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
              {render(paragraph, `${blockKey}:${pIndex}`)}
            </p>
          ))}
        </blockquote>
      );
    }
    if (block.kind === 'list') {
      const items = block.items ?? [];
      const standaloneItems = items.map((item) => whitelistedStandaloneLink(item));
      if (
        block.taskChecks === undefined &&
        items.length > 0 &&
        standaloneItems.every((entry): entry is StandaloneLink => entry !== null)
      ) {
        return (
          <div className={`my-3 flex flex-col gap-2.5 ${enterClass}`}>
            {standaloneItems.map((link, itemIndex) => (
              <MarkdownLinkCard
                key={`${blockKey}:${itemIndex}`}
                url={link.url}
                label={link.label}
                onOpen={openLink}
              />
            ))}
          </div>
        );
      }
      const ListTag = block.ordered === true ? 'ol' : 'ul';
      return (
        <ListTag
          className={`my-3.5 first:mt-0 last:mb-0 pl-5 sm:pl-6 space-y-1.5 marker:text-text-tertiary marker:tabular-nums ${
            block.ordered === true ? 'list-decimal' : 'list-disc'
          } ${enterClass}`}
        >
          {items.map((item, itemIndex) => {
            const standalone = standaloneItems[itemIndex];
            return (
              <li
                key={`${blockKey}:${itemIndex}`}
                className={
                  block.taskChecks !== undefined
                    ? 'flex items-start gap-2 list-none'
                    : standalone !== null
                      ? 'list-none py-1'
                      : ''
                }
                style={{
                  marginLeft: `${
                    (block.depths?.[itemIndex] ?? 0) * LIST_INDENT_PX -
                    (standalone !== null && block.taskChecks === undefined ? 24 : 0)
                  }px`,
                }}
              >
                {block.taskChecks !== undefined && (
                  <span
                    aria-hidden="true"
                    className={`shrink-0 mt-[4.5px] w-3.5 h-3.5 rounded-xs hairline flex items-center justify-center ${
                      block.taskChecks[itemIndex] === true
                        ? 'bg-primary border-primary text-primary-foreground'
                        : 'border-border-strong'
                    }`}
                  >
                    {block.taskChecks[itemIndex] === true && <CheckIcon size={12} />}
                  </span>
                )}
                {standalone !== null ? (
                  <div className="min-w-0 flex-1">
                    <MarkdownLinkCard
                      url={standalone.url}
                      label={standalone.label}
                      onOpen={openLink}
                    />
                  </div>
                ) : isImageOnlyItem(item) ? (
                  <div className="min-w-0">{render(item, `${blockKey}:${itemIndex}`)}</div>
                ) : (
                  <span className="min-w-0 flex-1 break-words [overflow-wrap:anywhere]">{render(item, `${blockKey}:${itemIndex}`)}</span>
                )}
              </li>
            );
          })}
        </ListTag>
      );
    }
    if (block.kind === 'table') {
      return (
        <MarkdownTable
          blockKey={blockKey}
          rows={block.rows ?? []}
          alignments={block.alignments}
          columnKinds={block.columnKinds}
          tableLayout={block.tableLayout}
          art={tableArt}
          enterClass={enterClass}
        />
      );
    }
    if (block.kind === 'divider') {
      return <hr className="my-6 border-0 h-hairline bg-border" />;
    }
    if (block.kind === 'media') {
      return (
        <div className={enterClass || undefined}>
          <MarkdownMediaShelf items={block.mediaItems ?? []} art={art} />
        </div>
      );
    }
    const standaloneLinks = whitelistedStandaloneLinks(block.text);
    if (standaloneLinks !== null) {
      return (
        <div className={`my-3 flex flex-col gap-2.5 ${enterClass}`}>
          {standaloneLinks.map((link, linkIndex) => (
            <MarkdownLinkCard
              key={`${blockKey}:link:${linkIndex}`}
              url={link.url}
              label={link.label}
              onOpen={openLink}
            />
          ))}
        </div>
      );
    }
    return (
      <p className={`my-3 first:mt-0 last:mb-0 whitespace-pre-wrap break-words [overflow-wrap:anywhere] ${enterClass}`}>
        {render(block.text, blockKey)}
      </p>
    );
  },
  (prev, next) =>
    prev.blockKey === next.blockKey &&
    prev.block.raw === next.block.raw &&
    prev.block.kind === next.block.kind &&
    prev.block.closed === next.block.closed &&
    prev.streamingCode === next.streamingCode &&
    prev.enterClass === next.enterClass &&
    prev.art === next.art &&
    prev.tableArt === next.tableArt,
);
MarkdownBlockItem.displayName = 'MarkdownBlockItem';

/** 渲染一段 Markdown（支持流式按块 memo）。 */
export const Markdown: React.FC<{ source: string; streaming?: boolean }> = React.memo(
  ({ source, streaming = false }) => {
    const blocks = React.useMemo(() => parseMarkdownBlocks(source), [source]);
    const actions = useConversationActions();
    const baselineCountRef = React.useRef<number>(streaming ? 0 : blocks.length);
    React.useEffect(() => {
      if (!streaming) {
        baselineCountRef.current = blocks.length;
      }
    }, [streaming, blocks.length]);

    const openLink = React.useCallback((url: string, label?: string) => {
      void openWebLink(url, label);
    }, []);
    const art = React.useMemo<MarkdownArt>(
      () => ({
        openFile: actions?.openFile,
        resolvePath: actions?.resolvePath,
        workspaceRoot: actions?.workspaceRoot ?? null,
        hoverThumbnail: actions !== null,
        openLink,
      }),
      [actions, openLink],
    );
    const tableArt = React.useMemo<MarkdownArt>(() => ({ ...art, inTable: true }), [art]);

    return (
      <div className="min-w-0 text-content text-text-prose">
        {blocks.map((block, index) => {
          const blockKey = `block:${index}`;
          const enterClass = streaming && index >= baselineCountRef.current ? 'stream-block-in' : '';
          return (
            <MarkdownBlockItem
              key={blockKey}
              block={block}
              blockKey={blockKey}
              streamingCode={streaming && block.kind === 'code' && block.closed === false}
              enterClass={enterClass}
              art={art}
              tableArt={tableArt}
              openLink={openLink}
            />
          );
        })}
      </div>
    );
  },
);
Markdown.displayName = 'Markdown';
