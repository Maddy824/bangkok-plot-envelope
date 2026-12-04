// R17 height planes and R18 governing road.
// For road r: h_r(p) = slope × (s_r(p) + W_r/2), where s_r is the signed distance from the
// infinite line through r's centreline segment nearest its frontage (positive toward the plot).
// This is 2 × the distance to the far road boundary: a plane.
import type { EdgeInfo, Ring, XY } from './types';
import { RULES, ruleEnabled } from './rules';
import { nearestSegment, type LocalRoad } from './frontage';

export interface Plane {
  roadId: string;
  widthM: number;
  nx: number; // unit normal toward the plot
  ny: number;
  s0: number; // s(p) = nx·x + ny·y + s0
  dirX: number; // road direction (unit)
  dirY: number;
}

/** Linear function f(p) = a·x + b·y + c. */
export interface Lin {
  a: number;
  b: number;
  c: number;
}

export const sDist = (pl: Plane, p: XY) => pl.nx * p[0] + pl.ny * p[1] + pl.s0;
export const planeHeight = (pl: Plane, p: XY) => RULES.R17.params.slope * (sDist(pl, p) + pl.widthM / 2);
export const planeLin = (pl: Plane): Lin => {
  const k = RULES.R17.params.slope;
  return { a: k * pl.nx, b: k * pl.ny, c: k * (pl.s0 + pl.widthM / 2) };
};
/** distance from p to r's near boundary */
const nearDist = (pl: Plane, p: XY) => sDist(pl, p) - pl.widthM / 2;

export function buildPlanes(ring: Ring, edges: EdgeInfo[], roads: LocalRoad[]): Plane[] {
  const out: Plane[] = [];
  const n = ring.length;
  for (const r of roads) {
    const fr = edges.filter((e) => e.roadId === r.id);
    if (!fr.length || r.line.length < 2) continue;
    const e = fr.reduce((a, b) => (b.lengthM > a.lengthM ? b : a));
    const a = ring[e.index];
    const b = ring[(e.index + 1) % n];
    const mid: XY = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const seg = nearestSegment(mid, r.line);
    const q = r.line[seg.i];
    const q2 = r.line[seg.i + 1];
    const L = Math.hypot(q2[0] - q[0], q2[1] - q[1]);
    const dirX = (q2[0] - q[0]) / L;
    const dirY = (q2[1] - q[1]) / L;
    let nx = -dirY;
    let ny = dirX;
    // orient toward the plot centroid side
    const cx = ring.reduce((s, p) => s + p[0], 0) / n;
    const cy = ring.reduce((s, p) => s + p[1], 0) / n;
    if (nx * (cx - q[0]) + ny * (cy - q[1]) < 0) {
      nx = -nx;
      ny = -ny;
    }
    out.push({ roadId: r.id, widthM: r.widthM, nx, ny, s0: -(nx * q[0] + ny * q[1]), dirX, dirY });
  }
  return out;
}

export interface GovPiece {
  plane: Plane;
  region: Ring; // convex, large; pieces partition the plane
}

export interface Governance {
  pieces: GovPiece[];
  widerRoadId: string | null;
  /** boundaries between pieces, as lines f(p) = 0 (for exact envelope splitting) */
  lines: Lin[];
  note: string;
}

function extentAlong(ring: Ring, dx: number, dy: number): number {
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of ring) {
    const t = p[0] * dx + p[1] * dy;
    lo = Math.min(lo, t);
    hi = Math.max(hi, t);
  }
  return hi - lo;
}

/** Clip a convex polygon by the half-plane f(p) ≥ 0 (Sutherland–Hodgman). */
export function clipHalf(poly: Ring, f: Lin): Ring {
  const out: Ring = [];
  const val = (p: XY) => f.a * p[0] + f.b * p[1] + f.c;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    const vp = val(p);
    const vq = val(q);
    if (vp >= 0) out.push(p);
    if ((vp >= 0) !== (vq >= 0)) {
      const t = vp / (vp - vq);
      out.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]);
    }
  }
  return out;
}

export function bigBox(ring: Ring, pad = 2000): Ring {
  const xs = ring.map((p) => p[0]);
  const ys = ring.map((p) => p[1]);
  const x0 = Math.min(...xs) - pad;
  const x1 = Math.max(...xs) + pad;
  const y0 = Math.min(...ys) - pad;
  const y1 = Math.max(...ys) + pad;
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
}

/**
 * R18 (MR55 ข้อ 45–46): with ≥ 2 frontage roads, the widest governs everywhere if, for every
 * other road, it is a corner (directions differ > 45°) with the plot's extent along the narrower
 * road ≤ 60 m, or opposite (near-parallel, on opposite sides, near boundaries ≤ 60 m apart) with the
 * plot's extent along the wider road ≤ 60 m. The plot extent stands in for the building length
 * (conservative: a shorter building could qualify where the plot does not). Otherwise each point
 * takes the plane of the road whose near boundary is nearest.
 */
export function governing(ring: Ring, planes: Plane[], opts: { disabledRules: string[] }): Governance {
  const box = bigBox(ring);
  if (planes.length === 0) return { pieces: [], widerRoadId: null, lines: [], note: 'No height plane (R17 off or no frontage).' };
  if (planes.length === 1) {
    return { pieces: [{ plane: planes[0], region: box }], widerRoadId: null, lines: [], note: `Height plane from the only frontage road.` };
  }
  const p18 = RULES.R18.params;
  const wide = planes.reduce((a, b) => (b.widthM > a.widthM ? b : a));
  const cx = ring.reduce((s, p) => s + p[0], 0) / ring.length;
  const cy = ring.reduce((s, p) => s + p[1], 0) / ring.length;
  let widerOk = ruleEnabled(opts, 'R18');
  for (const o of planes) {
    if (!widerOk || o === wide) continue;
    const cosA = Math.abs(o.dirX * wide.dirX + o.dirY * wide.dirY);
    const angle = (Math.acos(Math.min(1, cosA)) * 180) / Math.PI;
    if (angle > p18.cornerAngleDeg) {
      widerOk = extentAlong(ring, o.dirX, o.dirY) <= p18.maxLengthM;
    } else {
      const opposite = o.nx * wide.nx + o.ny * wide.ny < 0;
      const apart = nearDist(o, [cx, cy]) + nearDist(wide, [cx, cy]);
      widerOk = opposite && apart <= p18.maxApartM && extentAlong(ring, wide.dirX, wide.dirY) <= p18.maxLengthM;
    }
  }
  if (widerOk) {
    return {
      pieces: [{ plane: wide, region: box }],
      widerRoadId: wide.roadId,
      lines: [],
      note: `The wider road (${wide.widthM} m) governs the height plane everywhere (MR55 ข้อ 45–46).`,
    };
  }
  const pieces: GovPiece[] = [];
  const lines: Lin[] = [];
  for (const a of planes) {
    let region = box;
    for (const b of planes) {
      if (a === b) continue;
      // nearDist_b − nearDist_a ≥ 0
      const f: Lin = { a: b.nx - a.nx, b: b.ny - a.ny, c: b.s0 - b.widthM / 2 - (a.s0 - a.widthM / 2) };
      region = clipHalf(region, f);
      if (a.roadId < b.roadId) lines.push(f);
    }
    if (region.length >= 3) pieces.push({ plane: a, region });
  }
  return { pieces, widerRoadId: null, lines, note: 'Each point takes the height plane of the nearest road (MR55 ข้อ 44).' };
}

function inConvex(p: XY, poly: Ring): boolean {
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) < -1e-9) return false;
  }
  return true;
}

/** Governing plane at p (the nearest-road piece containing p; ties take the lower). */
export function planeAt(g: Governance, p: XY): Plane | null {
  let best: Plane | null = null;
  let bh = Infinity;
  for (const pc of g.pieces) {
    if (!inConvex(p, pc.region)) continue;
    const h = planeHeight(pc.plane, p);
    if (h < bh) {
      bh = h;
      best = pc.plane;
    }
  }
  return best;
}

/** Allowed highest point at p: min(governing plane, cap). */
export function ceilingAt(g: Governance, p: XY, cap: number): number {
  const pl = planeAt(g, p);
  return pl ? Math.min(cap, planeHeight(pl, p)) : cap;
}
