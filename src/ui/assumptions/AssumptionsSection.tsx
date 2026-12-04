// Assumptions: everything the answer rests on that the law or the data does not settle, with what
// changes for this plot if it is wrong. Engine items (SiteResult.assumptions) plus data-level ones.
import { useMemo } from 'react';
import type { AssumptionItem } from '../../engine/types';
import { useApp } from '../../store';
import { Empty, Section } from '../bits';
import { linkRuleIds } from './dataItems';
import { focusRule } from './ruleLink';
import { useAssumptions } from './useAssumptions';

const LEVEL = {
  high: { word: 'Large effect', bars: 3, heading: 'Can change the answer a lot' },
  medium: { word: 'Some effect', bars: 2, heading: 'Can change it somewhat' },
  low: { word: 'Small effect', bars: 1, heading: 'Small effect on this plot' },
} as const;

// Extra words the engine's text does not carry, keyed by assumption id.
const NOTE: Record<string, string> = {
  'parking-in-gfa': 'This is the conservative reading: counting parking uses more of the zoning FAR allowance. Switch R13 off to compare; the bounded massing search may not produce a larger concept.',
};

export function AssumptionsSection() {
  const result = useApp((s) => s.result);
  const engine = result?.assumptions ?? [];
  const items = useAssumptions();
  const known = useMemo(() => new Set((result?.rules ?? []).map((r) => r.id)), [result]);
  const n = { high: 0, medium: 0, low: 0 };
  for (const i of items) n[i.severity]++;

  return (
    <Section
      id="assumptions"
      title="Assumptions"
      lead="What this answer rests on that the law or the data does not settle, and what changes on this plot if it is wrong. Largest effect first; a rule id opens its row under Rules."
    >
      {!result?.ok ? (
        <Empty>{result ? 'The assumptions are listed once the problem at the top of the panel is fixed.' : 'Outline a plot to see what its answer rests on.'}</Empty>
      ) : (
        <div className="space-y-7" data-testid="assumptions-list">
          <p className="num flex flex-wrap gap-x-4 gap-y-1 text-[13px]" data-testid="assumptions-summary">
            {(['high', 'medium', 'low'] as const).map((s) => (
              <span key={s} className="inline-flex items-center gap-1.5">
                <Bars level={s} />
                <span>
                  <span className="font-semibold">{n[s]}</span> {LEVEL[s].word.toLowerCase()}
                </span>
              </span>
            ))}
          </p>
          {(['high', 'medium', 'low'] as const)
            .filter((s) => n[s] > 0)
            .map((s) => (
              <div key={s}>
                <h3 className="mb-2 text-[14px] font-semibold">{LEVEL[s].heading}</h3>
                <ul className="space-y-2.5">
                  {items
                    .filter((i) => i.severity === s)
                    .map((i) => (
                      <Item key={i.id} it={i} known={known} />
                    ))}
                </ul>
              </div>
            ))}
          <p className="text-[12px] leading-relaxed text-[var(--c-muted)]">
            {engine.length} come from the rules engine for this plot; {items.length - engine.length} from the site data, which the engine does not see.
          </p>
        </div>
      )}
    </Section>
  );
}

function Bars({ level }: { level: AssumptionItem['severity'] }) {
  const on = LEVEL[level].bars;
  return (
    <svg width="14" height="12" viewBox="0 0 14 12" aria-hidden className="flex-none">
      {[0, 1, 2].map((k) => (
        <rect key={k} x={k * 5} y={8 - k * 4} width="3.5" height={4 + k * 4} rx="0.8" fill={k < on ? 'var(--c-ink)' : 'var(--c-line-strong)'} opacity={k < on ? 1 : 0.6} />
      ))}
    </svg>
  );
}

function Linked({ text, known }: { text: string; known: Set<string> }) {
  return (
    <>
      {linkRuleIds(text, known).map((p, k) =>
        typeof p === 'string' ? (
          <span key={k}>{p}</span>
        ) : (
          <button key={k} className="link num text-[inherit]" onClick={() => focusRule(p.rule)} title={`Show ${p.rule} in the rule list`} data-testid="assumption-rule-link">
            {p.rule}
          </button>
        ),
      )}
    </>
  );
}

function Item({ it, known }: { it: AssumptionItem; known: Set<string> }) {
  const high = it.severity === 'high';
  const low = it.severity === 'low';
  const rules = it.ruleIds.filter((r) => known.has(r) && !linkRuleIds(it.basis, known).some((p) => typeof p !== 'string' && p.rule === r));
  return (
    <li
      data-testid="assumption-item"
      data-id={it.id}
      data-severity={it.severity}
      className={`rounded-r-md py-2.5 pl-3.5 pr-3 ${high ? 'border-l-[3px] border-[var(--c-ink)] bg-[var(--c-surface)]' : low ? 'border-l border-[var(--c-line-strong)]' : 'border-l-2 border-[var(--c-ink-2)] bg-[var(--c-surface)]'}`}
    >
      <div className="flex items-start justify-between gap-3">
        <span className={`font-semibold leading-snug ${high ? 'text-[15px]' : low ? 'text-[13.5px] font-medium' : 'text-[14px]'}`}>{it.label}</span>
        <span className="mt-[3px] inline-flex flex-none items-center gap-1.5 text-[11.5px] text-[var(--c-muted)]">
          <Bars level={it.severity} />
          {LEVEL[it.severity].word}
        </span>
      </div>
      <dl className={`num mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 leading-snug ${low ? 'text-[12.5px]' : 'text-[13px]'}`}>
        <dt className="text-[var(--c-muted)]">This plot</dt>
        <dd className="min-w-0 break-words">{it.value}</dd>
        <dt className="text-[var(--c-muted)]">If wrong</dt>
        <dd className={`min-w-0 break-words ${high ? 'font-medium text-[var(--c-ink)]' : low ? 'text-[var(--c-ink-2)]' : ''}`} data-testid="assumption-if-wrong">
          {it.ifWrong}
          {NOTE[it.id] && !it.value.includes('R13 off') && <span className="mt-1 block font-normal text-[var(--c-ink-2)]">{NOTE[it.id]}</span>}
        </dd>
        <dt className="text-[var(--c-muted)]">Basis</dt>
        <dd className="min-w-0 break-words text-[var(--c-ink-2)]">
          <Linked text={it.basis} known={known} />
        </dd>
        {rules.length > 0 && (
          <>
            <dt className="text-[var(--c-muted)]">Also moves</dt>
            <dd className="min-w-0 text-[var(--c-ink-2)]">
              {rules.map((r, k) => (
                <span key={r}>
                  {k > 0 && ', '}
                  <button className="link num text-[inherit]" onClick={() => focusRule(r)} title={`Show ${r} in the rule list`} data-testid="assumption-rule-link">
                    {r}
                  </button>
                </span>
              ))}
            </dd>
          </>
        )}
      </dl>
    </li>
  );
}
