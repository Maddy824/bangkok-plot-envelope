import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { computeLimits, computeSite } from './index';
import { makeFrame } from './geo';
import { findRoads, findZone, roadNetworkFor } from '../data/site';
import { EXAMPLE_PLOT } from '../ui/format';
import type { RoadFC, ZoneFC } from '../data/load';
import type { LngLat, SiteInput, XY, Design } from './types';

const load = <T>(f: string): T => JSON.parse(readFileSync(new URL(`../../public/data/${f}`, import.meta.url), 'utf8')) as T;

/** The example plot as the UI builds it (src/store.ts). */
function exampleInput(disabled: string[] = []): SiteInput {
  const data = load<RoadFC>('roads.geojson');
  const roads = findRoads(EXAMPLE_PLOT, data);
  const zone = findZone(EXAMPLE_PLOT, load<ZoneFC>('zones.geojson'));
  return {
    plot: EXAMPLE_PLOT,
    roadNetwork: roadNetworkFor(data, roads),
    roads: roads.map((r) => ({ id: r.id, name: r.name_en || r.name, centerline: r.centerline, widthM: r.width, widthSource: r.wsrc, osmClass: r.cls, registered: r.wsrc === 'bma' })),
    buildingType: 'condo',
    zoneCode: zone?.code ?? null,
    options: { disabledRules: disabled, farBonusPct: 0, blankWallEdges: [], stationDistanceM: null },
  };
}

const best = (ds: Design[]) => {
  const f = ds.filter((d) => d.feasible);
  return Math.max(0, ...(f.length ? f : ds).map((d) => d.farAreaM2));
};

describe('computeLimits on the example plot', () => {
  const inp = exampleInput();
  const res = computeLimits(inp);

  it('baseline is the best feasible design', () => {
    expect(res.baselineBestGfaM2).toBeCloseTo(best(computeSite(inp).designs), 6);
    expect(res.baselineBestGfaM2).toBeGreaterThan(0);
  });

  it('has a row for every rule that can bind', () => {
    const ids = res.rows.map((r) => r.ruleId);
    for (const id of ['R3', 'R5', 'R15', 'R14', 'R17', 'R21', 'R23', 'R24', 'R29']) expect(ids).toContain(id);
    expect(ids).not.toContain('R27'); // no waterway on this plot
    for (const r of res.rows) {
      expect(r.clause.length).toBeGreaterThan(3);
      expect(r.note).toMatch(/\d/);
    }
  });

  it('gain = best design with the rule off − baseline', () => {
    const r24 = res.rows.find((r) => r.ruleId === 'R24')!;
    expect(r24.gfaGainM2).toBeCloseTo(best(computeSite(exampleInput(['R24'])).designs) - res.baselineBestGfaM2, 6);
    expect(r24.gfaGainM2).toBeGreaterThan(0); // 9.5 m soi: the tower fails R24
  });

  it('sorted by FAR-counted area gain, then volume gain; zero rows last', () => {
    for (let k = 1; k < res.rows.length; k++) {
      const a = res.rows[k - 1];
      const b = res.rows[k];
      expect(a.gfaGainM2 > b.gfaGainM2 || (a.gfaGainM2 === b.gfaGainM2 && a.volumeGainM3 >= b.volumeGainM3)).toBe(true);
    }
  });

  it(`runs within budget (${process.env.CI ? 1500 : 400} ms)`, () => {
    computeLimits(inp);
    const t0 = performance.now();
    const r = computeLimits(inp);
    const ms = performance.now() - t0;
    expect(r.computeMs).toBeGreaterThan(0);
    expect(ms).toBeLessThan(process.env.CI ? 1500 : 400);
  });
});

describe('computeLimits with a waterway', () => {
  const F = makeFrame([100.5708, 13.7375]);
  const ll = (pts: XY[]): LngLat[] => pts.map((p) => F.toLngLat(p));
  it('adds an R27 row with an envelope gain', () => {
    const res = computeLimits({
      plot: ll([[0, 0], [30, 0], [30, 40], [0, 40]]),
      roads: [{ id: 'r', name: 'Soi R', centerline: ll([[-200, -6], [300, -6]]), widthM: 12, widthSource: 'user' }],
      buildingType: 'condo',
      zoneCode: 'ย.10-4',
      options: { disabledRules: [], farBonusPct: 0, blankWallEdges: [], stationDistanceM: null },
      waterways: [{ id: 'l', name: 'Pond', kind: 'water', polygon: ll([[31, -100], [200, -100], [200, 200], [31, 200]]), widthM: 0, widthSource: 'osm' }],
    });
    const r27 = res.rows.find((r) => r.ruleId === 'R27')!;
    expect(r27.volumeGainM3).toBeGreaterThan(0);
  });
  it('returns no rows for an invalid plot', () => {
    const res = computeLimits({ ...exampleInput(), zoneCode: 'พ.5-1' });
    expect(res.rows).toEqual([]);
  });
});
