// Small client-side geometry helpers for picking the zone, candidate roads and
// station distance. Everything that feeds the rules is computed by the engine;
// these only prepare its inputs, so a local equirectangular frame is accurate
// enough at plot scale (< 0.1% over a few hundred metres).
import type { LngLat } from '../engine';

export type XY = [number, number];

const R = 6371008.8;
const DEG = Math.PI / 180;

export function makeProjector(origin: LngLat) {
  const kx = R * DEG * Math.cos(origin[1] * DEG);
  const ky = R * DEG;
  return (p: LngLat): XY => [(p[0] - origin[0]) * kx, (p[1] - origin[1]) * ky];
}

export function centroidLngLat(ring: LngLat[]): LngLat {
  let x = 0;
  let y = 0;
  for (const p of ring) {
    x += p[0];
    y += p[1];
  }
  return [x / ring.length, y / ring.length];
}

export function ringAreaM2(ring: LngLat[]): number {
  if (ring.length < 3) return 0;
  const proj = makeProjector(centroidLngLat(ring));
  const pts = ring.map(proj);
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a) / 2;
}

export function pointInRing(p: XY | LngLat, ring: (XY | LngLat)[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function pointToSegment(p: XY, a: XY, b: XY): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

function segmentsCross(a: XY, b: XY, c: XY, d: XY): boolean {
  const o = (p: XY, q: XY, r: XY) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
}

/** Shortest distance (m) between a polyline and a closed ring, both projected; 0 if they touch or the line is inside. */
export function polylineToRingDist(line: XY[], ring: XY[]): number {
  if (line.some((p) => pointInRing(p, ring))) return 0;
  let best = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    for (let j = 0; j < line.length - 1; j++) {
      const c = line[j];
      const d = line[j + 1];
      if (segmentsCross(a, b, c, d)) return 0;
      best = Math.min(best, pointToSegment(a, c, d), pointToSegment(b, c, d), pointToSegment(c, a, b), pointToSegment(d, a, b));
    }
  }
  return best;
}

export function pointToRingDist(p: XY, ring: XY[]): number {
  if (pointInRing(p, ring)) return 0;
  let best = Infinity;
  for (let i = 0; i < ring.length; i++) best = Math.min(best, pointToSegment(p, ring[i], ring[(i + 1) % ring.length]));
  return best;
}

/** True if two projected rings overlap (vertex containment or edge crossing). */
export function ringsOverlap(a: XY[], b: XY[]): boolean {
  if (a.some((p) => pointInRing(p, b)) || b.some((p) => pointInRing(p, a))) return true;
  for (let i = 0; i < a.length; i++) {
    for (let j = 0; j < b.length; j++) {
      if (segmentsCross(a[i], a[(i + 1) % a.length], b[j], b[(j + 1) % b.length])) return true;
    }
  }
  return false;
}

export interface BBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export function bboxOf(pts: (XY | LngLat)[]): BBox {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of pts) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY };
}

export function bboxIntersects(a: BBox, b: BBox): boolean {
  return a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
}

export function expandBBoxDeg(b: BBox, metres: number): BBox {
  const dLat = metres / (R * DEG);
  const dLon = dLat / Math.cos(((b.minY + b.maxY) / 2) * DEG);
  return { minX: b.minX - dLon, minY: b.minY - dLat, maxX: b.maxX + dLon, maxY: b.maxY + dLat };
}

/** Grows a projected ring outward by roughly `d` metres (vertex push along the bisector); used only to hide context buildings. */
export function inflateRing(ring: XY[], d: number): XY[] {
  const n = ring.length;
  let signed = 0;
  for (let i = 0; i < n; i++) signed += ring[i][0] * ring[(i + 1) % n][1] - ring[(i + 1) % n][0] * ring[i][1];
  const s = signed > 0 ? 1 : -1;
  return ring.map((p, i) => {
    const prev = ring[(i - 1 + n) % n];
    const next = ring[(i + 1) % n];
    const n1 = normal(prev, p, s);
    const n2 = normal(p, next, s);
    const bx = n1[0] + n2[0];
    const by = n1[1] + n2[1];
    const bl = Math.hypot(bx, by) || 1;
    const k = Math.min(3, 1 / Math.max(0.3, (bx * n1[0] + by * n1[1]) / bl));
    return [p[0] + (bx / bl) * d * k, p[1] + (by / bl) * d * k];
  });
}

function normal(a: XY, b: XY, s: number): XY {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l = Math.hypot(dx, dy) || 1;
  // outward normal for a CCW ring is (dy, -dx)
  return [(s * dy) / l, (-s * dx) / l];
}

export function formatRaiNganWa(m2: number): string {
  const rai = Math.floor(m2 / 1600);
  const ngan = Math.floor((m2 - rai * 1600) / 400);
  const wa = (m2 - rai * 1600 - ngan * 400) / 4;
  return `${rai} rai ${ngan} ngan ${wa.toFixed(1)} sq wa`;
}
