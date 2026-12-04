import { describe, expect, it } from 'vitest';
import { centroidOf, floorBands, frontageStrips } from './summary';

describe('frontage strip', () => {
  // CCW square plot, 30 m; edge 0 runs along the south side (y = 0) and fronts a road.
  const plot: [number, number][] = [
    [0, 0],
    [30, 0],
    [30, 30],
    [0, 30],
  ];

  it('is a 10 m deep strip on the street side (outside the plot) of each frontage edge', () => {
    const strips = frontageStrips(plot, [{ index: 0, roadId: 'soi' }, { index: 1, roadId: null }], 10);
    expect(strips).toHaveLength(1);
    const ys = strips[0].map((p) => p[1]);
    expect(Math.min(...ys)).toBeCloseTo(-10);
    expect(Math.max(...ys)).toBeCloseTo(0);
    const xs = strips[0].map((p) => p[0]);
    expect(Math.min(...xs)).toBeCloseTo(0);
    expect(Math.max(...xs)).toBeCloseTo(30);
  });

  it('works for a clockwise ring too (strip still outside)', () => {
    const cw = [...plot].reverse();
    // reversed: edge 2 runs (30,0) -> (0,0)
    const strips = frontageStrips(cw, [{ index: 2, roadId: 'soi' }], 10);
    expect(Math.min(...strips[0].map((p) => p[1]))).toBeCloseTo(-10);
  });

  it('none without a frontage', () => {
    expect(frontageStrips(plot, [], 10)).toEqual([]);
  });
});

describe('floor bands', () => {
  it('groups consecutive floors of similar shade into one line, numbered from 1 at the ground floor', () => {
    const rows = [100, 92, 88, 75, 71, 70, 40, 35, 10, 0].map((shadedPct, floorIndex) => ({ floorIndex, shadedPct }));
    expect(floorBands(rows)).toEqual([
      { from: 1, to: 6, minPct: 70, maxPct: 100, level: 'most' },
      { from: 7, to: 8, minPct: 35, maxPct: 40, level: 'part' },
      { from: 9, to: 10, minPct: 0, maxPct: 10, level: 'little' },
    ]);
  });

  it('a single floor is its own band', () => {
    expect(floorBands([{ floorIndex: 0, shadedPct: 50 }])).toEqual([{ from: 1, to: 1, minPct: 50, maxPct: 50, level: 'part' }]);
  });
});

describe('centroid', () => {
  it('is the area-weighted centre of a multipolygon, holes subtracted', () => {
    const sq = (x0: number, y0: number, s: number): [number, number][] => [
      [x0, y0],
      [x0 + s, y0],
      [x0 + s, y0 + s],
      [x0, y0 + s],
    ];
    expect(centroidOf([[sq(0, 0, 10)]])).toEqual([5, 5]);
    // two equal squares: midway
    const c = centroidOf([[sq(0, 0, 10)], [sq(20, 0, 10)]])!;
    expect(c[0]).toBeCloseTo(15);
    expect(centroidOf([])).toBeNull();
  });
});
