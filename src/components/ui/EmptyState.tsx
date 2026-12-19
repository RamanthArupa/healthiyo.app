// Shared empty state for lists that can be empty.

import type { ReactNode } from 'react';

interface Props {
  title: string;
  hint?: string;
  action?: ReactNode;
}

export default function EmptyState({ title, hint, action }: Props) {
  return (
    <div className="empty-state">
      <strong>{title}</strong>
      {hint && <p className="hint">{hint}</p>}
      {action}
    </div>
  );
}
