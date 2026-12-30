import React from 'react';
import ReactDOM from 'react-dom/client';
import { createTauriHostBridge, registerHostBridge } from '@yino/ui-core/hostBridge';
import { installUiBackRegistrar } from '@yino/ui-core/components/ui/backRegistry';
import { syncThemeFromBackend } from '@yino/ui-core/theme';
import { registerBackHandler } from './layout/nativeBridge';
import { App } from './App';
import './tokens.css';

const mobileBridge = createTauriHostBridge('app');
if (mobileBridge !== null) {
  registerHostBridge(mobileBridge);
}
installUiBackRegistrar(registerBackHandler);

void syncThemeFromBackend();

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
