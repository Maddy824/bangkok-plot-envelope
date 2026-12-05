import { schemeEnvelope } from './designStatus';
// What limits this plot: for each rule that can be switched off and could bind, recompute with only
// that rule off and report the extra FAR-counted floor area (best design) and envelope volume it would release.
import type { Design, LimitRow, LimitsResult, SiteInput, SiteResult } from './types';
import { RULES } from './rules';
import { buildingTypeOf } from './buildingType';
import { computeSite } from './index';
import { hasUsableMassing } from './designStatus';

const fmt = (x: number) => Math.round(x).toLocaleString('en-US');

/** Best feasible design, else best usable conditional massing. */
export function bestDesign(designs: Design[], metric: 'gfaM2' | 'farAreaM2' = 'gfaM2'): { design: Design | null; feasible: boolean } {
  const f = designs.filter((d) => d.feasible);
  const pool = f.length ? f : designs.filter(hasUsableMassing);
  const design = pool.reduce<Design | null>((a, b) => (!a || b[metric] > a[metric] ? b : a), null);
  return { design, feasible: f.length > 0 };
}

const PLAIN: Record<string, string> = {
  R3: 'the zoning FAR cap of 8',
  R5: 'the 4% open-space ratio',
  R15: 'the 30% open-space rule',
  R16: 'the 10% open-space rule',
  R15a: 'the 30% open-space rule for hotels',
  R35: 'the hotel parking requirement',
  R36: 'the office parking requirement',
  R14: 'the road setback',
  R17: 'the height plane',
  R18: 'the wider-road rule for several roads',
  R21: 'the 2 m / 3 m side and rear setbacks',
  R23: 'the 6 m high-rise distance from every boundary',
  R24: 'the high-rise frontage and road-width rule',
  R29: 'the parking requirement',
  R27: 'the waterway setback',
};

function candidates(input: SiteInput, base: SiteResult): string[] {
  const def = buildingTypeOf(input.buildingType);
  if (!def) return [];
  const ids = ['R3', 'R5', def.openSpaceRuleId, 'R14', 'R17', 'R21', 'R23', 'R24', def.parking.ruleId];
  if (base.rules.find((r) => r.id === 'R18')?.applies) ids.push('R18');
  if (base.rules.find((r) => r.id === 'R27')?.applies && input.waterways?.length) ids.push('R27');
  return ids.filter((id) => !input.options.disabledRules.includes(id));
}

export function computeLimits(input: SiteInput): LimitsResult {
  const t0 = performance.now();
  const base = computeSite(input, false);
  if (!base.ok || !base.envelopes) return { baselineBestGfaM2: 0, rows: [], computeMs: performance.now() - t0 };
  const b = bestDesign(base.designs, 'farAreaM2');
  const baseArea = b.design?.farAreaM2 ?? 0;
  const regime: 'lowrise' | 'highrise' = b.design ? schemeEnvelope(b.design) : 'lowrise';
  const baseVol = base.envelopes[regime].volumeM3;
  const which = b.feasible ? 'best feasible design' : 'best usable design (none is feasible as drawn)';
  const regimeWord = regime === 'highrise' ? 'high-rise' : 'low-rise';

  const rows: LimitRow[] = candidates(input, base).map((id) => {
    const rule = RULES[id as keyof typeof RULES];
    const off = computeSite({ ...input, options: { ...input.options, disabledRules: [...input.options.disabledRules, id] } }, false);
    const ob = off.ok ? bestDesign(off.designs, 'farAreaM2') : { design: null, feasible: false };
    const offArea = ob.design?.farAreaM2 ?? 0;
    const gain = Math.max(0, offArea - baseArea);
    const volumeGainM3 = Math.max(0, (off.envelopes?.[regime].volumeM3 ?? baseVol) - baseVol);
    const what = PLAIN[id] ?? rule.title;
    let note: string;
    const change = offArea - baseArea;
    if (Math.abs(change) < 0.5 && volumeGainM3 < 0.5) {
      note = `Not binding here: without ${what} (${id}) the ${which} stays at ${fmt(baseArea)} m² of FAR-counted floor area and the ${regimeWord} envelope does not grow.`;
    } else {
      const g = Math.abs(change) >= 0.5
        ? `the ${which} would ${change > 0 ? 'gain' : 'lose'} ${fmt(Math.abs(change))} m² of FAR-counted floor area (${fmt(baseArea)} → ${fmt(offArea)} m²${ob.design ? `, design ${ob.design.id}` : ''})`
        : `the ${which} would gain no FAR-counted floor area (it is limited elsewhere)`;
      const v = volumeGainM3 >= 0.5 ? `and the ${regimeWord} envelope would grow by ${fmt(volumeGainM3)} m³` : `with no change to the ${regimeWord} envelope`;
      note = `Without ${what} (${id}), ${g}, ${v}.`;
    }
    return { ruleId: id, title: rule.title, clause: rule.clause, gfaGainM2: gain, volumeGainM3, note };
  });
  rows.sort((x, y) => y.gfaGainM2 - x.gfaGainM2 || y.volumeGainM3 - x.volumeGainM3);
  return { baselineBestGfaM2: baseArea, rows, computeMs: performance.now() - t0 };
}
