import { describe, expect, it } from 'vitest';
import { computeLimits, computeSite, computeWidthSensitivity } from './index';
import { makeFrame } from './geo';
import type { RoadInput, SiteInput, SiteResult, XY } from './types';

const frame = makeFrame([100.5708, 13.7375]);
const ll = (points: XY[]) => points.map(p => frame.toLngLat(p));
const rect = (w: number, h: number): XY[] => [[0, 0], [w, 0], [w, h], [0, h]];
const road = (widthM: number, y = -widthM / 2, id = 'south', points: XY[] = [[-200, y], [300, y]]): RoadInput =>
  ({ id, name: id, widthM, widthSource: 'user', centerline: ll(points) });
const input = (plot: XY[], roads: RoadInput[], disabledRules: string[] = []): SiteInput => ({
  plot: ll(plot), roads, zoneCode: 'ย.10-4', buildingType: 'condo',
  options: { disabledRules, farBonusPct: 0, blankWallEdges: [], stationDistanceM: null },
});
const scheme = (res: SiteResult, id: 'A' | 'B') => res.designs.find(d => d.id === id)!;
const check = (res: SiteResult, rule: string, id: 'A' | 'B' = 'B') => scheme(res, id).checks.find(c => c.ruleId === rule)!;

describe('Independent review regressions', () => {
  it('1 R24 uses actual GFA above 30,000 even with R13 off', () => {
    const res = computeSite(input(rect(30, 120), [road(12)], ['R13']));
    expect(scheme(res, 'B').gfaM2).toBeGreaterThan(30000);
    expect(check(res, 'R24').status).toBe('fail');
    expect(check(res, 'R24').required).toContain('18 m');
  });
  it('1 R24 does not demand 18 m for the 160 × 25 scheme or report a fictitious gain', () => {
    const i = input(rect(160, 25), [road(12)]);
    const res = computeSite(i);
    expect(scheme(res, 'B').gfaM2).toBeLessThan(30000);
    expect(check(res, 'R24').status).not.toBe('fail');
    expect(check(res, 'R24').required).toContain('10 m');
    expect(computeLimits(i).rows.find(r => r.ruleId === 'R24')!.gfaGainM2).toBe(0);
  });
  it('2 R23 offsets 9 m from the drawn edge and does not pass an overlapping ROW', () => {
    const res = computeSite(input(rect(30, 40), [road(12, -3)]));
    expect(res.issues.some(i => i.code === 'plot-in-road')).toBe(true);
    expect(res.edges.find(e => e.roadId)!.setbacksM!.highrise[0]).toBeCloseTo(9, 3);
    const south = Math.min(...res.plotLocal.map(p => p[1]));
    for (const f of scheme(res, 'B').floors) for (const poly of f.polygons) for (const p of poly[0]) {
      expect(p[1] - south).toBeGreaterThanOrEqual(8.999);
    }
    expect(check(res, 'R23').status).not.toBe('pass');
    expect(check(res, 'R25').status).not.toBe('pass');
  });
  it('3 R24 rejects two disconnected seven-metre frontages', () => {
    const res = computeSite(input([[0,0],[7,0],[7,10],[30,10],[30,0],[37,0],[37,60],[0,60]], [road(12)]));
    expect(check(res, 'R24').status).toBe('fail');
  });
  it('4 R24 cannot pass an isolated road segment', () => {
    const res = computeSite(input(rect(30,40), [road(12, -6, 'south', [[-8,-6],[38,-6]])]));
    expect(check(res, 'R24').status).toBe('warn');
    expect(check(res, 'R24').actual).toMatch(/continu/i);
  });
  it('5 R17 maximum and volume include the interior ridge between roads', () => {
    const env = computeSite(input(rect(80,50), [road(18), road(18, 59, 'north')])).envelopes!.highrise;
    expect(env.maxHeightM).toBeCloseTo(86, 2);
    expect(env.volumeM3).toBeCloseTo(173128, 0);
  });
  it('6 collinear road segments do not double the height field volume', () => {
    const single = computeSite(input(rect(40,40), [road(12)])).envelopes!.highrise;
    const split = computeSite(input(rect(40,40), [road(12,-6,'left',[[-200,-6],[20,-6]]),road(12,-6,'right',[[20,-6],[300,-6]])])).envelopes!.highrise;
    expect(single.volumeM3).toBeCloseTo(50176, 0);
    expect(split.volumeM3).toBeCloseTo(single.volumeM3, 0);
  });
  it('7 a width edit cannot reclassify an unregistered service lane', () => {
    const lane = { ...road(4, 20, 'lane'), osmClass: 'service', widthSource: 'class-default' as const };
    const i = input(rect(30,40), [road(12), lane]);
    const before = computeSite(i);
    const after = computeSite({ ...i, roads: [i.roads[0], { ...lane, widthSource: 'user' }] });
    expect(before.issues.some(x => x.code === 'crosses-private-lane')).toBe(true);
    expect(after.ok).toBe(true);
    expect(after.issues.some(x => x.code === 'crosses-private-lane')).toBe(true);
  });
  it('8 sensitivity never promises a tower with zero floors', () => {
    const i = input(rect(20,18), [road(10)]);
    expect(scheme(computeSite(i), 'B').floors).toHaveLength(0);
    const s = computeWidthSensitivity(i, 'south');
    expect(s.samples.find(x => x.widthM === 10)!.towerAllowed).toBe(false);
    expect(s.flips.some(x => /tower becomes possible/i.test(x.what))).toBe(false);
  });
  it('9 displayed FAR and share count exactly the area in R3', () => {
    const res = computeSite(input(rect(30,40), [road(31)], ['R13']));
    const b = scheme(res, 'B');
    expect(check(res, 'R3').actual).toContain('FAR 6.67');
    expect(b.far).toBeCloseTo(6.67, 2);
    expect(b.farShareOfCap).toBeCloseTo(0.833, 3);
  });
  it('10 a one-storey 6 m A on a 4 m road needs 1 m from the drawn edge', () => {
    const res = computeSite(input(rect(20,18), [road(4)]));
    const a = scheme(res, 'A');
    expect(a.floors).toHaveLength(1);
    expect(a.heightM).toBe(6);
    expect(check(res, 'R14', 'A').required).toContain('1.00 m');
    expect(res.edges.find(e => e.roadId)!.setbacksM!.lowrise[0]).toBeCloseTo(1, 3);
  });
  it('11 exact 9.999 m input is not rounded to the inclusive threshold', () => {
    const i = input(rect(30,40), [road(9.999)]);
    const r = check(computeSite(i), 'R24');
    expect(r.status).toBe('fail');
    expect(r.actual).toContain('9.999 m');
    const s = computeWidthSensitivity(i, 'south');
    expect(s.samples.find(x => x.widthM === 9.999)?.towerAllowed).toBe(false);
  });
});

describe('R24 continuity evidence and scheme-specific rules', () => {
  it('a shared junction to another wide named road passes, but a narrow link cannot establish continuity', () => {
    const south = road(12, -6, 'south', [[-100,-6],[100,-6]]);
    const link = { ...road(12, -6, 'cross', [[100,-100],[100,-6],[100,100]]), name: 'Cross Road' };
    const i = input(rect(30,40), [south, link]);
    expect(check(computeSite(i), 'R24').status).toBe('pass');
    expect(check(computeSite(i), 'R24').actual).toContain('Cross Road');
    expect(check(computeSite({...i, roads:[south,{...link,widthM:9.999}]}), 'R24').status).toBe('warn');
    expect(check(computeSite({...i, roads:[south,{...link,osmClass:'service',registered:false}]}), 'R24').status).toBe('warn');
  });
  it('same-name segments carry continuity only when every segment meets the width minimum', () => {
    const south = road(12, -6, 'south', [[-100,-6],[100,-6]]);
    const segment = {...road(12,-6,'segment',[[100,-6],[200,-6]]), name:south.name};
    const junction = road(12,-6,'junction',[[200,-6],[200,120]]);
    const i = input(rect(30,40), [south,segment,junction]);
    expect(check(computeSite(i),'R24').status).toBe('pass');
    expect(check(computeSite({...i, roads:[south,{...segment,widthM:8},junction]}),'R24').status).toBe('warn');
    expect(check(computeSite({...i, roads:[south,segment]}),'R24').status).toBe('warn');
  });
  it('a road crossing with no shared node is not junction evidence', () => {
    const i = input(rect(30,40), [road(12), road(12,-6,'bridge',[[100,-100],[100,100]])]);
    expect(check(computeSite(i),'R24').status).toBe('warn');
  });
  it('a registered service lane remains public when its width is edited', () => {
    const lane = {...road(4,20,'lane'), osmClass:'service', registered:true, widthSource:'user' as const};
    const res = computeSite(input(rect(30,40),[road(12),lane]));
    expect(res.ok).toBe(false);
    expect(res.issues.some(i => i.code === 'crosses-road')).toBe(true);
  });
  it('a tall A applies its R14 setback to every floor, including its ground plate', () => {
    const res = computeSite(input(rect(30,40),[road(4)]));
    const a = scheme(res,'A');
    expect(a.heightM).toBeGreaterThan(8);
    expect(check(res,'R14','A').required).toContain('4.00 m');
    const south = Math.min(...res.plotLocal.map(p=>p[1]));
    for (const floor of a.floors) for (const poly of floor.polygons) for (const p of poly[0]) expect(p[1] - south).toBeGreaterThanOrEqual(3.999);
  });
});
