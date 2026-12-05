// Massing helpers: floor plates cut from the envelope's allowed region (EnvModel.regionAt) by a
// plate "mask" (a bar, twin bars, a perimeter ring, or the whole region), trimmed by half-plane cuts.
// All values in MASSING are design assumptions, not law (labelled as such in the UI).
import { Clipper, EndType, JoinType, type Paths64 } from 'clipper2-ts';
import type { Ring, XY } from './types';
import { ASSUMPTIONS } from './rules';
import { SCALE, intersect, difference, multiToPaths, pathsToMulti, toPath } from './clip';
import { ringArea } from './polygon';

export const MASSING = {
  /** Assumption: no point of a habitable plate more than this from a facade (daylight), i.e. ≤ 24 m double-aspect depth. */
  maxFacadeDistM: 12,
  /** Assumption: a courtyard is at least this wide, else it is not a facade. */
  minCourtM: 12,
  /** Assumption: plate depths tried for bars (double-aspect). */
  barDepthsM: [24, 20] as const,
  /** Assumption: the smallest plate worth building (lift core, stairs, units around it). */
  minPlateM2: ASSUMPTIONS.minTowerPlateM2,
  /** Orientations searched (plot-edge directions, see candidateAngles). */
  maxAngles: 3,
} as const;

export const pathsArea = (p: Paths64): number => Clipper.areaPaths(p) / (SCALE * SCALE);

/** Mean width of a connected floor part (holes reduce area and add perimeter).
 * Unlike an axis-aligned bounding box, 2A/P is invariant to rotation.
 * This is only a degeneracy check, not a minimum local clear width. */
export function meanPlateWidthM(poly: Ring[]): number {
  let area = 0, perimeter = 0;
  for (let i = 0; i < poly.length; i++) {
    const r = poly[i];
    area += (i === 0 ? 1 : -1) * Math.abs(ringArea(r));
    for (let j = 0; j < r.length; j++) {
      const a = r[j], b = r[(j + 1) % r.length];
      perimeter += Math.hypot(b[0] - a[0], b[1] - a[1]);
    }
  }
  return perimeter > 0 ? 2 * Math.max(0, area) / perimeter : 0;
}

/** Reject the entire candidate floor if any connected part is degenerate.
 * Never carve, reshape or remove just part of an accepted floor. */
export const wholePlateOK = (polygons: Ring[][]): boolean =>
  polygons.every(poly => meanPlateWidthM(poly) >= ASSUMPTIONS.minPlateMeanWidthM);

/** Offset by d metres (negative = inward). Round joins measure true distance; mitred joins keep corners square. */
export function offsetPaths(p: Paths64, d: number, round = false): Paths64 {
  if (!p.length) return [];
  return Clipper.inflatePaths(p, d * SCALE, round ? JoinType.Round : JoinType.Miter, EndType.Polygon, 4, 50);
}

/** Points of a multipolygon farther than d from its boundary (outer and holes). */
export function deflate(m: Ring[][], d: number): Ring[][] {
  return pathsToMulti(offsetPaths(multiToPaths(m), -d, true), 0);
}

/** Daylight test: every point within MASSING.maxFacadeDistM of the plate's boundary. */
export function daylightOK(p: Paths64): boolean {
  return pathsArea(offsetPaths(p, -(MASSING.maxFacadeDistM + 0.01), true)) < 0.5;
}

export interface Frame {
  u: XY;
  v: XY;
  angle: number;
}
export const frameOf = (angle: number): Frame => ({ angle, u: [Math.cos(angle), Math.sin(angle)], v: [-Math.sin(angle), Math.cos(angle)] });
const dot = (p: XY, d: XY) => p[0] * d[0] + p[1] * d[1];

/** Range of p·dir over a set of paths. */
export function extent(p: Paths64, dir: XY): [number, number] {
  let lo = Infinity, hi = -Infinity;
  for (const path of p) for (const q of path) {
    const t = (q.x * dir[0] + q.y * dir[1]) / SCALE;
    if (t < lo) lo = t;
    if (t > hi) hi = t;
  }
  return [lo, hi];
}

/** The strip {p : a ≤ p·dir ≤ b} as a big rectangle around the plot. */
export function strip(ring: Ring, dir: XY, a: number, b: number): Paths64 {
  const c = ring.reduce((s, p) => [s[0] + p[0] / ring.length, s[1] + p[1] / ring.length], [0, 0]);
  let R = 0;
  for (const p of ring) R = Math.max(R, Math.hypot(p[0] - c[0], p[1] - c[1]));
  R += 50;
  const w: XY = [-dir[1], dir[0]];
  const cd = dot(c as XY, w);
  const pt = (s: number, t: number): XY => [dir[0] * s + w[0] * t, dir[1] * s + w[1] * t];
  return [toPath([pt(a, cd - R), pt(b, cd - R), pt(b, cd + R), pt(a, cd + R)])];
}

/** Keep the part of p with p·dir ≥ s (fromLow) or ≤ s, cut so its area ≤ maxArea (binary search). */
export function trimToArea(ring: Ring, p: Paths64, dir: XY, maxArea: number, fromLow: boolean): Paths64 {
  const total = pathsArea(p);
  if (total <= maxArea) return p;
  if (maxArea <= 0) return [];
  const [lo, hi] = extent(p, dir);
  const cut = (s: number) => intersect(p, fromLow ? strip(ring, dir, s, hi + 1) : strip(ring, dir, lo - 1, s));
  let a = fromLow ? lo : hi; // keeps everything
  let b = fromLow ? hi : lo; // keeps nothing
  let best: Paths64 = [];
  for (let k = 0; k < 18 && Math.abs(b - a) > 0.01; k++) {
    const m = (a + b) / 2;
    const c = cut(m);
    if (pathsArea(c) <= maxArea) { best = c; b = m; } else a = m;
  }
  return best;
}

/** Morphological opening: removes parts narrower than 2r. */
export function opening(p: Paths64, r: number): Paths64 {
  return offsetPaths(offsetPaths(p, -r), r);
}

export const inter = (a: Paths64, b: Paths64) => (a.length && b.length ? intersect(a, b) : []);
export const minus = (a: Paths64, b: Paths64) => (b.length ? difference(a, b) : a);
export { pathsToMulti };
