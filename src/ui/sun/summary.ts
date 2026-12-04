// Small geometry and wording helpers for the sun study's numbers.
import type { Ring } from '../../engine';

/** Depth (m) of the street strip along each frontage edge. */
export const FRONTAGE_STRIP_M = 10;

/** A `depth`-metre strip on the street side of each frontage edge (roadId set) of the plot ring. */
export function frontageStrips(plot: Ring, edges: { index: number; roadId: string | null }[], depth = FRONTAGE_STRIP_M): Ring[] {
  const n = plot.length;
  if (n < 3) return [];
  let a2 = 0;
  for (let i = 0, j = n - 1; i < n; j = i++) a2 += plot[j][0] * plot[i][1] - plot[i][0] * plot[j][1];
  const sgn = a2 >= 0 ? 1 : -1; // outward normal of a CCW edge is (dy, −dx)
  const out: Ring[] = [];
  for (const e of edges) {
    if (!e.roadId || e.index < 0 || e.index >= n) continue;
    const a = plot[e.index], b = plot[(e.index + 1) % n];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const L = Math.hypot(dx, dy);
    if (L < 1e-6) continue;
    const nx = (sgn * dy * depth) / L, ny = (-sgn * dx * depth) / L;
    out.push([a, b, [b[0] + nx, b[1] + ny], [a[0] + nx, a[1] + ny]]);
  }
  return out;
}

export type ShadeLevel = 'most' | 'part' | 'little';
export interface FloorBand {
  from: number; // floor number, 1 = ground floor
  to: number;
  minPct: number;
  maxPct: number;
  level: ShadeLevel;
}

const levelOf = (pct: number): ShadeLevel => (pct >= 70 ? 'most' : pct >= 30 ? 'part' : 'little');

/** Consecutive floors with the same shade level (≥ 70 %, 30–70 %, < 30 %) as one band each. */
export function floorBands(rows: { floorIndex: number; shadedPct: number }[]): FloorBand[] {
  const out: FloorBand[] = [];
  for (const r of rows) {
    const pct = Math.round(r.shadedPct);
    const level = levelOf(pct);
    const last = out[out.length - 1];
    if (last && last.level === level && last.to === r.floorIndex) {
      last.to = r.floorIndex + 1;
      last.minPct = Math.min(last.minPct, pct);
      last.maxPct = Math.max(last.maxPct, pct);
    } else out.push({ from: r.floorIndex + 1, to: r.floorIndex + 1, minPct: pct, maxPct: pct, level });
  }
  return out;
}

/** "Floors 1–6: 70–100 % in shade" */
export function bandText(b: FloorBand): string {
  const floors = b.from === b.to ? `Floor ${b.from}` : `Floors ${b.from}–${b.to}`;
  const pct = b.minPct === b.maxPct ? `${b.minPct} %` : `${b.minPct}–${b.maxPct} %`;
  return `${floors}: ${pct} in shade`;
}

/** Area-weighted centroid of a multipolygon (holes subtract), or null when it has no area. */
export function centroidOf(multi: Ring[][]): [number, number] | null {
  let A = 0, cx = 0, cy = 0;
  for (const poly of multi)
    poly.forEach((r, k) => {
      let a = 0, x = 0, y = 0;
      for (let i = 0, n = r.length, j = n - 1; i < n; j = i++) {
        const c = r[j][0] * r[i][1] - r[i][0] * r[j][1];
        a += c;
        x += (r[j][0] + r[i][0]) * c;
        y += (r[j][1] + r[i][1]) * c;
      }
      // outer rings count positive, holes negative, whatever their winding
      const s = (k === 0 ? 1 : -1) * Math.sign(a || 1);
      A += (s * a) / 2;
      cx += (s * x) / 6;
      cy += (s * y) / 6;
    });
  if (Math.abs(A) < 1e-9) return null;
  return [cx / A, cy / A];
}
