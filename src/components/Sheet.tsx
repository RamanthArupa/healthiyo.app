// Shared bottom sheet: portal into document.body, backdrop above header/tab bar,
// focus moves in on open and back to the trigger on close, Escape closes,
// swipe down closes. Content swaps in place when the caller changes it.

import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useSwipeDown } from '../lib/useBackLayer';

interface Props {
  onClose: () => void;
  label: string;
  children: ReactNode;
  className?: string;
}

export default function Sheet({ onClose, label, children, className }: Props) {
  const ref = useRef<HTMLElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const swipe = useSwipeDown(onClose);

  useEffect(() => {
    const trigger = document.activeElement as HTMLElement | null;
    const sheet = ref.current;
    const first = sheet?.querySelector<HTMLElement>('input:not([type="hidden"]), select, textarea, button, a[href]');
    (first ?? sheet)?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      if (trigger && typeof trigger.focus === 'function' && document.contains(trigger)) trigger.focus();
    };
  }, []);

  if (typeof document === 'undefined') return null;
  return createPortal(
    <div className="install-backdrop sheet-backdrop" role="dialog" aria-modal="true" aria-label={label} onClick={onClose}>
      <section
        ref={ref}
        tabIndex={-1}
        className={`install-sheet${className ? ` ${className}` : ''}`}
        onClick={(e) => e.stopPropagation()}
        {...swipe}
      >
        <div className="install-grabber" aria-hidden="true" />
        {children}
      </section>
    </div>,
    document.body,
  );
}
