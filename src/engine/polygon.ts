// Plot ring cleaning, orientation and validation (local metres).
import type { Issue, Ring, XY } from './types';
import { ASSUMPTIONS } from './rules';

const EPS = 1e-3; // 1 mm

export function ringArea(r: Ring): number {
  let s = 0;
  for (let i = 0, n = r.length; i < n; i++) {
    const a = r[i];
    const b = r[(i + 1) % n];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}

export function ensureCCW(r: Ring): { ring: Ring; reversed: boolean } {
  if (ringArea(r) < 0) return { ring: [...r].reverse(), reversed: true };
  return { ring: r, reversed: false };
}

const dist = (a: XY, b: XY) => Math.hypot(b[0] - a[0], b[1] - a[1]);

/** Distance from p to segment ab. */
export function distToSegment(p: XY, a: XY, b: XY): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const L2 = dx * dx + dy * dy;
  let t = L2 === 0 ? 0 : ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/**
 * Historical side numbering, only for decoding links written before conservative cleaning.
 * Never use this geometry for site calculations.
 */
export function legacyCleanRing(input: Ring): { ring: Ring; sourceEdge: number[]; merged: number } {
  let pts = input.map((p, i) => ({ p, i }));
  if (pts.length > 1 && dist(pts[0].p, pts[pts.length - 1].p) < EPS) pts.pop();
  let merged = 0;
  let changed = true;
  while (changed && pts.length >= 3) {
    changed = false;
    // duplicates
    for (let k = 0; k < pts.length && pts.length >= 3; k++) {
      const a = pts[k];
      const b = pts[(k + 1) % pts.length];
      if (dist(a.p, b.p) < EPS) {
        pts.splice((k + 1) % pts.length, 1);
        changed = true;
        k--;
      }
    }
    // collinear (incl. 180° spikes): vertex within 1 cm of the line through its neighbours
    for (let k = 0; k < pts.length && pts.length > 3; k++) {
      const prev = pts[(k - 1 + pts.length) % pts.length].p;
      const cur = pts[k].p;
      const next = pts[(k + 1) % pts.length].p;
      const L = dist(prev, next);
      const cross = (cur[0] - prev[0]) * (next[1] - prev[1]) - (cur[1] - prev[1]) * (next[0] - prev[0]);
      if (L > 0 && Math.abs(cross) / L < 0.01) {
        pts.splice(k, 1);
        changed = true;
        k--;
      }
    }
    // short edges: drop the edge's end vertex
    for (let k = 0; k < pts.length && pts.length > 3; k++) {
      const j = (k + 1) % pts.length;
      if (dist(pts[k].p, pts[j].p) < ASSUMPTIONS.minEdgeM) {
        pts.splice(j, 1);
        merged++;
        changed = true;
        break;
      }
    }
  }
  return { ring: pts.map((x) => x.p), sourceEdge: pts.map((x) => x.i), merged };
}

/** Remove only redundant vertices; retain even very short real corners. */
export function cleanRing(input: Ring): { ring: Ring; sourceEdge: number[] } {
  const pts = input.map((p, i) => ({ p, i })).filter(({p}, i) =>
    i === 0 || dist(p, input[i - 1]) !== 0);
  if (pts.length > 1 && dist(pts[0].p, pts[pts.length - 1].p) === 0) pts.pop();
  for (let k = 0; k < pts.length && pts.length > 3; k++) {
    const prev = pts[(k - 1 + pts.length) % pts.length].p;
    const cur = pts[k].p;
    const next = pts[(k + 1) % pts.length].p;
    // Only between the endpoints, not a reversal/spike. One micrometre
    // permits geographic-coordinate arithmetic noise, not a land setback.
    if (distToSegment(cur, prev, next) <= 1e-6 &&
        (cur[0]-prev[0])*(cur[0]-next[0]) + (cur[1]-prev[1])*(cur[1]-next[1]) <= 0) {
      pts.splice(k, 1);
      k = -1;
    }
  }
  return { ring: pts.map(x => x.p), sourceEdge: pts.map(x => x.i) };
}

function orient(a: XY, b: XY, c: XY): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function properCross(a: XY, b: XY, c: XY, d: XY): boolean {
  const tol = 1e-9;
  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);
  return ((o1 > tol && o2 < -tol) || (o1 < -tol && o2 > tol)) && ((o3 > tol && o4 < -tol) || (o3 < -tol && o4 > tol));
}

/** Validate a ring (open, any orientation). Edge indices in issues refer to this ring. */
export function validateRing(ring: Ring): Issue[] {
  const r = ring.length > 1 && dist(ring[0], ring[ring.length - 1]) === 0 ? ring.slice(0, -1) : ring;
  const n = r.length;
  if (n < 3) {
    return [{ code: 'too-few-vertices', severity: 'error', message: 'A plot needs at least three corners. Keep drawing, then close the shape.' }];
  }
  if (n > ASSUMPTIONS.maxVertices) {
    return [{ code: 'too-many-vertices', severity: 'error', message: `The outline has ${n.toLocaleString('en-US')} corners; this tool handles up to ${ASSUMPTIONS.maxVertices}. Redraw the plot with fewer corners.` }];
  }
  const issues: Issue[] = [];
  const e = (i: number): [XY, XY] => [r[i], r[(i + 1) % n]];
  const adjacent = (i: number, j: number) => i === j || (i + 1) % n === j || (j + 1) % n === i;
  // edges crossing
  for (let i = 0; i < n && issues.length === 0; i++) {
    for (let j = i + 1; j < n; j++) {
      if (adjacent(i, j)) continue;
      const [a, b] = e(i);
      const [c, d] = e(j);
      if (properCross(a, b, c, d)) {
        issues.push({
          code: 'self-intersection',
          severity: 'error',
          message: `The plot outline crosses itself: edges ${i + 1} and ${j + 1} intersect. Move a corner so the outline does not cross.`,
          edgeIndices: [i, j],
        });
        break;
      }
    }
  }
  // repeated vertex (figure-8) or vertex lying on a non-adjacent edge
  if (issues.length === 0) {
    outer: for (let v = 0; v < n; v++) {
      for (let w = v + 1; w < n; w++) {
        if (w === v + 1 || (v === 0 && w === n - 1)) continue;
        if (dist(r[v], r[w]) < EPS) {
          issues.push({
            code: 'self-touching',
            severity: 'error',
            message: `The plot outline touches itself at corner ${v + 1} (repeated as corner ${w + 1}), between edges ${((v - 1 + n) % n) + 1}/${v + 1} and ${((w - 1 + n) % n) + 1}/${w + 1}. Split it into two plots or move the corner.`,
            edgeIndices: [(v - 1 + n) % n, v, (w - 1 + n) % n, w],
          });
          break outer;
        }
      }
      for (let i = 0; i < n; i++) {
        if (i === v || (i + 1) % n === v) continue;
        const [a, b] = e(i);
        if (dist(r[v], a) < EPS || dist(r[v], b) < EPS) continue; // handled as repeated vertex
        if (distToSegment(r[v], a, b) < EPS) {
          issues.push({
            code: 'self-touching',
            severity: 'error',
            message: `The plot outline touches itself: corner ${v + 1} lies on edge ${i + 1}. Move the corner off the edge.`,
            edgeIndices: [i, (v - 1 + n) % n, v],
          });
          break outer;
        }
      }
    }
  }
  if (issues.length) return issues;
  const A = Math.abs(ringArea(r));
  if (A < ASSUMPTIONS.minPlotM2) {
    issues.push({ code: 'too-small', severity: 'error', message: `The plot is ${A.toFixed(0)} m², below the ${ASSUMPTIONS.minPlotM2} m² minimum this tool handles.` });
  }
  if (A > ASSUMPTIONS.maxPlotM2) {
    issues.push({
      code: 'too-large',
      severity: 'error',
      message: `The plot is ${Math.round(A).toLocaleString('en-US')} m², above the ${ASSUMPTIONS.maxPlotM2.toLocaleString('en-US')} m² maximum (a whole block). Draw a single plot.`,
    });
  }
  return issues;
}

function pointInRingXY(p: XY, r: Ring): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i];
    const [xj, yj] = r[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Distance from p to the ring's boundary. */
export function distToRing(p: XY, r: Ring): number {
  let d = Infinity;
  for (let i = 0; i < r.length; i++) d = Math.min(d, distToSegment(p, r[i], r[(i + 1) % r.length]));
  return d;
}

/**
 * True if the polyline passes through the ring's interior, i.e. some part of it lies inside the
 * ring more than `tolM` from the boundary (a line running along an edge or touching a corner does not).
 */
export function polylineCrossesInterior(line: XY[], r: Ring, tolM = 1): boolean {
  for (let k = 0; k + 1 < line.length; k++) {
    const a = line[k];
    const b = line[k + 1];
    const ts = [0, 1];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    for (let i = 0; i < r.length; i++) {
      const c = r[i];
      const d = r[(i + 1) % r.length];
      const ex = d[0] - c[0];
      const ey = d[1] - c[1];
      const den = dx * ey - dy * ex;
      if (Math.abs(den) < 1e-12) continue;
      const t = ((c[0] - a[0]) * ey - (c[1] - a[1]) * ex) / den;
      const s = ((c[0] - a[0]) * dy - (c[1] - a[1]) * dx) / den;
      if (t > 0 && t < 1 && s >= 0 && s <= 1) ts.push(t);
    }
    ts.sort((x, y) => x - y);
    for (let j = 0; j + 1 < ts.length; j++) {
      // the deepest point of a sub-segment inside a polygon is not always its midpoint; sample a few
      for (const f of [0.25, 0.5, 0.75]) {
        const t = ts[j] + (ts[j + 1] - ts[j]) * f;
        const p: XY = [a[0] + dx * t, a[1] + dy * t];
        if (pointInRingXY(p, r) && distToRing(p, r) > tolM) return true;
      }
    }
  }
  return false;
}

/** Which plot edges overlap a mapped round-capped road ROW, or null if clear.
 * The distance between disjoint segments is attained at an endpoint. Treat
 * sub-mm incursions as coordinate/kernel noise, not a surveyed overlap. */
export function roadOverlapEdges(line: XY[], ring: Ring, halfWidthM: number): number[] | null {
  const reach = halfWidthM - EPS;
  if (line.length < 2 || reach <= 0) return null;
  const hit: number[] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const x0 = Math.min(a[0], b[0]) - reach, x1 = Math.max(a[0], b[0]) + reach;
    const y0 = Math.min(a[1], b[1]) - reach, y1 = Math.max(a[1], b[1]) + reach;
    for (let k = 1; k < line.length; k++) {
      const p = line[k - 1], q = line[k];
      if (Math.max(p[0], q[0]) <= x0 || Math.min(p[0], q[0]) >= x1 ||
          Math.max(p[1], q[1]) <= y0 || Math.min(p[1], q[1]) >= y1) continue;
      if (properCross(a, b, p, q) || distToSegment(a, p, q) < reach || distToSegment(b, p, q) < reach ||
          distToSegment(p, a, b) < reach || distToSegment(q, a, b) < reach) {
        hit.push(i);
        break;
      }
    }
  }
  if (hit.length) return hit;
  // Covers a road entirely within the polygon as well as boundary incursions.
  return line.some(p => pointInRingXY(p, ring)) ? [] : null;
}
