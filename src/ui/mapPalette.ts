import type { ExpressionSpecification } from 'maplibre-gl';
import type { FloorUse } from '../engine';
import type { Finish } from './schemeDetail';
type RGBA = [number, number, number, number];
// Schemes read as pale concrete with a cool cast; uses are told apart by value and a slight hue.
export const USE_COLOURS: Record<FloorUse, RGBA> = {
  residential: [176, 192, 205, 255],
  office: [150, 184, 178, 255],
  parking: [229, 233, 235, 255],
  lobby: [104, 122, 138, 255],
  amenity: [196, 206, 150, 255],
};

export const rgb = (c: number[]) => `rgb(${c[0]},${c[1]},${c[2]})`;


// Use-coloured glazing and concrete; the floor schedule's swatches remain the base hues.
const mix = (base: RGBA, tone: number[], fraction: number): RGBA => [
  ...base.slice(0, 3).map((v, i) => Math.round(v * (1 - fraction) + tone[i] * fraction)), 255,
] as RGBA;

export function finishColour(use: FloorUse, finish: Finish, tone = 0): RGBA {
  const c = USE_COLOURS[use];
  switch (finish) {
    case 'glazing': return mix(c, [37, 66, 79], .53);
    case 'ground': return mix(c, [24, 42, 51], .60);
    case 'parking': return mix(c, [60, 71, 76], .58);
    case 'slab': return mix(c, [246, 247, 243], .68);
    case 'slab-edge': return mix(c, [76, 93, 103], .46);
    case 'roof': return mix(c, [228, 230, 225], .60);
    case 'parapet': return mix(c, [240, 242, 238], .38);
    case 'trunk': return [119, 111, 95, 255];
    case 'canopy': return mix([92, 127, 91, 255], [161, 177, 122], tone);
  }
}
export const dividerColour = (use: FloorUse): RGBA => mix(USE_COLOURS[use], [34, 50, 61], .75);
export const GROUND_COLOUR: RGBA = [203, 213, 198, 255];
export const ILLUSTRATIVE_NOTE = 'Facade, trees and materials are illustrative, not part of the study.';

export const plainContext: ExpressionSpecification = ['match', ['get', 'src'], 'estimate', '#e3e8ea', ['interpolate', ['linear'], ['get', 'h'], 0, '#b9c3c7', 120, '#c4cdd1']];
export const detailedContext: ExpressionSpecification = ['match', ['get', 'src'], 'estimate', '#e3e8ea', ['interpolate', ['linear'], ['get', 'h'], 0, '#b5c1c6', 45, '#bdc8cc', 120, '#c4cdd1']];
