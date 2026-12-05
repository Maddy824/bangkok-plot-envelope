import { describe, it, expect, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { computeSite, computeWidthSensitivity } from './index';
import { distToSegment } from './polygon';
import { makeFrame } from './geo';
import { ASSUMPTIONS, RULES } from './rules';
import { buildingTypeOf } from './buildingType';
import type { Design, SiteInput, SiteResult, XY } from './types';
import { createHash } from 'node:crypto';
import { rulesToPrint } from '../ui/report/model';
import { readFileSync } from 'node:fs';
import { EXAMPLE_PLOT } from '../ui/format';
import { deriveSite, roadRows, buildInput } from '../data/derive';
import type { SiteData } from '../data/load';
const frame = makeFrame([100.5708,13.7375]);
const ll = (p: XY[]) => p.map(x=>frame.toLngLat(x));
function plot(w: number,h: number,road: number,type='condo'): SiteInput {
  return {plot:ll([[0,0],[w,0],[w,h],[0,h]]),roads:[{id:'r',name:'Soi',widthM:road,widthSource:'user',centerline:ll([[-200,-road/2],[300,-road/2]])}],buildingType:type,zoneCode:'ย.10-4',options:{disabledRules:[],farBonusPct:0,blankWallEdges:[],stationDistanceM:null},waterways:[]};
}
const run = (p:SiteInput, disabledRules:string[]=[])=>computeSite({...p,options:{...p.options,disabledRules}},false);
function clearance(r: SiteResult, d: Design): number {
  let min=Infinity;
  for(const f of d.floors) for(const [poly] of f.polygons) for(const v of poly) for(let i=0;i<r.plotLocal.length;i++) {
    min=Math.min(min,distToSegment(v,r.plotLocal[i],r.plotLocal[(i+1)%r.plotLocal.length]));
  }
  return min;
}
const best = (r:SiteResult)=>Math.max(0,...r.designs.filter(d=>d.feasible).map(d=>d.gfaM2));
function examplePlot(): SiteInput {
  const load=<T>(name:string):T=>JSON.parse(readFileSync(new URL('../../public/data/'+name+'.geojson',import.meta.url),'utf8'));
  const data:SiteData={roads:load('roads'),zones:load('zones'),stations:load('stations'),waterways:load('waterways'),buildings:load('buildings'),missing:[]};
  const s={plot:EXAMPLE_PLOT,buildingType:'condo',disabledRules:[],widthOverrides:{},farBonusPct:0,unitMix:null};
  const site=deriveSite(s.plot,data);
  return buildInput(s,roadRows(site,{}),site)!;
}
const example=examplePlot();
const fixtures = [plot(30,40,8),plot(65,65,12),plot(40,55,18,'office'),plot(35,48,12,'hotel')];
describe('rule toggles',()=>{
  it('R19 off retains a fitting design',()=>{
    const losses = [];
    for(const w of [18,25,30,40,60]) for(const h of [25,40,60]) for(const road of [6,8,12]) {
      const p=plot(w,h,road), a=run(p), b=run(p,['R19']);
      if(best(b)+1e-6<best(a)) losses.push([w,h,road,best(a),best(b)]);
      if(a.designs[0].feasible && (!b.designs[0].feasible || b.designs[0].gfaM2+1e-6<a.designs[0].gfaM2)) losses.push([w,h,road,'scheme A',a.designs[0].gfaM2,b.designs[0].gfaM2]);
    }
    expect(losses).toEqual([]);
  });
  it('R20 off discloses extra-large status and checks the high-rise rules on A',()=>{
    // Original failing reproduction: show the oversized A attempt rather
    // than silently replacing it, and keep the smaller fitting candidate.
    const p=plot(65,65,12);
    const result=run(p,['R20']);
    const a=result.designs[0];
    expect(a.gfaM2).toBeGreaterThan(10000);
    expect(a.checks.find(c=>c.ruleId==='R23')?.status).toBe('fail');
    expect(a.checks.find(c=>c.ruleId==='R25')?.status).toBe('fail');
    expect(a.checks.find(c=>c.ruleId==='R24')).toBeDefined();
    expect(a.checks.find(c=>c.ruleId==='R20')?.actual).toMatch(/not checked.*at or above 10,000/i);
    expect(a.feasible).toBe(false);
    expect(best(result)).toBeGreaterThanOrEqual(best(run(p)));
  });
  it('retains a fitting tower separately from a newly oversized rejected B',()=>{
    const p=plot(30,120,12);
    const base=run(p), off=run(p,['R13']);
    expect(best(off)).toBeGreaterThanOrEqual(best(base));
    expect(off.designs[1].gfaM2).toBeGreaterThan(30000);
    expect(off.designs[1].feasible).toBe(false);
    expect(off.designs.find(d=>d.id==='C'&&d.feasible)?.name).toBe('Retained tower on podium');
  });
  it('R25 fails measured clearance breaches even with R23 off',()=>{
    const p=plot(30,40,12);
    const r=run(p,['R23']);
    const b=r.designs.find(d=>d.id==='B')!;
    expect(b.isHighRise).toBe(true);
    expect(clearance(r,b)).toBeLessThan(6);
    expect(b.checks.find(c=>c.ruleId==='R25')?.status).toBe('fail');
    expect(b.feasible).toBe(false);
    expect(run(p,['R23','R25']).designs.find(d=>d.id==='B')?.feasible).toBe(true);
  });
  it('R25 independently passes retained geometry that clears the lane with R23 off',()=>{
    const p=plot(30,120,12);
    p.roads.push({id:'cross',name:'Cross road',widthM:12,widthSource:'user',centerline:ll([[300,-6],[300,-100]])});
    const r=run(p,['R23']);
    const c=r.designs.find(d=>d.feasible && d.isHighRise)!;
    expect(c).toBeDefined();
    expect(clearance(r,c)).toBeGreaterThanOrEqual(5.999);
    expect(c.checks.find(x=>x.ruleId==='R25')?.status).toBe('pass');
    expect(c.checks.find(x=>x.ruleId==='R23')?.notChecked).toBe(true);
  });
  it('width sensitivity counts a retained confirmed tower even when B fails',()=>{
    const p=plot(30,120,12);
    p.roads.push({id:'cross',name:'Cross road',widthM:12,widthSource:'user',centerline:ll([[300,-6],[300,-100]])});
    p.options.disabledRules=['R13'];
    const r=computeSite(p,false);
    const c=r.designs.find(d=>d.id==='C')!;
    expect(c).toMatchObject({feasible:true,isHighRise:true});
    expect(c.gfaM2).toBeCloseTo(28800,0);
    for(const id of ['R23','R24','R25']) expect(c.checks.find(x=>x.ruleId===id)?.status).toBe('pass');
    const current=computeWidthSensitivity(p,'r').samples.find(s=>s.widthM===12)!;
    expect(current.towerAllowed).toBe(true);
    expect(current.highriseGfaM2).toBe(c.gfaM2);
  });
  it('R22 has its own measured check when R21 is off, including partial frontage',()=>{
    for(const partial of [false,true]) {
      const p=plot(30,40,12);
      if(partial) p.roads[0].centerline=ll([[-200,-6],[15,-6]]);
      p.options.blankWallEdges=[partial?0:2];
      const a=run(p,['R21']).designs[0];
      expect(a.feasible).toBe(true);
      expect(a.checks.find(c=>c.ruleId==='R22')?.status).toBe('pass');
      expect(a.checks.find(c=>c.ruleId==='R21')?.notChecked).toBe(true);
      const both=run(p,['R14']).designs[0];
      for(const id of ['R21','R22']) expect(both.checks.find(c=>c.ruleId===id)?.status).toBe('pass');
      const openings=run(p,['R22']).designs[0];
      expect(openings.checks.find(c=>c.ruleId==='R21')?.status).toBe('pass');
    }
  });
  it('discloses the modelling limit with both FAR caps off',()=>{
    const t=run(plot(65,65,12),['R3','R26']).totals!;
    expect(t.bindingNote).toMatch(/R3 and R26.*off.*search limit/i);
  });
  const connected = plot(48,60,18);
  connected.roads.push({id:'cross',name:'Cross road',widthM:18,widthSource:'user',centerline:ll([[-100,-80],[-100,80]])});
  connected.options.farBonusPct=20;
  const corner = plot(36,45,12);
  corner.roads.push({id:'west',name:'West road',widthM:8,widthSource:'user',centerline:ll([[-4,-100],[-4,100]])});
  corner.options.blankWallEdges=[2];
  corner.waterways=[{id:'canal',name:'Canal',kind:'canal',line:ll([[42,-20],[42,100]]),widthM:4,widthSource:'default'}];
  const irregular = plot(40,60,10);
  irregular.plot=ll([[0,0],[40,0],[40,24],[25,24],[25,60],[0,60]]);
  const rules=Object.keys(RULES);
  for (const [label,p] of [...fixtures.map((p,i)=>[`rectangle ${i+1} (${p.buildingType})`,p] as const),['connected wide road',connected] as const,['corner / blank wall / canal',corner] as const,['L-shaped plot',irregular] as const,['mapped example',example] as const]) {
    it(`every individual toggle and pair: ${label}`,()=>{
      const base=run(p);
      const singles=new Map<string,SiteResult>();
      const losses:string[]=[];
      // R10 grants a bonus; R18 permits a wider road to govern. Turning
      // allowances off is not a relaxation, but still must be disclosed.
      const allowance=(id:string,prior:SiteResult)=> (id==='R10' && p.options.farBonusPct>0)
        || (id==='R18' && prior.rules.find(r=>r.id==='R18')?.value.startsWith('Wider road'));
      const verify=(r:SiteResult,off:string[])=>{
        expect(r.ok,off.join('+')).toBe(true);
        expect(r.issues.some(i=>i.code==='internal'),off.join('+')).toBe(false);
        // Check enabled measured constraints against the returned geometry and
        // totals, even when a different constraint caused the scheme to fail.
        const t=r.totals!, def=buildingTypeOf(p.buildingType)!;
        const widest=Math.max(0,...r.edges.flatMap(e=>(e.frontageSpans??[]).map(s=>s.widthM)));
        for(const d of r.designs.filter(d=>d.floors.length)) {
          const mustFail=(id:string,breach:boolean)=>{
            if(breach && !off.includes(id)) expect(d.checks.some(c=>c.ruleId===id && c.status==='fail'),`${off.join('+')}: ${d.id} ${id}`).toBe(true);
          };
          expect(d.feasible).toBe(!d.checks.some(c=>c.status==='fail'));
          mustFail('R3',d.farAreaM2>t.gfaCapM2+1e-6);
          mustFail('R5',d.openLandM2<t.osrPct/100*d.gfaM2-1e-6);
          mustFail(def.openSpaceRuleId,d.openLandM2<t.openSpacePctOfPlot/100*t.plotAreaM2-1e-6);
          mustFail(def.parking.ruleId,d.parkingProvided<d.parkingRequired);
          if(!off.includes('R17') && (d.heights!.heightPlaneMarginM ?? 0) < -ASSUMPTIONS.heightPlaneToleranceM) {
            expect(d.checks.some(c=>['R17','R18'].includes(c.ruleId)&&c.status==='fail')).toBe(true);
          }
          if(d.isHighRise || d.id==='B') {
            mustFail('R26',d.gfaM2/t.plotAreaM2>RULES.R26.params.far+1e-9);
            mustFail('R24',widest<(d.gfaM2>RULES.R24.params.largeGfaM2?RULES.R24.params.roadMinLargeM:RULES.R24.params.roadMinM));
            if(off.includes('R23')) mustFail('R25',clearance(r,d)<RULES.R25.params.laneM-0.001);
            else mustFail('R25',d.checks.some(c=>c.ruleId==='R23'&&c.status==='fail'));
          }
        }
        for(const id of off) {
          expect(r.rules.find(x=>x.id===id),off.join('+')).toMatchObject({enabled:false,value:expect.stringMatching(/not checked/i)});
          expect(rulesToPrint(r,false).find(x=>x.id===id),off.join('+')).toMatchObject({enabled:false,value:expect.stringMatching(/not checked/i)});
          for(const d of r.designs) {
            const checks=d.checks.filter(c=>c.ruleId===id);
            expect(checks,off.join('+')).toHaveLength(1);
            expect(checks[0]).toMatchObject({notChecked:true,actual:expect.stringMatching(/not checked/i)});
          }
        }
      };
      for(const id of rules) {
        const r=run(p,[id]); singles.set(id,r); verify(r,[id]);
        if(!allowance(id,base)&&best(r)+1e-6<best(base)) losses.push(`${id}: ${best(base)} → ${best(r)}`);
      }
      for(let i=0;i<rules.length;i++) for(let j=i+1;j<rules.length;j++) {
        const a=rules[i],b=rules[j],r=run(p,[a,b]);
        verify(r,[a,b]);
        for(const [removed,prior] of [[a,b],[b,a]]) {
          if(!allowance(removed,singles.get(prior)!)&&best(r)+1e-6<best(singles.get(prior)!)) losses.push(`${prior} + ${removed}: ${best(singles.get(prior)!)} → ${best(r)}`);
        }
      }
      expect(losses).toEqual([]);
    },120000);
  }
  it('renders every disabled rule explicitly in the scheme checklist and report',async()=>{
    const result=run(plot(30,40,12),rules);
    const d=result.designs.find(d=>d.feasible)!;
    expect(d).toBeDefined();
    vi.stubGlobal('window',{location:{search:''}});
    try {
      const { SchemeDetail }=await import('../ui/sections');
      const { Scheme }=await import('../ui/report/Report');
      const screen=renderToStaticMarkup(createElement(SchemeDetail,{d,plotArea:result.totals!.plotAreaM2}));
      const report=renderToStaticMarkup(createElement(Scheme,{d,area:result.totals!.plotAreaM2,farCap:result.totals!.farCap,shown:true}));
      for(const id of rules) {
        expect(screen.match(new RegExp(`<li[^>]*data-rule-id="${id}"[^>]*>[\\s\\S]*?</li>`))?.[0]).toContain("Not checked (switched off)");
        expect(report.match(new RegExp(`<${id==='R27'?'p':'span'}[^>]*data-rule-id="${id}"[^>]*>[\\s\\S]*?</${id==='R27'?'p':'span'}>`))?.[0]).toContain("Not checked (switched off)");
      }
      expect(report).toContain('height plane not checked');
      expect(report).not.toContain('tested against the height plane');
    } finally { vi.unstubAllGlobals(); }
  },30000);
  it('keeps disabled rules disclosed even when the study is refused',()=>{
    const result=run({...plot(30,40,12),zoneCode:'not mapped'},['R19','R20']);
    expect(result.ok).toBe(false);
    expect(rulesToPrint(result,false).map(r=>r.id)).toEqual(['R19','R20']);
    expect(result.rules.every(r=>!r.enabled && /not checked/i.test(r.value))).toBe(true);
  });
  it('preserves complete all-on baseline results apart from parking advice and envelope provenance',()=>{
    // Hashes from the original all-on runs, removing only the separately
    // tested parking sensitivity assumption and the new envelope provenance field.
    const hash=(r:SiteResult)=>createHash('sha256').update(JSON.stringify({
      ...r,designs:r.designs.map(({envelopeRegime,...d})=>d),assumptions:r.assumptions?.filter(a=>a.id!=='parking-in-gfa'),
    })).digest('hex');
    expect(hash(computeSite(example))).toBe('e61fec7b0cbd849cca12a6bde4c4b8239d216ada57f08a8de324be35c6b66c1e');
    expect(fixtures.map(p=>hash(run(p)))).toEqual([
      '42810646ce8676d8e61e32fc43d04a547f8cd457dfe43500a625dddc4c782585',
      'a13739fa04a7cc1c33ed452ca9c6eb2c8a010603e43d982f221e5243544d201d',
      'f94207fd97614131fb2830cb1812a617d657fcfd740def9125c290c7d4fad904',
      '06faffae1b2180c7622efa95c0edbdb3167cc577c8fe5c077799d54ee9374566',
    ]);
  });
});
