import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { currentToast, dismissToast, subscribeToast, type ToastState } from '../lib/toast';

/** App-wide toast, portalled above the tab bar. Status: 3 s. Error: stays until tapped. */
export default function Toast() {
  const [toast, setToast] = useState<ToastState | null>(() => currentToast());

  useEffect(() => subscribeToast(() => setToast(currentToast())), []);

  if (!toast || typeof document === 'undefined') return null;
  const isError = toast.kind === 'error';
  return createPortal(
    <div
      key={toast.id}
      className={`app-toast${isError ? ' app-toast-error' : ''}`}
      role={isError ? 'alert' : 'status'}
      onClick={isError ? dismissToast : undefined}
    >
      {toast.message}
    </div>,
    document.body,
  );
}
