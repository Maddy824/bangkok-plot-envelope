import type { FloorUse } from '../engine';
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

