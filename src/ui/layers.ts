// deck.gl layers for the plot, the allowed envelope and the selected design.
// All engine geometry is in metres around result.origin (METER_OFFSETS).
import { COORDINATE_SYSTEM, type Layer } from '@deck.gl/core';
import { PathLayer, SolidPolygonLayer, TextLayer } from '@deck.gl/layers';
import type { Face, FloorUse, Ring, SiteResult } from '../engine';
import type { DesignId, Regime } from '../store';

type RGBA = [number, number, number, number];

// Schemes read as pale concrete with a cool cast; uses are told apart by value and a slight hue.
export const USE_COLOURS: Record<FloorUse, RGBA> = {
  residential: [176, 192, 205, 255],
  office: [150, 184, 178, 255],
  parking: [229, 233, 235, 255],
  lobby: [104, 122, 138, 255],
  amenity: [196, 206, 150, 255],
};

export const rgb = (c: number[]) => `rgb(${c[0]},${c[1]},${c[2]})`;

// The legal volume is marigold glass; a rule pointed at in the panel lights up magenta.
const ENVELOPE: RGBA = [236, 172, 40, 62];
const ENVELOPE_HI: RGBA = [208, 21, 107, 110];
const EDGE: RGBA = [176, 112, 0, 225];
const EDGE_HI: RGBA = [178, 16, 92, 255];
const PLOT_LINE: RGBA = [208, 21, 107, 255];
const SETBACK_LINE: RGBA = [176, 112, 0, 230];

const GROUND_Z = 0.04;
const FLOOR_GAP = 0.3;

export interface LayerState {
  result: SiteResult | null;
  regime: Regime;
  design: DesignId;
  hoverRule: string | null;
  showMassing: boolean;
  onHoverRule(id: string | null): void;
}

const closed = (r: Ring, z: number): [number, number, number][] => [...r, r[0]].map(([x, y]) => [x, y, z]);

interface FloorDatum {
  polygon: [number, number, number][][];
  height: number;
  use: FloorUse;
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
    layers.push(
      new PathLayer<Ring>({
        ...common,
        id: 'plot-outline',
        data: [r.plotLocal],
        getPath: (ring) => closed(ring, GROUND_Z) as never,
        getColor: PLOT_LINE,
        getWidth: 2.5,
        widthUnits: 'pixels',
        jointRounded: true,
      }),
    );
  }

  const env = r.envelopes ? r.envelopes[s.regime] : null;
  if (env && !env.empty) {
    const setbackRings: Ring[] = [];
    for (const t of env.tiers) for (const poly of t.polygons) for (const ring of poly) setbackRings.push(ring);
    layers.push(
      new PathLayer<Ring>({
        ...common,
        id: 'setback-lines',
        data: setbackRings,
        getPath: (ring) => closed(ring, GROUND_Z + 0.01) as never,
        getColor: SETBACK_LINE,
        getWidth: 1.5,
        widthUnits: 'pixels',
      }),
    );
  }

  const design = r.designs.find((d) => d.id === s.design);
  if (s.showMassing && design) {
    const floors: FloorDatum[] = [];
    for (const f of design.floors) {
      for (const poly of f.polygons) {
        floors.push({
          polygon: poly.map((ring) => ring.map(([x, y]) => [x, y, f.zBottom + (f.index === 0 ? 0.02 : 0)] as [number, number, number])),
          height: Math.max(0.1, f.zTop - f.zBottom - FLOOR_GAP),
          use: f.use,
        });
      }
    }
    layers.push(
      new SolidPolygonLayer<FloorDatum>({
        ...common,
        id: 'massing',
        data: floors,
        extruded: true,
        getPolygon: (d) => d.polygon as never,
        getElevation: (d) => d.height,
        getFillColor: (d) => USE_COLOURS[d.use] ?? USE_COLOURS.residential,
        material: { ambient: 0.55, diffuse: 0.55, shininess: 8, specularColor: [40, 40, 40] },
      }),
    );
  }

  let label: Layer | null = null;
  if (s.showMassing && design && design.floors.length) {
    const top = design.floors[design.floors.length - 1];
    const ring = top.polygons[0]?.[0];
    if (ring?.length) {
      const cx = ring.reduce((a, p) => a + p[0], 0) / ring.length;
      const cy = ring.reduce((a, p) => a + p[1], 0) / ring.length;
      const deck = design.heights?.roofDeckM ?? design.roofDeckM;
      const topM = design.heights?.topM ?? design.heightM;
      const text = `Scheme ${design.id}, ${design.floors.length} storeys\nRoof deck ${deck.toFixed(1)} m (23 m line, R19)\nTop ${topM.toFixed(1)} m (height plane, R17)`;
      label = new TextLayer<{ p: [number, number, number]; t: string }>({
        ...common,
        id: 'massing-label',
        data: [{ p: [cx, cy, topM + 4], t: text }],
        getPosition: (d) => d.p,
        getText: (d) => d.t,
        getSize: 12,
        lineHeight: 1.4,
        getTextAnchor: 'middle',
        getAlignmentBaseline: 'bottom',
        getColor: [255, 255, 255, 255],
        fontFamily: '"IBM Plex Sans", system-ui, sans-serif',
        fontWeight: 500,
        characterSet: 'auto',
        background: true,
        getBackgroundColor: [20, 32, 41, 238],
        backgroundPadding: [9, 6],
        getPixelOffset: [0, -10],
        parameters: { depthCompare: 'always' },
      });
    }
  }

  if (env && !env.empty && env.faces.length) {
    const hi = s.hoverRule;
    layers.push(
      new SolidPolygonLayer<Face>({
        ...common,
        id: 'envelope-faces',
        data: env.faces,
        _full3d: true,
        extruded: false,
        pickable: true,
        getPolygon: (f) => f.points as never,
        getFillColor: (f) => (hi && f.ruleId === hi ? ENVELOPE_HI : ENVELOPE),
        updateTriggers: { getFillColor: hi },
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
        data: env.faces.filter((f) => f.kind === 'wall' || (hi !== null && f.ruleId === hi)),
        getPath: (f) => [...f.points, f.points[0]] as never,
        getColor: (f) => (hi && f.ruleId === hi ? EDGE_HI : EDGE),
        getWidth: (f) => (hi && f.ruleId === hi ? 2.5 : 1),
        updateTriggers: { getColor: hi, getWidth: hi },
        widthUnits: 'pixels',
        // Rounded joints: mitred joints on near-vertical quads extend into long spikes.
        jointRounded: true,
        capRounded: true,
        parameters: { depthWriteEnabled: false },
      }),
    );
  }
  if (label) layers.push(label);
  return layers;
}
