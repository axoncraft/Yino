/*
 * 双端品牌开场动画策略（纯函数，无副作用，便于单测）。
 *
 * - 完整慢韵档（full）：桌面 1.85s、移动去重后 2.25s（仅首次安装、版本更新或距上次超过 4 小时）。
 * - 短时重开档（quick）：桌面 1.05s、移动 1.35s。
 * - 减弱动效（reduced）：静默直显后立即退出。
 * - 跳过（none）：热唤醒、深链、系统分享或窗口初始隐藏时直接 0ms 跳过。
 */

export type BrandSplashMode = 'full' | 'quick' | 'reduced' | 'none';
export type BrandSplashVariant = 'desktop' | 'mobile';

export const SPLASH_COOLDOWN_MS = 4 * 60 * 60 * 1000;
export const SPLASH_MAX_HOLD_MS = 2800;
export const SPLASH_SKIP_EXIT_MS = 120;
export const SPLASH_LAST_FULL_AT_KEY = 'yino.splash.lastFullAt';
export const SPLASH_LAST_VERSION_KEY = 'yino.splash.lastVersion';

export interface DesktopSplashTiming {
  total: number;
  exit: number;
  armDelay: number;
  armDur: number;
  dotDelay: number;
  dotDur: number;
  ripDelay: number;
  ripDur: number;
  wordDelay: number;
  wordDur: number;
  lineDelay: number;
  lineDur: number;
  sloganDelay: number;
  sloganDur: number;
}

export interface MobileSplashTiming {
  total: number;
  exit: number;
  barDelay: number;
  barStep: number;
  barDur: number;
  orbDelay: number;
  orbDur: number;
  haloDelay: number;
  haloGap: number;
  haloDur: number;
  nodDelay: number;
  nodDur: number;
  wordDelay: number;
  sloganDelay: number;
  textDur: number;
}

export const DESKTOP_SPLASH_TIMING: Record<'full' | 'quick', DesktopSplashTiming> = {
  full: {
    total: 1850,
    exit: 320,
    armDelay: 180,
    armDur: 520,
    dotDelay: 520,
    dotDur: 380,
    ripDelay: 580,
    ripDur: 640,
    wordDelay: 720,
    wordDur: 360,
    lineDelay: 780,
    lineDur: 340,
    sloganDelay: 860,
    sloganDur: 320,
  },
  quick: {
    total: 1050,
    exit: 200,
    armDelay: 70,
    armDur: 300,
    dotDelay: 270,
    dotDur: 240,
    ripDelay: 320,
    ripDur: 360,
    wordDelay: 420,
    wordDur: 240,
    lineDelay: 460,
    lineDur: 240,
    sloganDelay: 520,
    sloganDur: 220,
  },
};

export const MOBILE_SPLASH_TIMING: Record<'full' | 'quick', MobileSplashTiming> = {
  full: {
    total: 2250,
    exit: 340,
    barDelay: 50,
    barStep: 110,
    barDur: 760,
    orbDelay: 520,
    orbDur: 720,
    haloDelay: 620,
    haloGap: 280,
    haloDur: 1180,
    nodDelay: 780,
    nodDur: 820,
    wordDelay: 1020,
    sloganDelay: 1180,
    textDur: 480,
  },
  quick: {
    total: 1350,
    exit: 220,
    barDelay: 30,
    barStep: 70,
    barDur: 420,
    orbDelay: 300,
    orbDur: 380,
    haloDelay: 360,
    haloGap: 160,
    haloDur: 680,
    nodDelay: 460,
    nodDur: 440,
    wordDelay: 620,
    sloganDelay: 720,
    textDur: 280,
  },
};

export interface ResolveBrandSplashInput {
  nowMs: number;
  lastFullAtMs: number | null;
  lastVersion: string | null;
  currentVersion?: string | null;
  reducedMotion?: boolean;
  skip?: boolean;
}

/** 判定本次启动应采用的开场动画档位。 */
export function resolveBrandSplashMode(input: ResolveBrandSplashInput): BrandSplashMode {
  if (input.skip === true) return 'none';
  if (input.reducedMotion === true) return 'reduced';
  const currentVersion = (input.currentVersion ?? '').trim();
  if (currentVersion.length > 0 && input.lastVersion !== currentVersion) {
    return 'full';
  }
  if (input.lastFullAtMs === null || !Number.isFinite(input.lastFullAtMs)) {
    return 'full';
  }
  if (input.nowMs - input.lastFullAtMs >= SPLASH_COOLDOWN_MS) {
    return 'full';
  }
  return 'quick';
}

export function readSplashMemory(): { lastFullAtMs: number | null; lastVersion: string | null } {
  try {
    const rawAt = window.localStorage.getItem(SPLASH_LAST_FULL_AT_KEY);
    const parsed = rawAt === null ? Number.NaN : Number(rawAt);
    const lastFullAtMs = Number.isFinite(parsed) && parsed > 0 ? parsed : null;
    const lastVersion = window.localStorage.getItem(SPLASH_LAST_VERSION_KEY);
    return { lastFullAtMs, lastVersion };
  } catch {
    return { lastFullAtMs: null, lastVersion: null };
  }
}

export function recordFullSplashShown(nowMs: number, currentVersion?: string | null): void {
  try {
    window.localStorage.setItem(SPLASH_LAST_FULL_AT_KEY, String(Math.round(nowMs)));
    const ver = (currentVersion ?? '').trim();
    if (ver.length > 0) {
      window.localStorage.setItem(SPLASH_LAST_VERSION_KEY, ver);
    }
  } catch {
    // 隐私模式或存储不可用时静默忽略。
  }
}
