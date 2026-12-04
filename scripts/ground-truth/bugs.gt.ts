// Minimal reproductions of the tool bugs the ground-truth runs found, kept as regression checks.
// Bugs 1 and 2 were fixed on 4 Dec 2026 (src/engine/heightPlane.ts, frontage.ts); the engine tests
// in src/engine/heightPlane.test.ts and index.test.ts cover them too. Each test prints expected vs actual.
// npx vitest run --config scripts/ground-truth/vitest.config.ts bugs
import { describe, expect, it } from 'vitest';
import { computeSite, isPrivateLane, type LngLat, type RoadInput, type SiteInput, type XY } from '../../src/engine';
import { makeFrame } from '../../src/engine/geo';
import { detectFrontage, straightRoadLine } from '../../src/engine/frontage';
import { buildRoadNetwork } from '../../src/engine/roadNetwork';
import { buildPlanes, ceilingAt, governing } from '../../src/engine/heightPlane';

const O: LngLat = [100.57, 13.73];
const F = makeFrame(O);
const ll = (p: XY): LngLat => F.toLngLat(p);

function site(plot: XY[], roads: { id: string; line: XY[]; w: number }[]): SiteInput {
  return {
    plot: plot.map(ll),
    roads: roads.map((r): RoadInput => ({ id: r.id, name: r.id, centerline: r.line.map(ll), widthM: r.w, widthSource: 'user', osmClass: 'residential' })),
    buildingType: 'condo',
    zoneCode: 'ย.10-4',
    options: { disabledRules: [], farBonusPct: 0, blankWallEdges: [], stationDistanceM: null },
    zoneOverlaps: [{ code: 'ย.10-4', sharePct: 100 }],
  };
}

/** Allowed top (m) at a local point, using the engine's own plane code on the engine's result. */
function ceilingAtPoint(input: SiteInput, p: XY): number {
  const r = computeSite(input);
  expect(r.ok, r.issues.map((i) => i.code).join()).toBe(true);
  const f = makeFrame(r.origin);
  const toRes = (q: XY) => f.toLocal(ll(q));
  const roads = input.roads.map((x) => ({ id: x.id, widthM: x.widthM, line: straightRoadLine(x.centerline.map((q) => f.toLocal(q))), privateLane: isPrivateLane(x) }));
  const gov = governing(r.plotLocal, buildPlanes(r.plotLocal, detectFrontage(r.plotLocal, roads, input.frontageOverride), roads, input.roadNetwork ?? buildRoadNetwork(input.roads)), input.options);
  return ceilingAt(gov, toRes(p), Infinity);
}

describe('ground-truth bugs (fixed; regression checks)', () => {
  // BUG 1 (fixed): R17 (MR55 ข้อ 44) takes the plane of the public road NEAREST THE BUILDING. The engine used to build
  // planes only for frontage roads, so a public soi a few metres beyond the plot boundary was ignored and a farther,
  // wider road's plane used instead. Found on The ESSE Sukhumvit 36 (OSM site boundary 13 m from the Soi 36 centreline).
  it('BUG 1: a narrow public road just off the plot boundary governs the height plane next to it', () => {
    // 40 m wide, 70 m deep plot. North edge on the boundary of a 30 m road. A public 8 m soi runs along the
    // south side, its right-of-way 6 m beyond the plot (a strip of other land in between). The plot fronts only
    // the 30 m road, so MR55 ข้อ 45 does not apply: each point takes its nearest road (ข้อ 44).
    const plot: XY[] = [[0, 0], [40, 0], [40, 70], [0, 70]];
    const wide = { id: 'wide-30m', line: [[-100, 85], [140, 85]] as XY[], w: 30 };
    const soiOff = { id: 'soi-8m', line: [[-100, -10], [140, -10]] as XY[], w: 8 }; // boundary at y = -6
    const soiOn = { id: 'soi-8m', line: [[-100, -4], [140, -4]] as XY[], w: 8 }; // boundary on the plot edge
    const p: XY = [20, 1];
    const off = ceilingAtPoint(site(plot, [wide, soiOff]), p);
    const on = ceilingAtPoint(site(plot, [wide, soiOn]), p);
    console.log(`BUG 1 | soi 6 m off the plot: allowed top at (20,1) = ${off.toFixed(1)} m, expected 30 m (was 198 m) | soi on the boundary: ${on.toFixed(1)} m (expected 18 m)`);
    expect(off).toBeCloseTo(2 * (1 + 6 + 8), 0); // 30 m: 2 × distance from p to the soi's far boundary
    expect(on).toBeCloseTo(2 * (1 + 4 + 4), 0); // 18 m with the soi as a frontage
  });

  // BUG 2 (fixed by a warning): frontage tolerance is tied to the assumed width. With a class-default width, a real
  // plot boundary on a wider-than-assumed soi is 'not a frontage'. The engine now warns, naming the width at which
  // the edge would count; R17 no longer depends on it (bug 1).
  it('BUG 2: frontage of a soi depends on its guessed width, and the engine says so', () => {
    const plot: XY[] = [[0, 0], [40, 0], [40, 40], [0, 40]];
    const soi = (w: number) => ({ id: 'soi', line: [[50, -100], [50, 140]] as XY[], w }); // centreline 10 m off
    const run = (w: number) => computeSite(site(plot, [soi(w)]));
    const front = (w: number) => (run(w).ok ? 'frontage' : run(w).issues.map((i) => i.code).join());
    const hint = run(12).issues.find((i) => i.code === 'frontage-width-dependent');
    console.log(`BUG 2 | plot edge 10 m from a soi centreline: width 12 m -> ${front(12)}; width 14 m -> ${front(14)} | warning at 12 m: ${hint?.message}`);
    expect(front(12)).toMatch(/no-frontage/);
    expect(hint?.message).toMatch(/14\.0 m/);
    expect(front(14)).toBe('frontage');
  });
});
