import React from 'react';
import { createPortal } from 'react-dom';
import { isDesktopHost, isNativeHost } from '../../backend';
import { downloadAttachment, attachmentMediaUrl, saveAttachmentAs } from '../../ipc';
import { DownloadIcon, OpenInAppIcon } from '../../icons';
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
 * 与图片、音视频共用同一套 Markdown 语法和候选路径解析，不引入第二套写法。
 * 点击卡片先弹类似图片长按的操作菜单：文档给「预览 + 下载」，其他类型只给「下载」。
 * 预览直接复用现有的文件预览机制（桌面 DocumentPreview / 移动端 MobileFilePreviewSheet），
 * 不在这里重复读取或渲染文件内容，性能与截断边界也由既有机制把关。
 */

/** 可由现有文件预览机制展示的文档后缀。 */
const PREVIEWABLE_EXTENSIONS = new Set(['pdf', 'md', 'txt', 'json', 'csv', 'log']);

/** 从路径或 HTTP(S) 地址里取出文件名，供下载与菜单展示。 */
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

/** 给网关媒体地址补上下载标记；外部地址保持原样。 */
function withDownloadFlag(url: string): string {
  return /\/media\?/.test(url) && !/[?&]download=/.test(url) ? `${url}&download=1` : url;
}

/** 用 HEAD 读取可下载体量；失败不阻塞下载。 */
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
  /** 本地路径或 HTTP(S) 地址。 */
  destination: string;
  /** 本地路径的候选写法；远程附件为空数组。 */
  candidates: string[];
  /** Markdown 里的说明文字，用作卡片标题。 */
  alt: string;
  /** 打开现有文件预览；本地附件由 Markdown 渲染层注入。 */
  onPreview?: () => void;
  /** 展示形态：独立卡片占满可用宽（封顶 440px），货架内等宽填满卡片槽。 */
  variant?: 'standalone' | 'shelf';
}> = ({ destination, candidates, alt, onPreview, variant = 'standalone' }) => {
  const candidateKey = candidates.join('\u0000');
  const candidatesRef = React.useRef(candidates);
  candidatesRef.current = candidates;

  const [menuOpen, setMenuOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [downloading, setDownloading] = React.useState(false);
  const [downloadPercent, setDownloadPercent] = React.useState<number | null>(null);
  const [readyUrl, setReadyUrl] = React.useState<string | null>(null);
  const [nativePath, setNativePath] = React.useState<string | null>(null);
  const [sizeLabel, setSizeLabel] = React.useState('');
  const [failureReason, setFailureReason] = React.useState<string | null>(null);

  const useNativeDownload = isNativeHost() && !isDesktopHost() && candidates.length > 0;

  React.useEffect(() => {
    if (!menuOpen || !useNativeDownload || nativePath === null) return;
    let active = true;
    let dispose: (() => void) | null = null;
    void import('@tauri-apps/api/event')
      .then(({ listen }) =>
        listen<{ path: string; percent: number }>(
          'axon://attachment-download-progress',
          (event) => {
            if (!active || event.payload.path !== nativePath) return;
            setDownloadPercent(event.payload.percent);
          },
        ),
      )
      .then((unlisten) => {
        if (!active) {
          unlisten();
        } else {
          dispose = unlisten;
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
      dispose?.();
    };
  }, [menuOpen, nativePath, useNativeDownload]);

  React.useEffect(() => {
    if (!menuOpen || downloading) return undefined;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [menuOpen, downloading]);
  const fileName = fileNameOf(destination);
  const extension = extensionOfName(fileName);
  const extLabel = extension.toUpperCase().slice(0, 8) || '文件';
  const canPreview = PREVIEWABLE_EXTENSIONS.has(extension) && onPreview !== undefined;
  const downloadTarget = React.useMemo(
    () => resolveDownloadTarget(destination, candidatesRef.current, alt),
    [destination, candidateKey, alt],
  );
  const desktopSave = isDesktopHost() && downloadTarget !== null;

  /** 解析下载地址：云档案走网关，本机桌面退回自定义协议，远程地址直接用。 */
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
        return convertFileSrc(candidate, 'axon-attachment');
      }
    }
    return null;
  }, [candidateKey, destination]);

  const openMenu = async () => {
    setBusy(true);
    setDownloading(false);
    setDownloadPercent(null);
    setMenuOpen(true);
    setFailureReason(null);
    setSizeLabel('');
    setReadyUrl(null);
    setNativePath(null);
    try {
      if (useNativeDownload) {
        const absolute = candidatesRef.current.find((item) => isAbsoluteMediaPath(item)) ?? null;
        if (absolute === null) {
          setFailureReason('当前附件路径无效，无法下载');
        } else {
          setNativePath(absolute);
          const url = await resolveUrl();
          if (url !== null) {
            setReadyUrl(url);
            setSizeLabel(await probeSize(url));
          }
        }
      } else {
        const url = await resolveUrl();
        if (url === null) {
          setFailureReason('当前档案无法生成下载地址，请确认主机已连接');
        } else {
          setReadyUrl(url);
          setSizeLabel(await probeSize(url));
        }
      }
    } catch (error) {
      if (!useNativeDownload) {
        setFailureReason(error instanceof Error ? error.message : String(error));
      }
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
    if (useNativeDownload) {
      if (nativePath === null || downloading) return;
      setDownloading(true);
      setDownloadPercent(0);
      setFailureReason(null);
      try {
        await downloadAttachment(nativePath, fileName);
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

  const canDownload = desktopSave || (useNativeDownload ? nativePath !== null : readyUrl !== null);
  const meta = [extLabel, sizeLabel].filter(Boolean).join(' · ');
  const displayTitle = alt.length > 0 ? alt : fileName;
  const subtitle =
    alt.length > 0 && alt !== fileName
      ? fileName
      : canPreview
        ? '可预览或下载'
        : '点击下载';
  const actionLabel = canPreview ? '查看' : '下载';

  const dialog = menuOpen ? (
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
              {canPreview && failureReason === null && (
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
                    {downloading
                      ? downloadPercent !== null
                        ? `下载中 ${downloadPercent}%`
                        : '下载中…'
                      : '下载'}
                  </span>
                  <span className="text-[11px] text-text-tertiary">
                    {useNativeDownload ? '保存到系统下载目录' : '保存附件到本机'}
                  </span>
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
          className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full bg-focus-soft px-3 text-meta font-medium text-text-link"
        >
          <span>{actionLabel}</span>
        </span>
      </button>

      {dialog !== null &&
        (typeof document === 'undefined' ? dialog : createPortal(dialog, document.body))}
    </>
  );
};
