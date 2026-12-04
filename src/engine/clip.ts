// Thin wrapper over clipper2-ts: integer millimetres, multipolygon conversion.
import { Clipper, FillRule, JoinType, EndType, type Path64, type Paths64 } from 'clipper2-ts';
import type { Ring, XY } from './types';
import { ASSUMPTIONS } from './rules';
import { ringArea } from './polygon';

export const SCALE = 1000; // 1 unit = 1 mm
// Topology/fit predicates must resolve sub-mm clearances without moving the legal boundary.
export const FIT_SCALE = 1_000_000; // 1 unit = 1 µm

export function toPath(r: Ring): Path64 {
  return pathAtScale(r, SCALE);
}

export function pathAtScale(r: Ring, scale: number): Path64 {
  return r.map(([x, y]) => ({ x: Math.round(x * scale), y: Math.round(y * scale) }));
}
export function fromPath(p: Path64): Ring {
  return p.map((q) => [q.x / SCALE, q.y / SCALE] as XY);
}
export function multiToPaths(m: Ring[][]): Paths64 {
  const out: Paths64 = [];
  for (const poly of m) for (const r of poly) out.push(toPath(r));
  return out;
}

function pointInRing(p: XY, r: Ring): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i];
    const [xj, yj] = r[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Clipper output paths (outers CCW / holes CW) -> multipolygon, dropping pieces < minPieceM2. */
export function pathsToMulti(paths: Paths64, minAreaM2: number = ASSUMPTIONS.minPieceM2, scale = SCALE): Ring[][] {
  const rings = paths.map(p => p.map(q => [q.x / scale, q.y / scale] as XY)).filter((r) => r.length >= 3);
  const outers = rings.filter((r) => ringArea(r) > 0).map((r) => ({ r, a: ringArea(r), holes: [] as Ring[] }));
  const holes = rings.filter((r) => ringArea(r) < 0);
  outers.sort((a, b) => a.a - b.a);
  for (const h of holes) {
    // a hole vertex can sit on its outer; test the centroid of the hole's first triangle-ish sample
    const probe: XY = [(h[0][0] + h[1][0] + h[2][0]) / 3, (h[0][1] + h[1][1] + h[2][1]) / 3];
    const host = outers.find((o) => pointInRing(h[0], o.r) || pointInRing(probe, o.r));
    if (host) host.holes.push(h);
  }
  return outers
    .filter((o) => o.a + o.holes.reduce((s, h) => s + ringArea(h), 0) >= minAreaM2)
    .sort((a, b) => b.a - a.a)
    .map((o) => [o.r, ...o.holes]);
}

export function multiArea(m: Ring[][]): number {
  let s = 0;
  for (const poly of m) for (const r of poly) s += ringArea(r);
  return s;
}

export const union = (a: Paths64): Paths64 => Clipper.union(a, FillRule.NonZero);
export const difference = (a: Paths64, b: Paths64): Paths64 => Clipper.difference(a, b, FillRule.NonZero);
export const intersect = (a: Paths64, b: Paths64): Paths64 => Clipper.intersect(a, b, FillRule.NonZero);

/** Square-capped strip of half-width d around segment ab (mm paths). */
export function squareStrip(a: XY, b: XY, d: number): Paths64 {
  return Clipper.inflatePaths([toPath([a, b])], d * SCALE, JoinType.Miter, EndType.Square);
}

export function multiIntersect(a: Ring[][], b: Ring[][]): Ring[][] {
  return pathsToMulti(intersect(multiToPaths(a), multiToPaths(b)));
}
export function multiDifference(a: Ring[][], b: Ring[][]): Ring[][] {
  return pathsToMulti(difference(multiToPaths(a), multiToPaths(b)));
}
export function multiUnion(a: Ring[][]): Ring[][] {
  return pathsToMulti(union(multiToPaths(a)));
}
