import { describe, expect, it } from 'vitest';
import type { Face, Ring, XY, XYZ } from './types';
import { multiArea } from './clip';
import { facadeShade, groundShadows, pointInShadow, prismShadow, shadedShare, solidShadow } from './shadow';
import { sunPosition, type SunPosition } from './sun';

const rect = (x0: number, y0: number, x1: number, y1: number): Ring => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
];
function bbox(m: Ring[][]) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const poly of m)
    for (const r of poly)
      for (const [x, y] of r) {
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
      }
  return { minX, minY, maxX, maxY };
}
const SOUTH45: SunPosition = { azimuthDeg: 180, altitudeDeg: 45 }; // shadow length = height, pointing north

describe('prismShadow', () => {
  it('10×10×30 m tower, sun due south at 45°: shadow reaches 30 m north of its north face', () => {
    const s = prismShadow(rect(0, 0, 10, 10), 0, 30, SOUTH45);
    expect(s).toHaveLength(1);
    const b = bbox(s);
    expect(b.minX).toBeCloseTo(0, 3);
    expect(b.maxX).toBeCloseTo(10, 3);
    expect(b.minY).toBeCloseTo(0, 3);
    expect(b.maxY).toBeCloseTo(40, 3);
    expect(multiArea(s)).toBeCloseTo(400, 1);
  });

  it('sun due east at 45°: shadow of a 10 m tower runs 10 m west', () => {
    const s = prismShadow(rect(0, 0, 10, 10), 0, 10, { azimuthDeg: 90, altitudeDeg: 45 });
    const b = bbox(s);
    expect(b.minX).toBeCloseTo(-10, 3);
    expect(b.maxX).toBeCloseTo(10, 3);
    expect(multiArea(s)).toBeCloseTo(200, 1);
  });

  it('diagonal sun: square swept along (10,10) is a hexagon of area 100 + 14.14² = 300 (side quads of both orientations)', () => {
    const s = prismShadow(rect(0, 0, 10, 10), 0, 10 * Math.SQRT2, { azimuthDeg: 225, altitudeDeg: 45 });
    expect(s).toHaveLength(1);
    expect(s[0]).toHaveLength(1);
    expect(multiArea(s)).toBeCloseTo(300, 0);
    const b = bbox(s);
    expect(b.maxX).toBeCloseTo(20, 2);
    expect(b.maxY).toBeCloseTo(20, 2);
  });

  it('accepts a clockwise footprint', () => {
    const cw = [...rect(0, 0, 10, 10)].reverse();
    expect(multiArea(prismShadow(cw, 0, 30, SOUTH45))).toBeCloseTo(400, 1);
  });

  it('non-convex footprint: the swept shadow can enclose an unshaded courtyard (hole)', () => {
    // U open to the north, with a top bar from the west arm leaving a 2 m gap; sun from the west,
    // shadow 3 m east. Cross-sections: y 0-10 [0,33]; y 10-30 [0,13] ∪ [20,33]; y 30-40 [0,21].
    // Area = 330 + 520 + 210 = 1060; courtyard [13,20]×[10,30] = 140 m² stays lit and is closed off.
    const c: Ring = [[0, 0], [30, 0], [30, 30], [20, 30], [20, 10], [10, 10], [10, 30], [18, 30], [18, 40], [0, 40]];
    const s = prismShadow(c, 0, 3, { azimuthDeg: 270, altitudeDeg: 45 });
    expect(s).toHaveLength(1);
    expect(s[0]).toHaveLength(2);
    expect(multiArea(s)).toBeCloseTo(1060, 0);
    expect(Math.abs(multiArea([[s[0][1]]]))).toBeCloseTo(140, 0);
  });

  it('a raised prism (zBottom > 0) leaves the ground under it lit', () => {
    // box from 10 to 20 m: bottom outline lands 10 m north, top outline 20 m north
    const s = prismShadow(rect(0, 0, 10, 10), 10, 20, SOUTH45);
    const b = bbox(s);
    expect(b.minY).toBeCloseTo(10, 3);
    expect(b.maxY).toBeCloseTo(30, 3);
    expect(multiArea(s)).toBeCloseTo(200, 1);
  });

  it('is empty when the sun is below ~2° or below the horizon, or the prism has no height', () => {
    expect(prismShadow(rect(0, 0, 10, 10), 0, 30, { azimuthDeg: 180, altitudeDeg: 1.5 })).toEqual([]);
    expect(prismShadow(rect(0, 0, 10, 10), 0, 30, { azimuthDeg: 180, altitudeDeg: -10 })).toEqual([]);
    expect(prismShadow(rect(0, 0, 10, 10), 0, 0, SOUTH45)).toEqual([]);
    expect(prismShadow([[0, 0], [1, 1]], 0, 30, SOUTH45)).toEqual([]);
  });

  it('just above the cut-off it still draws (long shadow)', () => {
    const s = prismShadow(rect(0, 0, 10, 10), 0, 10, { azimuthDeg: 180, altitudeDeg: 2.5 });
    expect(bbox(s).maxY).toBeCloseTo(10 + 10 / Math.tan((2.5 * Math.PI) / 180), 1);
  });
});

// Closed solid as planar faces, like Envelope.faces.
function boxFaces(x0: number, y0: number, x1: number, y1: number, h: number): Face[] {
  const f = (pts: XYZ[], kind: Face['kind'], isBase = false): Face => ({ points: pts, kind, ruleId: null, isBase });
  return [
    f([[x0, y0, 0], [x0, y1, 0], [x1, y1, 0], [x1, y0, 0]], 'roof', true),
    f([[x0, y0, h], [x1, y0, h], [x1, y1, h], [x0, y1, h]], 'roof'),
    f([[x0, y0, 0], [x1, y0, 0], [x1, y0, h], [x0, y0, h]], 'wall'),
    f([[x1, y0, 0], [x1, y1, 0], [x1, y1, h], [x1, y0, h]], 'wall'),
    f([[x1, y1, 0], [x0, y1, 0], [x0, y1, h], [x1, y1, h]], 'wall'),
    f([[x0, y1, 0], [x0, y0, 0], [x0, y0, h], [x0, y1, h]], 'wall'),
  ];
}
// Wedge: 20 m wall on the south edge (y = 0), roof sloping down to the ground at y = 10.
const WEDGE: Face[] = [
  { points: [[0, 0, 0], [0, 10, 0], [10, 10, 0], [10, 0, 0]], kind: 'roof', ruleId: null, isBase: true },
  { points: [[0, 0, 0], [10, 0, 0], [10, 0, 20], [0, 0, 20]], kind: 'wall', ruleId: null },
  { points: [[0, 0, 20], [10, 0, 20], [10, 10, 0], [0, 10, 0]], kind: 'slope', ruleId: 'R17' },
  { points: [[0, 0, 0], [0, 0, 20], [0, 10, 0]], kind: 'wall', ruleId: null },
  { points: [[10, 0, 0], [10, 10, 0], [10, 0, 20]], kind: 'wall', ruleId: null },
];

describe('solidShadow', () => {
  it('box faces give the same shadow as the prism (10×10×30, sun south 45°)', () => {
    const s = solidShadow(boxFaces(0, 0, 10, 10, 30), SOUTH45);
    expect(s).toHaveLength(1);
    expect(bbox(s).maxY).toBeCloseTo(40, 3);
    expect(multiArea(s)).toBeCloseTo(400, 1);
  });

  it('sloped roof, sun from the south: the 20 m edge lands at y = 20, slope points at 20 − y → shadow [0,10]×[0,20]', () => {
    const s = solidShadow(WEDGE, SOUTH45);
    const b = bbox(s);
    expect(b.minY).toBeCloseTo(0, 3);
    expect(b.maxY).toBeCloseTo(20, 3);
    expect(multiArea(s)).toBeCloseTo(200, 1);
  });

  it('same wedge, sun from the north: shadow falls south to y = −20 → [0,10]×[−20,10]', () => {
    const s = solidShadow(WEDGE, { azimuthDeg: 0, altitudeDeg: 45 });
    const b = bbox(s);
    expect(b.minY).toBeCloseTo(-20, 3);
    expect(b.maxY).toBeCloseTo(10, 3);
    expect(multiArea(s)).toBeCloseTo(300, 1);
  });

  it('is empty for no faces or a low sun', () => {
    expect(solidShadow([], SOUTH45)).toEqual([]);
    expect(solidShadow(WEDGE, { azimuthDeg: 180, altitudeDeg: 1 })).toEqual([]);
  });
});

describe('groundShadows', () => {
  const A = { ring: rect(0, 0, 10, 10), zBottom: 0, zTop: 30 }; // shadow [0,10]×[0,40]
  const B = { ring: rect(0, 20, 10, 30), zBottom: 0, zTop: 10 }; // shadow [0,10]×[20,40], inside A's
  const C = { ring: rect(50, 0, 60, 10), zBottom: 0, zTop: 10 }; // shadow [50,60]×[0,20]

  it('unions overlapping shadows and keeps separate ones apart', () => {
    const s = groundShadows([A, B, C], SOUTH45);
    expect(s).toHaveLength(2);
    expect(multiArea(s)).toBeCloseTo(600, 1);
  });

  it('with an area of interest, drops prisms whose shadow cannot reach it', () => {
    // AOI just north of C: only C's shadow (to y = 20) can reach it; A's ends at x = 10.
    const s = groundShadows([A, B, C], SOUTH45, rect(52, 15, 58, 25));
    expect(s).toHaveLength(1);
    expect(multiArea(s)).toBeCloseTo(200, 1);
    expect(groundShadows([A, B, C], SOUTH45, rect(100, 0, 110, 10))).toEqual([]);
  });

  it('many prisms (batched union): 7×7 grid of 10 m cubes at 15 m spacing merges into 7 strips of 10×110 m', () => {
    // each shadow is [x, x+10]×[y, y+20]; 20 > 15 so a column chains into one strip from y 0 to 110,
    // columns stay 5 m apart → 7 polygons, 7 × 1100 = 7700 m²
    const grid = [];
    for (let i = 0; i < 7; i++)
      for (let j = 0; j < 7; j++) grid.push({ ring: rect(15 * i, 15 * j, 15 * i + 10, 15 * j + 10), zBottom: 0, zTop: 10 });
    const s = groundShadows(grid, SOUTH45);
    expect(s).toHaveLength(7);
    expect(multiArea(s)).toBeCloseTo(7700, 0);
    for (const poly of s) expect(bbox([poly]).maxY - bbox([poly]).minY).toBeCloseTo(110, 2);
  });

  it('is empty for no prisms or a low sun', () => {
    expect(groundShadows([], SOUTH45)).toEqual([]);
    expect(groundShadows([A, C], { azimuthDeg: 180, altitudeDeg: 1 })).toEqual([]);
  });
});

describe('pointInShadow', () => {
  // 20 m wide, 30 m tall tower whose north face is 10 m south of the point
  const tower = { ring: rect(-10, -30, 10, -10), zBottom: 0, zTop: 30 };

  it('sun south at 45°: shaded while the ray meets the north face below 30 m', () => {
    expect(pointInShadow([0, 0, 0], SOUTH45, [tower])).toBe(true); // ray at the face: z = 10
    expect(pointInShadow([0, 19, 0], SOUTH45, [tower])).toBe(true); // z = 29
    expect(pointInShadow([0, 21, 0], SOUTH45, [tower])).toBe(false); // z = 31, over the roof
    expect(pointInShadow([0, 0, 25], SOUTH45, [tower])).toBe(false); // z = 35
    expect(pointInShadow([30, 0, 0], SOUTH45, [tower])).toBe(false); // ray passes east of the tower
  });

  it('Bangkok: a tower directly south shades a point at the December noon sun but not at the June noon sun', () => {
    const point: XYZ = [0, 0, 1.5];
    const dec = sunPosition(new Date('2026-12-21T05:18:00Z'), 13.7375, 100.5708); // alt ≈ 52.7°, due south
    const jun = sunPosition(new Date('2026-06-21T05:19:00Z'), 13.7375, 100.5708); // alt ≈ 80°, north of zenith
    expect(pointInShadow(point, dec, [tower])).toBe(true);
    expect(pointInShadow(point, jun, [tower])).toBe(false);
  });

  it('a raised slab: low sun passes under it, higher sun hits its far wall, steep sun hits its underside', () => {
    const slab = { ring: rect(-5, -20, 5, -10), zBottom: 10, zTop: 20 };
    expect(pointInShadow([0, 0, 0], { azimuthDeg: 180, altitudeDeg: 10 }, [slab])).toBe(false); // z 1.8..3.5
    expect(pointInShadow([0, 0, 0], { azimuthDeg: 180, altitudeDeg: 30 }, [slab])).toBe(true); // exits far wall at z 11.5
    const canopy = { ring: rect(-5, -20, 5, -10), zBottom: 10, zTop: 11 };
    // standing under the canopy, sun almost overhead: ray enters the underside and leaves through the top
    expect(pointInShadow([0, -15, 0], { azimuthDeg: 180, altitudeDeg: 85 }, [canopy])).toBe(true);
  });

  it('no prisms: lit; sun below the horizon: everything is in shadow', () => {
    expect(pointInShadow([0, 0, 0], SOUTH45, [])).toBe(false);
    expect(pointInShadow([0, 0, 0], { azimuthDeg: 180, altitudeDeg: -3 }, [tower])).toBe(true);
  });
});

describe('facadeShade', () => {
  // Own building [0,10]², neighbour slab to the south: y −30..−20, x −50..60, 25 m tall. Sun south, 45°.
  // Ground floor (mid-height 1.5 m): south face shaded (ray meets slab at z 21.4); north face lit (z 31.6);
  // east/west faces shaded where 1.5 + y + 20 < 25, i.e. y < 3.5 → (10 + 3.5 + 3.5) / 40 = 42.5 %.
  // Floor at 30-33 m: every ray clears the slab → 0 %.
  const slab = { ring: rect(-50, -30, 60, -20), zBottom: 0, zTop: 25 };
  const own = [[rect(0, 0, 10, 10)]];

  it('reports what the neighbours do to the lower floors, not to the upper ones', () => {
    const res = facadeShade(
      [
        { polygons: own, zBottom: 0, zTop: 3 },
        { polygons: own, zBottom: 30, zTop: 33 },
      ],
      SOUTH45,
      [slab],
    );
    expect(res.map((r) => r.floorIndex)).toEqual([0, 1]);
    expect(res[0].shadedPct).toBeGreaterThan(40);
    expect(res[0].shadedPct).toBeLessThan(47.5);
    expect(res[1].shadedPct).toBe(0);
  });

  it('denser sampling converges on the exact 42.5 %', () => {
    const [r] = facadeShade([{ polygons: own, zBottom: 0, zTop: 3 }], SOUTH45, [slab], 10);
    expect(r.shadedPct).toBeCloseTo(42.5, 0);
  });

  it('does not count self-shading: with no neighbours every facade is 0 %', () => {
    const res = facadeShade([{ polygons: own, zBottom: 0, zTop: 3 }], SOUTH45, []);
    expect(res).toEqual([{ floorIndex: 0, shadedPct: 0 }]);
  });

  it('a floor with no polygons reports 0 %', () => {
    expect(facadeShade([{ polygons: [], zBottom: 0, zTop: 3 }], SOUTH45, [slab])).toEqual([
      { floorIndex: 0, shadedPct: 0 },
    ]);
  });
});

describe('shadedShare', () => {
  const plot = rect(0, 0, 10, 10);
  it('is the covered fraction of the area', () => {
    expect(shadedShare(plot, [[rect(0, 0, 5, 10)]])).toBeCloseTo(0.5, 6);
    expect(shadedShare([...plot].reverse(), [[rect(0, 0, 5, 10)]])).toBeCloseTo(0.5, 6);
    expect(shadedShare(plot, [[rect(-5, -5, 20, 20)]])).toBeCloseTo(1, 6);
  });
  it('does not double count overlapping shadows', () => {
    expect(shadedShare(plot, [[rect(0, 0, 6, 10)], [rect(4, 0, 10, 10)]])).toBeCloseTo(1, 6);
  });
  it('respects holes in a shadow', () => {
    expect(shadedShare(plot, [[rect(0, 0, 10, 10), [...rect(2, 2, 4, 4)].reverse()]])).toBeCloseTo(0.96, 6);
  });
  it('is 0 with no shadow or a shadow elsewhere', () => {
    expect(shadedShare(plot, [])).toBe(0);
    expect(shadedShare(plot, [[rect(20, 20, 30, 30)]])).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Performance. Local budgets are the real guard (live scrubbing of the time slider);
// shared CI runners are ~3x slower and noisy, so they get 3x. Best of 5 warmed-up runs: the guard is
// against algorithmic regressions, and contention (full parallel suite: medians up to 24 ms vs 7 ms alone)
// only ever adds time.
const CI = !!process.env.CI;

function lcg(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}
/** n neighbour blocks within ±150 m (a 300 m square), avoiding the centre 40 m, mixed shapes. */
function neighbourhood(n: number) {
  const rnd = lcg(42);
  const out: { ring: Ring; zBottom: number; zTop: number }[] = [];
  while (out.length < n) {
    const cx = -150 + 300 * rnd();
    const cy = -150 + 300 * rnd();
    if (Math.abs(cx) < 40 && Math.abs(cy) < 40) continue;
    const w = 6 + 10 * rnd();
    const d = 6 + 10 * rnd();
    const h = 4 + 76 * rnd() ** 2;
    let ring: Ring;
    if (out.length % 3 === 0) {
      // L-shape (non-convex)
      ring = [[cx, cy], [cx + w, cy], [cx + w, cy + d / 2], [cx + w / 2, cy + d / 2], [cx + w / 2, cy + d], [cx, cy + d]];
    } else {
      const a = rnd() * Math.PI;
      const c = Math.cos(a), s = Math.sin(a);
      ring = ([[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]] as XY[]).map(
        ([x, y]) => [cx + x * c - y * s, cy + x * s + y * c] as XY,
      );
    }
    out.push({ ring, zBottom: 0, zTop: h });
  }
  return out;
}
function best5(fn: () => void) {
  fn();
  fn();
  const t: number[] = [];
  for (let k = 0; k < 5; k++) {
    const t0 = performance.now();
    fn();
    t.push(performance.now() - t0);
  }
  return Math.min(...t);
}
const AFTERNOON: SunPosition = { azimuthDeg: 250, altitudeDeg: 30 };

describe('performance', () => {
  const groundBudget = CI ? 45 : 15;
  // 30° afternoon sun, and a 10° late-afternoon sun where the shadows (up to 450 m) all overlap
  for (const sun of [AFTERNOON, { azimuthDeg: 250, altitudeDeg: 10 }]) {
    it(`groundShadows: 400 prisms within 300 m, sun at ${sun.altitudeDeg}°, best of 5 < ${groundBudget} ms`, () => {
      const prisms = neighbourhood(400);
      let s: Ring[][] = [];
      const ms = best5(() => {
        s = groundShadows(prisms, sun);
      });
      expect(s.length).toBeGreaterThan(0);
      expect(ms).toBeLessThan(groundBudget);
    });
  }

  const facadeBudget = CI ? 90 : 30;
  it(`facadeShade: 40 floors × 300 prisms, best of 5 < ${facadeBudget} ms`, () => {
    const prisms = neighbourhood(300);
    const plate = [[rect(-15, -15, 15, 15)]];
    const floors = Array.from({ length: 40 }, (_, k) => ({ polygons: plate, zBottom: k * 3.2, zTop: (k + 1) * 3.2 }));
    let res: { floorIndex: number; shadedPct: number }[] = [];
    const ms = best5(() => {
      res = facadeShade(floors, AFTERNOON, prisms);
    });
    expect(res).toHaveLength(40);
    // dense 4-80 m neighbourhood at 30° sun: the ground floor is partly shaded, the 125 m top floor is not
    expect(res[0].shadedPct).toBeGreaterThan(res[39].shadedPct);
    expect(res[39].shadedPct).toBe(0);
    expect(ms).toBeLessThan(facadeBudget);
  });
});
