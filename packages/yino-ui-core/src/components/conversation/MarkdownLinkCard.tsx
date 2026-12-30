import React from 'react';
import {
  describeExternalLink,
  type ExternalLinkView,
} from '../../conversation/externalLinkMeta';
import { GlobeIcon, OpenInAppIcon } from '../../icons';

/** 电话听筒：仅外部电话链接卡片与确认弹窗使用，避免 icons.tsx 超过 700 行。 */
const PhoneIcon: React.FC<{ size?: number }> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4.6 7.3C5.5 9 6.9 10.4 8.7 11.4L10 10.1C10.2 9.9 10.5 9.8 10.8 9.9C11.5 10.2 12.2 10.3 13 10.3C13.4 10.3 13.7 10.6 13.7 11V13C13.7 13.4 13.4 13.7 13 13.7C7.1 13.7 2.3 8.9 2.3 3C2.3 2.6 2.6 2.3 3 2.3H5C5.4 2.3 5.7 2.6 5.7 3C5.7 3.8 5.8 4.5 6.1 5.2C6.2 5.5 6.1 5.8 5.9 6L4.6 7.3Z" stroke="currentColor" />
  </svg>
);

/** 外部应用卡片、确认弹窗与二维码菜单共用的中性语义徽标。 */
export const ExternalLinkBadge: React.FC<{
  view: ExternalLinkView;
  tone?: 'elevated' | 'sunken';
}> = ({ view, tone = 'elevated' }) => {
  const surfaceClass =
    tone === 'sunken'
      ? 'bg-surface-sunken hairline border-border-hairline text-text-primary'
      : 'bg-surface hairline border-border-strong shadow-surface-drop text-text-primary';
  return (
    <span
      aria-hidden="true"
      className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-md ${surfaceClass}`}
    >
      {view.kind === 'tel' ? (
        <PhoneIcon size={19} />
      ) : view.badgeText !== null ? (
        <span className="text-heading-3 font-semibold leading-none tracking-[-0.02em]">
          {view.badgeText}
        </span>
      ) : (
        <GlobeIcon size={19} />
      )}
    </span>
  );
};

function compactActionText(kind: ExternalLinkView['kind']): string {
  if (kind === 'mail') return '写信';
  if (kind === 'tel') return '拨打';
  return '打开';
}

export interface MarkdownLinkCardProps {
  url: string;
  label?: string;
  onOpen: (url: string, label?: string) => void;
}

/**
 * 会话正文里的原生链接卡片：用于独占一行/一段或列表项的已登记链接。
 *
 * 原始 URL、编码参数与协议串一律不渲染在卡片或悬浮提示上，点击统一走 openWebLink。
 */
export const MarkdownLinkCard: React.FC<MarkdownLinkCardProps> = ({
  url,
  label,
  onOpen,
}) => {
  const view = React.useMemo(() => describeExternalLink(url, label), [url, label]);
  const actionText = compactActionText(view.kind);
  const ariaLabel =
    view.subtitle !== null
      ? `${view.actionLabel}：${view.title}，${view.subtitle}`
      : `${view.actionLabel}：${view.title}`;

  return (
    <button
      type="button"
      aria-label={ariaLabel}
      onClick={() => onOpen(url, label)}
      className="w-full max-w-[440px] min-h-[64px] flex items-center gap-3 rounded-lg bg-surface hairline border-border-hairline px-3.5 py-2.5 text-left transition-[transform,opacity] duration-150 ease-out hover:bg-hover active:scale-[0.985] active:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus/40"
    >
      <ExternalLinkBadge view={view} tone="sunken" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-heading-4 font-semibold leading-[20px] text-text-primary line-clamp-2 break-words">
          {view.title}
        </span>
        {view.subtitle !== null && (
          <span className="truncate text-meta leading-[17px] text-text-secondary">
            {view.subtitle}
          </span>
        )}
      </span>
      <span
        aria-hidden="true"
        className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full bg-focus-soft px-3 text-meta font-medium text-text-link"
      >
        <span>{actionText}</span>
        <OpenInAppIcon size={12} />
      </span>
    </button>
  );
};
