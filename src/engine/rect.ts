// Largest axis-aligned rectangle (in a rotated frame) fully inside a region, on a raster.
import type { Ring, XY } from './types';
import { ASSUMPTIONS } from './rules';
import { clipHalf } from './heightPlane';
import { Clipper } from 'clipper2-ts';
import { difference, toPath, union } from './clip';

export interface RectFit {
  ring: Ring; // CCW, original frame
  depth: number;
  length: number;
  area: number;
  angle: number;
  // frame data for trimming
  origin: XY; // corner (min u, min v) in original coords
  u: XY; // length direction (unit)
  v: XY; // depth direction (unit)
}

export interface RectOpts {
  minDepth: number;
  maxDepth: number;
  maxLength: number;
}

function rot(p: XY, c: number, s: number): XY {
  return [p[0] * c + p[1] * s, -p[0] * s + p[1] * c];
}

/** Search one orientation: rows = depth direction (frame y'), cols = length (frame x'). */
function searchAngle(region: Ring[][], angle: number, o: RectOpts, step: number): RectFit | null {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const rings = region.flatMap((poly) => poly.map((r) => r.map((p) => rot(p, c, s))));
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of rings) for (const p of r) {
    x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]);
  }
  if (!isFinite(x0)) return null;
  const nx = Math.floor((x1 - x0) / step);
  const ny = Math.floor((y1 - y0) / step);
  if (nx < 1 || ny < 1) return null;
  // corner inside table (ny+1) × (nx+1)
  const inside = new Uint8Array((nx + 1) * (ny + 1));
  const xs: number[] = [];
  for (let j = 0; j <= ny; j++) {
    const y = y0 + j * step;
    xs.length = 0;
    for (const r of rings)
      for (let i = 0, k = r.length - 1; i < r.length; k = i++) {
        const a = r[k], b = r[i];
        if ((a[1] > y) !== (b[1] > y)) xs.push(a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1]));
      }
    xs.sort((p, q) => p - q);
    for (let t = 0; t + 1 < xs.length; t += 2) {
      const i0 = Math.max(0, Math.ceil((xs[t] - x0) / step - 1e-9));
      const i1 = Math.min(nx, Math.floor((xs[t + 1] - x0) / step + 1e-9));
      for (let i = i0; i <= i1; i++) inside[j * (nx + 1) + i] = 1;
    }
  }
  // cells blocked by a vertex strictly inside
  const blocked = new Uint8Array(nx * ny);
  for (const r of rings) for (const p of r) {
    const fi = (p[0] - x0) / step, fj = (p[1] - y0) / step;
    const i = Math.floor(fi), j = Math.floor(fj);
    if (i >= 0 && i < nx && j >= 0 && j < ny && fi - i > 1e-9 && fj - j > 1e-9) blocked[j * nx + i] = 1;
  }
  const minD = Math.ceil(o.minDepth / step - 1e-9);
  const maxD = Math.floor(o.maxDepth / step + 1e-9);
  const maxL = Math.floor(o.maxLength / step + 1e-9);
  const h = new Int32Array(nx);
  let best = { area: 0, i0: 0, len: 0, jTop: 0, d: 0 };
  const stack: number[] = [];
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const ok = !blocked[j * nx + i] && inside[j * (nx + 1) + i] && inside[j * (nx + 1) + i + 1] && inside[(j + 1) * (nx + 1) + i] && inside[(j + 1) * (nx + 1) + i + 1];
      h[i] = ok ? h[i] + 1 : 0;
    }
    // histogram with clamped heights
    stack.length = 0;
    const H = (i: number) => (i >= nx ? 0 : h[i] < minD ? 0 : Math.min(h[i], maxD));
    for (let i = 0; i <= nx; i++) {
      const hi = H(i);
      let start = i;
      while (stack.length && H(stack[stack.length - 1]) >= hi) {
        const top = stack.pop()!;
        const ht = H(top);
        const left = stack.length ? stack[stack.length - 1] + 1 : 0;
        const width = i - left;
        const len = Math.min(width, maxL);
        if (ht > 0 && ht * len > best.area) best = { area: ht * len, i0: left, len, jTop: j + 1, d: ht };
        start = left;
      }
      void start;
      stack.push(i);
    }
  }
  if (best.area === 0) return null;
  const ua: XY = [c, s];
  const va: XY = [-s, c];
  const u0 = x0 + best.i0 * step;
  const v0 = y0 + (best.jTop - best.d) * step;
  const origin: XY = [u0 * c - v0 * s, u0 * s + v0 * c];
  const L = best.len * step;
  const D = best.d * step;
  return makeRect(origin, ua, va, L, D, angle);
}

export function makeRect(origin: XY, u: XY, v: XY, L: number, D: number, angle: number): RectFit {
  const p = (a: number, b: number): XY => [origin[0] + u[0] * a + v[0] * b, origin[1] + u[1] * a + v[1] * b];
  return { ring: [p(0, 0), p(L, 0), p(L, D), p(0, D)], depth: D, length: L, area: L * D, angle, origin, u, v };
}

/** Shorten a rectangle's length so its area ≤ maxArea (kept anchored at its origin). */
export function trimRect(r: RectFit, maxArea: number): RectFit {
  if (r.area <= maxArea) return r;
  const L = Math.floor((maxArea / r.depth) * 100) / 100;
  return makeRect(r.origin, r.u, r.v, Math.max(0, L), r.depth, r.angle);
}

/** Candidate orientations: plot edge directions (longest first) and the min-area bounding box. */
export function candidateAngles(ring: Ring, max = 6): number[] {
  const n = ring.length;
  const cand: { a: number; w: number }[] = [];
  for (let i = 0; i < n; i++) {
    const p = ring[i], q = ring[(i + 1) % n];
    const a = Math.atan2(q[1] - p[1], q[0] - p[0]);
    cand.push({ a: ((a % (Math.PI / 2)) + Math.PI / 2) % (Math.PI / 2), w: Math.hypot(q[0] - p[0], q[1] - p[1]) });
  }
  // min-area bounding rectangle over hull-ish candidates (all edge angles)
  let bestA = 0, bestArea = Infinity;
  for (const { a } of cand) {
    const c = Math.cos(a), s = Math.sin(a);
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const p of ring) {
      const [x, y] = rot(p, c, s);
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    const area=(x1-x0)*(y1-y0);
    if (area<bestArea-1e-6 || (Math.abs(area-bestArea)<=1e-6 && a<bestA)) { bestArea=area; bestA=a; }
  }
  cand.sort((x,y)=>Math.abs(y.w-x.w)>1e-6 ? y.w-x.w : x.a-y.a);
  const out: number[] = [bestA];
  for (const { a } of cand) {
    if (out.length >= max) break;
    if (out.every((b) => Math.abs(a - b) > (1 * Math.PI) / 180 && Math.abs(Math.abs(a - b) - Math.PI / 2) > (1 * Math.PI) / 180)) out.push(a);
  }
  return out;
}

/**
 * Best rectangle over the candidate orientations, depth along either axis. Coarse-to-fine: every
 * orientation is searched on a 2× raster, then the best two are refined on the 0.5 m raster.
 */
export function largestRect(region: Ring[][], angles: number[], o: RectOpts): RectFit | null {
  if (!region.length) return null;
  const step = ASSUMPTIONS.rasterM;
  const all = angles.flatMap((a) => [a, a + Math.PI / 2]);
  let order = all;
  if (all.length > 4) {
    const scored = all.map((t) => ({ t, a: searchAngle(region, t, o, step * 2)?.area ?? 0 }));
    scored.sort((x, y) => y.a - x.a);
    order = scored.slice(0, 2).map((x) => x.t);
  }
  let best: RectFit | null = null;
  for (const t of order) {
    const r = searchAngle(region, t, o, step);
    if (r && (!best || r.area > best.area + 1e-9)) best = r;
  }
  return best;
}


/** Check for a clear square at one of the candidate edge orientations. Unlike
 * a raster anchored at the bounding box, this does not miss a square just
 * because it sits between two grid rows after rotation.
 *
 * For convex plates, intersect the exact inward half-planes for the square's
 * centre. For non-convex plates/holes, remove the swept square around each
 * boundary from the plate — a remaining centre cannot cross any boundary.
 */
export function roofSquareFits(region: Ring[][], side: number): boolean {
  const half = side / 2;
  for (const poly of region) {
    const outer = poly[0];
    const convex = poly.length === 1 && outer.every((p,i) => {
      const q=outer[(i+1)%outer.length], r=outer[(i+2)%outer.length];
      return (q[0]-p[0])*(r[1]-q[1])-(q[1]-p[1])*(r[0]-q[0]) >= -1e-9;
    });
    for (const angle of candidateAngles(outer)) {
      const c=Math.cos(angle), s=Math.sin(angle);
      if (convex) {
        let centres = outer;
        for(let i=0;i<outer.length && centres.length;i++){
          const a=outer[i], b=outer[(i+1)%outer.length];
          const nx=a[1]-b[1], ny=b[0]-a[0];
          const support=half*(Math.abs(nx*c+ny*s)+Math.abs(-nx*s+ny*c));
          centres=clipHalf(centres,{a:nx,b:ny,c:-nx*a[0]-ny*a[1]-support});
        }
        if (centres.length) return true;
      } else {
        // Use an enlarged pattern to keep the centre search conservative
        // after converting to the mm clipping grid.
        const h=half+0.002;
        const pattern=toPath([[-h,-h],[h,-h],[h,h],[-h,h]]);
        const rings=poly.map(r=>toPath(r.map(p=>rot(p,c,s))));
        const forbidden=rings.flatMap(r=>[
          ...Clipper.minkowskiSum(pattern,r,true),
          // Include the complete square at each vertex, not just its swept
          // boundary (important for small holes and very short segments).
          ...r.map(p=>pattern.map(q=>({x:p.x+q.x,y:p.y+q.y}))),
        ]);
        if (difference(rings,union(forbidden)).length) return true;
      }
    }
  }
  return false;
}
