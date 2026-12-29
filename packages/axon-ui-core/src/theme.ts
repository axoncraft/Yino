import type { ThemeId } from './types';
import { desktopPreferences } from './ipc';

/*
 * 界面主题。
 *
 * 属性挂在 documentElement 上：纸白（paper）清空 data-theme，黑曜石（obsidian）挂
 * data-theme="obsidian"；偏好值 system（跟随系统）不引入第三套调色板，运行期按操作系统
 * 深浅色实时解析为 paper 或 obsidian。
 *
 * 磁盘是事实源，localStorage 只是首帧缓存。
 */

/** 实际渲染到 DOM 的两套调色板标识。 */
export type ResolvedTheme = 'paper' | 'obsidian';

/** 缓存键：与 index.html 的内联脚本共用。 */
const STORAGE_KEY = 'axon.theme';

/** 主题偏好候选列表：设置页与命令面板共用这一份。 */
export const THEME_CHOICES: readonly { id: ThemeId; label: string }[] = [
  { id: 'paper', label: '纸白' },
  { id: 'obsidian', label: '黑曜石' },
  { id: 'system', label: '跟随系统' },
];

/** 主题变更订阅者（接收实际解析后的 paper / obsidian）。 */
const listeners = new Set<(theme: ResolvedTheme) => void>();

let transitionLockToken = 0;
let systemWatcherInstalled = false;

function lockThemeTransitions(): void {
  const root = document.documentElement;
  const token = (transitionLockToken += 1);
  root.classList.add('disable-transitions');
  const release = (): void => {
    if (token !== transitionLockToken) return;
    root.classList.remove('disable-transitions');
  };
  window.requestAnimationFrame(() => {
    window.requestAnimationFrame(release);
  });
}

/** 归一化外部主题偏好值。 */
export function normalizeThemeId(raw: unknown): ThemeId {
  if (raw === 'obsidian' || raw === 'system') return raw;
  return 'paper';
}

/** 判定当前操作系统是否偏好深色模式。 */
export function systemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

/** 将主题偏好解析为实际调色板标识。 */
export function resolveTheme(theme: ThemeId): ResolvedTheme {
  if (theme === 'obsidian') return 'obsidian';
  if (theme === 'system') return systemPrefersDark() ? 'obsidian' : 'paper';
  return 'paper';
}

/** 当前保存的主题偏好（paper / obsidian / system）。 */
export function currentThemePreference(): ThemeId {
  const attr = document.documentElement.dataset.themePreference;
  if (attr === 'paper' || attr === 'obsidian' || attr === 'system') return attr;
  return cachedTheme() ?? normalizeThemeId(document.documentElement.dataset.theme);
}

/** 当前实际生效的调色板标识（paper / obsidian）。 */
export function currentTheme(): ResolvedTheme {
  return document.documentElement.dataset.theme === 'obsidian' ? 'obsidian' : 'paper';
}

/** 订阅主题变更，返回取消订阅。 */
export function onThemeChange(listener: (theme: ResolvedTheme) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function applyResolvedPalette(resolved: ResolvedTheme): void {
  const root = document.documentElement;
  const nextColorScheme = resolved === 'obsidian' ? 'dark' : 'light';
  if (currentTheme() === resolved && root.style.colorScheme === nextColorScheme) {
    return;
  }
  lockThemeTransitions();
  if (resolved === 'obsidian') {
    root.dataset.theme = resolved;
  } else {
    delete root.dataset.theme;
  }
  root.style.colorScheme = nextColorScheme;
  // 同步冲刷一次样式计算，确保新颜色在 transition: none 锁生效期内一次落定。
  if (typeof window.getComputedStyle === 'function') {
    void window.getComputedStyle(root).color;
  }
  listeners.forEach((listener) => listener(resolved));
}

function installSystemThemeWatcher(): void {
  if (systemWatcherInstalled || typeof window === 'undefined') return;
  systemWatcherInstalled = true;

  if (typeof window.matchMedia === 'function') {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = () => {
      if (currentThemePreference() !== 'system') return;
      const resolved: ResolvedTheme = media.matches ? 'obsidian' : 'paper';
      applyResolvedPalette(resolved);
    };
    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', handleChange);
    }
  }

  if ('__TAURI_INTERNALS__' in window) {
    void import('@tauri-apps/api/event')
      .then(({ listen }) =>
        listen<string>('axon://system-theme-changed', (event) => {
          if (currentThemePreference() !== 'system') return;
          const resolved: ResolvedTheme = event.payload === 'obsidian' ? 'obsidian' : 'paper';
          applyResolvedPalette(resolved);
        }),
      )
      .catch(() => undefined);
  }
}

/** 把主题偏好落到根元素，并回写首帧缓存。 */
export function applyTheme(theme: ThemeId): void {
  installSystemThemeWatcher();
  const normalized = normalizeThemeId(theme);
  const resolved = resolveTheme(normalized);
  const prevPref = document.documentElement.dataset.themePreference;
  if (prevPref !== normalized) {
    document.documentElement.dataset.themePreference = normalized;
    try {
      window.localStorage.setItem(STORAGE_KEY, normalized);
    } catch {
      // 缓存不可用时只影响下次首帧，当前主题照常。
    }
  }
  applyResolvedPalette(resolved);
}

/** 读首帧缓存；没有或取值不认识时返回 null。 */
export function cachedTheme(): ThemeId | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw === 'obsidian' || raw === 'paper' || raw === 'system' ? raw : null;
  } catch {
    return null;
  }
}

/** 启动后与磁盘校正一次。 */
export async function syncThemeFromBackend(): Promise<ThemeId> {
  installSystemThemeWatcher();
  try {
    const preferences = await desktopPreferences();
    const theme = normalizeThemeId(preferences.theme);
    const resolved = resolveTheme(theme);
    if (cachedTheme() !== theme || currentThemePreference() !== theme || currentTheme() !== resolved) {
      applyTheme(theme);
    }
    return theme;
  } catch {
    return cachedTheme() ?? 'paper';
  }
}
