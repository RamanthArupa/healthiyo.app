// Shared list row: 48-64 px, icon, title, subtitle, chevron for navigation.

import type { ReactNode } from 'react';

interface Props {
  icon?: ReactNode;
  title: string;
  subtitle?: string;
  value?: ReactNode;
  onClick?: () => void;
  href?: string;
  tall?: boolean;
  danger?: boolean;
}

export default function ListRow({ icon, title, subtitle, value, onClick, href, tall, danger }: Props) {
  const cls = `ui-row${tall ? ' ui-row-tall' : ''}`;
  const body = (
    <>
      {icon && <span className="settings-icon" aria-hidden="true">{icon}</span>}
      <span className="settings-row-text">
        <span className={`settings-row-title${danger ? ' settings-row-avoid' : ''}`}>{title}</span>
        {subtitle && <span className="settings-row-sub">{subtitle}</span>}
      </span>
      {value !== undefined && value !== null && <span className="settings-row-value">{value}</span>}
      {(onClick || href) && (
        <svg className="settings-chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <path d="M9 5l7 7-7 7" />
        </svg>
      )}
    </>
  );
  if (href) {
    return (
      <a className={cls} href={href}>
        {body}
      </a>
    );
  }
  return (
    <button type="button" className={cls} onClick={onClick}>
      {body}
    </button>
  );
}
