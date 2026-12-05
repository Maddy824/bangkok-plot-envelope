import { expect, it } from 'vitest';
import { type Color, createExpression, latest, type StylePropertySpecification } from '@maplibre/maplibre-gl-style-spec';
import { detailedContext, plainContext } from './mapPalette';

it.each([['plain', plainContext], ['detailed', detailedContext]] as const)('%s context uses paler colours for estimated heights at any height', (_mode, paint) => {
  const parsed = createExpression(paint, 'fill-extrusion-color', latest['paint_fill-extrusion']['fill-extrusion-color'] as StylePropertySpecification);
  expect(parsed.result).toBe('success');
  if (parsed.result !== 'success') return;
  const colour = (h: number, src: string): Color => parsed.value.evaluate({ zoom: 17 }, { type: 'Polygon', properties: {h, src} });
  for (const h of [0,15,45,120,250]) for (const knownHeight of [0,15,45,120,250]) for (const src of ['osm-height','osm-levels']) {
    const pale = colour(h, 'estimate');
    const known = colour(knownHeight, src);
    expect(pale.r - known.r).toBeGreaterThan(.05);
    expect(pale.g - known.g).toBeGreaterThan(.05);
    expect(pale.b - known.b).toBeGreaterThan(.05);
  }
});
