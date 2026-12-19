import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import DiscardDialog from './components/DiscardDialog';
import Toast from './components/Toast';
import './styles.css';
import { captureInstallPrompt } from './lib/install';
import { initSW } from './lib/sw';
import { startLayoutWatch } from './lib/devLayout';

// /admin is its own lazy bundle: normal users never download it.
const AdminApp = lazy(() => import('./admin/AdminApp'));

// Prevent the browser's mini-infobar; we show our own card after the first verdict.
captureInstallPrompt();
// registerType 'prompt': updates wait for the user to tap Reload.
initSW();
// Dev-only: logs elements wider than the viewport.
startLayoutWatch();

const isAdmin = window.location.pathname === '/admin';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {isAdmin ? (
      <Suspense fallback={<div className="start-loader"><img src="/brand/lockup-960.png" alt="Healthiyo" width={200} /></div>}>
        <AdminApp />
      </Suspense>
    ) : (
      <>
        <App />
        <DiscardDialog />
        <Toast />
      </>
    )}
  </StrictMode>,
);
