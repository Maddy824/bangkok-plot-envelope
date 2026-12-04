/// <reference types="node" />
// Building-type registry (rules.ts BUILDING_TYPES): the engine has no per-type branches, and a new
// type (hotel) works end to end from its registry entry alone.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { computeSite } from './index';
import { BUILDING_TYPES } from './rules';
import { requiredParking } from './buildingType';
import { makeFrame } from './geo';
import type { LngLat, RoadInput, SiteInput, XY } from './types';

const F = makeFrame([100.5708, 13.7375]);
const ll = (pts: XY[]): LngLat[] => pts.map((p) => F.toLngLat(p));
const rectXY = (w: number, h: number): XY[] => [[0, 0], [w, 0], [w, h], [0, h]];
const roadEW = (id: string, W: number, y: number): RoadInput => ({ id, name: id, centerline: ll([[-200, y], [300, y]]), widthM: W, widthSource: 'user' });

function input(plot: XY[], roads: RoadInput[], type: string, over: Partial<SiteInput['options']> = {}): SiteInput {
  return { plot: ll(plot), roads, buildingType: type, zoneCode: 'ย.10-4', options: { disabledRules: [], farBonusPct: 0, blankWallEdges: [], stationDistanceM: null, ...over } };
}

describe('building-type registry', () => {
  it('an unknown building type is an error naming the known types', () => {
    const res = computeSite(input(rectXY(30, 40), [roadEW('r', 12, -6)], 'warehouse'));
    expect(res.ok).toBe(false);
    const i = res.issues.find((x) => x.code === 'unknown-building-type')!;
    expect(i.severity).toBe('error');
    expect(i.message).toMatch(/warehouse/);
    for (const id of ['condo', 'office', 'hotel']) expect(i.message).toContain(id);
  });

  it('no engine source outside rules.ts names a building type id', () => {
    const dir = new URL('./', import.meta.url);
    const files = readdirSync(dir).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && f !== 'rules.ts');
    // types.ts is the contract: FloorUse has an 'office' floor use, which is not a building type id
    const ids = Object.keys(BUILDING_TYPES);
    expect(ids.length).toBeGreaterThanOrEqual(3);
    const hits: string[] = [];
    for (const f of files) {
      let src = readFileSync(new URL(f, dir), 'utf8');
      if (f === 'types.ts') {
        expect(src).not.toMatch(/BuildingType\s*=\s*['"]/);
        src = src.replace(/export type FloorUse[^;]*;/, '');
      }
      for (const id of ids) if (new RegExp(`['"\`]${id}['"\`]`).test(src)) hits.push(`${f}: '${id}'`);
    }
    expect(hits).toEqual([]);
  });
});

describe('hotel parking (BMA44 ข้อ 84(2), (16); MR7 ข้อ 3(1)(ซ))', () => {
  const hotel = BUILDING_TYPES.hotel;
  const p = (rooms: number, gfaM2: number) => requiredParking(hotel, { gfaM2, units: rooms, bigUnits: 0 }, { disabledRules: [] });
  it('10 spaces for the first 30 rooms, 1 per 5 rooms to 100, 1 per 10 rooms above', () => {
    expect(p(20, 1500)).toBe(10);
    expect(p(80, 1900)).toBe(20); // 10 + 50/5
    expect(p(81, 1900)).toBe(21); // 10 + ⌈51/5⌉
    expect(p(130, 1999)).toBe(27); // 10 + 70/5 + 30/10
  });
  it('a large building (> 2,000 m²) needs at least 1 per 120 m² of floor area, whichever is more', () => {
    expect(p(130, 6000)).toBe(50); // max(27, 6000/120)
    expect(p(600, 6000)).toBe(74); // max(10 + 14 + 500/10, 50)
    expect(p(600, 6001)).toBe(74); // ⌈6001/120⌉ = 51 < 74
  });
  it('switched off (R35) needs no parking', () => {
    expect(requiredParking(hotel, { gfaM2: 6000, units: 130, bigUnits: 0 }, { disabledRules: ['R35'] })).toBe(0);
  });
});

describe('hotel end to end through computeSite', () => {
  // 60 × 60 m plot on a 10 m road: big enough for well over 80 rooms in the tower
  const big = computeSite(input(rectXY(60, 60), [roadEW('r', 10, -5)], 'hotel'));
  const B = big.designs.find((d) => d.id === 'B')!;
  const A = big.designs.find((d) => d.id === 'A')!;

  it('computes, with hotel rooms on 3.2 m floors', () => {
    expect(big.ok).toBe(true);
    const rooms = B.floors.filter((f) => f.use === 'residential');
    expect(rooms.length).toBeGreaterThan(3);
    for (const f of rooms) expect(f.zTop - f.zBottom).toBeCloseTo(3.2, 9);
    expect(B.units).toBeGreaterThan(80);
  });

  it('open space: 30% of the plot under its own rule R15a (hotel counts as residential use, BMA44 ข้อ 4(112), 52)', () => {
    expect(big.totals!.openSpacePctOfPlot).toBe(30);
    expect(A.checks.find((c) => c.ruleId === 'R15a')).toBeDefined();
    expect(A.checks.find((c) => c.ruleId === 'R15' || c.ruleId === 'R16')).toBeUndefined();
    expect(big.rules.find((r) => r.id === 'R15a')!.applies).toBe(true);
    expect(big.rules.find((r) => r.id === 'R15')!.applies).toBe(false);
    const off = computeSite(input(rectXY(60, 60), [roadEW('r', 10, -5)], 'hotel', { disabledRules: ['R15a'] }));
    expect(off.totals!.openSpacePctOfPlot).toBe(0);
  });

  it('use check R8b: > 80 rooms on a 10 m road with no station fails; a station within 500 m or a 12 m road passes', () => {
    expect(B.checks.find((c) => c.ruleId === 'R8b')!.status).toBe('fail');
    expect(B.checks.find((c) => c.ruleId === 'R8a' || c.ruleId === 'R8')).toBeUndefined();
    const st = computeSite(input(rectXY(60, 60), [roadEW('r', 10, -5)], 'hotel', { stationDistanceM: 400 }));
    expect(st.designs.find((d) => d.id === 'B')!.checks.find((c) => c.ruleId === 'R8b')!.status).toBe('pass');
    const wide = computeSite(input(rectXY(60, 60), [roadEW('r', 12, -6)], 'hotel'));
    expect(wide.designs.find((d) => d.id === 'B')!.checks.find((c) => c.ruleId === 'R8b')!.status).toBe('pass');
  });

  it('use check R8b: a small hotel (≤ 80 rooms) passes on a narrow road', () => {
    const small = computeSite(input(rectXY(20, 25), [roadEW('r', 8, -4)], 'hotel'));
    const a = small.designs.find((d) => d.id === 'A')!;
    expect(a.units).toBeLessThanOrEqual(80);
    expect(a.units).toBeGreaterThan(0);
    expect(a.checks.find((c) => c.ruleId === 'R8b')!.status).toBe('pass');
  });

  it('parking follows the hotel rule R35, not the condo rule R29', () => {
    for (const d of [A, B]) {
      const r = d.units;
      const byRooms = r <= 30 ? 10 : r <= 100 ? 10 + Math.ceil((r - 30) / 5) : 24 + Math.ceil((r - 100) / 10);
      const want = d.gfaM2 > 2000 ? Math.max(byRooms, Math.ceil(d.gfaM2 / 120)) : byRooms;
      expect(d.parkingRequired).toBe(want);
      expect(d.checks.find((c) => c.ruleId === 'R35')).toBeDefined();
      expect(d.checks.find((c) => c.ruleId === 'R29')).toBeUndefined();
    }
    expect(B.parkingProvided).toBeGreaterThanOrEqual(B.parkingRequired);
  });

  it('FAR bonus eligibility: a hotel (อาคารสาธารณะ, MR55 ข้อ 1) may use ข้อ 53 and 54; a condo may not', () => {
    expect(big.rules.find((r) => r.id === 'R10')!.value).toMatch(/ข้อ 53.*54|53, 54/);
    const condo = computeSite(input(rectXY(60, 60), [roadEW('r', 10, -5)], 'condo'));
    const v = condo.rules.find((r) => r.id === 'R10')!.value;
    expect(v).toMatch(/52/);
    expect(v).not.toMatch(/53/);
  });

  it('EIA flag counts rooms', () => {
    expect(B.checks.find((c) => c.ruleId === 'R33')!.actual).toMatch(/rooms/);
  });
});

describe('office parking R36 (BMA44 ข้อ 83(6), 84(6), 84(16), 85; MR7 ข้อ 3(1)(ฉ))', () => {
  const office = BUILDING_TYPES.office;
  // useM2 = gross area of the office floors (lobby and parking floors excluded)
  const p = (useM2: number, gfaM2: number, disabledRules: string[] = []) => requiredParking(office, { gfaM2, units: 0, bigUnits: 0, useM2 }, { disabledRules });
  it('1 space per 60 m² of office floor, fractions rounded up; none below 300 m² of office', () => {
    expect(p(299, 299)).toBe(0);
    expect(p(300, 300)).toBe(5);
    expect(p(1830, 1900)).toBe(31); // ⌈30.5⌉
    expect(p(12000, 16000)).toBe(200); // ⌈16,000 ÷ 120⌉ = 134 is less
  });
  it('a large building (> 2,000 m²) needs at least ⌈GFA ÷ 120⌉, whichever is more', () => {
    expect(p(1200, 2500)).toBe(21); // 20 by office area, ⌈2,500 ÷ 120⌉ = 21
  });
  it('switched off (R36) needs no parking', () => {
    expect(p(12000, 16000, ['R36'])).toBe(0);
  });
});

describe('office end to end through computeSite', () => {
  const res = computeSite(input(rectXY(60, 60), [roadEW('r', 10, -5)], 'office'));
  it('the parking check is R36 with a requirement, not an unresearched warning', () => {
    for (const d of res.designs.filter((x) => x.floors.length)) {
      const officeM2 = d.floors.filter((f) => f.use === 'office').reduce((s, f) => s + f.areaM2, 0);
      const want = Math.max(officeM2 >= 300 ? Math.ceil(officeM2 / 60) : 0, d.gfaM2 > 2000 ? Math.ceil(d.gfaM2 / 120) : 0);
      expect(d.parkingRequired).toBe(want);
      const c = d.checks.find((x) => x.label === 'Parking')!;
      expect(c.ruleId).toBe('R36');
      expect(c.status).not.toBe('warn');
      expect(c.required).toMatch(/60 m²/);
      expect(d.checks.find((x) => x.ruleId === 'R29')).toBeUndefined();
    }
    expect(res.rules.find((r) => r.id === 'R36')!.applies).toBe(true);
    expect(res.rules.find((r) => r.id === 'R29')!.applies).toBe(false);
  });
});
