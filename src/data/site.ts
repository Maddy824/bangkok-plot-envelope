// Derives the engine inputs that come from site data: zone, nearby roads,
// distance to transit, and which context buildings sit on the plot.
import { WATERWAY_SEARCH_M } from './constants';
export { WATERWAY_SEARCH_M } from './constants';
import type { LngLat, Ring, RoadNetwork, WaterwayInput, WaterwayKind } from '../engine';
import { intersect, multiArea, multiToPaths, pathsToMulti, union } from '../engine/clip';
import {
  bboxIntersects,
  bboxOf,
  centroidLngLat,
  expandBBoxDeg,
  inflateRing,
  makeProjector,
  pointInRing,
  pointToRingDist,
  polylineToRingDist,
  ringsOverlap,
  type XY,
} from './geo';
import { buildRoadNetwork, relevantRoadNetwork } from '../engine/roadNetwork';
import type { BuildingFC, RoadFC, RoadProps, StationFC, WaterwayFC, ZoneFC } from './load';

export interface ZoneHit {
  code: string;
  zone: string;
  colour: string;
}

export interface CandidateRoad extends RoadProps {
  centerline: LngLat[];
  distM: number;
}

const ROAD_SEARCH_M = 40;

export function findZone(plot: LngLat[], zones: ZoneFC | null): ZoneHit | null {
  if (!zones || plot.length < 3) return null;
  const c = centroidLngLat(plot);
  for (const f of zones.features) {
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    for (const poly of polys) {
      const [outer, ...holes] = poly as LngLat[][];
      if (pointInRing(c, outer) && !holes.some((h) => pointInRing(c, h))) {
        return { code: f.properties.code, zone: f.properties.zone, colour: f.properties.colour };
      }
    }
  }
  return null;
}

export function findRoads(plot: LngLat[], roads: RoadFC | null): CandidateRoad[] {
  if (!roads || plot.length < 3) return [];
  const proj = makeProjector(centroidLngLat(plot));
  const ring = plot.map(proj);
  const box = expandBBoxDeg(bboxOf(plot), ROAD_SEARCH_M + 5);
  const out: CandidateRoad[] = [];
  const seen = new Set<string>();
  for (const f of roads.features) {
    const coords = f.geometry.coordinates as LngLat[];
    if (!bboxIntersects(bboxOf(coords), box)) continue;
    const d = polylineToRingDist(coords.map(proj), ring);
    if (d > ROAD_SEARCH_M || seen.has(f.properties.id)) continue;
    seen.add(f.properties.id);
    out.push({ ...f.properties, centerline: coords, distM: d });
  }
  return out.sort((a, b) => a.distM - b.distM).slice(0, 8);
}

const networks = new WeakMap<RoadFC, RoadNetwork>();
/** Junctions from the whole shipped road network, rather than only the eight nearby rows. */
export function roadNetworkFor(roads: RoadFC | null, candidates: CandidateRoad[]): RoadNetwork {
  if (!roads) return {};
  let network = networks.get(roads);
  if (!network) {
    network = buildRoadNetwork(roads.features.map(f => ({
      id: f.properties.id, name: f.properties.name_en || f.properties.name,
      centerline: f.geometry.coordinates as LngLat[], widthM: f.properties.width,
      widthSource: f.properties.wsrc, osmClass: f.properties.cls, registered: f.properties.wsrc === 'bma',
    })));
    networks.set(roads, network);
  }
  return relevantRoadNetwork(network, candidates.map(r => r.id));
}

export interface StationHit {
  name: string;
  distM: number;
}

export function nearestStation(plot: LngLat[], stations: StationFC | null): StationHit | null {
  if (!stations || plot.length < 3 || stations.features.length === 0) return null;
  const proj = makeProjector(centroidLngLat(plot));
  const ring = plot.map(proj);
  let best: StationHit | null = null;
  for (const f of stations.features) {
    const d = pointToRingDist(proj(f.geometry.coordinates as LngLat), ring);
    if (!best || d < best.distM) {
      best = { name: f.properties.name, distM: d };
    }
  }
  return best;
}

/** Ids of context buildings that overlap the plot grown by `marginM`, so they don't clash with the envelope. */
export function buildingsOnPlot(plot: LngLat[], buildings: BuildingFC | null, marginM = 2): number[] {
  if (!buildings || plot.length < 3) return [];
  const proj = makeProjector(centroidLngLat(plot));
  const ring = inflateRing(plot.map(proj), marginM);
  const box = expandBBoxDeg(bboxOf(plot), marginM + 3);
  const ids: number[] = [];
  for (const f of buildings.features) {
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    for (const poly of polys) {
      const outer = poly[0] as LngLat[];
      if (!bboxIntersects(bboxOf(outer), box)) continue;
      const b: XY[] = outer.map(proj);
      if (ringsOverlap(b, ring)) {
        ids.push(f.id as number);
        break;
      }
    }
  }
  return ids;
}

/* ---------------- Zone overlaps ---------------- */

export interface ZoneShare {
  code: string;
  zone: string;
  colour: string;
  sharePct: number;
}

/** Share of the plot's area inside each zone polygon (Clipper2, local metres). Sorted largest first. */
export function zoneShares(plot: LngLat[], zones: ZoneFC | null): ZoneShare[] {
  if (!zones || plot.length < 3) return [];
  const proj = makeProjector(centroidLngLat(plot));
  const plotMulti: Ring[][] = [[plot.map(proj)]];
  const plotArea = multiArea(pathsToMulti(union(multiToPaths(plotMulti)), 0));
  if (!(plotArea > 0)) return [];
  const box = bboxOf(plot);
  const byCode = new Map<string, ZoneShare>();
  for (const f of zones.features) {
    const polys = (f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates) as LngLat[][][];
    const near = polys.filter((p) => bboxIntersects(bboxOf(p[0]), box));
    if (!near.length) continue;
    const zoneMulti: Ring[][] = near.map((poly) => poly.map((r) => r.map(proj)));
    const a = multiArea(pathsToMulti(intersect(multiToPaths(plotMulti), union(multiToPaths(zoneMulti))), 0));
    if (a <= 0.01) continue;
    const prev = byCode.get(f.properties.code);
    const pct = (a / plotArea) * 100;
    if (prev) prev.sharePct += pct;
    else byCode.set(f.properties.code, { code: f.properties.code, zone: f.properties.zone, colour: f.properties.colour, sharePct: pct });
  }
  return [...byCode.values()].map((z) => ({ ...z, sharePct: Math.min(100, z.sharePct) })).sort((a, b) => b.sharePct - a.sharePct);
}

/* ---------------- Waterways near the plot (R27) ---------------- */

const LINE_KINDS: WaterwayKind[] = ['river', 'canal', 'drain', 'ditch', 'stream'];

export interface NearWaterways {
  inputs: WaterwayInput[];
  covered: { id: string; name: string; kind: string; distM: number }[];
  /** Name and distance for every input, for the panel. */
  listed: { id: string; name: string; kind: string; widthM: number; widthSource: 'osm' | 'default'; distM: number }[];
}

export function nearWaterways(plot: LngLat[], water: WaterwayFC | null): NearWaterways {
  const out: NearWaterways = { inputs: [], covered: [], listed: [] };
  if (!water || plot.length < 3) return out;
  const proj = makeProjector(centroidLngLat(plot));
  const ring = plot.map(proj);
  const box = expandBBoxDeg(bboxOf(plot), WATERWAY_SEARCH_M + 5);
  for (const f of water.features) {
    const g = f.geometry;
    const p = f.properties;
    const kind: WaterwayKind = (LINE_KINDS as string[]).includes(p.kind) ? (p.kind as WaterwayKind) : 'water';
    const name = p.name || (kind === 'water' ? 'Unnamed water' : `Unnamed ${kind}`);
    const parts: { line?: LngLat[]; polygon?: LngLat[] }[] = [];
    if (g.type === 'LineString') parts.push({ line: g.coordinates as LngLat[] });
    else if (g.type === 'Polygon') parts.push({ polygon: g.coordinates[0] as LngLat[] });
    else if (g.type === 'MultiPolygon') for (const poly of g.coordinates) parts.push({ polygon: poly[0] as LngLat[] });
    parts.forEach((part, k) => {
      const coords = (part.line ?? part.polygon)!;
      if (!coords?.length || !bboxIntersects(bboxOf(coords), box)) return;
      const pts = coords.map(proj);
      // Distance to the near edge: for lines subtract half the assumed width.
      const raw = part.line ? polylineToRingDist(pts, ring) : ringsOverlap(pts, ring) ? 0 : polylineToRingDist([...pts, pts[0]], ring);
      const distM = Math.max(0, part.line ? raw - (p.width || 0) / 2 : raw);
      if (distM > WATERWAY_SEARCH_M) return;
      const id = parts.length > 1 ? `${p.id}#${k}` : p.id;
      if (p.covered) {
        if (!out.covered.some((c) => c.id === p.id)) out.covered.push({ id: p.id, name, kind: p.kind, distM });
        return;
      }
      out.inputs.push({
        id,
        name,
        kind,
        ...(part.line ? { line: coords } : { polygon: coords }),
        widthM: part.line ? p.width || 0 : 0,
        widthSource: p.wsrc === 'osm' ? 'osm' : 'default',
      });
      out.listed.push({ id, name, kind: p.kind, widthM: part.line ? p.width || 0 : 0, widthSource: p.wsrc === 'osm' ? 'osm' : 'default', distM });
    });
  }
  out.listed.sort((a, b) => a.distM - b.distM);
  return out;
}
