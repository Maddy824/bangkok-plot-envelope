import { useApp, type DesignId } from '../store';
import { typeDef } from './assumptions/TypePicker';
import { studySummary } from './summary';

export function StudySummary({ onOpen }: { onOpen(id: DesignId): void }) {
  const result = useApp(s => s.result);
  const settled = useApp(s => s.inputVersion === s.resultVersion);
  const selected = useApp(s => s.design);
  const noun = useApp(s => typeDef(s.buildingType)?.unitNoun ?? 'units');
  const summary = studySummary(result, settled, noun);

  return <section aria-label="Concept screening summary" data-testid="study-summary" className="study-summary">
    <div className="summary-heading">
      <span className="font-semibold">Concept screening</span>
      <span role="status" className="text-[var(--c-muted)]">{summary.message}</span>
    </div>
    {summary.state === 'ready' && <>
      <div className="summary-cap" title={result?.totals?.bindingNote}>
        <strong data-testid="summary-cap" className="num">{summary.cap}</strong>
        <span className="text-[var(--c-muted)]">{summary.limit}</span>
      </div>
      <div className="summary-schemes">{summary.schemes.map(s => <button key={s.id} type="button" className="summary-scheme num" data-testid={`summary-scheme-${s.id}`} aria-pressed={selected === s.id} onClick={() => onOpen(s.id)}>
        <span className="font-semibold">Scheme {s.id}</span>
        <span>{s.area} · {s.storeys} · {s.height} · {s.units}</span>
        <span aria-hidden="true">›</span>
      </button>)}</div>
    </>}
  </section>;
}
