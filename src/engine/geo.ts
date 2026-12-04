// Local tangent plane on the WGS84 ellipsoid, centred on the plot.
// x = Δλ · N · cos φ0, y = Δφ · M, with the meridional (M) and prime-vertical (N)
// radii of curvature at φ0. Error at plot scale is ~1 mm (DECISIONS: never turf or Mercator).
import type { LngLat, XY } from './types';

const A = 6378137;
const F = 1 / 298.257223563;
const E2 = F * (2 - F);
const D2R = Math.PI / 180;

export interface Frame {
  origin: LngLat;
  toLocal(p: LngLat): XY;
  toLngLat(p: XY): LngLat;
}

export function makeFrame(origin: LngLat): Frame {
  const phi0 = origin[1] * D2R;
  const s = Math.sin(phi0);
  const w = 1 - E2 * s * s;
  const N = A / Math.sqrt(w);
  const M = (A * (1 - E2)) / (w * Math.sqrt(w));
  const kx = N * Math.cos(phi0) * D2R;
  const ky = M * D2R;
  return {
    origin,
    toLocal: (p) => [(p[0] - origin[0]) * kx, (p[1] - origin[1]) * ky],
    toLngLat: (p) => [origin[0] + p[0] / kx, origin[1] + p[1] / ky],
  };
}

/** The draw adapter stores coordinates to seven decimal places. */
export const roundPlotCoordinate = (p: number[]): LngLat =>
  [Math.round(p[0] * 1e7) / 1e7, Math.round(p[1] * 1e7) / 1e7];
