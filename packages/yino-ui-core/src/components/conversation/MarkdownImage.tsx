import React from 'react';
import { isMobileNativeHost, mobileOpenImageViewer } from '../../ipcMobileNative';
import { ImageLightbox, type LightboxGalleryItem } from './ImageLightbox';
import { acquireFirstImage, type ImageHandle } from './imageSources';
import { imagePathCandidates } from './localImage';
import {
  DOWNLOAD_KIND_ATTR,
  DOWNLOAD_NAME_ATTR,
  DOWNLOAD_SOURCE_ATTR,
  resolveDownloadTarget,
} from './mediaDownload';

/*
 * 正文里的一张本地图片。
 *
 * 与附件卡同一套取值通道（桌面窗口由宿主返回 data URL，界面转成 Blob 地址；
 * 浏览器调试桥走字节路由），因此「正文里看到的图」与「消息气泡上那张附件图」
 * 是同一份字节、同一套行为：读不出来时给一张破图占位并附上原路径，点开进同一盏灯箱。
 *
 * 待读路径按候选顺序逐个试：模型写的路径可能被引号包住、粘着中文标点或带空格，
 * 第一个能读出来的就是它。
 */

/*
 * 图片地址由 imageSources 统一托管：读一次、按持有者计数回收。
 *
 * 这里不再自建缓存。曾经那张按路径去重的表在 24 条上封顶，可它存的是 data URL：
 * 一条 8 MiB 的截图就是约 10.7 MiB 的字符串，而地址一旦进了表就与视野无关，
 * 滚过去的图仍然整张留在堆上。现在地址跟着持有者走，看不见就还回去。
 */

/** 图片自身的展示尺寸上限；再大也只是把正文挤成一张图。 */
const MAX_HEIGHT = 420;

/**
 * 破图字形：一只画框加一道斜杠。
 *
 * 只在这里用得到，因此不放进共用的文件类型图标表（那张表按扩展名分类，服务的是
 * 文件芯片与目录树）。主形取 currentColor，跟随占位卡的文字颜色。
 */
const BrokenImageIcon: React.FC<{ size?: number }> = ({ size = 22 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.6}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M4 5.5h16v13H4z" />
    <path d="M6.5 15.5l3.4-3.9 2.4 2.6 2.1-1.9 3.1 3.4" />
    <circle cx="9.2" cy="9.4" r="1.3" />
    <path d="M3.4 20.6L20.6 3.4" />
  </svg>
);

/** 提前多远开始读图：与视口差一屏时就读，滚动到位不会再等一次 IPC。 */
const READ_AHEAD_MARGIN = '400px';

export const MarkdownImage: React.FC<{
  /** Markdown 里写的目标：本地路径或 HTTP(S) 地址。 */
  destination: string;
  /** 本地路径的候选写法；远程图片为空数组。 */
  candidates: string[];
  alt: string;
  /** 展示形态：独立块级图片，或横向货架内的等宽定高卡片。 */
  variant?: 'standalone' | 'shelf';
  /** 共享的图片灯箱画廊与当前下标；由横向货架注入。 */
  gallery?: LightboxGalleryItem[];
  galleryIndex?: number;
}> = ({ destination, candidates, alt, variant = 'standalone', gallery, galleryIndex }) => {
  const anchor = React.useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = React.useState(false);
  const [source, setSource] = React.useState<string | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [open, setOpen] = React.useState(false);

  /*
   * 进了视野才读字节。
   *
   * 长会话里图片可能几十张，挂载即全读会把每张图的 data URL 都常驻下来；
   * 这里与 `<img loading="lazy">` 同一节奏：差一屏时开始读，读不出来再退回文字。
   */
  React.useEffect(() => {
    const node = anchor.current;
    if (node === null) return undefined;
    if (typeof IntersectionObserver !== 'function') {
      setVisible(true);
      return undefined;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: READ_AHEAD_MARGIN },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  /*
   * 候选数组按内容定身份。
   *
   * 调用方在渲染里现算这个数组，每次渲染都是新引用；若把它直接当依赖，读图 effect
   * 会在「读图 到 setState 到 重渲染 到 依赖变化」之间无限重跑，每一轮都发一次 IPC 并
   * 重新分配一份图片 data URL（实测 50MB/s 涨到 4GB，渲染进程被系统直接回收）。
   * 因此依赖取它的内容摘要，数组本身经 ref 取当前值。
   */
  const candidateKey = candidates.join('\u0000');
  const candidatesRef = React.useRef(candidates);
  candidatesRef.current = candidates;
  const downloadTarget = React.useMemo(
    () => resolveDownloadTarget(destination, candidatesRef.current, alt),
    [destination, candidateKey, alt],
  );

  React.useEffect(() => {
    if (!visible) return undefined;
    let disposed = false;
    let handle: ImageHandle | null = null;
    setSource(null);
    setFailed(false);
    const current = candidatesRef.current;
    // 远程图片交给 webview 自己取：这里只负责本地图片的字节通道。
    if (current.length === 0) {
      setSource(destination);
      return undefined;
    }
    void acquireFirstImage(current).then(
      (acquired) => {
        if (disposed) {
          acquired.release();
          return;
        }
        handle = acquired;
        setSource(acquired.url);
      },
      () => {
        if (!disposed) setFailed(true);
      },
    );
    return () => {
      disposed = true;
      handle?.release();
    };
  }, [candidateKey, destination, visible]);

  const openViewer = React.useCallback(() => {
    if (isMobileNativeHost()) {
      const targetItems =
        gallery !== undefined && gallery.length > 0
          ? gallery.map((item) => ({
              remotePath: item.candidates[0] ?? item.destination,
              title: item.alt.length > 0 ? item.alt : '图片',
            }))
          : [
              {
                remotePath: downloadTarget?.source ?? destination,
                title: alt.length > 0 ? alt : '图片',
              },
            ];
      const idx = gallery !== undefined && gallery.length > 0 ? (galleryIndex ?? 0) : 0;
      void mobileOpenImageViewer(targetItems, idx).catch(() => {
        setOpen(true);
      });
      return;
    }
    setOpen(true);
  }, [alt, destination, downloadTarget, gallery, galleryIndex]);

  if (failed) {
    if (variant === 'shelf') {
      return (
        <span
          ref={anchor}
          role="img"
          aria-label={alt.length > 0 ? `图片无法显示：${alt}` : '图片无法显示'}
          title={destination}
          className="flex h-full w-full flex-col items-center justify-center gap-1.5 rounded-xl bg-surface-sunken px-3 text-center hairline border-border-hairline text-text-tertiary"
        >
          <BrokenImageIcon size={20} />
          <span className="text-meta">图片无法显示</span>
          {alt.length > 0 && (
            <span className="max-w-full truncate text-meta text-text-secondary">{alt}</span>
          )}
        </span>
      );
    }
    /*
     * 读不出来时给一张明确的破图占位，而不是把说明文字混进正文。
     *
     * 正文里本来写的就是一张图，位置突然变成一行小字，读起来像模型少输出了一段；
     * 破图占位把「这里本该有图、但它读不到」这件事说清楚，路径仍然原样写在下面，
     * 复制出去就能定位。占位不接收点击：它背后没有可打开的文件。
     */
    return (
      <span ref={anchor} className="my-3 inline-flex max-w-full flex-col items-start gap-1">
        <span
          role="img"
          aria-label={alt.length > 0 ? `图片无法显示：${alt}` : '图片无法显示'}
          className="flex h-[72px] w-[180px] items-center justify-center gap-1.5 rounded-md bg-surface-sunken hairline border-border-hairline text-text-tertiary"
        >
          <BrokenImageIcon size={16} />
          <span className="text-meta">图片无法显示</span>
        </span>
        <span className="break-all font-mono text-meta text-text-tertiary">
          {alt.length > 0 ? `${alt}：${destination}` : destination}
        </span>
      </span>
    );
  }

  if (source === null) {
    if (variant === 'shelf') {
      return (
        <span
          ref={anchor}
          role="status"
          className="flex h-full w-full items-center justify-center rounded-xl bg-surface-sunken text-meta text-text-tertiary hairline border-border-hairline"
        >
          图片加载中
        </span>
      );
    }
    return (
      <span
        ref={anchor}
        role="status"
        className="my-3 flex h-[72px] w-[180px] items-center justify-center rounded-md bg-surface-sunken text-meta text-text-tertiary"
      >
        图片加载中
      </span>
    );
  }

  return (
    <span ref={anchor} className="contents">
      {variant === 'shelf' ? (
        <>
          <button
            type="button"
            title={alt.length > 0 ? `${alt}（点击放大）` : '放大查看'}
            aria-label={alt.length > 0 ? `放大查看 ${alt}` : '放大查看图片'}
            onClick={openViewer}
            {...(downloadTarget !== null
              ? {
                  [DOWNLOAD_SOURCE_ATTR]: downloadTarget.source,
                  [DOWNLOAD_NAME_ATTR]: downloadTarget.fileName,
                  [DOWNLOAD_KIND_ATTR]: '图片',
                }
              : {})}
            className="group flex h-full w-full cursor-zoom-in flex-col overflow-hidden rounded-xl bg-surface text-left hairline border-border-hairline transition-[transform,opacity] duration-150 ease-out active:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus/40"
          >
            <span className="flex min-h-0 w-full flex-1 items-center justify-center overflow-hidden bg-surface-sunken">
              <img
                src={source}
                alt={alt}
                data-yino-save-image={destination}
                {...(downloadTarget !== null
                  ? {
                      [DOWNLOAD_SOURCE_ATTR]: downloadTarget.source,
                      [DOWNLOAD_NAME_ATTR]: downloadTarget.fileName,
                      [DOWNLOAD_KIND_ATTR]: '图片',
                    }
                  : {})}
                loading="lazy"
                decoding="async"
                referrerPolicy="no-referrer"
                className="h-full w-full object-contain transition-transform duration-200 ease-out group-hover:scale-[1.02]"
              />
            </span>
            {alt.length > 0 && (
              <span className="w-full shrink-0 truncate px-2.5 py-1.5 text-meta text-text-secondary hairline-t border-border-hairline">
                {alt}
              </span>
            )}
          </button>
          {open && (
            <ImageLightbox
              source={source}
              path={downloadTarget?.source ?? destination}
              alt={alt}
              gallery={gallery}
              initialIndex={galleryIndex}
              onClose={() => {
                setOpen(false);
              }}
            />
          )}
        </>
      ) : (
        <>
      <button
        type="button"
        title="放大查看"
        aria-label={alt.length > 0 ? `放大查看 ${alt}` : '放大查看图片'}
        onClick={openViewer}
        {...(downloadTarget !== null
          ? {
              [DOWNLOAD_SOURCE_ATTR]: downloadTarget.source,
              [DOWNLOAD_NAME_ATTR]: downloadTarget.fileName,
              [DOWNLOAD_KIND_ATTR]: '图片',
            }
          : {})}
        className="my-3 block max-w-full cursor-zoom-in rounded-md hairline border-border-hairline p-0"
      >
        <img
          src={source}
          alt={alt}
          data-yino-save-image={destination}
          {...(downloadTarget !== null
            ? {
                [DOWNLOAD_SOURCE_ATTR]: downloadTarget.source,
                [DOWNLOAD_NAME_ATTR]: downloadTarget.fileName,
                [DOWNLOAD_KIND_ATTR]: '图片',
              }
            : {})}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          style={{ maxHeight: MAX_HEIGHT }}
          className="max-w-full rounded-md object-contain"
        />
      </button>
      {open && (
        <ImageLightbox
          source={source}
          path={downloadTarget?.source ?? destination}
          alt={alt}
          onClose={() => {
            setOpen(false);
          }}
        />
      )}
        </>
      )}
    </span>
  );
};

/**
 * 正文里的图片路径芯片：点开在右侧栏查看，悬浮给缩略图。
 *
 * 缩略图只在允许挂预览、指针真正停到芯片上、并且这条路径确实读得出来时才出现；
 * 读不出来就什么都不显示，芯片仍然是一个普通的可点路径。
 */
export const ImagePathChip: React.FC<{
  path: string;
  onOpen?: (path: string) => void;
  /** 把引用解析成真路径；缺省时按原样读。 */
  resolvePath?: (path: string) => string;
  /** 是否挂悬浮缩略图；文档预览页关掉，避免预览页里再套一层预览。 */
  thumbnail?: boolean;
  children: React.ReactNode;
}> = ({ path, onOpen, resolvePath, thumbnail = false, children }) => {
  const [preview, setPreview] = React.useState<string | null>(null);
  const [hover, setHover] = React.useState(false);
  /** 真路径：缩略图读的必须是它，芯片上写的仍是正文原文。 */
  const source = resolvePath === undefined ? path : resolvePath(path);

  React.useEffect(() => {
    if (!thumbnail || !hover) return undefined;
    let disposed = false;
    let handle: ImageHandle | null = null;
    void acquireFirstImage(imagePathCandidates(source)).then(
      (acquired) => {
        if (disposed) {
          acquired.release();
          return;
        }
        handle = acquired;
        setPreview(acquired.url);
      },
      () => undefined,
    );
    return () => {
      disposed = true;
      /*
       * 缩略图只在指针停着的时候有意义：指针一走就把地址还回去。
       * 一枚芯片因此不会把一整张原图的字节扣在内存里。
       */
      setPreview(null);
      handle?.release();
    };
  }, [hover, source, thumbnail]);

  return (
    <span
      className="relative inline-flex max-w-full flex-col items-start"
      onPointerEnter={() => setHover(true)}
      onPointerLeave={() => setHover(false)}
    >
      <span
        role={onOpen === undefined ? undefined : 'link'}
        tabIndex={onOpen === undefined ? undefined : 0}
        title={path}
        onClick={
          onOpen === undefined
            ? undefined
            : (event) => {
                event.stopPropagation();
                onOpen(path);
              }
        }
        onKeyDown={
          onOpen === undefined
            ? undefined
            : (event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return;
                event.preventDefault();
                event.stopPropagation();
                onOpen(path);
              }
        }
        className={`break-words [overflow-wrap:anywhere] text-text-link font-medium${onOpen === undefined ? '' : ' cursor-pointer hover:underline'}`}
      >
        {children}
      </span>
      {hover && preview !== null && (
        <span className="absolute left-0 top-full z-40 mt-1 block w-[268px] rounded-md bg-surface p-1.5 shadow-panel hairline border-border-muted">
          <img
            src={preview}
            alt=""
            aria-hidden="true"
            className="block max-h-[200px] w-full rounded-sm object-contain"
          />
        </span>
      )}
    </span>
  );
};
