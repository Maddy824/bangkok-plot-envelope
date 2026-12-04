// How the answer changes across the plausible width range of one road. Road widths are the least
// certain input (most OSM roads only have a class default), and several rules switch at exact widths:
// R14 road-setback brackets (10 m, 20 m) and R24 high-rise frontage (10 m, 18 m).
import type { SiteInput, WidthSample, WidthSensitivity } from './types';
import { RULES, ruleEnabled } from './rules';
import { computeSite } from './index';
import { bestDesign } from './limits';
import { hasUsableMassing } from './designStatus';
import { formatRoadWidth, plausibleRange } from './roadWidth';

export { plausibleRange };

/** Widths where the law changes: R14 brackets and R24 road minimums (plus 6 m, the R14 small-building line). */
export const THRESHOLDS_M = [6, RULES.R14.params.narrowW, RULES.R24.params.roadMinLargeM, RULES.R14.params.wideW];

function sampleWidths(lo: number, hi: number, current: number): number[] {
  const step = [0.5, 1, 2, 5].find((s) => (hi - lo) / s <= 24) ?? 5;
  const ws = new Set<number>([lo, hi]);
  for (let w = Math.ceil(lo / step) * step; w <= hi + 1e-9; w += step) ws.add(w);
  if (current >= lo && current <= hi) ws.add(current);
  for (const t of THRESHOLDS_M) if (t >= lo && t <= hi) ws.add(t);
  return [...ws].sort((a, b) => a - b);
}

function bracket(W: number): number {
  const p = RULES.R14.params;
  return W < p.narrowW ? 0 : W <= p.wideW ? 1 : 2;
}

function r14Sentence(at: number, b: number): string {
  const p = RULES.R14.params;
  if (b === 1) return `The road setback changes at ${at.toFixed(1)} m: for buildings over 2 storeys or 8 m, below it the building stands ${p.narrowFromCentreM} m from the road centreline; from ${p.narrowW} m it stands W/10 (${(at * p.midFraction).toFixed(1)} m) from the road boundary (R14, MR55 ข้อ 41).`;
  if (b === 2) return `For buildings over 2 storeys or 8 m, above ${at.toFixed(1)} m the road setback changes to ${p.wideFromBoundaryM} m from the road boundary (R14, MR55 ข้อ 41).`;
  return `Below ${at.toFixed(1)} m the building must stand ${p.narrowFromCentreM} m from the road centreline (R14, MR55 ข้อ 41).`;
}

export function computeWidthSensitivity(input: SiteInput, roadId: string): WidthSensitivity {
  const t0 = performance.now();
  const road = input.roads.find((x) => x.id === roadId);
  if (!road) return { roadId, currentWidthM: 0, widthSource: 'class-default', rangeM: [0, 0], samples: [], flips: [], computeMs: performance.now() - t0 };
  const rangeM = plausibleRange(road.widthM, road.widthSource, road.osmClass);
  const roadChecks = ['R23','R24','R25'];
  const unchecked = roadChecks.filter(id=>!ruleEnabled(input.options,id));
  const canRevertChoice = Object.values(input.frontageOverride ?? {}).includes(roadId) && computeSite(input, false).ok;
  const samples: WidthSample[] = sampleWidths(rangeM[0], rangeM[1], road.widthM).map((w) => {
    const trial = { ...input, roads: input.roads.map((r) => (r.id === roadId ? { ...r, widthM: w } : r)) };
    let res = computeSite(trial, false);
    // A valid manual label may cease to adjoin at a narrower hypothetical
    // width. Revert only those labels to automatic for this sample, not for
    // the actual study; other choices and all mapped road checks still apply.
    if (!res.ok && canRevertChoice && w < road.widthM) {
      const lost = res.issues.filter(i => i.code === 'frontage-override-refused')
        .flatMap(i => i.edgeIndices ?? []).filter(i => input.frontageOverride?.[i] === roadId);
      if (lost.length) {
        const frontageOverride = { ...input.frontageOverride };
        for (const i of lost) delete frontageOverride[i];
        res = computeSite({ ...trial, frontageOverride }, false);
      }
    }
    if (!res.ok) return { widthM: w, bestGfaM2: 0, bestFar: 0, towerAllowed: false, lowriseGfaM2: 0, highriseGfaM2: 0 };
    const A = res.designs.find((d) => d.id === 'A');
    const B = res.designs.find((d) => d.id === 'B');
    // A retained candidate can live in C (or a threshold-relaxed A), even
    // when the newly generated B fails. Prefer a confirmed tower for the
    // plotted area and the road threshold in the flip explanation.
    const towers = res.designs.filter(d=>d.feasible && d.isHighRise && d.gfaM2 > 0);
    const checked = towers.filter(d=>roadChecks.every(id=>unchecked.includes(id) || d.checks.find(c=>c.ruleId===id)?.status === 'pass'));
    const tower = bestDesign(checked.length ? checked : towers).design;
    const best = bestDesign(res.designs).design;
    const bestGfaM2 = best?.gfaM2 ?? 0;
    return {
      widthM: w,
      bestGfaM2,
      bestFar: best?.far ?? 0,
      towerAllowed: checked.length > 0 && !unchecked.length,
      ...(checked.length && unchecked.length ? {towerCounterfactual: true} : {}),
      lowriseGfaM2: A && hasUsableMassing(A) ? A.gfaM2 : 0,
      highriseGfaM2: tower?.gfaM2 ?? (B?.feasible ? B.gfaM2 : 0),
    };
  });

  const flips: { what: string; atWidthM: number }[] = [];
  for (let k = 1; k < samples.length; k++) {
    const a = samples[k - 1];
    const b = samples[k];
    if (a.towerAllowed !== b.towerAllowed || a.towerCounterfactual !== b.towerCounterfactual) {
      const p24 = RULES.R24.params;
      const need = b.highriseGfaM2 > p24.largeGfaM2 ? p24.roadMinLargeM : p24.roadMinM;
      flips.push(
        b.towerCounterfactual
          ? { what: `A tower fits the counterfactual at ${formatRoadWidth(b.widthM)} m with ${unchecked.join(', ')} not checked; not confirmed with all road and setback rules.`, atWidthM: b.widthM }
          : b.towerAllowed
          ? { what: `A tower becomes possible at ${formatRoadWidth(b.widthM)} m: the tested scheme fits and satisfies the enabled frontage and setback checks (MR33 ข้อ 2 needs ≥ ${need} m right-of-way).`, atWidthM: b.widthM }
          : { what: `A tower is ${a.towerCounterfactual ? 'no longer fitting the counterfactual' : 'no longer confirmed'} at ${formatRoadWidth(b.widthM)} m: the tested scheme does not fit or its enabled road checks need verification.`, atWidthM: b.widthM },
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
