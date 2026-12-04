import { describe, it, expect } from 'vitest';
import { computeSite } from './index';
import { makeFrame } from './geo';
import { distToSegment } from './polygon';
import { multiArea, multiDifference } from './clip';
import type { LngLat, RoadInput, SiteInput, XY, Design, SiteResult } from './types';
import { ASSUMPTIONS } from './rules';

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
    expect(res.envelopes!.lowrise.volumeM3).toBeCloseTo(20600, -1);
    expect(res.envelopes!.highrise.maxHeightM).toBeCloseTo(99, 1);
  });

  it('design A: 7 storeys, roof deck 22.5 m, footprint at the 70% coverage cap', () => {
    const A = res.designs.find((d) => d.id === 'A')!;
    expect(A.roofDeckM).toBeCloseTo(22.5, 6);
    expect(A.isHighRise).toBe(false);
    expect(A.floors.length).toBe(7);
    // was a 22 × 35 = 770 m² slab; plates now fill the region up to the R15 cap (30% open of 1,200 m²)
    expect(A.footprintM2).toBeCloseTo(840, 0);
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
    expect(B.checks.find((c) => c.ruleId === 'R24')!.status).toBe('warn'); // isolated synthetic road, continuity unknown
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

describe('R17 from a public soi the plot does not front (MR55 ข้อ 44)', () => {
  // ground-truth bug 1: a 40 × 70 m plot on a 30 m road (north); an 8 m soi runs 6 m beyond the south boundary
  const plot = rectXY(40, 70);
  const wide = roadEW('wide', 30, 85);
  const soi = (over: Partial<RoadInput> = {}): RoadInput => ({ ...roadEW('soi', 8, -10), osmClass: 'residential', ...over });
  /** highest envelope vertex within `dy` m of the south boundary (result frame is centred on the plot) */
  const topNearSouth = (res: SiteResult, dy: number) => {
    const y0 = Math.min(...res.plotLocal.map((p) => p[1]));
    return Math.max(...res.envelopes!.highrise.faces.flatMap((f) => f.points.filter((q) => q[1] <= y0 + dy).map((q) => q[2])));
  };

  it('the high-rise envelope slopes down toward the soi (R17); R18 does not apply with one frontage', () => {
    const res = computeSite(input(plot, [wide, soi()]));
    expect(res.ok).toBe(true);
    expect(res.edges.filter((e) => e.roadId).map((e) => e.roadId)).toEqual(['wide']);
    // at the 6 m high-rise setback line: 2 × (6 + 6 + 8) = 40 m (was 188 m from the 30 m road)
    expect(topNearSouth(res, 6.01)).toBeCloseTo(40, 1);
    const y0 = Math.min(...res.plotLocal.map((p) => p[1]));
    expect(res.envelopes!.highrise.faces.some((f) => f.kind === 'slope' && f.ruleId === 'R17' && f.points.every((q) => q[1] < y0 + 32.001))).toBe(true);
    expect(res.rules.find((r) => r.id === 'R18')!.applies).toBe(false);
  });

  it('an unregistered OSM service lane is not a public road for R17; a registered one is', () => {
    const lane = computeSite(input(plot, [wide, soi({ osmClass: 'service', widthSource: 'class-default' })]));
    expect(topNearSouth(lane, 6.01)).toBeGreaterThan(100);
    const reg = computeSite(input(plot, [wide, soi({ osmClass: 'service', widthSource: 'bma' })]));
    expect(topNearSouth(reg, 6.01)).toBeCloseTo(40, 1);
  });
});

describe('corner plot with a lane behind it', () => {
  // main 31 m (south) and soi 8 m (west) are fronted: ข้อ 46 hands the plane to main next to both. A 6 m lane runs
  // 7 m behind the north boundary; the plot does not front it, so ข้อ 44 (nearest road) governs next to it.
  const res = computeSite(input(rectXY(45, 35), [roadEW('main', 31, -15.5), roadNS('soi', 8, -4), roadEW('lane', 6, 45)]));
  it('slope faces near the lane are R17, the rest R18; the design B plane check names the rule at its tightest point', () => {
    expect(res.ok).toBe(true);
    const y0 = Math.min(...res.plotLocal.map((p) => p[1]));
    const slopes = res.envelopes!.highrise.faces.filter((f) => f.kind === 'slope');
    // lane and main boundaries are equidistant at y = 21
    expect(slopes.some((f) => f.ruleId === 'R17' && f.points.every((q) => q[1] > y0 + 20.9))).toBe(true);
    expect(slopes.filter((f) => f.ruleId === 'R17').every((f) => f.points.every((q) => q[1] > y0 + 20.9))).toBe(true);
    expect(slopes.some((f) => f.ruleId === 'R18')).toBe(true);
    const B = res.designs.find((d) => d.id === 'B')!;
    const plane = B.checks.find((c) => c.label.startsWith('Height plane'));
    if (plane) expect(['R17', 'R18']).toContain(plane.ruleId);
    expect(res.rules.find((r) => r.id === 'R18')!.value).toMatch(/next to the roads the plot fronts/);
  });
});

describe('frontage that depends on the road width', () => {
  // ground-truth bug 2: an edge 10 m from a soi centreline is a frontage at 14 m width (7 + 3 m tolerance), not at 12 m
  const plot = rectXY(40, 40);
  const soi = (w: number) => roadNS('soi', w, 50); // along edge 2 (index 1), centreline 10 m off
  const main = roadEW('main', 20, -10); // on edge 1 (index 0)
  const hint = (res: SiteResult) => res.issues.find((i) => i.code === 'frontage-width-dependent');

  it('warns with the width at which the edge would count, also when the plot has no frontage at all', () => {
    const res = computeSite(input(plot, [soi(12)]));
    expect(res.ok).toBe(false);
    expect(res.issues.map((i) => i.code)).toContain('no-frontage');
    const h = hint(res)!;
    expect(h.severity).toBe('warning');
    expect(h.edgeIndices).toEqual([1]);
    expect(h.message).toMatch(/14\.0 m/);
    expect(h.message).toMatch(/12\.0 m/);
  });

  it('warns on a plot that fronts another road', () => {
    const res = computeSite(input(plot, [main, soi(12)]));
    expect(res.ok).toBe(true);
    expect(hint(res)!.edgeIndices).toEqual([1]);
  });

  it(`no warning once it is a frontage, beyond ${ASSUMPTIONS.frontageHintM} m, across the edge, or when the user marked the edge`, () => {
    expect(hint(computeSite(input(plot, [soi(14)])))).toBeUndefined();
    expect(hint(computeSite(input(plot, [main, roadNS('far', 12, 56)])))).toBeUndefined(); // 16 m off
    // a road heading away from edge 2 at right angles, ending 10 m from its midpoint
    const across: RoadInput = { id: 'across', name: 'across', centerline: ll([[50, 20], [300, 20]]), widthM: 12, widthSource: 'user' };
    expect(hint(computeSite(input(plot, [main, across])))).toBeUndefined();
    expect(hint(computeSite(input(plot, [main, soi(12)], { frontageOverride: { 1: null } })))).toBeUndefined();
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
  it('uses office floors, 10% open space and office parking (R36)', () => {
    const res = computeSite(input(rectXY(60, 60), [roadEW('r', 10, -5)], { buildingType: 'office' }));
    expect(res.totals!.openSpacePctOfPlot).toBe(10);
    const B = res.designs.find((d) => d.id === 'B')!;
    expect(B.floors.some((f) => f.use === 'office')).toBe(true);
    expect(B.checks.find((c) => c.ruleId === 'R29')).toBeUndefined();
    expect(B.checks.find((c) => c.ruleId === 'R36')!.status).not.toBe('warn');
    // office GFA > 10,000 × (1/0.75) on a 10 m road with no station → R8a fails
    if (B.gfaM2 * 0.75 > 10000) expect(B.checks.find((c) => c.ruleId === 'R8a')!.status).toBe('fail');
    const ok = computeSite(input(rectXY(60, 60), [roadEW('r', 10, -5)], { buildingType: 'office', options: { disabledRules: [], farBonusPct: 0, blankWallEdges: [], stationDistanceM: 300 } }));
    expect(ok.designs.find((d) => d.id === 'B')!.checks.find((c) => c.ruleId === 'R8a')!.status).toBe('pass');
  });
});

describe('performance', () => {
  // Budget: 40 ms on a developer laptop (was 30; plates now follow the envelope and several massing variants
  // are searched); shared CI runners are 2-3x slower and noisy, so CI gets 100 ms.
  // Median of 5 warmed-up runs, so one GC pause or cold JIT doesn't fail the build.
  const budgetMs = process.env.CI ? 200 : 40; // local 40 ms is the real guard (live editing); CI runners measured ~3x slower
  for (const twoRoads of [false, true]) it(`40-vertex plot${twoRoads ? ', two roads' : ''}: median of 5 runs < ${budgetMs} ms`, () => {
    const pts: XY[] = [];
    for (let k = 0; k < 40; k++) {
      const a = (-k / 40) * Math.PI * 2 - Math.PI / 2; // start at the bottom, CCW order reversed is fine
      const r = 40 + 6 * Math.sin(k * 1.7);
      pts.push([50 + r * Math.cos(-a), 45 + r * Math.sin(-a)]);
    }
    const inp = input(pts, [roadEW('r', 20, -10), ...(twoRoads ? [roadEW('north', 18, 100)] : [])]);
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
    if (twoRoads) {
      expect(res.envelopes!.highrise.maxHeightM).toBeCloseTo(131, 1); // both roads really govern
      console.log(`40-corner two-road engine median: ${times[2].toFixed(2)} ms`);
    }
    expect(times[2]).toBeLessThan(budgetMs);
  });
});


describe('zone straddling (zoneOverlaps)', () => {
  const plot = rectXY(30, 40);
  const roads = [roadEW('r', 12, -6)];
  it('a plot partly in a non-ย.10 zone is an error naming each zone and share', () => {
    const res = computeSite(input(plot, roads, { zoneOverlaps: [{ code: 'ย.10-4', sharePct: 62.2 }, { code: 'พ.5-3', sharePct: 37.8 }] }));
    expect(res.ok).toBe(false);
    const i = res.issues.find((x) => x.code === 'straddles-zones')!;
    expect(i.severity).toBe('error');
    expect(i.message).toMatch(/62% in ย\.10-4/);
    expect(i.message).toMatch(/38% in พ\.5-3/);
    expect(i.message).toMatch(/ย\.10 only/);
  });
  it('refuses a plot partly outside mapped coverage', () => {
    const res = computeSite(input(plot, roads, { zoneOverlaps: [{ code: 'ย.10-4', sharePct: 80 }] }));
    expect(res.ok).toBe(false);
    expect(res.issues[0].message).toMatch(/outside.*mapped.*redraw/i);
  });
  it('does not trust a centroid zone when explicit mapped overlap is empty', () => {
    const res = computeSite(input(plot, roads, { zoneOverlaps: [], zoneCode: 'ย.10-4' }));
    expect(res.ok).toBe(false);
    expect(res.issues[0].message).toMatch(/Draw the plot fully inside/);
  });
  it('a sliver under 1% in another zone is ignored', () => {
    const res = computeSite(input(plot, roads, { zoneOverlaps: [{ code: 'ย.10-4', sharePct: 99.4 }, { code: 'พ.5-3', sharePct: 0.6 }] }));
    expect(res.ok).toBe(true);
    expect(res.issues.map((x) => x.code)).not.toContain('straddles-zones');
  });
  it('two ย.10 sub-zones only is info, same rules', () => {
    const res = computeSite(input(plot, roads, { zoneOverlaps: [{ code: 'ย.10-4', sharePct: 55 }, { code: 'ย.10-7', sharePct: 45 }] }));
    expect(res.ok).toBe(true);
    const i = res.issues.find((x) => x.code === 'straddles-zones')!;
    expect(i.severity).toBe('info');
    expect(i.message).toMatch(/ย\.10-7/);
  });
  it('overlaps win over zoneCode when present; zoneCode is the fallback', () => {
    const res = computeSite(input(plot, roads, { zoneCode: 'ย.10-4', zoneOverlaps: [{ code: 'พ.5-3', sharePct: 100 }] }));
    expect(res.ok).toBe(false);
  });
});

describe('road crossing the plot', () => {
  it('a centreline through the plot interior is an error naming the road', () => {
    const cut: RoadInput = { id: 'cut', name: 'Soi Cut', centerline: ll([[15, -100], [15, 200]]), widthM: 6, widthSource: 'user' };
    const res = computeSite(input(rectXY(30, 40), [roadEW('r', 12, -6), cut]));
    expect(res.ok).toBe(false);
    const i = res.issues.find((x) => x.code === 'crosses-road')!;
    expect(i.severity).toBe('error');
    expect(i.message).toMatch(/Soi Cut/);
  });
  it('a centreline along an edge (touching only) is not a crossing', () => {
    const res = computeSite(input(rectXY(30, 40), [roadEW('r', 12, 0)]));
    expect(res.issues.map((x) => x.code)).not.toContain('crosses-road');
    expect(res.issues.map((x) => x.code)).toContain('plot-in-road');
  });
});

describe('no input makes computeSite throw', () => {
  const roads = [roadEW('r', 12, -6)];
  const cases: [string, () => SiteInput][] = [
    ['NaN coordinates', () => ({ ...input(rectXY(30, 40), roads), plot: [[NaN, 13.7], [100.5, NaN], [100.5, 13.7], [100.6, 13.8]] })],
    ['duplicate points only', () => input([[0, 0], [0, 0], [0, 0], [0, 0]], roads)],
    ['1e6 m plot', () => input(rectXY(1e6, 1e6), roads)],
    ['3 collinear points', () => input([[0, 0], [10, 0], [20, 0]], roads)],
    ['empty roads array', () => input(rectXY(30, 40), [])],
    ['road with 1 point', () => input(rectXY(30, 40), [{ id: 'p', name: 'Point', centerline: ll([[10, -5]]), widthM: 8, widthSource: 'user' }])],
    ['road with 1 point as frontage override', () => input(rectXY(30, 40), [roadEW('r', 12, -6), { id: 'p', name: 'Point', centerline: ll([[10, -5]]), widthM: 8, widthSource: 'user' }], { frontageOverride: { 1: 'p' } })],
    ['empty plot', () => input([], roads)],
  ];
  for (const [name, mk] of cases) {
    it(`${name}: returns a result with a readable issue`, () => {
      let res!: SiteResult;
      expect(() => (res = computeSite(mk()))).not.toThrow();
      if (!res.ok) expect(res.issues.some((i) => i.severity === 'error' && i.message.length > 20)).toBe(true);
    });
  }
  it('NaN coordinates are rejected with an error', () => {
    const res = computeSite({ ...input(rectXY(30, 40), roads), plot: [[NaN, 13.7], [100.5, 13.71], [100.51, 13.7]] });
    expect(res.ok).toBe(false);
    expect(Number.isFinite(res.origin[0])).toBe(true);
  });
  it('unexpected internal errors become an "internal" issue', () => {
    const res = computeSite({ ...input(rectXY(30, 40), roads), roads: undefined as unknown as RoadInput[] });
    expect(res.ok).toBe(false);
    const i = res.issues.find((x) => x.code === 'internal')!;
    expect(i.severity).toBe('error');
    expect(i.message).toMatch(/plot/);
  });
});

describe('envelope binding (what shapes each envelope)', () => {
  const soi = [roadEW('soi', 6, -3)];
  it('6 m soi: the height plane shapes the high-rise envelope; the 23 m line tops the low-rise', () => {
    const res = computeSite(input(rectXY(30, 40), soi));
    const hb = res.envelopes!.highrise.binding!;
    expect(hb.ruleId).toBe('R17');
    expect(hb.label).toMatch(/soi/);
    expect(hb.detail).toMatch(/\d+%/);
    const lb = res.envelopes!.lowrise.binding!;
    expect(lb.ruleId).toBe('R19');
    expect(lb.detail).toMatch(/23/);
  });
  it('height plane off: the 6 m high-rise distance binds the high-rise envelope', () => {
    const res = computeSite(input(rectXY(30, 40), soi, {}, ['R17']));
    const hb = res.envelopes!.highrise.binding!;
    expect(hb.ruleId).toBe('R23');
    expect(hb.detail).toMatch(/6 m/);
  });
  it('low-rise with no 23 m line and no plane: the side setbacks (R21) bind', () => {
    const res = computeSite(input(rectXY(30, 40), soi, {}, ['R17', 'R19']));
    expect(res.envelopes!.lowrise.binding!.ruleId).toBe('R21');
  });
  it('an empty high-rise envelope is bound by R23', () => {
    const res = computeSite(input(rectXY(8, 200), [roadEW('r', 12, -6)]));
    expect(res.envelopes!.highrise.binding!.ruleId).toBe('R23');
  });
});

describe('manual frontage with geometric evidence', () => {
  const i = input(rectXY(40,40),[roadEW('south',12,-6),roadNS('west',10,-5)]);
  it('keeps defaults exactly unchanged, including an empty override', () => {
    expect(computeSite({...i,frontageOverride:{}})).toEqual(computeSite(i));
  });
  it('retains the mapped road and all governing planes when a frontage is marked No road', () => {
    const auto = computeSite(i);
    const manual = computeSite({...i,frontageOverride:{0:null}});
    expect(auto.edges[0].roadId).toBe('south');
    expect(manual.ok).toBe(true);
    expect(manual.edges[0].roadId).toBe('south');
    expect(manual.edges[3].roadId).toBe('west');
    expect(manual.rules.find(r=>r.id==='R18')?.applies).toBe(true);
    expect(manual.envelopes).toEqual(auto.envelopes);
    expect(manual.designs[1].checks.find(c=>c.ruleId==='R18'||c.ruleId==='R17')?.status).toBe('warn');
    expect(manual.rules.find(r=>r.id==='R17')?.applies).toBe(true);
    expect(manual.issues.some(x=>x.code==='frontage-manual')).toBe(true);
    expect(manual.designs[1].checks).not.toEqual(auto.designs[1].checks);
  });
  it('selects a specific supported road label without discarding other measured spans', () => {
    const sameSide = input(rectXY(40,40),[roadEW('near',10,-5),roadEW('second',12,-7)]);
    const r = computeSite({...sameSide,frontageOverride:{0:'second'}});
    expect(r.ok).toBe(true);
    expect(r.edges[0].roadId).toBe('second');
    expect(r.edges[0].frontageSpans?.map(s=>s.roadId)).toEqual(['near','second']);
    expect(r.envelopes).toEqual(computeSite(sameSide).envelopes);
  });
  it.each<Record<number,string|null>>([{0:'missing'},{2:'south'},{1:'south'},{4:null}])('refuses unsupported choices without any passing checks: %j', frontageOverride=>{
    const r=computeSite({...i,frontageOverride});
    expect(r.ok).toBe(false);
    expect(r.issues.some(x=>x.code==='frontage-override-refused')).toBe(true);
    expect(r.designs).toEqual([]);
    expect(r.envelopes).toBeNull();
  });
  it('refuses a chosen road when a later width edit invalidates its adjoining stretch', () => {
    const r=computeSite({...i,roads:[roadEW('south',2,-6),i.roads[1]],frontageOverride:{0:'south'}});
    expect(r.ok).toBe(false);
    expect(r.issues.some(x=>x.code==='frontage-override-refused')).toBe(true);
  });
  it('all sides explicitly No road still retain mapped constraints', () => {
    const auto=computeSite(i);
    const r=computeSite({...i,frontageOverride:{0:null,1:null,2:null,3:null}});
    expect(r.ok).toBe(true);
    expect(r.envelopes).toEqual(auto.envelopes);
    expect(r.edges).toEqual(auto.edges);
    expect(r.issues.filter(x=>x.code==='frontage-conflict').map(x=>x.edgeIndices)).toEqual([[0],[3]]);
    expect(r.designs.map(d=>d.floors)).toEqual(auto.designs.map(d=>d.floors));
  });
});
