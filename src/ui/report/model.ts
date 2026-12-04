// Plain derivations for the study sheet (no React): grouped floor schedules, envelope footprints,
// checklist counts, the rules worth printing.
import { BUILDING_TYPES } from '../../engine/rules';
import { type CheckStatus, type Design, type Envelope, type Floor, type FloorUse, type Ring, type RuleEval, type SiteResult } from '../../engine';

const ringArea = (r: Ring) => {
  let a = 0;
  for (let i = 0; i < r.length; i++) {
    const p = r[i];
    const q = r[(i + 1) % r.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return Math.abs(a / 2);
};
const polysArea = (polys: Ring[][]) => polys.reduce((s, [outer, ...holes]) => s + ringArea(outer) - holes.reduce((h, r) => h + ringArea(r), 0), 0);

/** Footprint the envelope allows at ground level (its lowest tier). */
export function groundFootprint(e: Envelope): number {
  const t = [...e.tiers].sort((a, b) => a.zFrom - b.zFrom)[0];
  return t ? polysArea(t.polygons) : 0;
}

/** Floor names as the panel shows them: G, then 2, 3, … (Thai counting: the ground floor is floor 1). */
export const floorName = (index: number) => (index === 0 ? 'G' : String(index + 1));

export interface FloorGroup {
  first: Floor;
  last: Floor;
  use: FloorUse;
  count: number;
  minArea: number;
  maxArea: number;
  total: number;
}

/** Consecutive floors of the same use, bottom up. The group totals add up to the scheme's GFA. */
export function groupFloors(floors: Floor[]): FloorGroup[] {
  const out: FloorGroup[] = [];
  for (const f of [...floors].sort((a, b) => a.index - b.index)) {
    const g = out[out.length - 1];
    if (g && g.use === f.use && g.last.index === f.index - 1) {
      g.last = f;
      g.count += 1;
      g.minArea = Math.min(g.minArea, f.areaM2);
      g.maxArea = Math.max(g.maxArea, f.areaM2);
      g.total += f.areaM2;
    } else {
      out.push({ first: f, last: f, use: f.use, count: 1, minArea: f.areaM2, maxArea: f.areaM2, total: f.areaM2 });
    }
  }
  return out;
}

export function checkCounts(d: Design): Record<CheckStatus, number> {
  const c = { pass: 0, warn: 0, fail: 0 };
  for (const x of d.checks) c[x.status] += 1;
  return c;
}

/** Rules that bear on this plot, plus any the user switched off (so the sheet says so). */
export function rulesToPrint(result: SiteResult, noWaterData: boolean): RuleEval[] {
  return result.rules
    .map((r) => (r.id === 'R27' && noWaterData ? { ...r, value: 'Not checked: no waterway data here', applies: true } : r))
    .filter((r) => r.applies || !r.enabled);
}

export function buildingTypeLabel(t: string): string {
  return (BUILDING_TYPES as Record<string, { label: { en: string } } | undefined>)[t]?.label.en ?? t;
}

export const CONFIDENCE_WORD: Record<RuleEval['confidence'], string> = { H: 'High', M: 'Medium', L: 'Low' };

export const USE_LABEL: Record<FloorUse, string> = {
  lobby: 'Lobby',
  parking: 'Parking',
  residential: 'Residential',
  office: 'Office',
  amenity: 'Amenity',
};

/** Largest-remainder rounding keeps integer group areas reconciled with the
 * authoritative scheme GFA, not a re-sum in a different floating-point order. */
export function roundedGroupAreas(groups: { total: number }[], gfaM2: number): number[] {
  const values = groups.map(g => Math.floor(g.total));
  const target = Math.round(gfaM2);
  const ranked = groups.map((g,i) => ({ i, fraction: g.total - values[i] })).sort((a,b) => b.fraction - a.fraction || a.i - b.i);
  const remainder = target - values.reduce((s,v) => s + v, 0);
  for (const { i } of ranked.slice(0, remainder)) values[i]++;
  return values;
}

/** Reserve two CSS pixels against print pagination / fractional-mm rounding. */
// Print layout measures a few pixels differently from the screen; keep about 6 mm spare so the sheet never spills.
export const printScale = (height: number, printable: number) => height > 0 ? Math.min(1, (printable - 24) / height) : 1;
