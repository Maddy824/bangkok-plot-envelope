import { describe, expect, it } from 'vitest';
import { makeFrame } from '../../engine/geo';
import type { BuildingFC } from '../../data/load';
import { selectNeighbours } from './neighbours';

const ORIGIN: [number, number] = [100.5708, 13.7375];
const frame = makeFrame(ORIGIN);

/** A square building of side s (m) centred at local (x, y). */
function square(id: number, x: number, y: number, s: number, h: number, min_h = 0) {
  const ring = [
    [x - s / 2, y - s / 2],
    [x + s / 2, y - s / 2],
    [x + s / 2, y + s / 2],
    [x - s / 2, y + s / 2],
    [x - s / 2, y - s / 2],
  ].map((p) => frame.toLngLat(p as [number, number]));
  return { type: 'Feature' as const, id, properties: { h, min_h, src: 'osm-height' as const }, geometry: { type: 'Polygon' as const, coordinates: [ring] } };
}

const PLOT: [number, number][] = [
  [-20, -20],
  [20, -20],
  [20, 20],
  [-20, 20],
];

describe('neighbour selection for the shadow study', () => {
  const fc: BuildingFC = {
    type: 'FeatureCollection',
    features: [square(1, 0, 0, 10, 12), square(2, 100, 0, 10, 30, 3), square(3, 0, 240, 10, 20), square(4, 600, 0, 10, 50), square(5, 0, -150, 10, 0)],
  };

  it('keeps buildings within ~250 m of the plot as prisms in local metres, min_h..h', () => {
    const ps = selectNeighbours(fc, ORIGIN, PLOT, [1]);
    expect(ps.map((p) => p.id).sort()).toEqual([2, 3]);
    const b = ps.find((p) => p.id === 2)!;
    expect(b.zBottom).toBe(3);
    expect(b.zTop).toBe(30);
    const xs = b.ring.map((p) => p[0]);
    expect(Math.min(...xs)).toBeCloseTo(95, 1);
    expect(Math.max(...xs)).toBeCloseTo(105, 1);
    // the closing vertex of the GeoJSON ring is dropped (engine rings are open)
    expect(b.ring).toHaveLength(4);
  });

  it('leaves out buildings on the plot (hidden on the map; the scheme replaces them) and those with no height', () => {
    const ids = selectNeighbours(fc, ORIGIN, PLOT, [1]).map((p) => p.id);
    expect(ids).not.toContain(1);
    expect(ids).not.toContain(5);
  });

  it('takes every polygon of a MultiPolygon', () => {
    const a = square(7, 50, 0, 6, 9).geometry.coordinates;
    const b = square(7, -50, 0, 6, 9).geometry.coordinates;
    const multi: BuildingFC = {
      type: 'FeatureCollection',
      features: [{ type: 'Feature', id: 7, properties: { h: 9, min_h: 0, src: 'estimate' }, geometry: { type: 'MultiPolygon', coordinates: [a, b] } }],
    };
    expect(selectNeighbours(multi, ORIGIN, PLOT, [])).toHaveLength(2);
  });
});
