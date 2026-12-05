import { describe, expect, it } from 'vitest';
import { computeSite } from './index';
import { makeFrame } from './geo';
import { meanPlateWidthM, wholePlateOK } from './massing';
import { multiArea } from './clip';
import { ASSUMPTIONS, BUILDING_TYPES } from './rules';
import { countUnits, defaultUnitMix, requiredParking } from './buildingType';
import type { Design, SiteInput, XY } from './types';

const frame = makeFrame([100.5708, 13.7375]);
const rectangle = (w: number, h: number): XY[] => [[0,0],[w,0],[w,h],[0,h]];
const uPlot = (w: number, h: number): XY[] =>
  [[0,0],[w,0],[w,h],[w*0.7,h],[w*0.7,h*0.4],[w*0.3,h*0.4],[w*0.3,h],[0,h]];
const rotate = (degrees: number) => {
  const a = degrees*Math.PI/180;
  return ([x,y]: XY): XY => [x*Math.cos(a)-y*Math.sin(a), x*Math.sin(a)+y*Math.cos(a)];
};
type Type = keyof typeof BUILDING_TYPES;
const types = ['condo','office','hotel'] as const;
// Include the original rounded-radian reproductions as well as the requested exact degrees.
const angles = [0,17,28.6,36,45,0.5*180/Math.PI,0.63*180/Math.PI];
function site(type: Type, plot: XY[], width: number, angle: number, connected = false): SiteInput {
  const ll = (r: XY[]) => r.map(rotate(angle)).map(frame.toLngLat);
  const road = { id:'r', name:'South', centerline:ll([[-200,-width/2],[300,-width/2]]),
    widthM:width, widthSource:'user' as const };
  return {
    buildingType:type, plot:ll(plot), zoneCode:'ย.10-4', waterways:[],
    roads:[road,...(connected ? [{...road,id:'c',name:'Connection',centerline:ll([[300,-width/2],[300,200]])}] : [])],
    options:{disabledRules:[],farBonusPct:0,blankWallEdges:[],stationDistanceM:null},
  };
}
const useArea = (d: Design, type: Type) =>
  d.floors.filter(f=>f.use===BUILDING_TYPES[type].floorUse).reduce((s,f)=>s+f.areaM2,0);

function checkAccounting(d: Design, type: Type, input: SiteInput, plotArea: number) {
  const def = BUILDING_TYPES[type];
  for (const f of d.floors) {
    expect(wholePlateOK(f.polygons)).toBe(true);
    expect(f.areaM2).toBeCloseTo(multiArea(f.polygons), 6);
  }
  expect(d.gfaM2).toBeCloseTo(d.floors.reduce((s,f)=>s+f.areaM2,0), 6);
  expect(d.farAreaM2).toBe(d.gfaM2);
  expect(d.footprintM2).toBe(d.floors[0]?.areaM2 ?? 0);
  expect(d.openLandM2).toBe(plotArea-d.footprintM2);
  const useM2 = useArea(d,type);
  const u = countUnits(def,useM2,defaultUnitMix());
  expect(d.units).toBe(u.total);
  expect(d.parkingRequired).toBe(requiredParking(def,{gfaM2:d.gfaM2,units:u.total,bigUnits:u.bigUnits,useM2},input.options));
  expect(d.parkingProvided).toBe(d.floors.reduce((s,f)=>s+
    (f.use==='parking' ? Math.floor(f.areaM2/ASSUMPTIONS.parkingM2PerSpace)
      : f.use==='lobby' ? Math.floor(Math.max(0,f.areaM2-ASSUMPTIONS.lobbyM2)/ASSUMPTIONS.parkingM2PerSpace) : 0),0));
  expect(d.feasible).toBe(d.floors.length>0 && !d.checks.some(c=>c.status==='fail'));
}

describe('whole-floor degeneracy gate', () => {
  it('rejects needle plates, not ordinary plates or narrow appendages', () => {
    const wing: XY[] = [[0,0],[23,0],[23,5.394],[13.492,5.394],[13.492,19.792],[0,19.792]];
    const ordinary = rectangle(10,30);
    const needle = rectangle(0.9,550);
    const court = [rectangle(40,40),rectangle(38,38).map(([x,y]):XY=>[x+1,y+1])];
    const cases = [
      {poly:[wing],ok:true}, {poly:[ordinary],ok:true},
      {poly:[needle],ok:false}, {poly:court,ok:false},
    ];
    for (const {poly,ok} of cases) for (const angle of angles) {
      const rotated = poly.map(r=>r.map(rotate(angle)));
      const before = structuredClone(rotated);
      expect(meanPlateWidthM(rotated)).toBeCloseTo(meanPlateWidthM(poly), 9);
      expect(wholePlateOK([rotated])).toBe(ok);
      expect(rotated).toEqual(before);
    }
    // A whole candidate is rejected, not partly carved or counted.
    expect(wholePlateOK([[ordinary],[needle]])).toBe(false);
    expect(meanPlateWidthM([rectangle(6,6)])).toBe(3);
  });

  it.each(types)('does not count the 7 × 600 m needle plot as a %s', type => {
    for (const angle of angles) {
      const input = site(type,rectangle(7,600),4,angle);
      const r = computeSite(input,false);
      expect(r.ok).toBe(true);
      expect(r.designs.length).toBeGreaterThan(0);
      for (const d of r.designs) {
        expect(d.feasible).toBe(false);
        expect(d.floors).toEqual([]);
        expect(d.gfaM2).toBe(0);
        expect(d.units).toBe(0);
        expect(d.parkingProvided).toBe(0);
        checkAccounting(d,type,input,r.totals!.plotAreaM2);
      }
    }
  });

  it('discloses the gate and the unchecked wings in the report assumption value', () => {
    const r = computeSite(site('office',rectangle(50,45),20,0,true),false);
    const a = r.assumptions?.find(a=>a.id==='whole-floor-width');
    expect(a?.value).toMatch(/2 × area \/ perimeter.*below 3 m/);
    expect(a?.value).toContain('Narrower wings and appendages within a floor are not checked.');
    expect(a?.basis).toMatch(/not law/i);
  });
});

describe('rotating plot and roads together', () => {
  const shapes = [
    {name:'rectangle',plot:rectangle(50,45),width:20,connected:true},
    {name:'L',plot:[[0,0],[50,0],[50,18],[27.5,18],[27.5,45],[0,45]] as XY[],width:6,connected:false},
    {name:'shallow U',plot:uPlot(65,24),width:12,connected:false},
    {name:'deep U',plot:uPlot(65,85),width:20,connected:true},
  ];
  for (const {name,plot,width,connected} of shapes) for (const type of types) {
    it(`${name}, ${type}: identical verdicts and areas within 1%`, () => {
      // 1% of the unrotated area (or 1 m² for tiny quantities) accommodates
      // mm-grid clipping and the pre-existing bounded variant/garden search.
      // All fixtures also satisfy this tolerance in the archived pre-rule engine.
      const before = computeSite(site(type,plot,width,0,connected),false);
      expect(before.ok).toBe(true);
      expect(before.designs.some(d=>d.feasible)).toBe(true);
      for (const angle of angles) {
        const input = site(type,plot,width,angle,connected);
        const after = computeSite(input,false);
        expect(after.ok).toBe(true);
        expect(after.designs.map(d=>[d.id,d.feasible,d.checks.filter(c=>c.status==='fail').map(c=>c.ruleId)]),
          `${name} ${type} ${angle}°`).toEqual(before.designs.map(d=>[d.id,d.feasible,d.checks.filter(c=>c.status==='fail').map(c=>c.ruleId)]));
        for (const [i,d] of after.designs.entries()) {
          const base = before.designs[i];
          for (const [actual,reference] of [[d.gfaM2,base.gfaM2],[useArea(d,type),useArea(base,type)],[d.footprintM2,base.footprintM2]]) {
            expect(Math.abs(actual-reference),`${name} ${type} ${angle}° scheme ${d.id}`).toBeLessThanOrEqual(Math.max(1,reference*0.01));
          }
          checkAccounting(d,type,input,after.totals!.plotAreaM2);
        }
      }
    });
  }
});
