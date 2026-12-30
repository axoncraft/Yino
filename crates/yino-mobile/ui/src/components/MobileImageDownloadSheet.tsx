import React, { useMemo } from 'react';
import { Text } from '@yino/ui-core/components/ui/surfaces';
import { AlertCircleIcon, DownloadIcon, OpenInAppIcon } from '@yino/ui-core/icons';
import { triggerHaptic } from '../layout/nativeBridge';
import { MobileBottomSheet } from './MobileBottomSheet';
import { ExternalLinkBadge } from '@yino/ui-core/components/conversation/MarkdownLinkCard';
import { describeQrPayload } from '@yino/ui-core/conversation/externalLinkMeta';

export interface MobileImageDownloadSheetProps {
  open: boolean;
  onClose: () => void;
  onDownload: () => void;
  /** 长按图片解码出的二维码文本；null 表示未识别到。 */
  qrPayload?: string | null;
  /** 识别出的二维码是可打开链接时，走统一受控打开器。 */
  onOpenQr?: (url: string) => void;
}

/**
 * 长按正文图片弹出的操作菜单：识别图中二维码与下载到相册。
 *
 * 长按只负责打开这里的确认菜单；用户按下后才真正解码或写相册，
 * 避免误触长按直接唤起外部应用或把图片存进相册。
 */
export const MobileImageDownloadSheet: React.FC<MobileImageDownloadSheetProps> = ({
  open,
  onClose,
  onDownload,
  qrPayload = null,
  onOpenQr,
}) => {
  const qrView = useMemo(
    () => (qrPayload !== null ? describeQrPayload(qrPayload) : null),
    [qrPayload],
  );
  return (
    <MobileBottomSheet open={open} onClose={onClose} title="图片">
      <div className="flex flex-col gap-2.5 pb-2">
        {qrView !== null && qrView.kind === 'restricted' && (
          <div className="w-full flex items-center gap-3 rounded-lg bg-surface-sunken hairline border-border-hairline px-3.5 py-3 min-h-[64px]">
            <span
              aria-hidden="true"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md bg-surface hairline border-border-hairline text-text-tertiary"
            >
              <AlertCircleIcon size={18} />
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <Text size="sm" strong>
                {qrView.title}
              </Text>
              <Text tone="tertiary" size="meta" className="line-clamp-2 break-words">
                {qrView.summary}
              </Text>
            </span>
          </div>
        )}
        {qrView !== null && qrView.kind === 'text' && (
          <div className="w-full flex flex-col gap-1 rounded-lg bg-surface-sunken hairline border-border-hairline px-3.5 py-3">
            <Text size="sm" strong>
              {qrView.title}
            </Text>
            <Text tone="secondary" size="meta" className="line-clamp-2 break-words">
              {qrView.summary}
            </Text>
          </div>
        )}
        {qrView !== null && qrView.kind === 'openable' && qrPayload !== null && onOpenQr !== undefined && (
          <button
            type="button"
            className="w-full flex items-center gap-3 rounded-lg bg-surface-sunken hairline border-border-hairline px-3.5 py-3 min-h-[64px] text-left mobile-pressable"
            onClick={() => {
              triggerHaptic('selection');
              onClose();
              onOpenQr(qrPayload);
            }}
          >
            <ExternalLinkBadge view={qrView.link} />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <Text size="sm" strong>
                识别图中二维码
              </Text>
              <Text tone="secondary" size="meta" truncate>
                {qrView.summary}
              </Text>
            </span>
            <OpenInAppIcon size={16} className="shrink-0 text-text-tertiary" />
          </button>
        )}
        <button
          type="button"
          className="w-full flex items-center gap-3 rounded-lg bg-surface-sunken hairline border-border-hairline px-3.5 py-3 min-h-[64px] text-left mobile-pressable"
          onClick={() => {
            triggerHaptic('selection');
            onDownload();
          }}
        >
          <span
            aria-hidden="true"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md bg-surface hairline border-border-hairline text-text-primary"
          >
            <DownloadIcon size={18} />
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <Text size="sm" strong>
              下载
            </Text>
            <Text tone="tertiary" size="meta">
              保存图片到系统相册
            </Text>
          </span>
        </button>
      </div>
    </MobileBottomSheet>
  );
};
