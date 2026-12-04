// The frontage index is the cleaned, counter-clockwise side, never a drawn vertex index.
import type { LngLat } from './types';
import { makeFrame, roundPlotCoordinate } from './geo';
import { cleanRing, ensureCCW } from './polygon';
import { ASSUMPTIONS } from './rules';

export function plotSides(plot: LngLat[] | null) {
  if (!plot || plot.length < 3 || plot.length > ASSUMPTIONS.maxVertices ||
      !plot.every(p => p.length === 2 && p.every(Number.isFinite))) return [];
  const origin: LngLat = [plot.reduce((s,p)=>s+p[0],0)/plot.length, plot.reduce((s,p)=>s+p[1],0)/plot.length];
  const frame = makeFrame(origin);
  const cleaned = cleanRing(plot.map(frame.toLocal));
  const { ring, reversed } = ensureCCW(cleaned.ring);
  const vertices = reversed ? [...cleaned.sourceEdge].reverse() : cleaned.sourceEdge;
  return ring.map((a,i) => {
    const b = ring[(i+1)%ring.length];
    const dx = b[0]-a[0], dy = b[1]-a[1];
    // Outward normal of the CCW side: (dy, -dx).
    const direction = ['N','NE','E','SE','S','SW','W','NW'][(Math.round(Math.atan2(dy,-dx)*4/Math.PI)+8)%8];
    return { index:i, lengthM:Math.hypot(dx,dy), direction,
      line: [plot[vertices[i]], plot[vertices[(i+1)%ring.length]]] as [LngLat,LngLat] };
  });
}

export type FrontageOverride = Record<number, string | null>;

/** Preserve unchanged physical sides at the draw adapter’s coordinate precision,
 * even if their cleaned indices move or a high-precision link was rounded on edit. */
export function retainFrontage(before: LngLat[] | null, after: LngLat[] | null, choices: FrontageOverride): FrontageOverride {
  if (!Object.keys(choices).length) return choices;
  const key = (line: [LngLat,LngLat]) => line.map(p=>roundPlotCoordinate(p).join(',')).join(';');
  const previous = new Map(plotSides(before).filter(s=>Object.hasOwn(choices,s.index)).map(s=>[key(s.line),choices[s.index]]));
  const next: FrontageOverride = {};
  for (const side of plotSides(after)) {
    const k = key(side.line);
    if (previous.has(k)) next[side.index] = previous.get(k)!;
  }
  return next;
}
