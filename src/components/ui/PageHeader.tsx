// Shared page header: 44 px back arrow, 20 px title, optional action.

import type { ReactNode } from 'react';
import BackButton from '../BackButton';

interface Props {
  title: string;
  onBack: () => void;
  action?: ReactNode;
}

export default function PageHeader({ title, onBack, action }: Props) {
  return (
    <header className="page-header">
      <BackButton onClick={onBack} label={`Back to ${title}`} />
      <h1 className="page-header-title">{title}</h1>
      {action}
    </header>
  );
}
