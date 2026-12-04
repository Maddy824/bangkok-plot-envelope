import { it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { computeSite, computeWidthSensitivity } from './index';
import { findRoads, findZone, roadNetworkFor } from '../data/site';
import { EXAMPLE_PLOT } from '../ui/format';
import type { RoadFC, ZoneFC } from '../data/load';
import type { SiteInput } from './types';
it('shipped road network establishes the Phrom Chit junction beyond local road rows, and the example numbers reflect the improved search', () => {
  const data = JSON.parse(readFileSync('public/data/roads.geojson','utf8')) as RoadFC;
  const zones = JSON.parse(readFileSync('public/data/zones.geojson','utf8')) as ZoneFC;
  const roads = findRoads(EXAMPLE_PLOT,data);
  const i: SiteInput = { plot: EXAMPLE_PLOT, roads: roads.map(r => ({id:r.id,name:r.name_en||r.name,centerline:r.centerline,widthM:r.width,widthSource:r.wsrc,osmClass:r.cls,registered:r.wsrc==='bma'})),roadNetwork:roadNetworkFor(data,roads),zoneCode:findZone(EXAMPLE_PLOT,zones)?.code??null,buildingType:'condo',options:{disabledRules:[],farBonusPct:0,blankWallEdges:[],stationDistanceM:null} };
  const res = computeSite(i);
  expect(res.designs[0].far).toBeCloseTo(3.90, 2);
  expect(res.designs[1].far).toBeCloseTo(8.00, 2);
  expect(res.designs[1].checks.find(c => c.ruleId === 'R24')?.status).toBe('fail');
  const changed = {...i, roads:i.roads.map((r,k)=>k===0?{...r,widthM:10}:r)};
  const b = computeSite(changed).designs[1];
  expect(b.checks.find(c=>c.ruleId==='R24')).toMatchObject({status:'pass',actual:expect.stringContaining('Soi Sukhumvit 39')});
  const sensitivity = computeWidthSensitivity(i,i.roads[0].id);
  expect(b.checks.find(c=>c.ruleId==='R23')?.status).toBe('warn');
  expect(b.checks.find(c=>c.ruleId==='R25')?.status).toBe('warn');
  expect(sensitivity.samples.find(s=>s.widthM===10)?.towerAllowed).toBe(false); // even a small ROW overlap needs verification
  expect(sensitivity.samples.find(s=>s.widthM===11)?.towerAllowed).toBe(false); // overlapping ROW
});

it('roadRows/buildInput preserve the original registration after a user width edit', async () => {
  const { roadRows, buildInput, EMPTY_SITE } = await import('../data/derive');
  const frame = (await import('./geo')).makeFrame([100.5708, 13.7375]);
  const ll = (pts: [number, number][]) => pts.map(p => frame.toLngLat(p));
  const plot = ll([[0,0],[30,0],[30,40],[0,40]]);
  const frontage = { id:'road',name:'Road',cls:'residential',width:12,wsrc:'bma' as const,distM:6,centerline:ll([[-100,-6],[100,-6]]) };
  const lane = { id:'lane',name:'Lane',cls:'service',width:4,wsrc:'class-default' as const,distM:0,centerline:ll([[-100,20],[100,20]]) };
  const site = { ...EMPTY_SITE, zone:{code:'ย.10-4',zone:'ย.10',colour:'brown'},zoneShares:[{code:'ย.10-4',zone:'ย.10',colour:'brown',sharePct:100}],roads:[frontage,lane] };
  const study = { plot,buildingType:'condo',disabledRules:[],farBonusPct:0,unitMix:null,widthOverrides:{lane:4} };
  const edited = buildInput(study,roadRows(site,study.widthOverrides),site)!;
  expect(edited.roads[1]).toMatchObject({widthM:4,widthSource:'user',registered:false});
  expect(computeSite(edited).issues.some(i=>i.code==='crosses-private-lane')).toBe(true);
  const registered = {...site,roads:[frontage,{...lane,wsrc:'bma' as const}]};
  const editedRegistered = buildInput(study,roadRows(registered,study.widthOverrides),registered)!;
  expect(editedRegistered.roads[1]).toMatchObject({widthM:4,widthSource:'user',registered:true});
  expect(computeSite(editedRegistered).issues.some(i=>i.code==='crosses-road')).toBe(true);
});
