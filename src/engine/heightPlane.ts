// R17 height planes and R18 governing road.
// For road r: h_r(p) = slope × (s_r(p) + W_r/2), where s_r is the signed distance from the
// infinite line through r's centreline segment nearest its frontage (or, for a road the plot does
// not front, nearest the plot), positive toward the plot.
// This is 2 × the distance to the far road boundary: a plane.
import type { EdgeInfo, Ring, XY } from './types';
import { ASSUMPTIONS, RULES, ruleEnabled } from './rules';
import { nearestSegment, type LocalRoad } from './frontage';
import { distToSegment } from './polygon';

export interface Plane {
  roadId: string;
  widthM: number;
  nx: number; // unit normal toward the plot
  ny: number;
  s0: number; // s(p) = nx·x + ny·y + s0
  dirX: number; // road direction (unit)
  dirY: number;
  /** The plot fronts this road (MR55 ข้อ 45–46 apply only between such roads). */
  frontage: boolean;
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

/** Index and distance of the centreline segment nearest the plot boundary. */
function segmentNearestRing(ring: Ring, line: XY[]): { i: number; d: number } {
  let best = { i: 0, d: Infinity };
  const n = ring.length;
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i];
    const b = line[i + 1];
    let d = Infinity;
    for (let k = 0; k < n; k++) {
      const p = ring[k];
      const q = ring[(k + 1) % n];
      d = Math.min(d, distToSegment(p, a, b), distToSegment(a, p, q), distToSegment(b, p, q));
    }
    if (d < best.d) best = { i, d };
  }
  return best;
}

/**
 * One plane per road that can govern R17 (MR55 ข้อ 44: the far boundary of the public road nearest the building):
 * - every frontage road, anchored on the centreline segment nearest its longest frontage edge;
 * - every other public road (not `privateLane`) whose centreline comes within ASSUMPTIONS.planeRoadMaxM of the plot,
 *   anchored on the segment nearest the plot, if the straight line through that segment keeps the whole plot
 *   outside the extended right-of-way (a road pointing at the plot, e.g. a dead end, is not used).
 */
export function buildPlanes(ring: Ring, edges: EdgeInfo[], roads: LocalRoad[]): Plane[] {
  const out: Plane[] = [];
  const n = ring.length;
  const cx = ring.reduce((s, p) => s + p[0], 0) / n;
  const cy = ring.reduce((s, p) => s + p[1], 0) / n;
  const make = (r: LocalRoad, i: number, frontage: boolean): Plane => {
    const q = r.line[i];
    const q2 = r.line[i + 1];
    const L = Math.hypot(q2[0] - q[0], q2[1] - q[1]);
    const dirX = (q2[0] - q[0]) / L;
    const dirY = (q2[1] - q[1]) / L;
    let nx = -dirY;
    let ny = dirX;
    // orient toward the plot centroid side
    if (nx * (cx - q[0]) + ny * (cy - q[1]) < 0) {
      nx = -nx;
      ny = -ny;
    }
    return { roadId: r.id, widthM: r.widthM, nx, ny, s0: -(nx * q[0] + ny * q[1]), dirX, dirY, frontage };
  };
  for (const r of [...roads].sort((a,b) => a.id.localeCompare(b.id))) {
    if (r.line.length < 2 || r.privateLane) continue;
    const fr = edges.filter((e) => e.roadId === r.id || e.frontageSpans?.some(s => s.roadId === r.id));
    if (fr.length) {
      // A bend can front two equally long sides. Anchor ties by geometry,
      // not the first edge in the ring's winding/start order.
      const e = fr.reduce((a,b) => {
        if (Math.abs(b.lengthM-a.lengthM)>1e-6) return b.lengthM>a.lengthM ? b : a;
        const p=ring[a.index], q=ring[b.index];
        return q[0]<p[0] || (q[0]===p[0] && q[1]<p[1]) ? b : a;
      });
      const a = ring[e.index];
      const b = ring[(e.index + 1) % n];
      out.push(make(r, nearestSegment([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], r.line).i, true));
      continue;
    }
    const seg = segmentNearestRing(ring, r.line);
    if (seg.d > ASSUMPTIONS.planeRoadMaxM) continue;
    const pl = make(r, seg.i, false);
    const inside = r.widthM / 2 - RULES.R14.params.inRoadToleranceM;
    if (ring.some((p) => sDist(pl, p) < inside)) continue;
    out.push(pl);
  }
  // Several OSM ways can describe one straight road. Merge geometrically identical
  // planes before applying R18; retain the frontage identity if one exists.
  const unique: Plane[] = [];
  for (const pl of out) {
    const same = unique.findIndex(p => Math.abs(p.nx - pl.nx) < 1e-8 && Math.abs(p.ny - pl.ny) < 1e-8 &&
      Math.abs(p.s0 - pl.s0) < 1e-6 && p.widthM === pl.widthM);
    if (same < 0) unique.push(pl);
    else if (pl.frontage && !unique[same].frontage) unique[same] = pl;
  }
  return unique;
}

export interface GovPiece {
  plane: Plane;
  region: Ring; // convex, large; pieces partition the plane
  /** R18 where a fronted road's plane was replaced by the wider fronted road's (MR55 ข้อ 45–46), else R17. */
  ruleId: 'R17' | 'R18';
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

/** The wider fronted road if MR55 ข้อ 45–46 hand the plane to it (see `governing`), else null. */
function widerFronted(ring: Ring, front: Plane[], opts: { disabledRules: string[] }): Plane | null {
  if (front.length < 2 || !ruleEnabled(opts, 'R18')) return null;
  const p18 = RULES.R18.params;
  // Inclusive geometric lengths, at the mm resolution of the local frame.
  // Road widths and the R17/R18 vertical check retain their own exact tests.
  const lengthResolutionM = 0.001;
  const wide = front.reduce((a, b) => (b.widthM > a.widthM ? b : a));
  // A wider-road exemption requires a strictly wider road.
  if (front.some(p => p !== wide && p.widthM === wide.widthM)) return null;
  const cx = ring.reduce((s, p) => s + p[0], 0) / ring.length;
  const cy = ring.reduce((s, p) => s + p[1], 0) / ring.length;
  for (const o of front) {
    if (o === wide) continue;
    const cosA = Math.abs(o.dirX * wide.dirX + o.dirY * wide.dirY);
    const angle = (Math.acos(Math.min(1, cosA)) * 180) / Math.PI;
    let ok: boolean;
    if (angle > p18.cornerAngleDeg) {
      ok = extentAlong(ring, o.dirX, o.dirY) <= p18.maxLengthM + lengthResolutionM;
    } else {
      const opposite = o.nx * wide.nx + o.ny * wide.ny < 0;
      const apart = nearDist(o, [cx, cy]) + nearDist(wide, [cx, cy]);
      ok = opposite && apart <= p18.maxApartM + lengthResolutionM && extentAlong(ring, wide.dirX, wide.dirY) <= p18.maxLengthM + lengthResolutionM;
    }
    if (!ok) return null;
  }
  return wide;
}

/**
 * Each point takes the plane of the road whose near boundary is nearest (MR55 ข้อ 44), among all planes from
 * `buildPlanes` (frontage roads and nearby public roads the plot does not front).
 * R18 (MR55 ข้อ 45–46), only between roads the plot fronts: with ≥ 2 frontage roads, the widest replaces the
 * others wherever they are nearest if, for every other frontage road, it is a corner (directions differ > 45°)
 * with the plot's extent along the narrower road ≤ 60 m, or opposite (near-parallel, on opposite sides, near
 * boundaries ≤ 60 m apart) with the plot's extent along the wider road ≤ 60 m. The plot extent stands in for
 * the building length (conservative: a shorter building could qualify where the plot does not).
 */
export function governing(ring: Ring, planes: Plane[], opts: { disabledRules: string[] }): Governance {
  const box = bigBox(ring);
  if (planes.length === 0) return { pieces: [], widerRoadId: null, lines: [], note: 'No height plane (R17 off or no road).' };
  const wide = widerFronted(ring, planes.filter((p) => p.frontage), opts);
  const gov = (p: Plane) => (wide && p.frontage ? wide : p);
  const ruleOf = (p: Plane): 'R17' | 'R18' => (wide && p.frontage ? 'R18' : 'R17');
  const widerRoadId = wide?.roadId ?? null;
  if (new Set(planes.map(gov)).size === 1) {
    const note = wide ? `The wider road (${wide.widthM} m) governs the height plane everywhere (MR55 ข้อ 45–46).` : 'Height plane from the only road that governs here.';
    return { pieces: [{ plane: gov(planes[0]), region: box, ruleId: ruleOf(planes[0]) }], widerRoadId, lines: [], note };
  }
  const pieces: GovPiece[] = [];
  const lines: Lin[] = [];
  for (const a of planes) {
    let region = box;
    for (const b of planes) {
      if (a === b) continue;
      // nearDist_b − nearDist_a ≥ 0
      const f: Lin = { a: b.nx - a.nx, b: b.ny - a.ny, c: b.s0 - b.widthM / 2 - (a.s0 - a.widthM / 2) };
      if (Math.abs(f.a) < 1e-8 && Math.abs(f.b) < 1e-8 && Math.abs(f.c) < 1e-6) {
        // Equal near-boundary fields: ties take the lower height; equal heights take one ID.
        const ha = planeLin(gov(a)), hb = planeLin(gov(b));
        const lower = { a: hb.a - ha.a, b: hb.b - ha.b, c: hb.c - ha.c };
        if (Math.abs(lower.a) < 1e-8 && Math.abs(lower.b) < 1e-8 && Math.abs(lower.c) < 1e-6) {
          if (a.roadId > b.roadId) { region = []; break; }
        } else {
          region = clipHalf(region, lower);
          if (a.roadId < b.roadId) lines.push(lower);
        }
        continue;
      }
      region = clipHalf(region, f);
      if (a.roadId < b.roadId && gov(a) !== gov(b)) lines.push(f);
    }
    if (region.length >= 3) pieces.push({ plane: gov(a), region, ruleId: ruleOf(a) });
  }
  const note = wide
    ? `The wider road (${wide.widthM} m) governs the height plane next to the roads the plot fronts (MR55 ข้อ 45–46); elsewhere each point takes the nearest public road (ข้อ 44).`
    : 'Each point takes the height plane of the nearest public road (MR55 ข้อ 44).';
  return { pieces, widerRoadId, lines, note };
}

function inConvex(p: XY, poly: Ring): boolean {
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) < -1e-9) return false;
  }
  return true;
}

/** Governing piece at p (the nearest-road piece containing p; ties take the lower). */
export function pieceAt(g: Governance, p: XY): GovPiece | null {
  let best: GovPiece | null = null;
  let bh = Infinity;
  for (const pc of g.pieces) {
    if (!inConvex(p, pc.region)) continue;
    const h = planeHeight(pc.plane, p);
    if (h < bh) {
      bh = h;
      best = pc;
    }
  }
  return best;
}

/** Governing plane at p. */
export function planeAt(g: Governance, p: XY): Plane | null {
  return pieceAt(g, p)?.plane ?? null;
}

/** Allowed highest point at p: min(governing plane, cap). */
export function ceilingAt(g: Governance, p: XY, cap: number): number {
  const pl = planeAt(g, p);
  return pl ? Math.min(cap, planeHeight(pl, p)) : cap;
}
