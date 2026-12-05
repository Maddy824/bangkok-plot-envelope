import { describe, expect, it, vi } from 'vitest';
import { computeSite } from './index';
import { makeFrame } from './geo';
import * as massing from './massing';
import type { SiteInput, XY } from './types';

const frame = makeFrame([100.5708,13.7375]);
const site = (type: string, plot: XY[], road: number): SiteInput => ({
  buildingType:type, plot:plot.map(frame.toLngLat),
  roads:[{id:'r',name:'South',centerline:[[-200,-road/2],[300,-road/2]].map(p=>frame.toLngLat(p as XY)),widthM:road,widthSource:'user'}],
  zoneCode:'ย.10-4', waterways:[], options:{disabledRules:[],farBonusPct:0,blankWallEdges:[],stationDistanceM:null},
});
const rectangle = (w:number,h:number): XY[] => [[0,0],[w,0],[w,h],[0,h]];

describe('eleventh review', () => {
  it('rejects unusably narrow plates rather than counting hotel rooms in them', () => {
    const r=computeSite(site('hotel',rectangle(7,600),4),false);
    expect(r.ok).toBe(true);
    expect(r.designs.every(d=>d.floors.length===0 && d.units===0 && !d.feasible)).toBe(true);
    for (const type of ['condo','office']) {
      const narrow=computeSite(site(type,rectangle(7,600),4),false);
      expect(narrow.designs.every(d=>!d.feasible && d.gfaM2===0 && d.units===0)).toBe(true);
    }
    const small=computeSite(site('condo',rectangle(16,16),8),false);
    expect(small.designs.every(d=>d.gfaM2===0 && d.floors.length===0)).toBe(true);
  });
  it('discloses the universal minimum usable plate assumption', () => {
    const r=computeSite(site('office',rectangle(40,50),12),false);
    const a=r.assumptions?.find(a=>a.id==='usable-plate');
    expect(a?.value).toMatch(/12 m.*300 m²/);
    expect(a?.basis).toMatch(/not law/i);
  });
  it('prunes impossible hotel recovery before repeatedly trimming a complex outline', () => {
    const plot: XY[] = [[0,0],[100,0], ...Array.from({length:180},(_,i):XY=>{
      const t=i/179;
      return [100*(1-t), 6+2*Math.sin(Math.PI*t)];
    })];
    const trim=vi.spyOn(massing,'trimToArea');
    try {
      const r=computeSite(site('hotel',plot,8),false);
      expect(r.ok).toBe(true);
      expect(r.designs.every(d=>!d.feasible)).toBe(true);
      expect(trim.mock.calls.length).toBeLessThan(10);
    } finally { trim.mockRestore(); }
  });
});
