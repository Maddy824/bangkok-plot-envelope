// Regression tests from the hostile-review pass ("What we tried to break" in README.md).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { computeSite, computeWidthSensitivity } from './index';
import { EXAMPLE_PLOT } from '../ui/format';
import { findRoads, findZone, roadNetworkFor } from '../data/site';
import type { RoadFC, ZoneFC } from '../data/load';
import { makeFrame } from './geo';
import type { LngLat, RoadInput, SiteInput } from './types';

const load = <T>(f: string): T => JSON.parse(readFileSync(new URL(`../../public/data/${f}`, import.meta.url), 'utf8')) as T;
const ROADS = load<RoadFC>('roads.geojson');
const ZONES = load<ZoneFC>('zones.geojson');

function siteInput(plot: LngLat[]): SiteInput {
  const roads = findRoads(plot, ROADS);
  return {
    plot,
    roadNetwork: roadNetworkFor(ROADS, roads),
    roads: roads.map((r) => ({ id: r.id, name: r.name_en || r.name, centerline: r.centerline, widthM: r.width, widthSource: r.wsrc, osmClass: r.cls, registered: r.wsrc === 'bma' })),
    buildingType: 'condo',
    zoneCode: findZone(plot, ZONES)?.code ?? null,
    options: { disabledRules: [], farBonusPct: 0, blankWallEdges: [], stationDistanceM: null },
  };
}

describe('very long outline (e.g. a tampered URL hash with thousands of corners)', () => {
  const ring: LngLat[] = [];
  for (let i = 0; i < 10000; i++) {
    const t = (2 * Math.PI * i) / 10000;
    ring.push([100.5709 + 0.0002 * Math.cos(t), 13.7373 + 0.0002 * Math.sin(t)]);
  }

  it('is refused quickly with a too-many-corners error instead of freezing the page', () => {
    const t0 = performance.now();
    const res = computeSite(siteInput(ring));
    const ms = performance.now() - t0;
    expect(res.ok).toBe(false);
    expect(res.issues.map((i) => i.code)).toContain('too-many-vertices');
    expect(ms).toBeLessThan(200);
  });
});

describe('scheme B variant search on Soi Phrom Si 2 (guessed 8 m road) at 12.5 m', () => {
  // ~1,860 m² rectangle; at 12–14 m a passing tower variant exists, so a wider road must not
  // make the tower fail just because the first variant to reach the FAR cap fails R32.
  const plot: LngLat[] = [
    [100.574105, 13.7369],
    [100.574475, 13.7369],
    [100.574475, 13.73732],
    [100.574105, 13.73732],
  ];
  const base = siteInput(plot);
  const soi = base.roads.find((r) => r.name === 'Soi Phrom Si 2')!;
  const at = (w: number) => computeSite({ ...base, roads: base.roads.map((r) => (r.id === soi.id ? { ...r, widthM: w, widthSource: 'user' } : r)) });

  it.each([12, 12.5, 13, 13.5, 14])('design B is feasible at %s m', (w) => {
    const B = at(w).designs.find((d) => d.id === 'B')!;
    expect(B.checks.filter((c) => c.status === 'fail').map((c) => c.ruleId)).toEqual([]);
    expect(B.feasible).toBe(true);
  });
});

describe('a lane through the plot', () => {
  // 60 × 50 m plot on a 12 m public road (south edge); a lane runs north–south through the middle.
  const F = makeFrame([100.5708, 13.7375]);
  const ll = (pts: [number, number][]): LngLat[] => pts.map((p) => F.toLngLat(p));
  const plot = ll([[0, 0], [60, 0], [60, 50], [0, 50]]);
  const road: RoadInput = { id: 'soi', name: 'Soi', centerline: ll([[-100, -6], [200, -6]]), widthM: 12, widthSource: 'bma', osmClass: 'residential' };
  const lane = (patch: Partial<RoadInput>): RoadInput => ({ id: 'lane', name: 'Lane', centerline: ll([[30, -6], [30, 80]]), widthM: 4, widthSource: 'class-default', osmClass: 'service', ...patch });
  const inp = (l: RoadInput): SiteInput => ({ plot, roads: [road, l], buildingType: 'condo', zoneCode: 'ย.10-4', options: { disabledRules: [], farBonusPct: 0, blankWallEdges: [], stationDistanceM: null } });

  it('an unregistered OSM service lane is treated as private: warned about, not a refusal', () => {
    const res = computeSite(inp(lane({})));
    expect(res.ok).toBe(true);
    const w = res.issues.find((i) => i.code === 'crosses-private-lane');
    expect(w?.severity).toBe('warning');
    expect(w?.message).toMatch(/Lane/);
    expect(res.edges.every((e) => e.roadId !== 'lane')).toBe(true);
  });

  it('a public road (BMA register) through the plot is still refused', () => {
    const res = computeSite(inp(lane({ widthSource: 'bma' })));
    expect(res.ok).toBe(false);
    expect(res.issues.map((i) => i.code)).toContain('crosses-road');
  });

  it('a residential soi through the plot is refused even with a guessed width', () => {
    const res = computeSite(inp(lane({ osmClass: 'residential' })));
    expect(res.ok).toBe(false);
    expect(res.issues.map((i) => i.code)).toContain('crosses-road');
  });
});

describe('width sensitivity on the example plot (Soi Phrom Chit)', () => {
  // An earlier build showed design B dropping from 13,999 m² at 10 m to 11,863 m² at 10.5 m.
  // While the plot stays outside the right-of-way, a wider road only relaxes R14/R17, so floor area must not fall.
  const inp = siteInput(EXAMPLE_PLOT);
  const soi = inp.roads.find((r) => r.name === 'Soi Phrom Chit')!;
  const s = computeWidthSensitivity(inp, soi.id);

  it('design A and the tower do not lose floor area while a widening road stays outside the plot', () => {
    const edge = computeSite(inp).edges.find(e => e.roadId === soi.id)!;
    for (let k = 1; k < s.samples.length; k++) {
      // Once the road boundary moves into the plot, R23 uses that moving
      // boundary and the buildable area can shrink even on a wider road.
      if (s.samples[k].widthM / 2 > edge.centerlineDistM!) continue;
      expect(s.samples[k].lowriseGfaM2).toBeGreaterThanOrEqual(s.samples[k - 1].lowriseGfaM2 - 1);
      if (s.samples[k - 1].towerAllowed && s.samples[k].towerAllowed) expect(s.samples[k].highriseGfaM2).toBeGreaterThanOrEqual(s.samples[k - 1].highriseGfaM2 - 1);
    }
  });
});
