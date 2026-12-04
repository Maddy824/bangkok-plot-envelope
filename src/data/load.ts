// Loads the static site data shipped with the app. Every file is optional:
// a missing or broken file leaves that layer empty and the tool still runs.
import type { Feature, FeatureCollection, LineString, MultiPolygon, Point, Polygon } from 'geojson';

export interface BuildingProps {
  h: number;
  min_h: number;
  src: 'osm-height' | 'osm-levels' | 'estimate';
}
export interface RoadProps {
  id: string;
  name: string;
  name_en?: string;
  cls: string;
  width: number;
  wsrc: 'bma' | 'class-default';
}
export interface ZoneProps {
  code: string;
  zone: string;
  colour: string;
}
export interface StationProps {
  name: string;
  kind: 'station' | 'platform';
}

export type BuildingFC = FeatureCollection<Polygon | MultiPolygon, BuildingProps>;
export type RoadFC = FeatureCollection<LineString, RoadProps>;
export type ZoneFC = FeatureCollection<Polygon | MultiPolygon, ZoneProps>;
export type StationFC = FeatureCollection<Point, StationProps>;

export interface SiteData {
  buildings: BuildingFC | null;
  roads: RoadFC | null;
  zones: ZoneFC | null;
  stations: StationFC | null;
  missing: string[];
}

async function getJSON<T>(file: string): Promise<T | null> {
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}data/${file}`);
    if (!res.ok) return null;
    const type = res.headers.get('content-type') ?? '';
    // The dev server answers unknown paths with index.html; treat that as missing.
    if (type.includes('text/html')) return null;
    const json = (await res.json()) as T & { features?: unknown };
    return Array.isArray(json.features) ? json : null;
  } catch {
    return null;
  }
}

export async function loadSiteData(): Promise<SiteData> {
  const [buildings, roads, zones, stations] = await Promise.all([
    getJSON<BuildingFC>('buildings.geojson'),
    getJSON<RoadFC>('roads.geojson'),
    getJSON<ZoneFC>('zones.geojson'),
    getJSON<StationFC>('stations.geojson'),
  ]);
  if (buildings) buildings.features.forEach((f: Feature, i) => (f.id = i + 1));
  if (roads) roads.features.forEach((f: Feature, i) => (f.id = i + 1));
  const missing: string[] = [];
  if (!buildings) missing.push('buildings');
  if (!roads) missing.push('roads');
  if (!zones) missing.push('zones');
  if (!stations) missing.push('stations');
  return { buildings, roads, zones, stations, missing };
}
