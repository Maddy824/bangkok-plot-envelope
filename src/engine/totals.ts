// Floor-area and open-space totals (R3, R4–R5, R10, R15/R16, R26).
import type { BuildingType, Totals } from './types';
import { RULES, ruleEnabled } from './rules';

const fmt = (x: number) => Math.round(x).toLocaleString('en-US');

export function farBase(opts: { disabledRules: string[] }): number {
  if (ruleEnabled(opts, 'R3')) return RULES.R3.params.far;
  return RULES.R26.params.far; // zoning FAR off: building-law cap with a high-rise (MR33 ข้อ 5)
}

export function openSpacePct(type: BuildingType, opts: { disabledRules: string[] }): number {
  const id = type === 'office' ? 'R16' : 'R15';
  if (!ruleEnabled(opts, id)) return 0;
  return type === 'office' ? RULES.R16.params.pct : RULES.R15.params.pct;
}

export function osrPct(opts: { disabledRules: string[] }): number {
  return ruleEnabled(opts, 'R5') ? RULES.R5.params.osrPct : 0;
}

/** Minimum open land for a given GFA: max(OSR × GFA, open-space % × plot). */
export function openLandMin(A: number, gfa: number, type: BuildingType, opts: { disabledRules: string[] }): number {
  return Math.max((osrPct(opts) / 100) * gfa, (openSpacePct(type, opts) / 100) * A);
}

export function computeTotals(A: number, type: BuildingType, opts: { disabledRules: string[]; farBonusPct: number }): Totals {
  const base = farBase(opts);
  const bonus = ruleEnabled(opts, 'R10') ? Math.max(0, Math.min(RULES.R10.params.capPct, opts.farBonusPct || 0)) : 0;
  const farCap = base * (1 + bonus / 100);
  const gfaCap = farCap * A;
  const osr = osrPct(opts);
  const osPct = openSpacePct(type, opts);
  const osrLand = (osr / 100) * gfaCap;
  const osLand = (osPct / 100) * A;
  const open = Math.max(osrLand, osLand);
  const osId = type === 'office' ? 'R16' : 'R15';
  const farSrc = ruleEnabled(opts, 'R3') ? 'FAR 8 (R3)' : 'the building-law FAR 10 (R26, zoning FAR switched off)';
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
    bindingNote: `Floor area is capped by ${farSrc}${bonusTxt} at ${fmt(gfaCap)} m². At that floor area ${which}, so the ground footprint may be at most ${fmt(A - open)} m².`,
  };
}
