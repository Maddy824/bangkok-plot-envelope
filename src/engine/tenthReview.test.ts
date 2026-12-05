import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { computeSite, computeWidthSensitivity, ASSUMPTIONS, BUILDING_TYPES, RULES } from './index';
import { recoverDesign, retainDesign, type DesignContext } from './designs';
import { makeFrame } from './geo';
import { detectFrontage, straightRoadLine } from './frontage';
import { buildPlanes, governing } from './heightPlane';
import { buildRoadNetwork } from './roadNetwork';
import { buildEnvelope } from './envelope';
import { resolveUnitMix } from './buildingType';
import { multiArea, multiToPaths, pathsToMulti } from './clip';
import { inter, MASSING, trimToArea } from './massing';
import * as massing from './massing';
import type { Design, Floor, SiteInput, SiteResult, XY } from './types';
import { buildInput, deriveSite, roadRows } from '../data/derive';
import type { SiteData } from '../data/load';
import { EXAMPLE_PLOT } from '../ui/format';
import { fittingOptionsMessage } from '../ui/schemeOptions';

const load = (file: string) => JSON.parse(readFileSync(new URL('../../public/data/' + file, import.meta.url), 'utf8'));
const data: SiteData = { buildings: null, roads: load('roads.geojson'), zones: load('zones.geojson'),
  stations: load('stations.geojson'), waterways: load('waterways.geojson'), missing: [] };
function example(type: string, width?: number, plot = EXAMPLE_PLOT): SiteInput {
  const site = deriveSite(plot, data);
  const overrides = width === undefined ? {} : { [site.roads.find(r => r.name_en === 'Soi Phrom Chit' || r.name === 'Soi Phrom Chit')!.id]: width };
  return buildInput({ plot, buildingType: type, disabledRules: [], farBonusPct: 0, unitMix: null, widthOverrides: overrides },
    roadRows(site, overrides), site)!;
}

const F = makeFrame([100.5708, 13.7375]);
const ll = (p: XY[]) => p.map(F.toLngLat);
function rectangle(type: string, w: number, h: number, road: number, notched = false): SiteInput {
  return {
    buildingType: type, plot: ll(notched
      ? [[0,0],[w,0],[w,h*0.7],[w*0.8,h*0.7],[w*0.8,h],[0,h]]
      : [[0,0],[w,0],[w,h],[0,h]]),
    roads: [{ id:'r', name:'South', centerline:ll([[-200,-road/2],[300,-road/2]]), widthM:road, widthSource:'user' }],
    zoneCode:'ย.10-4', waterways: [],
    options:{ disabledRules:[], farBonusPct:0, blankWallEdges:[], stationDistanceM:null },
  };
}

// Construct the same check context for the simple, single-road synthetic sites.
function checkContext(i: SiteInput,r: SiteResult): DesignContext {
  const ring = r.plotLocal;
  const frame = makeFrame(r.origin);
  const roads = i.roads.map(road => ({ id:road.id, widthM:road.widthM, line:straightRoadLine(road.centerline.map(frame.toLocal)), privateLane:false }));
  const network = buildRoadNetwork(i.roads);
  const raw = detectFrontage(ring, roads);
  const edges = raw.map(e=>({...e,widthM:e.roadId ? roads.find(road=>road.id===e.roadId)!.widthM : null}));
  const def = BUILDING_TYPES[i.buildingType as keyof typeof BUILDING_TYPES];
  const gov = governing(ring, buildPlanes(ring,raw,roads,network), i.options);
  const A = r.totals!.plotAreaM2;
  const ectx = { ring, edges, gov, opts:i.options, gfaCap:A*RULES.R3.params.far, floorM:def.floorM };
  return { ...ectx, A, roads:i.roads, roadNetwork:network, roadOverlap:false, waterKnown:true,
    totals:r.totals!, def, mix:resolveUnitMix(i.options.unitMix).mix,
    low:buildEnvelope(ectx,'lowrise'), high:buildEnvelope(ectx,'highrise') };
}

// Independent enumeration using the production checklist, not the search.
// Test shortened floor schedules and narrower nested plates with every
// possible parking split, including at most 2,000 m².
function checkedTrim(i: SiteInput, r: SiteResult): Design | undefined {
  const ctx=checkContext(i,r);
  const {ring,def}=ctx;
  for (const d of r.designs.filter(d=>d.id!=='C')) {
    if (d.floors.length < 2) continue;
    const base = multiToPaths(d.floors[0].polygons);
    for (const fraction of [1,0.8,0.6,0.4]) for (const dir of [[0,1],[1,0]] as XY[]) for (const end of [true,false]) {
      const cut = trimToArea(ring,base,dir,d.footprintM2*fraction,end);
      const floors: Floor[] = [];
      for (const f of d.floors) {
        const polygons = pathsToMulti(inter(cut,multiToPaths(f.polygons)));
        const areaM2 = multiArea(polygons);
        if (areaM2 < (f.index ? MASSING.minPlateM2 : 1)) break;
        floors.push({...f,polygons,areaM2});
      }
      for (let n=2; n<=floors.length; n++) for (let podium=1; podium<n; podium++) {
        if (fraction===1 && n===d.floors.length) continue;
        // A main-use floor cannot inherit the shorter height of a parking podium.
        if (floors.slice(podium,n).some(f=>f.zTop-f.zBottom < def.floorM-1e-6)) continue;
        const trimmed = floors.slice(0,n).map((f,j):Floor=>({...f,use:j===0?'lobby':j<podium?'parking':def.floorUse}));
        const rechecked = retainDesign({...d,id:'C',floors:trimmed},ctx);
        if (rechecked.feasible) return rechecked;
      }
    }
  }
}

describe('tenth review', () => {
  it('the shipped hotel example has a smaller fitting option with no rules disabled', () => {
    const r = computeSite(example('hotel'),false);
    expect(r.ok).toBe(true);
    const a = r.designs.find(d=>d.id==='A')!;
    const c = r.designs.find(d=>d.id==='C')!;
    expect(c).toMatchObject({feasible:true,units:64,isHighRise:false});
    expect(Math.round(c.gfaM2)).toBe(6165);
    expect(c.floors.length).toBeLessThan(a.floors.length);
    expect(c.gfaM2).toBeLessThan(a.gfaM2);
    expect(c.summary).toMatch(/Trimmed scheme A.*6 to 4 storeys.*R8b/);
    expect(c.checks.every(c=>c.status!=='fail')).toBe(true);
  });

  for (const type of Object.keys(BUILDING_TYPES)) it(`${type}: no false negatives when shortened or narrowed schemes pass all checks`, () => {
    const failures: string[] = [];
    let fitting = 0, witnesses = 0, small = 0;
    for (const [w,h] of [[18,26],[22,32],[28,35],[33,42],[45,55],[55,75],[75,90]]) {
      for (const road of [6,8,9.5,12]) for (const notched of [false,true]) {
        const i = rectangle(type,w,h,road,notched);
        const r = computeSite(i,false);
        expect(r.ok).toBe(true);
        const witness = checkedTrim(i,r);
        if (witness) {
          witnesses++;
          if (witness.gfaM2<=2000) small++;
          if (!r.designs.some(d=>d.feasible)) failures.push(`${w}×${h}, ${road}m road${notched?', notched':''}: ${Math.round(witness.gfaM2)} m², ${witness.floors.length} storeys`);
          else expect(fittingOptionsMessage(r.designs)).not.toMatch(/nothing usable fits/i);
        }
        if (r.designs.some(d=>d.feasible)) {
          fitting++;
          expect(r.designs.filter(d=>d.feasible).every(d=>d.floors.length>1 && d.checks.every(c=>c.status!=='fail'))).toBe(true);
        }
      }
    }
    expect(fitting).toBeGreaterThan(10);
    expect(witnesses).toBeGreaterThan(10);
    expect(small).toBeGreaterThan(0);
    expect(failures).toEqual([]);
  }, 30000);

  for (const type of Object.keys(BUILDING_TYPES)) it(`${type}: a two-storey extra-large block is cut rather than discarded`, () => {
    const i=rectangle(type,130,130,8);
    const r=computeSite(i,false);
    const ctx=checkContext(i,r);
    const x=Math.min(...ctx.ring.map(p=>p[0])), y=Math.min(...ctx.ring.map(p=>p[1]));
    // Two daylit 24 × 116 m bars, separated by 28 m, clear of the plot's
    // road and boundary setbacks: 11,136 m² over two storeys.
    const polygons = [7,59].map(dx=>[[[x+dx,y+8],[x+dx+24,y+8],[x+dx+24,y+124],[x+dx,y+124]] as XY[]]);
    const areaM2=multiArea(polygons);
    const floors:Floor[]=[
      {index:0,use:'lobby',zBottom:0,zTop:ASSUMPTIONS.groundFloorM,polygons,areaM2},
      {index:1,use:ctx.def.floorUse,zBottom:ASSUMPTIONS.groundFloorM,zTop:ASSUMPTIONS.groundFloorM+ctx.def.floorM,polygons,areaM2},
    ];
    const seed=retainDesign({...r.designs[0],id:'A',floors},ctx);
    expect(seed.gfaM2).toBeGreaterThan(10000);
    expect(seed.checks.find(c=>c.ruleId==='R24')?.status).toBe('fail');
    const reduced=recoverDesign(ctx,[seed])!;
    expect(reduced).toMatchObject({feasible:true,isHighRise:false});
    expect(reduced.floors.length).toBe(2);
    expect(reduced.gfaM2).toBeLessThan(10000);
    expect(reduced.summary).toMatch(/Trimmed.*below 10,000 m²/);
    expect(reduced.checks.every(c=>c.status!=='fail')).toBe(true);
    expect(reduced.footprintM2<seed.footprintM2 || reduced.floors[1].areaM2<seed.floors[1].areaM2).toBe(true);
  });

  for (const type of Object.keys(BUILDING_TYPES)) it(`${type}: continues shortening through the 2,000 m² parking threshold`, () => {
    const i=rectangle(type,35,35,4);
    const r=computeSite(i,false);
    const ctx=checkContext(i,r);
    const x=Math.min(...ctx.ring.map(p=>p[0]))+7, y=Math.min(...ctx.ring.map(p=>p[1]))+6.01;
    const polygons = [[[[x,y],[x+20,y],[x+20,y+16.6],[x,y+16.6]] as XY[]]];
    const areaM2=multiArea(polygons);
    const floors:Floor[]=Array.from({length:8},(_,j)=>({
      index:j,use:j===0?'lobby':ctx.def.floorUse,zBottom:j===0?0:ASSUMPTIONS.groundFloorM+(j-1)*ctx.def.floorM,
      zTop:ASSUMPTIONS.groundFloorM+j*ctx.def.floorM,polygons,areaM2,
    }));
    const seed=retainDesign({...r.designs[0],id:'A',floors},ctx);
    expect(seed.feasible).toBe(false);
    expect(seed.gfaM2).toBeGreaterThan(2000);
    const reduced=recoverDesign(ctx,[seed])!;
    expect(reduced).toMatchObject({feasible:true,isHighRise:false});
    expect(reduced.gfaM2).toBeLessThanOrEqual(2000);
    expect(reduced.summary).toContain('at or below 2,000 m²');
    expect(reduced.checks.every(c=>c.status!=='fail')).toBe(true);
    if (type==='condo') expect(reduced.parkingRequired).toBe(0);
  });

  it('an R13 trial that crosses the R24 30,000 m² threshold claims no fitting gain', () => {
    const i = rectangle('condo',30,120,12);
    const base = computeSite(i,false);
    const off = computeSite({...i,options:{...i.options,disabledRules:['R13']}},false);
    expect(base.designs[1].feasible).toBe(true);
    expect(off.designs[1].checks.find(c=>c.ruleId==='R24')?.status).toBe('fail');
    const best = (r:SiteResult) => Math.max(...r.designs.filter(d=>d.feasible).map(d=>d.gfaM2));
    expect(best(off)).toBeCloseTo(best(base),5);
    const advice = base.assumptions!.find(a=>a.id==='parking-in-gfa')!.ifWrong;
    expect(advice).toMatch(/R24/);
    expect(advice).not.toMatch(/could add about/);
  });

  it('the extended example on a 12 m road retains its fitting area with R13 off', () => {
    const y0=(EXAMPLE_PLOT[0][1]+EXAMPLE_PLOT[1][1])/2;
    const plot=EXAMPLE_PLOT.map(([x,y],j)=>[x,j<2?y:y0+(y-y0)*1.44559] as [number,number]);
    const i=example('condo',12,plot);
    const base=computeSite(i,false);
    const off=computeSite({...i,options:{...i.options,disabledRules:['R13']}},false);
    expect(Math.round(base.totals!.plotAreaM2)).toBe(3537);
    const best = (r:SiteResult) => Math.round(Math.max(...r.designs.filter(d=>d.feasible).map(d=>d.gfaM2)));
    expect(best(base)).toBeCloseTo(28295,-1);
    expect(best(off)).toBe(best(base));
    expect(off.designs[1].checks.find(c=>c.ruleId==='R24')?.status).toBe('fail');
    const advice=base.assumptions!.find(a=>a.id==='parking-in-gfa')!.ifWrong;
    expect(advice).toContain('fails R24');
    expect(advice).toContain('No additional fitting area established');
    expect(advice).not.toMatch(/could add about/);
  });

  it('a genuinely fitting R13 trial still reports its additional main-use area', () => {
    const i=rectangle('condo',65,65,18);
    const r=computeSite(i,false);
    const advice=r.assumptions!.find(a=>a.id==='parking-in-gfa')!.ifWrong;
    expect(advice).toContain('checked same-mask/podium trial');
    expect(advice).toContain('could add about 1,620 m² of flats');
    expect(advice).toContain('No failed modelled checks in this trial');
  });

  it('disabled frontage makes width sensitivity counterfactual, not confirmed', () => {
    const i = example('condo');
    i.options.disabledRules = ['R24'];
    const soi = i.roads.find(r=>r.name==='Soi Phrom Chit')!;
    const s = computeWidthSensitivity(i,soi.id);
    const at = s.samples.find(x=>x.widthM===9.5)!;
    expect(at.highriseGfaM2).toBeGreaterThan(0);
    expect(at.towerAllowed).toBe(false);
    expect(at.towerCounterfactual).toBe(true);
  });

  it('the README describes the nominal base and bonus-adjusted search limit', () => {
    const i = rectangle('condo',30,40,12);
    i.options.disabledRules=['R3','R26'];
    i.options.farBonusPct=20;
    expect(computeSite(i,false).totals?.farCap).toBe(12);
    const readme = readFileSync(new URL('../../README.md', import.meta.url),'utf8');
    expect(readme).toMatch(/nominal (?:base )?FAR 10[^.]*12[^.]*20%/i);
  });

  it('default condo and example envelope numbers do not change', () => {
    const r = computeSite(example('condo'));
    const office=computeSite(example('office'),false);
    // The old garden cut opened the courtyard into two ~11 m dead-end wings
    // on the upper plates. The usable-geometry screen chooses a smaller C.
    expect(office.designs.filter(d=>d.feasible).map(d=>[d.id,Math.round(d.gfaM2)])).toEqual([['A',7643],['C',4277]]);
    expect([Math.round(r.envelopes!.lowrise.volumeM3),Math.round(r.envelopes!.highrise.volumeM3)]).toEqual([47565,94447]);
    expect(r.designs.map(d=>[d.id,Math.round(d.gfaM2),d.units,d.floors.length,d.parkingProvided,d.parkingRequired,Math.round(d.openLandM2)])).toEqual([
      ['A',9547,134,7,89,80,1021],['B',19594,277,20,183,164,1016],['C',5786,75,6,61,49,1450],
    ]);
  });

  it('the recovered hotel example stays within the existing live-engine budget', () => {
    const i = example('hotel');
    computeSite(i);
    computeSite(i);
    const times=Array.from({length:5},()=>{
      const start=performance.now();
      const r=computeSite(i);
      expect(r.designs.some(d=>d.feasible)).toBe(true);
      return performance.now()-start;
    }).sort((a,b)=>a-b);
    console.log(`Hotel fallback engine median: ${times[2].toFixed(2)} ms`);
    expect(times[2]).toBeLessThan(process.env.CI ? 100 : 40);
  });
});


describe('eleventh review', () => {
  it('does not clip a two-storey seed that cannot provide the ten minimum hotel spaces', () => {
    const i=rectangle('hotel',40,40,8);
    const r=computeSite(i,false);
    const ctx=checkContext(i,r);
    const x=Math.min(...ctx.ring.map(p=>p[0]))+7, y=Math.min(...ctx.ring.map(p=>p[1]))+7;
    const polygons=[[[[x,y],[x+20,y],[x+20,y+20],[x,y+20]] as XY[]]];
    const areaM2=multiArea(polygons);
    const floors:Floor[]=[
      {index:0,use:'lobby',zBottom:0,zTop:4.5,polygons,areaM2},
      {index:1,use:ctx.def.floorUse,zBottom:4.5,zTop:7.7,polygons,areaM2},
    ];
    const seed=retainDesign({...r.designs[0],id:'A',floors},ctx);
    expect(seed.parkingProvided).toBe(8);
    expect(seed.parkingRequired).toBe(10);
    expect(seed.feasible).toBe(false);
    const trim=vi.spyOn(massing,'trimToArea');
    try {
      expect(recoverDesign(ctx,[seed,seed])).toBeNull();
      expect(trim).not.toHaveBeenCalled();
    } finally { trim.mockRestore(); }
  });
});
