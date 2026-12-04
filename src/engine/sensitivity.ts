// How the answer changes across the plausible width range of one road. Road widths are the least
// certain input (most OSM roads only have a class default), and several rules switch at exact widths:
// R14 road-setback brackets (10 m, 20 m) and R24 high-rise frontage (10 m, 18 m).
import type { SiteInput, WidthSample, WidthSensitivity, WidthSource } from './types';
import { RULES, ruleEnabled } from './rules';
import { computeSite } from './index';
import { bestDesign } from './limits';

const CLASS_RANGE: Record<string, [number, number]> = {
  residential: [4, 16],
  unclassified: [4, 16],
  living_street: [4, 16],
  service: [4, 16],
  tertiary: [8, 20],
  tertiary_link: [8, 20],
  secondary: [12, 30],
  secondary_link: [12, 30],
  primary: [20, 45],
  primary_link: [20, 45],
  trunk: [20, 45],
  trunk_link: [20, 45],
};

/** Widths where the law changes: R14 brackets and R24 road minimums (plus 6 m, the R14 small-building line). */
export const THRESHOLDS_M = [6, RULES.R14.params.narrowW, RULES.R24.params.roadMinLargeM, RULES.R14.params.wideW];

const r1 = (x: number) => Math.round(x * 100) / 100;

export function plausibleRange(widthM: number, source: WidthSource, osmClass: string | undefined): [number, number] {
  if (source === 'class-default') return CLASS_RANGE[osmClass ?? ''] ?? CLASS_RANGE.residential;
  if (source === 'bma') return [r1(Math.max(3, widthM - 2)), r1(widthM + 2)];
  return [r1(Math.max(RULES.R34.params.minM, widthM * 0.75)), r1(Math.min(RULES.R34.params.maxM, widthM * 1.25))];
}

function sampleWidths(lo: number, hi: number, current: number): number[] {
  const step = [0.5, 1, 2, 5].find((s) => (hi - lo) / s <= 24) ?? 5;
  const ws = new Set<number>([lo, hi]);
  for (let w = Math.ceil(lo / step) * step; w <= hi + 1e-9; w += step) ws.add(r1(w));
  if (current >= lo && current <= hi) ws.add(r1(current));
  for (const t of THRESHOLDS_M) if (t >= lo && t <= hi) ws.add(t);
  return [...ws].sort((a, b) => a - b);
}

function bracket(W: number): number {
  const p = RULES.R14.params;
  return W < p.narrowW ? 0 : W <= p.wideW ? 1 : 2;
}

function r14Sentence(at: number, b: number): string {
  const p = RULES.R14.params;
  if (b === 1) return `The road setback changes at ${at.toFixed(1)} m: below it the building stands ${p.narrowFromCentreM} m from the road centreline; from ${p.narrowW} m it stands W/10 (${(at * p.midFraction).toFixed(1)} m) from the road boundary (R14, MR55 ข้อ 41).`;
  if (b === 2) return `Above ${at.toFixed(1)} m the road setback drops to ${p.wideFromBoundaryM} m from the road boundary (R14, MR55 ข้อ 41).`;
  return `Below ${at.toFixed(1)} m the building must stand ${p.narrowFromCentreM} m from the road centreline (R14, MR55 ข้อ 41).`;
}

export function computeWidthSensitivity(input: SiteInput, roadId: string): WidthSensitivity {
  const t0 = performance.now();
  const road = input.roads.find((x) => x.id === roadId);
  if (!road) return { roadId, currentWidthM: 0, widthSource: 'class-default', rangeM: [0, 0], samples: [], flips: [], computeMs: performance.now() - t0 };
  const rangeM = plausibleRange(road.widthM, road.widthSource, road.osmClass);
  const r24on = ruleEnabled(input.options, 'R24');

  let gfaCap = 0;
  const samples: WidthSample[] = sampleWidths(rangeM[0], rangeM[1], road.widthM).map((w) => {
    const res = computeSite({ ...input, roads: input.roads.map((r) => (r.id === roadId ? { ...r, widthM: w } : r)) });
    if (!res.ok) return { widthM: w, bestGfaM2: 0, bestFar: 0, towerAllowed: false, lowriseGfaM2: 0, highriseGfaM2: 0 };
    gfaCap = res.totals?.gfaCapM2 ?? gfaCap;
    const A = res.designs.find((d) => d.id === 'A');
    const B = res.designs.find((d) => d.id === 'B');
    const best = bestDesign(res.designs).design;
    const bestGfaM2 = best?.gfaM2 ?? 0;
    return {
      widthM: w,
      bestGfaM2,
      bestFar: res.totals ? bestGfaM2 / res.totals.plotAreaM2 : 0,
      towerAllowed: !r24on || B?.checks.find((c) => c.ruleId === 'R24')?.status === 'pass',
      lowriseGfaM2: A?.gfaM2 ?? 0,
      highriseGfaM2: B?.feasible ? B.gfaM2 : 0,
    };
  });

  const flips: { what: string; atWidthM: number }[] = [];
  const p24 = RULES.R24.params;
  const need = gfaCap > p24.largeGfaM2 ? p24.roadMinLargeM : p24.roadMinM;
  for (let k = 1; k < samples.length; k++) {
    const a = samples[k - 1];
    const b = samples[k];
    if (a.towerAllowed !== b.towerAllowed) {
      flips.push(
        b.towerAllowed
          ? { what: `A tower becomes possible at ${b.widthM.toFixed(1)} m: MR33 ข้อ 2 needs ≥ ${need} m right-of-way${need === p24.roadMinLargeM ? ' when total floor area exceeds 30,000 m²' : ''}.`, atWidthM: b.widthM }
          : { what: `A tower stops being possible at ${b.widthM.toFixed(1)} m (MR33 ข้อ 2).`, atWidthM: b.widthM },
      );
    }
  }
  if (ruleEnabled(input.options, 'R14')) {
    const p = RULES.R14.params;
    // the bracket changes at 10 m (W < 10 → W ≥ 10) and just above 20 m (W ≤ 20 → W > 20)
    ([[p.narrowW, 1], [p.wideW, 2]] as const).forEach(([t, b]) => {
      if (bracket(rangeM[0]) < b && bracket(rangeM[1]) >= b) flips.push({ what: r14Sentence(t, b), atWidthM: t });
    });
  }
  flips.sort((x, y) => x.atWidthM - y.atWidthM);
  return { roadId, currentWidthM: road.widthM, widthSource: road.widthSource, rangeM, samples, flips, computeMs: performance.now() - t0 };
}
