// The frontage index is the cleaned, counter-clockwise side, never a drawn vertex index.
import type { LngLat } from './types';
import { makeFrame, roundPlotCoordinate } from './geo';
import { ensureCCW, legacyCleanRing } from './polygon';
import { normalisePlot } from './normalisePlot';
import { ASSUMPTIONS } from './rules';

export function plotSides(plot: LngLat[] | null, legacy = false) {
  if (!plot || plot.length < 3 || plot.length > ASSUMPTIONS.maxVertices ||
      !plot.every(p => p.length === 2 && p.every(Number.isFinite))) return [];
  const origin: LngLat = [plot.reduce((s,p)=>s+p[0],0)/plot.length, plot.reduce((s,p)=>s+p[1],0)/plot.length];
  const frame = makeFrame(origin);
  let vertices: number[];
  if (legacy) {
    const old = legacyCleanRing(plot.map(frame.toLocal));
    vertices = ensureCCW(old.ring).reversed ? [...old.sourceEdge].reverse() : old.sourceEdge;
  } else {
    const cleaned = normalisePlot(plot);
    const split = cleaned.points.length - cleaned.start;
    vertices = [...cleaned.sourceVertices.slice(split), ...cleaned.sourceVertices.slice(0, split)];
  }
  const ring = vertices.map(i => frame.toLocal(plot[i]));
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
  const key = (line: [LngLat,LngLat]) => line.map(p=>p.join(',')).join(';');
  const roundedKey = (line: [LngLat,LngLat]) => key(line.map(roundPlotCoordinate) as [LngLat,LngLat]);
  const previous = plotSides(before).map(s => ({...s, exact: key(s.line), rounded: roundedKey(s.line)}));
  const current = plotSides(after).map(s => ({...s, exact: key(s.line), rounded: roundedKey(s.line)}));
  const next: FrontageOverride = {};
  for (const side of current) {
    let match = previous.find(s => s.exact === side.exact);
    if (!match) {
      // Rounding can alias distinct real short sides. Never guess between them.
      const candidates = previous.filter(s => s.rounded === side.rounded);
      const [a,b] = side.rounded.split(';');
      if (a !== b && candidates.length === 1 && current.filter(s => s.rounded === side.rounded).length === 1) match = candidates[0];
    }
    if (match && Object.hasOwn(choices,match.index)) next[side.index] = choices[match.index];
  }
  return next;
}
