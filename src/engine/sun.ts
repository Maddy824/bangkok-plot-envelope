// Sun position for shadow studies, NOAA solar position algorithm (the one behind the NOAA Solar
// Calculator, gml.noaa.gov/grad/solcalc, after Meeus "Astronomical Algorithms"): declination and
// equation of time from the sun's mean longitude/anomaly, then hour angle -> altitude/azimuth.
// Accuracy is ~0.01° for 1800-2100, far below what matters for building shadows.
// Altitude includes NOAA's atmospheric refraction correction by default ({ refraction: false } for
// the geometric altitude); it is < 0.1° above 10° altitude and ~0.5° at the horizon.
// ΔT (TT − UT, ~70 s) is ignored: < 0.001° on the sun's longitude.
import type { XYZ } from './types';

export interface SunPosition {
  azimuthDeg: number; // clockwise from north, [0, 360)
  altitudeDeg: number; // above the horizon; negative = below
}

/** Below this altitude ground shadows run off to hundreds of metres and are not drawn ("sun too low"). */
export const MIN_SHADOW_ALTITUDE_DEG = 2;

const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;

/** NOAA refraction correction (degrees) for a geometric elevation e (degrees). */
function refractionDeg(e: number): number {
  if (e > 85) return 0;
  const te = Math.tan(e * D2R);
  let arcsec: number;
  if (e > 5) arcsec = 58.1 / te - 0.07 / te ** 3 + 0.000086 / te ** 5;
  else if (e > -0.575) arcsec = 1735 + e * (-518.2 + e * (103.4 + e * (-12.79 + e * 0.711)));
  else arcsec = -20.774 / te;
  return arcsec / 3600;
}

export function sunPosition(
  date: Date,
  latDeg: number,
  lonDeg: number,
  opts: { refraction?: boolean } = {},
): SunPosition {
  const ms = date.getTime();
  const jd = ms / 86400000 + 2440587.5;
  const T = (jd - 2451545) / 36525; // Julian centuries since J2000.0

  const L0 = (((280.46646 + T * (36000.76983 + T * 0.0003032)) % 360) + 360) % 360; // geometric mean longitude
  const M = 357.52911 + T * (35999.05029 - 0.0001537 * T); // mean anomaly
  const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T); // orbit eccentricity
  const Mr = M * D2R;
  const C =
    Math.sin(Mr) * (1.914602 - T * (0.004817 + 0.000014 * T)) +
    Math.sin(2 * Mr) * (0.019993 - 0.000101 * T) +
    Math.sin(3 * Mr) * 0.000289; // equation of centre
  const omega = (125.04 - 1934.136 * T) * D2R;
  const lambda = (L0 + C - 0.00569 - 0.00478 * Math.sin(omega)) * D2R; // apparent longitude
  const eps0 = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60;
  const eps = (eps0 + 0.00256 * Math.cos(omega)) * D2R; // corrected obliquity
  const decl = Math.asin(Math.sin(eps) * Math.sin(lambda));

  const y = Math.tan(eps / 2) ** 2;
  const L0r = L0 * D2R;
  const eqTimeMin =
    4 *
    R2D *
    (y * Math.sin(2 * L0r) -
      2 * e * Math.sin(Mr) +
      4 * e * y * Math.sin(Mr) * Math.cos(2 * L0r) -
      0.5 * y * y * Math.sin(4 * L0r) -
      1.25 * e * e * Math.sin(2 * Mr));

  const utcMin = (((ms / 60000) % 1440) + 1440) % 1440;
  const trueSolarMin = (((utcMin + eqTimeMin + 4 * lonDeg) % 1440) + 1440) % 1440;
  const H = (trueSolarMin / 4 - 180) * D2R; // hour angle, negative in the morning

  const phi = latDeg * D2R;
  const sinAlt = Math.sin(phi) * Math.sin(decl) + Math.cos(phi) * Math.cos(decl) * Math.cos(H);
  let alt = Math.asin(Math.max(-1, Math.min(1, sinAlt))) * R2D;
  let az = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(phi) - Math.tan(decl) * Math.cos(phi)) * R2D + 180;
  az = ((az % 360) + 360) % 360;
  if (opts.refraction !== false) alt += refractionDeg(alt);
  return { azimuthDeg: az, altitudeDeg: alt };
}

/** Unit vector toward the sun in the local frame (x east, y north, z up). */
export function sunVector(pos: SunPosition): XYZ {
  const a = pos.altitudeDeg * D2R;
  const z = pos.azimuthDeg * D2R;
  return [Math.cos(a) * Math.sin(z), Math.cos(a) * Math.cos(z), Math.sin(a)];
}

/** Sun centre above the (refracted) horizon. */
export function isDaylight(pos: SunPosition): boolean {
  return pos.altitudeDeg > 0;
}
