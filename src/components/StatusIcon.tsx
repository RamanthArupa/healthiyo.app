import type { VerdictStatus } from '../../shared/foodVerdict';

/** A shape per verdict status so colour is never the only signal. Pair with the status word. */
export default function StatusIcon({ status, size = 16 }: { status: VerdictStatus; size?: number }) {
  const common = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2.25,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
  };
  if (status === 'green') {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="9" />
        <path d="M8 12.5l2.8 2.8L16 9.5" />
      </svg>
    );
  }
  if (status === 'amber') {
    return (
      <svg {...common}>
        <path d="M12 3.5l9 16H3z" />
        <path d="M12 10v4M12 17h.01" />
      </svg>
    );
  }
  if (status === 'red') {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="9" />
        <path d="M9 9l6 6M15 9l-6 6" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 8v5M12 16h.01" />
    </svg>
  );
}
