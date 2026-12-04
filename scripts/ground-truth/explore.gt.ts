// Helper for building a case, not part of the table. Prints the footprint features at a point and the
// candidate roads (with width and source) around it.
// GT_EXPLORE="lat,lng[;lat,lng...]" npx vitest run --config scripts/ground-truth/vitest.config.ts explore
import { describe, it } from 'vitest';
import type { LngLat } from '../../src/engine';
import { findRoads, zoneShares } from '../../src/data/site';
import { buildingsAt, data } from './harness';

const pts = (process.env.GT_EXPLORE ?? '').split(';').filter(Boolean).map((s) => s.split(',').map(Number));

describe.skipIf(!pts.length)('explore', () => {
  it('prints buildings and roads at each point', () => {
    for (const [lat, lng] of pts) {
      const p: LngLat = [lng, lat];
      const b = buildingsAt(p);
      console.log(`\n=== ${lat},${lng}`);
      for (const x of b) console.log(`building h=${x.h} src=${x.src} area=${x.areaM2.toFixed(0)} m2 ring=${JSON.stringify(x.ring)}`);
      const d = 0.0006;
      const box: LngLat[] = [[lng - d, lat - d], [lng + d, lat - d], [lng + d, lat + d], [lng - d, lat + d]];
      console.log('zone shares (±65 m box):', JSON.stringify(zoneShares(box, data.zones).map((z) => [z.code, Math.round(z.sharePct)])));
      for (const r of findRoads(box, data.roads)) console.log(`road ${r.id} ${r.name} / ${r.name_en ?? ''} cls=${r.cls} width=${r.width} (${r.wsrc}) dist=${r.distM.toFixed(1)} line=${JSON.stringify(r.centerline)}`);
    }
  });
});
