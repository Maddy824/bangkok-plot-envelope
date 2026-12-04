// Usage: node scripts/ground-truth/zone-of.mjs <lat> <lng> [<lat> <lng> ...]
// Prints the 2013 Bangkok plan zone code (public/data/zones.geojson) for each point, by point-in-polygon.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const zones = JSON.parse(readFileSync(join(here, '../../public/data/zones.geojson'), 'utf8'));

function inRing(p, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function zoneAt(lng, lat) {
  for (const f of zones.features) {
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    for (const [outer, ...holes] of polys) {
      if (inRing([lng, lat], outer) && !holes.some((h) => inRing([lng, lat], h))) return f.properties.code;
    }
  }
  return null;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const a = process.argv.slice(2).map(Number);
  for (let i = 0; i + 1 < a.length; i += 2) console.log(`${a[i]}, ${a[i + 1]} -> ${zoneAt(a[i + 1], a[i]) ?? 'outside known zones'}`);
}
