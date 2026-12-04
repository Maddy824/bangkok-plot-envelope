// Per-edge setbacks: required distance d_i per plot edge, and the footprint left after
// removing every edge's forbidden zone (mitred quad ∪ square-capped strip) from the plot.
import type { Ring, XY } from './types';
import { RULES, ruleEnabled } from './rules';
import { toPath, pathsToMulti, union, difference, squareStrip, multiArea } from './clip';
import type { Paths64 } from 'clipper2-ts';

export { multiArea };

export type Regime = 'lowrise' | 'highrise';

/**
 * R14 road setback, measured from the plot edge, given the right-of-way W and the
 * distance c from the edge to the road centreline. The taller-building bracket
 * applies to the whole scheme only if it exceeds 2 storeys or 8 m.
 */
export function roadSetback(W: number, c: number, tallBuilding = true): number {
  const p = RULES.R14.params;
  if (!tallBuilding) return Math.max(0, (W < p.smallW ? p.smallFromCentreM : W / 2) - c);
  if (W < p.narrowW) return Math.max(0, p.narrowFromCentreM - c);
  const fromBoundary = c - W / 2;
  if (W <= p.wideW) return Math.max(0, W * p.midFraction - fromBoundary);
  return Math.max(0, p.wideFromBoundaryM - fromBoundary);
}

export interface EdgeRoad {
  roadId: string | null;
  centerlineDistM: number | null;
  widthM: number | null;
}

export interface SetbackOpts {
  disabledRules: string[];
  blankWallEdges: number[];
}

/**
 * Required distance for each edge, for the part of the building whose top is at zTop.
 * Low-rise: R14 on road edges; R21 (2 m ≤ 9 m, 3 m above) or R22 blank walls (1 m ≤ 15 m, 2 m above).
 * High-rise: ≥6 m from the actual road boundary and drawn plot boundary (R23), at all heights.
 */
export function edgeDistances(edges: EdgeRoad[], regime: Regime, zTop: number, opts: SetbackOpts, tallBuilding = regime === 'highrise' || zTop > RULES.R14.params.smallHeightM): number[] {
  const r21 = RULES.R21.params;
  const r22 = RULES.R22.params;
  return edges.map((e, i) => {
    let d: number;
    if (e.roadId !== null && e.widthM !== null && e.centerlineDistM !== null) {
      d = ruleEnabled(opts, 'R14') ? roadSetback(e.widthM, e.centerlineDistM, tallBuilding) : 0;
    } else if (opts.blankWallEdges.includes(i)) {
      d = ruleEnabled(opts, 'R22') ? (zTop <= r22.lowM ? r22.lowSetback : r22.highSetback) : 0;
    } else {
      d = ruleEnabled(opts, 'R21') ? (zTop <= r21.lowM ? r21.lowSetback : r21.midSetback) : 0;
    }
    if (regime === 'highrise' && ruleEnabled(opts, 'R23')) {
      const overlap = e.roadId !== null && e.widthM !== null && e.centerlineDistM !== null
        ? Math.max(0, e.widthM / 2 - e.centerlineDistM) : 0;
      d = Math.max(d, RULES.R23.params.setbackM + overlap);
    }
    return d;
  });
}

const sub = (a: XY, b: XY): XY => [a[0] - b[0], a[1] - b[1]];
const add = (a: XY, b: XY): XY => [a[0] + b[0], a[1] + b[1]];
const mul = (a: XY, k: number): XY => [a[0] * k, a[1] * k];
const dot = (a: XY, b: XY) => a[0] * b[0] + a[1] * b[1];
const cross = (a: XY, b: XY) => a[0] * b[1] - a[1] * b[0];

function lineX(p: XY, u: XY, q: XY, v: XY): XY | null {
  const den = cross(u, v);
  if (Math.abs(den) < 1e-9) return null;
  const t = cross(sub(q, p), v) / den;
  return add(p, mul(u, t));
}

/** Forbidden zones of all edges (mm paths): mitred quads ∪ square-capped strips. */
export function forbiddenZones(ring: Ring, d: number[]): Paths64 {
  const n = ring.length;
  const u: XY[] = [];
  const nrm: XY[] = [];
  for (let i = 0; i < n; i++) {
    const v = sub(ring[(i + 1) % n], ring[i]);
    const L = Math.hypot(v[0], v[1]);
    u.push([v[0] / L, v[1] / L]);
    nrm.push([-v[1] / L, v[0] / L]); // inward for a CCW ring
  }
  // corner point at vertex i for edge `own` (i-1 or i): mitre where exact, step otherwise
  const corner = (i: number, own: number): XY => {
    const prev = (i - 1 + n) % n;
    const step = add(ring[i], mul(nrm[own], d[own]));
    const c = cross(u[prev], u[i]);
    if (Math.abs(c) < 1e-9) return step; // parallel adjacent edges: step
    const m = lineX(add(ring[i], mul(nrm[prev], d[prev])), u[prev], add(ring[i], mul(nrm[i], d[i])), u[i]);
    if (!m) return step;
    // reflex corner: cap long mitres (the strips' square caps cover the corner)
    if (c < 0 && Math.hypot(m[0] - ring[i][0], m[1] - ring[i][1]) > 4 * Math.max(d[prev], d[i], 1e-9)) return step;
    return m;
  };
  const zones: Paths64 = [];
  for (let i = 0; i < n; i++) {
    if (d[i] <= 0) continue;
    const j = (i + 1) % n;
    const a = ring[i];
    const b = ring[j];
    const s = corner(i, i);
    const e = corner(j, i);
    let quad: Ring;
    if (dot(sub(e, s), u[i]) < 0) {
      const x = lineX(a, sub(s, a), b, sub(e, b));
      quad = x ? [a, b, x] : [a, b];
    } else quad = [a, b, e, s];
    if (quad.length >= 3) zones.push(toPath(quad));
    zones.push(...squareStrip(a, b, d[i]));
  }
  return zones;
}

/** Plot (CCW) minus every edge's forbidden zone. Multipolygon; pieces < 1 m² dropped. */
export function setbackFootprint(ring: Ring, d: number[]): Ring[][] {
  const zones = forbiddenZones(ring, d);
  if (zones.length === 0) return pathsToMulti([toPath(ring)]);
  return pathsToMulti(difference([toPath(ring)], union(zones)));
}
