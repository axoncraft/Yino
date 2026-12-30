import React from 'react';
import { isDesktopHost, isNativeHost } from '../../backend';
import { attachmentMediaUrl } from '../../ipc';
import { isMobileNativeHost, mobileOpenVideoPlayer } from '../../ipcMobileNative';
import { SpeakerIcon } from '../../icons';
import { isAbsoluteMediaPath, type MediaKind } from './media';
import {
  DOWNLOAD_KIND_ATTR,
  DOWNLOAD_NAME_ATTR,
  DOWNLOAD_SOURCE_ATTR,
  resolveDownloadTarget,
} from './mediaDownload';

/*
 * 正文里的一段音频或视频。
 *
 * 桌面端保留系统 WebView 的 `<audio controls>` / `<video controls>`；
 * 移动端原生宿主下：
 * - 视频改为简洁原生播放卡片，点击拉起原生全屏播放器（`YinoVideoPlayerActivity`）；
 * - 音频隐藏浏览器默认灰白播放条，渲染符合设计令牌的极简播放控件。
 */

const READ_AHEAD_MARGIN = '400px';
const MAX_VIDEO_HEIGHT = 420;

function pauseOtherMedia(current: HTMLMediaElement): void {
  for (const node of document.querySelectorAll<HTMLMediaElement>('audio, video')) {
    if (node !== current && !node.paused) node.pause();
  }
}

function formatDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0:00';
  const total = Math.floor(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

const MobileAudioBar: React.FC<{
  src: string;
  label: string;
  onError: (event: React.SyntheticEvent<HTMLMediaElement>) => void;
}> = ({ src, label, onError }) => {
  const audioRef = React.useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = React.useState(false);
  const [currentTime, setCurrentTime] = React.useState(0);
  const [duration, setDuration] = React.useState(0);

  const toggle = () => {
    const el = audioRef.current;
    if (el === null) return;
    if (el.paused) {
      pauseOtherMedia(el);
      void el.play().catch(() => setPlaying(false));
    } else {
      el.pause();
    }
  };

  const progress = duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;

  return (
    <span className="flex w-full items-center gap-2.5 rounded-xl bg-surface-sunken px-3 py-2 hairline border-border-hairline">
      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setCurrentTime(0);
        }}
        onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime || 0)}
        onError={onError}
        className="hidden"
      />
      <button
        type="button"
        aria-label={playing ? `暂停 ${label}` : `播放 ${label}`}
        onClick={toggle}
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground text-xs font-semibold active:opacity-80"
      >
        {playing ? '❚❚' : '▶'}
      </button>
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="truncate text-meta font-medium text-text-primary">{label}</span>
        <span className="relative h-1.5 w-full overflow-hidden rounded-full bg-border">
          <span
            className="block h-full origin-left bg-primary"
            style={{ transform: `scaleX(${progress / 100})` }}
          />
        </span>
      </span>
      <span className="shrink-0 text-micro tabular-nums text-text-tertiary">
        {formatDuration(currentTime)} / {formatDuration(duration)}
      </span>
    </span>
  );
};

export const MarkdownMedia: React.FC<{
  kind: MediaKind;
  destination: string;
  candidates: string[];
  alt: string;
  variant?: 'standalone' | 'shelf';
}> = ({ kind, destination, candidates, alt, variant = 'standalone' }) => {
  const anchor = React.useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = React.useState(false);
  const [source, setSource] = React.useState<string | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [failureReason, setFailureReason] = React.useState<string | null>(null);
  const [retry, setRetry] = React.useState(0);

  const candidateKey = candidates.join('\u0000');
  const candidatesRef = React.useRef(candidates);
  candidatesRef.current = candidates;
  const mobileNative = isMobileNativeHost();

  React.useEffect(() => {
    const node = anchor.current;
    if (node === null) return undefined;
    if (typeof IntersectionObserver !== 'function') {
      setVisible(true);
      return undefined;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        setVisible(entries.some((entry) => entry.isIntersecting));
      },
      { rootMargin: READ_AHEAD_MARGIN },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  React.useEffect(() => {
    if (!visible) return undefined;
    let disposed = false;
    setSource(null);
    setFailed(false);
    setFailureReason(null);
    const current = candidatesRef.current;
    if (current.length === 0) {
      setSource(destination);
      return undefined;
    }
    const desktop = isDesktopHost();
    const native = isNativeHost();
    void (async () => {
      let lastError = '没有可解析的媒体地址';
      if (!desktop && !native) {
        lastError = '当前运行环境不支持本地媒体流';
      }
      for (const candidate of current) {
        if ((!desktop && !native) || !isAbsoluteMediaPath(candidate)) continue;
        try {
          const url = await attachmentMediaUrl(candidate);
          if (disposed) return;
          if (url !== null) {
            setSource(url);
            return;
          }
          if (desktop) {
            const { convertFileSrc } = await import('@tauri-apps/api/core');
            if (disposed) return;
            setSource(convertFileSrc(candidate, 'yino-attachment'));
            return;
          }
          lastError = '当前档案没有可直连的媒体地址';
        } catch (error) {
          lastError = error instanceof Error ? error.message : String(error);
        }
      }
      if (!disposed) {
        setFailureReason(lastError);
        setFailed(true);
      }
    })();
    return () => {
      disposed = true;
    };
  }, [candidateKey, destination, retry, visible]);

  const label = alt.length > 0 ? alt : kind === 'audio' ? '音频' : '视频';
  const downloadKind = kind === 'audio' ? '音频' : '视频';
  const downloadTarget = React.useMemo(
    () => resolveDownloadTarget(destination, candidatesRef.current, alt),
    [destination, candidateKey, alt],
  );
  const downloadAttrs =
    downloadTarget !== null
      ? {
          [DOWNLOAD_SOURCE_ATTR]: downloadTarget.source,
          [DOWNLOAD_NAME_ATTR]: downloadTarget.fileName,
          [DOWNLOAD_KIND_ATTR]: downloadKind,
        }
      : {};

  const handleMediaError = (event: React.SyntheticEvent<HTMLMediaElement>) => {
    const code = event.currentTarget.error?.code;
    const reason =
      code === 1
        ? '加载被中断'
        : code === 2
          ? '网络中断或地址不可达'
          : code === 3
            ? '媒体解码失败'
            : code === 4
              ? '格式不受支持或地址无效'
              : null;
    setFailureReason(reason);
    setFailed(true);
  };

  if (failed) {
    return (
      <span ref={anchor} className="my-2 flex max-w-full flex-col items-start gap-1">
        <span
          role="img"
          aria-label={`${kind === 'audio' ? '音频' : '视频'}无法播放：${label}`}
          className="flex min-h-12 w-full max-w-[520px] items-center justify-between gap-2 rounded-xl bg-surface-sunken hairline border-border-hairline px-3 text-meta text-text-tertiary"
        >
          <span className="truncate">{kind === 'audio' ? '音频无法播放' : '视频无法播放'}</span>
          <button
            type="button"
            onClick={() => {
              setFailed(false);
              setRetry((count) => count + 1);
            }}
            className="shrink-0 rounded-md border border-border-hairline bg-surface px-2.5 py-1 text-meta text-text-link"
          >
            重试
          </button>
        </span>
        {failureReason !== null && (
          <span className="text-meta text-text-tertiary">{failureReason}</span>
        )}
      </span>
    );
  }

  if (source === null) {
    return (
      <span
        ref={anchor}
        role="status"
        style={{ aspectRatio: kind === 'audio' || variant === 'shelf' ? undefined : '16 / 9' }}
        className="my-2 flex min-h-12 w-full max-w-[520px] items-center rounded-xl bg-surface-sunken px-3 text-meta text-text-tertiary"
      >
        {kind === 'audio' ? '音频加载中' : '视频加载中'}
      </span>
    );
  }

  if (kind === 'audio') {
    if (mobileNative) {
      return (
        <span ref={anchor} {...downloadAttrs} className="my-2 block w-full max-w-[520px]">
          <MobileAudioBar src={source} label={label} onError={handleMediaError} />
        </span>
      );
    }
    if (variant === 'shelf') {
      return (
        <span
          ref={anchor}
          {...downloadAttrs}
          className="flex h-full w-full flex-col justify-between rounded-xl bg-surface p-3 hairline border-border-hairline"
        >
          <span className="flex min-w-0 items-center gap-2">
            <SpeakerIcon size={15} className="shrink-0 text-text-link" />
            <span className="min-w-0 flex-1 truncate text-sm font-medium text-text-primary" title={label}>
              {label}
            </span>
          </span>
          <audio
            controls
            preload="metadata"
            src={source}
            aria-label={label}
            tabIndex={0}
            onPlay={(event) => pauseOtherMedia(event.currentTarget)}
            onError={handleMediaError}
            className="h-9 w-full min-w-0 max-w-full"
          />
        </span>
      );
    }
    return (
      <span ref={anchor} {...downloadAttrs} className="my-3 block min-h-14 max-w-full">
        <audio
          controls
          preload="metadata"
          src={source}
          aria-label={label}
          tabIndex={0}
          onPlay={(event) => pauseOtherMedia(event.currentTarget)}
          onError={handleMediaError}
          className="h-14 w-full max-w-[520px]"
        />
      </span>
    );
  }

  if (mobileNative) {
    return (
      <span ref={anchor} {...downloadAttrs} className={variant === 'shelf' ? 'block h-full w-full' : 'my-2 block w-full max-w-[440px]'}>
        <button
          type="button"
          onClick={() => {
            void mobileOpenVideoPlayer(source, label, downloadTarget?.source).catch(() => {
              setFailureReason('无法打开原生视频播放器');
              setFailed(true);
            });
          }}
          className={`flex w-full items-center gap-3 rounded-xl bg-surface-sunken px-3.5 py-3 text-left hairline border-border-hairline active:opacity-80 ${
            variant === 'shelf' ? 'h-full min-h-[76px]' : 'min-h-[68px]'
          }`}
        >
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground text-sm font-semibold">
            ▶
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate text-sm font-semibold text-text-primary">{label}</span>
            <span className="truncate text-meta text-text-secondary">点击原生全屏播放</span>
          </span>
        </button>
      </span>
    );
  }

  if (variant === 'shelf') {
    return (
      <span
        ref={anchor}
        {...downloadAttrs}
        className="flex h-full w-full flex-col overflow-hidden rounded-xl bg-surface hairline border-border-hairline"
      >
        <span className="flex min-h-0 w-full flex-1 items-center justify-center bg-surface-sunken">
          <video
            controls
            preload="metadata"
            playsInline
            src={source}
            aria-label={label}
            tabIndex={0}
            onPlay={(event) => pauseOtherMedia(event.currentTarget)}
            onError={handleMediaError}
            className="block h-full w-full object-contain"
          />
        </span>
        {alt.length > 0 && (
          <span className="w-full shrink-0 truncate px-2.5 py-1.5 text-meta text-text-secondary hairline-t border-border-hairline">
            {alt}
          </span>
        )}
      </span>
    );
  }

  return (
    <span ref={anchor} {...downloadAttrs} className="my-3 block max-w-full">
      <video
        controls
        preload="metadata"
        playsInline
        src={source}
        aria-label={label}
        tabIndex={0}
        onPlay={(event) => pauseOtherMedia(event.currentTarget)}
        onError={handleMediaError}
        style={{ maxHeight: MAX_VIDEO_HEIGHT, aspectRatio: '16 / 9' }}
        className="w-full rounded-xl bg-surface-sunken object-contain hairline border-border-hairline"
      />
    </span>
  );
};
