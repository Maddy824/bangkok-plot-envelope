import type { LngLat } from '../engine';
import type { BuildingFC } from './load';
export interface NearCount { total: number; estimated: number; radiusM: number }
const RADIUS = 150;
export function nearCount(plot: LngLat[] | null, b: BuildingFC | null | undefined): NearCount | null {
  if (!plot || plot.length < 3 || !b) return null;
  const lon0 = plot.reduce((s, p) => s + p[0], 0) / plot.length;
  const lat0 = plot.reduce((s, p) => s + p[1], 0) / plot.length;
  const kx = 111320 * Math.cos((lat0 * Math.PI) / 180);
  const ky = 110574;
  let total = 0;
  let estimated = 0;
  for (const f of b.features) {
    const g = f.geometry;
    const p = (g.type === 'Polygon' ? g.coordinates[0]?.[0] : g.coordinates[0]?.[0]?.[0]) as number[] | undefined;
    if (!p) continue;
    const dx = (p[0] - lon0) * kx;
    const dy = (p[1] - lat0) * ky;
    if (dx * dx + dy * dy > RADIUS * RADIUS) continue;
    total++;
    if (f.properties.src === 'estimate') estimated++;
  }
  return { total, estimated, radiusM: RADIUS };
}

