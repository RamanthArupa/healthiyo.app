// Shared banner: info / warning / error, one plain sentence plus optional Try again.

import type { ReactNode } from 'react';

interface Props {
  kind?: 'info' | 'warning' | 'error';
  message: string;
  onRetry?: () => void;
  children?: ReactNode;
}

export default function Banner({ kind = 'info', message, onRetry, children }: Props) {
  return (
    <div className={`banner banner-${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
      <span style={{ flex: 1 }}>{message}</span>
      {children}
      {onRetry && (
        <button type="button" className="banner-retry" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}
