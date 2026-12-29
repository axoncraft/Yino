import React from 'react';
import { createPortal } from 'react-dom';
import { isDesktopHost, isNativeHost } from '../../backend';
import { CloseIcon, DownloadIcon } from '../../icons';
import { registerUiBackHandler } from '../ui/backRegistry';
import { Z_MODAL } from './chatChrome';
import { acquireFirstImage, acquireImageUrl, type ImageHandle } from './imageSources';
import {
  DOWNLOAD_KIND_ATTR,
  DOWNLOAD_NAME_ATTR,
  DOWNLOAD_SOURCE_ATTR,
  triggerMediaDownload,
} from './mediaDownload';

/*
 * 图片放大查看：点击遮罩或按 Esc 关闭。
 *
 * 多种入口共用这一份实现：
 *   - 附件卡与消息气泡给出 path，字节在这里按地址取；
 *   - 正文内的单张图片已经把地址取好了，直接传 source；
 *   - 横向图集传 gallery 与 initialIndex，支持左右箭头、按钮与触控滑动切换。
 * 统一 portal 到 document.body，避免被滚动容器或 overflow 裁切。
 */

/** 灯箱内一张可切换的图片项。 */
export interface LightboxGalleryItem {
  destination: string;
  candidates: string[];
  alt: string;
  source?: string;
}

const SWIPE_THRESHOLD_PX = 48;

const NavArrow: React.FC<{ direction: 'prev' | 'next' }> = ({ direction }) => (
  <svg width={18} height={18} viewBox="0 0 16 16" fill="none" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {direction === 'prev' ? (
      <path d="M10 3.5L5.5 8L10 12.5" stroke="currentColor" />
    ) : (
      <path d="M6 3.5L10.5 8L6 12.5" stroke="currentColor" />
    )}
  </svg>
);

export const ImageLightbox: React.FC<{
  /** 已经取好的图片地址；与 path 二选一，同时给出时以 source 为准。 */
  source?: string;
  /** 图片来源路径；给出时由灯箱自己取字节。 */
  path?: string;
  alt?: string;
  /** 多图画廊：传入后支持左右翻页与页码显示。 */
  gallery?: LightboxGalleryItem[];
  /** 多图画廊初始下标。 */
  initialIndex?: number;
  onClose: () => void;
}> = ({ source, path, alt = '预览', gallery, initialIndex = 0, onClose }) => {
  const items = gallery !== undefined && gallery.length > 0 ? gallery : null;
  const [index, setIndex] = React.useState(() =>
    items === null ? 0 : Math.min(Math.max(initialIndex, 0), items.length - 1),
  );
  const [fetched, setFetched] = React.useState<string | null>(null);
  const [downloading, setDownloading] = React.useState(false);
  const touchStartXRef = React.useRef<number | null>(null);

  const active = items === null ? null : items[index] ?? items[0];
  // 画廊模式下只取当前项自己的 source：未预取时交由下方 effect 按 candidates 读取，
  // 不能回退到外层单图 source，否则翻页后角标变了、图还停在第一张。
  const activeSource = items !== null ? active?.source : source;
  const activePath = items !== null ? active?.destination : path;
  const activeAlt = active !== null ? (active.alt.length > 0 ? active.alt : '预览') : alt;
  const candidateKey = active?.candidates.join('\u0000') ?? '';
  const candidatesRef = React.useRef(active?.candidates ?? []);
  candidatesRef.current = active?.candidates ?? [];

  const total = items?.length ?? 1;
  const hasPrev = items !== null && index > 0;
  const hasNext = items !== null && index < items.length - 1;

  const goPrev = React.useCallback(() => {
    setIndex((current) => Math.max(0, current - 1));
  }, []);
  const goNext = React.useCallback(() => {
    setIndex((current) => Math.min(total - 1, current + 1));
  }, [total]);

  React.useEffect(() => {
    if (activeSource !== undefined) {
      setFetched(null);
      return undefined;
    }
    let disposed = false;
    let handle: ImageHandle | null = null;
    const list = candidatesRef.current;
    const task =
      list.length > 0
        ? acquireFirstImage(list)
        : activePath !== undefined && !/^https?:\/\//i.test(activePath)
          ? acquireImageUrl(activePath)
          : null;
    if (task === null) {
      setFetched(activePath ?? null);
      return undefined;
    }
    setFetched(null);
    void task.then(
      (acquired) => {
        if (disposed) {
          acquired.release();
          return;
        }
        handle = acquired;
        setFetched(acquired.url);
      },
      () => undefined,
    );
    return () => {
      disposed = true;
      setFetched(null);
      handle?.release();
    };
  }, [activeSource, activePath, candidateKey]);

  const resolved = activeSource ?? fetched;
  const downloadSource =
    (activePath !== undefined && activePath.length > 0 ? activePath : undefined) ??
    resolved ??
    null;
  const showDownloadButton = isDesktopHost() || !isNativeHost();

  const handleDownload = React.useCallback(() => {
    if (downloadSource === null || downloading) return;
    setDownloading(true);
    void triggerMediaDownload({
      source: downloadSource,
      fileName: activeAlt !== '预览' ? activeAlt : undefined,
    })
      .catch(() => undefined)
      .finally(() => setDownloading(false));
  }, [activeAlt, downloadSource, downloading]);

  React.useEffect(() => {
    const offBack = registerUiBackHandler(() => {
      onClose();
      return true;
    });
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      if (items !== null && event.key === 'ArrowLeft') goPrev();
      if (items !== null && event.key === 'ArrowRight') goNext();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      offBack();
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose, items, goPrev, goNext]);

  const dialog = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="图片预览"
      onClick={onClose}
      onTouchStart={(event) => {
        touchStartXRef.current = event.touches[0]?.clientX ?? null;
      }}
      onTouchEnd={(event) => {
        const startX = touchStartXRef.current;
        touchStartXRef.current = null;
        if (items === null || startX === null) return;
        const endX = event.changedTouches[0]?.clientX;
        if (endX === undefined) return;
        const delta = endX - startX;
        if (delta >= SWIPE_THRESHOLD_PX) goPrev();
        if (delta <= -SWIPE_THRESHOLD_PX) goNext();
      }}
      className={`fixed inset-0 ${Z_MODAL} flex items-center justify-center bg-scrim p-6 sm:p-10`}
    >
      <div
        onClick={(event) => event.stopPropagation()}
        className="pointer-events-none fixed inset-x-0 top-0 flex items-center justify-between px-4 pt-[calc(14px+env(safe-area-inset-top,0px))]"
      >
        {items !== null && items.length > 1 ? (
          <span className="pointer-events-auto rounded-full bg-surface/90 px-3 py-1 text-meta font-medium tabular-nums text-text-primary hairline border-border-hairline">
            {index + 1} / {items.length}
          </span>
        ) : (
          <span />
        )}
        <div className="pointer-events-auto flex items-center gap-2">
          {showDownloadButton && downloadSource !== null && (
            <button
              type="button"
              aria-label="下载图片"
              title="下载图片"
              disabled={downloading}
              onClick={handleDownload}
              className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full bg-surface/90 text-text-primary hairline border-border-hairline transition-[transform,opacity] duration-150 ease-out hover:opacity-95 active:scale-95 disabled:opacity-50 disabled:cursor-default"
            >
              <DownloadIcon size={16} />
            </button>
          )}
          <button
            type="button"
            aria-label="关闭预览"
            onClick={onClose}
            className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full bg-surface/90 text-text-primary hairline border-border-hairline transition-[transform,opacity] duration-150 ease-out hover:opacity-95 active:scale-95"
          >
            <CloseIcon size={16} />
          </button>
        </div>
      </div>

      {items !== null && items.length > 1 && (
        <>
          <button
            type="button"
            aria-label="上一张"
            disabled={!hasPrev}
            onClick={(event) => {
              event.stopPropagation();
              goPrev();
            }}
            className="hidden sm:flex fixed left-5 top-1/2 -translate-y-1/2 h-10 w-10 cursor-pointer items-center justify-center rounded-full bg-surface/90 text-text-primary hairline border-border-hairline transition-[transform,opacity] duration-150 ease-out hover:opacity-95 active:scale-95 disabled:opacity-30 disabled:cursor-default"
          >
            <NavArrow direction="prev" />
          </button>
          <button
            type="button"
            aria-label="下一张"
            disabled={!hasNext}
            onClick={(event) => {
              event.stopPropagation();
              goNext();
            }}
            className="hidden sm:flex fixed right-5 top-1/2 -translate-y-1/2 h-10 w-10 cursor-pointer items-center justify-center rounded-full bg-surface/90 text-text-primary hairline border-border-hairline transition-[transform,opacity] duration-150 ease-out hover:opacity-95 active:scale-95 disabled:opacity-30 disabled:cursor-default"
          >
            <NavArrow direction="next" />
          </button>
        </>
      )}

      {resolved !== null && (
        <img
          src={resolved}
          alt={activeAlt}
          data-axon-save-image={activePath ?? activeAlt}
          {...(downloadSource !== null
            ? {
                [DOWNLOAD_SOURCE_ATTR]: downloadSource,
                [DOWNLOAD_NAME_ATTR]: activeAlt !== '预览' ? activeAlt : 'image',
                [DOWNLOAD_KIND_ATTR]: '图片',
              }
            : {})}
          className="max-w-full max-h-[82vh] object-contain"
          onClick={(event) => event.stopPropagation()}
        />
      )}

      {activeAlt.length > 0 && activeAlt !== '预览' && (
        <span
          onClick={(event) => event.stopPropagation()}
          className="fixed bottom-[calc(18px+env(safe-area-inset-bottom,0px))] left-1/2 max-w-[86vw] -translate-x-1/2 rounded-full bg-surface/90 px-3 py-1 text-center text-meta text-text-primary hairline border-border-hairline truncate"
        >
          {activeAlt}
        </span>
      )}
    </div>
  );

  return typeof document === 'undefined' ? dialog : createPortal(dialog, document.body);
};
