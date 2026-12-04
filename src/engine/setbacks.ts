// Per-edge setbacks: required distance d_i per plot edge, and the footprint left after
// removing every edge's forbidden zone (mitred quad ∪ square-capped strip) from the plot.
import type { FrontageSpan, Ring, XY } from './types';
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
  lengthM?: number;
  frontageSpans?: FrontageSpan[];
}

/** Partition a road-labelled edge into measured road stretches and uncovered
 * neighbouring land. Manual labels do not change any measured road
 * stretches or their setbacks. Legacy callers without span data supply a whole-edge frontage. */
export interface SetbackStretch {
  fromM: number;
  toM: number;
  requiredM: number;
  road: boolean;
}
export function roadSetbackStretches(e: EdgeRoad, tall: boolean): SetbackStretch[] {
  if (e.widthM === null || e.centerlineDistM === null) return [];
  const length = e.lengthM ?? 0;
  const spans = e.frontageSpans ?? [];
  if (!spans.length) return [{ fromM: 0, toM: length, requiredM: e.frontageSpans === undefined ? roadSetback(e.widthM,e.centerlineDistM,tall) : 0, road:e.frontageSpans === undefined }];
  const points = [...new Set([0, length, ...spans.flatMap(s => [s.fromM, s.toM])])].sort((a,b)=>a-b);
  return points.slice(1).flatMap((toM,i) => {
    const fromM = points[i];
    if (toM - fromM < 1e-6) return [];
    const mid = (fromM + toM) / 2;
    const covering = spans.filter(s => s.fromM <= mid && s.toM >= mid);
    return [{ fromM, toM, requiredM: covering.length ? Math.max(...covering.map(s => roadSetback(s.widthM, s.distanceM ?? e.centerlineDistM!, tall))) : 0, road: covering.length > 0 }];
  });
}

export interface SetbackOpts {
  disabledRules: string[];
  blankWallEdges: number[];
}

function neighbourDistance(i: number, zTop: number, opts: SetbackOpts): number {
  const r21 = RULES.R21.params, r22 = RULES.R22.params;
  return opts.blankWallEdges.includes(i)
    ? ruleEnabled(opts,'R22') ? (zTop <= r22.lowM ? r22.lowSetback : r22.highSetback) : 0
    : ruleEnabled(opts,'R21') ? (zTop <= r21.lowM ? r21.lowSetback : r21.midSetback) : 0;
}

/** Actual per-stretch distances, including unfronted land and the R23 minimum. */
export function setbackStretches(e: EdgeRoad, i: number, regime: Regime, zTop: number, opts: SetbackOpts, tall: boolean): SetbackStretch[] {
  const s = roadSetbackStretches(e,tall);
  const highMin = regime === 'highrise' && ruleEnabled(opts,'R23')
    ? RULES.R23.params.setbackM + Math.max(0,(e.widthM ?? 0)/2-(e.centerlineDistM ?? 0)) : 0;
  const side = neighbourDistance(i,zTop,opts);
  if (!s.length) return [{fromM:0,toM:e.lengthM ?? 0,road:false,requiredM:Math.max(highMin,side)}];
  return s.map(st=>({...st,requiredM:Math.max(highMin,st.road ? ruleEnabled(opts,'R14') ? st.requiredM : 0 : side)}));
}

/** Maximum required distance on each edge, for summary and uniform base. */
export function edgeDistances(edges: EdgeRoad[], regime: Regime, zTop: number, opts: SetbackOpts, tallBuilding = regime === 'highrise' || zTop > RULES.R14.params.smallHeightM): number[] {
  return edges.map((e,i)=>Math.max(...setbackStretches(e,i,regime,zTop,opts,tallBuilding).map(s=>s.requiredM)));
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

/** Variable setbacks keep the uniform minimum (mitred at plot corners) plus
 * the extra inset on each measured road or neighbouring-land interval. */
export function stretchStrip(ring: Ring, i: number, fromM: number, toM: number, d: number): Ring {
  const a = ring[i], b = ring[(i + 1) % ring.length];
  const length = Math.hypot(b[0]-a[0], b[1]-a[1]);
  const u: XY = [(b[0]-a[0])/length,(b[1]-a[1])/length];
  const normal: XY = [-u[1],u[0]];
  // Square caps at every interval endpoint, as for whole-edge setbacks.
  // An unfronted endpoint is still neighbouring land, even on the road side
  // of the perpendicular strip.
  const p = add(a,mul(u,fromM-d)), q = add(a,mul(u,toM+d));
  return [add(p,mul(normal,-d)),add(q,mul(normal,-d)),add(q,mul(normal,d)),add(p,mul(normal,d))];
}

export function setbackFootprintByStretch(ring: Ring, edges: EdgeRoad[], d: number[], regime: Regime, opts: SetbackOpts, tall: boolean, zTop: number): Ring[][] {
  const base = [...d];
  const extra: Paths64 = [];
  for (let i=0;i<edges.length;i++) {
    const stretches = setbackStretches(edges[i],i,regime,zTop,opts,tall);
    if (stretches.length < 2) continue;
    const min = Math.min(...stretches.map(s=>s.requiredM));
    if (min >= d[i]-1e-9) continue;
    base[i] = min;
    for (const s of stretches) if (s.requiredM > min) extra.push(toPath(stretchStrip(ring,i,s.fromM,s.toM,s.requiredM)));
  }
  if (!extra.length) return setbackFootprint(ring,d);
  return pathsToMulti(difference([toPath(ring)],union([...forbiddenZones(ring,base),...extra])));
}
