import { expect, it, vi } from 'vitest';
import type { GeoJSONStoreFeatures } from 'terra-draw';
import type { LngLat } from '../engine/types';
import { drawValidation, plotEditFlags, sameDrawnPlot } from './drawValidation';

it('select-mode feature validation refuses crossings and explains them', () => {
  const report = vi.fn();
  const flags = plotEditFlags(drawValidation(report));
  const polygon = (ring: LngLat[]): GeoJSONStoreFeatures => ({
    type: 'Feature', properties: { mode: 'polygon' },
    geometry: { type: 'Polygon', coordinates: [[...ring, ring[0]]] },
  });
  expect(flags.polygon.feature.selfIntersectable).toBe(true);
  expect(flags.polygon.feature.validation(polygon([[0,0],[1,1],[1,0],[0,1]])).valid).toBe(false);
  expect(report).toHaveBeenCalledWith(expect.stringContaining('cross itself'));
  report.mockClear();
  expect(flags.polygon.feature.validation(polygon([[0,0],[1,0],[1,1],[0,1]])).valid).toBe(true);
  expect(report).not.toHaveBeenCalled();
});

it('a rejected drag finishing on the previous rounded plot is a no-op', () => {
  const previous: LngLat[] = [[100.570600001,13.737068],[100.5711,13.737034],[100.57114,13.7373]];
  const drawn: LngLat[] = [[100.5706,13.737068],[100.5711,13.737034],[100.57114,13.7373]];
  expect(sameDrawnPlot(previous, drawn)).toBe(true);
  expect(sameDrawnPlot(null, drawn)).toBe(false);
  expect(sameDrawnPlot(previous, [[100.57061,13.737068], ...drawn.slice(1)])).toBe(false);
});
