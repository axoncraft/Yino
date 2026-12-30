import React from 'react';
import type { ConnectionSnapshot } from '@yino/ui-core/connectionTypes';
import { Button, IconButton } from '@yino/ui-core/components/ui/controls';
import { Chip, StateDot, Text } from '@yino/ui-core/components/ui/surfaces';
import { ServerLinkIcon, RefreshIcon } from '@yino/ui-core/icons';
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
    <MobileBottomSheet
      open={open}
      onClose={onClose}
      title="连接与主机管理"
      actions={
        <IconButton
          label="重新探测连接"
          disabled={busy}
          className="min-w-[44px] min-h-[44px]"
          onClick={onRetryProbe}
        >
          <RefreshIcon size={16} />
        </IconButton>
      }
    >
      <div className="space-y-3 pb-2">
        {snapshot !== null && health !== undefined && (
          <div className="p-3.5 rounded-xl bg-surface-sunken/70 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <StateDot state={busy ? 'ongoing' : health.dot} />
                <Text size="sm" strong className="truncate">
                  {snapshot.activeLabel}
                </Text>
              </div>
              <Chip>{snapshot.mode}</Chip>
            </div>
            <Text tone="secondary" size="xs" className="block">
              {health.detail}
            </Text>
          </div>
        )}

        {profiles.length > 1 && (
          <div className="rounded-xl bg-surface-sunken/70 overflow-clip">
            <MobileProfileList
              profiles={profiles}
              activeProfileId={snapshot?.activeId ?? null}
              switchingId={switchingId}
              onSwitch={onSwitchProfile}
            />
          </div>
        )}

        <Button
          variant="primary"
          size="md"
          className="w-full min-h-[48px] mobile-pressable"
          onClick={() => {
            onClose();
            onOpenConnect();
          }}
        >
          <ServerLinkIcon size={15} />
          新增或更换远端主机
        </Button>
      </div>
    </MobileBottomSheet>
  );
};
