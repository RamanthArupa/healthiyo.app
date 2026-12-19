// Shared button: primary / secondary / ghost / danger; lg 56, md 48, sm 40.

import type { ButtonHTMLAttributes, ReactNode } from 'react';

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'lg' | 'md' | 'sm';
  full?: boolean;
  icon?: ReactNode;
  loading?: boolean;
}

export default function Button({ variant = 'primary', size = 'md', full, icon, loading, children, className = '', disabled, ...rest }: Props) {
  return (
    <button
      type="button"
      className={`btn btn-${variant} btn-${size}${full ? ' btn-full' : ''}${className ? ` ${className}` : ''}`}
      disabled={disabled || loading}
      {...rest}
    >
      {loading ? <SparkleDot /> : icon ? <span className="btn-icon" aria-hidden="true">{icon}</span> : null}
      {loading ? (typeof children === 'string' ? 'Loading…' : children) : children}
    </button>
  );
}

function SparkleDot() {
  return (
    <span className="sparkle-dot" aria-hidden="true">
      <span className="sparkle-dot-inner" />
    </span>
  );
}
