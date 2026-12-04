// Scratch: print planes for a case id given in GT_DEBUG. Not part of the table.
// GT_DEBUG=be33 npx vitest run --config scripts/ground-truth/vitest.config.ts debug
import { readFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import { evaluate, type GtCase } from './harness';
import { isPrivateLane } from '../../src/engine';
import { makeFrame } from '../../src/engine/geo';
import { detectFrontage, straightRoadLine } from '../../src/engine/frontage';
import { buildRoadNetwork } from '../../src/engine/roadNetwork';
import { buildPlanes, governing, pieceAt, planeHeight } from '../../src/engine/heightPlane';

const id = process.env.GT_DEBUG;
describe.skipIf(!id)('debug', () => {
  it('planes', () => {
    const cases = JSON.parse(readFileSync('docs/ground-truth/cases.json', 'utf8')).cases as GtCase[];
    const c = cases.find((x) => x.id === id)!;
    const { result, input } = evaluate(c);
    const frame = makeFrame(result.origin);
    console.log('edges', JSON.stringify(result.edges.map((e) => [e.index, e.roadId, +e.lengthM.toFixed(1), e.centerlineDistM?.toFixed(1)])));
    for (const r of input.roads) console.log('road', r.id, r.name, r.osmClass, r.widthM, r.widthSource, isPrivateLane(r) ? 'PRIVATE' : '');
    const roads = input.roads.map((r) => ({ id: r.id, widthM: r.widthM, line: straightRoadLine(r.centerline.map((p) => frame.toLocal(p))), privateLane: isPrivateLane(r) }));
    const planes = buildPlanes(result.plotLocal, detectFrontage(result.plotLocal, roads, input.frontageOverride), roads, input.roadNetwork ?? buildRoadNetwork(input.roads));
    for (const p of planes) console.log('plane', p.roadId, p.widthM, p.frontage ? 'frontage' : 'NOT frontage', 'n', p.nx.toFixed(3), p.ny.toFixed(3));
    const gov = governing(result.plotLocal, planes, input.options);
    console.log('gov', gov.note, gov.pieces.length);
    for (const ring of c.building.footprint) {
      const fp = ring.map((p) => frame.toLocal(p));
      for (const q of fp) {
        const pc = pieceAt(gov, q);
        const near = planes.map((p) => `${p.roadId}: near ${(p.nx * q[0] + p.ny * q[1] + p.s0 - p.widthM / 2).toFixed(1)} m, h ${planeHeight(p, q).toFixed(1)}`).join(' | ');
        console.log('fp', q.map((x) => x.toFixed(1)).join(','), '->', pc?.plane.roadId, pc?.ruleId, pc ? planeHeight(pc.plane, q).toFixed(1) : '', '||', near);
      }
    }
    console.log(JSON.stringify(result.issues.map((i) => i.code + ': ' + i.message)));
  });
});
