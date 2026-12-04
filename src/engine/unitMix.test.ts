// Unit mix (SiteOptions.unitMix) drives the unit count and, through R29, the parking requirement.
import { describe, it, expect } from 'vitest';
import { computeSite } from './index';
import { makeFrame } from './geo';
import type { Design, LngLat, RoadInput, SiteInput, UnitMixEntry, XY } from './types';

const F = makeFrame([100.5708, 13.7375]);
const ll = (pts: XY[]): LngLat[] => pts.map((p) => F.toLngLat(p));
const rectXY = (w: number, h: number): XY[] => [[0, 0], [w, 0], [w, h], [0, h]];
const road: RoadInput = { id: 's', name: 'Sukhumvit', centerline: ll([[-200, -15.5], [300, -15.5]]), widthM: 31, widthSource: 'user' };

function input(unitMix?: UnitMixEntry[], plot: XY[] = rectXY(30, 40)): SiteInput {
  return { plot: ll(plot), roads: [road], buildingType: 'condo', zoneCode: 'ย.10-4', options: { disabledRules: [], farBonusPct: 0, blankWallEdges: [], stationDistanceM: null, unitMix } };
}
const resArea = (d: Design) => d.floors.filter((f) => f.use === 'residential').reduce((s, f) => s + f.areaM2, 0);
const byId = (ds: Design[], id: 'A' | 'B') => ds.find((d) => d.id === id)!;

describe('unit mix', () => {
  it('default mix (studio 28 m² 30% / 1-bed 35 m² 55% / 2-bed 65 m² 15%): units = 75% of residential area ÷ 37.4 m², split by share', () => {
    const res = computeSite(input());
    for (const d of res.designs) {
      expect(d.units).toBe(Math.floor((0.75 * resArea(d)) / 37.4));
      const b = d.unitBreakdown!;
      expect(b.map((e) => e.label)).toEqual(['studio', '1-bed', '2-bed']);
      expect(b.reduce((s, e) => s + e.count, 0)).toBe(d.units);
      expect(Math.abs(b[2].count - 0.15 * d.units)).toBeLessThanOrEqual(1);
      // 15% of units ≥ 60 m² stay below 1 per 120 m², so the area rule governs
      expect(d.parkingRequired).toBe(Math.ceil(d.gfaM2 / 120));
    }
  });

  it('all units ≥ 60 m² raise required parking above ⌈GFA ÷ 120⌉ (1 space per unit, R29), and it is provided', () => {
    // 50 × 60 m plot: 1 per 60 m² unit = 0.75 × residential area ÷ 60 exceeds GFA ÷ 120 once flats are > 2/3 of GFA
    const res = computeSite(input([{ label: '2-bed', sizeM2: 60, sharePct: 100 }], rectXY(50, 60)));
    for (const d of res.designs) {
      const units = Math.floor((0.75 * resArea(d)) / 60);
      expect(d.units).toBe(units);
      expect(units).toBeGreaterThan(Math.ceil(d.gfaM2 / 120));
      expect(d.parkingRequired).toBe(units);
      expect(d.parkingProvided).toBeGreaterThanOrEqual(d.parkingRequired);
      expect(d.checks.find((c) => c.ruleId === 'R29')!.required).toMatch(new RegExp(`units ≥ 60 m² = ${units}`));
    }
    // the default mix on the same plot needs only the area figure
    for (const d of computeSite(input(undefined, rectXY(50, 60))).designs) expect(d.parkingRequired).toBe(Math.ceil(d.gfaM2 / 120));
  });

  it('low-rise scheme converts floors to parking until the requirement of the remaining flats is met (fixed point)', () => {
    const res = computeSite(input([{ label: '2-bed', sizeM2: 65, sharePct: 50 }, { label: '3-bed', sizeM2: 90, sharePct: 50 }]));
    const A = byId(res.designs, 'A');
    const units = Math.floor((0.75 * resArea(A)) / 77.5);
    expect(A.units).toBe(units);
    expect(A.parkingRequired).toBe(Math.max(units, Math.ceil(A.gfaM2 / 120)));
    expect(A.parkingProvided).toBeGreaterThanOrEqual(A.parkingRequired);
  });

  it('shares not summing to 100 are scaled, with an info issue', () => {
    const odd = computeSite(input([{ label: 'small', sizeM2: 30, sharePct: 1 }, { label: 'large', sizeM2: 60, sharePct: 1 }]));
    const even = computeSite(input([{ label: 'small', sizeM2: 30, sharePct: 50 }, { label: 'large', sizeM2: 60, sharePct: 50 }]));
    const i = odd.issues.find((x) => x.code === 'unit-mix-normalised')!;
    expect(i.severity).toBe('info');
    expect(i.message).toMatch(/2%/);
    expect(odd.designs.map((d) => [d.units, d.parkingRequired])).toEqual(even.designs.map((d) => [d.units, d.parkingRequired]));
    expect(even.issues.map((x) => x.code)).not.toContain('unit-mix-normalised');
  });

  it('invalid entries are ignored with a warning naming them', () => {
    const res = computeSite(input([{ label: 'ghost', sizeM2: -5, sharePct: 40 }, { label: 'nan', sizeM2: 40, sharePct: NaN }, { label: '1-bed', sizeM2: 35, sharePct: 60 }]));
    const ref = computeSite(input([{ label: '1-bed', sizeM2: 35, sharePct: 100 }]));
    const i = res.issues.find((x) => x.code === 'unit-mix-invalid')!;
    expect(i.severity).toBe('warning');
    expect(i.message).toMatch(/ghost/);
    expect(i.message).toMatch(/nan/);
    expect(res.ok).toBe(true);
    expect(res.designs.map((d) => d.units)).toEqual(ref.designs.map((d) => d.units));
  });

  it('a mix with no usable entry falls back to the default mix with a warning', () => {
    const res = computeSite(input([{ label: 'zero', sizeM2: 0, sharePct: 100 }]));
    expect(res.issues.filter((x) => x.code === 'unit-mix-invalid').some((i) => /default/.test(i.message))).toBe(true);
    expect(res.designs.map((d) => d.units)).toEqual(computeSite(input()).designs.map((d) => d.units));
  });

  it('a unit below the 20 m² minimum (R31) warns and fails the R31 check', () => {
    const res = computeSite(input([{ label: 'pod', sizeM2: 15, sharePct: 50 }, { label: '1-bed', sizeM2: 35, sharePct: 50 }]));
    expect(res.issues.find((x) => x.code === 'unit-below-minimum')!.message).toMatch(/pod/);
    expect(byId(res.designs, 'A').checks.find((c) => c.ruleId === 'R31')!.status).toBe('fail');
  });
});
