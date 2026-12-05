import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { computeSite, BUILDING_TYPES, RULES, type LngLat, type SiteOptions, type SiteInput } from './index';
import { deriveSite, roadRows, buildInput } from '../data/derive';
import type { SiteData } from '../data/load';
import { EXAMPLE_PLOT } from '../ui/format';
import { multiToPaths, toPath, difference, union } from './clip';
import { pathsArea } from './massing';
import { countUnits } from './buildingType';
import { heightPlaneCaption } from '../ui/format';
import { plotSides } from './plotSides';
import { ringArea } from './polygon';
import { makeFrame } from './geo';
import type { Face, Ring } from './types';

const load = (name: string) => JSON.parse(readFileSync(new URL('../../public/data/' + name + '.geojson', import.meta.url), 'utf8'));
const data: SiteData = { roads: load('roads'), zones: load('zones'), stations: load('stations'), waterways: load('waterways'), buildings: null, missing: [] };
function study(plot: LngLat[], buildingType = 'condo', options: Partial<SiteOptions> = {}, frontageOverride?: SiteInput['frontageOverride']) {
  const site = deriveSite(plot, data);
  const input = buildInput({ plot, buildingType, disabledRules: [], farBonusPct: 0, unitMix: null, widthOverrides: {} }, roadRows(site, {}), site)!;
  return computeSite({ ...input, frontageOverride, options: { ...input.options, ...options } }, false);
}
// Stress seeds 20093, 20030 and 31003, with real roads and zones.
const oversized: LngLat[] = [[100.5703236,13.7370913],[100.5710154,13.7370443],[100.5710201,13.7371106],[100.5703283,13.7371576]];
const strip: LngLat[] = [[100.5703236,13.7370913],[100.5706003,13.7370725],[100.5706025,13.7371036],[100.5703258,13.7371224]];
const collinear: LngLat[] = [[100.5706513,13.7370684],[100.571171,13.7370331],[100.5712262,13.7378079],[100.5707064,13.7378432]];

it('does not count a 400 m² unit when no main-use plate can contain it', () => {
  const result = study(oversized, 'condo', { disabledRules: ['R14','R21'], unitMix: [{label:'large',sizeM2:400,sharePct:100}] });
  expect(result.ok).toBe(true);
  const a = result.designs[0];
  expect(a.units).toBe(0);
  expect(a.feasible).toBe(false);
  expect(a.checks.map(c => c.actual).join(' ')).toMatch(/large.*400.*floor/i);
  expect(a.summary).toMatch(/large.*400.*floor/i);
});

const figures = (r: ReturnType<typeof study>) => ({
  ok: r.ok, area: r.totals?.plotAreaM2, volumes: Object.values(r.envelopes ?? {}).map(e => e.volumeM3),
  schemes: r.designs.map(d => [d.id,d.feasible,d.gfaM2,d.far,d.floors.length,d.heightM,d.units,d.parkingRequired,d.parkingProvided,d.openLandM2]),
});
it('oversized entries are removed without redistributing the pooled estimate; fixed-size rooms use the same bound', () => {
  const mix = [{ label:'small',sizeM2:30,sharePct:50 },{ label:'large',sizeM2:400,sharePct:50 }];
  const pooled = countUnits(BUILDING_TYPES.condo, 1600, mix);
  const limited = countUnits(BUILDING_TYPES.condo, 1600, mix, 350);
  expect(limited.byEntry).toEqual([pooled.byEntry[0], {...pooled.byEntry[1],count:0}]);
  expect(limited.total).toBe(pooled.byEntry[0].count);
  expect(countUnits(BUILDING_TYPES.hotel, 600, [], 10).total).toBe(0);
});

it.each([['strip',strip],['subdivision',collinear],['example',EXAMPLE_PLOT]] as const)('equivalent outlines preserve figures (%s)', (_name, plot) => {
  for (const type of Object.keys(BUILDING_TYPES)) {
    const baseline = figures(study(plot,type));
    expect(baseline.ok).toBe(true);
    for (let k = 0; k < plot.length; k++) {
      const rotated = [...plot.slice(k),...plot.slice(0,k)];
      const [a,b] = rotated;
      const mid: LngLat = [(a[0]+b[0])/2,(a[1]+b[1])/2];
      for (const variant of [rotated,[...rotated].reverse(),[...rotated,a],[...rotated,a,a],[a,a,...rotated.slice(1)],[a,mid,...rotated.slice(1)]]) {
        expect(figures(study(variant,type))).toEqual(baseline);
      }
    }
  }
});

it('old side indices still refer to their drawn physical sides after canonical search', () => {
  const base = study(EXAMPLE_PLOT);
  const front = base.edges.find(e => e.roadId)!;
  const line = plotSides(EXAMPLE_PLOT)[front.index].line;
  const plot = [...EXAMPLE_PLOT.slice(1),EXAMPLE_PLOT[0]];
  const moved = plotSides(plot).find(s => JSON.stringify(s.line) === JSON.stringify(line))!;
  const result = study(plot, 'condo', {}, {[moved.index]: null});
  expect(figures(result)).toEqual(figures(base));
  expect(result.issues.find(i => i.code === 'frontage-conflict')?.edgeIndices).toEqual([moved.index]);
  expect(result.edges[moved.index].roadId).toBe(front.roadId);
});

function slice(face: Face, z: number): Ring {
  const out: Ring = [];
  for (let i = 0; i < face.points.length; i++) {
    const a = face.points[i], b = face.points[(i+1)%face.points.length];
    if (a[2]>=z) out.push([a[0],a[1]]);
    if ((a[2]>=z)!==(b[2]>=z)) {
      const t = (z-a[2])/(b[2]-a[2]);
      out.push([a[0]+t*(b[0]-a[0]),a[1]+t*(b[1]-a[1])]);
    }
  }
  return ringArea(out)<0 ? out.reverse() : out;
}
it.each(Object.keys(BUILDING_TYPES))('all rules off: %s floors stay inside their displayed envelope', type => {
  const result = study(EXAMPLE_PLOT,type,{disabledRules:Object.keys(RULES).filter(id=>id!=='R28'&&id!=='R30')});
  expect(result.ok).toBe(true);
  for (const d of result.designs) {
    expect(d.envelopeRegime).toMatch(/^(lowrise|highrise)$/);
    const env = result.envelopes![d.envelopeRegime!];
    for (const floor of d.floors) {
      const allowed=union(env.faces.filter(f=>!f.isBase&&f.kind!=='wall').map(f=>slice(f,floor.zTop-.002)).filter(r=>r.length>=3).map(toPath));
      expect(pathsArea(difference(multiToPaths(floor.polygons),allowed)),`${d.id} floor ${floor.index}`).toBeLessThanOrEqual(Math.max(.15,floor.areaM2*.001));
    }
  }
});

it('no nonfinite results for empty attempts or disabled planes', () => {
  function finite(value: unknown) {
    if (typeof value==='number') expect(Number.isFinite(value)).toBe(true);
    else if (value && typeof value==='object') Object.values(value).forEach(finite);
  }
  for (const result of [study(strip),study(EXAMPLE_PLOT,'condo',{disabledRules:['R17']})]) {
    finite(result);
    for (const d of result.designs) if (!d.floors.length || !d.checks.some(c=>!c.notChecked && ['R17','R18'].includes(c.ruleId))) {
      expect(d.heights?.heightPlaneMarginM).toBeNull();
      expect(heightPlaneCaption(d)).toBe('height plane not checked');
    }
  }
});

const reviewFrame = makeFrame([100.57,13.737]);
const reviewLL = (points: Ring) => points.map(reviewFrame.toLngLat);
const reviewInput = (points: Ring, width = 10): SiteInput => ({
  plot: reviewLL(points), roads: [{ id: 'r', name: 'South road', widthM: width, widthSource: 'user', centerline: reviewLL([[-100,-width/2],[200,-width/2]]) }],
  buildingType: 'condo', zoneCode: 'ย.10-4', options: { disabledRules: [], farBonusPct: 0, blankWallEdges: [], stationDistanceM: null },
});

it('refuses unsupported zone coverage on the original chamfered land in either winding', () => {
  const input = reviewInput([[0,0],[15,0],[15,40],[.4,40],[0,39.8]]);
  const zone = (code: string, left: number, right: number) => ({
    type: 'Feature' as const, properties: { code, zone: code, colour: '#fff' },
    geometry: { type: 'Polygon' as const, coordinates: [reviewLL([[left,-10],[right,-10],[right,50],[left,50],[left,-10]])] },
  });
  const siteData: SiteData = { ...data, buildings: null, stations: null, waterways: null,
    zones: { type: 'FeatureCollection', features: [zone('ย.10-4',.25,30),zone('other',-10,.25)] },
    roads: { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {id:'r',name:'South road',width:10,wsrc:'bma',cls:'primary'}, geometry:{type:'LineString',coordinates:input.roads[0].centerline} }] },
  };
  for (const plot of [input.plot, [...input.plot].reverse()]) {
    const site = deriveSite(plot, siteData);
    expect(site.zoneShares.find(z => z.code === 'other')!.sharePct).toBeGreaterThan(1);
    const result = computeSite(buildInput({plot,buildingType:'condo',disabledRules:[],farBonusPct:0,unitMix:null,widthOverrides:{}},roadRows(site,{}),site)!,false);
    expect(result.ok).toBe(false);
    expect(result.issues.some(i => i.code === 'straddles-zones')).toBe(true);
  }
});

it('preserves all real corners and the area of a stepped plot', () => {
  const input = reviewInput([[1,0],[40,0],[40,100],[.5000013,100],[.5000013,99],[0,99]]);
  expect(plotSides(input.plot)).toHaveLength(6);
  const result = computeSite(input,false);
  expect(result.ok).toBe(true);
  expect(result.plotLocal).toHaveLength(6);
  expect(result.totals!.plotAreaM2).toBeCloseTo(3950, 1);
});

it.each(Object.keys(BUILDING_TYPES))('chamfered outlines keep their real corner and figures on reversal (%s)', buildingType => {
  const input = {...reviewInput([[0,0],[40,0],[40,40],[.4,40],[0,39.8]]),buildingType};
  const forward = computeSite(input,false);
  const reverse = computeSite({...input,plot:[...input.plot].reverse()},false);
  expect(forward.ok).toBe(true);
  expect(figures(reverse)).toEqual(figures(forward));
  expect(forward.plotLocal).toHaveLength(5);
  expect(forward.totals!.plotAreaM2).toBeCloseTo(1599.96, 1);
});

it('names a blank wall using the user-facing side index', () => {
  const input = reviewInput([[40,0],[40,40],[0,40],[0,0]]);
  const result = computeSite({...input,options:{...input.options,blankWallEdges:[0]}},false);
  expect(result.edges[0].setbacksM!.lowrise[0]).toBeLessThan(result.edges[1].setbacksM!.lowrise[0]);
  expect(result.assumptions!.find(a => a.id === 'walls-with-openings')!.value).toContain('edge(s) 1;');
});
