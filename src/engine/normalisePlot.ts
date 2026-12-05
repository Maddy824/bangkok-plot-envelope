// Keep drawn side numbering for controls and old links, but give geometry
// calculations one deterministic CCW vertex sequence and projection origin.
import type { LngLat } from './types';
import { makeFrame } from './geo';
import { cleanRing, ensureCCW } from './polygon';

export function normalisePlot(plot: LngLat[]) {
  // The temporary cleaning frame is anchored to a physical corner, not a drawn index.
  const anchor = plot.reduce((best,p) => p[0] < best[0] || (p[0] === best[0] && p[1] < best[1]) ? p : best);
  const frame = makeFrame(anchor);
  const cleaned = cleanRing(plot.map(frame.toLocal));
  const { reversed } = ensureCCW(cleaned.ring);
  const original = reversed ? [...cleaned.sourceEdge].reverse() : cleaned.sourceEdge;
  const points = original.map(i => plot[i]);
  const start = points.reduce((best, p, i) =>
    p[0] < points[best][0] || (p[0] === points[best][0] && p[1] < points[best][1]) ? i : best, 0);
  const rotate = <T>(xs: T[]) => [...xs.slice(start), ...xs.slice(0, start)];
  return { points: rotate(points), sourceVertices: rotate(original), start, reversed };
}
