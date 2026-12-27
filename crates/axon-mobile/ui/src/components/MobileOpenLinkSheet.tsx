import React from 'react';
import { Text } from '@axon/ui-core/components/ui/surfaces';
import { GlobeIcon } from '@axon/ui-core/icons';
import { triggerHaptic } from '../layout/nativeBridge';
import { MobileBottomSheet } from './MobileBottomSheet';

export interface MobileOpenLinkSheetProps {
  /** 待确认的外部应用链接；null 表示不显示。 */
  url: string | null;
  onApprove: () => void;
  onCancel: () => void;
}

/** 会话里的自定义协议链接与二维码属外部输入，唤起外部应用前请用户确认。 */
export const MobileOpenLinkSheet: React.FC<MobileOpenLinkSheetProps> = ({
  url,
  onApprove,
  onCancel,
}) => (
  <MobileBottomSheet open={url !== null} onClose={onCancel} title="打开外部应用">
    <div className="flex flex-col gap-3 pb-4">
      <div className="flex items-start gap-3 rounded-xl bg-surface-sunken px-3 py-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface hairline border-border-hairline text-text-primary">
          <GlobeIcon size={16} />
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <Text size="sm" strong>
            即将离开 Axon，唤起外部应用
          </Text>
          <Text size="micro" tone="tertiary" className="break-all">
            {url ?? ''}
          </Text>
        </div>
      </div>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => {
            triggerHaptic('selection');
            onCancel();
          }}
          className="flex-1 min-h-[48px] rounded-xl bg-surface-sunken text-text-primary text-sm font-medium mobile-pressable"
        >
          取消
        </button>
        <button
          type="button"
          onClick={() => {
            triggerHaptic('confirm');
            onApprove();
          }}
          className="flex-1 min-h-[48px] rounded-xl bg-primary text-white text-sm font-medium mobile-pressable"
        >
          打开应用
        </button>
      </div>
    </div>
  </MobileBottomSheet>
);
