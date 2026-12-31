import React from 'react';
import type { ConnectionSnapshot } from '@yino/ui-core/connectionTypes';
import { StateDot, Text } from '@yino/ui-core/components/ui/surfaces';
import { RefreshIcon, ServerLinkIcon } from '@yino/ui-core/icons';
import { triggerHaptic } from '../layout/nativeBridge';
import { MobileBottomSheet } from './MobileBottomSheet';
import { MobileProfileList } from './MobileProfileList';

export interface MobileHostSheetProps {
  open: boolean;
  onClose: () => void;
  snapshot: ConnectionSnapshot | null;
  busy: boolean;
  switchingId: string | null;
  onRetryProbe: () => void;
  onSwitchProfile: (profileId: string) => void;
  onOpenConnect: () => void;
}

/** 原生主机连接与快速切换底部表单。 */
export const MobileHostSheet: React.FC<MobileHostSheetProps> = ({
  open,
  onClose,
  snapshot,
  busy,
  switchingId,
  onRetryProbe,
  onSwitchProfile,
  onOpenConnect,
}) => {
  const health = snapshot?.health;
  const profiles = snapshot?.profiles ?? [];

  return (
    <MobileBottomSheet open={open} onClose={onClose} title="连接与主机">
      <div className="space-y-3 pb-2">
        {snapshot !== null && health !== undefined && (
          <div className="rounded-[16px] bg-surface-sunken px-4 py-3.5 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <StateDot state={busy ? 'ongoing' : health.dot} />
                <span className="text-body font-semibold text-text-primary truncate">
                  {snapshot.activeLabel}
                </span>
              </div>
              <span className="shrink-0 rounded-full bg-surface hairline border-border-hairline px-2.5 py-0.5 text-micro font-medium text-text-secondary">
                {snapshot.mode}
              </span>
            </div>
            <Text tone="secondary" size="xs" className="block pl-4 tabular-nums">
              {health.detail}
            </Text>
          </div>
        )}

        {profiles.length > 1 && (
          <div className="rounded-[16px] bg-surface-sunken overflow-clip">
            <MobileProfileList
              profiles={profiles}
              activeProfileId={snapshot?.activeId ?? null}
              switchingId={switchingId}
              onSwitch={onSwitchProfile}
            />
          </div>
        )}

        <div className="grid grid-cols-2 gap-2.5 pt-1">
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              triggerHaptic('selection');
              onRetryProbe();
            }}
            className="h-[46px] rounded-[14px] bg-surface-sunken hairline border-border-hairline text-row font-medium text-text-primary inline-flex items-center justify-center gap-1.5 mobile-pressable disabled:opacity-50"
          >
            <RefreshIcon size={15} className={busy ? 'state-spinner' : ''} />
            <span>{busy ? '检测中…' : '重新检测'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              triggerHaptic('selection');
              onClose();
              onOpenConnect();
            }}
            className="h-[46px] rounded-[14px] bg-primary text-primary-foreground text-row font-medium inline-flex items-center justify-center gap-1.5 mobile-pressable"
          >
            <ServerLinkIcon size={15} />
            <span>添加主机</span>
          </button>
        </div>
      </div>
    </MobileBottomSheet>
  );
};
