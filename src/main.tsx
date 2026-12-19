import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import DiscardDialog from './components/DiscardDialog';
import Toast from './components/Toast';
import './styles.css';
import { captureInstallPrompt } from './lib/install';
import { initSW } from './lib/sw';
import { startLayoutWatch } from './lib/devLayout';

// Prevent the browser's mini-infobar; we show our own card after the first verdict.
captureInstallPrompt();
// registerType 'prompt': updates wait for the user to tap Reload.
initSW();
// Dev-only: logs elements wider than the viewport.
startLayoutWatch();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
    <DiscardDialog />
    <Toast />
  </StrictMode>,
);
