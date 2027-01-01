import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Button, IconButton } from '@yino/ui-core/components/ui/controls';
import { ReleaseNotesView } from '@yino/ui-core/components/ui/ReleaseNotesView';
import { Banner, Panel, StateDot, Text } from '@yino/ui-core/components/ui/surfaces';
import { UpdateProgressBar, formatBytes } from '@yino/ui-core/components/ui/UpdateProgressBar';
import { useExitLifecycle } from '@yino/ui-core/components/ui/useExitLifecycle';
import { useFocusTrap } from '@yino/ui-core/components/ui/useFocusTrap';
import { AlertCircleIcon, DownloadIcon, SpinnerIcon, YinoLogo } from '@yino/ui-core/icons';
import { normalizeVersionTag } from '@yino/ui-core/releaseNotes';
import { registerBackHandler, triggerHaptic } from '../layout/nativeBridge';
import {
  cancelMobileUpdateDownload,
  closeUpdatePrompt,
  installUpdate,
  isVersionSkipped,
  openUpdatePrompt,
  setPreferProxy,
  skipCurrentVersion,
  useMobileUpdate,
} from './mobileUpdate';

/*
 * 抽屉底部的「新版本」入口与全局唯一的居中更新确认弹窗。
 *
 * 商业化 App 口径：版本更新是高意图决策而非表单抽屉，因此使用居中圆角卡片
 * （无拖把条与右上角多余 ×），保持 1 主 + 1 次按钮与一条弱化的跳过入口；
 * 网关代理仅在下载失败时作为重试备选出现，常态自动直连并在失败时无感切代理。
 */

export interface MobileUpdateHintProps {
  /** 窄栏形态：只放图标与角标，不显示版本号。 */
  compact?: boolean;
}

/** 全局唯一的更新确认与进度弹窗：独立挂载在工作台顶层。 */
export const MobileUpdatePrompt: React.FC = () => {
  const {
    result,
    phase,
    error,
    acting,
    cancelling,
    promptOpen,
    downloadedBytes,
    totalBytes,
    percent,
    speedBps,
    source,
    preferProxy,
  } = useMobileUpdate();
  const cardRef = useRef<HTMLDivElement | null>(null);
  const lifecycle = useExitLifecycle(promptOpen && result !== null);
  useFocusTrap(cardRef, promptOpen && result !== null);

  useEffect(() => {
    if (!promptOpen || result === null) return undefined;
    const offBack = registerBackHandler(() => {
      closeUpdatePrompt();
      return true;
    });
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      closeUpdatePrompt();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      offBack();
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [promptOpen, result]);

  if (!lifecycle.mounted || result === null) return null;

  const current = normalizeVersionTag(result.current);
  const latest = normalizeVersionTag(result.latest);
  const sizeBytes = totalBytes > 0 ? totalBytes : (result.asset_size ?? 0);
  const busy =
    phase === 'downloading' || phase === 'verifying' || phase === 'installing' || cancelling;
  const showNotes = phase === 'available' || phase === 'ready';

  let title = `发现新版本 ${latest}`;
  if (phase === 'downloading') title = `正在下载 ${latest}`;
  else if (phase === 'verifying') title = '正在校验安装包';
  else if (phase === 'ready') title = '更新已准备就绪';
  else if (phase === 'waiting_permission') title = '需要允许安装应用';
  else if (phase === 'installing') title = '正在打开安装器';
  else if (phase === 'error') title = '更新未能完成';

  return createPortal(
    <div
      className={`fixed inset-0 z-[1050] flex items-center justify-center p-5 ${
        lifecycle.state === 'closed' ? 'pointer-events-none' : ''
      }`}
      data-state={lifecycle.state}
    >
      <div
        aria-hidden="true"
        className="modal-static-backdrop overlay-scrim-in absolute inset-0"
        data-state={lifecycle.state}
        onClick={closeUpdatePrompt}
      />
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        data-state={lifecycle.state}
        className="modal-spring-surface overlay-panel-in relative w-full max-w-[360px] max-h-[82vh] flex flex-col overflow-clip rounded-[20px] bg-surface shadow-modal hairline border-border-hairline px-5 pt-5 pb-4"
      >
        <div className="shrink-0 flex flex-col items-center text-center gap-2 pb-3">
          <YinoLogo size={36} />
          <Text size="base" strong className="block text-text-primary">
            {title}
          </Text>
          <div className="flex items-center justify-center gap-2 text-xs text-text-tertiary tabular-nums">
            <span>
              {current} → {latest}
            </span>
            {sizeBytes > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span>{formatBytes(sizeBytes)}</span>
              </>
            )}
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto space-y-3 pb-3">
          {showNotes && (
            <ReleaseNotesView notes={result.release_notes} maxHeightClassName="max-h-none" />
          )}

          {phase === 'downloading' && (
            <Panel className="p-3">
              <UpdateProgressBar
                downloadedBytes={downloadedBytes}
                totalBytes={sizeBytes}
                percent={percent}
                speedBps={speedBps}
                stageLabel={
                  cancelling
                    ? '正在取消下载…'
                    : source === 'proxy'
                      ? '正在经主机代理下载…'
                      : '正在下载安装包…'
                }
              />
            </Panel>
          )}

          {(phase === 'verifying' || phase === 'installing') && acting !== null && (
            <Panel className="p-3 flex items-center gap-2">
              <StateDot state="ongoing" tone="accent" />
              <Text size="sm" tone="secondary">
                {acting}
              </Text>
            </Panel>
          )}

          {error !== null && (
            <Banner tone="danger" icon={<AlertCircleIcon size={14} />} title={error} />
          )}
        </div>

        <div className="shrink-0 space-y-2 pt-1">
          {phase === 'downloading' ? (
            <div className="flex items-center gap-2.5">
              <Button
                variant="danger"
                className="flex-1 min-h-[44px] rounded-[12px]"
                disabled={cancelling}
                onClick={() => void cancelMobileUpdateDownload()}
              >
                {cancelling ? '正在取消…' : '取消下载'}
              </Button>
              <Button
                variant="primary"
                className="flex-1 min-h-[44px] rounded-[12px]"
                onClick={closeUpdatePrompt}
              >
                后台下载
              </Button>
            </div>
          ) : phase === 'waiting_permission' ? (
            <div className="flex items-center gap-2.5">
              <Button
                variant="outline"
                className="flex-1 min-h-[44px] rounded-[12px]"
                onClick={closeUpdatePrompt}
              >
                稍后
              </Button>
              <Button
                variant="primary"
                className="flex-1 min-h-[44px] rounded-[12px]"
                disabled={cancelling}
                onClick={() => void installUpdate()}
              >
                继续安装
              </Button>
            </div>
          ) : phase === 'error' ? (
            <>
              <div className="flex items-center gap-2.5">
                <Button
                  variant="outline"
                  className="flex-1 min-h-[44px] rounded-[12px]"
                  onClick={closeUpdatePrompt}
                >
                  稍后
                </Button>
                <Button
                  variant="primary"
                  className="flex-1 min-h-[44px] rounded-[12px]"
                  disabled={busy}
                  onClick={() => void installUpdate(preferProxy)}
                >
                  重试下载
                </Button>
              </div>
              {result.proxy_available === true && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setPreferProxy(true);
                    void installUpdate(true);
                  }}
                  className="w-full py-1.5 text-xs text-text-link hover:text-text-primary disabled:opacity-45 cursor-pointer"
                >
                  改用主机代理重试
                </button>
              )}
            </>
          ) : (
            <>
              <div className="flex items-center gap-2.5">
                <Button
                  variant="outline"
                  className="flex-1 min-h-[44px] rounded-[12px]"
                  onClick={closeUpdatePrompt}
                >
                  稍后
                </Button>
                <Button
                  variant="primary"
                  className="flex-1 min-h-[44px] rounded-[12px]"
                  disabled={busy}
                  onClick={() => void installUpdate(preferProxy)}
                >
                  {phase === 'ready' ? '立即安装' : '立即更新'}
                </Button>
              </div>
              {phase === 'available' && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={skipCurrentVersion}
                  className="w-full py-1.5 text-xs text-text-tertiary hover:text-text-secondary disabled:opacity-45 cursor-pointer"
                >
                  跳过此版本
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
};

/** 抽屉与窄栏共用的「新版本」入口。 */
export const MobileUpdateHint: React.FC<MobileUpdateHintProps> = ({ compact = false }) => {
  const { result, phase, percent, acting, cancelling, skippedVersion } = useMobileUpdate();
  const skipped = isVersionSkipped(result, skippedVersion);
  const busy =
    phase === 'downloading' || phase === 'verifying' || phase === 'installing' || cancelling;
  if (
    result === null ||
    !result.update_available ||
    (result.download_url.length === 0 && result.proxy_available !== true) ||
    (skipped && !busy && phase !== 'ready' && phase !== 'waiting_permission')
  ) {
    return null;
  }
  const latest = normalizeVersionTag(result.latest);
  const open = (): void => {
    triggerHaptic('selection');
    openUpdatePrompt();
  };

  let label = `新版本 ${latest}`;
  if (cancelling) label = '取消中…';
  else if (phase === 'downloading') label = `下载中 ${percent}%`;
  else if (phase === 'verifying') label = '校验中…';
  else if (phase === 'ready') label = '点击安装';
  else if (phase === 'waiting_permission') label = '待授权安装';
  else if (acting !== null) label = acting;

  if (compact) {
    return (
      <IconButton
        label={label}
        className="relative min-w-[44px] min-h-[44px] mobile-pressable"
        onClick={open}
      >
        {busy ? <SpinnerIcon size={18} className="state-spinner" /> : <DownloadIcon size={18} />}
        <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-primary" />
      </IconButton>
    );
  }

  return (
    <Button
      variant={phase === 'ready' ? 'primary' : 'outline'}
      size="sm"
      className="w-full min-h-[44px] mb-1.5 mobile-pressable tabular-nums"
      onClick={open}
    >
      {busy ? <SpinnerIcon size={15} className="state-spinner" /> : <DownloadIcon size={15} />}
      {label}
    </Button>
  );
};
