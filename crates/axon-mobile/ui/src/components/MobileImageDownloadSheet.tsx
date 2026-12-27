import React from 'react';
import { Text } from '@axon/ui-core/components/ui/surfaces';
import { externalLinkScheme } from '@axon/ui-core/conversation/openWebLink';
import { DownloadIcon, OpenInAppIcon } from '@axon/ui-core/icons';
import { triggerHaptic } from '../layout/nativeBridge';
import { MobileBottomSheet } from './MobileBottomSheet';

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
  const openable = qrPayload !== null && externalLinkScheme(qrPayload) !== null;
  return (
    <MobileBottomSheet open={open} onClose={onClose} title="图片">
      {qrPayload !== null && !openable && (
        <Text size="micro" tone="tertiary" className="break-all pb-2">
          识别到二维码：{qrPayload.slice(0, 120)}
        </Text>
      )}
      {openable && qrPayload !== null && onOpenQr !== undefined && (
        <button
          type="button"
          className="w-full flex items-center gap-3 rounded-xl bg-surface-sunken px-3 py-3 min-h-[64px] text-left mobile-pressable"
          onClick={() => {
            triggerHaptic('selection');
            onClose();
            onOpenQr(qrPayload);
          }}
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface hairline border-border-hairline text-text-primary">
            <OpenInAppIcon size={16} />
          </span>
          <span className="flex min-w-0 flex-col gap-0.5">
            <Text size="sm" strong>
              识别图中二维码
            </Text>
            <Text tone="tertiary" size="micro" className="truncate">
              {qrPayload}
            </Text>
          </span>
        </button>
      )}
      <button
        type="button"
        className="w-full flex items-center gap-3 rounded-xl bg-surface-sunken px-3 py-3 min-h-[64px] text-left mobile-pressable"
        onClick={() => {
          triggerHaptic('selection');
          onDownload();
        }}
      >
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface hairline border-border-hairline text-text-primary">
          <DownloadIcon size={16} />
        </span>
        <span className="flex min-w-0 flex-col gap-0.5">
          <Text size="sm" strong>
            下载
          </Text>
          <Text tone="tertiary" size="micro">
            保存图片到系统相册
          </Text>
        </span>
      </button>
      <div className="h-1" />
    </MobileBottomSheet>
  );
};
