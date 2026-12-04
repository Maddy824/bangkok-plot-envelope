// Minimal reproductions of the suspected tool bugs found by the ground-truth runs.
// Each test asserts the CURRENT behaviour and prints expected vs actual, so it passes today and
// starts failing (to be updated) once the engine is fixed.
// npx vitest run --config scripts/ground-truth/vitest.config.ts bugs
import { describe, expect, it } from 'vitest';
import { computeSite, type LngLat, type RoadInput, type SiteInput, type XY } from '../../src/engine';
import { makeFrame } from '../../src/engine/geo';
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
  const roads = input.roads.map((x) => ({ id: x.id, widthM: x.widthM, line: x.centerline.map((q) => f.toLocal(q)) }));
  const gov = governing(r.plotLocal, buildPlanes(r.plotLocal, r.edges, roads), input.options);
  return ceilingAt(gov, toRes(p), Infinity);
}

describe('suspected bugs (current behaviour)', () => {
  // BUG 1: R17 (MR55 ข้อ 44) takes the plane of the public road NEAREST THE BUILDING, but the engine builds
  // planes only for roads it detects as a frontage (heightPlane.ts buildPlanes: `if (!fr.length) continue`),
  // and frontage needs the edge within W/2 + 3 m of the centreline (frontage.ts). A public soi a few metres
  // beyond the plot boundary is ignored, and the plane of a farther, wider road is used instead.
  // Found on The ESSE Sukhumvit 36: OSM site boundary 13 m from the Soi 36 centreline (12 m class default).
  it('BUG 1: a narrow public road just off the plot boundary is ignored by the height plane', () => {
    // 40 m wide, 70 m deep plot. North edge on the boundary of a 30 m road. A public 8 m soi runs along the
    // south side, its right-of-way 6 m beyond the plot (a strip of other land in between). The roads are
    // 76 m apart (> 60 m), so MR55 ข้อ 45 does not hand the plane to the wider road: each point takes its
    // nearest road (ข้อ 44).
    const plot: XY[] = [[0, 0], [40, 0], [40, 70], [0, 70]];
    const wide = { id: 'wide-30m', line: [[-100, 85], [140, 85]] as XY[], w: 30 };
    const soiOff = { id: 'soi-8m', line: [[-100, -10], [140, -10]] as XY[], w: 8 }; // boundary at y = -6
    const soiOn = { id: 'soi-8m', line: [[-100, -4], [140, -4]] as XY[], w: 8 }; // boundary on the plot edge
    const p: XY = [20, 1];
    const off = ceilingAtPoint(site(plot, [wide, soiOff]), p);
    const on = ceilingAtPoint(site(plot, [wide, soiOn]), p);
    const expectedOff = 2 * (1 + 10 + 4); // 30 m: 2 × distance from p to the soi's far boundary
    console.log(`BUG 1 | soi 6 m off the plot: allowed top at (20,1) = ${off.toFixed(1)} m, expected ${expectedOff} m | soi on the boundary: ${on.toFixed(1)} m (expected 18 m)`);
    expect(off).toBeCloseTo(2 * (84 + 15), 0); // current: 198 m from the 30 m road, 84 m away
    expect(on).toBeCloseTo(2 * (1 + 4 + 4), 0); // 18 m once the soi is a frontage
  });

  // BUG 2 (robustness, same root): frontage tolerance is tied to the assumed width. With a class-default
  // width, a real plot boundary on a wider-than-assumed soi is 'not a frontage', so R14, R17 and R24 drop that
  // soi silently. On The ESSE the only frontage left was the 35 m tip on Sukhumvit Road.
  it('BUG 2: frontage of a soi depends on its guessed width', () => {
    const plot: XY[] = [[0, 0], [40, 0], [40, 40], [0, 40]];
    const soi = (w: number) => ({ id: 'soi', line: [[50, -100], [50, 140]] as XY[], w }); // centreline 10 m off
    const front = (w: number) => {
      const r = computeSite(site(plot, [soi(w)]));
      return r.ok ? 'frontage' : r.issues.map((i) => i.code).join();
    };
    console.log(`BUG 2 | plot edge 10 m from a soi centreline: width 12 m -> ${front(12)}; width 14 m -> ${front(14)}; width 16 m -> ${front(16)}`);
    expect(front(12)).toBe('no-frontage');
    expect(front(14)).toBe('frontage');
  });
});
