import type { Design, SiteResult } from '../engine';
import { m, m2, n0, n2 } from './format';

export type StudySummaryModel =
  | { state: 'pending' | 'refused'; message: string }
  | { state: 'ready'; cap: string; limit: string; message: string; schemes: {
      id: Design['id']; area: string; storeys: string; height: string; units: string;
    }[] };

/** Use only the settled study's totals and fitting concepts, never a trial or a stale result. */
export function studySummary(result: SiteResult | null, settled: boolean, unitNoun: string): StudySummaryModel {
  if (!settled || !result) return { state: 'pending', message: 'Preparing the study…' };
  if (!result.ok || !result.totals) return { state: 'refused', message: 'Study refused — see the issues below.' };
  const t = result.totals;
  const zoningOff = result.rules.some(r => r.id === 'R3' && !r.enabled);
  const buildingOff = result.rules.some(r => r.id === 'R26' && !r.enabled);
  const bonus = t.farCap > t.farBase ? ' incl. bonus' : '';
  const limit = zoningOff
    ? buildingOff ? `Nominal FAR ${n2(t.farCap)}${bonus} · search limit, not a legal cap`
      : `Nominal FAR ${n2(t.farCap)}${bonus} · search limit based on R26`
    : `FAR ${n2(t.farCap)}${bonus} × plot area (R3)`;
  const schemes = result.designs.filter(d => d.feasible).map(d => ({
    id: d.id,
    area: m2(Math.round(d.gfaM2)),
    storeys: `${n0(d.floors.length)} ${d.floors.length === 1 ? 'storey' : 'storeys'}`,
    height: `${m(d.heights?.topM ?? d.heightM)} top`,
    units: `${d.units > 0 ? n0(d.units) : '–'} ${unitNoun}`,
  }));
  return {
    state: 'ready',
    cap: `${m2(t.gfaCapM2)} ${zoningOff ? 'modelled area cap' : 'FAR-counted cap'}`,
    limit,
    message: schemes.length === 0 ? 'No fitting design' : schemes.length === 1 ? 'Only one fits modelled checks' : 'No failed modelled checks',
    schemes,
  };
}
