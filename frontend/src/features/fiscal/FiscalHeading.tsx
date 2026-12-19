import type { ReactNode } from 'react';
import { FiscalGlyph, type FiscalArt } from './FiscalGlyph';

export function FiscalIcon({ icon, tone = 'green' }: { icon: FiscalArt; tone?: 'green' | 'sand' | 'blue' }) {
  return <span className="fiscal-section-icon" data-tone={tone} aria-hidden="true"><FiscalGlyph art={icon} /></span>;
}

export function FiscalHeading({ icon, title, detail, actions, id, tone }: {
  icon: FiscalArt; title: string; detail?: string; actions?: ReactNode; id?: string; tone?: 'green' | 'sand' | 'blue';
}) {
  return <div className="fiscal-section-heading">
    <div className="fiscal-section-title">
      <FiscalIcon icon={icon} tone={tone} />
      <div><h2 id={id}>{title}</h2>{detail && <p>{detail}</p>}</div>
    </div>
    {actions && <div className="fiscal-section-actions">{actions}</div>}
  </div>;
}
