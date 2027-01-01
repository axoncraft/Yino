import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { applyTheme } from '@yino/ui-core/theme';
import type { ThemeId } from '@yino/ui-core/types';
import {
  BellIcon,
  CompanionOrbIcon,
  LogOutIcon,
  RefreshIcon,
  SettingsIcon,
  SidebarIcon,
  YinoLogo,
} from '@yino/ui-core/icons';
import { StateDot } from '@yino/ui-core/components/ui/surfaces';

interface TrayMenuState {
  version: string;
  theme: ThemeId;
  mainVisible: boolean;
  islandSupported: boolean;
  islandEnabled: boolean;
  dndActive: boolean;
  dndRemainingMin: number | null;
  updateAvailable: boolean;
  updateVersion: string | null;
}

const DEFAULT_STATE: TrayMenuState = {
  version: '',
  theme: 'paper',
  mainVisible: true,
  islandSupported: true,
  islandEnabled: true,
  dndActive: false,
  dndRemainingMin: null,
  updateAvailable: false,
  updateVersion: null,
};

const TogglePill: React.FC<{ checked: boolean }> = ({ checked }) => (
  <span
    aria-hidden="true"
    className={`relative inline-flex h-[18px] w-[32px] shrink-0 items-center rounded-full p-[2px] transition-colors duration-150 ${
      checked ? 'bg-primary' : 'bg-surface-sunken hairline border-border'
    }`}
  >
    <span
      className={`h-[14px] w-[14px] rounded-full bg-surface shadow-lift transition-transform duration-150 ${
        checked ? 'translate-x-[14px]' : 'translate-x-0'
      }`}
    />
  </span>
);

export const TrayMenuApp: React.FC = () => {
  const [state, setState] = useState<TrayMenuState>(DEFAULT_STATE);
  const cardRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let disposed = false;
    void invoke<TrayMenuState>('tray_menu_get_state')
      .then((next) => {
        if (disposed) return;
        setState(next);
        applyTheme(next.theme);
      })
      .catch(() => undefined);

    const unlistenState = listen<TrayMenuState>('yino://tray-menu-state', (event) => {
      if (disposed) return;
      setState(event.payload);
      applyTheme(event.payload.theme);
    });
    const unlistenTheme = listen<ThemeId>('yino://theme-changed', (event) => {
      if (disposed) return;
      applyTheme(event.payload);
    });
    const unlistenSysTheme = listen<ThemeId>('yino://system-theme-changed', (event) => {
      if (disposed) return;
      applyTheme(event.payload);
    });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        void invoke('tray_menu_hide').catch(() => undefined);
      }
    };
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      disposed = true;
      document.removeEventListener('keydown', handleKeyDown);
      void unlistenState.then((fn) => fn());
      void unlistenTheme.then((fn) => fn());
      void unlistenSysTheme.then((fn) => fn());
    };
  }, []);

  useLayoutEffect(() => {
    const el = cardRef.current;
    if (el === null) return;
    const report = () => {
      const h = Math.ceil(el.offsetHeight);
      if (h > 0) {
        void invoke('tray_menu_notify_ready', { contentHeight: h }).catch(() => undefined);
      }
    };
    report();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(report);
    observer.observe(el);
    return () => observer.disconnect();
  }, [state.islandSupported, state.updateAvailable, state.dndActive]);

  const runAction = (action: string) => {
    void invoke<TrayMenuState>('tray_menu_action', { action })
      .then((next) => {
        setState(next);
        applyTheme(next.theme);
      })
      .catch(() => undefined);
  };

  return (
    <div className="p-3 w-full">
      <div
        ref={cardRef}
        role="menu"
        aria-label="Yino 托盘菜单"
        className="island-panel-in w-full rounded-[14px] bg-island-surface hairline border-island-border shadow-island overflow-hidden select-none"
      >
        <div className="flex items-center gap-2.5 bg-surface-sunken/50 border-b border-border-hairline px-3 py-2.5">
          <span className="inline-flex shrink-0 items-center justify-center rounded-[8px] bg-surface hairline border-border-hairline p-1 shadow-lift">
            <YinoLogo size={18} aria-hidden="true" />
          </span>
          <div className="flex-1 min-w-0">
            <div className="flex items-baseline gap-1.5">
              <span className="text-row font-semibold text-text-primary leading-4">Yino</span>
              {state.version && (
                <span className="font-mono text-2xs text-text-tertiary">v{state.version.replace(/^v+/i, '')}</span>
              )}
            </div>
          </div>
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-surface hairline border-border-hairline px-2 py-0.5 text-2xs font-medium text-text-secondary">
            <StateDot state={state.dndActive ? 'warning' : 'done'} />
            {state.dndActive ? '勿扰中' : '运行中'}
          </span>
        </div>

        <div className="p-1.5 space-y-0.5">
          <button
            type="button"
            role="menuitem"
            onClick={() => runAction('show_main')}
            className="w-full h-8 px-2.5 rounded-[8px] flex items-center gap-2 text-left text-row text-text-primary hover:bg-hover transition-colors duration-100 cursor-pointer"
          >
            <SidebarIcon size={14} className="shrink-0 text-text-secondary" />
            <span className="flex-1 truncate">
              {state.mainVisible ? '切换到主界面' : '显示主界面'}
            </span>
            <span className="shrink-0 font-mono text-2xs text-text-tertiary">Ctrl+Alt+Space</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => runAction('open_settings')}
            className="w-full h-8 px-2.5 rounded-[8px] flex items-center gap-2 text-left text-row text-text-primary hover:bg-hover transition-colors duration-100 cursor-pointer"
          >
            <SettingsIcon size={14} className="shrink-0 text-text-secondary" />
            <span className="flex-1 truncate">偏好设置</span>
          </button>
        </div>

        {state.islandSupported && (
          <div className="p-1.5 space-y-0.5 border-t border-border-hairline">
            <button
              type="button"
              role="menuitemcheckbox"
              aria-checked={state.islandEnabled}
              onClick={() => runAction('toggle_island')}
              className="w-full h-8 px-2.5 rounded-[8px] flex items-center gap-2 text-left text-row text-text-primary hover:bg-hover transition-colors duration-100 cursor-pointer"
            >
              <CompanionOrbIcon size={14} className="shrink-0 text-text-secondary" />
              <span className="flex-1 truncate">桌面悬浮球</span>
              <TogglePill checked={state.islandEnabled} />
            </button>
            <button
              type="button"
              role="menuitemcheckbox"
              aria-checked={state.dndActive}
              onClick={() => runAction('toggle_dnd')}
              className="w-full h-8 px-2.5 rounded-[8px] flex items-center gap-2 text-left text-row text-text-primary hover:bg-hover transition-colors duration-100 cursor-pointer"
            >
              <BellIcon size={14} className="shrink-0 text-text-secondary" />
              <span className="flex-1 truncate">临时勿扰</span>
              <span className="shrink-0 text-2xs text-text-tertiary tabular-nums">
                {state.dndActive && state.dndRemainingMin !== null
                  ? `剩 ${state.dndRemainingMin}m`
                  : '1 小时'}
              </span>
              <TogglePill checked={state.dndActive} />
            </button>
          </div>
        )}

        <div className="p-1.5 space-y-0.5 border-t border-border-hairline">
          <button
            type="button"
            role="menuitem"
            onClick={() => runAction('check_update')}
            className="w-full h-8 px-2.5 rounded-[8px] flex items-center gap-2 text-left text-row text-text-primary hover:bg-hover transition-colors duration-100 cursor-pointer"
          >
            <RefreshIcon size={14} className="shrink-0 text-text-secondary" />
            <span className="flex-1 truncate">检查更新</span>
            {state.updateAvailable && state.updateVersion !== null && (
              <span className="shrink-0 rounded-full bg-focus-soft px-1.5 py-0.5 font-mono text-2xs font-medium text-text-link">
                v{state.updateVersion.replace(/^v+/i, '')}
              </span>
            )}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => runAction('quit')}
            className="w-full h-8 px-2.5 rounded-[8px] flex items-center gap-2 text-left text-row text-danger hover:bg-danger-soft transition-colors duration-100 cursor-pointer"
          >
            <LogOutIcon size={14} className="shrink-0 text-danger" />
            <span className="flex-1 truncate">退出 Yino</span>
          </button>
        </div>
      </div>
    </div>
  );
};
