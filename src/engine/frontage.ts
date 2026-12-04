// Which plot edges front which road.
import type { EdgeInfo, FrontageSpan, Ring, XY } from './types';
import { ASSUMPTIONS } from './rules';
import { distToSegment } from './polygon';

export interface LocalRoad {
  id: string;
  widthM: number;
  line: XY[]; // centreline polyline in local metres
  /** An OSM service lane not in the BMA register: most likely private, so not a public road for R17. */
  privateLane?: boolean;
}

export function nearestSegment(p: XY, line: XY[]): { i: number; d: number } {
  let best = { i: 0, d: Infinity };
  for (let i = 0; i + 1 < line.length; i++) {
    const d = distToSegment(p, line[i], line[i + 1]);
    if (d < best.d) best = { i, d };
  }
  return best;
}

const polyDist = (p: XY, line: XY[]) => nearestSegment(p, line).d;

function angleBetween(a: XY, b: XY, c: XY, d: XY): number {
  const u = Math.atan2(b[1] - a[1], b[0] - a[0]);
  const v = Math.atan2(d[1] - c[1], d[0] - c[0]);
  let t = Math.abs(u - v) % Math.PI;
  if (t > Math.PI / 2) t = Math.PI - t;
  return (t * 180) / Math.PI;
}

export interface FrontageHint {
  edge: number;
  roadId: string;
  centerlineDistM: number;
  widthM: number;
  /** smallest width at which the edge would be detected as a frontage of this road */
  widthNeededM: number;
}

/**
 * Edges that are not a frontage only because of the road's width: a road runs along the edge (direction within
 * frontageAngleDeg) with its centreline within frontageHintM of the edge midpoint, but beyond W/2 + frontageExtraM.
 * Edges the user has set by hand, and private lanes, are skipped. One hint per edge (the nearest such road).
 */
export function frontageHints(ring: Ring, roads: LocalRoad[], edges: EdgeInfo[], override: Record<number, string | null> | undefined): FrontageHint[] {
  const n = ring.length;
  const out: FrontageHint[] = [];
  for (const e of edges) {
    if (e.roadId || (override && Object.prototype.hasOwnProperty.call(override, e.index))) continue;
    const a = ring[e.index];
    const b = ring[(e.index + 1) % n];
    const mid: XY = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    let best: FrontageHint | null = null;
    for (const r of roads) {
      if (r.line.length < 2 || r.privateLane) continue;
      const ns = nearestSegment(mid, r.line);
      if (ns.d > ASSUMPTIONS.frontageHintM || ns.d <= r.widthM / 2 + ASSUMPTIONS.frontageExtraM) continue;
      if (angleBetween(a, b, r.line[ns.i], r.line[ns.i + 1]) > ASSUMPTIONS.frontageAngleDeg) continue;
      if (!best || ns.d < best.centerlineDistM) {
        best = { edge: e.index, roadId: r.id, centerlineDistM: ns.d, widthM: r.widthM, widthNeededM: 2 * (ns.d - ASSUMPTIONS.frontageExtraM) };
      }
    }
    if (best) out.push(best);
  }
  return out;
}

// Clip the projected road stretch to the edge and to the frontage distance band. The
// midpoint heuristic still selects the edge's setback road, but cannot establish R24 length.
function adjoiningSpans(a: XY, b: XY, length: number, roads: LocalRoad[], override: string | null | undefined): FrontageSpan[] {
  if (override === null || length <= 0) return [];
  const ux = (b[0] - a[0]) / length, uy = (b[1] - a[1]) / length;
  const minCos = Math.cos(ASSUMPTIONS.frontageAngleDeg * Math.PI / 180);
  const spans: FrontageSpan[] = [];
  for (const r of roads) {
    if (r.privateLane || (override !== undefined && r.id !== override)) continue;
    const reach = r.widthM / 2 + ASSUMPTIONS.frontageExtraM;
    for (let k = 1; k < r.line.length; k++) {
      const p = r.line[k - 1], q = r.line[k];
      const dx = q[0] - p[0], dy = q[1] - p[1], L = Math.hypot(dx, dy);
      if (!L) continue;
      const cos = (dx * ux + dy * uy) / L;
      if (override === undefined && Math.abs(cos) < minCos) continue;
      const t0 = (p[0] - a[0]) * ux + (p[1] - a[1]) * uy;
      const t1 = t0 + L * cos;
      let lo = Math.max(0, Math.min(t0, t1)), hi = Math.min(length, Math.max(t0, t1));
      if (override === undefined && hi > lo) {
        // Signed distance from the side point a + t*u to the infinite road line.
        const d = (dx * (a[1] - p[1]) - dy * (a[0] - p[0])) / L;
        const slope = (dx * uy - dy * ux) / L;
        if (Math.abs(slope) < 1e-12) {
          if (Math.abs(d) > reach) continue;
        } else {
          const tA = (-reach - d) / slope, tB = (reach - d) / slope;
          lo = Math.max(lo, Math.min(tA, tB));
          hi = Math.min(hi, Math.max(tA, tB));
        }
      }
      if (hi > lo) spans.push({ roadId: r.id, widthM: r.widthM, fromM: lo, toM: hi });
    }
  }
  return spans;
}

/**
 * Edge i is a frontage of public road r if its midpoint is within W/2 + 3 m of r's centreline and
 * its direction is within 20° of the nearest centreline segment. Public-road overrides win.
 * centerlineDistM is the smallest of the midpoint/endpoint distances (conservative for R14).
 */
export function detectFrontage(ring: Ring, roads: LocalRoad[], override: Record<number, string | null> | undefined): EdgeInfo[] {
  const n = ring.length;
  const out: EdgeInfo[] = [];
  for (let i = 0; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    const mid: XY = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const lengthM = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const cOf = (r: LocalRoad) => Math.min(polyDist(mid, r.line), polyDist(a, r.line), polyDist(b, r.line));
    let roadId: string | null = null;
    let c: number | null = null;
    if (override && Object.prototype.hasOwnProperty.call(override, i)) {
      const r = roads.find((x) => x.id === override[i] && !x.privateLane && x.line.length >= 2);
      if (r) {
        roadId = r.id;
        c = cOf(r);
      }
    } else {
      let best = Infinity;
      for (const r of roads) {
        if (r.line.length < 2 || r.privateLane) continue;
        const ns = nearestSegment(mid, r.line);
        if (ns.d > r.widthM / 2 + ASSUMPTIONS.frontageExtraM) continue;
        if (angleBetween(a, b, r.line[ns.i], r.line[ns.i + 1]) > ASSUMPTIONS.frontageAngleDeg) continue;
        if (ns.d < best) {
          best = ns.d;
          roadId = r.id;
          c = cOf(r);
        }
      }
    }
    const marked = override && Object.prototype.hasOwnProperty.call(override, i) ? override[i] : undefined;
    out.push({ index: i, lengthM, roadId, centerlineDistM: c, frontageSpans: adjoiningSpans(a, b, lengthM, roads, marked) });
  }
  return out;
}
