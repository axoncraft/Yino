import React, { useMemo } from 'react';
import { Text } from '@yino/ui-core/components/ui/surfaces';
import { OpenInAppIcon } from '@yino/ui-core/icons';
import { describeExternalLink } from '@yino/ui-core/conversation/externalLinkMeta';
import { ExternalLinkBadge } from '@yino/ui-core/components/conversation/MarkdownLinkCard';
import { triggerHaptic } from '../layout/nativeBridge';
import { MobileBottomSheet } from './MobileBottomSheet';

export interface MobileOpenLinkSheetProps {
  /** 待确认的外部应用链接；null 表示不显示。 */
  url: string | null;
  /** 链接的可读名称（如 Markdown 锚文本），缺省时按协议解析生成。 */
  label?: string;
  onApprove: () => void;
  onCancel: () => void;
}

/** 会话里的自定义协议链接与二维码属外部输入，唤起外部应用前仅展示目标应用与可读信息供确认。 */
export const MobileOpenLinkSheet: React.FC<MobileOpenLinkSheetProps> = ({
  url,
  label,
  onApprove,
  onCancel,
}) => {
  const view = useMemo(
    () => (url !== null ? describeExternalLink(url, label) : null),
    [url, label],
  );

  return (
    <MobileBottomSheet open={url !== null} onClose={onCancel} title="打开外部应用">
      {view !== null && (
        <div className="flex flex-col gap-3 pb-4">
          <div className="flex items-center gap-3.5 rounded-lg bg-surface-sunken hairline border-border-hairline px-4 py-4">
            <ExternalLinkBadge view={view} />
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="text-heading-4 font-semibold text-text-primary line-clamp-2 break-words">
                {view.title}
              </span>
              {view.subtitle !== null && (
                <Text size="meta" tone="secondary" truncate>
                  {view.subtitle}
                </Text>
              )}
            </div>
          </div>

          <Text size="meta" tone="tertiary" className="px-1">
            {view.notice}
          </Text>

          <div className="flex gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                onCancel();
              }}
              className="flex-1 min-h-[48px] rounded-md bg-surface-sunken hairline border-border-hairline text-text-primary text-sm font-medium mobile-pressable"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => {
                triggerHaptic('confirm');
                onApprove();
              }}
              className="flex-1 min-h-[48px] inline-flex items-center justify-center gap-1.5 rounded-md bg-primary text-primary-foreground text-sm font-medium mobile-pressable"
            >
              <span>{view.actionLabel}</span>
              <OpenInAppIcon size={15} />
            </button>
          </div>
        </div>
      )}
    </MobileBottomSheet>
  );
};
