import { describe, expect, it, vi } from 'vitest';
import { intersect, multiArea, multiToPaths, toPath } from '../engine/clip';
import { makeFrame } from '../engine/geo';
import { computeSite, type Design, type Envelope, type Floor, type FloorUse, type Ring, type RoadInput } from '../engine';
import type { RoadFC, SiteData, WaterwayFC } from '../data/load';
import { readFileSync } from 'node:fs';
import { deriveSite, buildInput, roadRows } from '../data/derive';
import { nearWaterways } from '../data/site';
import { distToRing } from '../engine/polygon';
import { buildLayers } from './layers';
import { envelopeHeight } from './plotFraming';
import { EXAMPLE_PLOT } from './format';
import { buildSchemeDetail, DETAIL_LIMITS, type DetailLine, type DetailSolid } from './schemeDetail';
import * as schemeDetail from './schemeDetail';

const origin: [number, number] = [100.57, 13.73];
const rect = (x: number, y: number, w: number, h: number): Ring => [[x,y],[x+w,y],[x+w,y+h],[x,y+h]];
const plot = rect(-15,-15,60,60);
const floor = (index: number, use: FloorUse, polygons: Ring[][] = [[rect(0,0,24,20)]]): Floor =>
  ({ index, use, polygons, zBottom: index*4, zTop: (index+1)*4, areaM2: multiArea(polygons) });
const design = (floors: Floor[]): Design => ({
  id: 'A', name: '', summary: '', floors, gfaM2: 0, far: 0, farAreaM2: 0,
  footprintM2: 0, openLandM2: 0, roofDeckM: floors.length*4, heightM: floors.length*4+1.5,
  isHighRise: false, units: 0, parkingRequired: 0, parkingProvided: 0, checks: [], feasible: true,
});
const build = (floors: Floor[], land = plot, roads: RoadInput[] = [], mapped?: RoadFC | null) =>
  buildSchemeDetail(design(floors), land, origin, roads, mapped);

describe('illustrative scheme geometry', () => {
  it('keeps source polygons, floor extents and use, with distinct material bands and a bounded parapet', () => {
    const d = design([floor(0,'lobby'), floor(1,'parking'), floor(2,'residential'), floor(3,'office')]);
    const before = structuredClone(d);
    const result = buildSchemeDetail(d, plot, origin, []);
    expect(d).toEqual(before);
    expect(result.solids.filter(s => ['glazing','parking','ground'].includes(s.finish)).map(s => [s.use,s.finish])).toEqual([
      ['lobby','ground'], ['parking','parking'], ['residential','glazing'], ['office','glazing'],
    ]);
    const bands = result.solids.filter(s => ['slab','slab-edge','roof','glazing','parking','ground'].includes(s.finish));
    expect(bands).toHaveLength(15);
    expect(bands.filter(s => s.finish === 'slab-edge')).toHaveLength(3);
    for (const f of d.floors) {
      const sections = bands.filter(s => s.use === f.use);
      expect(sections[0].polygon[0][0][2]).toBeCloseTo(f.zBottom + (f.index === 0 ? .02 : 0));
      expect(sections.at(-1)!.polygon[0][0][2]+sections.at(-1)!.height).toBeCloseTo(f.zTop);
      expect(sections.every(s => s.polygon[0].map(([x,y]) => [x,y]).toString() === f.polygons[0][0].toString())).toBe(true);
    }
    expect(result.lines.some(l => l.use === 'parking' && l.kind === 'louvre')).toBe(true);
    expect(result.solids.find(s => s.finish === 'roof')?.height).toBeGreaterThan(0);
    const parapet = result.solids.find(s => s.finish === 'parapet')!;
    expect(parapet.polygon[0][0][2] + parapet.height).toBeCloseTo(d.heightM);
    expect(parapet.polygon.length).toBeGreaterThan(1);
    expect(multiArea([parapet.polygon.map(r => r.map(([x,y]) => [x,y]))])).toBeLessThan(50);
  });

  it('does not extend a roof rim into a narrower tier above the deck', () => {
    const d = design([floor(0,'lobby'), floor(1,'residential')]);
    const envelope: Envelope = {
      regime:'lowrise', maxHeightM:23, empty:false, emptyReason:null, faces:[], volumeM3:0,
      tiers: [
        { zFrom:0, zTo:8, polygons:[[rect(0,0,24,20)]] },
        { zFrom:8, zTo:23, polygons:[[rect(4,4,16,12)]] },
      ],
    };
    const detail = buildSchemeDetail(d, plot, origin, [], undefined, undefined, envelope);
    expect(detail.solids.some(s => s.finish === 'parapet')).toBe(false);
    expect(d.heightM).toBe(9.5);
  });

  it('follows every courtyard, concave edge and disconnected part without bridging holes', () => {
    const outer: Ring = [[0,0],[24,0],[24,10],[18,10],[18,24],[0,24]];
    const hole = rect(5,5,9,10).reverse();
    const part = rect(30,0,10,12);
    const polys = [[outer,hole],[part]];
    const result = build([floor(0,'lobby',polys),floor(1,'residential',polys)]);
    const glazing = result.solids.filter(s => s.finish === 'glazing');
    expect(glazing.map(s => s.polygon.length)).toEqual([2,1]);
    const vertical = result.lines.filter(l => l.use === 'residential' && l.kind === 'divider');
    // Hole's left wall faces into the courtyard, so the small line offset points east.
    expect(vertical.some(l => l.path.every(p => p[0] > 5 && p[0] < 5.03 && p[1] > 5 && p[1] < 15))).toBe(true);
    expect(vertical.some(l => l.path.every(p => p[0] > 39 && p[0] < 40.03))).toBe(true);
    expect(result.solids.filter(s => s.finish === 'parapet')).toHaveLength(3);
    expect(vertical.every(l => l.path[0][0] === l.path[1][0] && l.path[0][1] === l.path[1][1])).toBe(true);
  });

  it('spaces vertical dividers evenly on long edges and omits short ones', () => {
    const result = build([floor(0,'lobby'), floor(1,'residential',[[rect(0,0,14,2)]])]);
    const lines = result.lines.filter(l => l.use === 'residential');
    expect(lines).toHaveLength(8);
    const south = lines.filter(l => l.path[0][1] < 0).map(l => l.path[0][0]);
    expect(south).toEqual([2.8,5.6,8.4,11.2].map(x => expect.closeTo(x, 6)));
    expect(lines.every(l => l.path[0][0] > 0 && l.path[0][0] < 14)).toBe(true);
  });

  it('plants deterministically with full canopy clearance from all floors, plot edge and mapped roads', () => {
    const frame = makeFrame(origin);
    const land = rect(0,0,36,36);
    const lower = floor(0,'lobby',[[rect(10,10,16,16)]]);
    const upper = floor(1,'residential',[[rect(10,4,16,22)]]);
    const road: RoadInput = { id: 'r', name: '', centerline: [[0,0],[0,36]].map(p => frame.toLngLat(p as [number,number])), widthM: 4, widthSource: 'user' };
    // A wider mapped road and a second mapped road absent from the study candidate list.
    const mapped: RoadFC = { type:'FeatureCollection', features: [
      { type:'Feature', properties:{ id:'r',name:'',cls:'service',width:8,wsrc:'class-default' }, geometry:{ type:'LineString',coordinates: road.centerline } },
      { type:'Feature', properties:{ id:'other',name:'',cls:'service',width:6,wsrc:'class-default' }, geometry:{ type:'LineString',coordinates: [[0,33],[36,33]].map(p=>frame.toLngLat(p as [number,number])) } },
    ] };
    const a = build([lower,upper],land,[road],mapped);
    expect(a).toEqual(build([lower,upper],land,[road],mapped));
    expect(a.trees.length).toBeGreaterThan(0);
    expect(a.trees.length).toBeLessThanOrEqual(DETAIL_LIMITS.trees);
    for (const [x,y] of a.trees) {
      expect(x).toBeGreaterThanOrEqual(6.2);
      expect(x).toBeLessThanOrEqual(33.9);
      expect(y).toBeGreaterThanOrEqual(2.1);
      expect(y).toBeLessThanOrEqual(27.8);
      expect(x < 7.9 || x > 28.1 || y < 1.9 || y > 28.1).toBe(true);
    }
    expect(multiArea(a.ground)).toBeLessThan(36*36 - 16*22);
    expect(build([lower],land,[],null).trees).toEqual([]);
    expect(build([floor(0,'lobby',[[rect(0,0,35,36)]])],land).trees).toEqual([]);
  });

  it('varies the rounded crowns and centres deterministically within the original clearance disks', () => {
    const land = rect(0,0,60,60);
    const d = build([floor(0,'lobby',[[rect(22,22,16,16)]])],land);
    expect(d.trees.length).toBeGreaterThan(3);
    const crowns = d.solids.filter(s => s.finish === 'canopy');
    // Six bounded sections of every crown, each circular ring sharing its tree centre.
    expect(crowns).toHaveLength(d.trees.length*6);
    const sizes: number[] = [], heights: number[] = [], tones: number[] = [];
    d.trees.forEach(([x,y], i) => {
      const slices = crowns.slice(i*6,(i+1)*6);
      const all = slices.flatMap(s => s.polygon[0]);
      const radius = Math.max(...all.map(([a,b]) => Math.hypot(a-x,b-y)));
      sizes.push(radius);
      heights.push(slices.at(-1)!.polygon[0][0][2]+slices.at(-1)!.height);
      tones.push(slices[2].tone!);
      expect(radius).toBeLessThanOrEqual(1.8+1e-9);
      expect(heights.at(-1)).toBeLessThanOrEqual(4.2+1e-9);
      expect(slices.every(s => s.polygon[0].length === 16)).toBe(true);
      for (const p of d.trees.slice(i+1)) expect(Math.hypot(p[0]-x,p[1]-y)).toBeGreaterThan(3.6);
      for (const [a,b] of all) {
        expect(a).toBeGreaterThan(0); expect(a).toBeLessThan(60);
        expect(b).toBeGreaterThan(0); expect(b).toBeLessThan(60);
        expect(a < 22 || a > 38 || b < 22 || b > 38).toBe(true);
      }
    });
    expect(new Set(sizes.map(r => r.toFixed(2))).size).toBeGreaterThan(3);
    expect(new Set(heights.map(h => h.toFixed(2))).size).toBeGreaterThan(3);
    expect(new Set(tones.map(t => t.toFixed(2))).size).toBeGreaterThan(3);
    expect(d.trees.some(([x,y]) => Math.abs((x-3.25)/6.5-Math.round((x-3.25)/6.5)) > .01 &&
      Math.abs((y-3.25)/6.5-Math.round((y-3.25)/6.5)) > .01)).toBe(true);
  });

  it('bounds fine geometry for tall, huge and heavily segmented schemes', () => {
    const tall = build(Array.from({length:70},(_,i)=>floor(i,'residential')));
    expect(tall.degraded).toBe(true);
    expect(tall.lines).toEqual([]);
    expect(tall.trees).toEqual([]);
    expect(tall.solids).toHaveLength(211);
    const huge = build([floor(0,'lobby',[[rect(0,0,200,200)]])],rect(-10,-10,220,220));
    expect(huge.degraded).toBe(true);
    expect(huge.lines).toEqual([]);
    const complex: Ring = Array.from({length:100},(_,i)=>[10*Math.cos(i*Math.PI/50),10*Math.sin(i*Math.PI/50)]);
    const over = build(Array.from({length:30},(_,i)=>floor(i,'office',[[complex]])));
    expect(over.degraded).toBe(true);
    expect(over.solids).toEqual([]);
  });
});

describe('detailed rendering of computed schemes', () => {
  it.each(['line', 'polygon'] as const)('excludes canal %s water from ground and all planting', kind => {
    const frame = makeFrame(origin);
    const ll = (ring: Ring) => ring.map(frame.toLngLat);
    const water = rect(-100,-100,300,107);
    const geometry = kind === 'line'
      ? { type: 'LineString' as const, coordinates: ll([[-100,2],[200,2]]) }
      : { type: 'Polygon' as const, coordinates: [ll(water)] };
    const mappedWaterways: WaterwayFC = { type: 'FeatureCollection', features: [{
      type: 'Feature', properties: { id: 'canal', name: 'Canal', kind: 'canal', width: 10, wsrc: 'osm' }, geometry,
    }] };
    const localWater = kind === 'line' ? rect(-100,-3,300,10) : water;
    const land = ll(rect(0,0,50,50));
    const roads: RoadInput[] = [{ id:'r', name:'Road', centerline:ll([[56,-100],[56,200]]), widthM:12, widthSource:'user' }];
    const result = computeSite({
      plot: land, roads, buildingType:'condo', zoneCode:'ย.10-4',
      waterways: nearWaterways(land, mappedWaterways).inputs,
      options: { disabledRules: [], farBonusPct: 0, blankWallEdges: [], stationDistanceM: null },
    }, false);
    const d = result.designs[0];
    expect(d.feasible).toBe(true);
    expect(result.issues.some(i => i.code === 'plot-in-water')).toBe(true);
    const state = { result, regime: 'lowrise' as const, design: 'A' as const, hoverRule: null, showMassing: true, detailed: true, roads, mappedRoads: { type:'FeatureCollection' as const, features: [] }, mappedWaterways, onHoverRule: () => {} };
    const layers = buildLayers(state);
    const ground = layers.find(l => l.id === 'scheme-ground')!.props.data as Ring[][];
    const solids = layers.find(l => l.id === 'scheme-detail-solids')!.props.data as DetailSolid[];
    const resultFrame = makeFrame(result.origin);
    const mask = [toPath(ll(localWater).map(resultFrame.toLocal))];
    expect(multiArea(ground)).toBeGreaterThan(0);
    expect(intersect(multiToPaths(ground), mask)).toEqual([]);
    const trees = solids.filter(s => s.finish === 'canopy' || s.finish === 'trunk');
    expect(trees.length).toBeGreaterThan(0);
    for (const s of trees) expect(intersect(multiToPaths([s.polygon.map(r => r.map(([x,y]) => [x,y]))]), mask)).toEqual([]);
    // Missing mapped water must not be treated as confirmed dry land.
    const withoutWater = buildLayers({ ...state, mappedWaterways: null });
    expect(withoutWater.some(l => l.id === 'scheme-ground')).toBe(false);
    expect((withoutWater.find(l => l.id === 'scheme-detail-solids')!.props.data as DetailSolid[]).some(s => s.finish === 'trunk' || s.finish === 'canopy')).toBe(false);
  });

  const load = (name: string) => JSON.parse(readFileSync(new URL('../../public/data/' + name + '.geojson', import.meta.url), 'utf8'));
  const data: SiteData = { roads: load('roads'), zones: load('zones'), stations: load('stations'), waterways: load('waterways'), buildings: null, missing: [] };
  const site = deriveSite(EXAMPLE_PLOT, data);
  const input = buildInput({ plot: EXAMPLE_PLOT, buildingType:'condo', disabledRules:[], farBonusPct:0, unitMix:null, widthOverrides:{} }, roadRows(site, {}), site)!;
  const result = computeSite(input, false);
  const before = structuredClone(result);
  const d = result.designs[0];
  const layers = buildLayers({ result, regime:'lowrise', design:'A', hoverRule:null, showMassing:true, detailed:true, roads:input.roads, mappedRoads:data.roads, mappedWaterways:data.waterways, onHoverRule:() => {} });
  const solids = layers.find(l => l.id === 'scheme-detail-solids')!.props.data as DetailSolid[];
  const lines = layers.find(l => l.id === 'scheme-detail-lines')!.props.data as DetailLine[];

  it('submits plain massing without ever constructing illustrative geometry', () => {
    const spy = vi.spyOn(schemeDetail, 'buildSchemeDetail');
    const state = { result: structuredClone(result), regime:'lowrise' as const, design:'A' as const, hoverRule:null, showMassing:true, detailed:false, roads:input.roads, mappedRoads:data.roads, mappedWaterways:data.waterways, onHoverRule:() => {} };
    try {
      const plain = buildLayers(state).map(l => l.id);
      expect(plain).toContain('massing');
      expect(plain.filter(id => id.startsWith('scheme-'))).toEqual([]);
      expect(spy).not.toHaveBeenCalled();
      expect(buildLayers({ ...state, detailed:true }).map(l => l.id)).toContain('scheme-detail-solids');
      expect(spy).toHaveBeenCalledOnce();
    } finally { spy.mockRestore(); }
  });

  it('fits the selected actual volume instead of the taller hidden comparison', () => {
    expect(envelopeHeight(result,'lowrise','A')).toBeCloseTo(24, 3);
    expect(envelopeHeight(result,'highrise','A')).toBeGreaterThan(100);
    expect(envelopeHeight(result,'lowrise')).toBeLessThan(24);
    expect(envelopeHeight(null,'lowrise')).toBe(0);
  });

  it('keeps quiet gold detail and strong rule highlights, reusing scheme geometry', () => {
    const state = { result, regime:'lowrise' as const, design:'A' as const, hoverRule:null, showMassing:true, detailed:true, roads:input.roads, mappedRoads:data.roads, mappedWaterways:data.waterways, onHoverRule:() => {} };
    const face = result.envelopes!.lowrise.faces.find(f => f.ruleId)!;
    const quiet = buildLayers(state);
    const plain = buildLayers({...state, detailed:false});
    const hover = buildLayers({...state, hoverRule:face.ruleId});
    const layerData = (ls: ReturnType<typeof buildLayers>, id: string) => ls.find(l=>l.id===id)!.props.data;
    const colour = (ls: ReturnType<typeof buildLayers>, id: string, accessor: string) => {
      const get = (ls.find(l => l.id===id)!.props as unknown as Record<string, unknown>)[accessor] as (f: typeof face) => number[];
      return get(face);
    };
    expect(colour(quiet,'envelope-faces','getFillColor')[3]).toBeLessThan(colour(plain,'envelope-faces','getFillColor')[3]);
    expect(colour(quiet,'envelope-edges','getColor')[3]).toBeLessThan(colour(plain,'envelope-edges','getColor')[3]);
    const background = [238, 241, 240];
    const edge = colour(quiet, 'envelope-edges', 'getColor');
    const composed = background.map((v, i) => v + (edge[i] - v) * edge[3] / 255);
    const luminance = (rgb: number[]) => rgb.map(v => v / 255)
      .map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
      .reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
    expect((luminance(background) + .05) / (luminance(composed) + .05)).toBeGreaterThanOrEqual(3);
    const width = quiet.find(l => l.id === 'envelope-edges')!.props as unknown as { getWidth: (f: typeof face) => number };
    expect(width.getWidth(face)).toBeGreaterThanOrEqual(1);
    expect(colour(hover,'envelope-faces','getFillColor')[3]).toBeGreaterThanOrEqual(100);
    expect(colour(hover,'envelope-edges','getColor')).toEqual([178,16,92,255]);
    expect(layerData(hover,'scheme-detail-solids')).toBe(layerData(quiet,'scheme-detail-solids'));
    expect(layerData(buildLayers(state),'scheme-detail-solids')).toBe(layerData(quiet,'scheme-detail-solids'));
    expect(layerData(buildLayers({...state,detailed:false}),'massing')).toBe(layerData(plain,'massing'));
  });

  it('keeps roof edges below the displayed cap without altering the reported scheme', () => {
    expect(d.feasible).toBe(true);
    expect(d.heightM).toBe(24);
    expect(result.envelopes!.lowrise.maxHeightM).toBe(23);
    expect(Math.max(...solids.map(s => s.polygon[0][0][2]+s.height))).toBeLessThanOrEqual(23);
    expect(result).toEqual(before);
  });

  it('keeps facade line endpoints within the 3 mm construction margin of their floor plate', () => {
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) for (const [x,y,z] of line.path) {
      const f = d.floors.find(f => z > f.zBottom && z < f.zTop)!;
      const distance = Math.min(...f.polygons.flatMap(p => p.map(r => distToRing([x,y], r))));
      expect(distance).toBeLessThanOrEqual(.003 + 1e-9);
    }
  });
});
