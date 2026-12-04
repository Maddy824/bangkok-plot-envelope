import { describe, it, expect } from 'vitest';
import { computeSite } from './index';
import { makeFrame } from './geo';
import { distToSegment } from './polygon';
import { multiArea, multiDifference } from './clip';
import type { LngLat, RoadInput, SiteInput, XY, Design, SiteResult } from './types';

// Phrom Phong, Sukhumvit 39–49
const F = makeFrame([100.5708, 13.7375]);
const ll = (pts: XY[]): LngLat[] => pts.map((p) => F.toLngLat(p));
const rectXY = (w: number, h: number): XY[] => [[0, 0], [w, 0], [w, h], [0, h]];
const roadEW = (id: string, W: number, y: number): RoadInput => ({ id, name: id, centerline: ll([[-200, y], [300, y]]), widthM: W, widthSource: 'user' });
const roadNS = (id: string, W: number, x: number): RoadInput => ({ id, name: id, centerline: ll([[x, -200], [x, 300]]), widthM: W, widthSource: 'user' });

function input(plot: XY[], roads: RoadInput[], over: Partial<SiteInput> = {}, disabled: string[] = []): SiteInput {
  return {
    plot: ll(plot),
    roads,
    buildingType: 'condo',
    zoneCode: 'ย.10-4',
    options: { disabledRules: disabled, farBonusPct: 0, blankWallEdges: [], stationDistanceM: null },
    ...over,
  };
}

function checkDesignInvariants(res: SiteResult, d: Design) {
  const A = res.totals!.plotAreaM2;
  const sum = d.floors.reduce((s, f) => s + f.areaM2, 0);
  expect(d.gfaM2).toBe(sum);
  expect(d.far).toBe(d.gfaM2 / A);
  expect(d.openLandM2).toBe(A - d.footprintM2);
  for (const f of d.floors) expect(f.areaM2).toBeCloseTo(multiArea(f.polygons), 6);
}

function checkFloorsInside(res: SiteResult, d: Design) {
  const env = d.isHighRise || d.id === 'B' ? res.envelopes!.highrise : res.envelopes!.lowrise;
  for (const f of d.floors) {
    // plate inside the setback tier that covers its top (tolerance 1 mm → 1e-3 m² of overhang at most per m)
    const tier = env.tiers.find((t) => f.zTop <= t.zTo + 1e-9) ?? env.tiers[env.tiers.length - 1];
    const outside = multiArea(multiDifference(f.polygons, tier.polygons));
    expect(outside).toBeLessThan(0.01);
  }
}

describe('31 m road rectangle (Sukhumvit-like), 30 × 40 m', () => {
  // edge on the road boundary (centreline 15.5 m south)
  const res = computeSite(input(rectXY(30, 40), [roadEW('sukhumvit', 31, -15.5)]));

  it('computes ok with one frontage', () => {
    expect(res.ok).toBe(true);
    expect(res.edges.filter((e) => e.roadId === 'sukhumvit').length).toBe(1);
  });

  it('totals: A = 1,200 m², GFA cap 9,600, open land 384 (OSR) vs 360 (30%)', () => {
    const t = res.totals!;
    expect(t.plotAreaM2).toBeCloseTo(1200, 1);
    expect(t.gfaCapM2).toBeCloseTo(9600, 0);
    // max(0.04 × 9,600 = 384, 0.30 × 1,200 = 360) = 384 → coverage 816
    expect(t.coverageMaxAtCapM2).toBeCloseTo(816, 0);
    expect(t.bindingNote).toMatch(/R3/);
  });

  it('envelopes: low-rise 23 m, high-rise display cap 99 m', () => {
    expect(res.envelopes!.lowrise.maxHeightM).toBe(23);
    expect(res.envelopes!.lowrise.volumeM3).toBeCloseTo(20184, -1);
    expect(res.envelopes!.highrise.maxHeightM).toBeCloseTo(99, 1);
  });

  it('design A: 7 storeys, roof deck 22.5 m, slab 22 × 35', () => {
    const A = res.designs.find((d) => d.id === 'A')!;
    expect(A.roofDeckM).toBeCloseTo(22.5, 6);
    expect(A.isHighRise).toBe(false);
    expect(A.floors.length).toBe(7);
    expect(A.footprintM2).toBeCloseTo(770, 0);
    checkDesignInvariants(res, A);
    checkFloorsInside(res, A);
    expect(A.checks.find((c) => c.ruleId === 'R19')!.status).toBe('pass');
    expect(A.checks.find((c) => c.ruleId === 'R29')!.status).toBe('pass');
  });

  it('design B: high-rise tower on podium near the FAR cap', () => {
    const B = res.designs.find((d) => d.id === 'B')!;
    expect(B.isHighRise).toBe(true);
    expect(B.gfaM2).toBeLessThanOrEqual(9600 + 1e-6);
    expect(B.gfaM2).toBeGreaterThan(9000);
    checkDesignInvariants(res, B);
    checkFloorsInside(res, B);
    expect(B.checks.find((c) => c.ruleId === 'R29')!.status).toBe('pass');
    expect(B.checks.find((c) => c.ruleId === 'R24')!.status).toBe('pass');
    expect(B.feasible).toBe(true);
  });

  it('every plate vertex is under the height plane (highest point incl. parapet)', () => {
    for (const d of res.designs) {
      const top = d.floors[d.floors.length - 1];
      for (const poly of top.polygons)
        for (const p of poly[0]) {
          // plane of the 31 m road: 2 × (y_from_edge + 31); y measured from the road edge
          expect(d.heightM).toBeLessThanOrEqual(2 * (distToSegment(p, res.plotLocal[0], res.plotLocal[1]) + 31) + 1e-6);
        }
    }
  });

  it('lists rules with sources', () => {
    const r3 = res.rules.find((r) => r.id === 'R3')!;
    expect(r3.clause).toMatch(/ข้อ 17/);
    expect(r3.value).toMatch(/8/);
  });
});

describe('6 m soi rectangle', () => {
  const res = computeSite(input(rectXY(30, 40), [roadEW('soi', 6, -3)]));
  it('low-rise design works; tower fails the R24 road width', () => {
    expect(res.ok).toBe(true);
    const A = res.designs.find((d) => d.id === 'A')!;
    expect(A.gfaM2).toBeGreaterThan(0);
    checkDesignInvariants(res, A);
    checkFloorsInside(res, A);
    const B = res.designs.find((d) => d.id === 'B')!;
    expect(B.checks.find((c) => c.ruleId === 'R24')!.status).toBe('fail');
    expect(B.feasible).toBe(false);
  });
});

describe('concave plots', () => {
  it('L-shape', () => {
    const res = computeSite(input([[0, 0], [60, 0], [60, 25], [25, 25], [25, 60], [0, 60]], [roadEW('r', 12, -6)]));
    expect(res.ok).toBe(true);
    expect(res.envelopes!.lowrise.empty).toBe(false);
    for (const d of res.designs) {
      checkDesignInvariants(res, d);
      checkFloorsInside(res, d);
    }
  });

  it('U-shape', () => {
    const res = computeSite(input([[0, 0], [70, 0], [70, 50], [50, 50], [50, 20], [20, 20], [20, 50], [0, 50]], [roadEW('r', 16, -8)]));
    expect(res.ok).toBe(true);
    for (const d of res.designs) {
      checkDesignInvariants(res, d);
      checkFloorsInside(res, d);
    }
  });

  it('flag lot with a 4 m access strip', () => {
    const plot: XY[] = [[0, 0], [4, 0], [4, 30], [40, 30], [40, 70], [-20, 70], [-20, 30], [0, 30]];
    const res = computeSite(input(plot, [roadEW('soi', 8, -4)]));
    expect(res.ok).toBe(true);
    expect(res.edges[0].roadId).toBe('soi');
    for (const d of res.designs) {
      checkDesignInvariants(res, d);
      checkFloorsInside(res, d);
    }
  });
});

describe('break tests', () => {
  it('very thin 8 × 200 plot: high-rise envelope empty with a reason; no tower', () => {
    const res = computeSite(input(rectXY(8, 200), [roadEW('r', 12, -6)]));
    expect(res.ok).toBe(true);
    expect(res.envelopes!.highrise.empty).toBe(true);
    expect(res.envelopes!.highrise.emptyReason).toMatch(/R23/);
    const B = res.designs.find((d) => d.id === 'B')!;
    expect(B.feasible).toBe(false);
    expect(B.summary).toMatch(/R23|no/i);
  });

  it('tiny 60 m² plot is an error', () => {
    const res = computeSite(input(rectXY(6, 10), [roadEW('r', 12, -6)]));
    expect(res.ok).toBe(false);
    expect(res.issues[0].code).toBe('too-small');
    expect(res.envelopes).toBeNull();
  });

  it('huge plot is an error', () => {
    const res = computeSite(input(rectXY(250, 250), [roadEW('r', 12, -6)]));
    expect(res.ok).toBe(false);
    expect(res.issues.map((i) => i.code)).toContain('too-large');
  });

  it('bow-tie names the crossing edges', () => {
    const res = computeSite(input([[0, 0], [30, 30], [30, 0], [0, 30]], [roadEW('r', 12, -6)]));
    expect(res.ok).toBe(false);
    const i = res.issues.find((x) => x.code === 'self-intersection')!;
    expect(i.edgeIndices).toEqual([0, 2]);
  });

  it('figure-8 sharing a vertex is an error', () => {
    const res = computeSite(input([[0, 0], [20, 0], [20, 20], [40, 20], [40, 40], [20, 40], [20, 20], [0, 20]], [roadEW('r', 12, -6)]));
    expect(res.ok).toBe(false);
    expect(res.issues.map((x) => x.code)).toContain('self-touching');
  });

  it('no frontage is an error with a readable message', () => {
    const res = computeSite(input(rectXY(30, 40), [roadEW('far', 8, -50)]));
    expect(res.ok).toBe(false);
    const i = res.issues.find((x) => x.code === 'no-frontage')!;
    expect(i.message).toMatch(/road/);
  });

  it('plot edge inside the road reserve warns', () => {
    const res = computeSite(input(rectXY(30, 40), [roadEW('r', 12, -3)]));
    expect(res.issues.map((x) => x.code)).toContain('plot-in-road');
  });

  it('clockwise input is accepted', () => {
    const res = computeSite(input([...rectXY(30, 40)].reverse(), [roadEW('sukhumvit', 31, -15.5)]));
    expect(res.ok).toBe(true);
    expect(res.totals!.plotAreaM2).toBeCloseTo(1200, 1);
  });

  it('outside ย.10 is an error', () => {
    const res = computeSite(input(rectXY(30, 40), [roadEW('r', 12, -6)], { zoneCode: 'พ.5-1' }));
    expect(res.ok).toBe(false);
    expect(res.issues.map((x) => x.code)).toContain('outside-zone');
  });
});

describe('corner plot with two roads of different widths', () => {
  const res = computeSite(input(rectXY(45, 35), [roadEW('main', 31, -15.5), roadNS('soi', 8, -4)]));
  it('detects both frontages and uses the wider road (MR55 ข้อ 46)', () => {
    expect(res.ok).toBe(true);
    expect(new Set(res.edges.map((e) => e.roadId))).toEqual(new Set(['main', 'soi', null]));
    expect(res.rules.find((r) => r.id === 'R18')!.applies).toBe(true);
    for (const d of res.designs) {
      checkDesignInvariants(res, d);
      checkFloorsInside(res, d);
    }
  });
});

describe('thresholds', () => {
  it('roof deck 22.99 is low-rise, 23.00 is high-rise; GFA 9,999 vs 10,000', async () => {
    const { regimeOf } = await import('./designs');
    expect(regimeOf(22.99, 5000)).toBe('lowrise');
    expect(regimeOf(23.0, 5000)).toBe('highrise');
    expect(regimeOf(10, 9999)).toBe('lowrise');
    expect(regimeOf(10, 10000)).toBe('highrise');
  });
});

describe('rule toggles', () => {
  it('disabling R23 grows the high-rise envelope; disabling R21 grows the low-rise', () => {
    const base = computeSite(input(rectXY(30, 40), [roadEW('s', 31, -15.5)]));
    const no23 = computeSite(input(rectXY(30, 40), [roadEW('s', 31, -15.5)], {}, ['R23']));
    const no21 = computeSite(input(rectXY(30, 40), [roadEW('s', 31, -15.5)], {}, ['R21']));
    expect(no23.envelopes!.highrise.volumeM3).toBeGreaterThan(base.envelopes!.highrise.volumeM3);
    expect(no21.envelopes!.lowrise.volumeM3).toBeGreaterThan(base.envelopes!.lowrise.volumeM3);
    expect(no23.rules.find((r) => r.id === 'R23')!.enabled).toBe(false);
  });
});

describe('office building type', () => {
  it('uses office floors, 10% open space and flags parking as unresearched', () => {
    const res = computeSite(input(rectXY(60, 60), [roadEW('r', 10, -5)], { buildingType: 'office' }));
    expect(res.totals!.openSpacePctOfPlot).toBe(10);
    const B = res.designs.find((d) => d.id === 'B')!;
    expect(B.floors.some((f) => f.use === 'office')).toBe(true);
    expect(B.checks.find((c) => c.ruleId === 'R29')!.status).toBe('warn');
    // office GFA > 10,000 × (1/0.75) on a 10 m road with no station → R8a fails
    if (B.gfaM2 * 0.75 > 10000) expect(B.checks.find((c) => c.ruleId === 'R8a')!.status).toBe('fail');
    const ok = computeSite(input(rectXY(60, 60), [roadEW('r', 10, -5)], { buildingType: 'office', options: { disabledRules: [], farBonusPct: 0, blankWallEdges: [], stationDistanceM: 300 } }));
    expect(ok.designs.find((d) => d.id === 'B')!.checks.find((c) => c.ruleId === 'R8a')!.status).toBe('pass');
  });
});

describe('performance', () => {
  // Budget: 30 ms on a developer laptop; shared CI runners are 2-3x slower and noisy, so CI gets 100 ms.
  // Median of 5 warmed-up runs, so one GC pause or cold JIT doesn't fail the build.
  const budgetMs = process.env.CI ? 100 : 30;
  it(`40-vertex plot: median of 5 runs < ${budgetMs} ms`, () => {
    const pts: XY[] = [];
    for (let k = 0; k < 40; k++) {
      const a = (-k / 40) * Math.PI * 2 - Math.PI / 2; // start at the bottom, CCW order reversed is fine
      const r = 40 + 6 * Math.sin(k * 1.7);
      pts.push([50 + r * Math.cos(-a), 45 + r * Math.sin(-a)]);
    }
    const inp = input(pts, [roadEW('r', 20, -10)]);
    computeSite(inp); // warm-up
    computeSite(inp);
    const times: number[] = [];
    let res = computeSite(inp);
    for (let k = 0; k < 5; k++) {
      const t0 = performance.now();
      res = computeSite(inp);
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    expect(res.ok).toBe(true);
    expect(times[2]).toBeLessThan(budgetMs);
  });
});

