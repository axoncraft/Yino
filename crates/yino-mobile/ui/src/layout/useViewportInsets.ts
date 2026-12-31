import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import type { NativeInsetsPayload } from '@yino/ui-core/ipc';
import {
  notifyImeBeforeLayout,
  publishImeGlide,
  type ImeGlideDirection,
} from '@yino/ui-core/components/conversation/imeGlideBus';
import {
  fetchDeviceCapabilities,
  registerBackgroundHandler,
  registerNativeInsetsHandler,
} from './nativeBridge';

const KEYBOARD_THRESHOLD_PX = 48;

/**
 * 计算移动端软键盘抬起导致的底部避让高度（逻辑像素）。
 *
 * 使用 `window.innerHeight - visualViewport.height - visualViewport.offsetTop`，
 * 仅在合理键盘高度差（>= 48px）时生效，避免浏览器地址栏抖动引起误触。
 */
export function computeKeyboardInset(
  windowInnerHeight: number,
  viewportHeight: number,
  viewportOffsetTop = 0,
): number {
  if (!Number.isFinite(windowInnerHeight) || !Number.isFinite(viewportHeight)) {
    return 0;
  }
  const safeOffset = Number.isFinite(viewportOffsetTop) ? Math.max(0, viewportOffsetTop) : 0;
  const delta = Math.round(windowInnerHeight - viewportHeight - safeOffset);
  return delta >= KEYBOARD_THRESHOLD_PX ? delta : 0;
}

export interface EffectiveKeyboardInsetInput {
  windowInnerHeight: number;
  viewportHeight: number;
  viewportOffsetTop?: number;
  nativeImeBottom?: number;
  nativeRootHeight?: number;
  /**
   * 键盘完全收起时的 WebView `innerHeight` 未压缩全高基准（CSS px）。
   * 用于把 `nativeImeBottom` 换算成未压缩坐标系下的键盘顶高度，兼容原生 `ime().bottom` 坐标口径差异。
   */
  baselineInnerHeight?: number;
}

export interface EffectiveKeyboardInsetResult {
  keyboardInset: number;
  keyboardVisible: boolean;
  nativeExtra: number;
  appViewportHeight: number;
}

/**
 * 结合浏览器 `visualViewport` 与原生 `WindowInsetsCompat.ime()` 计算不重复垫高的有效避让值。
 *
 * 原生 IME 驱动时，`appViewportHeight` 取 `visualViewport.height`、当前 `window.innerHeight` 与
 * `baselineInnerHeight - nativeImeBottom` 三者的最小值：
 * - `adjustResize` 已把 WebView 压到键盘上方时，`innerHeight` 与 `visualViewport.height` 已等于键盘顶可用高，
 *   `min` 直接命中该高度，绝不再扣一次键盘高（兼容部分 ROM 已压缩窗口仍上报完整 `ime().bottom` 的口径）；
 * - Edge-to-Edge 未压缩 WebView 时 `innerHeight` 不变，`baselineInnerHeight - nativeImeBottom` 精确给出键盘顶高度；
 * - 三者均在开键盘时单调不增、关键盘时单调不减，`min` 同样单调，天然无回跳且无 48px 阈值悬崖。
 */
export function resolveEffectiveKeyboardInset({
  windowInnerHeight,
  viewportHeight,
  viewportOffsetTop = 0,
  nativeImeBottom = 0,
  nativeRootHeight = 0,
  baselineInnerHeight,
}: EffectiveKeyboardInsetInput): EffectiveKeyboardInsetResult {
  const safeVv =
    Number.isFinite(viewportHeight) && viewportHeight > 0
      ? viewportHeight
      : (Number.isFinite(windowInnerHeight) ? Math.max(1, windowInnerHeight) : 1);
  const safeWindowInner =
    Number.isFinite(windowInnerHeight) && windowInnerHeight > 0 ? windowInnerHeight : safeVv;
  const safeNativeIme = Number.isFinite(nativeImeBottom) ? Math.max(0, nativeImeBottom) : 0;

  if (
    (baselineInnerHeight !== undefined && Number.isFinite(baselineInnerHeight) && baselineInnerHeight > 0) ||
    safeNativeIme >= KEYBOARD_THRESHOLD_PX
  ) {
    const base =
      baselineInnerHeight !== undefined && Number.isFinite(baselineInnerHeight) && baselineInnerHeight > 0
        ? baselineInnerHeight
        : Math.max(safeWindowInner, safeVv, Number.isFinite(nativeRootHeight) ? Math.max(0, nativeRootHeight) : 0, 1);
    const unresizedVisible = Math.max(1, base - safeNativeIme);
    const rawHeight = Math.min(safeVv, safeWindowInner, unresizedVisible);
    const appViewportHeight = Math.max(1, Math.round(rawHeight * 10) / 10);
    const nativeExtra = Math.max(0, Math.round((safeVv - appViewportHeight) * 10) / 10);
    const keyboardVisible = safeNativeIme > 0.5 || nativeExtra > 0.05;
    const keyboardInset = nativeExtra;
    return { keyboardInset, keyboardVisible, nativeExtra, appViewportHeight };
  }

  const vvDelta = computeKeyboardInset(windowInnerHeight, viewportHeight, viewportOffsetTop);
  const safeRootHeight = Number.isFinite(nativeRootHeight) ? Math.max(0, Math.round(nativeRootHeight)) : 0;

  let nativeExtra = 0;
  if (safeNativeIme >= KEYBOARD_THRESHOLD_PX) {
    const alreadyResized =
      safeRootHeight > 0 && Number.isFinite(viewportHeight)
        ? Math.max(0, Math.round(safeRootHeight - viewportHeight))
        : 0;
    const remainder = Math.max(0, safeNativeIme - alreadyResized);
    nativeExtra = remainder >= KEYBOARD_THRESHOLD_PX ? remainder : 0;
  }

  const keyboardInset = Math.max(vvDelta, nativeExtra);
  const keyboardVisible = keyboardInset > 0 || safeNativeIme >= KEYBOARD_THRESHOLD_PX;
  const appViewportHeight = Math.max(1, Math.round(safeVv - nativeExtra));
  return { keyboardInset, keyboardVisible, nativeExtra, appViewportHeight };
}

/** 缓出三次方补间：把原生一次性到达的跳变摊平成平滑过渡，首尾精确命中起止值且绝不回冲。 */
export function interpolateImeEase(
  from: number,
  to: number,
  elapsedMs: number,
  durationMs: number,
): number {
  if (durationMs <= 0 || !Number.isFinite(elapsedMs) || elapsedMs >= durationMs) return to;
  if (elapsedMs <= 0) return from;
  const inv = 1 - elapsedMs / durationMs;
  return from + (to - from) * (1 - inv * inv * inv);
}

/** 非逐帧驱动的键盘避让变化补间时长（ms）：随位移长度收敛在 90 至 200ms。 */
export function resolveImeTweenDuration(deltaPx: number): number {
  const delta = Number.isFinite(deltaPx) ? Math.abs(deltaPx) : 0;
  if (delta < 0.05) return 0;
  return Math.min(200, Math.max(90, Math.round(delta * 0.75)));
}

/**
 * 键盘运动期间底部安全区内边距平滑收敛：
 * 随键盘遮挡深度比例从 `safeBottom` 连续过渡到 `0`，收起结束恢复精确 `var(--safe-bottom)`，
 * 避免在 48px 阈值瞬间跳变 `0px ↔ safe-bottom` 造成输入坞上下弹跳或底部留白。
 */
export function resolveEffectiveSafeBottomValue(input: {
  displayedOverlap: number;
  peakOverlap: number;
  keyboardOpen: boolean;
  safeBottomPx: number;
}): string {
  const { displayedOverlap, peakOverlap, keyboardOpen, safeBottomPx } = input;
  if (!keyboardOpen && displayedOverlap <= 0.05) return 'var(--safe-bottom)';
  if (peakOverlap <= 0.05 || safeBottomPx <= 0) return '0px';
  const peak = Math.max(peakOverlap, displayedOverlap, 1);
  const remaining = Math.max(0, Math.min(1, 1 - displayedOverlap / peak));
  const px = Math.round(safeBottomPx * remaining * 100) / 100;
  return `${px}px`;
}

export interface ImeAnimationStepInput {
  imeBottom: number;
  imeTargetBottom: number;
  safeBottom: number;
  windowInnerHeight: number;
  viewportHeight: number;
  baselineInnerHeight: number;
  committedHeight: number;
  peakImePx: number;
  closeLayoutExpanded: boolean;
}

export interface ImeAnimationStepResult {
  direction: ImeGlideDirection;
  glideOffsetPx: number;
  nextHeightPx: number | null;
  shouldNotifyBeforeLayout: boolean;
  nextCloseLayoutExpanded: boolean;
  nextEffectiveSafeBottom: string | null;
  nextKeyboardInset: number | null;
  nextPeakImePx: number;
}

/**
 * 限制瞬时 `visualViewport.offsetTop` 补偿范围，避免根容器被推离屏幕顶边。
 */
export function resolveViewportOffsetTop(
  windowInnerHeight: number,
  viewportHeight: number,
  viewportOffsetTop: number,
  appViewportHeight: number,
): number {
  if (!Number.isFinite(viewportOffsetTop) || viewportOffsetTop <= 0.5) return 0;
  const maxBase = Math.max(
    Number.isFinite(windowInnerHeight) ? windowInnerHeight : 0,
    Number.isFinite(viewportHeight) ? viewportHeight : 0,
  );
  const safeAppHeight = Number.isFinite(appViewportHeight) ? Math.max(0, appViewportHeight) : 0;
  const limit = Math.max(0, maxBase - safeAppHeight);
  return Math.min(Math.round(viewportOffsetTop * 10) / 10, limit);
}

/**
 * 原生 IME 动画逐帧决策器（纯函数）：
 * 全程最多只触发 1 次高度布局变更，其余每一帧只返回纯 GPU `translate3d` 偏移量。
 */
export function resolveImeAnimationStep(input: ImeAnimationStepInput): ImeAnimationStepResult {
  const safeIme = Number.isFinite(input.imeBottom) ? Math.max(0, input.imeBottom) : 0;
  const safeTarget = Number.isFinite(input.imeTargetBottom) ? Math.max(0, input.imeTargetBottom) : 0;
  const safeBottom = Number.isFinite(input.safeBottom) ? Math.max(0, input.safeBottom) : 0;
  const safeWin = Number.isFinite(input.windowInnerHeight) && input.windowInnerHeight > 0
    ? input.windowInnerHeight
    : 1;
  const safeVv = Number.isFinite(input.viewportHeight) && input.viewportHeight > 0
    ? input.viewportHeight
    : safeWin;
  const base = Number.isFinite(input.baselineInnerHeight) && input.baselineInnerHeight > 0
    ? input.baselineInnerHeight
    : Math.max(safeWin, safeVv, 1);
  const peak = Math.max(input.peakImePx, safeIme, safeTarget);
  const closing = safeTarget <= 0.5;

  if (closing) {
    const closeHeight = Math.max(1, Math.round(Math.min(safeVv, safeWin) * 10) / 10);
    const expanded = safeWin >= base - KEYBOARD_THRESHOLD_PX || closeHeight > input.committedHeight + 1;
    if (!input.closeLayoutExpanded && expanded) {
      return {
        direction: 'closing',
        glideOffsetPx: Math.max(0, safeIme - safeBottom),
        nextHeightPx: closeHeight,
        shouldNotifyBeforeLayout: true,
        nextCloseLayoutExpanded: true,
        nextEffectiveSafeBottom: 'var(--safe-bottom)',
        nextKeyboardInset: 0,
        nextPeakImePx: peak,
      };
    }
    if (input.closeLayoutExpanded) {
      return {
        direction: 'closing',
        glideOffsetPx: Math.max(0, safeIme - safeBottom),
        nextHeightPx: null,
        shouldNotifyBeforeLayout: false,
        nextCloseLayoutExpanded: true,
        nextEffectiveSafeBottom: null,
        nextKeyboardInset: null,
        nextPeakImePx: peak,
      };
    }
    // 某些 ROM 在收起动画过程中保持 WebView 压缩：先不滑行，等待窗口真正展开再一次性切回。
    return {
      direction: 'closing',
      glideOffsetPx: 0,
      nextHeightPx: null,
      shouldNotifyBeforeLayout: false,
      nextCloseLayoutExpanded: false,
      nextEffectiveSafeBottom: null,
      nextKeyboardInset: null,
      nextPeakImePx: peak,
    };
  }

  // 打开键盘：若系统 adjustResize 或 visualViewport 已压矮视口，则一次性对齐到压缩高度，后续帧零写入。
  const resized = Math.min(safeWin, safeVv) < base - KEYBOARD_THRESHOLD_PX;
  if (resized) {
    const openHeight = Math.max(1, Math.round(Math.min(safeVv, safeWin) * 10) / 10);
    const changed = Math.abs(openHeight - input.committedHeight) > 0.5;
    return {
      direction: 'opening',
      glideOffsetPx: 0,
      nextHeightPx: changed ? openHeight : null,
      shouldNotifyBeforeLayout: changed,
      nextCloseLayoutExpanded: false,
      nextEffectiveSafeBottom: '0px',
      nextKeyboardInset: 0,
      nextPeakImePx: peak,
    };
  }

  // 纯 Edge-to-Edge 未压缩 WebView：保持全高，只驱动 GPU translate3d 上滑，onEnd 时一次性落位。
  return {
    direction: 'opening',
    glideOffsetPx: Math.max(0, safeIme - safeBottom),
    nextHeightPx: null,
    shouldNotifyBeforeLayout: false,
    nextCloseLayoutExpanded: false,
    nextEffectiveSafeBottom: '0px',
    nextKeyboardInset: 0,
    nextPeakImePx: peak,
  };
}

/** 判定键盘事件是否仍处于中文/日文 IME 组合输入态。 */
export function isImeComposingKey(event: {
  isComposing?: boolean;
  keyCode?: number;
  nativeEvent?: { isComposing?: boolean };
}): boolean {
  return (
    event.isComposing === true ||
    event.nativeEvent?.isComposing === true ||
    event.keyCode === 229
  );
}

export interface ViewportInsetsState {
  /** 当前额外需要的软键盘避让高度（px）；收起或由原生 adjustResize 完全承载时为 0。 */
  keyboardInset: number;
  /** 软键盘当前是否处于弹起状态（即使由 adjustResize 承担高度也为 true）。 */
  keyboardVisible: boolean;
  /** 是否正处于中文等 IME 组词阶段。 */
  imeComposing: boolean;
  /** 左侧系统返回手势区宽度（px）。 */
  gestureLeft: number;
  /** 系统导航模式。 */
  navMode: 'gesture' | 'buttons' | 'unknown';
}

function applyStaticNativeInsetVars(
  payload: NativeInsetsPayload,
  setVar: (name: string, value: string) => void,
): void {
  setVar('--native-safe-top', `${Math.max(0, Math.round(payload.safeTop))}px`);
  setVar('--native-safe-right', `${Math.max(0, Math.round(payload.safeRight))}px`);
  setVar('--native-safe-bottom', `${Math.max(0, Math.round(payload.safeBottom))}px`);
  setVar('--native-safe-left', `${Math.max(0, Math.round(payload.safeLeft))}px`);
  setVar('--native-gesture-left', `${Math.max(0, Math.round(payload.gestureLeft))}px`);
  setVar('--native-gesture-right', `${Math.max(0, Math.round(payload.gestureRight))}px`);
  const rawCorner = payload.cornerRadius;
  const cornerPx =
    typeof rawCorner === 'number' && Number.isFinite(rawCorner) && rawCorner > 0
      ? Math.max(16, Math.min(56, Math.round(rawCorner)))
      : 28;
  setVar('--device-corner-radius', `${cornerPx}px`);
}

/**
 * 订阅 `visualViewport` 尺寸变化、原生 WindowInsets 与 IME 组词事件、页面前后台可见态。
 *
 * 原生 IME 动画期间绝不逐帧修改 `#root` 高度，全程至多一次高度变更配合纯 GPU `translate3d` 滑行。
 */
export function useViewportInsets(): ViewportInsetsState {
  const [keyboardInset, setKeyboardInset] = useState(0);
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const [imeComposing, setImeComposing] = useState(false);
  const [gestureLeft, setGestureLeft] = useState(0);
  const [navMode, setNavMode] = useState<'gesture' | 'buttons' | 'unknown'>('unknown');

  useEffect(() => {
    let latestNative: NativeInsetsPayload | null = null;
    let hasNativeFrame = false;
    let baselineInnerHeight = Math.max(1, window.innerHeight);
    let committedHeight = Math.max(1, window.innerHeight);
    let peakImePx = 0;
    let closeLayoutExpanded = false;
    let lastCommittedKeyboardVisible: boolean | null = null;
    let lastCommittedKeyboardInset: number | null = null;
    let baselineCalTimer: ReturnType<typeof setTimeout> | null = null;
    let scrollResetRaf: number | null = null;
    const style = document.documentElement.style;
    const writtenVars = new Map<string, string>();

    const setVar = (name: string, value: string): void => {
      if (writtenVars.get(name) === value) return;
      writtenVars.set(name, value);
      style.setProperty(name, value);
    };

    const cancelScrollResetRaf = (): void => {
      if (scrollResetRaf !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(scrollResetRaf);
        scrollResetRaf = null;
      }
    };

    const resetRootScroll = (): void => {
      const docEl = document.documentElement;
      const body = document.body;
      if (docEl.scrollTop !== 0) docEl.scrollTop = 0;
      if (docEl.scrollLeft !== 0) docEl.scrollLeft = 0;
      if (body && body.scrollTop !== 0) body.scrollTop = 0;
      if (body && body.scrollLeft !== 0) body.scrollLeft = 0;
      const vv = window.visualViewport;
      if (
        window.scrollY !== 0 ||
        window.scrollX !== 0 ||
        (vv !== undefined && vv !== null && (Math.abs(vv.offsetTop) > 0.5 || Math.abs(vv.offsetLeft) > 0.5))
      ) {
        window.scrollTo(0, 0);
      }
      const nextVv = window.visualViewport;
      const offset = resolveViewportOffsetTop(
        window.innerHeight,
        nextVv?.height ?? window.innerHeight,
        nextVv?.offsetTop ?? 0,
        committedHeight,
      );
      setVar('--app-viewport-offset-top', `${offset}px`);
      if (offset > 0.5 && scrollResetRaf === null && typeof requestAnimationFrame === 'function') {
        scrollResetRaf = requestAnimationFrame(() => {
          scrollResetRaf = null;
          resetRootScroll();
        });
      }
    };

    const cancelBaselineCalibration = (): void => {
      if (baselineCalTimer !== null) {
        clearTimeout(baselineCalTimer);
        baselineCalTimer = null;
      }
    };

    const scheduleBaselineCalibration = (): void => {
      cancelBaselineCalibration();
      baselineCalTimer = setTimeout(() => {
        baselineCalTimer = null;
        if ((latestNative?.imeBottom ?? 0) <= 0.5 && latestNative?.imeAnimating !== true) {
          baselineInnerHeight = Math.max(1, window.innerHeight);
        }
      }, 150);
    };

    const commitKeyboardFlags = (visible: boolean, inset: number): void => {
      const koValue = visible ? 'true' : 'false';
      if (document.documentElement.dataset.keyboardOpen !== koValue) {
        document.documentElement.dataset.keyboardOpen = koValue;
      }
      if (visible !== lastCommittedKeyboardVisible) {
        lastCommittedKeyboardVisible = visible;
        setKeyboardVisible(visible);
      }
      if (inset !== lastCommittedKeyboardInset) {
        lastCommittedKeyboardInset = inset;
        setKeyboardInset(inset);
      }
    };

    const commitSettledFrame = (imeOverride?: number): void => {
      const vv = window.visualViewport;
      const viewportHeight = vv !== undefined && vv !== null ? vv.height : window.innerHeight;
      const offsetTop = vv !== undefined && vv !== null ? vv.offsetTop : 0;
      const imeValue = imeOverride ?? latestNative?.imeBottom ?? 0;
      const resolved = resolveEffectiveKeyboardInset({
        windowInnerHeight: window.innerHeight,
        viewportHeight,
        viewportOffsetTop: offsetTop,
        nativeImeBottom: imeValue,
        nativeRootHeight: latestNative?.rootHeight ?? 0,
        baselineInnerHeight,
      });

      publishImeGlide({ active: false, direction: 'idle', offsetPx: 0, peakPx: 0 });
      closeLayoutExpanded = false;

      if (Math.abs(resolved.appViewportHeight - committedHeight) > 0.5) {
        notifyImeBeforeLayout();
      }
      committedHeight = resolved.appViewportHeight;
      setVar('--keyboard-inset', `${resolved.keyboardInset}px`);
      setVar(
        '--effective-safe-bottom',
        resolved.keyboardVisible ? '0px' : 'var(--safe-bottom)',
      );
      setVar('--app-viewport-height', `${resolved.appViewportHeight}px`);
      if (latestNative !== null) {
        setVar('--native-ime-bottom', `${Math.max(0, Math.round(imeValue * 10) / 10)}px`);
      }
      commitKeyboardFlags(resolved.keyboardVisible, resolved.keyboardInset);

      if (!resolved.keyboardVisible && imeValue <= 0.5) {
        peakImePx = 0;
        scheduleBaselineCalibration();
      }
      resetRootScroll();
    };

    const runAnimatingStep = (payload: NativeInsetsPayload): void => {
      const vv = window.visualViewport;
      const viewportHeight = vv !== undefined && vv !== null ? vv.height : window.innerHeight;
      const step = resolveImeAnimationStep({
        imeBottom: payload.imeBottom,
        imeTargetBottom: payload.imeTargetBottom ?? 0,
        safeBottom: payload.safeBottom,
        windowInnerHeight: window.innerHeight,
        viewportHeight,
        baselineInnerHeight,
        committedHeight,
        peakImePx,
        closeLayoutExpanded,
      });
      peakImePx = step.nextPeakImePx;
      closeLayoutExpanded = step.nextCloseLayoutExpanded;

      if (step.shouldNotifyBeforeLayout) {
        notifyImeBeforeLayout();
      }
      if (step.nextHeightPx !== null) {
        committedHeight = step.nextHeightPx;
        setVar('--app-viewport-height', `${step.nextHeightPx}px`);
      }
      if (step.nextEffectiveSafeBottom !== null) {
        setVar('--effective-safe-bottom', step.nextEffectiveSafeBottom);
      }
      if (step.nextKeyboardInset !== null) {
        setVar('--keyboard-inset', `${step.nextKeyboardInset}px`);
      }

      publishImeGlide({
        active: true,
        direction: step.direction,
        offsetPx: step.glideOffsetPx,
        peakPx: peakImePx,
      });
      resetRootScroll();
    };

    const updateInset = (): void => {
      baselineInnerHeight = Math.max(baselineInnerHeight, window.innerHeight);
      if (latestNative?.imeAnimating === true) {
        runAnimatingStep(latestNative);
        return;
      }
      if ((latestNative?.imeBottom ?? 0) <= 0.5) {
        scheduleBaselineCalibration();
      }
      commitSettledFrame();
    };

    const applyNativePayload = (payload: NativeInsetsPayload): void => {
      latestNative = payload;
      applyStaticNativeInsetVars(payload, setVar);
      setGestureLeft(Math.max(0, Math.round(payload.gestureLeft)));
      setNavMode(payload.navMode);

      const firstNative = !hasNativeFrame;
      const nextIme = Number.isFinite(payload.imeBottom) ? Math.max(0, payload.imeBottom) : 0;
      if (nextIme > 0.5) {
        cancelBaselineCalibration();
        baselineInnerHeight = Math.max(baselineInnerHeight, window.innerHeight);
        if (firstNative) {
          const screenCssHeight = window.screen
            ? window.screen.height / Math.max(1, window.devicePixelRatio || 1)
            : window.innerHeight;
          baselineInnerHeight = Math.max(window.innerHeight, screenCssHeight, 1);
        }
      } else if (firstNative) {
        baselineInnerHeight = Math.max(1, window.innerHeight);
      }
      hasNativeFrame = true;

      if (!firstNative && payload.imeAnimating === true) {
        runAnimatingStep(payload);
        return;
      }

      commitSettledFrame(nextIme);
    };

    const onViewportScroll = (): void => {
      resetRootScroll();
      updateInset();
    };

    const onFocusIn = (event: FocusEvent): void => {
      const target = event.target;
      if (
        !(target instanceof HTMLElement) ||
        (target.tagName !== 'INPUT' && target.tagName !== 'TEXTAREA' && !target.isContentEditable)
      ) {
        return;
      }
      resetRootScroll();
      if (scrollResetRaf === null && typeof requestAnimationFrame === 'function') {
        scrollResetRaf = requestAnimationFrame(() => {
          scrollResetRaf = null;
          resetRootScroll();
        });
      }
    };

    const onCompStart = (): void => setImeComposing(true);
    const onCompEnd = (): void => setImeComposing(false);
    const onFocusOutResetComp = (): void => setImeComposing(false);
    const releaseMicOnBackground = (): void => {
      void invoke('mobile_set_foreground', { foreground: false }).catch(() => {});
      void invoke('voice_cancel', { reason: 'client_close' }).catch(() => {});
    };
    const onVisibility = (): void => {
      const foreground = !document.hidden;
      void invoke('mobile_set_foreground', { foreground }).catch(() => {
        /* 预览环境无宿主页签状态时忽略 */
      });
      if (!foreground) {
        setImeComposing(false);
        void invoke('voice_cancel', { reason: 'client_close' }).catch(() => {});
      } else {
        void fetchDeviceCapabilities();
      }
    };

    updateInset();
    onVisibility();
    void fetchDeviceCapabilities();

    const vv = window.visualViewport;
    const prevVvScroll = vv ? vv.onscroll : null;
    if (vv) {
      vv.onscroll = (event: Event) => {
        onViewportScroll();
        if (typeof prevVvScroll === 'function') {
          prevVvScroll.call(vv, event);
        }
      };
    }

    const offNativeInsets = registerNativeInsetsHandler((payload) => {
      applyNativePayload(payload);
    });

    vv?.addEventListener('resize', updateInset);
    window.addEventListener('resize', updateInset);
    window.addEventListener('pagehide', releaseMicOnBackground);
    document.addEventListener('compositionstart', onCompStart);
    document.addEventListener('compositionend', onCompEnd);
    document.addEventListener('compositioncancel', onCompEnd);
    document.addEventListener('focusin', onFocusIn, true);
    document.addEventListener('blur', onFocusOutResetComp, true);
    document.addEventListener('visibilitychange', onVisibility);
    const offBackground = registerBackgroundHandler(releaseMicOnBackground);

    return () => {
      publishImeGlide({ active: false, direction: 'idle', offsetPx: 0, peakPx: 0 });
      cancelBaselineCalibration();
      cancelScrollResetRaf();
      if (vv) {
        vv.onscroll = prevVvScroll;
      }
      vv?.removeEventListener('resize', updateInset);
      window.removeEventListener('resize', updateInset);
      window.removeEventListener('pagehide', releaseMicOnBackground);
      document.removeEventListener('compositionstart', onCompStart);
      document.removeEventListener('compositionend', onCompEnd);
      document.removeEventListener('compositioncancel', onCompEnd);
      document.removeEventListener('focusin', onFocusIn, true);
      document.removeEventListener('blur', onFocusOutResetComp, true);
      document.removeEventListener('visibilitychange', onVisibility);
      offBackground();
      offNativeInsets();
      const style = document.documentElement.style;
      style.removeProperty('--keyboard-inset');
      style.removeProperty('--effective-safe-bottom');
      style.removeProperty('--app-viewport-height');
      style.removeProperty('--app-viewport-offset-top');
      delete document.documentElement.dataset.keyboardOpen;
    };
  }, []);

  return { keyboardInset, keyboardVisible, imeComposing, gestureLeft, navMode };
}
