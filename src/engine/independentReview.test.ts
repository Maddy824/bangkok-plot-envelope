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
    const counted = b.floors.filter(f => f.use !== 'parking').reduce((a, f) => a + f.areaM2, 0);
    const far = counted / res.totals!.plotAreaM2;
    expect(b.gfaM2).toBeGreaterThan(counted);
    expect(check(res, 'R3').actual).toContain(`FAR ${far.toFixed(2)}`);
    expect(b.farAreaM2).toBeCloseTo(counted, 6);
    expect(b.far).toBeCloseTo(far, 12);
    expect(b.farShareOfCap).toBeCloseTo(far / res.totals!.farCap, 12);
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

describe('second review', () => {
  it('1 R24 measures the qualifying stretch rather than the entire variable-width side', () => {
    const narrow = (id: string, x0: number, x1: number) => ({ ...road(8, -6, id, [[x0,-6],[x1,-6]]), name: 'South Road' });
    const wide = { ...road(12,-6,'wide',[[19,-6],[21,-6]]), name: 'South Road' };
    const junction = road(12,-6,'junction',[[21,-6],[21,-100]]);
    const res = computeSite(input(rect(40,40), [narrow('left',-100,19), wide, narrow('right',21,100), junction]));
    expect(check(res, 'R24').status).toBe('fail');
    expect(check(res, 'R24').actual).toContain('2.0 m');
  });
  it('1 R24 merges adjoining qualifying segments but never bridges a narrow gap', () => {
    const segment = (id: string, w: number, x0: number, x1: number) => ({ ...road(w,-6,id,[[x0,-6],[x1,-6]]), name:'South Road' });
    const left = segment('left',8,-100,4);
    const a = segment('a',12,4,10);
    const middle = segment('middle',10,10,11);
    const b = segment('b',12,11,17);
    const right = segment('right',8,17,100);
    const junction = road(12,-6,'junction',[[17,-6],[17,-100]]);
    const roads = [left,a,middle,b,right,junction];
    const pass = check(computeSite(input(rect(40,40),roads)),'R24');
    expect(pass.status).toBe('pass');
    expect(pass.actual).toContain('13.0 m on a 10.0 m road');
    const fail = check(computeSite(input(rect(40,40), roads.map(r => r.id === 'middle' ? {...r,widthM:9.999} : r))),'R24');
    expect(fail.status).toBe('fail');
    expect(fail.actual).toContain('6.0 m');
  });
  it('2 R23 and R25 need a check for a non-frontage road end overlapping a corner', () => {
    const res = computeSite(input(rect(30,40), [road(12), road(12,43,'north',[[33,43],[100,43]])]));
    expect(res.ok).toBe(true);
    expect(check(res,'R23').status).toBe('warn');
    expect(check(res,'R25').status).toBe('warn');
    expect(res.issues.some(i => i.code === 'plot-in-road')).toBe(true);
  });
  it('2 R23 and R25 need a check even for a 0.3 m road overlap', () => {
    const res = computeSite(input(rect(30,40), [road(12,-5.7)]));
    expect(check(res,'R23').status).toBe('warn');
    expect(check(res,'R25').status).toBe('warn');
  });
  it('2 a touching or private road ROW does not create a public-overlap warning', () => {
    const privateLane = {...road(10,43,'private'),osmClass:'service',registered:false};
    const touching = road(12,46,'north');
    const res = computeSite(input(rect(30,40), [road(12),touching,privateLane]));
    expect(check(res,'R23').status).toBe('pass');
    expect(check(res,'R25').status).toBe('pass');
    expect(res.issues.some(i=>i.code==='plot-in-road')).toBe(false);
  });
  it('2 width sensitivity can still confirm a tower at 10 m when the ROW does not overlap', () => {
    const south = road(9.5,-5.5,'south',[[-100,-5.5],[100,-5.5]]);
    const junction = road(12,-5.5,'junction',[[100,-5.5],[100,-100]]);
    const ws = computeWidthSensitivity(input(rect(30,40),[south,junction]),'south');
    expect(ws.samples.find(s=>s.widthM===9.5)?.towerAllowed).toBe(false);
    expect(ws.samples.find(s=>s.widthM===10)?.towerAllowed).toBe(true);
    expect(ws.flips.some(f=>f.atWidthM===10 && /tower becomes possible/i.test(f.what))).toBe(true);
  });
  it('3 an unregistered service lane on the frontage does not govern R17', () => {
    const lane = { ...road(10,45,'lane'), osmClass: 'service', registered: false };
    const res = computeSite(input(rect(80,40), [road(12), lane]));
    expect(res.envelopes!.highrise.maxHeightM).toBeCloseTo(92,2);
    expect(res.edges.some(e => e.roadId === 'lane')).toBe(false);
  });
  it('3 a registered service frontage still governs, but a manual override cannot make a private lane public', () => {
    const lane = { ...road(10,45,'lane'),osmClass:'service',registered:false };
    const i = input(rect(80,40),[road(12),lane]);
    expect(computeSite({...i,frontageOverride:{2:'lane'}}).envelopes!.highrise.maxHeightM).toBeCloseTo(92,2);
    expect(computeSite({...i,roads:[i.roads[0],{...lane,registered:true}]}).envelopes!.highrise.maxHeightM).toBeCloseTo(64,2);
  });
  it('4 limits ranks by FAR-counted area rather than gross area with R13 off', () => {
    const i = input(rect(50,65), [road(31)], ['R13']);
    const base = scheme(computeSite(i),'B');
    const off = scheme(computeSite({...i,options:{...i.options,disabledRules:['R13','R3']}}),'B');
    // The former 35 × 42 fixture is now gross-FAR-limited in both runs.
    // This fixture still gives opposite gross/counting rankings with the legal caps.
    expect(off.gfaM2).toBeGreaterThan(base.gfaM2);
    expect(off.farAreaM2).toBeLessThan(base.farAreaM2);
    const limits = computeLimits(i);
    const r3 = limits.rows.find(r => r.ruleId === 'R3')!;
    expect(r3.gfaGainM2).toBe(0);
    expect(r3.note).toContain('lose');
    expect(r3.note).toContain('FAR-counted');
    expect(limits.baselineBestGfaM2).toBeCloseTo(base.farAreaM2,6);
  });
  it('5 real-building B summaries agree with the 1 mm height-plane check', async () => {
    const { readFileSync } = await import('node:fs');
    const { buildInput } = await import('../../scripts/ground-truth/harness');
    const { cases } = JSON.parse(readFileSync(new URL('../../docs/ground-truth/cases.json',import.meta.url),'utf8'));
    // The Nest now has a smaller passing massing. A 2 mm edit to its rear-road
    // width still exercises the small failed check on the same outline.
    const i = buildInput(cases.find((c: {id:string}) => c.id === 'nest22'));
    const nest = computeSite(i);
    expect(scheme(nest,'B').heights!.heightPlaneMarginM).toBeGreaterThanOrEqual(-0.001);
    expect(check(nest,'R17').status).toBe('pass');
    expect(scheme(nest,'B').summary).not.toContain('exceeds the height plane');
    const res = computeSite({...i, roads:i.roads.map(r=>r.id==='osm-880002258' ? {...r,widthM:7.998} : r)});
    const b = scheme(res,'B');
    expect(b.heights!.heightPlaneMarginM).toBeLessThan(-0.001);
    expect(check(res,'R17').status).toBe('fail');
    expect(b.summary).not.toContain('under the height plane');
    expect(b.summary).toContain('exceeds the height plane (R17)');
    expect(check(res,'R17').actual).toContain('3.20 mm over the plane');
  });
  it('5 height captions use the 1 mm tolerance and an unchecked plane makes no passing claim', async () => {
    const { planeMarginNote } = await import('../ui/format');
    expect(planeMarginNote(-0.001)).toContain('at the plane');
    expect(planeMarginNote(-0.00145)).toContain('1.45 mm over it');
    expect(planeMarginNote(0.2)).toContain('0.2 m under it');
    const res = computeSite(input(rect(30,40),[road(31)],['R17']));
    for (const d of res.designs) {
      expect(d.summary).toContain('height plane not checked');
      expect(d.summary).not.toContain('under the height plane');
    }
  });
  it('6 frontage hint distinguishes 10.04 m from 10.000 m', () => {
    const res = computeSite(input(rect(40,40), [road(10,-8.02)]));
    const hint = res.issues.find(i => i.code === 'frontage-width-dependent')!;
    expect(hint.message).toContain('10.04 m');
  });
});

describe('third review', () => {
  const connected = (w: number, end = 300) => [
    road(w, -w / 2, 'south', [[-200, -w / 2], [end, -w / 2]]),
    road(w, -w / 2, 'junction', [[-200, -w / 2], [-200, -200]]),
  ];
  const mix60 = [{ label: '60 m²', sizeM2: 60, sharePct: 100 }];

  it('1 detects a 12.1 m frontage at the end of a 40 m side', () => {
    const i = input(rect(40, 40), connected(12, 12.1));
    const manual = computeSite({ ...i, frontageOverride: { 0: 'south' } });
    expect(check(manual, 'R24').status).toBe('pass');
    const res = computeSite(i);
    expect(res.issues.map(x => x.code)).not.toContain('no-frontage');
    expect(check(res, 'R24').status).toBe('pass');
    expect(scheme(res, 'B').gfaM2).toBe(manual.designs[1].gfaM2);
  });

  it('1 a width hint uses the same end stretch and disappears at the needed width', () => {
    const i = input(rect(40, 40), [road(10, -9.02, 'south', [[-200, -9.02], [12.1, -9.02]])]);
    const res = computeSite(i);
    expect(res.issues.find(x => x.code === 'frontage-width-dependent')?.message).toContain('12.04 m');
    const wider = computeSite({...i,roads:i.roads.map(r=>({...r,widthM:12.05}))});
    expect(wider.ok).toBe(true);
    expect(wider.issues.some(x=>x.code==='frontage-width-dependent')).toBe(false);
    expect(wider.edges.find(e=>e.roadId==='south')?.frontageSpans?.[0].toM).toBeCloseTo(12.1, 2);
  });

  it('2 R8a and R8b recognise a qualifying wide stretch on a mixed frontage', () => {
    const i = input(rect(50, 60), [...connected(12, 12.1), road(8, -4, 'narrow', [[12.1, -4], [300, -4]])]);
    for (const [buildingType, rule] of [['office', 'R8a'], ['hotel', 'R8b']] as const) {
      const res = computeSite({ ...i, buildingType });
      expect(check(res, 'R24').status).toBe('pass');
      expect(check(res, rule).actual).toContain('road 12');
      const narrower = computeSite({ ...i, buildingType, roads: i.roads.map(r => r.id === 'south' ? {...r,widthM:11.9} : r) });
      expect(check(narrower, rule).status).toBe('fail');
      expect(check(res, rule).status).toBe('pass');
    }
  });

  it('3 exempt parking still respects gross OSR and building-law FAR', () => {
    const i = input(rect(50, 60), connected(31), ['R13']);
    i.options.unitMix = mix60;
    const res = computeSite(i);
    const b = scheme(res, 'B');
    expect(check(res, 'R5').status).toBe('pass');
    expect(check(res, 'R26').status).toBe('pass');
    expect(b.gfaM2).toBeGreaterThanOrEqual(23999);
    expect(b.feasible).toBe(true);
    expect(b.openLandM2).toBeGreaterThanOrEqual(0.04 * b.gfaM2 - 1e-6);
    expect(b.gfaM2 / res.totals!.plotAreaM2).toBeLessThanOrEqual(10 + 1e-9);
  });

  it('3 gross OSR and FAR are independent caps in the parking-exempt scenario', () => {
    for (const disabledRules of [[], ['R13'], ['R13','R5'], ['R13','R26']]) {
      const i = input(rect(50,60), connected(31), disabledRules);
      i.options.unitMix = mix60;
      const res = computeSite(i);
      const b = scheme(res,'B');
      expect(b.feasible).toBe(true);
      expect(b.farAreaM2).toBeLessThanOrEqual(res.totals!.gfaCapM2 + 1e-6);
      if (!disabledRules.includes('R5')) expect(check(res,'R5').status).toBe('pass');
      if (!disabledRules.includes('R26')) expect(check(res,'R26').status).toBe('pass');
    }
  });

  it('5 sizes the podium to actual parking demand on a 24 × 40 m plot', () => {
    const res = computeSite(input(rect(24, 40), connected(10)));
    const b = scheme(res, 'B');
    expect(b.feasible).toBe(true);
    expect(b.floors.filter(f => f.use === 'lobby' || f.use === 'parking')).toHaveLength(4);
    expect(b.units).toBeGreaterThanOrEqual(46);
    expect(b.parkingProvided).toBeGreaterThanOrEqual(b.parkingRequired);
    expect(b.parkingProvided).toBeLessThanOrEqual(39);
    expect(b.gfaM2).toBeCloseTo(3666, 0);
  });

  it('5 removes surplus podium floors even if they increase gross GFA', () => {
    const b = scheme(computeSite(input(rect(48,32), connected(10))), 'B');
    const lastParking = b.floors.filter(f => f.use==='parking').at(-1);
    expect(b.feasible).toBe(true);
    expect(b.parkingProvided).toBeGreaterThanOrEqual(b.parkingRequired);
    expect(b.units).toBeGreaterThan(0);
    if (lastParking) expect(b.parkingProvided - Math.floor(lastParking.areaM2 / 30)).toBeLessThan(b.parkingRequired);
  });

  it('6 explains zero required spaces below the condominium parking threshold', () => {
    const i = input(rect(21, 27), connected(6));
    i.options.unitMix = mix60;
    const res = computeSite(i);
    expect(scheme(res, 'A').parkingRequired).toBe(0);
    expect(check(res, 'R29', 'A').required).toContain('2,000 m²');
    expect(check(res, 'R29', 'A').required).not.toContain('max(');
  });
});
