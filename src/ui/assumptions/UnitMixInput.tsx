import { selectableConcept } from '../schemeOptions';
// Unit mix (residential types that count units from a mix): rows of name, size and share, presets, a live
// share total, and the units and parking each scheme gets from it. Each valid edit is applied at once;
// an invalid one is refused with a reason and the last valid mix stays in use.
import { useState, useEffect, useRef } from 'react';
import type { Design, UnitMixEntry } from '../../engine/types';
import { RULES } from '../../engine/rules';
import { useApp } from '../../store';
import { n0 } from '../format';
import { addRow, DEFAULT_MIX, editMix, MAX_ROWS, MAX_UNIT_M2, MIN_UNIT_M2, presetIdOf, removeRow, shareNote, shareTotal, UNIT_MIX_PRESETS, type MixField } from './unitMix';
import { typeDef } from './TypePicker';

const BIG = RULES.R29.params.unitMinM2;
const PER = RULES.R29.params.m2PerSpace;

export function UnitMixInput() {
  const buildingType = useApp((s) => s.buildingType);
  const def = typeDef(buildingType);
  if (!def || def.units.kind === 'none') return null;
  if (def.units.kind === 'fixed-size') {
    return (
      <div data-testid="unit-mix-fixed">
        <h3 className="mb-1 text-[14px] font-semibold">Rooms</h3>
        <p className="mb-3 text-[12.5px] leading-relaxed text-[var(--c-muted)]">
          Each {def.unitNoun.replace(/s$/, '')} is {def.units.sizeM2} m² net, {Math.round(def.netToGross * 100)} % of the guest floors. A design assumption, listed under Assumptions.
        </p>
        <SchemeOutcome noun={def.unitNoun} rooms />
      </div>
    );
  }
  return <MixEditor noun={def.unitNoun} />;
}

function MixEditor({ noun }: { noun: string }) {
  const stored = useApp((s) => s.unitMix);
  const setUnitMix = useApp((s) => s.setUnitMix);
  const mix = stored ?? DEFAULT_MIX;
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const preset = presetIdOf(stored);
  const total = shareTotal(mix);
  const note = shareNote(mix);

  // A reset to the default mix also drops half-typed values and their message.
  const wasCustom = useRef(stored !== null);
  useEffect(() => {
    if (stored === null && wasCustom.current) { setDrafts({}); setErr(null); }
    wasCustom.current = stored !== null;
  }, [stored]);

  const key = (i: number, f: MixField) => `${i}:${f}`;
  const apply = (next: UnitMixEntry[]) => setUnitMix(presetIdOf(next) === 'default' ? null : next);
  const onEdit = (i: number, f: MixField, raw: string) => {
    setDrafts((d) => ({ ...d, [key(i, f)]: raw }));
    const r = editMix(mix, i, f, raw);
    if (r.ok) {
      apply(r.mix);
      setErr(null);
    } else {
      const shown = f === 'label' ? mix[i].label : f === 'sizeM2' ? `${mix[i].sizeM2} m²` : `${mix[i].sharePct} %`;
      setErr(`${r.reason} Not applied; still using ${shown}.`);
    }
  };
  const onBlur = (i: number, f: MixField) =>
    setDrafts((d) => {
      const { [key(i, f)]: _gone, ...rest } = d;
      return rest;
    });
  const choose = (m: UnitMixEntry[] | null) => {
    setDrafts({});
    setErr(null);
    setUnitMix(m ? m.map((e) => ({ ...e })) : null);
  };
  const remove = (i: number) => {
    const r = removeRow(mix, i);
    if (r.ok) choose(r.mix);
    else setErr(r.reason);
  };

  const cell = 'num h-9 w-full rounded-[6px] border border-[var(--c-line-strong)] bg-white px-2 text-[14px] font-medium text-[var(--c-ink)]';
  return (
    <div data-testid="unit-mix">
      <div className="mb-1 flex items-baseline justify-between gap-3">
        <h3 id="mix-h" className="text-[14px] font-semibold">
          Unit mix
        </h3>
        <span className="text-[12px] text-[var(--c-muted)]">{preset === 'default' ? 'Default, an assumption' : preset ? 'Preset' : 'Your mix'}</span>
      </div>
      <p className="mb-3 text-[12.5px] leading-relaxed text-[var(--c-muted)]">
        Sizes are net per unit. For condos above 2,000 m² gross GFA, R29 requires the greater of one space per unit ≥ {BIG} m² and one per {PER} m² GFA (rounded up). Condos at or below 2,000 m² are exempt. Parking always counts in gross GFA and normally in FAR (R13).
      </p>
      <div className="mb-3 flex flex-wrap gap-1.5" role="group" aria-label="Unit mix presets">
        {UNIT_MIX_PRESETS.map((p) => (
          <button key={p.id} className="btn !h-8 !px-2.5 !text-[12.5px]" aria-pressed={preset === p.id} title={p.hint} onClick={() => choose(p.mix)} data-testid={`mix-preset-${p.id}`}>
            {p.label}
          </button>
        ))}
      </div>

      <table className="w-full border-collapse text-[13px]" aria-labelledby="mix-h">
        <thead>
          <tr className="text-left text-[12px] text-[var(--c-muted)]">
            <th className="pb-1 pr-2 font-medium">Name</th>
            <th className="w-[76px] pb-1 pr-2 font-medium">Size m²</th>
            <th className="w-[68px] pb-1 pr-1 font-medium">Share %</th>
            <th className="w-[36px] pb-1">
              <span className="sr-only">Remove</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {mix.map((e, i) => (
            <tr key={i} data-testid="mix-row">
              <td className="py-1 pr-2">
                <input aria-label={`Name of unit type ${i + 1}`} className={`${cell} !font-normal`} value={drafts[key(i, 'label')] ?? e.label} onChange={(ev) => onEdit(i, 'label', ev.target.value)} onBlur={() => onBlur(i, 'label')} />
              </td>
              <td className="py-1 pr-2">
                <input
                  aria-label={`Size of ${e.label} in m²`}
                  type="number"
                  inputMode="decimal"
                  min={MIN_UNIT_M2}
                  max={MAX_UNIT_M2}
                  step={1}
                  className={`${cell} text-right`}
                  value={drafts[key(i, 'sizeM2')] ?? String(e.sizeM2)}
                  onChange={(ev) => onEdit(i, 'sizeM2', ev.target.value)}
                  onBlur={() => onBlur(i, 'sizeM2')}
                  data-testid="mix-size"
                />
              </td>
              <td className="py-1 pr-1">
                <input
                  aria-label={`Share of ${e.label} in %`}
                  type="number"
                  inputMode="decimal"
                  min={0}
                  max={100}
                  step={1}
                  className={`${cell} text-right`}
                  value={drafts[key(i, 'sharePct')] ?? String(+e.sharePct.toFixed(2))}
                  onChange={(ev) => onEdit(i, 'sharePct', ev.target.value)}
                  onBlur={() => onBlur(i, 'sharePct')}
                  data-testid="mix-share"
                />
              </td>
              <td className="py-1 text-right">
                <button
                  className="inline-flex h-9 w-9 items-center justify-center rounded-[6px] text-[var(--c-muted)] hover:bg-[var(--c-ground)] hover:text-[var(--c-ink)] disabled:opacity-30"
                  onClick={() => remove(i)}
                  disabled={mix.length <= 1}
                  aria-label={`Remove ${e.label}`}
                  title={`Remove ${e.label}`}
                >
                  <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden>
                    <path d="M3 3l8 8m0-8l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                  </svg>
                </button>
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td className="pt-1.5">
              <button className="link text-[12.5px]" onClick={() => choose(addRow(mix))} disabled={mix.length >= MAX_ROWS}>
                Add a unit type
              </button>
            </td>
            <td className="num pt-1.5 pr-2 text-right text-[12px] text-[var(--c-muted)]">Total</td>
            <td className="num pt-1.5 pr-1 text-right text-[13px] font-semibold" data-testid="mix-total" style={{ color: note ? 'var(--c-check)' : undefined }}>
              {+total.toFixed(1)} %
            </td>
            <td />
          </tr>
        </tfoot>
      </table>
      {err && (
        <p role="alert" data-testid="mix-error" className="mt-2 rounded-md bg-[var(--c-fail-soft)] px-3 py-2 text-[12.5px] leading-snug">
          {err}
        </p>
      )}
      {note && (
        <p className="mt-2 rounded-md bg-[var(--c-ground)] px-3 py-2 text-[12.5px] leading-snug text-[var(--c-ink-2)]" data-testid="mix-note">
          {note}
        </p>
      )}
      <div className="mt-4">
        <SchemeOutcome noun={noun} />
      </div>
    </div>
  );
}

/** Units and required parking per scheme, from the latest result (so it follows the mix live). */
function SchemeOutcome({ noun, rooms }: { noun: string; rooms?: boolean }) {
  const designs = (useApp((s) => s.result?.designs) ?? []).filter(selectableConcept);
  const busy = useApp((s) => s.resultVersion < s.inputVersion);
  if (!designs.length) return null;
  return (
    <table className="tbl" data-testid="mix-outcome" aria-busy={busy} aria-label={`${noun} and parking per scheme`}>
      <thead>
        <tr>
          <th>Scheme</th>
          <th className="r whitespace-nowrap capitalize">{noun}</th>
          {!rooms && <th className="r whitespace-nowrap">≥ {BIG} m²</th>}
          <th className="r whitespace-nowrap">Parking needed</th>
        </tr>
      </thead>
      <tbody>
        {designs.map((d) => (
          <OutcomeRow key={d.id} d={d} rooms={rooms} />
        ))}
      </tbody>
    </table>
  );
}

function OutcomeRow({ d, rooms }: { d: Design; rooms?: boolean }) {
  const big = (d.unitBreakdown ?? []).filter((e) => e.sizeM2 >= BIG).reduce((s, e) => s + e.count, 0);
  const byArea = Math.ceil(d.gfaM2 / PER);
  const why =
    d.parkingRequired === 0
      ? !rooms && d.gfaM2 <= RULES.R29.params.appliesAboveM2 ? 'R29 exemption (≤ 2,000 m²)' : 'none required'
      : rooms
        ? d.parkingRequired > byArea
          ? 'set by the room count (R35)'
          : `set by floor area, ⌈GFA ÷ ${PER}⌉`
        : big >= d.parkingRequired
          ? `1 per unit ≥ ${BIG} m²`
          : `set by floor area, ⌈GFA ÷ ${PER}⌉`;
  return (
    <tr data-testid={`mix-outcome-${d.id}`} data-parking={d.parkingRequired} data-units={d.units}>
      <td>
        <span className="font-medium">{d.id}</span>
        <span className="block text-[11.5px] text-[var(--c-muted)]">{d.id === 'C' ? d.name : d.id === 'B' ? (d.feasible ? 'Tower' : 'Conditional tower') : d.feasible ? 'Mid-rise' : 'Mid-rise (does not fit)'}</span>
      </td>
      <td className="r">{n0(d.units)}</td>
      {!rooms && <td className="r">{n0(big)}</td>}
      <td className="r">
        <span className="font-semibold">{n0(d.parkingRequired)}</span>
        <span className="block text-[11.5px] text-[var(--c-muted)]">{why}</span>
      </td>
    </tr>
  );
}
