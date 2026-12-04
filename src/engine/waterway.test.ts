import { describe, it, expect } from 'vitest';
import { computeSite } from './index';
import { makeFrame } from './geo';
import type { LngLat, RoadInput, SiteInput, XY, WaterwayInput, SiteResult } from './types';

const F = makeFrame([100.5708, 13.7375]);
const ll = (pts: XY[]): LngLat[] => pts.map((p) => F.toLngLat(p));
const rectXY = (w: number, h: number): XY[] => [[0, 0], [w, 0], [w, h], [0, h]];
const road: RoadInput = { id: 'r', name: 'Soi R', centerline: ll([[-200, -6], [300, -6]]), widthM: 12, widthSource: 'user' };

function input(waterways: WaterwayInput[], disabled: string[] = []): SiteInput {
  return {
    plot: ll(rectXY(30, 40)),
    roads: [road],
    buildingType: 'condo',
    zoneCode: 'ย.10-4',
    options: { disabledRules: disabled, farBonusPct: 0, blankWallEdges: [], stationDistanceM: null },
    waterways,
  };
}
const canal = (x: number, w: number): WaterwayInput => ({ id: 'k', name: 'Khlong Test', kind: 'canal', line: ll([[x, -100], [x, 200]]), widthM: w, widthSource: 'osm' });
const lake: WaterwayInput = { id: 'l', name: 'Big Pond', kind: 'water', polygon: ll([[31, -100], [200, -100], [200, 200], [31, 200]]), widthM: 0, widthSource: 'osm' };

/** Largest x of any vertex of any tier of the envelope (local frame of the result). */
function maxX(res: SiteResult, regime: 'lowrise' | 'highrise'): number {
  // result frame origin is the plot centroid: shift by the plot's min x
  const x0 = Math.min(...res.plotLocal.map((p) => p[0]));
  let m = -Infinity;
  for (const t of res.envelopes![regime].tiers) for (const poly of t.polygons) for (const p of poly[0]) m = Math.max(m, p[0] - x0);
  return m;
}

describe('waterway setbacks (R27, MR55 ข้อ 42)', () => {
  const base = computeSite(input([]));

  it('narrow canal (< 10 m): 3 m from the bank, applied to the low-rise tiers', () => {
    const res = computeSite(input([canal(34.5, 8)])); // bank at x = 30.5 → keep x ≤ 27.5 (R21 alone gives 28)
    expect(res.ok).toBe(true);
    expect(maxX(base, 'lowrise')).toBeCloseTo(28, 2);
    expect(maxX(res, 'lowrise')).toBeCloseTo(27.5, 1);
    expect(res.rules.find((r) => r.id === 'R27')!.applies).toBe(true);
    expect(res.rules.find((r) => r.id === 'R27')!.value).toMatch(/3 m/);
    const i = res.issues.find((x) => x.code === 'waterway')!;
    expect(i.severity).toBe('info');
    expect(i.message).toMatch(/Khlong Test/);
  });

  it('wide waterway (≥ 10 m): 6 m from the bank', () => {
    const res = computeSite(input([canal(37, 12)])); // bank at 31 → x ≤ 25
    expect(maxX(res, 'lowrise')).toBeCloseTo(25, 1);
  });

  it('lake over 1 ha: 12 m, cuts both regimes and marks R27 faces', () => {
    const res = computeSite(input([lake])); // bank at 31 → x ≤ 19
    expect(maxX(res, 'lowrise')).toBeCloseTo(19, 1);
    expect(maxX(res, 'highrise')).toBeCloseTo(19, 1);
    expect(res.envelopes!.highrise.volumeM3).toBeLessThan(base.envelopes!.highrise.volumeM3);
    expect(res.envelopes!.lowrise.faces.some((f) => f.kind === 'wall' && f.ruleId === 'R27')).toBe(true);
    expect(res.envelopes!.highrise.faces.some((f) => f.kind === 'wall' && f.ruleId === 'R27')).toBe(true);
    expect(res.issues.find((x) => x.code === 'waterway')!.message).toMatch(/12 m/);
  });

  it('switching R27 off removes the waterway setback', () => {
    const res = computeSite(input([lake], ['R27']));
    expect(maxX(res, 'lowrise')).toBeCloseTo(28, 2);
    expect(res.rules.find((r) => r.id === 'R27')!.enabled).toBe(false);
  });

  it('a waterway more than 30 m away does not apply', () => {
    const res = computeSite(input([canal(80, 8)]));
    expect(res.rules.find((r) => r.id === 'R27')!.applies).toBe(false);
    expect(res.issues.map((x) => x.code)).not.toContain('waterway');
    expect(res.envelopes!.lowrise.volumeM3).toBeCloseTo(base.envelopes!.lowrise.volumeM3, 3);
  });

  it('a plot overlapping the water itself warns', () => {
    const res = computeSite(input([canal(31, 8)])); // water spans x 27..35
    const i = res.issues.find((x) => x.code === 'plot-in-water')!;
    expect(i.severity).toBe('warning');
    expect(i.message).toMatch(/Khlong Test/);
  });

  it('a plot completely in water is refused even without a road or with R27 switched off', () => {
    const res = computeSite({ ...input([canal(15, 80)], ['R27']), roads: [] });
    expect(res.ok).toBe(false);
    expect(res.envelopes).toBeNull();
    expect(res.issues.find(x => x.code === 'plot-in-water')).toMatchObject({ severity: 'error', message: expect.stringMatching(/Redraw/) });
  });

  it('designs stay out of the waterway setback', () => {
    const res = computeSite(input([lake]));
    const x0 = Math.min(...res.plotLocal.map((p) => p[0]));
    for (const d of res.designs) for (const f of d.floors) for (const poly of f.polygons) for (const p of poly[0]) expect(p[0] - x0).toBeLessThanOrEqual(19 + 0.01);
  });
});
