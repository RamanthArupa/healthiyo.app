// 44×44 back arrow (left chevron, aria-label "Back") for header rows.

interface Props {
  onClick: () => void;
  label?: string;
  className?: string;
}

export default function BackButton({ onClick, label = 'Back', className }: Props) {
  return (
    <button
      type="button"
      className={`back-btn${className ? ` ${className}` : ''}`}
      aria-label={label}
      onClick={onClick}
    >
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M15 5l-7 7 7 7" />
      </svg>
    </button>
  );
}
