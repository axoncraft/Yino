import React from 'react';
import ReactDOM from 'react-dom/client';
import { createTauriHostBridge, registerHostBridge } from '@axon/ui-core/hostBridge';
import { installUiBackRegistrar } from '@axon/ui-core/components/ui/backRegistry';
import { syncThemeFromBackend } from '@axon/ui-core/theme';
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
