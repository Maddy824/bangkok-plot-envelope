// Ground shadows and facade shading for the sun study, all in the local metric frame
// (x east, y north, z up, metres). Sun position from ./sun (azimuth clockwise from north).
//
// A point at height z casts its shadow on the ground (z = 0) at p + z·off, where
// off = −(sin az, cos az) / tan(alt) is the ground displacement per metre of height
// (away from the sun). Shadows are unions of projected polygons, via Clipper2 in integer mm.
import { Clipper, FillRule, type Path64, type Paths64 } from 'clipper2-ts';
import type { Face, Ring, XYZ } from './types';
import { SCALE, multiToPaths, pathsToMulti } from './clip';
import { MIN_SHADOW_ALTITUDE_DEG, type SunPosition } from './sun';

export interface Prism {
  ring: Ring; // footprint, either orientation
  zBottom: number;
  zTop: number;
}

const D2R = Math.PI / 180;
/** Shadow pieces smaller than this (m²) are dropped from unions. */
const MIN_PIECE_M2 = 0.05;
/** Facade sample points sit this far (m) outside the wall. */
const FACADE_OFFSET_M = 0.1;

/** Ground displacement per metre of height, or null when the sun is too low to draw shadows. */
function shadowOffset(sun: SunPosition): [number, number] | null {
  if (!(sun.altitudeDeg >= MIN_SHADOW_ALTITUDE_DEG)) return null;
  const k = 1 / Math.tan(sun.altitudeDeg * D2R);
  const az = sun.azimuthDeg * D2R;
  return [-Math.sin(az) * k, -Math.cos(az) * k];
}

/** Push a projected polygon (mm path) with positive orientation; drop degenerate ones. */
function pushCCW(out: Paths64, path: Path64): void {
  let a2 = 0;
  for (let i = 0, n = path.length, j = n - 1; i < n; j = i++) a2 += path[j].x * path[i].y - path[i].x * path[j].y;
  if (Math.abs(a2) < 2) return; // < 1 mm², e.g. a wall parallel to the sun
  out.push(a2 > 0 ? path : path.reverse());
}

const mm = (v: number) => Math.round(v * SCALE);

function shifted(ring: Ring, dx: number, dy: number): Path64 {
  return ring.map(([x, y]) => ({ x: mm(x + dx), y: mm(y + dy) }));
}

/** Twice the signed area (CCW positive). */
function area2(r: Ring): number {
  let s = 0;
  for (let i = 0, n = r.length, j = n - 1; i < n; j = i++) s += r[j][0] * r[i][1] - r[i][0] * r[j][1];
  return s;
}

function isConvex(r: Ring, sgn: number): boolean {
  for (let i = 0, n = r.length; i < n; i++) {
    const a = r[i], b = r[(i + 1) % n], c = r[(i + 2) % n];
    const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (cross * sgn < -1e-9) return false;
  }
  return true;
}

/** Convex hull (monotone chain), CCW, of integer points. */
function hull(pts: { x: number; y: number }[]): Path64 {
  pts.sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: Path64 = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: Path64 = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

/**
 * The prism's ground shadow is the footprint outline at zBottom swept by s = (zTop − zBottom)·off
 * (Minkowski sum with a segment). Convex footprint: the hull of the bottom and top outlines.
 * Otherwise: the bottom outline plus one quad per edge whose outward normal faces along s — every
 * swept point, walked back along −s, enters the footprint through such an edge, so the top outline
 * and the other quads add nothing.
 */
function prismPaths(ring: Ring, zBottom: number, zTop: number, off: [number, number], out: Paths64): void {
  const n = ring.length;
  const zb = Math.max(0, zBottom);
  if (n < 3 || !(zTop > zb)) return;
  const a2 = area2(ring);
  if (a2 === 0) return;
  const sgn = a2 > 0 ? 1 : -1;
  const bx = off[0] * zb, by = off[1] * zb;
  const tx = off[0] * zTop, ty = off[1] * zTop;
  if (isConvex(ring, sgn)) {
    const pts: { x: number; y: number }[] = [];
    for (const [x, y] of ring) pts.push({ x: mm(x + bx), y: mm(y + by) }, { x: mm(x + tx), y: mm(y + ty) });
    pushCCW(out, hull(pts));
    return;
  }
  pushCCW(out, shifted(ring, bx, by));
  const sx = tx - bx, sy = ty - by;
  for (let i = 0; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    // outward normal of a CCW edge is (dy, −dx)
    if (sgn * ((b[1] - a[1]) * sx - (b[0] - a[0]) * sy) <= 0) continue;
    pushCCW(out, [
      { x: mm(a[0] + bx), y: mm(a[1] + by) },
      { x: mm(b[0] + bx), y: mm(b[1] + by) },
      { x: mm(b[0] + tx), y: mm(b[1] + ty) },
      { x: mm(a[0] + tx), y: mm(a[1] + ty) },
    ]);
  }
}

/** Interleave the low 16 bits of x and y (Morton / Z-order key). */
function morton(x: number, y: number): number {
  let k = 0;
  for (let b = 15; b >= 0; b--) k = k * 4 + ((x >> b) & 1) * 2 + ((y >> b) & 1);
  return k;
}

const UNION_CHUNK = 24;
/**
 * Union of many overlapping shadow paths. One Clipper pass over hundreds of long, crossing shadows
 * spends its time on edge intersections that end up inside the result; unioning spatially close
 * groups first (Z-order) and then merging the results pairwise drops those interior edges early.
 */
function treeUnion(paths: Paths64): Paths64 {
  if (paths.length <= UNION_CHUNK) return Clipper.union(paths, FillRule.NonZero);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of paths) {
    const { x, y } = p[0];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const sx = 65535 / Math.max(1, maxX - minX), sy = 65535 / Math.max(1, maxY - minY);
  const keyed = paths.map((p) => ({ p, k: morton(Math.round((p[0].x - minX) * sx), Math.round((p[0].y - minY) * sy)) }));
  keyed.sort((a, b) => a.k - b.k);
  let level: Paths64[] = [];
  for (let i = 0; i < keyed.length; i += UNION_CHUNK)
    level.push(Clipper.union(keyed.slice(i, i + UNION_CHUNK).map((e) => e.p), FillRule.NonZero));
  while (level.length > 1) {
    const next: Paths64[] = [];
    for (let i = 0; i < level.length; i += 2)
      next.push(i + 1 < level.length ? Clipper.union(level[i].concat(level[i + 1]), FillRule.NonZero) : level[i]);
    level = next;
  }
  return level[0];
}

const unionToMulti = (paths: Paths64): Ring[][] =>
  paths.length ? pathsToMulti(treeUnion(paths), MIN_PIECE_M2) : [];

/** Ground shadow of a vertical prism. [] when the sun is below MIN_SHADOW_ALTITUDE_DEG ("sun too low"). */
export function prismShadow(ring: Ring, zBottom: number, zTop: number, sun: SunPosition): Ring[][] {
  const off = shadowOffset(sun);
  if (!off) return [];
  const paths: Paths64 = [];
  prismPaths(ring, zBottom, zTop, off, paths);
  return unionToMulti(paths);
}

/** Ground shadow of a closed solid given as planar faces (e.g. Envelope.faces): union of face projections. */
export function solidShadow(faces: Face[], sun: SunPosition): Ring[][] {
  const off = shadowOffset(sun);
  if (!off) return [];
  const paths: Paths64 = [];
  for (const f of faces) {
    if (f.points.length < 3 || !f.points.every((p) => p.every(Number.isFinite))) continue;
    pushCCW(
      paths,
      f.points.map(([x, y, z]) => ({ x: mm(x + off[0] * z), y: mm(y + off[1] * z) })),
    );
  }
  return unionToMulti(paths);
}

interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}
function ringBox(r: Ring): Box {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of r) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY };
}

/**
 * Union of the ground shadows of many prisms (neighbours). With `aoi`, prisms whose shadow
 * (footprint swept by up to zTop / tan(alt)) cannot reach the AOI's bounding box are skipped.
 */
export function groundShadows(prisms: Prism[], sun: SunPosition, aoi?: Ring): Ring[][] {
  const off = shadowOffset(sun);
  if (!off) return [];
  const a = aoi && aoi.length >= 3 ? ringBox(aoi) : null;
  const paths: Paths64 = [];
  for (const p of prisms) {
    if (a) {
      const b = ringBox(p.ring);
      const dx = off[0] * p.zTop, dy = off[1] * p.zTop;
      if (
        Math.max(b.maxX, b.maxX + dx) < a.minX ||
        Math.min(b.minX, b.minX + dx) > a.maxX ||
        Math.max(b.maxY, b.maxY + dy) < a.minY ||
        Math.min(b.minY, b.minY + dy) > a.maxY
      )
        continue;
    }
    prismPaths(p.ring, p.zBottom, p.zTop, off, paths);
  }
  return unionToMulti(paths);
}

// --- ray casting toward the sun ------------------------------------------------

interface Prepared extends Box {
  xs: Float64Array;
  ys: Float64Array;
  zB: number;
  zT: number;
}
function prepare(prisms: Prism[]): Prepared[] {
  const out: Prepared[] = [];
  for (const p of prisms) {
    const n = p.ring.length;
    if (n < 3 || !(p.zTop > p.zBottom)) continue;
    const xs = new Float64Array(n), ys = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      xs[i] = p.ring[i][0];
      ys[i] = p.ring[i][1];
    }
    out.push({ ...ringBox(p.ring), xs, ys, zB: p.zBottom, zT: p.zTop });
  }
  return out;
}

/**
 * Does the ray from (px,py,pz) toward the sun (horizontal unit direction hx,hy; rising tanA per metre)
 * pass through prism q? The ray is inside q's height band for horizontal distance t in [t0, t1];
 * it hits iff that 2D segment starts inside the footprint or crosses one of its edges.
 */
function rayHits(px: number, py: number, pz: number, hx: number, hy: number, tanA: number, q: Prepared): boolean {
  if (pz >= q.zT) return false;
  const t0 = pz >= q.zB ? 0 : (q.zB - pz) / tanA;
  const t1 = (q.zT - pz) / tanA;
  const sx = px + t0 * hx, sy = py + t0 * hy;
  const ex = px + t1 * hx, ey = py + t1 * hy;
  if (Math.max(sx, ex) < q.minX || Math.min(sx, ex) > q.maxX || Math.max(sy, ey) < q.minY || Math.min(sy, ey) > q.maxY)
    return false;
  const { xs, ys } = q;
  const n = xs.length;
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = xs[i], yi = ys[i], xj = xs[j], yj = ys[j];
    // start point in polygon (even-odd crossing test)
    if (yi > sy !== yj > sy && sx < ((xj - xi) * (sy - yi)) / (yj - yi) + xi) inside = !inside;
    // ray p + t·h meets edge j→i at parameter t, edge parameter u
    const ux = xi - xj, uy = yi - yj;
    const den = hx * uy - hy * ux;
    if (den === 0) continue;
    const wx = xj - px, wy = yj - py;
    const t = (wx * uy - wy * ux) / den;
    const u = (wx * hy - wy * hx) / den;
    if (u >= 0 && u <= 1 && t >= t0 && t <= t1) return true;
  }
  return inside;
}

/**
 * Is point p (local metres, z above ground) in the shadow of any prism? Ray-casts toward the sun.
 * When the sun is below the horizon everything is in shadow (true).
 */
export function pointInShadow(p: XYZ, sun: SunPosition, prisms: Prism[]): boolean {
  if (!(sun.altitudeDeg > 0)) return true;
  const tanA = Math.tan(sun.altitudeDeg * D2R);
  const az = sun.azimuthDeg * D2R;
  const hx = Math.sin(az), hy = Math.cos(az);
  for (const q of prepare(prisms)) if (rayHits(p[0], p[1], p[2], hx, hy, tanA, q)) return true;
  return false;
}

/**
 * Per floor, the share (%) of its outer facade perimeter shaded by the neighbouring prisms
 * (own building not included, so no self-shading). Samples every 1/samplesPerMetre m along each
 * outer ring edge, at mid-height, 0.1 m outside the wall; each sample stands for its slice of edge.
 * Sun below the horizon: 100 %.
 */
export function facadeShade(
  floors: { polygons: Ring[][]; zBottom: number; zTop: number }[],
  sun: SunPosition,
  prisms: Prism[],
  samplesPerMetre = 0.5,
): { floorIndex: number; shadedPct: number }[] {
  const dark = !(sun.altitudeDeg > 0);
  const tanA = Math.tan(sun.altitudeDeg * D2R);
  const az = sun.azimuthDeg * D2R;
  const hx = Math.sin(az), hy = Math.cos(az);
  const all = dark ? [] : prepare(prisms);

  return floors.map((floor, floorIndex) => {
    const z = (floor.zBottom + floor.zTop) / 2;
    // sample points with their weights (edge length each stands for)
    const sx: number[] = [], sy: number[] = [], w: number[] = [];
    for (const poly of floor.polygons) {
      const r = poly[0];
      if (!r || r.length < 3) continue;
      let a2 = 0;
      for (let i = 0, n = r.length, j = n - 1; i < n; j = i++) a2 += r[j][0] * r[i][1] - r[i][0] * r[j][1];
      const sgn = a2 >= 0 ? 1 : -1; // outward normal of a CCW ring is (dy, −dx)
      for (let i = 0, n = r.length; i < n; i++) {
        const [ax, ay] = r[i];
        const [bx, by] = r[(i + 1) % n];
        const dx = bx - ax, dy = by - ay;
        const L = Math.hypot(dx, dy);
        if (L < 1e-6) continue;
        const nx = (sgn * dy) / L, ny = (-sgn * dx) / L;
        const k = Math.max(1, Math.round(L * samplesPerMetre));
        for (let s = 0; s < k; s++) {
          const f = (s + 0.5) / k;
          sx.push(ax + f * dx + FACADE_OFFSET_M * nx);
          sy.push(ay + f * dy + FACADE_OFFSET_M * ny);
          w.push(L / k);
        }
      }
    }
    const total = w.reduce((s, v) => s + v, 0);
    if (total === 0) return { floorIndex, shadedPct: 0 };
    if (dark) return { floorIndex, shadedPct: 100 };

    // cull: prisms the rays from this floor's samples can reach at all
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < sx.length; i++) {
      if (sx[i] < minX) minX = sx[i];
      if (sx[i] > maxX) maxX = sx[i];
      if (sy[i] < minY) minY = sy[i];
      if (sy[i] > maxY) maxY = sy[i];
    }
    const cand = all.filter((q) => {
      if (z >= q.zT) return false;
      const t1 = (q.zT - z) / tanA;
      const ex = hx * t1, ey = hy * t1;
      return !(
        Math.max(maxX, maxX + ex) < q.minX ||
        Math.min(minX, minX + ex) > q.maxX ||
        Math.max(maxY, maxY + ey) < q.minY ||
        Math.min(minY, minY + ey) > q.maxY
      );
    });

    let shaded = 0;
    for (let i = 0; i < sx.length; i++) {
      for (const q of cand)
        if (rayHits(sx[i], sy[i], z, hx, hy, tanA, q)) {
          shaded += w[i];
          break;
        }
    }
    return { floorIndex, shadedPct: (100 * shaded) / total };
  });
}

/** Share (0..1) of `area` covered by the union of `shadows` (overlaps counted once, holes respected). */
export function shadedShare(area: Ring, shadows: Ring[][]): number {
  if (area.length < 3 || shadows.length === 0) return 0;
  const subj: Paths64 = [];
  pushCCW(subj, area.map(([x, y]) => ({ x: mm(x), y: mm(y) })));
  if (!subj.length) return 0;
  const whole = Clipper.area(subj[0]);
  let covered = 0;
  for (const p of Clipper.intersect(subj, multiToPaths(shadows), FillRule.NonZero)) covered += Clipper.area(p);
  return Math.min(1, Math.max(0, covered / whole));
}
