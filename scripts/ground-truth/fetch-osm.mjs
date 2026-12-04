// Download every OSM way (with its tags) around a point from the OSM editing API (read-only
// /api/0.6/map, small bbox) and save it as GeoJSON, for drawing a plot outline by hand.
// Usage: node scripts/ground-truth/fetch-osm.mjs <lat> <lng> <halfSizeM> <out.geojson>
// Overpass was at capacity (502/504) on 4 Dec 2026, so this uses the editing API, which allows small boxes.
import { writeFileSync } from 'node:fs';

const [lat, lng, half = '120', out] = process.argv.slice(2);
if (!out) throw new Error('usage: fetch-osm.mjs <lat> <lng> <halfSizeM> <out.geojson>');
const dLat = Number(half) / 110574;
const dLng = Number(half) / (111320 * Math.cos((Number(lat) * Math.PI) / 180));
const bbox = [Number(lng) - dLng, Number(lat) - dLat, Number(lng) + dLng, Number(lat) + dLat].map((x) => x.toFixed(6)).join(',');
const url = `https://api.openstreetmap.org/api/0.6/map?bbox=${bbox}`;
const res = await fetch(url, { headers: { 'User-Agent': 'plot-envelope-ground-truth/0.1 (read-only research script)' } });
if (!res.ok) throw new Error(`${res.status} ${url}`);
const xml = await res.text();

const nodes = new Map();
for (const m of xml.matchAll(/<node id="(\d+)"[^>]*?lat="([-\d.]+)" lon="([-\d.]+)"/g)) nodes.set(m[1], [Number(m[3]), Number(m[2])]);
const tagsOf = (body) => Object.fromEntries([...body.matchAll(/<tag k="([^"]*)" v="([^"]*)"\/>/g)].map((t) => [t[1], t[2].replace(/&quot;/g, '"').replace(/&amp;/g, '&')]));
const features = [];
for (const m of xml.matchAll(/<way id="(\d+)"[^>]*>([\s\S]*?)<\/way>/g)) {
  const refs = [...m[2].matchAll(/<nd ref="(\d+)"\/>/g)].map((r) => r[1]);
  const coords = refs.map((r) => nodes.get(r)).filter(Boolean);
  const tags = tagsOf(m[2]);
  if (coords.length < 2 || !Object.keys(tags).length) continue;
  const closed = refs[0] === refs[refs.length - 1] && coords.length >= 4;
  features.push({
    type: 'Feature',
    id: `way/${m[1]}`,
    properties: { osm: `way/${m[1]}`, ...tags },
    geometry: closed ? { type: 'Polygon', coordinates: [coords] } : { type: 'LineString', coordinates: coords },
  });
}
for (const m of xml.matchAll(/<relation id="(\d+)"[^>]*>([\s\S]*?)<\/relation>/g)) {
  const tags = tagsOf(m[2]);
  if (tags.type === 'multipolygon' && (tags.building || tags.landuse || tags.name)) {
    const members = [...m[2].matchAll(/<member type="way" ref="(\d+)" role="(\w*)"\/>/g)].map((x) => `${x[2]}:way/${x[1]}`);
    features.push({ type: 'Feature', id: `relation/${m[1]}`, properties: { osm: `relation/${m[1]}`, members: members.join(' '), ...tags }, geometry: null });
  }
}
writeFileSync(out, JSON.stringify({ type: 'FeatureCollection', source: url, retrieved: new Date().toISOString(), features }));
console.log(`${features.length} ways -> ${out} (${url})`);
