// Massing helpers: floor plates cut from the envelope's allowed region (EnvModel.regionAt) by a
// plate "mask" (a bar, twin bars, a perimeter ring, or the whole region), trimmed by half-plane cuts.
// All values in MASSING are design assumptions, not law (labelled as such in the UI).
import { Clipper, EndType, JoinType, type Paths64 } from 'clipper2-ts';
import type { Ring, XY } from './types';
import { ASSUMPTIONS } from './rules';
import { SCALE, FIT_SCALE, intersect, difference, multiToPaths, pathsToMulti, pathAtScale, toPath } from './clip';
import { ringArea } from './polygon';

export const MASSING = {
  /** Assumption: no point of a habitable plate more than this from a facade (daylight), i.e. ≤ 24 m double-aspect depth. */
  maxFacadeDistM: 12,
  /** Assumption: a courtyard is at least this wide, else it is not a facade. */
  minCourtM: 12,
  /** Assumption: plate depths tried for bars (double-aspect). */
  barDepthsM: [24, 20] as const,
  /** Assumption: the smallest plate worth building (lift core, stairs, units around it). */
  minPlateM2: ASSUMPTIONS.minPlateM2,
  /** Orientations searched (plot-edge directions, see candidateAngles). */
  maxAngles: 3,
} as const;

export const pathsArea = (p: Paths64): number => Clipper.areaPaths(p) / (SCALE * SCALE);

/** Offset by d metres (negative = inward). Round joins measure true distance; mitred joins keep corners square. */
export function offsetPaths(p: Paths64, d: number, round = false): Paths64 {
  if (!p.length) return [];
  return Clipper.inflatePaths(p, d * SCALE, round ? JoinType.Round : JoinType.Miter, EndType.Polygon, 4, 50);
}

// Width is inclusive at 12 m. Allow 1 mm per side for the massing grid
// (a rotated edge's endpoints can each be rounded by up to sqrt(2)/2 mm).
export const PLATE_WIDTH_TOLERANCE_M = 2 / SCALE;
const clearRadius = (ASSUMPTIONS.minPlateWidthM - PLATE_WIDTH_TOLERANCE_M) / 2;

// The common convex plate needs no reconstruction: a clear disk anywhere
// in it makes its straight-edged plan usable, including its ordinary corners.
// The vertex average is only a fast witness, never grounds for rejection.
function convexWitness(r: Ring): { convex: boolean; fits: boolean } {
  let x=0, y=0;
  for (const p of r) { x+=p[0]/r.length; y+=p[1]/r.length; }
  let fits=true, convex=true;
  for (let i=0;i<r.length;i++) {
    const a=r[i], b=r[(i+1)%r.length], c=r[(i+2)%r.length];
    const dx=b[0]-a[0], dy=b[1]-a[1], len=Math.hypot(dx,dy);
    if (!len) continue;
    // Clipped collinear edges can kink by a millimetre after rotation.
    // Classify by perpendicular deviation from their combined chord,
    // not by a turn angle that changes when a vertex is subdivided.
    if (dx*(c[1]-b[1])-dy*(c[0]-b[0]) < -PLATE_WIDTH_TOLERANCE_M*Math.hypot(c[0]-a[0],c[1]-a[1])) convex=false;
    if (dx*(y-a[1])-dy*(x-a[0]) < clearRadius*len) fits=false;
  }
  return { convex, fits };
}

// Floor copies share immutable geometry; remember screened outputs too.
const USABLE_PLATES = new WeakMap<Ring[][], Ring[][]>();
// Repeated storeys/masks often have identical non-convex geometry. Bound
// the value cache so the live editor does not accumulate old plot outlines.
// null means the component is usable in its original form.
const OPENED = new Map<string, Ring[][] | null>();
const OPENED_LIMIT = 4096;
const AREA_EPS = 1e-6;
const enoughArea = (area:number) => area >= MASSING.minPlateM2-AREA_EPS;

const fineOffset = (paths:Paths64,d:number,join:JoinType) =>
  Clipper.inflatePaths(paths,d*FIT_SCALE,join,EndType.Polygon,4,1000);
const clearCore = (p:Paths64) =>
  fineOffset(p,-clearRadius,JoinType.Miter).length>0 || fineOffset(p,-clearRadius,JoinType.Round).length>0;
const finePaths = (poly:Ring[]) => poly.map(r=>Clipper.trimCollinear(pathAtScale(r,FIT_SCALE)));

/** Screen each connected footprint independently. Take a straight-edged
 * opening of its outline to remove dead-end narrow wings, rather than
 * rounding the corners of ordinary rooms. Courtyards remain holes, not
 * disconnected wings; actual disk clearance is checked with the holes in
 * place. A round inset is the inclusive fallback at reflex corners, where
 * a mitred inset is conservative. */
export function usablePlate(polygons: Ring[][]): Ring[][] {
  const memo = USABLE_PLATES.get(polygons);
  if (memo) return memo;
  const result: Ring[][]=[];
  for (const input of polygons) {
    let poly=input, area=0;
    for (let i=0;i<input.length;i++) {
      const a=ringArea(input[i]), oriented=(a>0)===(i===0);
      area+=oriented?a:-a;
      if (!oriented) {
        if (poly===input) poly=[...input];
        poly[i]=[...input[i]].reverse();
      }
    }
    if (!enoughArea(area)) continue;
    const outer=poly[0];
    let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;
    for (const [x,y] of outer) { x0=Math.min(x0,x); y0=Math.min(y0,y); x1=Math.max(x1,x); y1=Math.max(y1,y); }
    if (Math.min(x1-x0,y1-y0)<2*clearRadius) continue;
    const {convex,fits}=convexWitness(outer);
    if (poly.length===1 && convex && fits) { result.push(poly); continue; }
    const key=JSON.stringify(poly);
    let kept=OPENED.get(key);
    if (kept===undefined) {
      // Fine precision retains the non-empty centre strip at exactly 12 m
      // even after rotation. Use the exterior first to identify appendages,
      // then the actual connected area (including holes) for the disk test.
      const p=finePaths(poly);
      if (convex) kept=clearCore(p)?null:[];
      else {
        const shell=[p[0]];
        let core=fineOffset(shell,-clearRadius,JoinType.Miter);
        if (!core.length) core=fineOffset(shell,-clearRadius,JoinType.Round);
        if (!core.length) kept=[];
        else {
          const restored=intersect(p,fineOffset(core,clearRadius,JoinType.Miter));
          let perimeter=0;
          for (const r of poly) for (let i=0;i<r.length;i++) perimeter+=Math.hypot(r[i][0]-r[(i+1)%r.length][0],r[i][1]-r[(i+1)%r.length][1]);
          // Keep original corners/vertices when the only loss is grid noise.
          if (area-Clipper.areaPaths(restored)/(FIT_SCALE*FIT_SCALE)<=perimeter/SCALE) kept=poly.length===1 || clearCore(p)?null:[];
          else {
            const rounded=restored.map(r=>r.map(q=>({x:Math.round(q.x*SCALE/FIT_SCALE),y:Math.round(q.y*SCALE/FIT_SCALE)})));
            kept=pathsToMulti(intersect(multiToPaths([poly]),rounded),MASSING.minPlateM2-AREA_EPS)
              .filter(part=>clearCore(finePaths(part)));
          }
        }
      }
      if (OPENED.size>=OPENED_LIMIT) OPENED.delete(OPENED.keys().next().value!);
      OPENED.set(key,kept);
    }
    if (kept===null) result.push(poly);
    else result.push(...kept);
  }
  const screened=result.length===polygons.length && result.every((p,i)=>p===polygons[i])?polygons:result;
  USABLE_PLATES.set(polygons,screened);
  USABLE_PLATES.set(screened,screened);
  return screened;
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
