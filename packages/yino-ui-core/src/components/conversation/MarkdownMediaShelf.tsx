import React from 'react';
import { isDesktopHost } from '../../backend';
import {
  attachmentKindOf,
  groupMediaShelfLanes,
  mediaKindOf,
  type MediaShelfLane,
} from './media';
import { localImagePath } from './localImage';
import { imageCandidates, renderMediaItem, type MarkdownArt } from './MarkdownInline';
import type { LightboxGalleryItem } from './ImageLightbox';
import type { StandaloneMediaItem } from './markdownInlineScan';

/*
 * 正文里成组出现的图片、音视频与下载附件：横向滑动货架。
 *
 * 1) 按泳道分行：视觉（图/视频）、音频、附件各自一条横向轨道，同排卡片严格等高；
 * 2) 每项保留原文先后顺序，泳道顺序按各泳道首次出现先后排列；
 * 3) 只有 1 项时直接铺为普通宽卡，不套滑动框与页码；
 * 4) 多张图片共享同一个灯箱，点任意一张可左右翻完整条视觉泳道里的图；
 * 5) 桌面端支持鼠标按住左右拖拽滚动（避开音视频底部控制条）、Shift+滚轮横滚、
 *    点击圆点与 `<` `>` 切页按钮（含 396px 悬浮球窄窗）。
 */

const LANE_TITLE: Record<MediaShelfLane, string> = {
  visual: '图片与视频',
  audio: '音频',
  attachment: '附件',
};

const DRAG_THRESHOLD_PX = 6;
const MEDIA_CONTROLS_GUARD_PX = 48;

const Chevron: React.FC<{ direction: 'prev' | 'next' }> = ({ direction }) => (
  <svg width={13} height={13} viewBox="0 0 16 16" fill="none" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {direction === 'prev' ? (
      <path d="M10 3.5L5.5 8L10 12.5" stroke="currentColor" />
    ) : (
      <path d="M6 3.5L10.5 8L6 12.5" stroke="currentColor" />
    )}
  </svg>
);

/** 视觉泳道内图片灯箱的共享画廊（只收图片，音视频有自己的播放器）。 */
function buildImageGallery(items: StandaloneMediaItem[], art: MarkdownArt): LightboxGalleryItem[] {
  const out: LightboxGalleryItem[] = [];
  for (const item of items) {
    if (mediaKindOf(item.destination) !== null || attachmentKindOf(item.destination) !== null) {
      continue;
    }
    const path = localImagePath(art.workspaceRoot, item.destination);
    if (path === null) {
      const remote = item.destination.trim();
      if (!/^https?:\/\//i.test(remote)) continue;
      out.push({ destination: remote, candidates: [], alt: item.alt });
    } else {
      out.push({
        destination: path,
        candidates: imageCandidates(path, art),
        alt: item.alt,
      });
    }
  }
  return out;
}

/** 单条等高泳道轨道。 */
const MediaShelfLaneTrack: React.FC<{
  lane: MediaShelfLane;
  items: StandaloneMediaItem[];
  art: MarkdownArt;
  showLaneTitle: boolean;
}> = ({ lane, items, art, showLaneTitle }) => {
  const scrollerRef = React.useRef<HTMLDivElement>(null);
  const rafRef = React.useRef<number | null>(null);
  const dragCleanupRef = React.useRef<(() => void) | null>(null);
  const suppressClickRef = React.useRef(false);
  const [active, setActive] = React.useState(0);
  const [dragging, setDragging] = React.useState(false);

  React.useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      dragCleanupRef.current?.();
    };
  }, []);

  if (items.length === 1) {
    return (
      <div className="my-2 w-full max-w-[440px]">
        {renderMediaItem(items[0], `shelf:${lane}:0`, art, { variant: 'standalone' })}
      </div>
    );
  }

  const syncActive = () => {
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      const el = scrollerRef.current;
      if (el === null) return;
      const cards = el.querySelectorAll<HTMLElement>('[data-shelf-card]');
      if (cards.length === 0) return;
      const maxScroll = el.scrollWidth - el.clientWidth;
      if (el.scrollLeft >= maxScroll - 8) {
        setActive(cards.length - 1);
        return;
      }
      let best = 0;
      let bestDistance = Infinity;
      cards.forEach((card, index) => {
        const distance = Math.abs(card.offsetLeft - el.scrollLeft);
        if (distance < bestDistance) {
          bestDistance = distance;
          best = index;
        }
      });
      setActive(best);
    });
  };

  const scrollToIndex = (target: number) => {
    const el = scrollerRef.current;
    if (el === null) return;
    const cards = el.querySelectorAll<HTMLElement>('[data-shelf-card]');
    const clamped = Math.min(Math.max(target, 0), cards.length - 1);
    const card = cards[clamped];
    if (card === undefined) return;
    el.scrollTo({ left: card.offsetLeft, behavior: 'smooth' });
    setActive(clamped);
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== 'mouse' || event.button !== 0) return;
    const el = scrollerRef.current;
    if (el === null) return;
    const target = event.target as HTMLElement | null;
    const mediaEl = target?.closest('audio, video');
    if (mediaEl !== null && mediaEl !== undefined) {
      const rect = mediaEl.getBoundingClientRect();
      // 保留音视频底部原生控制条（播放、进度条、音量、全屏）的交互。
      if (rect.bottom - event.clientY <= MEDIA_CONTROLS_GUARD_PX) return;
    }

    const startX = event.clientX;
    const startScrollLeft = el.scrollLeft;
    let moved = false;

    const handleMove = (moveEvent: PointerEvent) => {
      const dx = moveEvent.clientX - startX;
      if (!moved && Math.abs(dx) < DRAG_THRESHOLD_PX) return;
      if (!moved) {
        moved = true;
        setDragging(true);
      }
      moveEvent.preventDefault();
      el.scrollLeft = startScrollLeft - dx;
    };

    const cleanup = () => {
      dragCleanupRef.current = null;
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', cleanup);
      window.removeEventListener('pointercancel', cleanup);
      if (moved) {
        setDragging(false);
        suppressClickRef.current = true;
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 60);
      }
    };

    dragCleanupRef.current?.();
    dragCleanupRef.current = cleanup;
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', cleanup);
    window.addEventListener('pointercancel', cleanup);
  };

  const handleClickCapture = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!suppressClickRef.current) return;
    suppressClickRef.current = false;
    event.preventDefault();
    event.stopPropagation();
  };

  const handleWheel = (event: React.WheelEvent<HTMLDivElement>) => {
    const el = scrollerRef.current;
    if (el === null) return;
    if (event.shiftKey && Math.abs(event.deltaX) === 0 && event.deltaY !== 0) {
      el.scrollLeft += event.deltaY;
      event.preventDefault();
    }
  };

  const cardSizeClass =
    lane === 'visual'
      ? 'h-[216px] w-[min(78vw,300px)] sm:w-[320px]'
      : lane === 'audio'
        ? 'h-[116px] w-[min(80vw,300px)] sm:w-[320px]'
        : 'w-[min(80vw,300px)] sm:w-[320px]';

  const gallery = lane === 'visual' ? buildImageGallery(items, art) : [];
  const desktop = isDesktopHost();
  let imageCursor = -1;

  return (
    <div className="my-2.5 flex min-w-0 flex-col gap-2">
      <div className="flex min-h-6 items-center justify-between gap-3 px-0.5">
        <div className="flex min-w-0 items-center gap-2 text-meta text-text-tertiary">
          <span>{showLaneTitle ? LANE_TITLE[lane] : '媒体附件'}</span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">共 {items.length} 项</span>
          <span className="hidden sm:inline text-text-tertiary">左右滑动查看</span>
        </div>
        <div className="flex shrink-0 items-center gap-2.5">
          {items.length <= 6 ? (
            <div className="flex items-center gap-1.5">
              {items.map((_, dotIndex) => (
                <button
                  key={dotIndex}
                  type="button"
                  aria-label={`切换到第 ${dotIndex + 1} 项`}
                  onClick={() => scrollToIndex(dotIndex)}
                  className={`h-1.5 rounded-full cursor-pointer transition-[transform,opacity] duration-150 ease-out ${
                    dotIndex === active
                      ? 'w-4 bg-text-primary opacity-85'
                      : 'w-1.5 bg-text-tertiary opacity-35 hover:opacity-65'
                  }`}
                />
              ))}
            </div>
          ) : (
            <span className="text-meta tabular-nums text-text-secondary">
              {active + 1} / {items.length}
            </span>
          )}
          <div className={`${desktop ? 'flex' : 'hidden sm:flex'} items-center gap-1`}>
            <button
              type="button"
              aria-label={`${LANE_TITLE[lane]}上一项`}
              disabled={active === 0}
              onClick={() => scrollToIndex(active - 1)}
              className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full bg-surface text-text-secondary hairline border-border-hairline transition-[transform,opacity] duration-150 ease-out hover:opacity-90 active:scale-95 disabled:opacity-35 disabled:cursor-default"
            >
              <Chevron direction="prev" />
            </button>
            <button
              type="button"
              aria-label={`${LANE_TITLE[lane]}下一项`}
              disabled={active >= items.length - 1}
              onClick={() => scrollToIndex(active + 1)}
              className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full bg-surface text-text-secondary hairline border-border-hairline transition-[transform,opacity] duration-150 ease-out hover:opacity-90 active:scale-95 disabled:opacity-35 disabled:cursor-default"
            >
              <Chevron direction="next" />
            </button>
          </div>
        </div>
      </div>

      <div
        ref={scrollerRef}
        role="region"
        aria-label={`${LANE_TITLE[lane]}横向列表`}
        onScroll={syncActive}
        onPointerDown={handlePointerDown}
        onClickCapture={handleClickCapture}
        onDragStart={(event) => event.preventDefault()}
        onWheel={handleWheel}
        className={`relative flex min-w-0 items-stretch gap-2.5 overflow-x-auto overflow-y-hidden overscroll-x-contain [touch-action:pan-x_pan-y] no-scrollbar select-none ${
          dragging ? 'cursor-grabbing' : 'snap-x snap-proximity'
        }`}
      >
        {items.map((item, index) => {
          const isImage =
            lane === 'visual' &&
            mediaKindOf(item.destination) === null &&
            attachmentKindOf(item.destination) === null;
          let galleryIndex: number | undefined;
          if (isImage) {
            imageCursor += 1;
            galleryIndex = imageCursor < gallery.length ? imageCursor : undefined;
          }
          return (
            <div
              key={`${lane}:${index}`}
              data-shelf-card="true"
              className={`shrink-0 snap-start ${cardSizeClass}`}
            >
              {renderMediaItem(item, `shelf:${lane}:${index}`, art, {
                variant: 'shelf',
                gallery: gallery.length > 1 ? gallery : undefined,
                galleryIndex,
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
};

export const MarkdownMediaShelf: React.FC<{
  items: StandaloneMediaItem[];
  art: MarkdownArt;
}> = ({ items, art }) => {
  const lanes = React.useMemo(() => groupMediaShelfLanes(items), [items]);
  if (lanes.length === 0) return null;
  return (
    <div className="flex min-w-0 flex-col">
      {lanes.map(({ lane, items: laneItems }) => (
        <MediaShelfLaneTrack
          key={lane}
          lane={lane}
          items={laneItems}
          art={art}
          showLaneTitle={lanes.length > 1}
        />
      ))}
    </div>
  );
};
