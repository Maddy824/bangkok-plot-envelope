import { describe, it, expect } from 'vitest';
import { buildPlanes, governing, ceilingAt, planeHeight, pieceAt } from './heightPlane';
import { detectFrontage, type LocalRoad } from './frontage';
import type { Ring } from './types';
import { ASSUMPTIONS } from './rules';

const rect = (w: number, h: number): Ring => [[0, 0], [w, 0], [w, h], [0, h]];
const opts = { disabledRules: [] as string[] };

describe('R17 height plane', () => {
  // 30 x 40 plot, Sukhumvit-like 31 m road to the south, centreline 15.5 m from the edge
  const ring = rect(30, 40);
  const roads: LocalRoad[] = [{ id: 's', widthM: 31, line: [[-100, -15.5], [200, -15.5]] }];
  const edges = detectFrontage(ring, roads, undefined);
  const planes = buildPlanes(ring, edges, roads);

  it('one plane per frontage road', () => {
    expect(planes.map((p) => p.roadId)).toEqual(['s']);
  });

  it('h = 2 × distance to the far road boundary', () => {
    // at the plot edge (road boundary): far boundary is 31 m away → 62 m
    expect(planeHeight(planes[0], [10, 0])).toBeCloseTo(62, 6);
    // 10 m into the plot → 82 m
    expect(planeHeight(planes[0], [10, 10])).toBeCloseTo(82, 6);
  });

  it('ceiling with one road is that plane, capped', () => {
    const g = governing(ring, planes, opts);
    expect(ceilingAt(g, [5, 2], Infinity)).toBeCloseTo(66, 6);
    expect(ceilingAt(g, [5, 2], 23)).toBe(23);
  });
});

describe('R18 several roads', () => {
  // corner plot 40 x 30: 31 m road to the south, 8 m soi to the west
  const ring = rect(40, 30);
  const roads: LocalRoad[] = [
    { id: 'main', widthM: 31, line: [[-100, -15.5], [200, -15.5]] },
    { id: 'soi', widthM: 8, line: [[-4, -100], [-4, 200]] },
  ];
  const edges = detectFrontage(ring, roads, undefined);
  const planes = buildPlanes(ring, edges, roads);

  it('detects both frontages', () => {
    expect(edges.map((e) => e.roadId)).toEqual(['main', null, null, 'soi']);
  });

  it('corner with length along the narrower road ≤ 60 m: wider road governs everywhere', () => {
    const g = governing(ring, planes, opts);
    expect(g.widerRoadId).toBe('main');
    // next to the soi, the main-road plane applies: 2 × (31 + 20) = 102 m at y = 20
    expect(ceilingAt(g, [1, 20], Infinity)).toBeCloseTo(102, 6);
  });

  it('with R18 disabled, the nearest road governs per point', () => {
    const g = governing(ring, planes, { disabledRules: ['R18'] });
    expect(g.widerRoadId).toBeNull();
    // (1,20): 1 m from the soi boundary, 20 m from main boundary → soi: 2 × (1 + 8) = 18
    expect(ceilingAt(g, [1, 20], Infinity)).toBeCloseTo(18, 6);
    // (30,2): main nearer → 2 × (2 + 31) = 66
    expect(ceilingAt(g, [30, 2], Infinity)).toBeCloseTo(66, 6);
  });

  it('a long side on the narrower road (> 60 m) falls back to nearest road', () => {
    const long = rect(40, 80);
    const e2 = detectFrontage(long, roads, undefined);
    const g = governing(long, buildPlanes(long, e2, roads), opts);
    expect(g.widerRoadId).toBeNull();
  });
});

describe('R17 nearest public road, frontage or not (MR55 ข้อ 44)', () => {
  // 30 m road on the north edge (boundary on the plot edge). The soi is the ground-truth bug-1 case:
  // an 8 m public soi along the south side, its right-of-way 6 m beyond the plot (other land in between).
  const wide: LocalRoad = { id: 'wide', widthM: 30, line: [[-100, 85], [140, 85]] };
  const soi: LocalRoad = { id: 'soi', widthM: 8, line: [[-100, -10], [140, -10]] };
  const govOf = (ring: Ring, roads: LocalRoad[], o = opts) => governing(ring, buildPlanes(ring, detectFrontage(ring, roads, undefined), roads), o);

  it('a public soi just beyond the plot boundary governs the points nearest to it', () => {
    const ring = rect(40, 70);
    expect(detectFrontage(ring, [wide, soi], undefined).map((e) => e.roadId)).toEqual([null, null, 'wide', null]);
    const g = govOf(ring, [wide, soi]);
    // (20, 1): 1 + 6 + 8 = 15 m to the soi's far boundary -> 30 m (was 198 m from the 30 m road)
    expect(ceilingAt(g, [20, 1], Infinity)).toBeCloseTo(30, 6);
    // (20, 69): 1 + 30 = 31 m to the wide road's far boundary -> 62 m
    expect(ceilingAt(g, [20, 69], Infinity)).toBeCloseTo(62, 6);
    expect(pieceAt(g, [20, 1])!.ruleId).toBe('R17');
  });

  it('MR55 ข้อ 45 (wider road) applies only between roads the plot fronts', () => {
    // 30 m deep: near boundaries 36 m apart and 40 m along the wide road, so ข้อ 45 would hand the plane to the
    // wide road if the plot fronted the soi too. It does not, so the soi still governs near it.
    const ring = rect(40, 30);
    const w2: LocalRoad = { ...wide, line: [[-100, 45], [140, 45]] };
    const g = govOf(ring, [w2, soi]);
    expect(g.widerRoadId).toBeNull();
    expect(ceilingAt(g, [20, 1], Infinity)).toBeCloseTo(30, 6);
    expect(ceilingAt(g, [20, 29], Infinity)).toBeCloseTo(62, 6);
  });

  it(`ignores private lanes, roads more than ${ASSUMPTIONS.planeRoadMaxM} m away and roads whose line would cut through the plot`, () => {
    const ring = rect(40, 70);
    const only = ceilingAt(govOf(ring, [wide]), [20, 1], Infinity);
    expect(only).toBeCloseTo(2 * (69 + 30), 6);
    expect(ceilingAt(govOf(ring, [wide, { ...soi, privateLane: true }]), [20, 1], Infinity)).toBeCloseTo(only, 6);
    const far: LocalRoad = { id: 'far', widthM: 8, line: [[-100, -45], [140, -45]] }; // centreline 45 m off
    expect(ceilingAt(govOf(ring, [wide, far]), [20, 1], Infinity)).toBeCloseTo(only, 6);
    const deadEnd: LocalRoad = { id: 'dead', widthM: 8, line: [[20, -100], [20, -10]] }; // points at the plot
    expect(ceilingAt(govOf(ring, [wide, deadEnd]), [20, 1], Infinity)).toBeCloseTo(only, 6);
  });

  it('corner plot: the wider fronted road governs both frontages; a lane behind still governs near it', () => {
    const ring = rect(40, 30);
    const roads: LocalRoad[] = [
      { id: 'main', widthM: 31, line: [[-100, -15.5], [200, -15.5]] },
      { id: 'soi', widthM: 8, line: [[-4, -100], [-4, 200]] },
      { id: 'lane', widthM: 6, line: [[-100, 40], [200, 40]] }, // near boundary y = 37, 7 m behind the plot
    ];
    const g = govOf(ring, roads);
    expect(g.widerRoadId).toBe('main');
    // next to the soi: the main-road plane (ข้อ 46), 2 × (31 + 20) = 102 m
    expect(ceilingAt(g, [1, 20], Infinity)).toBeCloseTo(102, 6);
    expect(pieceAt(g, [1, 20])!.ruleId).toBe('R18');
    // (20, 29): the lane's near boundary is 8 m away, nearer than main (29 m) or the soi (20 m): 2 × (8 + 6) = 28 m
    expect(ceilingAt(g, [20, 29], Infinity)).toBeCloseTo(28, 6);
    expect(pieceAt(g, [20, 29])!.ruleId).toBe('R17');
  });
});
