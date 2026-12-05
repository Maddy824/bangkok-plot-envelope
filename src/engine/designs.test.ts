import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { computeSite } from './index';
import { makeFrame } from './geo';
import { RULES } from './rules';
import { multiArea, multiDifference } from './clip';
import { deflate } from './massing';
import type { Design, LngLat, RoadInput, SiteInput, SiteResult, XY } from './types';
import { findRoads, findZone, roadNetworkFor } from '../data/site';
import type { RoadFC, ZoneFC } from '../data/load';
import { EXAMPLE_PLOT } from '../ui/format';

const F = makeFrame([100.5708, 13.7375]);
const ll = (pts: XY[]): LngLat[] => pts.map((p) => F.toLngLat(p));
const rectXY = (w: number, h: number): XY[] => [[0, 0], [w, 0], [w, h], [0, h]];
const roadEW = (id: string, W: number, y: number): RoadInput => ({ id, name: id, centerline: ll([[-200, y], [300, y]]), widthM: W, widthSource: 'user' });

function input(plot: XY[], roads: RoadInput[]): SiteInput {
  return { plot: ll(plot), roads, buildingType: 'condo', zoneCode: 'ย.10-4', options: { disabledRules: [], farBonusPct: 0, blankWallEdges: [], stationDistanceM: null } };
}

// The example plot built the way the UI does (src/store.ts): roads and zone from the shipped GeoJSON.
const roadsFC = JSON.parse(readFileSync('public/data/roads.geojson', 'utf8')) as RoadFC;
const zonesFC = JSON.parse(readFileSync('public/data/zones.geojson', 'utf8')) as ZoneFC;
function exampleInput(widthOverride?: number): SiteInput {
  const roads = findRoads(EXAMPLE_PLOT, roadsFC);
  return {
    plot: EXAMPLE_PLOT,
    roadNetwork: roadNetworkFor(roadsFC, roads),
    roads: roads.map((r, i) => ({
      id: r.id,
      name: r.name_en || r.name,
      centerline: r.centerline,
      widthM: widthOverride !== undefined && i === 0 ? widthOverride : r.width,
      widthSource: widthOverride !== undefined && i === 0 ? 'user' : r.wsrc,
      osmClass: r.cls,
      registered: r.wsrc === 'bma',
    })),
    buildingType: 'condo',
    zoneCode: findZone(EXAMPLE_PLOT, zonesFC)?.code ?? null,
    options: { disabledRules: [], farBonusPct: 0, blankWallEdges: [], stationDistanceM: null },
  };
}

const rect31 = computeSite(input(rectXY(30, 40), [roadEW('sukhumvit', 31, -15.5)]));
const example = computeSite(exampleInput());
const example12 = computeSite(exampleInput(12));
const design = (r: SiteResult, id: 'A' | 'B') => r.designs.find((d) => d.id === id)!;

describe('example plot input', () => {
  it('is the 9.5 m Soi Phrom Chit lot in ย.10-4', () => {
    expect(example.ok).toBe(true);
    expect(example.totals!.plotAreaM2).toBeGreaterThan(2400);
    expect(example.totals!.plotAreaM2).toBeLessThan(2500);
    const front = example.edges.find((e) => e.roadId);
    expect(front).toBeTruthy();
  });
});

describe('height labels (roof deck vs top)', () => {
  const cases: [string, SiteResult][] = [['31 m rectangle', rect31], ['example plot', example]];
  for (const [label, res] of cases) {
    it(`${label}: design A reports roof deck < 23 m and top separately`, () => {
      const A = design(res, 'A');
      expect(A.heights).toBeDefined();
      expect(A.heights!.roofDeckM).toBeLessThan(23);
      expect(A.heights!.roofDeckM).toBe(A.roofDeckM);
      expect(A.heights!.topM).toBe(A.heightM);
      expect(A.heights!.highRiseLineM).toBe(RULES.R19.params.highRiseM);
      expect(A.heights!.isHighRise).toBe(false);
    });
    it(`${label}: name and summary never pair the top height with the 23 m line`, () => {
      const A = design(res, 'A');
      expect(A.name).toMatch(/roof deck/i);
      const top = A.heights!.topM.toFixed(1);
      // every mention of the 23 m line is about the roof deck
      for (const s of A.summary.split(/[;.]\s/)) {
        if (/23 m/.test(s)) {
          expect(s).toMatch(/roof deck/i);
          expect(s).not.toContain(`${top} m`);
        }
      }
      for (const d of res.designs) expect(d.summary).not.toMatch(/\bheight\b(?! plane)/i);
    });
    it(`${label}: every design has heights and a non-negative height-plane margin`, () => {
      for (const d of res.designs) {
        if (!d.floors.length) continue;
        expect(d.heights).toBeDefined();
        expect(d.heights!.heightPlaneMarginM).toBeGreaterThanOrEqual(-1e-3);
        expect(d.heights!.isHighRise).toBe(d.isHighRise);
      }
    });
  }
});


// ---------------------------------------------------------------------------
// Massing from the envelope: plates follow the plot, daylight depth, variants, binding.

const KNOWN_RULES = new Set([...Object.keys(RULES), 'ASSUMPTION']);
const DAYLIGHT_M = 12; // massing assumption (MASSING.maxFacadeDistM)

function areaOf(polys: XY[][][]): number {
  let s = 0;
  for (const poly of polys) for (const r of poly) for (let i = 0; i < r.length; i++) {
    const a = r[i], b = r[(i + 1) % r.length];
    s += (a[0] * b[1] - b[0] * a[1]) / 2;
  }
  return s;
}

function checkMassing(res: SiteResult, d: Design) {
  const A = res.totals!.plotAreaM2;
  expect(d.gfaM2).toBe(d.floors.reduce((s, f) => s + f.areaM2, 0));
  expect(d.far).toBe(d.gfaM2 / A);
  expect(d.openLandM2).toBe(A - d.footprintM2);
  expect(d.farShareOfCap).toBeCloseTo(d.far / res.totals!.farCap, 12);
  for (const f of d.floors) expect(f.areaM2).toBeCloseTo(areaOf(f.polygons), 6);
  // floors nested: each plate inside the one below, so the ground plate is the footprint
  for (let i = 1; i < d.floors.length; i++) expect(multiArea(multiDifference(d.floors[i].polygons, d.floors[i - 1].polygons))).toBeLessThan(0.01);
  // inside the setback tier at its top (regionAt = tier ∩ height plane; plane checked by the margin)
  const env = d.id === 'B' ? res.envelopes!.highrise : res.envelopes!.lowrise;
  for (const f of d.floors) {
    const tier = env.tiers.find((t) => f.zTop <= t.zTo + 1e-9) ?? env.tiers[env.tiers.length - 1];
    expect(multiArea(multiDifference(f.polygons, tier.polygons))).toBeLessThan(0.01);
  }
  if (d.floors.length) expect(d.heights!.heightPlaneMarginM).toBeGreaterThanOrEqual(-1e-3);
  // daylight: no point of a habitable plate more than 12 m from a facade
  for (const f of d.floors) if (f.use === 'residential' || f.use === 'office') expect(multiArea(deflate(f.polygons, DAYLIGHT_M + 0.05))).toBeLessThan(0.5);
  // binding, variants
  expect(d.binding).toBeDefined();
  expect(KNOWN_RULES.has(d.binding!.ruleId)).toBe(true);
  expect(d.binding!.detail).toMatch(/\d/);
  expect(d.variant).toBeTruthy();
  if (d.floors.length) expect(d.variantsTried).toBeGreaterThan(1);
  // checks read the same numbers as the table
  const r3 = d.checks.find((c) => c.ruleId === 'R3');
  if (r3) expect(r3.actual).toContain(d.far.toFixed(2));
  if (d.feasible) expect(d.parkingProvided).toBeGreaterThanOrEqual(d.parkingRequired);
}

describe('example plot (Soi Phrom Chit 9.5 m)', () => {
  it('design A uses the plot better than one rectangle (was FAR 2.92)', () => {
    const A = design(example, 'A');
    checkMassing(example, A);
    expect(A.feasible).toBe(true);
    expect(A.far).toBeGreaterThan(2.92 * 1.05);
  });
  it('design B fails R24 on the 9.5 m soi and says so', () => {
    const B = design(example, 'B');
    checkMassing(example, B);
    expect(B.feasible).toBe(false);
    expect(B.checks.find((c) => c.ruleId === 'R24')!.status).toBe('fail');
    expect(B.summary).toMatch(/R24/);
  });
});

describe('example plot with the soi widened to 12 m', () => {
  it('design B passes and beats the old FAR 4.93', () => {
    const B = design(example12, 'B');
    checkMassing(example12, B);
    expect(B.feasible).toBe(true);
    expect(B.far).toBeGreaterThan(4.93 * 1.05);
  });
});

describe('31 m road rectangle 30 × 40', () => {
  it('A and B keep every invariant; B reaches near the cap', () => {
    for (const d of rect31.designs) checkMassing(rect31, d);
    expect(design(rect31, 'A').far).toBeGreaterThanOrEqual(4.49 - 1e-9);
    expect(design(rect31, 'B').far).toBeGreaterThan(7.5);
    expect(design(rect31, 'B').binding!.ruleId).toBe('R3');
  });
});

describe('plot shapes', () => {
  const shapes: [string, XY[], RoadInput[]][] = [
    ['rectangle 50 × 70 (deep)', rectXY(50, 70), [roadEW('r', 12, -6)]],
    ['L-shape', [[0, 0], [60, 0], [60, 25], [25, 25], [25, 60], [0, 60]], [roadEW('r', 12, -6)]],
    ['very concave comb', [[0, 0], [80, 0], [80, 60], [65, 60], [65, 20], [50, 20], [50, 60], [30, 60], [30, 20], [15, 20], [15, 60], [0, 60]], [roadEW('r', 16, -8)]],
    ['thin 14 × 90', rectXY(14, 90), [roadEW('r', 12, -6)]],
  ];
  for (const [label, plot, roads] of shapes) {
    it(`${label}: every design keeps the invariants`, () => {
      const res = computeSite(input(plot, roads));
      expect(res.ok).toBe(true);
      for (const d of res.designs) checkMassing(res, d);
      if (label.startsWith('thin')) expect(design(res, 'A').gfaM2).toBe(0);
      else expect(design(res, 'A').gfaM2).toBeGreaterThan(0);
    });
  }
});

describe('regression floors (achieved FAR minus 5%)', () => {
  it('example plot, 9.5 m soi: A ≥ 3.67 (was 2.92), B massing ≥ 7.53 (fails R24 only)', () => {
    expect(design(example, 'A').far).toBeGreaterThanOrEqual(3.86 * 0.95);
    const B = design(example, 'B');
    expect(B.far).toBeGreaterThanOrEqual(7.93 * 0.95);
    expect(B.checks.filter((c) => c.status === 'fail').map((c) => c.ruleId)).toEqual(['R24']);
  });
  it('example plot, 12 m: B ≥ 7.60 (was 4.93) and feasible', () => {
    expect(design(example12, 'B').far).toBeGreaterThanOrEqual(8.0 * 0.95);
    expect(design(example12, 'B').feasible).toBe(true);
  });
  it('31 m rectangle: A ≥ 4.56 (was 4.49), B ≥ 7.58', () => {
    expect(design(rect31, 'A').far).toBeGreaterThanOrEqual(4.8 * 0.95);
    expect(design(rect31, 'B').far).toBeGreaterThanOrEqual(7.98 * 0.95);
  });
});

describe('performance', () => {
  const budgetMs = process.env.CI ? 100 : 40;
  it(`example plot: median of 5 warmed runs < ${budgetMs} ms`, () => {
    for (const inp of [exampleInput(), exampleInput(12)]) {
      computeSite(inp);
      computeSite(inp);
      const ts: number[] = [];
      for (let k = 0; k < 5; k++) {
        const t0 = performance.now();
        computeSite(inp);
        ts.push(performance.now() - t0);
      }
      ts.sort((a, b) => a - b);
      expect(ts[2]).toBeLessThan(budgetMs);
    }
  });
});
