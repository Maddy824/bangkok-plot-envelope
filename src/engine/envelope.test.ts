import { describe, it, expect } from 'vitest';
import { buildEnvelope, type EnvContext } from './envelope';
import { detectFrontage, type LocalRoad } from './frontage';
import { buildPlanes, governing } from './heightPlane';
import { multiArea } from './clip';
import type { Ring, Face } from './types';

const rect = (w: number, h: number): Ring => [[0, 0], [w, 0], [w, h], [0, h]];

function ctx(ring: Ring, roads: LocalRoad[], disabled: string[] = [], gfaCap = 8 * 1200): EnvContext {
  const opts = { disabledRules: disabled, blankWallEdges: [] as number[] };
  const edges = detectFrontage(ring, roads, undefined);
  const gov = governing(ring, disabled.includes('R17') ? [] : buildPlanes(ring, edges, roads), opts);
  const widths = new Map(roads.map((r) => [r.id, r.widthM]));
  return { ring, edges: edges.map((e) => ({ ...e, widthM: e.roadId ? widths.get(e.roadId)! : null })), gov, opts, gfaCap };
}

/** Closed-solid check: signed volume from the divergence theorem equals the computed volume. */
function divergenceVolume(faces: Face[]): number {
  // sum over faces of (1/3) ∫ p·n dA = (1/6) Σ triangles det(a,b,c), needs outward orientation;
  // faces are not guaranteed oriented, so we use |Σ z-projected| per face instead:
  // V = Σ_faces ∫ z n_z dA  (n_z sign from orientation of top vs bottom)
  let v = 0;
  for (const f of faces) {
    if (f.kind === 'wall') continue;
    const pts = f.points;
    let a = 0;
    let zs = 0;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const q = pts[(i + 1) % pts.length];
      a += (p[0] * q[1] - q[0] * p[1]) / 2;
    }
    for (const p of pts) zs += p[2];
    // planar face: mean of vertex z is exact for triangles only; envelope faces are triangulated when not triangles
    const isBase = (f as Face & { isBase?: boolean }).isBase === true;
    if (pts.length === 3) v += (isBase ? -1 : 1) * Math.abs(a) * (zs / 3);
  }
  return v;
}

describe('envelope on a 30 x 40 m plot fronting a 31 m road (Sukhumvit-like)', () => {
  const roads: LocalRoad[] = [{ id: 's', widthM: 31, line: [[-100, -15.5], [200, -15.5]] }];
  const c = ctx(rect(30, 40), roads);

  it('low-rise: small-building R14 tier to 8 m, then 2 m road setback and R21 tiers', () => {
    const env = buildEnvelope(c, 'lowrise');
    expect(env.envelope.empty).toBe(false);
    expect(env.envelope.tiers.map((t) => [t.zFrom, t.zTo])).toEqual([[0, 8], [8, 9], [9, 23]]);
    // 26 × 38 = 988 (small); 26 × 36 = 936; 24 × 35 = 840
    expect(multiArea(env.envelope.tiers[0].polygons)).toBeCloseTo(988, 1);
    expect(multiArea(env.envelope.tiers[1].polygons)).toBeCloseTo(936, 1);
    expect(multiArea(env.envelope.tiers[2].polygons)).toBeCloseTo(840, 1);
    // plane at the 2 m line is 2 × (31 + 2) = 66 m > 23 → flat; volume = 988·8 + 936·1 + 840·14 = 20,600 m³
    expect(env.envelope.volumeM3).toBeCloseTo(20600, 0);
    expect(env.envelope.maxHeightM).toBe(23);
  });

  it('high-rise: 6 m all round, plane 74 m at the front rising to the display cap', () => {
    const env = buildEnvelope(c, 'highrise');
    expect(env.envelope.tiers.length).toBe(1);
    // 18 × 28 = 504
    expect(multiArea(env.envelope.tiers[0].polygons)).toBeCloseTo(504, 1);
    // display cap: GFA cap 9,600 / 300 m² plates = 32 floors → 4.5 + 31 × 3 + 1.5 = 99 m
    expect(env.envelope.maxHeightM).toBeCloseTo(99, 6);
    // V = 18 × [∫_6^18.5 2(y+31) dy + 99 × 15.5] = 18 × 2,615.75 = 47,083.5 m³
    expect(env.envelope.volumeM3).toBeCloseTo(47083.5, 0);
    expect(env.envelope.faces.some((f) => f.kind === 'slope' && f.ruleId === 'R17')).toBe(true);
  });

  it('faces form a closed solid whose top/bottom integral equals the volume', () => {
    for (const regime of ['lowrise', 'highrise'] as const) {
      const env = buildEnvelope(c, regime);
      expect(divergenceVolume(env.envelope.faces)).toBeCloseTo(env.envelope.volumeM3, 0);
      const walls = env.envelope.faces.filter((f) => f.kind === 'wall');
      expect(walls.length).toBeGreaterThan(3);
    }
  });

  it('wall area of the low-rise solid includes the 9 m step', () => {
    const env = buildEnvelope(c, 'lowrise');
    const stepWalls = env.envelope.faces.filter((f) => f.kind === 'wall' && f.points.every((p) => p[2] >= 9 - 1e-9));
    expect(stepWalls.length).toBeGreaterThan(0);
  });

  it('regionAt shrinks with height and is empty above the cap', () => {
    const env = buildEnvelope(c, 'lowrise');
    expect(multiArea(env.regionAt(5))).toBeCloseTo(988, 1);
    expect(multiArea(env.regionAt(5, 6.5, true))).toBeCloseTo(936, 1); // a tall building’s ground plate
    expect(multiArea(env.regionAt(20))).toBeCloseTo(840, 1);
    expect(env.regionAt(23.5)).toEqual([]);
  });

  it('disabling R23 grows the high-rise envelope', () => {
    const a = buildEnvelope(c, 'highrise').envelope.volumeM3;
    const b = buildEnvelope(ctx(rect(30, 40), roads, ['R23']), 'highrise').envelope.volumeM3;
    expect(b).toBeGreaterThan(a);
  });

  it('disabling R14 grows the low-rise envelope', () => {
    const a = buildEnvelope(c, 'lowrise').envelope.volumeM3;
    const b = buildEnvelope(ctx(rect(30, 40), roads, ['R14']), 'lowrise').envelope.volumeM3;
    expect(b).toBeGreaterThan(a);
  });
});

describe('envelope on a 6 m soi', () => {
  // edge on the soi boundary: c = 3 → R14 setback 6 − 3 = 3 m; plane at the edge = 2 × 6 = 12 m
  const roads: LocalRoad[] = [{ id: 'soi', widthM: 6, line: [[-100, -3], [200, -3]] }];
  const c = ctx(rect(30, 40), roads);
  it('the height plane cuts the low-rise envelope near the soi', () => {
    const env = buildEnvelope(c, 'lowrise');
    // at y = 3 (setback line) the plane is 2 × (3 + 6) = 18 m < 23
    expect(env.ceiling([10, 3], 23)).toBeCloseTo(18, 6);
    expect(env.envelope.faces.some((f) => f.kind === 'slope')).toBe(true);
    // the 23 m cap is reached where 2(y + 6) = 23 → y = 5.5
    expect(multiArea(env.regionAt(23))).toBeLessThan(multiArea(env.regionAt(9)));
  });
});

describe('empty envelope', () => {
  it('thin 8 × 200 plot: high-rise envelope is empty with a reason naming the rules', () => {
    const ring: Ring = [[0, 0], [8, 0], [8, 200], [0, 200]];
    const roads: LocalRoad[] = [{ id: 's', widthM: 12, line: [[-100, -6], [200, -6]] }];
    const env = buildEnvelope(ctx(ring, roads, [], 8 * 1600), 'highrise');
    expect(env.envelope.empty).toBe(true);
    expect(env.envelope.emptyReason).toMatch(/R23/);
    expect(env.envelope.volumeM3).toBe(0);
  });
});

describe('face orientation (needed for back-face culling in the 3D view)', () => {
  const roads: LocalRoad[] = [{ id: 's', widthM: 31, line: [[-100, -15.5], [200, -15.5]] }];
  const c = ctx(rect(30, 40), roads);
  const newell = (p: Face['points']) => {
    let nx = 0, ny = 0, nz = 0;
    for (let i = 0; i < p.length; i++) {
      const a = p[i], b = p[(i + 1) % p.length];
      nx += (a[1] - b[1]) * (a[2] + b[2]);
      ny += (a[2] - b[2]) * (a[0] + b[0]);
      nz += (a[0] - b[0]) * (a[1] + b[1]);
    }
    return [nx, ny, nz];
  };
  // Both solids are star-shaped about a point on the plot's central axis just above the ground,
  // so an outward normal always has a positive dot product with (face centroid − that point).
  for (const regime of ['lowrise', 'highrise'] as const) {
    it(`every ${regime} face normal points out of the solid`, () => {
      const env = buildEnvelope(c, regime).envelope;
      const ref = [15, 20, 1];
      const inward = env.faces.filter((f) => {
        const n = newell(f.points);
        const k = f.points.length;
        const cen = [0, 1, 2].map((i) => f.points.reduce((s, q) => s + q[i], 0) / k);
        return n[0] * (cen[0] - ref[0]) + n[1] * (cen[1] - ref[1]) + n[2] * (cen[2] - ref[2]) <= 0;
      });
      expect(inward.map((f) => f.kind)).toEqual([]);
    });
  }
});
