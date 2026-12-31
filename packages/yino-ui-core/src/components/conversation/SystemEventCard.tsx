import React from 'react';
import {
  AgentIcon,
  AlertCircleIcon,
  BellIcon,
  CheckIcon,
  ChecklistIcon,
  ChevronRightIcon,
  ClockIcon,
  CopyIcon,
  FileIcon,
  GlobeIcon,
  InfoCircleIcon,
  TerminalIcon,
} from '../../icons';
import { formatMessageTime } from '../../conversation/format';
import type {
  SystemEventKind,
  SystemEventTone,
  SystemUserEvent,
} from '../../conversation/systemUserMessage';
import * as ipc from '../../ipc';
import { useConversationActions } from './actions';

/*
 * 非用户 / 系统来源消息的紧凑卡片（日常办公与软件工程双模式共用）。
 *
 * 与右对齐的用户聊天气泡区分开：全宽下沉发丝线卡片，默认收起为单行语义摘要，
 * 点击单层展开查看结构化明细与可点击的结果日志路径，不提供「重新发送」按钮。
 */

const TONE_ICON_CLASS: Record<SystemEventTone, string> = {
  ok: 'text-ok-ink',
  warning: 'text-gold-ink',
  danger: 'text-danger',
  neutral: 'text-text-tertiary',
};

const TONE_BADGE_CLASS: Record<SystemEventTone, string> = {
  ok: 'bg-ok-soft text-ok-ink',
  warning: 'bg-gold-soft text-gold-ink',
  danger: 'bg-danger-soft text-danger',
  neutral: 'bg-active text-text-secondary',
};

function renderKindIcon(kind: SystemEventKind): React.ReactNode {
  switch (kind) {
    case 'job':
      return <TerminalIcon size={14} />;
    case 'subagent':
      return <AgentIcon size={14} />;
    case 'cron':
      return <ClockIcon size={14} />;
    case 'goal':
      return <ChecklistIcon size={14} />;
    case 'notification':
      return <BellIcon size={14} />;
    case 'webhook':
      return <GlobeIcon size={14} />;
    default:
      return <InfoCircleIcon size={14} />;
  }
}

export interface SystemEventCardProps {
  event: SystemUserEvent;
  atMs: number | null;
  mobile?: boolean;
}

export const SystemEventCard: React.FC<SystemEventCardProps> = React.memo(
  ({ event, atMs, mobile = false }) => {
    const actions = useConversationActions();
    const [open, setOpen] = React.useState(false);
    const [copied, setCopied] = React.useState(false);
    const [copyFailed, setCopyFailed] = React.useState(false);
    const hasDetails = event.details.length > 0;
    const showSourceLabel = !event.title.startsWith(event.sourceLabel);

    const handleCopy = (): void => {
      void ipc.clipboardWriteText(event.rawText).then(
        () => {
          setCopied(true);
          setCopyFailed(false);
          window.setTimeout(() => setCopied(false), 1500);
        },
        () => setCopyFailed(true),
      );
    };

    const headerInner = (
      <>
        <div className="flex items-center gap-2 min-w-0">
          {hasDetails && (
            <span className="shrink-0 text-text-tertiary">
              <ChevronRightIcon
                size={12}
                className={`transition-transform duration-150 ease-out ${open ? 'rotate-90' : ''}`}
              />
            </span>
          )}
          <span className={`shrink-0 inline-flex items-center ${TONE_ICON_CLASS[event.tone]}`}>
            {renderKindIcon(event.kind)}
          </span>
          <span className="min-w-0 flex-1 truncate text-row font-medium text-text-primary">
            {event.title}
          </span>
          {event.statusText !== undefined && (
            <span
              className={`shrink-0 px-1.5 py-[1px] rounded-full text-micro font-medium tabular-nums ${TONE_BADGE_CLASS[event.tone]}`}
            >
              {event.statusText}
            </span>
          )}
          <span className="shrink-0 flex items-center gap-1.5 text-meta text-text-caption tabular-nums">
            {showSourceLabel && !mobile && <span>{event.sourceLabel}</span>}
            {atMs !== null && <span>{formatMessageTime(atMs)}</span>}
          </span>
        </div>
        {!open && event.summary !== undefined && (
          <div
            className={`mt-0.5 line-clamp-1 text-meta text-text-secondary ${
              hasDetails ? 'pl-[34px]' : 'pl-[22px]'
            }`}
          >
            {event.summary}
          </div>
        )}
      </>
    );

    return (
      <div className="w-full rounded-md bg-surface-sunken hairline border-border-hairline overflow-hidden">
        {hasDetails ? (
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((prev) => !prev)}
            className={`w-full text-left transition-colors duration-100 hover:bg-row-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus cursor-pointer ${
              mobile ? 'px-3 py-2.5 min-h-[44px]' : 'px-3 py-2 min-h-[36px]'
            }`}
          >
            {headerInner}
          </button>
        ) : (
          <div className={mobile ? 'px-3 py-2.5 min-h-[44px]' : 'px-3 py-2 min-h-[36px]'}>
            {headerInner}
          </div>
        )}

        {open && hasDetails && (
          <div className="disclosure-enter hairline-t border-border-hairline px-3 py-2.5 space-y-2">
            {event.details.map((detail, idx) => {
              const isLongBlock =
                detail.multiline === true &&
                (detail.value.length > 120 || detail.value.includes('\n'));
              return (
              <div
                key={`${detail.label}-${idx}`}
                className={
                  isLongBlock
                    ? 'flex flex-col gap-1'
                    : `flex flex-row ${detail.path !== undefined ? 'items-center' : 'items-baseline'} gap-3`
                }
              >
                <span
                  className={
                    isLongBlock
                      ? 'text-meta text-text-tertiary'
                      : 'shrink-0 w-[60px] text-meta text-text-tertiary'
                  }
                >
                  {detail.label}
                </span>
                <div className={isLongBlock ? 'min-w-0 pl-3' : 'min-w-0 flex-1'}>
                  {detail.path !== undefined ? (
                    actions !== null ? (
                      <button
                        type="button"
                        title={detail.path}
                        onClick={() => actions.openFile(detail.path!)}
                        className="inline-flex max-w-full items-center gap-1 rounded-sm bg-surface hairline border-border-hairline px-2 py-0.5 text-meta text-text-primary transition-colors duration-100 hover:bg-hover cursor-pointer"
                      >
                        <FileIcon size={12} className="shrink-0 text-text-tertiary" />
                        <span className="truncate">{detail.value}</span>
                      </button>
                    ) : (
                      <span
                        title={detail.path}
                        className="inline-flex max-w-full items-center gap-1 text-meta text-text-secondary"
                      >
                        <FileIcon size={12} className="shrink-0 text-text-tertiary" />
                        <span className="truncate">{detail.value}</span>
                      </span>
                    )
                  ) : detail.multiline ? (
                    <div
                      className={`whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-meta text-text-secondary ${
                        isLongBlock
                          ? 'rounded-sm bg-surface hairline border-border-hairline px-2.5 py-2 max-h-[240px] overflow-y-auto scroll-visible'
                          : ''
                      }`}
                    >
                      {detail.value}
                    </div>
                  ) : (
                    <span
                      className={
                        detail.mono
                          ? 'font-mono text-code text-text-secondary break-all'
                          : 'text-meta text-text-secondary break-words'
                      }
                    >
                      {detail.value}
                    </span>
                  )}
                </div>
              </div>
              );
            })}
            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1 h-6 px-2 rounded-sm text-micro text-text-secondary transition-colors duration-100 hover:bg-hover hover:text-text-primary cursor-pointer"
              >
                {copyFailed ? (
                  <AlertCircleIcon size={12} className="text-danger" />
                ) : copied ? (
                  <CheckIcon size={12} className="text-ok-ink" />
                ) : (
                  <CopyIcon size={12} />
                )}
                <span>{copyFailed ? '复制失败' : copied ? '已复制' : '复制原文'}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    );
  },
);
