import React from 'react';
import {
  formatInlineCodeParts,
  parseReleaseNotes,
  type ReleaseNoteTone,
} from '../../releaseNotes';

export interface ReleaseNotesViewProps {
  /** 原始更新说明 Markdown 文本。 */
  notes: string | null | undefined;
  /** 无具体条目时的兜底说明。 */
  emptyFallback?: string;
  /** 容器最大高度类名。 */
  maxHeightClassName?: string;
}

const TONE_BADGE_CLASS: Record<ReleaseNoteTone, string> = {
  added: 'bg-ok-soft text-ok-ink',
  changed: 'bg-gold-soft text-gold-ink',
  fixed: 'bg-focus-soft text-text-secondary',
  security: 'bg-danger-soft text-danger',
  neutral: 'bg-focus-soft text-text-secondary',
};

const InlineText: React.FC<{ text: string }> = ({ text }) => (
  <>
    {formatInlineCodeParts(text).map((part, idx) =>
      part.code ? (
        <code
          key={idx}
          className="rounded-sm bg-code-inline px-1 py-0.5 font-mono text-[11px] text-code-ink"
        >
          {part.text}
        </code>
      ) : (
        <React.Fragment key={idx}>{part.text}</React.Fragment>
      ),
    )}
  </>
);

/**
 * 跨端共用的结构化更新说明视图。
 *
 * 仅使用安全 JSX 渲染 Keep a Changelog 摘要，不解析原始 HTML，
 * 并统一使用主题令牌呈现分组徽标与条目层级。
 */
export const ReleaseNotesView: React.FC<ReleaseNotesViewProps> = ({
  notes,
  emptyFallback = '本次更新包含稳定性改进与体验优化。',
  maxHeightClassName = 'max-h-56',
}) => {
  const sections = React.useMemo(() => parseReleaseNotes(notes), [notes]);

  if (sections.length === 0) {
    return (
      <div className="rounded-md bg-surface-sunken px-3.5 py-3 text-xs leading-5 text-text-secondary">
        {emptyFallback}
      </div>
    );
  }

  return (
    <div
      className={`${maxHeightClassName} overflow-y-auto scroll-visible rounded-md bg-surface-sunken px-3.5 py-3 space-y-3`}
    >
      {sections.map((section, sectionIdx) => (
        <section key={`${section.title}-${sectionIdx}`} className="space-y-1.5">
          {section.title.length > 0 && (
            <div className="flex items-center">
              <span
                className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium leading-4 ${TONE_BADGE_CLASS[section.tone]}`}
              >
                {section.title}
              </span>
            </div>
          )}
          <ul className="space-y-1.5 text-xs leading-5 text-text-secondary">
            {section.items.map((item, itemIdx) => (
              <li key={itemIdx} className="flex items-start gap-2 min-w-0">
                <span
                  aria-hidden="true"
                  className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-text-tertiary"
                />
                <span className="min-w-0 break-words">
                  {item.lead !== undefined && item.lead.length > 0 && (
                    <strong className="font-medium text-text-primary">{item.lead}：</strong>
                  )}
                  <InlineText text={item.text} />
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
};
