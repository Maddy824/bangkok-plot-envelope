import { expect, it } from 'vitest';
import { type Color, createExpression, latest, type StylePropertySpecification } from '@maplibre/maplibre-gl-style-spec';
import { detailedContext, finishColour, plainContext } from './mapPalette';
import type { FloorUse } from '../engine';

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


it('slabs and ground-floor glazing have a stronger value rhythm without losing use hues', () => {
  const value = (c: number[]) => c[0]*.2126+c[1]*.7152+c[2]*.0722;
  for (const use of ['residential','office','parking','lobby','amenity'] as FloorUse[]) {
    expect(value(finishColour(use,'slab'))-value(finishColour(use,'glazing'))).toBeGreaterThan(70);
    expect(value(finishColour(use,'glazing'))-value(finishColour(use,'ground'))).toBeGreaterThan(8);
  }
  const home = finishColour('residential','glazing');
  const office = finishColour('office','glazing');
  expect(home[2]-home[1]).toBeGreaterThan(office[2]-office[1]);
  expect(finishColour('amenity','canopy',.1)).not.toEqual(finishColour('amenity','canopy',.8));
});

it.each([['plain', plainContext], ['detailed', detailedContext]] as const)('%s context lightens tall mapped buildings rather than making them heavier', (_mode, paint) => {
  const expr = createExpression(paint, 'fill-extrusion-color', latest['paint_fill-extrusion']['fill-extrusion-color'] as StylePropertySpecification);
  expect(expr.result).toBe('success');
  if (expr.result !== 'success') return;
  const at = (h: number): Color => expr.value.evaluate({zoom: 19}, {type:'Polygon',properties:{h,src:'osm-height'}});
  const low = at(10), tall = at(200);
  expect(tall.r).toBeGreaterThan(low.r);
  expect(tall.g).toBeGreaterThan(low.g);
  expect(tall.b).toBeGreaterThan(low.b);
});
