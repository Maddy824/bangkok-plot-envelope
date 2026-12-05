import { schemeEnvelope } from '../engine/designStatus';
import { selectableConcept } from './schemeOptions';
// deck.gl layers for the plot, the allowed envelope and the selected design.
// All engine geometry is in metres around result.origin (METER_OFFSETS).
import { AmbientLight, DirectionalLight, LightingEffect, COORDINATE_SYSTEM, type Layer } from '@deck.gl/core';
import { PathLayer, SolidPolygonLayer } from '@deck.gl/layers';
import type { Design, Envelope, Face, FloorUse, Ring, RoadInput, SiteResult } from '../engine';
import type { DesignId, Regime } from '../store';
import type { RoadFC, WaterwayFC } from '../data/load';
import { FRONTAGE_STRIP_LINE, SHADOW_NEIGHBOUR, SHADOW_SCHEME } from './sun/palette';

type RGBA = [number, number, number, number];

import { dividerColour, finishColour, GROUND_COLOUR, USE_COLOURS } from './mapPalette';
import { buildSchemeDetail, type DetailLine, type DetailSolid, type SchemeDetail } from './schemeDetail';
import { lightDirection, type StudyLight } from './studyLight';
// The legal volume is marigold glass; a rule pointed at in the panel lights up magenta.
const ENVELOPE: RGBA = [236, 172, 40, 62];
const ENVELOPE_HI: RGBA = [208, 21, 107, 110];
const EDGE: RGBA = [176, 112, 0, 225];
const EDGE_HI: RGBA = [178, 16, 92, 255];
const PLOT_LINE: RGBA = [208, 21, 107, 255];
const SETBACK_LINE: RGBA = [176, 112, 0, 230];
const DETAIL_ENVELOPE: RGBA = [236, 172, 40, 17];
const DETAIL_EDGE: RGBA = [158, 96, 0, 200];
const DETAIL_SETBACK: RGBA = [176, 112, 0, 145];

const GROUND_Z = 0.04;
const FLOOR_GAP = 0.3;
// Ground shadows sit just above the plot line's ground and below the strip line, so nothing z-fights.
const SHADOW_Z_NEIGHBOUR = 0.06;
const SHADOW_Z_SCHEME = 0.08;

/** Ground shadows from the sun study (src/ui/sun), in the same local metres as the result. */
export interface ShadowLayerData {
  origin: [number, number];
  scheme: Ring[][];
  neighbours: Ring[][];
  strips: Ring[];
  sun: StudyLight;
}

export interface LayerState {
  result: SiteResult | null;
  regime: Regime;
  design: DesignId;
  hoverRule: string | null;
  showMassing: boolean;
  detailed: boolean;
  roads: readonly RoadInput[];
  mappedRoads: RoadFC | null;
  mappedWaterways: WaterwayFC | null;
  onHoverRule(id: string | null): void;
}

const lifted = (poly: Ring[], z: number) => poly.map((ring) => ring.map(([x, y]) => [x, y, z]));

export function buildShadowLayers(sun: ShadowLayerData | null): Layer[] {
  if (!sun) return [];
  const common = { coordinateSystem: COORDINATE_SYSTEM.METER_OFFSETS, coordinateOrigin: [sun.origin[0], sun.origin[1], 0] as [number, number, number] };
  const fill = (id: string, data: Ring[][], z: number, colour: number[]) =>
    new SolidPolygonLayer<Ring[]>({
      ...common,
      id,
      data,
      extruded: false,
      getPolygon: (p) => lifted(p, z) as never,
      getFillColor: colour as [number, number, number, number],
      // Translucent, tested against buildings (they hide shadow under them) but writing no depth,
      // so overlapping shadows blend and the plot line stays on top.
      parameters: { depthWriteEnabled: false },
    });
  return [
    fill('shadow-neighbours', sun.neighbours, SHADOW_Z_NEIGHBOUR, SHADOW_NEIGHBOUR),
    fill('shadow-scheme', sun.scheme, SHADOW_Z_SCHEME, SHADOW_SCHEME),
    new PathLayer<Ring>({
      ...common,
      id: 'shadow-frontage-strip',
      data: sun.strips,
      getPath: (ring) => closed(ring, SHADOW_Z_SCHEME + 0.02) as never,
      getColor: FRONTAGE_STRIP_LINE,
      getWidth: 1.25,
      widthUnits: 'pixels',
      parameters: { depthWriteEnabled: false },
    }),
  ];
}

const closed = (r: Ring, z: number): [number, number, number][] => [...r, r[0]].map(([x, y]) => [x, y, z]);

interface FloorDatum {
  polygon: [number, number, number][][];
  height: number;
  use: FloorUse;
}

// Retain each scheme's geometry for this immutable result, including across toggles and rule hovers.
interface CachedDetail {
  mappedRoads: RoadFC | null;
  mappedWaterways: WaterwayFC | null;
  detail: SchemeDetail;
}
const detailCache = new WeakMap<SiteResult, Map<Design, CachedDetail>>();
function detailFor(r: SiteResult, d: Design, roads: readonly RoadInput[], mappedRoads: RoadFC | null, mappedWaterways: WaterwayFC | null, envelope: Envelope): SchemeDetail {
  let byDesign = detailCache.get(r);
  if (!byDesign) detailCache.set(r, byDesign = new Map());
  let cached = byDesign.get(d);
  if (!cached || cached.mappedRoads !== mappedRoads || cached.mappedWaterways !== mappedWaterways) {
    cached = { mappedRoads, mappedWaterways, detail: buildSchemeDetail(d, r.plotLocal, r.origin, roads, mappedRoads, mappedWaterways, envelope) };
    byDesign.set(d, cached);
  }
  return cached.detail;
}

export function studyLighting(sun: StudyLight | null): LightingEffect {
  const direction = lightDirection(sun);
  const ambient = new AmbientLight({ intensity: direction ? .88 : 1.25 });
  return new LightingEffect(direction ? {
    ambient, key: new DirectionalLight({ direction, intensity: .65 }),
  } : { ambient });
}

const floorCache = new WeakMap<Design, FloorDatum[]>();
function floorsFor(design: Design): FloorDatum[] {
  let floors = floorCache.get(design);
  if (!floors) {
    floors = design.floors.flatMap(f => f.polygons.map(poly => ({
      polygon: poly.map(ring => ring.map(([x,y]) => [x,y,f.zBottom + (f.index === 0 ? .02 : 0)] as [number,number,number])),
      height: Math.max(.1, f.zTop - f.zBottom - FLOOR_GAP), use: f.use,
    })));
    floorCache.set(design, floors);
  }
  return floors;
}

type Position = [number, number, number];
const plotCache = new WeakMap<Ring, { data: Ring[]; path: Position[] }>();
const groundCache = new WeakMap<Ring[], number[][][]>();
const envelopeCache = new WeakMap<Envelope, {
  setbacks: Ring[];
  setbackPaths: Map<Ring, Position[]>;
  edges: Map<Face, Position[]>;
  outlines: Map<string | null, Face[]>;
}>();
function envelopeGeometry(env: Envelope) {
  let geometry = envelopeCache.get(env);
  if (!geometry) {
    const setbacks = env.tiers.flatMap(t => t.polygons.flatMap(poly => poly));
    geometry = {
      setbacks,
      setbackPaths: new Map(setbacks.map(r => [r, closed(r, GROUND_Z + .01)])),
      edges: new Map(env.faces.map(f => [f, [...f.points, f.points[0]]])),
      outlines: new Map(),
    };
    envelopeCache.set(env, geometry);
  }
  return geometry;
}
function outlinesFor(env: Envelope, hi: string | null) {
  const { outlines } = envelopeGeometry(env);
  let faces = outlines.get(hi);
  if (!faces) {
    faces = env.faces.filter(f => f.kind === 'wall' || (hi !== null && f.ruleId === hi));
    outlines.set(hi, faces);
  }
  return faces;
}

export function buildLayers(s: LayerState): Layer[] {
  const r = s.result;
  if (!r) return [];
  const common = {
    coordinateSystem: COORDINATE_SYSTEM.METER_OFFSETS,
    coordinateOrigin: [r.origin[0], r.origin[1], 0] as [number, number, number],
  };
  const layers: Layer[] = [];

  if (r.plotLocal.length >= 3) {
    let plot = plotCache.get(r.plotLocal);
    if (!plot) {
      plot = { data: [r.plotLocal], path: closed(r.plotLocal, GROUND_Z) };
      plotCache.set(r.plotLocal, plot);
    }
    const {data, path} = plot;
    layers.push(
      new PathLayer<Ring>({
        ...common,
        id: 'plot-outline',
        data,
        getPath: () => path,
        getColor: PLOT_LINE,
        getWidth: 2.5,
        widthUnits: 'pixels',
        jointRounded: true,
      }),
    );
  }

  const env = r.envelopes ? r.envelopes[s.regime] : null;
  const design = r.designs.find((d) => d.id === s.design);
  const detail = env && !env.empty && s.detailed && s.showMassing && design && selectableConcept(design) && schemeEnvelope(design) === s.regime
    ? detailFor(r, design, s.roads, s.mappedRoads, s.mappedWaterways, env) : null;
  const quiet = !!detail?.solids.length;
  if (env && !env.empty) {
    const geometry = envelopeGeometry(env);
    layers.push(
      new PathLayer<Ring>({
        ...common,
        id: 'setback-lines',
        data: geometry.setbacks,
        getPath: ring => geometry.setbackPaths.get(ring)!,
        getColor: quiet ? DETAIL_SETBACK : SETBACK_LINE,
        getWidth: quiet ? 1 : 1.5,
        widthUnits: 'pixels',
      }),
    );
  }

  if (detail?.solids.length) {
    if (detail.ground.length) layers.unshift(new SolidPolygonLayer<Ring[]>({
      ...common, id: 'scheme-ground', data: detail.ground,
      getPolygon: p => {
        let positions = groundCache.get(p);
        if (!positions) { positions = lifted(p, .025); groundCache.set(p, positions); }
        return positions as never;
      },
      getFillColor: GROUND_COLOUR,
      extruded: false, material: false,
    }));
    layers.push(new SolidPolygonLayer<DetailSolid>({
      ...common, id: 'scheme-detail-solids', data: detail.solids, extruded: true,
      getPolygon: d => d.polygon as never, getElevation: d => d.height,
      getFillColor: d => finishColour(d.use, d.finish, d.tone),
      material: { ambient: .81, diffuse: .61, shininess: 8, specularColor: [18, 18, 18] },
    }));
    if (detail.lines.length) layers.push(new PathLayer<DetailLine>({
      ...common, id: 'scheme-detail-lines', data: detail.lines,
      getPath: d => d.path, getColor: d => dividerColour(d.use),
      getWidth: d => d.kind === 'louvre' ? .13 : .10,
      widthUnits: 'meters', widthMinPixels: .6, widthMaxPixels: 2, billboard: true,
      capRounded: false,
    }));
  } else if (s.showMassing && design && selectableConcept(design) && schemeEnvelope(design) === s.regime) {
    layers.push(
      new SolidPolygonLayer<FloorDatum>({
        ...common,
        id: 'massing',
        data: floorsFor(design),
        extruded: true,
        getPolygon: (d) => d.polygon as never,
        getElevation: (d) => d.height,
        getFillColor: (d) => USE_COLOURS[d.use] ?? USE_COLOURS.residential,
        material: { ambient: 0.55, diffuse: 0.55, shininess: 8, specularColor: [40, 40, 40] },
      }),
    );
  }

  if (env && !env.empty && env.faces.length) {
    const hi = s.hoverRule;
    const geometry = envelopeGeometry(env);
    const envelopeColour = quiet ? DETAIL_ENVELOPE : ENVELOPE;
    layers.push(
      new SolidPolygonLayer<Face>({
        ...common,
        id: 'envelope-faces',
        data: env.faces,
        _full3d: true,
        extruded: false,
        pickable: true,
        getPolygon: (f) => f.points as never,
        getFillColor: (f) => (hi && f.ruleId === hi ? ENVELOPE_HI : envelopeColour),
        updateTriggers: { getFillColor: [hi, quiet] },
        // No culling: in interleaved mode the effective winding flips with the camera, so culling hid
        // different faces from different angles (checked in the browser). Faces are still oriented
        // outward by the engine (tested) in case a renderer needs it.
        parameters: { depthWriteEnabled: false, cullMode: 'none' },
        onHover: (info) => s.onHoverRule((info.object as Face | undefined)?.ruleId ?? null),
      }),
      new PathLayer<Face>({
        ...common,
        id: 'envelope-edges',
        // Outline walls only: their edges trace the true boundary of the solid. Roof and base faces
        // are triangulated, so outlining them draws misleading internal diagonals.
        // A hovered rule's faces are outlined too.
        data: outlinesFor(env, hi),
        getPath: f => geometry.edges.get(f)!,
        getColor: (f) => (hi && f.ruleId === hi ? EDGE_HI : quiet ? DETAIL_EDGE : EDGE),
        getWidth: (f) => (hi && f.ruleId === hi ? 2.5 : 1),
        updateTriggers: { getColor: [hi, quiet], getWidth: [hi, quiet] },
        widthUnits: 'pixels',
        // Rounded joints: mitred joints on near-vertical quads extend into long spikes.
        jointRounded: true,
        capRounded: true,
        parameters: { depthWriteEnabled: false },
      }),
    );
  }

  return layers;
}
