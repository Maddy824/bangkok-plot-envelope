// Which plot edges front which road.
import type { EdgeInfo, Ring, XY } from './types';
import { ASSUMPTIONS } from './rules';
import { distToSegment } from './polygon';

export interface LocalRoad {
  id: string;
  widthM: number;
  line: XY[]; // centreline polyline in local metres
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

/**
 * Edge i is a frontage of road r if its midpoint is within W/2 + 3 m of r's centreline and
 * its direction is within 20° of the nearest centreline segment. Overrides win.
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
      const r = roads.find((x) => x.id === override[i]);
      if (r) {
        roadId = r.id;
        c = cOf(r);
      }
    } else {
      let best = Infinity;
      for (const r of roads) {
        if (r.line.length < 2) continue;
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
    out.push({ index: i, lengthM, roadId, centerlineDistM: c });
  }
  return out;
}
