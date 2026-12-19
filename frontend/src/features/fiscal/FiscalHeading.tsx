import type { ReactNode } from 'react';
import type { IconType } from 'react-icons';

export function FiscalIcon({ icon: Icon, tone = 'green' }: { icon: IconType; tone?: 'green' | 'sand' | 'blue' }) {
  return <span className="fiscal-section-icon" data-tone={tone} aria-hidden="true"><Icon /></span>;
}

export function FiscalHeading({ icon, title, detail, actions, id, tone }: {
  icon: IconType; title: string; detail?: string; actions?: ReactNode; id?: string; tone?: 'green' | 'sand' | 'blue';
}) {
  return <div className="fiscal-section-heading">
    <div className="fiscal-section-title">
      <FiscalIcon icon={icon} tone={tone} />
      <div><h2 id={id}>{title}</h2>{detail && <p>{detail}</p>}</div>
    </div>
    {actions && <div className="fiscal-section-actions">{actions}</div>}
  </div>;
}
