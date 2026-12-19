// Shared chip (pill) with a selected state.

import type { ReactNode } from 'react';

interface Props {
  selected: boolean;
  children: ReactNode;
  onClick: () => void;
}

export default function Chip({ selected, children, onClick }: Props) {
  return (
    <button type="button" className={`chip-btn${selected ? ' selected' : ''}`} aria-pressed={selected} onClick={onClick}>
      {children}
    </button>
  );
}
