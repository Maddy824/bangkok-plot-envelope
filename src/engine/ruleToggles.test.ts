import { describe, it, expect, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { computeSite } from './index';
import { makeFrame } from './geo';
import { RULES } from './rules';
import type { SiteInput, SiteResult, XY } from './types';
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
  it('preserves complete all-on baseline results',()=>{
    expect(createHash('sha256').update(JSON.stringify(computeSite(example))).digest('hex')).toBe('768831926d48283cda20bd11e6d474f07c98cb39ea5fa542e7c5aa2b1a355a58');
    expect(fixtures.map(p=>createHash('sha256').update(JSON.stringify(run(p))).digest('hex'))).toEqual([
      'e74c3f711175e64d5346178756449b838caf28742c5554335808147ca53ab2f3',
      '25905eff042d4d1db90fb993b0626117cb683e64275b0129e36cfe3da7889125',
      '3e3d057ce4c79d30acc5230d547647f033a8247768fb904d6083e2857beba79e',
      '6acd7a5af09370543efb4fe4c23650ba4a5fb2b3883d54e4f3a68a174ab50f13',
    ]);
  });
});
