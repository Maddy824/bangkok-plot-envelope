// deck.gl layers for the plot, the allowed envelope and the selected design.
// All engine geometry is in metres around result.origin (METER_OFFSETS).
import { COORDINATE_SYSTEM, type Layer } from '@deck.gl/core';
import { PathLayer, SolidPolygonLayer, TextLayer } from '@deck.gl/layers';
import type { Face, FloorUse, Ring, SiteResult } from '../engine';
import type { DesignId, Regime } from '../store';

type RGBA = [number, number, number, number];

export const USE_COLOURS: Record<FloorUse, RGBA> = {
  residential: [198, 182, 156, 255],
  office: [170, 186, 206, 255],
  parking: [242, 240, 235, 255],
  lobby: [226, 219, 206, 255],
  amenity: [172, 198, 166, 255],
};

const ENVELOPE: RGBA = [150, 175, 220, 70];
const ENVELOPE_HI: RGBA = [226, 128, 40, 140];
const EDGE: RGBA = [93, 116, 168, 210];
const EDGE_HI: RGBA = [190, 84, 10, 255];
const PLOT_LINE: RGBA = [200, 55, 45, 255];
const SETBACK_LINE: RGBA = [93, 116, 168, 230];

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
      label = (
        new TextLayer<{ p: [number, number, number]; t: string }>({
          ...common,
          id: 'massing-label',
          data: [{ p: [cx, cy, design.heightM + 4], t: `Option ${design.id}: ${design.floors.length} storeys, ${design.heightM.toFixed(1)} m` }],
          getPosition: (d) => d.p,
          getText: (d) => d.t,
          getSize: 12,
          getColor: [27, 25, 22, 255],
          fontFamily: 'Inter, system-ui, sans-serif',
          fontWeight: 600,
          background: true,
          getBackgroundColor: [255, 255, 255, 235],
          backgroundPadding: [8, 4],
          getBorderColor: [217, 211, 200, 255],
          getBorderWidth: 1,
          getPixelOffset: [0, -6],
          parameters: { depthCompare: 'always' },
        })
      );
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
