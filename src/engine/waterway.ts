// R27 waterway setbacks (MR55 ข้อ 42): keep buildings a required distance from the waterway boundary.
// Water region = a centreline buffered by width/2, or a water-area polygon. Forbidden zone = that region
// buffered by the required distance: 3 m (< 10 m wide), 6 m (≥ 10 m), 12 m (lakes: water polygons > 1 ha).
import { Clipper, JoinType, EndType, type Paths64 } from 'clipper2-ts';
import type { Issue, Ring, WaterwayInput, XY } from './types';
import { RULES } from './rules';
import { SCALE, toPath, union, intersect, pathsToMulti, multiArea, fromPath } from './clip';
import { ringArea, distToSegment } from './polygon';

export const WATER_NEAR_M = 30;
const LAKE_M2 = 10000;

export interface LocalWaterway {
  src: WaterwayInput;
  region: Paths64; // the water itself
  requiredM: number;
  widthM: number; // used for the distance bracket
  isLake: boolean;
}

function perimeter(r: Ring): number {
  let s = 0;
  for (let i = 0; i < r.length; i++) s += Math.hypot(r[(i + 1) % r.length][0] - r[i][0], r[(i + 1) % r.length][1] - r[i][1]);
  return s;
}

export function localWaterway(w: WaterwayInput, toLocal: (p: [number, number]) => XY): LocalWaterway | null {
  const p = RULES.R27.params;
  const ok = (q: unknown): q is [number, number] => Array.isArray(q) && Number.isFinite(q[0]) && Number.isFinite(q[1]);
  if (w.polygon && w.polygon.filter(ok).length >= 3) {
    const ring = w.polygon.filter(ok).map(toLocal);
    const A = Math.abs(ringArea(ring));
    const isLake = w.kind === 'water' && A > LAKE_M2;
    // a small water polygon is treated by its width: the given one, else ≈ 2·area / perimeter (a strip's width)
    const widthM = w.widthM > 0 ? w.widthM : (2 * A) / Math.max(perimeter(ring), 1e-9);
    const requiredM = isLake ? p.lakeM : widthM >= p.wideWaterwayM ? p.wideM : p.narrowM;
    return { src: w, region: union([toPath(ringArea(ring) < 0 ? [...ring].reverse() : ring)]), requiredM, widthM, isLake };
  }
  if (w.line && w.line.filter(ok).length >= 2 && w.widthM > 0) {
    const line = w.line.filter(ok).map(toLocal);
    const region = Clipper.inflatePaths([toPath(line)], (w.widthM / 2) * SCALE, JoinType.Round, EndType.Round);
    return { src: w, region, requiredM: w.widthM >= p.wideWaterwayM ? p.wideM : p.narrowM, widthM: w.widthM, isLake: false };
  }
  return null;
}

export const bufferPaths = (paths: Paths64, d: number): Paths64 => Clipper.inflatePaths(paths, d * SCALE, JoinType.Round, EndType.Polygon);

/** Distance from p to the region boundary (0 inside is not distinguished). */
export function distToPaths(p: XY, paths: Paths64): number {
  let d = Infinity;
  for (const path of paths) {
    const r = fromPath(path);
    for (let i = 0; i < r.length; i++) d = Math.min(d, distToSegment(p, r[i], r[(i + 1) % r.length]));
  }
  return d;
}

export interface WaterAnalysis {
  near: LocalWaterway[]; // within WATER_NEAR_M of the plot
  forbidden: Paths64; // union of forbidden zones of the near waterways (empty if R27 off)
  issues: Issue[];
}

const kindWord = (w: LocalWaterway) => (w.isLake ? 'lake' : w.src.kind);

export function analyseWaterways(ring: Ring, waterways: WaterwayInput[] | undefined, toLocal: (p: [number, number]) => XY, enabled: boolean): WaterAnalysis {
  const out: WaterAnalysis = { near: [], forbidden: [], issues: [] };
  if (!waterways?.length) return out;
  const plot = [toPath(ring)];
  const plotNear = bufferPaths(plot, WATER_NEAR_M);
  const zones: Paths64 = [];
  for (const w of waterways) {
    const lw = localWaterway(w, toLocal);
    if (!lw || !intersect(lw.region, plotNear).length) continue;
    out.near.push(lw);
    const name = w.name || w.id;
    const inWater = multiArea(pathsToMulti(intersect(lw.region, plot), 0.5));
    if (inWater > 0) {
      out.issues.push({ code: 'plot-in-water', severity: inWater >= Math.abs(ringArea(ring)) * 0.99 ? 'error' : 'warning', message: `About ${Math.round(inWater)} m² of the plot lies in ${name} (${kindWord(lw)}). Redraw the plot to exclude the water; nothing can be built on the water.` });
    }
    const zone = bufferPaths(lw.region, lw.requiredM);
    const lost = multiArea(pathsToMulti(intersect(zone, plot), 0.5));
    if (lost > 0 && enabled) {
      const what = lw.isLake ? 'a lake' : `${lw.widthM.toFixed(0)} m wide${w.widthSource === 'default' ? ' (assumed)' : ''}`;
      out.issues.push({ code: 'waterway', severity: 'info', message: `${name} (${kindWord(lw)}, ${what}) is next to the plot: buildings must stay ${lw.requiredM} m from its bank (R27, MR55 ข้อ 42), which takes ${Math.round(lost)} m² of the plot out of the envelope.` });
    }
    if (enabled) zones.push(...zone);
  }
  out.forbidden = zones.length ? union(zones) : [];
  return out;
}

export function waterRuleText(near: LocalWaterway[]): string {
  if (!near.length) return 'No waterway within 30 m';
  return near.map((w) => `${w.requiredM} m from ${w.src.name || w.src.id}`).join('; ');
}
