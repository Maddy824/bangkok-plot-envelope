import { describe, it, expect } from 'vitest';
import { detectFrontage, type LocalRoad } from './frontage';
import { roadSetback, edgeDistances, setbackFootprint, multiArea } from './setbacks';
import { distToSegment } from './polygon';
import type { Ring } from './types';

const rect = (w: number, h: number): Ring => [[0, 0], [w, 0], [w, h], [0, h]];
// a road running east-west along y = -c (centreline), width W
const road = (id: string, W: number, c: number): LocalRoad => ({ id, widthM: W, line: [[-100, -c], [200, -c]] });

describe('frontage detection', () => {
  it('tags the edge facing the road', () => {
    const f = detectFrontage(rect(30, 40), [road('s', 31, 15.5)]);
    expect(f.map((x) => x.roadId)).toEqual(['s', null, null, null]);
    expect(f[0].centerlineDistM).toBeCloseTo(15.5, 6);
  });

  it('ignores a road too far away', () => {
    const f = detectFrontage(rect(30, 40), [road('s', 8, 20)]);
    expect(f.every((x) => x.roadId === null)).toBe(true);
  });

  it('ignores an edge more than 20° off the road direction', () => {
    const ring: Ring = [[0, 0], [30, 12], [30, 40], [0, 40]]; // edge 0 at ~21.8°
    const f = detectFrontage(ring, [road('s', 10, 5)]);
    expect(f[0].roadId).toBeNull();
  });

  it('retains every measured road stretch for setbacks', () => {
    const f = detectFrontage(rect(30, 40), [road('s', 31, 15.5),road('narrow',2,1)]);
    expect(f[0].roadId).toBe('narrow');
    expect(f[0].frontageSpans?.map(s=>s.roadId)).toEqual(['narrow','s']);
    expect(edgeDistances(f.map(e=>({...e,widthM:e.roadId==='narrow'?2:null})), 'lowrise', 12, {disabledRules:[],blankWallEdges:[]} )[0]).toBeCloseTo(5);
  });
});

describe('R14 road setback', () => {
  it('W < 10: 6 m from centreline', () => {
    expect(roadSetback(6, 3)).toBeCloseTo(3);
    expect(roadSetback(8, 7)).toBe(0);
  });
  it('10 ≤ W ≤ 20: W/10 from the road boundary', () => {
    expect(roadSetback(12, 6)).toBeCloseTo(1.2);
    expect(roadSetback(20, 10)).toBeCloseTo(2);
    expect(roadSetback(10, 5)).toBeCloseTo(1);
  });
  it('W > 20: 2 m from the road boundary', () => {
    expect(roadSetback(31, 15.5)).toBeCloseTo(2);
    expect(roadSetback(31, 20)).toBe(0);
  });
});

describe('edgeDistances', () => {
  const edges = [
    { roadId: 's', centerlineDistM: 15.5, widthM: 31 },
    { roadId: null, centerlineDistM: null, widthM: null },
    { roadId: null, centerlineDistM: null, widthM: null },
    { roadId: null, centerlineDistM: null, widthM: null },
  ];
  const opts = { disabledRules: [] as string[], blankWallEdges: [] as number[] };
  it('low-rise below 9 m: 2 m sides', () => {
    expect(edgeDistances(edges, 'lowrise', 9, opts)).toEqual([2, 2, 2, 2]);
  });
  it('low-rise above 9 m: 3 m sides', () => {
    expect(edgeDistances(edges, 'lowrise', 23, opts)).toEqual([2, 3, 3, 3]);
  });
  it('blank walls: 1 m to 15 m, 2 m above', () => {
    const o = { ...opts, blankWallEdges: [2] };
    expect(edgeDistances(edges, 'lowrise', 15, o)[2]).toBe(1);
    expect(edgeDistances(edges, 'lowrise', 23, o)[2]).toBe(2);
  });
  it('high-rise: 6 m everywhere', () => {
    expect(edgeDistances(edges, 'highrise', 100, opts)).toEqual([6, 6, 6, 6]);
  });
  it('disabling R23 falls back to the low-rise values', () => {
    expect(edgeDistances(edges, 'highrise', 100, { ...opts, disabledRules: ['R23'] })).toEqual([2, 3, 3, 3]);
  });
  it('disabling R14 zeroes the road edge', () => {
    expect(edgeDistances(edges, 'lowrise', 23, { ...opts, disabledRules: ['R14'] })[0]).toBe(0);
  });
});

/** min over result vertices of (distance to edge i − d_i) */
function minSlack(plot: Ring, d: number[], polys: Ring[][]): number {
  let worst = Infinity;
  for (const poly of polys)
    for (const ring of poly)
      for (const p of ring)
        for (let i = 0; i < plot.length; i++) {
          if (d[i] <= 0) continue;
          const s = distToSegment(p, plot[i], plot[(i + 1) % plot.length]) - d[i];
          worst = Math.min(worst, s);
        }
  return worst;
}

describe('setbackFootprint', () => {
  it('rectangle 30 x 40 with 2/3/3/3 gives 24 x 35', () => {
    const fp = setbackFootprint(rect(30, 40), [2, 3, 3, 3]);
    expect(fp.length).toBe(1);
    expect(multiArea(fp)).toBeCloseTo(24 * 35, 1);
  });

  it('L-shape with 6 m all round keeps an L', () => {
    const L: Ring = [[0, 0], [40, 0], [40, 20], [20, 20], [20, 50], [0, 50]];
    const d = L.map(() => 6);
    const fp = setbackFootprint(L, d);
    expect(fp.length).toBe(1);
    // L arms: (28 x 8) + (8 x 38) - overlap 8x8 = 224 + 304 - 64 = 464, minus the reflex mitre (mitre is conservative)
    expect(multiArea(fp)).toBeLessThanOrEqual(464 + 0.01);
    expect(multiArea(fp)).toBeGreaterThan(400);
    expect(minSlack(L, d, fp)).toBeGreaterThan(-0.001);
  });

  it('flag lot with a 4 m access strip: the strip vanishes, the body remains', () => {
    const flag: Ring = [[0, 0], [4, 0], [4, 30], [30, 30], [30, 60], [-20, 60], [-20, 30], [0, 30]];
    const d = flag.map(() => 3);
    const fp = setbackFootprint(flag, d);
    expect(fp.length).toBe(1);
    for (const p of fp[0][0]) expect(p[1]).toBeGreaterThan(30);
    expect(minSlack(flag, d, fp)).toBeGreaterThan(-0.001);
  });

  it('U-shape with a narrow notch splits or keeps arms and respects every edge', () => {
    const U: Ring = [[0, 0], [60, 0], [60, 50], [40, 50], [40, 15], [20, 15], [20, 50], [0, 50]];
    const d = [6, 3, 3, 3, 3, 3, 3, 3];
    const fp = setbackFootprint(U, d);
    expect(multiArea(fp)).toBeGreaterThan(500);
    expect(minSlack(U, d, fp)).toBeGreaterThan(-0.001);
  });

  it('thin 8 x 200 plot with 6 m all round is empty', () => {
    expect(setbackFootprint(rect(8, 200), [6, 6, 6, 6])).toEqual([]);
  });

  it('acute triangle respects distances (property)', () => {
    const tri: Ring = [[0, 0], [100, 0], [100, 12]];
    const d = [2, 3, 3];
    const fp = setbackFootprint(tri, d);
    expect(multiArea(fp)).toBeGreaterThan(0);
    expect(minSlack(tri, d, fp)).toBeGreaterThan(-0.001);
  });

  it('random star polygons respect d_i − 1 mm (property)', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let t = 0; t < 25; t++) {
      const n = 5 + Math.floor(rnd() * 12);
      const ring: Ring = [];
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2;
        const r = 25 + rnd() * 35;
        ring.push([r * Math.cos(a), r * Math.sin(a)]);
      }
      const d = ring.map(() => [0, 1, 2, 3, 6][Math.floor(rnd() * 5)]);
      const fp = setbackFootprint(ring, d);
      expect(minSlack(ring, d, fp)).toBeGreaterThan(-0.001);
    }
  });
});
