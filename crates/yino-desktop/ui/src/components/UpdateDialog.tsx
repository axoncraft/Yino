import React, { useCallback, useEffect, useState } from 'react';
import * as ipc from '@yino/ui-core/ipc';
import { Button } from '@yino/ui-core/components/ui/controls';
import { Dialog, type DialogAction } from '@yino/ui-core/components/ui/modal';
import { ReleaseNotesView } from '@yino/ui-core/components/ui/ReleaseNotesView';
import { Banner, Panel, StateDot, Text } from '@yino/ui-core/components/ui/surfaces';
import { UpdateProgressBar, formatBytes } from '@yino/ui-core/components/ui/UpdateProgressBar';
import { AlertCircleIcon } from '@yino/ui-core/icons';
import { normalizeVersionTag } from '@yino/ui-core/releaseNotes';
import {
  cancelUpdateDownload,
  checkForUpdate,
  closeUpdateDialog,
  installUpdateAndRestart,
  skipCurrentUpdateVersion,
  startUpdateDownload,
  useDesktopUpdate,
  useDesktopUpdateSelector,
} from '../desktopUpdate';

const UpdateDialogBody: React.FC<{ dialogOpen: boolean }> = ({ dialogOpen }) => {
  const { snapshot, readiness, probingReadiness, submitting, commandError } = useDesktopUpdate();
  const [openError, setOpenError] = useState<string | null>(null);

  useEffect(() => {
    if (!dialogOpen) {
      setOpenError(null);
    }
  }, [dialogOpen]);

  const openFallback = useCallback((url: string) => {
    if (url.length === 0) return;
    void ipc
      .openExternalUrl(url)
      .then(() => setOpenError(null))
      .catch((failure: unknown) => {
        setOpenError(failure instanceof Error ? failure.message : '无法打开外部下载页');
      });
  }, []);

  if (snapshot === null) return null;

  const currentVersion = normalizeVersionTag(snapshot.currentVersion);
  const targetVersion = normalizeVersionTag(snapshot.targetVersion);
  const fallbackHref = snapshot.downloadUrl || snapshot.releaseUrl;
  const activeCount =
    (readiness?.interactionsProcessing ?? 0) + (readiness?.interactionsPending ?? 0);
  const rawFailure = commandError ?? openError;
  const showCommandBanner =
    rawFailure !== null &&
    rawFailure.length > 0 &&
    !(snapshot.phase === 'error' && rawFailure === snapshot.error);
  const canInAppUpdate = snapshot.inAppSupported ?? snapshot.managedInstall;
  const showTargetRelease =
    snapshot.phase !== 'idle' && snapshot.phase !== 'checking' && targetVersion.length > 0;
  const showReleaseNotes = snapshot.phase === 'available' || snapshot.phase === 'ready';
  const hasChecked =
    snapshot.hasChecked === true ||
    (snapshot.hasChecked === undefined && snapshot.stageLabel.length > 0);

  let title = '版本更新';
  let primary: DialogAction | undefined;
  let secondary: (DialogAction & { danger?: boolean }) | undefined;
  let hint: string | undefined;

  switch (snapshot.phase) {
    case 'checking':
      title = '正在检测更新';
      primary = {
        label: '正在检测…',
        busy: true,
        busyLabel: '正在检测…',
        onClick: () => undefined,
      };
      secondary = {
        label: '关闭',
        onClick: closeUpdateDialog,
      };
      hint = '正在获取最新版本信息…';
      break;

    case 'available':
      title = `发现新版本 ${targetVersion}`;
      if (canInAppUpdate) {
        primary = {
          label: '立即更新',
          busy: submitting,
          busyLabel: '正在准备下载…',
          onClick: () => void startUpdateDownload(),
        };
        secondary = {
          label: '稍后',
          disabled: submitting,
          onClick: closeUpdateDialog,
        };
        hint = snapshot.totalBytes > 0 ? `更新包约 ${formatBytes(snapshot.totalBytes)}` : undefined;
      } else {
        primary = {
          label: '前往下载',
          disabled: fallbackHref.length === 0,
          onClick: () => openFallback(fallbackHref),
        };
        secondary = {
          label: '稍后',
          onClick: closeUpdateDialog,
        };
        hint = snapshot.managedInstall
          ? '本次发布缺少当前平台的自动更新包，请前往发布页下载'
          : '当前安装方式暂不支持自动更新，请前往发布页下载安装包';
      }
      break;

    case 'downloading':
      title = `正在下载 ${targetVersion}`;
      primary = {
        label: '后台下载',
        onClick: closeUpdateDialog,
      };
      secondary = {
        label: '取消下载',
        danger: true,
        disabled: submitting,
        onClick: () => void cancelUpdateDownload(),
      };
      hint = '关闭窗口后仍会继续下载，下次打开可续传';
      break;

    case 'verifying':
      title = `正在准备更新 ${targetVersion}`;
      primary = {
        label: '后台等待',
        onClick: closeUpdateDialog,
      };
      hint = '正在校验安装包并准备更新…';
      break;

    case 'ready':
      title = `新版本 ${targetVersion} 已准备就绪`;
      primary = {
        label: readiness?.activeTasks ? '停止任务并重启更新' : '立即重启更新',
        busy: probingReadiness || submitting,
        busyLabel: submitting ? '正在切换版本并重启…' : '正在检查任务状态…',
        onClick: () => void installUpdateAndRestart(Boolean(readiness?.activeTasks)),
      };
      secondary = {
        label: '稍后',
        disabled: submitting,
        onClick: closeUpdateDialog,
      };
      hint = '更新将同步升级命令行、后台服务与桌面工作台';
      break;

    case 'installing':
      title = '正在切换版本并重启';
      hint = '请稍候，旧进程退出后将自动拉起新版桌面工作台';
      break;

    case 'error':
      title = '更新未能完成';
      if (snapshot.failedOperation === 'check') {
        primary = {
          label: '重新检测',
          onClick: () => void checkForUpdate(true),
        };
      } else if (snapshot.failedOperation === 'install') {
        primary = {
          label: readiness?.activeTasks ? '停止任务并重试更新' : '重试重启更新',
          busy: probingReadiness || submitting,
          busyLabel: submitting ? '正在重试重启更新…' : '正在检查任务状态…',
          onClick: () => void installUpdateAndRestart(Boolean(readiness?.activeTasks)),
        };
      } else if (canInAppUpdate) {
        primary = {
          label: '重试下载',
          busy: submitting,
          busyLabel: '正在准备下载…',
          onClick: () => void startUpdateDownload(),
        };
      }
      if (fallbackHref.length > 0) {
        secondary = {
          label: '前往发布页',
          disabled: submitting,
          onClick: () => openFallback(fallbackHref),
        };
      }
      break;

    default:
      title = hasChecked ? '已是最新版本' : '版本更新';
      primary = {
        label: hasChecked ? '重新检测' : '检查更新',
        onClick: () => void checkForUpdate(true),
      };
      secondary = {
        label: '关闭',
        onClick: closeUpdateDialog,
      };
      hint = hasChecked ? '当前已是最新正式版本' : '尚未检查更新，点击即可获取最新版本信息';
      break;
  }

  return (
    <Dialog
      open={dialogOpen}
      onClose={closeUpdateDialog}
      title={title}
      size="md"
      primary={primary}
      secondary={secondary}
      hint={hint}
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Text size="sm" tone="secondary" className="tabular-nums">
            {showTargetRelease ? `${currentVersion} → ${targetVersion}` : `当前版本 ${currentVersion}`}
          </Text>
          <div className="flex items-center gap-2.5">
            {showTargetRelease && snapshot.totalBytes > 0 && (
              <Text size="xs" tone="tertiary" className="tabular-nums">
                {formatBytes(snapshot.totalBytes)}
              </Text>
            )}
            {snapshot.phase === 'available' && canInAppUpdate && fallbackHref.length > 0 && (
              <button
                type="button"
                onClick={() => openFallback(snapshot.releaseUrl || fallbackHref)}
                className="text-xs text-text-link hover:text-text-primary hover:underline cursor-pointer"
              >
                查看发行页
              </button>
            )}
          </div>
        </div>

        {snapshot.phase === 'downloading' && (
          <Panel className="p-3">
            <UpdateProgressBar
              downloadedBytes={snapshot.downloadedBytes}
              totalBytes={snapshot.totalBytes}
              percent={snapshot.percent}
              speedBps={snapshot.speedBps}
              stageLabel={snapshot.stageLabel}
            />
          </Panel>
        )}

        {(snapshot.phase === 'verifying' || snapshot.phase === 'installing') && (
          <Panel className="p-3 flex items-center gap-2.5">
            <StateDot state="ongoing" tone="accent" />
            <Text size="sm" tone="secondary">
              {snapshot.stageLabel}
            </Text>
          </Panel>
        )}

        {(snapshot.phase === 'ready' ||
          (snapshot.phase === 'error' && snapshot.failedOperation === 'install')) &&
          readiness?.activeTasks === true && (
            <Panel className="p-3 flex items-start gap-2.5">
              <StateDot state="warning" className="mt-1" />
              <div className="space-y-0.5 min-w-0">
                <Text size="sm" strong tone="warning" className="block">
                  检测到 {activeCount} 个正在处理或排队的后台任务
                </Text>
                <Text size="xs" tone="secondary" className="block">
                  立即重启更新将重启后台服务，建议等待任务收口或确认后再停止并更新。
                </Text>
              </div>
            </Panel>
          )}

        {snapshot.phase === 'error' && (
          <div className="space-y-2">
            <Banner
              tone="danger"
              icon={<AlertCircleIcon size={14} />}
              title={snapshot.error || '更新过程中发生异常'}
              details={snapshot.hint.length > 0 ? [snapshot.hint] : undefined}
            />
            {snapshot.technicalDetails.length > 0 && (
              <details className="text-xs text-text-tertiary">
                <summary className="cursor-pointer select-none hover:text-text-secondary">
                  查看技术详情
                </summary>
                <pre className="mt-1.5 p-2 rounded-sm bg-surface-sunken text-code font-mono whitespace-pre-wrap break-all">
                  {snapshot.technicalDetails}
                </pre>
              </details>
            )}
          </div>
        )}

        {showCommandBanner && (
          <Banner tone="danger" icon={<AlertCircleIcon size={14} />} title={rawFailure} />
        )}

        {showReleaseNotes && (
          <div className="space-y-1.5">
            <Text size="xs" strong tone="secondary" className="block">
              更新内容
            </Text>
            <ReleaseNotesView notes={snapshot.releaseNotes} maxHeightClassName="max-h-56" />
          </div>
        )}

        {snapshot.phase === 'available' && (
          <div className="flex justify-start">
            <Button variant="ghost" size="sm" onClick={skipCurrentUpdateVersion}>
              跳过此版本
            </Button>
          </div>
        )}
      </div>
    </Dialog>
  );
};

/**
 * 桌面端应用内更新详情、后台下载进度与重启确认弹窗。
 *
 * 关闭且退场完成后卸载主体，避免后台下载的高频进度事件在关闭态反复重建弹窗树。
 */
export const UpdateDialog: React.FC = () => {
  const { dialogOpen, hasSnapshot } = useDesktopUpdateSelector(
    (view) => ({
      dialogOpen: view.dialogOpen,
      hasSnapshot: view.snapshot !== null,
    }),
    (a, b) => a.dialogOpen === b.dialogOpen && a.hasSnapshot === b.hasSnapshot,
  );
  const [mounted, setMounted] = useState(dialogOpen);

  useEffect(() => {
    if (dialogOpen) {
      setMounted(true);
      return undefined;
    }
    const timer = window.setTimeout(() => setMounted(false), 160);
    return () => window.clearTimeout(timer);
  }, [dialogOpen]);

  if (!mounted || !hasSnapshot) return null;
  return <UpdateDialogBody dialogOpen={dialogOpen} />;
};
