import React from 'react';
import { ClipboardIcon } from '../../companionIcons';
import { CloseIcon, ImageIcon } from '../../icons';
import { Button } from '../ui/controls';
import type { ComposerClipboardCandidate } from './useComposerClipboard';

export interface ComposerClipboardStripProps {
  candidate: ComposerClipboardCandidate | null;
  busy: boolean;
  onApply: () => void;
  onDismiss: () => void;
}

/** 聚焦输入坞时浮于上方的紧凑剪贴板带入条（支持文本与图片缩略图）。 */
export const ComposerClipboardStrip: React.FC<ComposerClipboardStripProps> = ({
  candidate,
  busy,
  onApply,
  onDismiss,
}) => {
  if (candidate === null) return null;
  const isImage = candidate.kind === 'image';
  const hasDims =
    isImage &&
    typeof candidate.width === 'number' &&
    candidate.width > 0 &&
    typeof candidate.height === 'number' &&
    candidate.height > 0;

  return (
    <div className="mb-2 popover-up-in flex items-center gap-2.5 rounded-[14px] bg-surface hairline border-border shadow-lift px-2.5 py-1.5">
      {isImage ? (
        candidate.thumbnailDataUrl ? (
          <img
            src={candidate.thumbnailDataUrl}
            alt="剪贴板图片预览"
            className="h-9 w-9 shrink-0 rounded-[8px] object-cover hairline border-border-hairline bg-surface-sunken"
          />
        ) : (
          <span
            className="h-9 w-9 shrink-0 rounded-[8px] bg-surface-sunken inline-flex items-center justify-center text-text-secondary"
            aria-hidden="true"
          >
            <ImageIcon size={16} />
          </span>
        )
      ) : (
        <span className="shrink-0 inline-flex text-text-secondary pl-0.5" aria-hidden="true">
          <ClipboardIcon size={14} />
        </span>
      )}
      <div className="min-w-0 flex-1">
        {isImage ? (
          <>
            <span className="block truncate text-xs font-medium text-text-primary leading-4">
              剪贴板图片
            </span>
            {hasDims && (
              <span className="block truncate text-micro text-text-tertiary tabular-nums leading-4">
                {candidate.width} × {candidate.height}
              </span>
            )}
          </>
        ) : (
          <span className="block truncate text-xs text-text-secondary">
            {candidate.preview.length > 0 ? candidate.preview : '剪贴板内容'}
          </span>
        )}
      </div>
      <Button
        variant="outline"
        size="sm"
        disabled={busy}
        className="shrink-0 min-h-[32px] h-8 px-2.5 text-xs"
        onMouseDown={(event) => event.preventDefault()}
        onClick={onApply}
      >
        {isImage ? '添加' : '填入'}
      </Button>
      <button
        type="button"
        aria-label="忽略剪贴板内容"
        onMouseDown={(event) => event.preventDefault()}
        onClick={onDismiss}
        className="shrink-0 inline-flex h-7 w-7 items-center justify-center rounded-full text-text-tertiary hover:bg-hover hover:text-text-primary transition-colors"
      >
        <CloseIcon size={12} />
      </button>
    </div>
  );
};
