import { expect, it } from 'vitest';
import { decodeSiteData, packSiteData, rememberSource } from './siteWire';
import type { SiteData } from './load';

it('transfers the original file bytes, preserving assigned ids and all optional/missing data', () => {
  const collection = { type: 'FeatureCollection' as const, features: [{ type: 'Feature' as const,
    geometry: { type: 'LineString' as const, coordinates: [[100,13], [100.1,13.1]] },
    properties: { id: 'road', name: 'Road', cls: 'residential', width: 9.5, wsrc: 'bma' as const } }] };
  const bytes = new TextEncoder().encode(JSON.stringify(collection)).buffer;
  rememberSource(collection, bytes);
  const data: SiteData = { roads: collection, buildings: null, zones: null, stations: null, waterways: null, missing: ['buildings', 'zones', 'stations'] };
  Object.assign(collection.features[0], { id: 1 });
  const packed = packSiteData(data);
  expect(packed.transfer).toEqual([bytes]);
  expect(packed.data.roads).toBe(bytes);
  const wire = structuredClone(packed.data, { transfer: packed.transfer });
  expect(bytes.byteLength).toBe(0);
  expect(decodeSiteData(wire)).toEqual(data);
  // A restarted worker can still use the original validated object; no detached data is sent.
  const restarted = packSiteData(data);
  expect(restarted.transfer).toEqual([]);
  expect(decodeSiteData(restarted.data)).toEqual(data);
});

it('handles a retry containing a previously loaded layer and a fresh layer', () => {
  const buildings = { type: 'FeatureCollection' as const, features: [] };
  const zones = { type: 'FeatureCollection' as const, features: [] };
  const data: SiteData = { roads: null, buildings, zones, stations: null, waterways: null, missing: ['roads', 'stations'] };
  rememberSource(zones, new TextEncoder().encode(JSON.stringify(zones)).buffer);
  const packed = packSiteData(data);
  expect(packed.transfer).toHaveLength(1);
  expect(packed.data.buildings).toBe(buildings);
  expect(decodeSiteData(structuredClone(packed.data, { transfer: packed.transfer }))).toEqual(data);
});
