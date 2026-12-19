import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';
import { captureInstallPrompt } from './lib/install';
import { initSW } from './lib/sw';

// Prevent the browser's mini-infobar; we show our own card after the first verdict.
captureInstallPrompt();
// registerType 'prompt': updates wait for the user to tap Reload.
initSW();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
