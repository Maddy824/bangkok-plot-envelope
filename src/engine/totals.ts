// Floor-area and open-space totals (R3, R4–R5, R10, R15/R16, R26).
import type { Totals } from './types';
import { RULES, ruleEnabled, type BuildingTypeDef } from './rules';
import { openSpacePctFor } from './buildingType';

const fmt = (x: number) => Math.round(x).toLocaleString('en-US');

export function farBase(opts: { disabledRules: string[] }): number {
  if (ruleEnabled(opts, 'R3')) return RULES.R3.params.far;
  return RULES.R26.params.far; // zoning FAR off: building-law cap with a high-rise (MR33 ข้อ 5)
}

export function openSpacePct(def: BuildingTypeDef, opts: { disabledRules: string[] }): number {
  return openSpacePctFor(def, opts);
}

export function osrPct(opts: { disabledRules: string[] }): number {
  return ruleEnabled(opts, 'R5') ? RULES.R5.params.osrPct : 0;
}

/** Minimum open land for a given GFA: max(OSR × GFA, open-space % × plot). */
export function openLandMin(A: number, gfa: number, def: BuildingTypeDef, opts: { disabledRules: string[] }): number {
  return Math.max((osrPct(opts) / 100) * gfa, (openSpacePct(def, opts) / 100) * A);
}

export function computeTotals(A: number, def: BuildingTypeDef, opts: { disabledRules: string[]; farBonusPct: number }): Totals {
  const base = farBase(opts);
  const bonus = ruleEnabled(opts, 'R10') ? Math.max(0, Math.min(RULES.R10.params.capPct, opts.farBonusPct || 0)) : 0;
  const farCap = base * (1 + bonus / 100);
  const gfaCap = farCap * A;
  const osr = osrPct(opts);
  const osPct = openSpacePct(def, opts);
  const osrLand = (osr / 100) * gfaCap;
  const osLand = (osPct / 100) * A;
  const open = Math.max(osrLand, osLand);
  const osId = def.openSpaceRuleId;
  const zoningOn = ruleEnabled(opts, 'R3');
  const farSrc = zoningOn ? 'FAR 8 (R3)' : 'a nominal base FAR 10 for this scenario (zoning FAR switched off)';
  const bonusTxt = bonus > 0 ? ` with a ${bonus}% bonus (R10)` : '';
  const which = osrLand >= osLand ? `the OSR ${osr}% of floor area (R4–R5) needs ${fmt(osrLand)} m² of open land and binds coverage` : `the ${osPct}% open-space rule (${osId}) needs ${fmt(osLand)} m² and binds coverage`;
  return {
    plotAreaM2: A,
    farBase: base,
    farCap,
    gfaCapM2: gfaCap,
    osrPct: osr,
    openSpacePctOfPlot: osPct,
    coverageMaxAtCapM2: A - open,
    bindingNote: (!zoningOn ? (ruleEnabled(opts,'R26')
      ? 'R3 is off (not checked). The nominal base FAR 10 is a bounded massing search limit, based on the building-law FAR (R26); R26 separately checks gross area for high-rise / extra-large concepts. '
      : 'R3 and R26 are off (not checked). Nominal base FAR 10, before any enabled bonus, is a modelling search limit, not a legal cap: retained to bound the finite massing search and coverage estimate. ') : '') + `The modelled FAR-counted area cap is ${fmt(gfaCap)} m² using ${farSrc}${bonusTxt}. At gross GFA equal to that cap ${which}, so the ground footprint may be at most ${fmt(A - open)} m².`,
  };
}
