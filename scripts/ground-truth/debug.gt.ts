// Scratch: print planes for a case id given in GT_DEBUG. Not part of the table.
import { readFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import { evaluate, type GtCase } from './harness';
import { makeFrame } from '../../src/engine/geo';
import { buildPlanes, governing, planeHeight } from '../../src/engine/heightPlane';

const id = process.env.GT_DEBUG;
describe.skipIf(!id)('debug', () => {
  it('planes', () => {
    const cases = JSON.parse(readFileSync('docs/ground-truth/cases.json', 'utf8')).cases as GtCase[];
    const c = cases.find((x) => x.id === id)!;
    const { result, input } = evaluate(c);
    const frame = makeFrame(result.origin);
    console.log('edges', JSON.stringify(result.edges.map((e) => [e.index, e.roadId, +e.lengthM.toFixed(1), e.centerlineDistM?.toFixed(1)])));
    const roads = input.roads.map((r) => ({ id: r.id, widthM: r.widthM, line: r.centerline.map((p) => frame.toLocal(p)) }));
    const planes = buildPlanes(result.plotLocal, result.edges, roads);
    for (const p of planes) console.log('plane', p.roadId, p.widthM, 'n', p.nx.toFixed(3), p.ny.toFixed(3), 'dir', p.dirX.toFixed(3), p.dirY.toFixed(3));
    const gov = governing(result.plotLocal, planes, input.options);
    console.log('gov', gov.note, gov.pieces.length);
    const fp = c.building.footprint[0].map((p) => frame.toLocal(p));
    for (const q of fp) console.log('fp vertex', q.map((x) => x.toFixed(1)).join(','), planes.map((p) => `${p.roadId}:${planeHeight(p, q).toFixed(1)}`).join(' '));
    for (const q of result.plotLocal) console.log('plot vertex', q.map((x) => x.toFixed(1)).join(','));
    console.log(JSON.stringify(result.issues));
  });
});
