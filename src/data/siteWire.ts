// Reuse the bytes already fetched for the map rather than synchronously cloning
// tens of thousands of GeoJSON objects into the site worker. The map retains its
// validated objects; after transfer, a replacement worker can fall back to those.
import type { FeatureCollection } from 'geojson';
import type { SiteData } from './load';

type LayerKey = Exclude<keyof SiteData, 'missing'>;
type WireLayer<K extends LayerKey> = SiteData[K] | ArrayBuffer;
export type SiteDataWire = { [K in LayerKey]: WireLayer<K> } & Pick<SiteData, 'missing'>;
const sourceBytes = new WeakMap<object, ArrayBuffer>();

export function rememberSource(collection: object, bytes: ArrayBuffer): void {
  sourceBytes.set(collection, bytes);
}

export function assignFeatureIds(collection: FeatureCollection | null): void {
  collection?.features.forEach((f, i) => (f.id = i + 1));
}

export function packSiteData(site: SiteData): { data: SiteDataWire; transfer: ArrayBuffer[] } {
  const transfer: ArrayBuffer[] = [];
  const pack = <K extends LayerKey>(key: K): WireLayer<K> => {
    const layer = site[key];
    const bytes = layer && sourceBytes.get(layer);
    if (!bytes?.byteLength) return layer;
    if (!transfer.includes(bytes)) transfer.push(bytes);
    return bytes;
  };
  return {
    data: {
      buildings: pack('buildings'), roads: pack('roads'), zones: pack('zones'),
      stations: pack('stations'), waterways: pack('waterways'), missing: site.missing,
    },
    transfer,
  };
}

export function decodeSiteData(wire: SiteDataWire): SiteData {
  const unpack = <T extends FeatureCollection | null>(layer: T | ArrayBuffer, ids = false): T => {
    if (!(layer instanceof ArrayBuffer)) return layer;
    const data = JSON.parse(new TextDecoder().decode(layer)) as T;
    if (ids) assignFeatureIds(data);
    return data;
  };
  return {
    buildings: unpack(wire.buildings, true), roads: unpack(wire.roads, true),
    zones: unpack(wire.zones), stations: unpack(wire.stations),
    waterways: unpack(wire.waterways), missing: wire.missing,
  };
}
