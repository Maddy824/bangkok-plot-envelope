import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { computeWidthSensitivity } from './index';
import { findRoads, findZone, roadNetworkFor } from '../data/site';
import { EXAMPLE_PLOT } from '../ui/format';
import type { RoadFC, ZoneFC } from '../data/load';
import type { RoadInput, SiteInput } from './types';

const load = <T>(f: string): T => JSON.parse(readFileSync(new URL(`../../public/data/${f}`, import.meta.url), 'utf8')) as T;

function exampleInput(): SiteInput {
  const data = load<RoadFC>('roads.geojson');
  const roads = findRoads(EXAMPLE_PLOT, data);
  const zone = findZone(EXAMPLE_PLOT, load<ZoneFC>('zones.geojson'));
  return {
    plot: EXAMPLE_PLOT,
    roadNetwork: roadNetworkFor(data, roads),
    roads: roads.map((r) => ({ id: r.id, name: r.name_en || r.name, centerline: r.centerline, widthM: r.width, widthSource: r.wsrc, osmClass: r.cls, registered: r.wsrc === 'bma' })),
    buildingType: 'condo',
    zoneCode: zone?.code ?? null,
    options: { disabledRules: [], farBonusPct: 0, blankWallEdges: [], stationDistanceM: null },
  };
}
const inp = exampleInput();
const soi = inp.roads.find((r) => r.name === 'Soi Phrom Chit')!;
const withRoad = (patch: Partial<RoadInput>): SiteInput => ({ ...inp, roads: inp.roads.map((r) => (r.id === soi.id ? { ...r, ...patch } : r)) });

describe('width sensitivity: Soi Phrom Chit (9.5 m, BMA register)', () => {
  const ws = computeWidthSensitivity(inp, soi.id);

  it('samples current ± 2 m, including the current width and the 10 m threshold', () => {
    expect(ws.currentWidthM).toBe(9.5);
    expect(ws.widthSource).toBe('bma');
    expect(ws.rangeM).toEqual([7.5, 11.5]);
    const w = ws.samples.map((s) => s.widthM);
    expect(w).toContain(9.5);
    expect(w).toContain(10);
    expect(w[0]).toBe(7.5);
    expect(w[w.length - 1]).toBe(11.5);
    for (let k = 1; k < w.length; k++) expect(w[k]).toBeGreaterThan(w[k - 1]);
  });

  it('a tower is allowed from 10 m (R24), not below', () => {
    const at = (x: number) => ws.samples.find((s) => s.widthM === x)!;
    expect(at(9.5).towerAllowed).toBe(false);
    expect(at(9.5).highriseGfaM2).toBe(0);
    expect(at(10).towerAllowed).toBe(true);
    expect(at(10).highriseGfaM2).toBeGreaterThan(at(10).lowriseGfaM2);
    expect(at(10).bestGfaM2).toBe(Math.max(at(10).lowriseGfaM2, at(10).highriseGfaM2));
    expect(at(10).bestFar).toBeGreaterThan(at(9.5).bestFar);
  });

  it('flips: tower at 10.0 m and the R14 bracket at 10.0 m, as sentences', () => {
    const tower = ws.flips.find((f) => /tower becomes possible/i.test(f.what))!;
    expect(tower.atWidthM).toBe(10);
    expect(tower.what).toMatch(/10\.0 m.*MR33 ข้อ 2.*≥ 10 m/);
    const r14 = ws.flips.find((f) => /R14/.test(f.what))!;
    expect(r14.atWidthM).toBe(10);
    expect(r14.what).toMatch(/R14/);
  });

  it(`runs within budget (${process.env.CI ? 1500 : 500} ms)`, () => {
    const t0 = performance.now();
    const r = computeWidthSensitivity(inp, soi.id);
    expect(performance.now() - t0).toBeLessThan(process.env.CI ? 1500 : 500);
    expect(r.computeMs).toBeGreaterThan(0);
  });
});

describe('width sensitivity ranges', () => {
  it('class-default residential soi: 4–16 m, flips at 10 m', () => {
    const ws = computeWidthSensitivity(withRoad({ widthM: 6, widthSource: 'class-default', osmClass: 'residential' }), soi.id);
    expect(ws.rangeM).toEqual([4, 16]);
    const w = ws.samples.map((s) => s.widthM);
    for (const t of [6, 10]) expect(w).toContain(t);
    expect(ws.flips.map((f) => f.atWidthM)).toContain(10);
  });
  it('class-default tertiary: 8–20 m, includes 18 and 20; no R14 change inside the range above 20 m', () => {
    const ws = computeWidthSensitivity(withRoad({ widthM: 12, widthSource: 'class-default', osmClass: 'tertiary' }), soi.id);
    expect(ws.rangeM).toEqual([8, 20]);
    const w = ws.samples.map((s) => s.widthM);
    for (const t of [10, 18, 20]) expect(w).toContain(t);
    expect(ws.flips.some((f) => f.atWidthM === 20)).toBe(false);
  });
  it('user width: ± 25%, R14 bracket change at 20 m', () => {
    const ws = computeWidthSensitivity(withRoad({ widthM: 20, widthSource: 'user' }), soi.id);
    expect(ws.rangeM).toEqual([15, 25]);
    expect(ws.flips.some((f) => f.atWidthM === 20 && /R14/.test(f.what))).toBe(true);
  });
  it('BMA width near the floor: never below 3 m', () => {
    const ws = computeWidthSensitivity(withRoad({ widthM: 4, widthSource: 'bma' }), soi.id);
    expect(ws.rangeM).toEqual([3, 6]);
  });
  it('unknown road: empty result, no throw', () => {
    const ws = computeWidthSensitivity(inp, 'nope');
    expect(ws.samples).toEqual([]);
    expect(ws.flips).toEqual([]);
  });
});
