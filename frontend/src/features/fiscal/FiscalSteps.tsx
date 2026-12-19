import { FiscalGlyph, type FiscalArt } from './FiscalGlyph';

type Step = { label: string; icon: FiscalArt; caption: string };

export function FiscalSteps({ steps, current, label }: { steps: readonly Step[]; current: number; label: string }) {
  return <ol className="fiscal-wizard-steps fiscal-illustrated-steps" aria-label={label}>
    {steps.map(({ label: title, icon, caption }, index) => <li key={title} aria-current={current === index ? 'step' : undefined}
      data-completed={index < current ? 'true' : undefined}>
      <div className="fiscal-step-art"><FiscalGlyph art={icon} />
        {index < current && <FiscalGlyph art="approved" className="fiscal-step-check" />}
      </div>
      <div className="fiscal-step-copy"><strong>{title}</strong><small>{caption}</small></div>
    </li>)}
  </ol>;
}
