// Compact listing of an OSM extract from fetch-osm.mjs: areas and barriers (not roads, not rail).
// Usage: node scripts/ground-truth/list-osm.mjs <file.geojson> [all]
import { readFileSync } from 'node:fs';
const g = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const all = process.argv[3] === 'all';
const A = 6378137, D2R = Math.PI / 180;
for (const f of g.features) {
  const p = f.properties;
  if (!all && (p.highway || p.railway || p['bridge'])) continue;
  const tags = Object.entries(p).filter(([k]) => k !== 'osm' && !k.startsWith('addr:') && !k.startsWith('name:')).map(([k, v]) => `${k}=${v}`).join(' ');
  let extra = '';
  if (f.geometry?.type === 'Polygon') {
    const r = f.geometry.coordinates[0];
    const lat0 = r[0][1] * D2R;
    let a = 0;
    for (let i = 0; i + 1 < r.length; i++) a += (r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1]) / 2;
    extra = ` area=${Math.abs(a * (A * D2R) ** 2 * Math.cos(lat0)).toFixed(0)}m2`;
  }
  console.log(`${p.osm} ${f.geometry?.type ?? 'rel'}${extra} ${tags.slice(0, 140)} ${f.geometry ? JSON.stringify(f.geometry.type === 'Polygon' ? f.geometry.coordinates[0] : f.geometry.coordinates).slice(0, 300) : ''}`);
}
