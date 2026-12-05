// SiteResult.assumptions: every assumption the answer depends on, with a concrete "if wrong" for this plot.
import { describe, it, expect } from 'vitest';
import { computeSite } from './index';
import { makeFrame } from './geo';
import type { AssumptionItem, Design, LngLat, RoadInput, SiteInput, WaterwayInput, XY } from './types';

const F = makeFrame([100.5708, 13.7375]);
const ll = (pts: XY[]): LngLat[] => pts.map((p) => F.toLngLat(p));
const rectXY = (w: number, h: number): XY[] => [[0, 0], [w, 0], [w, h], [0, h]];
const roadEW = (id: string, W: number, y: number, over: Partial<RoadInput> = {}): RoadInput => ({ id, name: id, centerline: ll([[-200, y], [300, y]]), widthM: W, widthSource: 'user', ...over });

function input(plot: XY[], roads: RoadInput[], over: Partial<SiteInput> = {}, disabled: string[] = []): SiteInput {
  return { plot: ll(plot), roads, buildingType: 'condo', zoneCode: 'ย.10-4', options: { disabledRules: disabled, farBonusPct: 0, blankWallEdges: [], stationDistanceM: null }, ...over };
}
const item = (xs: AssumptionItem[] | undefined, id: string) => xs?.find((a) => a.id === id);
const B = (ds: Design[]) => ds.find((d) => d.id === 'B')!;
const A = (ds: Design[]) => ds.find((d) => d.id === 'A')!;
const m2 = (x: number) => (Math.round(x / 10) * 10).toLocaleString('en-US');

describe('assumptions list', () => {
  const wide = computeSite(input(rectXY(30, 40), [roadEW('sukhumvit', 31, -15.5)]));

  it('lists every core assumption, each complete', () => {
    const ids = wide.assumptions!.map((a) => a.id);
    for (const id of ['road-width:sukhumvit', 'right-of-way', 'parking-in-gfa', 'unit-mix', 'floor-heights', 'whole-floor-width', 'daylight-depth', 'walls-with-openings', 'plan-2013', 'eia', 'special-areas']) expect(ids).toContain(id);
    for (const a of wide.assumptions!) {
      expect(a.label.length, a.id).toBeGreaterThan(3);
      expect(a.value.length, a.id).toBeGreaterThan(5);
      expect(a.basis.length, a.id).toBeGreaterThan(5);
      expect(a.ifWrong.length, a.id).toBeGreaterThan(20);
      expect(a.ruleIds.length, a.id).toBeGreaterThan(0);
      expect(['high', 'medium', 'low']).toContain(a.severity);
    }
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('parking in GFA (R13): an expanded same-podium trial needing more parking is not a fitting gain', () => {
    // B stops at the FAR cap and the 31 m road's height plane leaves room above, so with parking out of FAR the
    // tower on the same podium gains about its parking floor area in flats (upper plates may be a little smaller)
    const b = B(wide.designs);
    expect(b.binding!.ruleId).toBe('R3');
    const parking = b.floors.filter((f) => f.use === 'parking').reduce((s, f) => s + f.areaM2, 0);
    expect(parking).toBeGreaterThan(500);
    const a = item(wide.assumptions, 'parking-in-gfa')!;
    expect(a.ifWrong).toMatch(/rejected same-mask\/podium trial.*fails R29/);
    expect(a.ifWrong).toContain('No additional fitting area established');
    expect(a.ifWrong).not.toMatch(/could add about/);
    expect(a.ifWrong).toMatch(/more parking spaces/);
    expect(a.ruleIds).toContain('R13');
    expect(a.severity).toBe('low');
  });

  it('parking in GFA (R13): no gain claimed when scheme B is not capped by FAR', () => {
    const soi = computeSite(input(rectXY(30, 40), [roadEW('soi', 6, -3)]));
    const b = B(soi.designs);
    expect(b.binding!.ruleId).not.toBe('R3');
    expect(item(soi.assumptions, 'parking-in-gfa')!.ifWrong).toMatch(/not (by the FAR cap|change)/);
  });

  it('R13 switched off: parking floors stop counting against the FAR cap', () => {
    const off = computeSite(input(rectXY(30, 40), [roadEW('sukhumvit', 31, -15.5)], {}, ['R13']));
    const b = B(off.designs);
    const parking = b.floors.filter((f) => f.use === 'parking').reduce((s, f) => s + f.areaM2, 0);
    expect(parking).toBeGreaterThan(0);
    expect(b.gfaM2 - parking).toBeLessThanOrEqual(off.totals!.gfaCapM2 + 1e-6);
    expect(b.gfaM2).toBeGreaterThan(off.totals!.gfaCapM2);
    expect(b.checks.find((c) => c.ruleId === 'R3')!.status).toBe('pass');
  });

  it('road width from the BMA register near a threshold: names the flip width and the rule', () => {
    const res = computeSite(input(rectXY(30, 40), [roadEW('soi', 9.5, -4.75, { widthSource: 'bma', name: 'Soi Phrom Chit' })]));
    const a = item(res.assumptions, 'road-width:soi')!;
    expect(a.value).toMatch(/9\.5 m/);
    expect(a.value).toMatch(/BMA/);
    expect(a.ifWrong).toMatch(/10(\.0)? m/);
    expect(a.ifWrong).toMatch(/R24/);
    expect(a.severity).toBe('high');
  });

  it('a user width with no threshold in its plausible range is low severity', () => {
    expect(item(wide.assumptions, 'road-width:sukhumvit')!.severity).toBe('low');
  });

  it('2013 plan vs draft: gives the FAR 6 floor-area cap for this plot', () => {
    const a = item(wide.assumptions, 'plan-2013')!;
    expect(a.ifWrong).toContain('7,200 m²'); // 6 × 1,200 m²
    expect(a.ifWrong).toContain('9,600 m²');
  });

  it('floor heights: says whether a 0.2 m taller floor costs scheme A a storey under 23 m', () => {
    const a = item(wide.assumptions, 'floor-heights')!;
    expect(a.value).toMatch(/3\.0 m/);
    // 4.5 + 6 × 3.0 = 22.5 < 23 (7 storeys); 4.5 + 6 × 3.2 = 23.7 ≥ 23 (6 storeys)
    expect(a.ifWrong).toMatch(/3\.2 m/);
    expect(a.ifWrong).toMatch(/6 storeys/);
  });

  it('unit mix: what an all-60 m² mix would need in scheme B', () => {
    const a = item(wide.assumptions, 'unit-mix')!;
    expect(a.value).toMatch(/default/i);
    expect(a.ifWrong).toMatch(/60 m²/);
    expect(a.ruleIds).toContain('R29');
  });

  it('waterway width defaults are listed only when a waterway with a default width is near', () => {
    expect(item(wide.assumptions, 'waterway-width:k1')).toBeUndefined();
    const k: WaterwayInput = { id: 'k1', name: 'Khlong Test', kind: 'canal', line: ll([[-100, 44], [200, 44]]), widthM: 6, widthSource: 'default' };
    const res = computeSite(input(rectXY(30, 40), [roadEW('sukhumvit', 31, -15.5)], { waterways: [k] }));
    const a = item(res.assumptions, 'waterway-width:k1')!;
    expect(a.value).toMatch(/Khlong Test/);
    expect(a.ifWrong).toMatch(/6 m/);
    expect(a.ruleIds).toContain('R27');
    const osm = computeSite(input(rectXY(30, 40), [roadEW('sukhumvit', 31, -15.5)], { waterways: [{ ...k, widthSource: 'osm' }] }));
    expect(item(osm.assumptions, 'waterway-width:k1')).toBeUndefined();
  });

  it('hotel: room assumptions replace the unit mix', () => {
    const res = computeSite(input(rectXY(30, 40), [roadEW('sukhumvit', 31, -15.5)], { buildingType: 'hotel' }));
    const ids = res.assumptions!.map((a) => a.id);
    expect(ids).toContain('hotel-rooms');
    expect(ids).toContain('hotel-no-hall');
    expect(ids).not.toContain('unit-mix');
    expect(item(res.assumptions, 'hotel-rooms')!.value).toContain(`${B(res.designs).units} rooms`);
  });

  it('EIA: names the schemes over the commonly quoted threshold', () => {
    const a = item(wide.assumptions, 'eia')!;
    expect(a.ifWrong).toContain(`${B(wide.designs).units} units`);
    expect(A(wide.designs).units).toBeGreaterThan(0);
  });
});

it('describes parking efficiency and the actual FAR treatment when R13 is off', () => {
  const res = computeSite(input(rectXY(30, 40), [roadEW('sukhumvit', 31, -15.5)], {}, ['R13']));
  expect(item(res.assumptions, 'parking-in-gfa')!.value).toMatch(/excluded from FAR/i);
  const efficiency = item(res.assumptions, 'parking-efficiency')!;
  expect(efficiency.value).toContain('30 m²');
  expect(efficiency.ifWrong).toMatch(/more.*floor area/i);
});
