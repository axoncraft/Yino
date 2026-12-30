import React from 'react';
import {
  FullscreenIcon,
  PauseIcon,
  PlayIcon,
  SpeakerIcon,
  SpeakerOffIcon,
  SpinnerIcon,
} from '../../icons';
import { mobileOpenVideoPlayer, type NativeVideoPoster } from '../../ipcMobileNative';
import {
  getCachedVideoPoster,
  invalidateVideoPoster,
  loadVideoPoster,
  posterCacheKey,
} from './videoPosterCache';

/*
 * 移动端内嵌音视频播放器（无原生控件裸露、零颜色字面量、合成层进度条）。
 *
 * 原生能力第一原则说明：会话正文流与横向媒体货架中的音视频需要随对话流顺滑滚动，
 * 不能强制跳转到独立全屏 Activity，因此内嵌态在 WebView 中承载并严格复用设计令牌；
 * 点击视频控制栏的全屏键时立即暂停内嵌播放，并把当前毫秒位置交给原生
 * `YinoVideoPlayerActivity` 无缝续播。
 */

const AUTO_HIDE_MS = 2800;

export function formatMediaDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function clampMediaProgress(current: number, duration: number): number {
  if (!Number.isFinite(current) || !Number.isFinite(duration) || duration <= 0) return 0;
  return Math.max(0, Math.min(1, current / duration));
}

function pauseOtherMedia(current: HTMLMediaElement): void {
  for (const node of document.querySelectorAll<HTMLMediaElement>('audio, video')) {
    if (node !== current && !node.paused) node.pause();
  }
}

interface MediaScrubBarProps {
  label: string;
  duration: number;
  displaySec: number;
  fillRef: React.RefObject<HTMLSpanElement | null>;
  onSeek: (ratio: number) => void;
  onScrubStateChange?: (scrubbing: boolean) => void;
  trackClassName?: string;
  fillClassName?: string;
}

/** 合成层进度拖动条：拖拽期只更新 `scaleX`，不触发 React 高频重渲染。 */
const MediaScrubBar: React.FC<MediaScrubBarProps> = ({
  label,
  duration,
  displaySec,
  fillRef,
  onSeek,
  onScrubStateChange,
  trackClassName = 'bg-border',
  fillClassName = 'bg-primary',
}) => {
  const trackRef = React.useRef<HTMLDivElement | null>(null);
  const draggingRef = React.useRef(false);

  const ratioFromClientX = (clientX: number): number => {
    const node = trackRef.current;
    if (node === null) return 0;
    const rect = node.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  };

  const applyRatio = (ratio: number): void => {
    const fill = fillRef.current;
    if (fill !== null) {
      fill.style.transform = `scaleX(${ratio.toFixed(4)})`;
    }
  };

  return (
    <div
      ref={trackRef}
      role="slider"
      tabIndex={0}
      aria-label={`${label} 播放进度`}
      aria-valuemin={0}
      aria-valuemax={Math.max(0, Math.floor(duration))}
      aria-valuenow={Math.max(0, Math.floor(displaySec))}
      onPointerDown={(event) => {
        if (duration <= 0) return;
        event.stopPropagation();
        draggingRef.current = true;
        onScrubStateChange?.(true);
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          // 忽略不支持指针捕获的预览环境。
        }
        const ratio = ratioFromClientX(event.clientX);
        applyRatio(ratio);
        onSeek(ratio);
      }}
      onPointerMove={(event) => {
        if (!draggingRef.current) return;
        event.stopPropagation();
        const ratio = ratioFromClientX(event.clientX);
        applyRatio(ratio);
        onSeek(ratio);
      }}
      onPointerUp={(event) => {
        if (!draggingRef.current) return;
        event.stopPropagation();
        draggingRef.current = false;
        onScrubStateChange?.(false);
        try {
          event.currentTarget.releasePointerCapture(event.pointerId);
        } catch {
          // 忽略。
        }
      }}
      onPointerCancel={() => {
        if (!draggingRef.current) return;
        draggingRef.current = false;
        onScrubStateChange?.(false);
      }}
      onClick={(event) => event.stopPropagation()}
      className="relative flex h-6 w-full cursor-pointer items-center touch-none select-none"
    >
      <span className={`relative h-1.5 w-full overflow-hidden rounded-full ${trackClassName}`}>
        <span
          ref={fillRef}
          style={{ transform: `scaleX(${clampMediaProgress(displaySec, duration).toFixed(4)})` }}
          className={`block h-full w-full origin-left ${fillClassName}`}
        />
      </span>
    </div>
  );
};

export const MobileAudioPlayer: React.FC<{
  src: string;
  label: string;
  variant?: 'standalone' | 'shelf';
  onError: (event: React.SyntheticEvent<HTMLMediaElement>) => void;
}> = ({ src, label, variant = 'standalone', onError }) => {
  const audioRef = React.useRef<HTMLAudioElement | null>(null);
  const fillRef = React.useRef<HTMLSpanElement | null>(null);
  const lastSecondRef = React.useRef(0);
  const [playing, setPlaying] = React.useState(false);
  const [buffering, setBuffering] = React.useState(false);
  const [displaySec, setDisplaySec] = React.useState(0);
  const [duration, setDuration] = React.useState(0);

  React.useEffect(() => {
    const onVisibility = (): void => {
      if (document.hidden && audioRef.current && !audioRef.current.paused) {
        audioRef.current.pause();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      audioRef.current?.pause();
    };
  }, []);

  const syncFill = (cur: number, dur: number): void => {
    if (fillRef.current !== null) {
      fillRef.current.style.transform = `scaleX(${clampMediaProgress(cur, dur).toFixed(4)})`;
    }
  };

  const toggle = (): void => {
    const el = audioRef.current;
    if (el === null) return;
    if (el.paused) {
      pauseOtherMedia(el);
      void el.play().catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setPlaying(false);
        setBuffering(false);
      });
    } else {
      el.pause();
    }
  };

  const seek = (ratio: number): void => {
    const el = audioRef.current;
    if (el === null || !Number.isFinite(el.duration) || el.duration <= 0) return;
    const next = ratio * el.duration;
    el.currentTime = next;
    const sec = Math.floor(next);
    if (sec !== lastSecondRef.current) {
      lastSecondRef.current = sec;
      setDisplaySec(sec);
    }
    syncFill(next, el.duration);
  };

  const audioElement = (
    <audio
      ref={audioRef}
      src={src}
      preload="metadata"
      onPlay={() => {
        setPlaying(true);
        setBuffering(false);
      }}
      onPause={() => {
        setPlaying(false);
        setBuffering(false);
      }}
      onWaiting={() => setBuffering(true)}
      onCanPlay={() => setBuffering(false)}
      onEnded={() => {
        setPlaying(false);
        setBuffering(false);
        lastSecondRef.current = 0;
        setDisplaySec(0);
        syncFill(0, duration);
      }}
      onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
      onTimeUpdate={(e) => {
        const cur = e.currentTarget.currentTime || 0;
        const dur = e.currentTarget.duration || duration;
        syncFill(cur, dur);
        const sec = Math.floor(cur);
        if (sec !== lastSecondRef.current) {
          lastSecondRef.current = sec;
          setDisplaySec(sec);
        }
      }}
      onError={onError}
      className="hidden"
    />
  );

  const playButton = (
    <button
      type="button"
      aria-label={playing ? `暂停 ${label}` : `播放 ${label}`}
      onClick={toggle}
      className="yino-touch-target flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground transition-[transform,opacity] duration-100 active:scale-95 active:opacity-85"
    >
      {buffering ? (
        <SpinnerIcon size={16} className="state-spinner" />
      ) : playing ? (
        <PauseIcon size={15} />
      ) : (
        <PlayIcon size={15} className="translate-x-[1px]" />
      )}
    </button>
  );

  if (variant === 'shelf') {
    return (
      <span
        className="flex h-full w-full flex-col justify-between rounded-xl bg-surface p-3 hairline border-border-hairline"
        style={{ contain: 'layout paint style' }}
      >
        {audioElement}
        <span className="flex min-w-0 items-center gap-2">
          <SpeakerIcon size={15} className="shrink-0 text-text-link" />
          <span className="min-w-0 flex-1 truncate text-sm font-medium text-text-primary" title={label}>
            {label}
          </span>
          <span className="shrink-0 text-micro tabular-nums text-text-tertiary">
            {formatMediaDuration(displaySec)} / {formatMediaDuration(duration)}
          </span>
        </span>
        <span className="flex items-center gap-2.5">
          {playButton}
          <span className="min-w-0 flex-1">
            <MediaScrubBar
              label={label}
              duration={duration}
              displaySec={displaySec}
              fillRef={fillRef}
              onSeek={seek}
            />
          </span>
        </span>
      </span>
    );
  }

  return (
    <span
      className="flex w-full items-center gap-2.5 rounded-xl bg-surface-sunken px-3 py-2 hairline border-border-hairline"
      style={{ contain: 'layout paint style' }}
    >
      {audioElement}
      {playButton}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-center justify-between gap-2">
          <span className="truncate text-meta font-medium text-text-primary">{label}</span>
          <span className="shrink-0 text-micro tabular-nums text-text-tertiary">
            {formatMediaDuration(displaySec)} / {formatMediaDuration(duration)}
          </span>
        </span>
        <MediaScrubBar
          label={label}
          duration={duration}
          displaySec={displaySec}
          fillRef={fillRef}
          onSeek={seek}
        />
      </span>
    </span>
  );
};

export const MobileVideoPlayer: React.FC<{
  src: string;
  label: string;
  alt: string;
  variant?: 'standalone' | 'shelf';
  remotePath?: string;
  inViewport?: boolean;
  onError: (event: React.SyntheticEvent<HTMLMediaElement>) => void;
}> = ({ src, label, alt, variant = 'standalone', remotePath, inViewport = true, onError }) => {
  const videoRef = React.useRef<HTMLVideoElement | null>(null);
  const fillRef = React.useRef<HTMLSpanElement | null>(null);
  const hideTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSecondRef = React.useRef(0);
  const autoPlayOnMountRef = React.useRef(false);
  const resumeSecRef = React.useRef(0);
  const mutedRef = React.useRef(false);
  const posterKey = React.useMemo(() => posterCacheKey(src, remotePath), [src, remotePath]);
  const [poster, setPoster] = React.useState<NativeVideoPoster | null>(
    () => getCachedVideoPoster(posterKey) ?? null,
  );
  const [activated, setActivated] = React.useState(false);
  const [playing, setPlaying] = React.useState(false);
  const [buffering, setBuffering] = React.useState(false);
  const [muted, setMuted] = React.useState(false);
  const [controlsVisible, setControlsVisible] = React.useState(true);
  const [scrubbing, setScrubbing] = React.useState(false);
  const [displaySec, setDisplaySec] = React.useState(0);
  const [duration, setDuration] = React.useState(() => {
    const cached = getCachedVideoPoster(posterKey);
    return cached && cached.durationMs > 0 ? cached.durationMs / 1000 : 0;
  });

  React.useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  React.useEffect(() => {
    const cached = getCachedVideoPoster(posterKey);
    setPoster(cached ?? null);
    setActivated(false);
    setPlaying(false);
    setBuffering(false);
    setControlsVisible(true);
    autoPlayOnMountRef.current = false;
    resumeSecRef.current = 0;
    lastSecondRef.current = 0;
    setDisplaySec(0);
    setDuration(cached && cached.durationMs > 0 ? cached.durationMs / 1000 : 0);
  }, [posterKey]);

  React.useEffect(() => {
    if (!inViewport) return undefined;
    const cached = getCachedVideoPoster(posterKey);
    if (cached !== undefined) {
      if (cached !== null) {
        setPoster(cached);
        if (cached.durationMs > 0) setDuration((prev) => (prev > 0 ? prev : cached.durationMs / 1000));
      }
      return undefined;
    }
    let cancelled = false;
    void loadVideoPoster(src, remotePath).then((next) => {
      if (cancelled || next === null) return;
      setPoster(next);
      if (next.durationMs > 0) setDuration((prev) => (prev > 0 ? prev : next.durationMs / 1000));
    });
    return () => { cancelled = true; };
  }, [inViewport, posterKey, remotePath, src]);

  React.useEffect(() => {
    if (inViewport || !activated) return;
    const el = videoRef.current;
    if (el !== null && Number.isFinite(el.currentTime) && el.currentTime > 0) resumeSecRef.current = el.currentTime;
    el?.pause();
    autoPlayOnMountRef.current = false;
    setPlaying(false);
    setBuffering(false);
    setControlsVisible(true);
    setActivated(false);
  }, [inViewport, activated]);

  React.useEffect(() => {
    if (!activated) return;
    const el = videoRef.current;
    if (el === null) return;
    el.muted = mutedRef.current;
    if (autoPlayOnMountRef.current) {
      autoPlayOnMountRef.current = false;
      pauseOtherMedia(el);
      void el.play().catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setPlaying(false);
        setBuffering(false);
      });
    }
  }, [activated]);

  const clearHideTimer = React.useCallback((): void => {
    if (hideTimerRef.current !== null) {
      clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const scheduleHide = React.useCallback((): void => {
    clearHideTimer();
    hideTimerRef.current = setTimeout(() => {
      hideTimerRef.current = null;
      setControlsVisible(false);
    }, AUTO_HIDE_MS);
  }, [clearHideTimer]);

  React.useEffect(() => {
    if (playing && !scrubbing && controlsVisible) {
      scheduleHide();
    } else {
      clearHideTimer();
    }
    return clearHideTimer;
  }, [playing, scrubbing, controlsVisible, scheduleHide, clearHideTimer]);

  React.useEffect(() => {
    const onVisibility = (): void => {
      if (document.hidden && videoRef.current && !videoRef.current.paused) {
        videoRef.current.pause();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearHideTimer();
      document.removeEventListener('visibilitychange', onVisibility);
      videoRef.current?.pause();
    };
  }, [clearHideTimer]);

  const syncFill = (cur: number, dur: number): void => {
    if (fillRef.current !== null) {
      fillRef.current.style.transform = `scaleX(${clampMediaProgress(cur, dur).toFixed(4)})`;
    }
  };

  const togglePlay = (): void => {
    setControlsVisible(true);
    if (!activated) {
      autoPlayOnMountRef.current = true;
      setBuffering(true);
      setActivated(true);
      return;
    }
    const el = videoRef.current;
    if (el === null) return;
    if (el.paused) {
      pauseOtherMedia(el);
      void el.play().catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setPlaying(false);
        setBuffering(false);
      });
    } else {
      el.pause();
    }
  };

  const seek = (ratio: number): void => {
    const el = videoRef.current;
    const total = el !== null && Number.isFinite(el.duration) && el.duration > 0 ? el.duration : duration;
    if (total <= 0) return;
    const next = ratio * total;
    resumeSecRef.current = next;
    const sec = Math.floor(next);
    if (sec !== lastSecondRef.current) {
      lastSecondRef.current = sec;
      setDisplaySec(sec);
    }
    syncFill(next, total);
    if (el !== null && activated) {
      el.currentTime = next;
    } else {
      autoPlayOnMountRef.current = false;
      setActivated(true);
    }
  };

  const toggleMute = (): void => {
    const el = videoRef.current;
    const next = el !== null ? !el.muted : !muted;
    mutedRef.current = next;
    if (el !== null) {
      el.muted = next;
    }
    setMuted(next);
  };

  const openFullscreen = (): void => {
    const el = videoRef.current;
    const sec = el !== null && Number.isFinite(el.currentTime) ? el.currentTime : resumeSecRef.current;
    const startMs = Math.max(0, Math.floor(sec * 1000));
    el?.pause();
    void mobileOpenVideoPlayer(src, label, remotePath, startMs).catch(() => {
      // 原生全屏不可用时保持内嵌播放器可用。
    });
  };

  const showOverlay = !playing || controlsVisible || scrubbing || buffering;

  const playerSurface = (
    <span
      className={`relative block w-full overflow-hidden bg-surface-sunken ${
        variant === 'shelf' ? 'min-h-0 flex-1' : 'rounded-xl hairline border-border-hairline max-h-[420px]'
      }`}
      style={variant === 'shelf' ? undefined : { aspectRatio: '16 / 9', contain: 'layout paint style' }}
      onClick={() => {
        if (!playing) {
          togglePlay();
        } else {
          setControlsVisible((v) => !v);
        }
      }}
    >
      {activated ? (
        <video
          ref={videoRef}
          src={src}
          poster={poster?.posterUrl}
          playsInline
          preload="auto"
          aria-label={label}
          onPlay={() => {
            setPlaying(true);
            setBuffering(false);
          }}
          onPause={() => {
            setPlaying(false);
            setBuffering(false);
            setControlsVisible(true);
          }}
          onWaiting={() => setBuffering(true)}
          onCanPlay={() => setBuffering(false)}
          onEnded={() => {
            setPlaying(false);
            setBuffering(false);
            setControlsVisible(true);
            resumeSecRef.current = 0;
            lastSecondRef.current = 0;
            setDisplaySec(0);
            syncFill(0, duration);
          }}
          onLoadedMetadata={(e) => {
            const dur = e.currentTarget.duration || 0;
            if (dur > 0) setDuration(dur);
            if (resumeSecRef.current > 0 && dur > 0) {
              const target = Math.min(resumeSecRef.current, Math.max(0, dur - 0.1));
              e.currentTarget.currentTime = target;
              syncFill(target, dur);
              lastSecondRef.current = Math.floor(target);
              setDisplaySec(Math.floor(target));
            }
          }}
          onTimeUpdate={(e) => {
            const cur = e.currentTarget.currentTime || 0;
            const dur = e.currentTarget.duration || duration;
            resumeSecRef.current = cur;
            syncFill(cur, dur);
            const sec = Math.floor(cur);
            if (sec !== lastSecondRef.current) {
              lastSecondRef.current = sec;
              setDisplaySec(sec);
            }
          }}
          onError={onError}
          className="block h-full w-full object-contain"
        />
      ) : poster !== null ? (
        <img
          src={poster.posterUrl}
          alt={label}
          decoding="async"
          draggable={false}
          onError={() => {
            invalidateVideoPoster(posterKey);
            setPoster(null);
          }}
          className="block h-full w-full object-contain"
        />
      ) : null}

      {(!playing || buffering) && (
        <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-scrim/30">
          <button
            type="button"
            aria-label={playing ? `暂停 ${label}` : `播放 ${label}`}
            onClick={(event) => {
              event.stopPropagation();
              togglePlay();
            }}
            className="pointer-events-auto flex h-12 w-12 items-center justify-center rounded-full bg-surface/90 text-text-primary shadow-lift hairline border-border-hairline transition-[transform,opacity] duration-100 active:scale-95"
          >
            {buffering ? (
              <SpinnerIcon size={20} className="state-spinner" />
            ) : (
              <PlayIcon size={20} className="translate-x-[1px]" />
            )}
          </button>
        </span>
      )}

      <span
        onClick={(event) => event.stopPropagation()}
        className={`absolute inset-x-0 bottom-0 flex items-center gap-1.5 bg-surface/90 px-2 py-1 hairline-t border-border-hairline transition-[opacity,transform] duration-150 ${
          showOverlay
            ? 'opacity-100 translate-y-0 pointer-events-auto'
            : 'opacity-0 translate-y-2 pointer-events-none'
        }`}
      >
        <button
          type="button"
          aria-label={playing ? `暂停 ${label}` : `播放 ${label}`}
          onClick={togglePlay}
          className="yino-touch-target flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-text-primary active:opacity-75"
        >
          {playing ? <PauseIcon size={14} /> : <PlayIcon size={14} className="translate-x-[1px]" />}
        </button>
        <span className="min-w-0 flex-1">
          <MediaScrubBar
            label={label}
            duration={duration}
            displaySec={displaySec}
            fillRef={fillRef}
            onSeek={seek}
            onScrubStateChange={setScrubbing}
          />
        </span>
        <span className="shrink-0 text-micro tabular-nums text-text-secondary">
          {formatMediaDuration(displaySec)} / {formatMediaDuration(duration)}
        </span>
        <button
          type="button"
          aria-label={muted ? '取消静音' : '静音'}
          onClick={toggleMute}
          className="yino-touch-target flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-text-secondary active:opacity-75"
        >
          {muted ? <SpeakerOffIcon size={14} /> : <SpeakerIcon size={14} />}
        </button>
        <button
          type="button"
          aria-label="全屏播放"
          onClick={openFullscreen}
          className="yino-touch-target flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-text-secondary active:opacity-75"
        >
          <FullscreenIcon size={14} />
        </button>
      </span>
    </span>
  );

  if (variant === 'shelf') {
    return (
      <span
        className="flex h-full w-full flex-col overflow-hidden rounded-xl bg-surface hairline border-border-hairline"
        style={{ contain: 'layout paint style' }}
      >
        {playerSurface}
        {alt.length > 0 && (
          <span className="w-full shrink-0 truncate px-2.5 py-1.5 text-meta text-text-secondary hairline-t border-border-hairline">
            {alt}
          </span>
        )}
      </span>
    );
  }

  return playerSurface;
};
