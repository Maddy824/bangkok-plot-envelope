import { describe, expect, it } from 'vitest';
import { computeSite } from './index';
import { makeFrame } from './geo';
import { ASSUMPTIONS, BUILDING_TYPES } from './rules';
import { countUnits, defaultUnitMix, requiredParking } from './buildingType';
import { multiArea, multiDifference, multiToPaths, pathsToMulti } from './clip';
import { usablePlate, PLATE_WIDTH_TOLERANCE_M } from './massing';
import type { XY, Ring, SiteInput } from './types';

const frame = makeFrame([100.5708, 13.7375]);
const rectangle = (w: number, h: number): XY[] => [[0,0],[w,0],[w,h],[0,h]];
function site(type: string, plot: XY[], road: number, transform = (p: XY) => p): SiteInput {
  return {
    buildingType: type, plot: plot.map(transform).map(frame.toLngLat),
    roads: [{ id:'r', name:'South', centerline: ([[-200,-road/2],[300,-road/2]] as XY[]).map(transform).map(frame.toLngLat), widthM:road, widthSource:'user' }],
    zoneCode:'ย.10-4', waterways:[], options:{disabledRules:[],farBonusPct:0,blankWallEdges:[],stationDistanceM:null},
  };
}
const tower = (input: SiteInput) => computeSite(input,false).designs.find(d=>d.id==='B')!;

describe('twelfth review', () => {
  it('excludes detached unusable wings from GFA, units and parking', () => {
    const uPlot=(left:number):XY[]=>[[0,0],[65,0],[65,70],[50,70],[50,8],[left,8],[left,35],[0,35]];
    const original=tower(site('condo',uPlot(25),12));
    // The 2.994 m wing was counted; the remaining 12.994 × 22.994 m
    // component is itself only 298.784 m², below the per-part area minimum.
    expect(original).toMatchObject({gfaM2:0,units:0,parkingProvided:0,feasible:false});
    const input=site('condo',uPlot(25.2),12);
    const d=tower(input);
    expect(d.gfaM2).toBeGreaterThan(300);
    expect(d.gfaM2).toBeLessThan(7832);
    expect(d.units).toBeGreaterThan(0);
    expect(d.units).toBeLessThan(109);
    expect(d.feasible).toBe(true);
    for (const f of d.floors) {
      expect(f.polygons).toHaveLength(1);
      expect(f.areaM2).toBe(multiArea(f.polygons));
      expect(f.areaM2).toBeGreaterThanOrEqual(ASSUMPTIONS.minPlateM2);
      expect(usablePlate(structuredClone(f.polygons))).toEqual(f.polygons);
      expect(Math.max(...f.polygons[0][0].map(q=>q[0]))-Math.min(...f.polygons[0][0].map(q=>q[0]))).toBeGreaterThan(11.99);
    }
    expect(d.gfaM2).toBe(d.floors.reduce((s,f)=>s+f.areaM2,0));
    const def=BUILDING_TYPES.condo;
    const useM2=d.floors.filter(f=>f.use===def.floorUse).reduce((s,f)=>s+f.areaM2,0);
    const u=countUnits(def,useM2,defaultUnitMix());
    expect(d.units).toBe(u.total);
    expect(d.parkingRequired).toBe(requiredParking(def,{gfaM2:d.gfaM2,units:u.total,bigUnits:u.bigUnits,useM2},input.options));
    expect(d.parkingProvided).toBe(d.floors.reduce((s,f)=>s+(f.use==='parking'?Math.floor(f.areaM2/ASSUMPTIONS.parkingM2PerSpace):f.use==='lobby'?Math.floor(Math.max(0,f.areaM2-ASSUMPTIONS.lobbyM2)/ASSUMPTIONS.parkingM2PerSpace):0),0));
    expect(d.parkingProvided).toBeGreaterThanOrEqual(d.parkingRequired);
  });

  it('keeps an exactly 12 m clear plate in an L in every building type', () => {
    const plot: XY[] = [[0,0],[60,0],[60,18],[24.006,18],[24.006,70],[0,70]];
    for (const type of ['condo','office','hotel']) {
      const d = tower(site(type,plot,12));
      expect(d.floors.some(f=>f.use!=='parking' && f.use!=='lobby'),type).toBe(true);
    }
  });

  it('keeps the same threshold-width tower after a 45 degree rotation', () => {
    const rotate = ([x,y]: XY): XY => [(x-y)/Math.SQRT2,(x+y)/Math.SQRT2];
    const plot = rectangle(24.006,60);
    const a = tower(site('condo',plot,12));
    const b = tower(site('condo',plot,12,rotate));
    expect(a.gfaM2).toBeGreaterThan(11000);
    expect(Math.abs(b.gfaM2-a.gfaM2)).toBeLessThan(a.gfaM2*0.01);
  });

  it('screens connected parts and narrow dead-end appendages without losing the usable block', () => {
    const block=rectangle(30,20);
    const wing: Ring=[[0,0],[30,0],[30,7],[98,7],[98,13],[30,13],[30,20],[0,20]];
    const detached=rectangle(7,60).map(([x,y]):XY=>[x+110,y]);
    const undersized=rectangle(14,20).map(([x,y]):XY=>[x+125,y]);
    const screened=usablePlate([[wing],[detached],[undersized]]);
    expect(screened).toHaveLength(1);
    expect(multiArea(screened)).toBeCloseTo(600,3);
    expect(multiArea(multiDifference([[block]],screened))).toBeLessThan(0.01);
    expect(multiArea(multiDifference(screened,[[wing]]))).toBeLessThan(0.01);
    expect(usablePlate([[rectangle(12,25)]])).toHaveLength(1);
    expect(usablePlate([[rectangle(12,20)],[rectangle(12,20).map(([x,y]):XY=>[x+30,y])]])).toEqual([]);
  });

  it('is invariant to rotation, reflection, cyclic order, winding and collinear subdivision', () => {
    const w=ASSUMPTIONS.minPlateWidthM;
    const wing: Ring=[[0,0],[30,0],[30,7],[98,7],[98,13],[30,13],[30,20],[0,20]];
    const ringWithHole: Ring[]=[rectangle(40,40),rectangle(16,16).map(([x,y]):XY=>[x+12,y+12]).reverse()];
    const thinCourt: Ring[]=[rectangle(40,40),rectangle(36,36).map(([x,y]):XY=>[x+2,y+2]).reverse()];
    const bridge: Ring=[[0,0],[20,0],[20,7],[50,7],[50,0],[70,0],[70,20],[50,20],[50,13],[20,13],[20,20],[0,20]];
    const exactL: Ring=[[0,0],[40,0],[40,12],[12,12],[12,40],[0,40]];
    const cases: { plate: Ring[][]; area: number; parts:number }[]=[
      {plate:[[rectangle(w,40)]],area:w*40,parts:1},
      {plate:[[rectangle(w-PLATE_WIDTH_TOLERANCE_M*2,40)]],area:0,parts:0},
      {plate:[[wing],[rectangle(6,70).map(([x,y]):XY=>[x+110,y])]],area:600,parts:1},
      {plate:[[bridge]],area:800,parts:2},
      {plate:[[exactL]],area:816,parts:1},
      {plate:[ringWithHole],area:1344,parts:1},
      {plate:[thinCourt],area:0,parts:0},
    ];
    for (const angle of [0,0.13,Math.PI/4,1.24,2.71]) for (const mirror of [1,-1]) for (const density of [1,4]) for (const reverse of [false,true]) {
      const transform=([x,y]:XY):XY=>[mirror*(x*Math.cos(angle)-y*Math.sin(angle)),x*Math.sin(angle)+y*Math.cos(angle)];
      for (const {plate,area,parts} of cases) {
        const transformed=plate.map(poly=>poly.map(r=>{
          const dense=r.flatMap((a,i)=>Array.from({length:density},(_,j):XY=>{
            const b=r[(i+1)%r.length];
            return transform([a[0]+(b[0]-a[0])*j/density,a[1]+(b[1]-a[1])*j/density]);
          }));
          const shift=[...dense.slice(2),...dense.slice(0,2)];
          return reverse?shift.reverse():shift;
        }));
        if (reverse) transformed.reverse();
        const screened=usablePlate(transformed);
        expect(screened.length).toBe(parts);
        expect(Math.abs(multiArea(screened)-area)).toBeLessThan(0.1);
        // Same classification and approximate area after mm-grid clipping,
        // as well as after re-screening copied output.
        const oriented=transformed.map(poly=>poly.map(r=>((mirror<0)!==reverse)?[...r].reverse():r));
        const snapped=pathsToMulti(multiToPaths(oriented),0);
        const onGrid=usablePlate(snapped);
        expect(onGrid.length).toBe(parts);
        expect(Math.abs(multiArea(onGrid)-area)).toBeLessThan(0.15);
        expect(Math.abs(multiArea(usablePlate(structuredClone(screened)))-area)).toBeLessThan(0.1);
      }
    }
  });

  it('tries a transverse cut when the first cap-trimmed top floor is unusable', () => {
    const d = tower(site('condo',rectangle(82,28),20));
    expect(d.feasible).toBe(true);
    expect(d.gfaM2).toBeGreaterThan(18360);
    expect(d.units).toBe(256);
    expect(d.binding?.ruleId).toBe('R3');
  });
});
