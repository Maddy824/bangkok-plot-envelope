import { describe, expect, it } from 'vitest';
import { isDaylight, sunPosition, sunVector } from './sun';

// Bangkok (Ratchaprasong area), as used across the tool. Local time is UTC+7 (ICT, no DST).
const LAT = 13.7375;
const LON = 100.5708;

// Reference: JPL Horizons (independent ephemeris, not NOAA), queried 2026-12-04:
//   https://ssd.jpl.nasa.gov/api/horizons.api?format=text&COMMAND='10'&MAKE_EPHEM='YES'&EPHEM_TYPE='OBSERVER'
//     &CENTER='coord@399'&COORD_TYPE='GEODETIC'&SITE_COORD='100.5708,13.7375,0'
//     &START_TIME='2026-06-21 00:00'&STOP_TIME='2026-06-21 11:00'&STEP_SIZE='30m'
//     &QUANTITIES='4'&APPARENT='REFRACTED'&ANG_FORMAT='DEG'
//   (same query for 2026-03-20, 2026-09-23, 2026-12-21). Quantity 4 = apparent azimuth (clockwise from north)
//   and elevation, with Horizons' Earth refraction model, times in UTC.
// Values copied verbatim from the Horizons tables (az, elev in degrees).
const REF: { utc: string; ict: string; az: number; alt: number }[] = [
  { utc: '2026-03-20T01:00:00Z', ict: 'equinox 08:00', az: 96.182955, alt: 22.940094 },
  { utc: '2026-03-20T05:30:00Z', ict: 'equinox 12:30', az: 184.953466, alt: 76.063457 },
  { utc: '2026-06-21T02:00:00Z', ict: 'June solstice 09:00', az: 70.679031, alt: 42.006599 },
  { utc: '2026-06-21T05:30:00Z', ict: 'June solstice 12:30', az: 345.983456, alt: 79.987714 },
  { utc: '2026-06-21T09:00:00Z', ict: 'June solstice 16:00', az: 289.17791, alt: 37.183135 },
  { utc: '2026-09-23T10:30:00Z', ict: 'equinox 17:30 (low sun, refraction matters)', az: 267.429241, alt: 9.787741 },
  { utc: '2026-12-21T02:00:00Z', ict: 'December solstice 09:00', az: 127.452682, alt: 29.467989 },
  { utc: '2026-12-21T05:00:00Z', ict: 'December solstice 12:00', az: 174.083772, alt: 52.64196 },
  { utc: '2026-12-21T08:00:00Z', ict: 'December solstice 15:00', az: 227.592928, alt: 35.291526 },
];

const azDiff = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

describe('sunPosition (NOAA algorithm) against JPL Horizons, Bangkok', () => {
  for (const r of REF) {
    it(`${r.ict} ICT: az ${r.az.toFixed(2)}°, alt ${r.alt.toFixed(2)}° within 0.5°`, () => {
      const p = sunPosition(new Date(r.utc), LAT, LON);
      expect(p.altitudeDeg).toBeGreaterThan(r.alt - 0.5);
      expect(p.altitudeDeg).toBeLessThan(r.alt + 0.5);
      expect(azDiff(p.azimuthDeg, r.az)).toBeLessThan(0.5);
      expect(p.azimuthDeg).toBeGreaterThanOrEqual(0);
      expect(p.azimuthDeg).toBeLessThan(360);
    });
  }

  it('applies atmospheric refraction by default (~0.09° at 10° altitude) and can switch it off', () => {
    const d = new Date('2026-09-23T10:30:00Z');
    const withRefr = sunPosition(d, LAT, LON).altitudeDeg;
    const geometric = sunPosition(d, LAT, LON, { refraction: false }).altitudeDeg;
    // Bennett/NOAA refraction at ~9.7° is about 5.4 arcmin
    expect(withRefr - geometric).toBeGreaterThan(0.07);
    expect(withRefr - geometric).toBeLessThan(0.11);
  });
});

describe('Bangkok sun passes north of the zenith in summer', () => {
  // Bangkok is at 13.74° N; the noon sun is north of overhead whenever the declination exceeds the
  // latitude, i.e. roughly 27 April to 16 August. Solar noon in Bangkok is ~05:15-05:20 UTC.
  it('June solstice noon: sun is in the northern sky (vector points north)', () => {
    const p = sunPosition(new Date('2026-06-21T05:19:00Z'), LAT, LON);
    expect(azDiff(p.azimuthDeg, 0)).toBeLessThan(10);
    expect(sunVector(p)[1]).toBeGreaterThan(0);
  });
  it('mid-May and late July noon: north; early April and early September noon: south', () => {
    const north = ['2026-05-15T05:16:00Z', '2026-07-25T05:24:00Z'];
    const south = ['2026-04-05T05:20:00Z', '2026-09-05T05:16:00Z'];
    for (const t of north) expect(sunVector(sunPosition(new Date(t), LAT, LON))[1]).toBeGreaterThan(0);
    for (const t of south) expect(sunVector(sunPosition(new Date(t), LAT, LON))[1]).toBeLessThan(0);
  });
  it('December solstice noon: sun is due south', () => {
    const p = sunPosition(new Date('2026-12-21T05:18:00Z'), LAT, LON);
    expect(azDiff(p.azimuthDeg, 180)).toBeLessThan(5);
  });
});

describe('sunVector', () => {
  it('points toward the sun in the local frame (x east, y north, z up)', () => {
    const s = sunVector({ azimuthDeg: 180, altitudeDeg: 45 });
    expect(s[0]).toBeCloseTo(0, 9);
    expect(s[1]).toBeCloseTo(-Math.SQRT1_2, 9);
    expect(s[2]).toBeCloseTo(Math.SQRT1_2, 9);
    const e = sunVector({ azimuthDeg: 90, altitudeDeg: 0 });
    expect(e[0]).toBeCloseTo(1, 9);
    expect(e[1]).toBeCloseTo(0, 9);
    expect(e[2]).toBeCloseTo(0, 9);
    const ne = sunVector({ azimuthDeg: 45, altitudeDeg: 30 });
    expect(Math.hypot(...ne)).toBeCloseTo(1, 12);
    expect(ne[0]).toBeCloseTo(Math.cos(Math.PI / 6) * Math.SQRT1_2, 9);
    expect(ne[2]).toBeCloseTo(0.5, 9);
  });
});

describe('isDaylight', () => {
  it('true at noon, false after sunset (18:00 ICT in December: Horizons −1.26°)', () => {
    expect(isDaylight(sunPosition(new Date('2026-12-21T05:00:00Z'), LAT, LON))).toBe(true);
    const dusk = sunPosition(new Date('2026-12-21T11:00:00Z'), LAT, LON);
    expect(dusk.altitudeDeg).toBeLessThan(0);
    expect(isDaylight(dusk)).toBe(false);
    expect(isDaylight(sunPosition(new Date('2026-06-20T20:00:00Z'), LAT, LON))).toBe(false); // 03:00 ICT
  });
});
