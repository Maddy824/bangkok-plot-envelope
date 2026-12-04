// Derives the engine inputs that come from site data: zone, nearby roads,
// distance to transit, and which context buildings sit on the plot.
import type { LngLat } from '../engine';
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
import type { BuildingFC, RoadFC, RoadProps, StationFC, ZoneFC } from './load';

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
