import { describe, it, expect } from 'vitest';
import { buildPlanes, governing, ceilingAt, planeHeight } from './heightPlane';
import { detectFrontage, type LocalRoad } from './frontage';
import type { Ring } from './types';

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
