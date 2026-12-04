// Neighbouring buildings for the shadow study: buildings.geojson footprints within ~250 m of the
// plot, as prisms (min_h..h) in the engine's local metres around result.origin.
import type { LngLat, Ring } from '../../engine';
import { makeFrame } from '../../engine/geo';
import type { Prism } from '../../engine/shadow';
import type { BuildingFC } from '../../data/load';

export interface Neighbour extends Prism {
  id: number;
}

export const NEIGHBOUR_RADIUS_M = 250;

// Per-polygon bounding boxes in degrees, computed once per collection.
const boxes = new WeakMap<BuildingFC, { fi: number; outer: number[][]; box: [number, number, number, number] }[]>();
function indexOf(fc: BuildingFC) {
  let idx = boxes.get(fc);
  if (idx) return idx;
  idx = [];
  fc.features.forEach((f, fi) => {
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    for (const poly of polys) {
      const outer = poly[0];
      if (!outer || outer.length < 4) continue;
      let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
      for (const [x, y] of outer) {
        if (x < a) a = x;
        if (y < b) b = y;
        if (x > c) c = x;
        if (y > d) d = y;
      }
      idx.push({ fi, outer, box: [a, b, c, d] });
    }
  });
  boxes.set(fc, idx);
  return idx;
}

/**
 * Buildings whose footprint box comes within `radiusM` of the plot's box (plotLocal in metres around
 * `origin`), except `exclude` (feature ids on the plot, which the map hides) and those with no height.
 */
export function selectNeighbours(fc: BuildingFC, origin: LngLat, plotLocal: Ring, exclude: number[], radiusM = NEIGHBOUR_RADIUS_M): Neighbour[] {
  if (plotLocal.length < 3) return [];
  const frame = makeFrame(origin);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of plotLocal) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  const [w, s] = frame.toLngLat([minX - radiusM, minY - radiusM]);
  const [e, n] = frame.toLngLat([maxX + radiusM, maxY + radiusM]);
  const skip = new Set(exclude);
  const out: Neighbour[] = [];
  for (const { fi, outer, box } of indexOf(fc)) {
    if (box[2] < w || box[0] > e || box[3] < s || box[1] > n) continue;
    const f = fc.features[fi];
    const id = (f.id as number | undefined) ?? fi + 1;
    if (skip.has(id)) continue;
    const zTop = Number(f.properties?.h);
    const zBottom = Math.max(0, Number(f.properties?.min_h) || 0);
    if (!(zTop > zBottom)) continue;
    const ring: Ring = outer.map((p) => frame.toLocal([p[0], p[1]]));
    const [fx, fy] = ring[0], [lx, ly] = ring[ring.length - 1];
    if (fx === lx && fy === ly) ring.pop();
    if (ring.length >= 3) out.push({ id, ring, zBottom, zTop });
  }
  return out;
}
