import { describe, expect, it } from 'vitest';
import { ASSUMPTIONS, computeLimits, computeSite, computeWidthSensitivity } from './index';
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
  it('10 the small-building road setback is 1 m even when the plate is too small to count', () => {
    const res = computeSite(input(rect(20,18), [road(4)]));
    const a = scheme(res, 'A');
    expect(a.floors).toHaveLength(0); // below the universal minimum useful area
    expect(a.gfaM2).toBe(0);
    expect(a.feasible).toBe(false);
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
    expect(computeSite({...i,frontageOverride:{2:'lane'}}).issues.some(x=>x.code==='frontage-override-refused')).toBe(true);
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
    // A 2 mm edit previously made the generator overshoot the plane by
    // 3.20 mm. The generated plates must now stay inside it on both inputs.
    const i = buildInput(cases.find((c: {id:string}) => c.id === 'nest22'));
    const nest = computeSite(i);
    expect(scheme(nest,'B').heights!.heightPlaneMarginM).toBeGreaterThanOrEqual(-0.001);
    expect(check(nest,'R17').status).toBe('pass');
    expect(scheme(nest,'B').summary).not.toContain('exceeds the height plane');
    const res = computeSite({...i, roads:i.roads.map(r=>r.id==='osm-880002258' ? {...r,widthM:7.998} : r)});
    const b = scheme(res,'B');
    expect(ASSUMPTIONS.heightPlaneToleranceM).toBe(0.001);
    expect(b.heights!.heightPlaneMarginM).toBeGreaterThanOrEqual(-0.001);
    expect(check(res,'R17').status).toBe('pass');
    expect(b.summary).not.toContain('exceeds the height plane');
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

  it('5 sizes the podium to actual parking demand on a 24.02 × 40 m plot', () => {
    const res = computeSite(input(rect(24.02, 40), connected(10)));
    const b = scheme(res, 'B');
    expect(b.feasible).toBe(true);
    expect(b.floors.filter(f => f.use === 'lobby' || f.use === 'parking')).toHaveLength(4);
    expect(b.units).toBeGreaterThanOrEqual(46);
    expect(b.parkingProvided).toBeGreaterThanOrEqual(b.parkingRequired);
    expect(b.parkingProvided).toBeLessThanOrEqual(39);
    expect(b.gfaM2).toBeCloseTo(3669, 0); // 12 m usable width after the 6 m setbacks and construction inset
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

describe('audit', () => {
  it('1 equal opposite roads use the nearest plane, not a wider-road exemption', () => {
    const roads = [road(10), road(10,45,'north')];
    for (const order of [roads, [...roads].reverse()]) {
      const r = computeSite(input(rect(40,40), order));
      expect(r.envelopes!.highrise.maxHeightM).toBeCloseTo(60,3);
      expect(r.envelopes!.highrise.volumeM3).toBeCloseTo(36064,0);
      expect(scheme(r,'B').heightM).toBeLessThanOrEqual(60);
    }
  });
  it('1 equal corner roads are order independent and both constrain B', () => {
    const roads = [road(10),road(10,-5,'west',[[-5,-200],[-5,300]])];
    const a = computeSite(input(rect(30,40),roads));
    const b = computeSite(input(rect(30,40),[...roads].reverse()));
    expect(scheme(a,'B').gfaM2).toBeCloseTo(scheme(b,'B').gfaM2,6);
    expect(a.envelopes!.highrise.volumeM3).toBeCloseTo(b.envelopes!.highrise.volumeM3,6);
    const x = Math.min(...a.plotLocal.map(p=>p[0])), y = Math.min(...a.plotLocal.map(p=>p[1]));
    for (const f of scheme(a,'B').floors) for (const poly of f.polygons) for (const p of poly[0]) {
      expect(f.zTop+1.5).toBeLessThanOrEqual(2*Math.min(p[0]-x+10,p[1]-y+10)+0.002);
    }
    expect(a.rules.find(r=>r.id==='R18')!.value).toBe('Nearest road governs per point');
  });
  it('2 R14 applies the actual wide stretch, in either input order', async () => {
    const { intersect, multiToPaths, toPath, pathsToMulti, multiArea } = await import('./clip');
    const roads = [road(10,-7.5,'left',[[-200,-7.5],[20,-7.5]]),road(15,-7.5,'right',[[20,-7.5],[300,-7.5]])];
    const runs = [roads,[...roads].reverse()].map(rs=>computeSite(input(rect(40,40),rs)));
    for (const r of runs) {
      const x = Math.min(...r.plotLocal.map(p=>p[0])), y = Math.min(...r.plotLocal.map(p=>p[1]));
      const prohibited = toPath([[x+20,y],[x+40,y],[x+40,y+1.499],[x+20,y+1.499]]);
      const allowedNarrow = toPath([[x+5,y],[x+15,y],[x+15,y+1.499],[x+5,y+1.499]]);
      const upperTier = r.envelopes!.lowrise.tiers.at(-1)!;
      expect(multiArea(pathsToMulti(intersect(multiToPaths(upperTier.polygons),[allowedNarrow])))).toBeCloseTo(14.99,1);
      const a = scheme(r,'A');
      expect(a.floors.length).toBeGreaterThan(2);
      for (const f of a.floors) expect(multiArea(pathsToMulti(intersect(multiToPaths(f.polygons),[prohibited])))).toBeLessThan(0.01);
      expect(check(r,'R14','A').required).toContain('1.50 m');
    }
    expect(scheme(runs[0],'A').gfaM2).toBeCloseTo(scheme(runs[1],'A').gfaM2,6);
  });
  it('3 R25 cannot pass a fire lane through a 4 m flag-lot neck', () => {
    const plot: XY[] = [[12,0],[28,0],[28,8],[22,8],[22,25],[40,25],[40,65],[0,65],[0,25],[18,25],[18,8],[12,8]];
    const r = computeSite(input(plot,[road(12),road(12,-6,'junction',[[300,-6],[300,-100]])]));
    expect(check(r,'R24').status).toBe('pass');
    expect(check(r,'R25').status).not.toBe('pass');
    expect(check(r,'R25').actual).toMatch(/access|neck/i);
    const wide = plot.map(([x,y]):XY=>[x===22?24:x===18?16:x,y]);
    const connected = computeSite(input(wide,[road(12),road(12,-6,'junction',[[300,-6],[300,-100]])]));
    expect(check(connected,'R25').status).toBe('pass');
    const almost = plot.map(([x,y]):XY=>[x===22?22.9995:x===18?17.0005:x,y]);
    expect(check(computeSite(input(almost,[road(12),road(12,-6,'junction',[[300,-6],[300,-100]])])),'R25').status).not.toBe('pass');
  });
  it('4 integer unit allocation fits the actual net residential area', () => {
    const i = input(rect(50,20),[road(6)]);
    i.options.unitMix = [{label:'studio',sizeM2:25,sharePct:65},{label:'three-bed',sizeM2:125,sharePct:35}];
    const a = scheme(computeSite(i),'A');
    const net = a.floors.filter(f=>f.use==='residential').reduce((s,f)=>s+f.areaM2,0)*0.75;
    expect(a.unitBreakdown!.reduce((s,u)=>s+u.count*u.sizeM2,0)).toBeLessThanOrEqual(net+1e-6);
    expect(a.unitBreakdown!.reduce((s,u)=>s+u.count,0)).toBe(a.units);
  });
  it('5 on-screen whole-m² floor rows reconcile to headline GFA', async () => {
    const { vi } = await import('vitest');
    vi.stubGlobal('window',{location:{search:''}});
    try {
      const { createElement } = await import('react');
      const { renderToStaticMarkup } = await import('react-dom/server');
      const { SchemeDetail } = await import('../ui/sections');
      const a = scheme(computeSite(input(rect(30,40),[road(9.5)])),'A');
      const html = renderToStaticMarkup(createElement(SchemeDetail,{d:a,plotArea:1200}));
      const body = html.match(/<tbody>(.*?)<\/tbody>/s)![1];
      const rows = [...body.matchAll(/<td class="r">([\d,]+) m²<\/td>/g)].map(m=>Number(m[1].replaceAll(',','')));
      expect(rows).toHaveLength(a.floors.length);
      expect(rows.reduce((s,n)=>s+n,0)).toBe(Math.round(a.gfaM2));
    } finally { vi.unstubAllGlobals(); }
  });
  it('6 assumptions respect the R29 small-condo exemption', () => {
    // The earlier 50 × 24 fixture was a lobby-only false pass. Keep
    // the exemption test on a model with actual residential floor area.
    const r = computeSite(input(rect(42.5,24.1),[road(4)]));
    expect(scheme(r,'B').units).toBeGreaterThan(0);
    expect(scheme(r,'B').gfaM2).toBeLessThanOrEqual(2000);
    expect(scheme(r,'B').parkingRequired).toBe(0);
    expect(r.assumptions!.find(a=>a.id==='unit-mix')!.ifWrong).toMatch(/Scheme B.*exempt from R29/i);
  });
});

describe('audit legal alternatives', () => {
  it('the actual example yields two distinct feasible low-rise schemes and the conditional tower within 40 ms', async () => {
    const { readFileSync } = await import('node:fs');
    const { EXAMPLE_PLOT } = await import('../ui/format');
    const { findRoads, zoneShares, roadNetworkFor, nearWaterways, nearestStation } = await import('../data/site');
    const load = (name: string) => JSON.parse(readFileSync(new URL('../../public/data/'+name,import.meta.url),'utf8'));
    const roads = load('roads.geojson'), nearby = findRoads(EXAMPLE_PLOT,roads);
    const i: SiteInput = {
      ...input(rect(40,40),[]), plot: EXAMPLE_PLOT,
      zoneOverlaps: zoneShares(EXAMPLE_PLOT,load('zones.geojson')),
      roadNetwork: roadNetworkFor(roads,nearby),
      roads: nearby.map(r=>({id:r.id,name:r.name_en||r.name,centerline:r.centerline,widthM:r.width,widthSource:r.wsrc,osmClass:r.cls,registered:r.wsrc==='bma'})),
      waterways: nearWaterways(EXAMPLE_PLOT,load('waterways.geojson')).inputs,
    };
    i.options.stationDistanceM = nearestStation(EXAMPLE_PLOT,load('stations.geojson'))?.distM ?? null;
    const r = computeSite(i);
    const legal = r.designs.filter(d=>d.feasible);
    expect(legal.map(d=>d.id)).toEqual(['A','C']);
    const [a,c] = legal;
    expect(c.isHighRise).toBe(false);
    expect(c.openLandM2).toBeGreaterThan(a.openLandM2+0.2*a.footprintM2);
    expect(c.units).toBeGreaterThan(0);
    expect(c.gfaM2).toBeCloseTo(c.floors.reduce((s,f)=>s+f.areaM2,0),6);
    expect(c.checks.some(x=>x.ruleId==='R29')).toBe(true);
    expect(check(r,'R24').status).toBe('fail');
    computeSite(i);
    const ms = Array.from({length:5},()=>{const t=performance.now();computeSite(i);return performance.now()-t;}).sort((a,b)=>a-b)[2];
    console.log('Audit example volumes:',r.envelopes!.lowrise.volumeM3,r.envelopes!.highrise.volumeM3);
    console.log('Audit example median:',ms.toFixed(2),'ms',r.designs.map(d=>({id:d.id,gfa:d.gfaM2,far:d.far,units:d.units,parking:[d.parkingProvided,d.parkingRequired],height:d.heightM,floors:d.floors.length,footprint:d.footprintM2,feasible:d.feasible})));
    expect(ms).toBeLessThan(process.env.CI ? 200 : 40);
    const wide = computeSite({...i,roads:i.roads.map(r=>r.name==='Soi Phrom Chit'?{...r,widthM:10}:r)});
    expect(scheme(wide,'B').feasible).toBe(true);
    expect(wide.designs.map(d=>d.id)).toEqual(['A','B']);
    expect(r.towerScenario?.widthM).toBe(10);
    expect(r.towerScenario?.gfaM2).toBeCloseTo(scheme(wide,'B').gfaM2,6);
    expect(r.towerScenario?.checks).toEqual(scheme(wide,'B').checks);
    const wider = computeSite({...i,roads:i.roads.map(r=>r.name==='Soi Phrom Chit'?{...r,widthM:10.5}:r)});
    console.log('Audit trial at 10 / 10.5 m:',scheme(wide,'B').gfaM2,scheme(wider,'B').gfaM2, '10 m top:',scheme(wide,'B').heightM, 'road statuses:',scheme(wide,'B').checks.filter(c=>['R23','R24','R25'].includes(c.ruleId)).map(c=>[c.ruleId,c.status]));
    const { encodeHash, readHash } = await import('../ui/hash');
    const hash = encodeHash({plot:EXAMPLE_PLOT,buildingType:'condo',widthOverrides:{},disabledRules:[],farBonusPct:0,design:'C',regime:'lowrise',unitMix:null});
    expect(readHash(hash).saved.design).toBe('C');
  });
  it('a legal tower keeps A and B only', () => {
    const r = computeSite(input(rect(30,40),[road(12),road(12,-6,'junction',[[300,-6],[300,-100]])]));
    expect(r.designs.map(d=>d.id)).toEqual(['A','B']);
    expect(scheme(r,'B').feasible).toBe(true);
  });
});

describe('audit rule transparency', () => {
  it('numeric rule toggles leave the two gold solids unchanged', () => {
    const i = input(rect(30,40),[road(31)]);
    const a = computeSite(i).envelopes;
    for (const rule of ['R3','R5','R13','R15','R24','R26','R29']) {
      expect(computeSite({...i,options:{...i.options,disabledRules:[rule]}}).envelopes).toEqual(a);
    }
    expect(computeSite({...i,options:{...i.options,farBonusPct:20}}).envelopes).toEqual(a);
  });
  it('lists R27 separately and separates unchecked parking geometry and stairs from roof geometry', () => {
    const i = input(rect(30,40),[road(31)]);
    const r = computeSite({...i,waterways:[]});
    expect(check(r,'R27','A').status).toBe('pass');
    expect(check(r,'R30','A').actual).toContain('Not checked');
    expect(scheme(r,'B').checks.find(c=>c.ruleId==='R32'&&c.label.includes('stairs'))?.actual).toContain('Not checked');
    expect(check(computeSite(i),'R27','A').status).toBe('warn');
  });
});

describe('fourth review', () => {
  const transform = (i: SiteInput, fn: (p: XY) => XY): SiteInput => ({
    ...i, plot: ll(i.plot.map(p => fn(frame.toLocal(p)))),
    roads: i.roads.map(r => ({ ...r, centerline: ll(r.centerline.map(p => fn(frame.toLocal(p)))) })),
  });
  const rotate = (i: SiteInput, angle = 0.37) => transform(i, ([x,y]) =>
    [x*Math.cos(angle)-y*Math.sin(angle),x*Math.sin(angle)+y*Math.cos(angle)]);
  const corner = (south: number, west: number) => [
    road(south,-south/2,'south',[[-west/2,-south/2],[300,-south/2]]),
    road(west,0,'west',[[-west/2,-south/2],[-west/2,300]]),
  ];
  const connectedSouth = (w: number, y: number, vertices: XY[] = [[-200,y],[300,y]]) => [
    road(w,y,'south',vertices), road(12,y,'junction',[[300,y],[300,-200]]),
  ];
  const sameCapacity = (a: SiteResult, b: SiteResult, label = '') => {
    expect(b.ok,label).toBe(a.ok);
    expect(b.designs.map(d=>[d.id,d.feasible,d.checks.map(c=>[c.ruleId,c.status])]),label)
      .toEqual(a.designs.map(d=>[d.id,d.feasible,d.checks.map(c=>[c.ruleId,c.status])]));
    for (const d of a.designs) {
      expect(Math.abs(b.designs.find(e=>e.id===d.id)!.gfaM2-d.gfaM2),`${label} scheme ${d.id}`).toBeLessThanOrEqual(Math.max(0.01,d.gfaM2*0.01));
    }
  };

  it('7 rotating a legal 44.8 × 55.2 m corner tower keeps R17 passing', () => {
    const i = input(rect(44.8,55.2),corner(10,10));
    const a = computeSite(i), b = computeSite(rotate(i));
    expect(scheme(a,'B').feasible).toBe(true);
    expect(check(b,'R17').status).toBe('pass');
    sameCapacity(a,b);
  });
  it('8 widening a rotated L from 4 to 5 m retains a feasible A', () => {
    const plot: XY[] = [[0,0],[51,0],[51,17.1],[30.6,17.1],[30.6,38],[0,38]];
    const a = computeSite(rotate(input(plot,[road(4,-3.75)])));
    const b = computeSite(rotate(input(plot,[road(5,-3.75)])));
    expect(scheme(a,'A').feasible).toBe(true);
    expect(check(b,'R21','A').status).toBe('pass');
    expect(scheme(b,'A').feasible).toBe(true);
  });
  it('9 extending a rotated L rear does not substantially reduce passing tower area', () => {
    const plot = (h:number): XY[] => [[0,0],[49.2,0],[49.2,20.97],[29.52,20.97],[29.52,h],[0,h]];
    const a = computeSite(rotate(input(plot(46.6),connectedSouth(12,-7.75))));
    const b = computeSite(rotate(input(plot(51.6),connectedSouth(12,-7.75))));
    expect(scheme(a,'B').feasible).toBe(true);
    expect(scheme(b,'B').feasible).toBe(true);
    expect(b.envelopes!.highrise.volumeM3).toBeGreaterThan(a.envelopes!.highrise.volumeM3);
    expect(scheme(b,'B').gfaM2).toBeGreaterThanOrEqual(scheme(a,'B').gfaM2);
  });
  it('9 tower search excludes the highest unusable plate even with R32 off', async () => {
    const { roofSquareFits } = await import('./rect');
    const i = input(rect(60.518715,31.844510),connectedSouth(12,-6.348400));
    const unrestricted = scheme(computeSite({...i,options:{...i.options,disabledRules:['R32']}}),'B');
    expect(unrestricted.feasible).toBe(true);
    // The old R32-failing top was narrower than the minimum useful plate.
    expect(roofSquareFits(unrestricted.floors.at(-1)!.polygons,10)).toBe(true);
    const prefix = unrestricted.gfaM2;
    const legal = scheme(computeSite(i),'B');
    expect(legal.feasible).toBe(true);
    expect(legal.gfaM2).toBeGreaterThanOrEqual(prefix*0.99);
  });
  it('9 roof-square check uses geometry, including holes and narrow wings', async () => {
    const { roofSquareFits } = await import('./rect');
    const rotated: XY[] = rect(10.02,20).map(([x,y])=>[x*Math.cos(0.37)-y*Math.sin(0.37),x*Math.sin(0.37)+y*Math.cos(0.37)]);
    expect(roofSquareFits([[rotated]],10)).toBe(true);
    expect(roofSquareFits([[rect(9.99,20)]],10)).toBe(false);
    const wing=(w:number):XY[]=>[[0,0],[25,0],[25,w],[w,w],[w,25],[0,25]];
    expect(roofSquareFits([[wing(9)]],10)).toBe(false);
    expect(roofSquareFits([[wing(11)]],10)).toBe(true);
    const hole: XY[]=[[5.5,5.5],[5.5,6.5],[6.5,6.5],[6.5,5.5]];
    expect(roofSquareFits([[rect(12,12),hole]],10)).toBe(false);
  });
  it('10 inclusive R18 60 m corner threshold survives a 90 degree rotation', () => {
    const i = input(rect(60,40),corner(10,16));
    const a = computeSite(i), b = computeSite(rotate(i,Math.PI/2));
    expect(b.rules.find(r=>r.id==='R18')!.value).toEqual(a.rules.find(r=>r.id==='R18')!.value);
    expect(b.envelopes!.highrise.volumeM3).toBeCloseTo(a.envelopes!.highrise.volumeM3,0);
    for (const variant of [input(rect(60.01,40),corner(10,16)),rotate(input(rect(60.01,40),corner(10,16)),Math.PI/2)]) {
      expect(computeSite(variant).rules.find(r=>r.id==='R18')!.value).toBe('Nearest road governs per point');
    }
  });
  it('11 splitting a straight oblique road does not change R14 tier area', async () => {
    const { multiArea } = await import('./clip');
    const i = input(rect(60,40),[road(12,0,'south',[[-20,-5.1],[100,-11.1]])]);
    const a = computeSite(i);
    const b = computeSite({...i,roads:[road(12,0,'south',[[-20,-5.1],[30,-7.6],[100,-11.1]])]});
    expect(multiArea(b.envelopes!.lowrise.tiers.at(-1)!.polygons)).toBeCloseTo(multiArea(a.envelopes!.lowrise.tiers.at(-1)!.polygons),1);
    // Distinct mapped ways with identical width/line are the same physical
    // frontage too, while their IDs must remain for the network check.
    const ways = computeSite({...i,roads:[
      {...road(12,0,'left',[[-20,-5.1],[30,-7.6]]),name:'south'},
      {...road(12,0,'right',[[30,-7.6],[100,-11.1]]),name:'south'},
    ]});
    expect(multiArea(ways.envelopes!.lowrise.tiers.at(-1)!.polygons)).toBeCloseTo(multiArea(a.envelopes!.lowrise.tiers.at(-1)!.polygons),1);
  });
  it('12 splitting an 8 m road retains its conditional 10 m tower preview', () => {
    const i = input([[0,0],[22.1,0],[29,55.3],[-6.9,55.3]],connectedSouth(8,-5.5));
    const a = computeSite(i), b = computeSite({...i,roads:connectedSouth(8,-5.5,[[-200,-5.5],[11.05,-5.5],[300,-5.5]])});
    expect(a.towerScenario?.feasible).toBe(true);
    expect(b.towerScenario?.feasible).toBe(true);
    expect(b.towerScenario!.gfaM2).toBeCloseTo(a.towerScenario!.gfaM2,0);
    const bent=computeSite({...i,roads:connectedSouth(8,-5.5,[[-200,-5.5],[11.05,-5.6],[300,-5.5]])});
    expect(bent.towerScenario?.widthM).toBe(10);
  });
  it('12 a width edit can complete an adjoining already-qualifying stretch', () => {
    const roads=[
      road(8,-6,'south-a',[[-200,-6],[11.05,-6]]),
      road(12,-6,'south-b',[[11.05,-6],[300,-6]]),
      road(12,-6,'junction',[[300,-6],[300,-200]]),
    ];
    roads[0].name=roads[1].name='South Road';
    const r=computeSite(input([[0,0],[22.1,0],[29,55.3],[-6.9,55.3]],roads));
    expect(check(r,'R24').status).toBe('fail');
    expect(r.towerScenario).toMatchObject({roadId:'south-a',widthM:10,feasible:true});
  });
  it('13 reflecting a 22.9 × 27.5 m corner preserves scheme area', () => {
    const i = input(rect(22.9,27.5),[road(8,-5.5),road(24,0,'west',[[-13.5,-200],[-13.5,300]])]);
    sameCapacity(computeSite(i),computeSite(transform(i,([x,y])=>[-x,y])));
  });
  it('14 grouped report areas reconcile to the headline for a flag lot', async () => {
    const { groupFloors, roundedGroupAreas } = await import('../ui/report/model');
    const { n0 } = await import('../ui/format');
    const plot: XY[] = [[7.3,0],[15.3,0],[15.3,12],[25.1,12],[25.1,60.5],[0,60.5],[0,12],[7.3,12]];
    const b = scheme(computeSite(input(plot,[road(8,-4.2)])),'B');
    expect(b.floors.length).toBeGreaterThan(0);
    expect(n0(roundedGroupAreas(groupFloors(b.floors),b.gfaM2).reduce((s,v)=>s+v,0))).toBe(n0(Math.round(b.gfaM2)));
    // Regrouping the original flag's floating-point sums rounded the wrong way.
    expect(roundedGroupAreas([{total:386.9},{total:1934.5},{total:5602.1}],7923.499999999998).reduce((s,v)=>s+v,0)).toBe(7923);
    // Verify the actual report, not just its allocation helper.
    const {vi}=await import('vitest');
    vi.stubGlobal('window',{location:{search:''}});
    try {
      const {createElement}=await import('react');
      const {renderToStaticMarkup}=await import('react-dom/server');
      const {Scheme}=await import('../ui/report/Report');
      const html=renderToStaticMarkup(createElement(Scheme,{d:b,area:25.1*48.5+8*12,farCap:8,shown:true}));
      const headline=html.match(/data-testid="report-gfa">([\d,]+)<\/span>/)![1];
      const body=html.match(/data-testid="report-floors-B".*?<tbody>(.*?)<\/tbody>/s)![1];
      const rows=[...body.matchAll(/<td class="r">([\d,]+)<\/td><\/tr>/g)].map(m=>Number(m[1].replaceAll(',','')));
      expect(rows).toHaveLength(groupFloors(b.floors).length);
      expect(n0(rows.reduce((s,v)=>s+v,0))).toBe(headline);
      expect(html).toContain(`data-testid="report-floors-total-B">${headline}</td>`);
    } finally {vi.unstubAllGlobals();}
  });
  it('15 parking advice includes actual fitting low-rise alternatives, not an empty B', () => {
    const r = computeSite(input(rect(30,25),[road(8)]));
    const [a,b,c] = r.designs;
    expect(a.feasible).toBe(true);
    expect(b.floors).toHaveLength(0);
    expect(c?.feasible).toBe(true);
    const mix = r.assumptions!.find(x=>x.id==='unit-mix')!;
    expect(a.parkingRequired).toBe(29);
    expect(c.parkingRequired).toBe(18);
    expect(mix.ifWrong).toContain('Scheme A requires 29 spaces');
    expect(mix.ifWrong).toContain('Scheme C requires 18 spaces');
    expect(mix.ifWrong).not.toContain('Scheme B');
    const efficiency = r.assumptions!.find(x=>x.id==='parking-efficiency')!;
    expect(efficiency.ifWrong).toContain('(C)');
    expect(efficiency.ifWrong).not.toContain('(B)');
  });

  it('property: generated plots preserve verdicts and areas under rotation, reflection and road subdivision', async () => {
    const { multiArea } = await import('./clip');
    // Deterministic, varied convex and concave outlines; frontage widths
    // straddle material R14/R24 thresholds. Include one- and two-road sites.
    let seed=1543;
    const random=()=>((seed=Math.imul(seed,1664525)+1013904223|0)>>>0)/4294967296;
    for (let k=0;k<64;k++) {
      const w=22+random()*43, h=22+random()*44;
      const sw=[4,8,10,12,16,20][k%6], ww=[8,10,16,24][k%4];
      const y=-sw/2-random()*2, x=-ww/2-random()*2;
      const plot: XY[] = k%3===0 ? rect(w,h) : k%3===1
        ? [[0,0],[w,0],[w,h*0.48],[w*0.63,h*0.48],[w*0.63,h],[0,h]]
        : [[0,0],[w,0],[w*0.92,h*0.58],[w*0.64,h],[w*0.07,h*0.88]];
      const roads=[
        road(sw,y,'south',[[x,y],[300,y]]),
        k%2 ? road(Math.max(10,sw),y,'junction',[[300,y],[300,-200]]) : road(ww,0,'west',[[x,y],[x,300]]),
      ];
      const i=input(plot,roads), angle=random()*Math.PI;
      const split={...i,roads:i.roads.map(r=>{
        const [a,b]=r.centerline;
        const t=r.id==='south' ? (w/2-x)/(300-x) : r.id==='west' ? (h/2-y)/(300-y) : 0.5;
        return {...r,centerline:[a,[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t] as typeof a,b]};
      })};
      const base=computeSite(i,false);
      for (const [kind,variant] of [
        ['rotation',rotate(i,angle)], ['reflection',transform(i,([x,y])=>[-x,y])], ['subdivision',split],
      ] as const) {
        const r=computeSite(variant,false);
        sameCapacity(base,r,`generated plot ${k}, ${kind}`);
        for (const regime of ['lowrise','highrise'] as const) {
          const a=base.envelopes![regime], b=r.envelopes![regime];
          expect(Math.abs(b.volumeM3-a.volumeM3)).toBeLessThanOrEqual(Math.max(0.01,a.volumeM3*0.01));
          expect(b.tiers).toHaveLength(a.tiers.length);
          for (const [j,t] of a.tiers.entries()) {
            const area=multiArea(t.polygons);
            expect(Math.abs(multiArea(b.tiers[j].polygons)-area)).toBeLessThanOrEqual(Math.max(0.01,area*0.01));
          }
        }
      }
    }
  },15_000); // hundreds of engine calls; allow slower CI while keeping one bounded property test.

  it('property: equal-length frontage anchors are invariant under physical transforms', () => {
    const sites=[
      input(rect(40,40),corner(8,24)),
      input(rect(60,60),corner(10,16)),
      input([[0,0],[40,0],[40,28],[25,40],[0,40]], [
        road(12,0,'bend',[[-6,100],[-6,-6],[100,-6]]),
        road(8,44,'north',[[0,44],[25,44]]),
      ]),
    ];
    for (const [k,i] of sites.entries()) {
      const base=computeSite(i,false);
      for (const v of [rotate(i,Math.PI/2),rotate(i,0.37),transform(i,([x,y])=>[-x,y])]) {
        const r=computeSite(v,false);
        sameCapacity(base,r,`tied frontage ${k}`);
        for(const regime of ['lowrise','highrise'] as const) {
          const a=base.envelopes![regime].volumeM3;
          expect(Math.abs(r.envelopes![regime].volumeM3-a),`tied frontage ${k}`).toBeLessThanOrEqual(a*0.01);
        }
      }
    }
  });

  const cornerRoads = [
    road(8), road(16,0,'west',[[-8,-200],[-8,300]]),
    road(10,-5,'near',[[-35,-5],[-5,-5]]),
  ];
  it('1 tied near-boundary fields split at the lower governed height, not the first vertex', () => {
    const r = computeSite(input([[0,40],[0,0],[40,0],[40,40]],cornerRoads));
    expect(r.envelopes!.highrise.volumeM3).toBeCloseTo(44427,0);
    const b = scheme(r,'B');
    for (const f of b.floors) for (const poly of f.polygons) for (const [x,y] of poly[0]) {
      const px = x - Math.min(...r.plotLocal.map(p=>p[0]));
      const py = y - Math.min(...r.plotLocal.map(p=>p[1]));
      if (py <= px) expect(f.zTop + ASSUMPTIONS.parapetM).toBeLessThanOrEqual(2*(10+py)+0.001);
    }
  });

  it('1 property: all ring rotations/directions and road permutations preserve volumes and verdicts', () => {
    const permutations = [[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]];
    const plots: XY[][] = [[40,40],[32,45],[48,32],[35,50],[52,41],[28,30],[60,24],[42,56]].map(([w,h])=>rect(w,h));
    plots.push([[0,0],[42,0],[45,23],[30,44],[0,38]],
      [[0,0],[48,0],[48,25],[26,25],[26,48],[0,48]],
      [[0,0],[39,0],[45,15],[36,44],[0,40]]);
    for (const plot of plots) {
      const base = computeSite(input(plot,cornerRoads),false);
      const verdict = (r: SiteResult) => r.designs.map(d=>[d.id,d.feasible,d.checks.map(c=>[c.ruleId,c.status])]);
      for (const direction of [plot,[...plot].reverse()]) for (let k=0;k<plot.length;k++) for (const order of permutations) {
        const r = computeSite(input([...direction.slice(k),...direction.slice(0,k)],order.map(j=>cornerRoads[j])),false);
        expect(r.envelopes!.highrise.volumeM3).toBeCloseTo(base.envelopes!.highrise.volumeM3,1);
        expect(r.envelopes!.lowrise.volumeM3).toBeCloseTo(base.envelopes!.lowrise.volumeM3,1);
        expect(verdict(r)).toEqual(verdict(base));
      }
    }
  }, 60_000); // many permutations; slow on shared CI runners

  it('1 tied fields can change which plane is lower inside a governing region', async () => {
    const {governing,ceilingAt} = await import('./heightPlane');
    const planes = [
      {roadId:'south',widthM:8,nx:0,ny:1,s0:4,dirX:1,dirY:0,frontage:true},
      {roadId:'west',widthM:16,nx:1,ny:0,s0:8,dirX:0,dirY:1,frontage:true},
      {roadId:'near',widthM:20,nx:0,ny:1,s0:10,dirX:1,dirY:0,frontage:false},
    ];
    for (const rs of [planes,[...planes].reverse()]) {
      const g = governing(rect(40,40),rs,{disabledRules:[]});
      expect(ceilingAt(g,[6,6],Infinity)).toBe(44);
      expect(ceilingAt(g,[20,6],Infinity)).toBe(52);
      expect(ceilingAt(g,[6,20],Infinity)).toBe(44);
    }
  });

  it('1 exactly equal frontage lengths on a bent road choose an order-independent segment', async () => {
    const {buildPlanes} = await import('./heightPlane');
    const {detectFrontage} = await import('./frontage');
    const plot: XY[] = [[0,0],[40,0],[40,28],[25,40],[0,40]];
    const roads = [{id:'bend',widthM:12,line:[[-6,100],[-6,-6],[100,-6]] as XY[]}];
    const first = buildPlanes(plot,detectFrontage(plot,roads),roads);
    const rotated = [...plot.slice(1),plot[0]];
    expect(buildPlanes(rotated,detectFrontage(rotated,roads),roads)).toEqual(first);
  });

  it('1 a bent frontage with equally long sides selects the same plane in every winding', () => {
    const plot: XY[] = [[0,0],[40,0],[40,28],[25,40],[0,40]];
    const bent = road(12,0,'bend',[[-6,100],[-6,-6],[100,-6]]);
    const roads = [bent,road(8,44,'north',[[0,44],[25,44]])];
    const base = computeSite(input(plot,roads),false);
    const verdict = (r:SiteResult)=>r.designs.map(d=>[d.id,d.feasible,d.checks.map(c=>[c.ruleId,c.status])]);
    for (const direction of [plot,[...plot].reverse()]) for (let k=0;k<plot.length;k++) for (const order of [roads,[...roads].reverse()]) {
      const r = computeSite(input([...direction.slice(k),...direction.slice(0,k)],order),false);
      expect(r.envelopes!.highrise.volumeM3).toBeCloseTo(base.envelopes!.highrise.volumeM3,1);
      expect(r.envelopes!.lowrise.volumeM3).toBeCloseTo(base.envelopes!.lowrise.volumeM3,1);
      expect(verdict(r)).toEqual(verdict(base));
    }
  });

  it('2 a four-metre rear frontage does not establish a six-metre fire access route', () => {
    const plot: XY[] = [[12,0],[28,0],[28,8],[22,8],[22,25],[40,25],[40,65],[0,65],[0,25],[18,25],[18,8],[12,8]];
    const roads = [road(12),road(12,-6,'junction',[[300,-6],[300,-100]])];
    expect(check(computeSite(input(plot,roads)),'R25').status).toBe('warn');
    const rear = (width: number) => road(12,71,'rear',[[18,71],[18+width,71]]);
    expect(check(computeSite(input(plot,[...roads,rear(4)])),'R25').status).toBe('warn');
    const fragment = road(12,71,'rear-fragment',[[24,71],[28,71]]);
    expect(check(computeSite(input(plot,[...roads,rear(4),fragment])),'R25').status).toBe('warn');
    expect(check(computeSite(input(plot,[...roads,rear(8)])),'R25').status).toBe('pass');
  });

  it('3 unfronted portions of a partially fronted side get neighbour setbacks even with R14 off', async () => {
    const {intersect,multiToPaths,toPath} = await import('./clip');
    const {pathsArea} = await import('./massing');
    for (const disabled of [[],['R14']]) {
      const r = computeSite(input(rect(40,40),[road(12,-6,'south',[[-200,-6],[12.1,-6]])],disabled));
      const a = scheme(r,'A');
      expect(a.feasible).toBe(true);
      expect(check(r,'R21','A').status).toBe('pass');
      const x0 = Math.min(...r.plotLocal.map(p=>p[0])), y0 = Math.min(...r.plotLocal.map(p=>p[1]));
      for (const f of a.floors) {
        const d = (f.index>=2 || f.zTop>9 ? 3 : 2)-0.001;
        const prohibited = toPath([[x0+12.101,y0],[x0+40,y0],[x0+40,y0+d],[x0+12.101,y0+d]]);
        expect(pathsArea(intersect(multiToPaths(f.polygons),[prohibited]))).toBeLessThan(1e-6);
      }
    }
  });

  it('4 finds a smaller usable low-rise alternative when a fixed 30% trim fails', () => {
    const r = computeSite(input(rect(30,20),[road(8)]));
    expect(scheme(computeSite(input(rect(25,20),[road(8)])),'A').units).toBeGreaterThan(0);
    const a = scheme(r,'A'), c = r.designs.find(d=>d.id==='C');
    expect(a.units).toBe(27);
    expect(c?.feasible).toBe(true);
    expect(c!.units).toBeGreaterThan(0);
    expect(c!.gfaM2).toBeLessThan(a.gfaM2);
    expect(c!.footprintM2).toBeLessThan(a.footprintM2);
  });

  it.each(['condo','hotel','office'] as const)('5 no lobby-only %s concept fits', buildingType => {
    const r = computeSite({...input(rect(20,21),[road(4)]),buildingType});
    expect(r.designs.filter(d=>d.feasible)).toHaveLength(0);
    expect(scheme(r,'A').summary).toMatch(/nothing usable fits/i);
    expect(r.designs.find(d=>d.id==='C')).toBeUndefined();
  });

  it('5 zero counted dwellings do not fit even with residential plates and R31 off', () => {
    const i = input(rect(30,20),[road(8)],['R31']);
    i.options.unitMix = [{label:'Very large unit',sizeM2:10000,sharePct:100}];
    const r = computeSite(i);
    expect(r.designs.filter(d=>d.feasible)).toHaveLength(0);
    expect(scheme(r,'A').floors.some(f=>f.use==='residential')).toBe(true);
    expect(scheme(r,'A').summary).toContain('cannot accommodate any');
    expect(computeLimits(i).baselineBestGfaM2).toBe(0);
    expect(computeWidthSensitivity(i,'south').samples.every(s=>s.bestGfaM2===0)).toBe(true);
  });

  it('6 real-road lobby-only example is not a fitting concept and survives share-link reload', async () => {
    const {readFileSync} = await import('node:fs');
    const {findRoads,zoneShares,roadNetworkFor,nearWaterways} = await import('../data/site');
    const {encodeHash,readHash} = await import('../ui/hash');
    const plot: SiteInput['plot'] = [[100.575326,13.727798],[100.575184,13.727864],[100.575013,13.727857],[100.575179,13.727703]];
    const load = (name:string) => JSON.parse(readFileSync(new URL('../../public/data/'+name,import.meta.url),'utf8'));
    const roads = load('roads.geojson'), nearby = findRoads(plot,roads);
    const i: SiteInput = {...input(rect(40,40),[]),plot,zoneOverlaps:zoneShares(plot,load('zones.geojson')),roadNetwork:roadNetworkFor(roads,nearby),roads:nearby.map(r=>({id:r.id,name:r.name_en||r.name,centerline:r.centerline,widthM:r.width,widthSource:r.wsrc,osmClass:r.cls,registered:r.wsrc==='bma'})),waterways:nearWaterways(plot,load('waterways.geojson')).inputs};
    const r = computeSite(i);
    expect(r.ok).toBe(true);
    expect(r.designs.filter(d=>d.feasible)).toHaveLength(0);
    expect(scheme(r,'A').summary).toMatch(/nothing usable fits/i);
    const saved = readHash(encodeHash({plot,buildingType:'condo',widthOverrides:{},disabledRules:[],farBonusPct:0,design:'A',regime:'lowrise',unitMix:null})).saved;
    expect(computeSite({...i,plot:saved.plot!})).toEqual(r);
    const {fittingOptionsMessage,restoredDesign,selectableConcept} = await import('../ui/schemeOptions');
    expect(fittingOptionsMessage(r.designs)).toContain('Nothing usable fits');
    expect(r.designs.filter(selectableConcept)).toHaveLength(0);
    expect(restoredDesign(r.designs,'C')).toBe('A');
    const onePlot: SiteInput['plot'] = [[100.5706,13.737068],[100.5707844728551,13.737055455845853],[100.57079858798123,13.7372538251448],[100.57061411512613,13.737266369298947]];
    const oneNearby = findRoads(onePlot,roads);
    const one = computeSite({...i,plot:onePlot,zoneOverlaps:zoneShares(onePlot,load('zones.geojson')),roadNetwork:roadNetworkFor(roads,oneNearby),roads:oneNearby.map(r=>({id:r.id,name:r.name_en||r.name,centerline:r.centerline,widthM:r.width,widthSource:r.wsrc,osmClass:r.cls,registered:r.wsrc==='bma'})),waterways:nearWaterways(onePlot,load('waterways.geojson')).inputs});
    expect(one.designs.filter(d=>d.feasible).map(d=>d.id)).toEqual(['A']);
    expect(fittingOptionsMessage(one.designs)).toBe('One option with no failed checks');
    expect(restoredDesign(one.designs,'C')).toBe('A');
  });
});

describe('fifth review', () => {
  // Centre the fixture in the metric frame, so reprojection does not distort
  // its dimensions when comparing axes or rotating a near-threshold neck.
  const centred = (plot: XY[], roads: RoadInput[], disabled: string[] = []) => {
    const x = plot.reduce((sum,p)=>sum+p[0],0)/plot.length;
    const y = plot.reduce((sum,p)=>sum+p[1],0)/plot.length;
    const shift = ([a,b]:XY):XY => [a-x,b-y];
    return input(plot.map(shift),roads.map(r=>({...r,centerline:ll(r.centerline.map(frame.toLocal).map(shift))})),disabled);
  };
  const partial = (disabled: string[] = []) => centred(rect(40.02,40.03),[
    road(12,-6,'south',[[-200,-6],[12.11,-6]]),
  ],disabled);
  const bend = road(12,-6.2,'bend',[[-6.2,100],[-6.2,-6.2],[100,-6.2]]);
  it.each([{disabled:[]},{disabled:['R14']}])('R21 clears the endpoint of the unfronted interval ($disabled)', async ({disabled}) => {
    const {distToSegment} = await import('./polygon');
    const r = computeSite(partial(disabled));
    const a = scheme(r,'A');
    expect(a.feasible).toBe(true);
    expect(check(r,'R21','A').status).toBe('pass');
    const x0 = Math.min(...r.plotLocal.map(p=>p[0])), y0 = Math.min(...r.plotLocal.map(p=>p[1]));
    for (const f of a.floors) {
      const need = f.index >= 2 || f.zTop > 9 ? 3 : 2;
      for (const poly of f.polygons) for (const p of poly[0]) {
        expect(distToSegment(p,[x0+12.11,y0],[x0+40.02,y0])).toBeGreaterThanOrEqual(need-0.001);
      }
    }
  });
  it('R17 bent frontage geometry is invariant under diagonal reflection', async () => {
    const i = centred([[0,0],[40.01,0],[75,10],[75,22],[10,40.01],[0,40.01]],[bend]);
    const reflected = {...i,plot:i.plot.map(p=>frame.toLngLat(frame.toLocal(p).reverse() as XY)),
      roads:i.roads.map(r=>({...r,centerline:r.centerline.map(p=>frame.toLngLat(frame.toLocal(p).reverse() as XY))}))};
    const a = computeSite(i), b = computeSite(reflected);
    expect(a.envelopes!.highrise.volumeM3).toBeCloseTo(b.envelopes!.highrise.volumeM3,0);
    expect(a.envelopes!.highrise.maxHeightM).toBeCloseTo(b.envelopes!.highrise.maxHeightM,3);
    const {buildPlanes,governing,ceilingAt} = await import('./heightPlane');
    const {detectFrontage} = await import('./frontage');
    const plot:XY[] = [[0,0],[40.01,0],[75,10],[75,22],[10,40.01],[0,40.01]];
    const roads = [{id:'bend',widthM:12,line:bend.centerline.map(frame.toLocal)}];
    const planes = buildPlanes(plot,detectFrontage(plot,roads),roads);
    expect(planes).toHaveLength(2);
    const gov = governing(plot,planes,{disabledRules:[]});
    expect(gov.widerRoadId).toBeNull();
    expect(ceilingAt(gov,[6,20],Infinity)).toBeCloseTo(36.4,5);
    expect(ceilingAt(gov,[20,6],Infinity)).toBeCloseTo(36.4,5);
  });
  it('R17/R18 count a connected same-name bend as one physical road', () => {
    const plot:XY[] = [[0,0],[40.003,0],[40.003,28],[25,40.003],[0,40.003]];
    const north = road(8,44.2,'north');
    const split = [{...bend,id:'west',centerline:bend.centerline.slice(0,2)},
      {...bend,id:'south',centerline:bend.centerline.slice(1)}];
    const a = computeSite(centred(plot,[bend,north])), b = computeSite(centred(plot,[...split,north]));
    expect(a.rules.find(r=>r.id==='R18')!.value).toContain('Wider road');
    expect(b.rules.find(r=>r.id==='R18')!.value).toBe(a.rules.find(r=>r.id==='R18')!.value);
    expect(a.envelopes!.highrise.volumeM3).toBeCloseTo(b.envelopes!.highrise.volumeM3,0);
    expect(scheme(a,'B').gfaM2).toBeCloseTo(scheme(b,'B').gfaM2,0);
    // A same-name label alone does not prove a physical connection.
    const detached = {...split[0],centerline:ll([[-6.2,100],[-6.2,-6.1]])};
    const disconnected = computeSite(centred(plot,[detached,split[1],north]));
    expect(disconnected.rules.find(r=>r.id==='R18')!.value).toBe('Nearest road governs per point');
    const unsplit = computeSite(centred(plot,[bend,north],['R18']));
    const subdivided = computeSite(centred(plot,[...split,north],['R18']));
    expect(unsplit.envelopes!.highrise.volumeM3).toBeCloseTo(subdivided.envelopes!.highrise.volumeM3,0);
    expect(scheme(unsplit,'B').gfaM2).toBeCloseTo(scheme(subdivided,'B').gfaM2,0);
  });
  it('R25 passes an inclusive six-metre access width independent of rotation', () => {
    const roads = [road(12,-6.2,'south'),road(12,-6.2,'junction',[[300,-6.2],[300,-100]])];
    for (const width of [6.001,5.999,6]) {
      const left=20-width/2, right=20+width/2;
      const i = (width===6?centred:input)([[12,0],[28,0],[28,8],[right,8],[right,25],[40,25],[40,65],[0,65],[0,25],[left,25],[left,8],[12,8]],roads);
      const rotated = {...i,plot:i.plot.map(turn),roads:i.roads.map(r=>({...r,centerline:r.centerline.map(turn)}))};
      function turn(p:SiteInput['plot'][number]) {
        const [x,y]=frame.toLocal(p), c=Math.cos(0.37), s=Math.sin(0.37);
        return frame.toLngLat([x*c-y*s,x*s+y*c]);
      }
      for (const v of [i,rotated]) {
        expect(check(computeSite(v),'R25').status).toBe(width>=6?'pass':'warn');
        expect(computeWidthSensitivity(v,'south').samples.find(s=>s.widthM===12)?.towerAllowed).toBe(width>=6);
      }
    }
  });
  it('R32 accepts a 10 m square in a 10.001 m wide concave roof', async () => {
    const {roofSquareFits} = await import('./rect');
    const wing = (w:number):XY[] => [[0,0],[25,0],[25,w],[w,w],[w,25],[0,25]];
    expect(roofSquareFits([[wing(10.001)]],10)).toBe(true);
    expect(roofSquareFits([[wing(9.999)]],10)).toBe(false);
    for (const w of [9.999,10,10.001]) {
      for (const angle of [0,0.37]) {
        const c=Math.cos(angle), s=Math.sin(angle);
        const rotated:XY[]=wing(w).map(([x,y])=>[x*c-y*s,x*s+y*c]);
        expect(roofSquareFits([[rotated]],10), `${w} m roof, angle ${angle}`).toBe(w>=10);
        const convex:XY[]=rect(w,25).map(([x,y])=>[x*c-y*s,x*s+y*c]);
        expect(roofSquareFits([[convex]],10), `${w} m convex roof, angle ${angle}`).toBe(w>=10);
      }
    }
  });
  it('accounts for uncovered frontage in neighbouring boundary length', () => {
    const r = computeSite(partial());
    expect(r.assumptions!.find(a=>a.id==='walls-with-openings')!.ifWrong).toContain('(148 m long)');
  });
  it('daylight advice describes an empty B as a rejected attempt', () => {
    const r = computeSite(centred(rect(30.01,25.02),[road(8)]));
    expect(scheme(r,'B').floors).toHaveLength(0);
    const advice = r.assumptions!.find(a=>a.id==='daylight-depth')!.ifWrong;
    expect(advice).not.toContain('tower plates');
    expect(advice).toMatch(/scheme B.*no podium.*R23/i);
  });
});

describe('sixth review', () => {
  it.each([[40.02,40.03],[40.01,40.04],[40.03,40.02],[40.04,40.01]])('R18 keeps distinct physical road identities on coincident planes (%s × %s)', (w,h) => {
    const bend = road(12,-6.2,'a-bend',[[-6.2,100],[-6.2,-6.2],[20,-6.2]]);
    const continuation = road(12,-6.2,'middle',[[20,-6.2],[300,-6.2]]);
    const rear = road(8,h+4.2,'rear');
    const i = input(rect(w,h),[bend,continuation,rear]);
    const renamed = {...i,roads:[{...bend,id:'z-bend'},continuation,rear]};
    const ordinary = computeSite({...i,options:{...i.options,disabledRules:['R18']}});
    for (const v of [i,renamed]) {
      const r = computeSite(v);
      expect(r.rules.find(r=>r.id==='R18')!.value).toBe('Nearest road governs per point');
      expect(scheme(r,'B').gfaM2).toBeCloseTo(scheme(ordinary,'B').gfaM2,3);
      expect(r.envelopes!.highrise.volumeM3).toBeCloseTo(ordinary.envelopes!.highrise.volumeM3,3);
    }
  });

  it('retains the rescue-square floor after reflecting a chamfered bent-road plot', () => {
    const w = 42.517, h = 39.523;
    const cutX = 3.487614192068577, cutY = 11.498344431864098;
    const gap = 0.6242882234510034, offset = 5.421520045027137, slope = 0.12365856883116066;
    const i = input([[0,0],[w,0],[w,h-cutY],[w-cutX,h],[0,h]],[
      road(12,-6-gap,'bend',[[-6-gap,100],[-6-gap,-6-gap],[100,-6-gap]]),
      road(7,h+offset,'near',[[-200,h+offset-200*slope],[300,h+offset+300*slope]]),
    ]);
    const reflect = (p: SiteInput['plot'][number]) => {
      const [x,y] = frame.toLocal(p);
      return frame.toLngLat([y,x]);
    };
    const reflected = {...i,plot:i.plot.map(reflect),roads:i.roads.map(r=>({...r,centerline:r.centerline.map(reflect)}))};
    const a = scheme(computeSite(i),'B'), b = scheme(computeSite(reflected),'B');
    expect(a.floors).toHaveLength(19);
    expect(b.floors).toHaveLength(a.floors.length);
    expect(b.gfaM2).toBeCloseTo(a.gfaM2,0);
    expect(check(computeSite(reflected),'R32').status).toBe('pass');
  });

  it('does not blame disabled R23 for a podium below the assumed minimum plate', () => {
    const r = computeSite(input(rect(16.02,25.01),[road(8)],['R23']));
    const b = scheme(r,'B');
    expect(b.floors).toHaveLength(0);
    expect(b.binding?.ruleId).toBe('ASSUMPTION');
    expect(b.binding?.detail).toMatch(/300 m² minimum/i);
    expect(b.summary).not.toContain('R23');
    expect(r.assumptions!.find(a=>a.id==='daylight-depth')!.ifWrong).not.toContain('R23');
    expect(r.assumptions!.find(a=>a.id==='daylight-depth')!.ifWrong).toMatch(/300 m² minimum/i);
  });
});

describe('seventh review', () => {
  it('R17 keeps both legs of a mapped 12 m bend when the west side is marked No road', () => {
    const i = input(rect(40,80),[road(12,-6,'bend',[[-6,100],[-6,-6],[100,-6]])]);
    const auto = computeSite(i,false);
    const r = computeSite({...i,frontageOverride:{3:null}},false);
    expect(r.ok).toBe(true);
    const b = scheme(r,'B');
    const x0 = Math.min(...r.plotLocal.map(p=>p[0]));
    const y0 = Math.min(...r.plotLocal.map(p=>p[1]));
    const excess = Math.max(...b.floors.flatMap(f=>f.polygons.flatMap(poly=>poly[0].map(([x,y])=>
      f.zTop + ASSUMPTIONS.parapetM - 2*(12+Math.min(x-x0,y-y0))))));
    expect(excess).toBeLessThanOrEqual(0.001);
    expect(r.envelopes).toEqual(auto.envelopes);
    expect(check(r,'R17').status).toBe('warn');
    expect(r.issues.some(i=>i.message.includes('the mapped road still limits this side'))).toBe(true);
  });

  it('R14 retains a genuine 2 m frontage setback even when marked No road', () => {
    const i = input(rect(30,40),[road(12),road(2,0,'west',[[-1,100],[-1,-100]])]);
    const auto = computeSite(i,false);
    const r = computeSite({...i,frontageOverride:{3:null}},false);
    const a = scheme(r,'A');
    expect(a.feasible).toBe(true);
    expect(a.floors.length).toBeGreaterThan(2);
    const west = Math.min(...r.plotLocal.map(p=>p[0]));
    const clearance = Math.min(...a.floors.flatMap(f=>f.polygons.flatMap(poly=>poly[0].map(p=>p[0]-west))));
    expect(clearance).toBeGreaterThanOrEqual(4.999);
    expect(r.envelopes).toEqual(auto.envelopes);
    expect(check(r,'R14','A').status).toBe('warn');
  });

  it.each(['office','hotel'] as const)('R8 and R24 consider every adjoining stretch for %s even when the narrower road is selected', buildingType => {
    const i = {...input(rect(50,60),[
      road(10,-6,'narrow',[[-200,-6],[10,-6]]),
      road(12,-6,'wide',[[10,-6],[300,-6]]),
      road(12,-6,'junction',[[300,-6],[300,-100]]),
    ]),buildingType};
    const rule = buildingType === 'office' ? 'R8a' : 'R8b';
    const auto = computeSite(i,false);
    expect(check(auto,rule).status).toBe('pass');
    expect(check(auto,'R24').status).toBe('pass');
    expect(buildingType === 'office' ? scheme(auto,'B').gfaM2*0.75 > 10000 : scheme(auto,'B').units > 80).toBe(true);
    const r = computeSite({...i,frontageOverride:{0:'narrow'}},false);
    expect(check(r,rule).status).toBe('warn');
    expect(check(r,rule).actual).toContain('road 12.0 m');
    expect(check(r,'R24').status).toBe('warn');
    expect(r.envelopes).toEqual(auto.envelopes);
    expect(r.edges[0].frontageSpans?.map(s=>s.roadId)).toEqual(['narrow','wide']);
  });

  it('an agreeing choice keeps the checks; disagreement warns on road checks without hiding a real failure', async () => {
    const i = input(rect(40,40),[road(8)]);
    const auto = computeSite(i,false);
    const agreed = computeSite({...i,frontageOverride:{0:'south',1:null}},false);
    expect(agreed.issues.some(x=>x.code==='frontage-conflict')).toBe(false);
    expect(agreed.designs).toEqual(auto.designs);
    const r = computeSite({...i,frontageOverride:{0:null}},false);
    expect(check(r,'R24').status).toBe('fail');
    const a = scheme(r,'A');
    expect(check(r,'R14','A').status).toBe('warn');
    expect(check(r,'R17','A').status).toBe('warn');
    expect(check(r,'R3','A').status).toBe('pass');
    expect(a.floors).toEqual(scheme(auto,'A').floors);
    const {vi} = await import('vitest');
    vi.stubGlobal('window',{location:{search:''}});
    try {
      const {createElement}=await import('react');
      const {renderToStaticMarkup}=await import('react-dom/server');
      const {Scheme}=await import('../ui/report/Report');
      const html=renderToStaticMarkup(createElement(Scheme,{d:a,area:r.totals!.plotAreaM2,farCap:8,shown:true}));
      const warn=html.match(/<li data-status="warn">(.*?)<\/li>/s)?.[1];
      expect(warn).toContain('Needs a check');
      expect(warn).toContain('Road setback');
      expect(warn).toContain('Height plane');
      expect(html).toContain('tested against the height plane');
    } finally {vi.unstubAllGlobals();}
  });

  it('retains both untouched side choices after MapView rounding and a single-corner edit', async () => {
    const {retainFrontage} = await import('./plotSides');
    const before = ll(rect(40,80));
    const after = before.map(([x,y]): [number,number]=>[Math.round(x*1e7)/1e7,Math.round(y*1e7)/1e7]);
    after[1] = [after[1][0]+0.00001,after[1][1]];
    expect(retainFrontage(before,after,{0:'south',1:'east',2:null,3:'west'})).toEqual({2:null,3:'west'});
  });
});

describe('eighth review', () => {
  it('width sensitivity retains valid frontage when the selected rear road stops adjoining', () => {
    const i = input(rect(40,50), [
      road(12,-6,'south'),
      road(8,56.5,'north'),
    ]);
    const manual = {...i,frontageOverride:{2:'north'}};
    expect(computeSite(manual,false).ok).toBe(true);
    const expected = computeWidthSensitivity(i,'north');
    expect(expected.samples.find(s=>s.widthM===6)!.bestGfaM2).toBeGreaterThan(0);
    expect(computeWidthSensitivity(manual,'north').samples).toEqual(expected.samples);
  });

  it('a narrowed trial drops only the unsupported sampled-road choice and preserves other disputes', () => {
    const i = input(rect(40,50), [
      road(12,-6,'south'),
      road(8,56.5,'north'),
      road(12,-6,'junction',[[300,-6],[300,-100]]),
    ]);
    const at6 = (i:SiteInput) => computeWidthSensitivity(i,'north').samples.find(s=>s.widthM===6)!;
    expect(at6(i).towerAllowed).toBe(true);
    const disputed = {...i,frontageOverride:{0:null}};
    expect(at6(disputed).towerAllowed).toBe(false);
    const manual = {...i,frontageOverride:{0:null,2:'north'}};
    expect(at6(manual)).toEqual(at6(disputed));
    expect(manual.frontageOverride).toEqual({0:null,2:'north'});
    const narrowed = {...manual,roads:i.roads.map(r=>r.id==='north'?{...r,widthM:6}:r)};
    // The actual study still refuses an unsupported assignment.
    expect(computeSite(narrowed,false).issues.some(x=>x.code==='frontage-override-refused')).toBe(true);
    // An already invalid selection is not silently disregarded by sensitivity.
    expect(at6(narrowed).bestGfaM2).toBe(0);
  });

  it('sensitivity still reports zero where a narrowed road leaves genuinely no frontage', () => {
    const i = input(rect(40,50),[road(8,56.5,'north')]);
    const manual = {...i,frontageOverride:{2:'north'}};
    expect(computeSite(manual,false).ok).toBe(true);
    expect(computeWidthSensitivity(manual,'north').samples).toEqual(computeWidthSensitivity(i,'north').samples);
    expect(computeWidthSensitivity(manual,'north').samples.find(s=>s.widthM===6)!.bestGfaM2).toBe(0);
  });

  it('No road on an automatically unfronted side retains its width-dependent warning', () => {
    const i = input(rect(40,50), [road(12),road(6,57,'north')]);
    const auto = computeSite(i,false);
    const hint = auto.issues.find(x=>x.code==='frontage-width-dependent' && x.edgeIndices?.includes(2));
    expect(hint).toBeDefined();
    const manual = computeSite({...i,frontageOverride:{2:null}},false);
    expect(manual.ok).toBe(true);
    expect(manual.issues).toContainEqual(hint);
  });

  it.each(['office','hotel'] as const)('a small %s does not need a road-eligibility warning', buildingType => {
    const i = {...input(rect(25,30),[road(8)]),buildingType};
    const auto = computeSite(i,false);
    const rule = buildingType==='office' ? 'R8a' : 'R8b';
    const a = scheme(auto,'A');
    expect(buildingType==='office' ? a.gfaM2*0.75<=10000 : a.units<=80).toBe(true);
    expect(check(auto,rule,'A').status).toBe('pass');
    const manual = computeSite({...i,frontageOverride:{0:null}},false);
    expect(check(manual,rule,'A')).toEqual(check(auto,rule,'A'));
    expect(check(manual,'R14','A').status).toBe('warn');
  });

  it.each(['office','hotel'] as const)('a large %s at a qualifying station does not depend on road eligibility', buildingType => {
    const i = {...input(rect(50,60),[road(12)]), buildingType};
    i.options.stationDistanceM = 250;
    const rule = buildingType==='office' ? 'R8a' : 'R8b';
    const auto = computeSite(i,false);
    const b = scheme(auto,'B');
    expect(buildingType==='office' ? b.gfaM2*0.75>10000 : b.units>80).toBe(true);
    expect(check(auto,rule).status).toBe('pass');
    const manual = computeSite({...i,frontageOverride:{0:null}},false);
    expect(check(manual,rule)).toEqual(check(auto,rule));
    expect(check(manual,'R14').status).toBe('warn');
  });
});
