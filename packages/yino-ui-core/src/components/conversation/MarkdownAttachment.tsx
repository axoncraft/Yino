import React from 'react';
import { createPortal } from 'react-dom';
import { isDesktopHost, isNativeHost } from '../../backend';
import {
  attachmentMediaUrl,
  cancelAttachmentDownload,
  downloadAttachment,
  openDownloadedAttachment,
  saveAttachmentAs,
  type DownloadedAttachment,
} from '../../ipcAttachment';
import {
  desktopAttachmentExecute,
  desktopAttachmentOpenMenu,
  desktopAttachmentPrepare,
  nextNativeMenuToken,
  registerNativeMenuHandler,
} from '../../ipcDesktopNative';
import { mobileShowToast } from '../../ipcMobileNative';
import { DownloadIcon, OpenInAppIcon } from '../../icons';
import {
  markAttachmentDeleted,
  markAttachmentDownloaded,
  readCachedAttachment,
  rememberPendingApkInstall,
  requestAttachmentStatus,
  subscribeAttachmentDownloads,
} from './attachmentDownloads';
import { Z_MODAL } from './chatChrome';
import { isAbsoluteMediaPath } from './media';
import {
  DOWNLOAD_KIND_ATTR,
  DOWNLOAD_NAME_ATTR,
  DOWNLOAD_SOURCE_ATTR,
  resolveDownloadTarget,
} from './mediaDownload';

/*
 * 正文里的可下载附件（`![说明](<绝对路径>)`，后缀为 apk / pdf / 文档 / 压缩包等）。
 *
 * 移动端原生宿主（方案 A）：
 * - 未下载：点击直接开始下载，按钮内联显示进度百分比（再点取消）；
 * - 已下载：副标题标注「已下载 · 体积」，右侧按钮切换为「打开」，点击直接拉起
 *   Android 原生 Material 3「选择打开方式」操作单（标准 ACTION_VIEW / 安装 / 分享 / 清理重下）；
 * 桌面端与纯浏览器预览保留既有另存为/预览确认弹窗。
 */

/** 可由现有文本/Markdown 预览机制展示的后缀（PDF 在移动端改走原生 PdfRenderer）。 */
const TEXT_PREVIEWABLE_EXTENSIONS = new Set(['md', 'txt', 'json', 'csv', 'log']);
const DESKTOP_PREVIEWABLE_EXTENSIONS = new Set(['pdf', 'md', 'txt', 'json', 'csv', 'log']);

function fileNameOf(destination: string): string {
  const clean = destination.split(/[?#]/)[0] ?? destination;
  const name = clean.split(/[\\/]/).filter(Boolean).pop() ?? '';
  return name.length > 0 ? name : '附件';
}

function extensionOfName(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function withDownloadFlag(url: string): string {
  return /\/media\?/.test(url) && !/[?&]download=/.test(url) ? `${url}&download=1` : url;
}

async function probeSize(url: string): Promise<string> {
  if (!/^https?:\/\//i.test(url)) return '';
  try {
    const response = await fetch(url, { method: 'HEAD' });
    if (!response.ok) return '';
    return formatSize(Number(response.headers.get('content-length')));
  } catch {
    return '';
  }
}

export const MarkdownAttachment: React.FC<{
  destination: string;
  candidates: string[];
  alt: string;
  onPreview?: () => void;
  variant?: 'standalone' | 'shelf';
}> = ({ destination, candidates, alt, onPreview, variant = 'standalone' }) => {
  const candidateKey = candidates.join('\u0000');
  const candidatesRef = React.useRef(candidates);
  candidatesRef.current = candidates;

  const useNativeDownload = isNativeHost() && !isDesktopHost() && candidates.length > 0;
  const nativeAbsolutePath = React.useMemo(
    () => candidatesRef.current.find((item) => isAbsoluteMediaPath(item)) ?? null,
    [candidateKey],
  );

  const [menuOpen, setMenuOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [downloading, setDownloading] = React.useState(false);
  const [downloadPercent, setDownloadPercent] = React.useState<number | null>(null);
  const [readyUrl, setReadyUrl] = React.useState<string | null>(null);
  const [sizeLabel, setSizeLabel] = React.useState('');
  const [failureReason, setFailureReason] = React.useState<string | null>(null);
  const [downloadedEntry, setDownloadedEntry] = React.useState<DownloadedAttachment | null>(() =>
    useNativeDownload && nativeAbsolutePath !== null
      ? (readCachedAttachment(nativeAbsolutePath) ?? null)
      : null,
  );

  const fileName = fileNameOf(destination);
  const extension = extensionOfName(fileName);
  const extLabel = extension.toUpperCase().slice(0, 8) || '文件';
  const canPreviewText = TEXT_PREVIEWABLE_EXTENSIONS.has(extension) && onPreview !== undefined;
  const canPreviewDesktop = DESKTOP_PREVIEWABLE_EXTENSIONS.has(extension) && onPreview !== undefined;
  const downloadTarget = React.useMemo(
    () => resolveDownloadTarget(destination, candidatesRef.current, alt),
    [destination, candidateKey, alt],
  );
  const desktopSave = isDesktopHost() && downloadTarget !== null;

  // 订阅移动端共享下载状态缓存，并触发批量状态查询。
  React.useEffect(() => {
    if (!useNativeDownload || nativeAbsolutePath === null) return undefined;
    const sync = () => {
      setDownloadedEntry(readCachedAttachment(nativeAbsolutePath) ?? null);
    };
    const unsubscribe = subscribeAttachmentDownloads(sync);
    requestAttachmentStatus(nativeAbsolutePath);
    sync();
    return unsubscribe;
  }, [nativeAbsolutePath, useNativeDownload]);

  // 监听分块下载进度（移动端与桌面端云档案共用）。
  React.useEffect(() => {
    const progressPath = useNativeDownload
      ? nativeAbsolutePath
      : desktopSave
        ? (downloadTarget?.source ?? null)
        : null;
    if (!downloading || progressPath === null) return undefined;
    let active = true;
    let dispose: (() => void) | null = null;
    void import('@tauri-apps/api/event')
      .then(({ listen }) =>
        listen<{ path: string; percent: number }>(
          'yino://attachment-download-progress',
          (event) => {
            if (!active || event.payload.path !== progressPath) return;
            setDownloadPercent(event.payload.percent);
          },
        ),
      )
      .then((unlisten) => {
        if (!active) unlisten();
        else dispose = unlisten;
      })
      .catch(() => undefined);
    return () => {
      active = false;
      dispose?.();
    };
  }, [desktopSave, downloadTarget?.source, downloading, nativeAbsolutePath, useNativeDownload]);

  React.useEffect(() => {
    if (!menuOpen || downloading) return undefined;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [menuOpen, downloading]);

  const resolveUrl = React.useCallback(async (): Promise<string | null> => {
    const current = candidatesRef.current;
    if (current.length === 0) {
      return /^https?:\/\//i.test(destination) ? destination : null;
    }
    const desktop = isDesktopHost();
    const native = isNativeHost();
    if (!desktop && !native) return null;
    for (const candidate of current) {
      if (!isAbsoluteMediaPath(candidate)) continue;
      try {
        const url = await attachmentMediaUrl(candidate);
        if (url !== null && url.length > 0) return withDownloadFlag(url);
      } catch {
        // 继续尝试下一候选写法。
      }
      if (desktop) {
        const { convertFileSrc } = await import('@tauri-apps/api/core');
        return convertFileSrc(candidate, 'yino-attachment');
      }
    }
    return null;
  }, [candidateKey, destination]);

  const startNativeDownload = async (): Promise<void> => {
    if (nativeAbsolutePath === null || downloading) return;
    setDownloading(true);
    setDownloadPercent(0);
    setFailureReason(null);
    try {
      const saved = await downloadAttachment(nativeAbsolutePath, fileName);
      markAttachmentDownloaded(nativeAbsolutePath, saved);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (msg !== '已取消下载') {
        setFailureReason(msg);
        void mobileShowToast(msg);
      }
    } finally {
      setDownloading(false);
      setDownloadPercent(null);
    }
  };

  const handleNativeCardClick = async (): Promise<void> => {
    if (nativeAbsolutePath === null) {
      void mobileShowToast('当前附件路径无效，无法下载');
      return;
    }
    if (downloading) {
      void cancelAttachmentDownload(nativeAbsolutePath);
      return;
    }
    if (downloadedEntry === null) {
      await startNativeDownload();
      return;
    }
    try {
      const outcome = await openDownloadedAttachment(nativeAbsolutePath, 'sheet', canPreviewText);
      if (outcome.action === 'preview') {
        onPreview?.();
      } else if (outcome.action === 'redownload') {
        await startNativeDownload();
      } else if (outcome.action === 'deleted' || outcome.action === 'missing') {
        markAttachmentDeleted(nativeAbsolutePath);
        if (outcome.message.length > 0 && outcome.action === 'missing') {
          void mobileShowToast(outcome.message);
        }
      } else if (outcome.status === 'missing_file') {
        markAttachmentDeleted(nativeAbsolutePath);
        void mobileShowToast(outcome.message || '本地文件已失效，请重新下载');
      } else if (outcome.status === 'permission_required') {
        rememberPendingApkInstall(nativeAbsolutePath);
        void mobileShowToast(outcome.message);
      } else if (
        (outcome.status === 'no_app' || outcome.status === 'failed') &&
        outcome.message.length > 0
      ) {
        void mobileShowToast(outcome.message);
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      void mobileShowToast(msg);
    }
  };

  const openMenu = async () => {
    if (useNativeDownload) {
      await handleNativeCardClick();
      return;
    }
    if (desktopSave && downloadTarget !== null) {
      if (downloading) return;
      setDownloading(true);
      setFailureReason(null);
      try {
        const prepared = await desktopAttachmentPrepare(downloadTarget.source, fileName);
        const token = nextNativeMenuToken();
        await registerNativeMenuHandler(token, (action) => {
          if (action === 'preview') {
            onPreview?.();
          } else if (action === 'save_as') {
            void saveAttachmentAs(downloadTarget.source, fileName).catch((err: unknown) => {
              setFailureReason(err instanceof Error ? err.message : String(err));
            });
          } else {
            void desktopAttachmentExecute(token, prepared.localPath, action).catch((err: unknown) => {
              setFailureReason(err instanceof Error ? err.message : String(err));
            });
          }
        });
        await desktopAttachmentOpenMenu(token, prepared.localPath, canPreviewDesktop);
      } catch (error) {
        setFailureReason(error instanceof Error ? error.message : String(error));
      } finally {
        setDownloading(false);
      }
      return;
    }
    setBusy(true);
    setDownloading(false);
    setDownloadPercent(null);
    setMenuOpen(true);
    setFailureReason(null);
    setSizeLabel('');
    setReadyUrl(null);
    try {
      const url = await resolveUrl();
      if (url === null) {
        setFailureReason('当前档案无法生成下载地址，请确认主机已连接');
      } else {
        setReadyUrl(url);
        setSizeLabel(await probeSize(url));
      }
    } catch (error) {
      setFailureReason(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  const confirmDownload = async () => {
    if (desktopSave && downloadTarget !== null) {
      if (downloading) return;
      setDownloading(true);
      setFailureReason(null);
      try {
        await saveAttachmentAs(downloadTarget.source, fileName);
        setMenuOpen(false);
      } catch (error) {
        setFailureReason(error instanceof Error ? error.message : String(error));
      } finally {
        setDownloading(false);
      }
      return;
    }
    if (readyUrl === null) return;
    const anchor = document.createElement('a');
    anchor.href = readyUrl;
    anchor.download = fileName;
    anchor.rel = 'noopener';
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setMenuOpen(false);
  };

  const canDownload = desktopSave || readyUrl !== null;
  const meta = [extLabel, sizeLabel].filter(Boolean).join(' · ');
  const displayTitle = alt.length > 0 ? alt : fileName;

  const isDownloaded = useNativeDownload && downloadedEntry !== null;
  const downloadedSizeText = isDownloaded ? formatSize(downloadedEntry.sizeBytes) : '';
  const subtitle = useNativeDownload
    ? downloading
      ? '点击可取消下载'
      : isDownloaded
        ? ['已下载', downloadedSizeText, fileName !== displayTitle ? fileName : '']
            .filter(Boolean)
            .join(' · ')
        : alt.length > 0 && alt !== fileName
          ? fileName
          : '点击下载'
    : alt.length > 0 && alt !== fileName
      ? fileName
      : canPreviewDesktop
        ? '可预览或下载'
        : '点击下载';

  const actionLabel = useNativeDownload
    ? downloading
      ? downloadPercent !== null
        ? `${downloadPercent}%`
        : '下载中'
      : isDownloaded
        ? '打开'
        : '下载'
    : downloading && desktopSave
      ? downloadPercent !== null
        ? `${downloadPercent}%`
        : '下载中'
      : canPreviewDesktop
        ? '查看'
        : '下载';

  // 桌面与浏览器预览保留轻量弹窗；移动端原生宿主绝不渲染此 HTML 弹窗。
  const dialog = !useNativeDownload && menuOpen ? (
    <div
      onClick={() => {
        if (!downloading) setMenuOpen(false);
      }}
      className={`fixed inset-0 ${Z_MODAL} flex items-end justify-center bg-scrim p-3 pb-[calc(12px+env(safe-area-inset-bottom,0px))] sm:items-center`}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="附件"
        onClick={(event) => event.stopPropagation()}
        className="flex w-full max-w-sm flex-col rounded-2xl bg-surface p-4 shadow-lg hairline border-border-hairline"
      >
        <div className="flex min-w-0 flex-col gap-0.5 pb-3">
          <span className="text-sm font-semibold text-text-primary">{displayTitle}</span>
          <span className="break-all text-xs text-text-secondary">{fileName}</span>
          {meta.length > 0 && <span className="text-xs text-text-tertiary">{meta}</span>}
        </div>
        {failureReason !== null && (
          <span className="pb-3 text-xs text-text-secondary">{failureReason}</span>
        )}
        <div className="flex flex-col gap-2">
          {canPreviewDesktop && failureReason === null && (
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                onPreview?.();
              }}
              className="flex min-h-[64px] w-full items-center gap-3 rounded-xl bg-surface-sunken px-3 py-3 text-left"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface hairline border-border-hairline text-text-primary">
                <OpenInAppIcon size={16} />
              </span>
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="text-sm font-semibold text-text-primary">预览</span>
                <span className="text-[11px] text-text-tertiary">在文件预览中打开</span>
              </span>
            </button>
          )}
          <button
            type="button"
            disabled={busy || downloading || !canDownload}
            onClick={() => void confirmDownload()}
            className="flex min-h-[64px] w-full items-center gap-3 rounded-xl bg-surface-sunken px-3 py-3 text-left disabled:opacity-50"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface hairline border-border-hairline text-text-primary">
              <DownloadIcon size={16} />
            </span>
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="text-sm font-semibold text-text-primary">
                {downloading ? '下载中…' : '下载'}
              </span>
              <span className="text-[11px] text-text-tertiary">保存附件到本机</span>
            </span>
          </button>
        </div>
        <button
          type="button"
          disabled={downloading}
          onClick={() => setMenuOpen(false)}
          className="mt-3 min-h-[44px] w-full rounded-xl bg-surface-sunken text-sm font-medium text-text-primary disabled:opacity-50"
        >
          取消
        </button>
      </div>
    </div>
  ) : null;

  return (
    <>
      <button
        type="button"
        title={displayTitle}
        aria-label={`${actionLabel}附件：${displayTitle}`}
        onClick={() => void openMenu()}
        {...(downloadTarget !== null
          ? {
              [DOWNLOAD_SOURCE_ATTR]: downloadTarget.source,
              [DOWNLOAD_NAME_ATTR]: fileName,
              [DOWNLOAD_KIND_ATTR]: '附件',
            }
          : {})}
        className={`surface-precision-panel flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-left cursor-pointer transition-[transform,opacity] duration-150 ease-out hover:opacity-95 active:scale-[0.985] active:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus/40 ${
          variant === 'shelf' ? 'h-full w-full min-h-[68px]' : 'my-1 w-full max-w-[440px] min-h-[68px]'
        }`}
      >
        <span
          aria-hidden="true"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md bg-surface-sunken hairline border-border-hairline px-1 text-[10px] font-semibold tracking-wide text-text-primary"
        >
          {extLabel}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-sm font-semibold text-text-primary">
            {displayTitle}
          </span>
          <span className="truncate text-meta text-text-secondary">
            {subtitle}
          </span>
        </span>
        <span
          aria-hidden="true"
          className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-3 text-meta font-medium tabular-nums ${
            isDownloaded
              ? 'bg-primary text-primary-foreground'
              : 'bg-focus-soft text-text-link'
          }`}
        >
          <span>{actionLabel}</span>
        </span>
      </button>

      {dialog !== null &&
        (typeof document === 'undefined' ? dialog : createPortal(dialog, document.body))}
    </>
  );
};
