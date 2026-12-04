// Loads static site data. Missing road or zone data blocks calculation; optional context
// files can be absent with a visible warning and retry.
import type { FeatureCollection, LineString, MultiPolygon, Point, Polygon } from 'geojson';
import { assignFeatureIds, rememberSource } from './siteWire';
import { perfStart, perfEnd } from '../perfTrace';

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
export interface WaterwayProps {
  id: string;
  name: string;
  kind: string;
  width: number;
  wsrc: 'osm' | 'default';
  covered?: boolean;
}
export interface StationProps {
  name: string;
  kind: 'station' | 'platform';
}

export type BuildingFC = FeatureCollection<Polygon | MultiPolygon, BuildingProps>;
export type RoadFC = FeatureCollection<LineString, RoadProps>;
export type ZoneFC = FeatureCollection<Polygon | MultiPolygon, ZoneProps>;
export type StationFC = FeatureCollection<Point, StationProps>;
export type WaterwayFC = FeatureCollection<LineString | Polygon | MultiPolygon, WaterwayProps>;

export interface SiteData {
  buildings: BuildingFC | null;
  roads: RoadFC | null;
  zones: ZoneFC | null;
  stations: StationFC | null;
  /** Optional layer: null means no waterway data for this area (R27 is then not handled). */
  waterways: WaterwayFC | null;
  missing: string[];
}

async function getJSON<T>(file: string, geometries: string[]): Promise<T | null> {
  const ctl = new AbortController();
  const timeout = setTimeout(() => ctl.abort(), 15000);
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}data/${file}`, { signal: ctl.signal });
    if (!res.ok) return null;
    const type = res.headers.get('content-type') ?? '';
    // The dev server answers unknown paths with index.html; treat that as missing.
    if (type.includes('text/html')) return null;
    const bytes = await res.arrayBuffer();
    const start = perfStart();
    const json = JSON.parse(new TextDecoder().decode(bytes)) as T & { type?: unknown; features?: unknown };
    perfEnd('site-data-parse', start, { file, bytes: bytes.byteLength });
    if (json?.type !== 'FeatureCollection' || !Array.isArray(json.features)) return null;
    const valid = json.features.every(f => f?.type === 'Feature' && f.properties && f.geometry && geometries.includes(f.geometry.type) && Array.isArray(f.geometry.coordinates));
    if (!valid) return null;
    rememberSource(json, bytes);
    return json;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export async function loadSiteData(): Promise<SiteData> {
  const [buildings, roads, zones, stations, waterways] = await Promise.all([
    getJSON<BuildingFC>('buildings.geojson', ['Polygon', 'MultiPolygon']),
    getJSON<RoadFC>('roads.geojson', ['LineString']),
    getJSON<ZoneFC>('zones.geojson', ['Polygon', 'MultiPolygon']),
    getJSON<StationFC>('stations.geojson', ['Point']),
    getJSON<WaterwayFC>('waterways.geojson', ['LineString', 'Polygon', 'MultiPolygon']),
  ]);
  assignFeatureIds(buildings);
  assignFeatureIds(roads);
  const missing: string[] = [];
  if (!buildings) missing.push('buildings');
  if (!roads) missing.push('roads');
  if (!zones) missing.push('zones');
  if (!stations) missing.push('stations');
  // waterways is optional and reported separately (R27 says "not handled" without it).
  return { buildings, roads, zones, stations, waterways, missing };
}
