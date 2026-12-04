import { describe, expect, it } from 'vitest';
import type { AssumptionItem } from '../../engine/types';
import { dataAssumptions, bySeverity, linkRuleIds } from './dataItems';

const STATS = { retrieved: '2026-12-04', bySrc: { estimate: 18187, 'osm-levels': 1565, 'osm-height': 300 } };

describe('data-level assumptions the engine cannot know', () => {
  const items = dataAssumptions({ stats: STATS, near: { total: 120, estimated: 100, radiusM: 150 }, zoneCode: 'ย.10-4' });
  const ids = items.map((i) => i.id);

  it('lists neighbour heights, the OSM and basemap vintage, and the zone polygons', () => {
    expect(ids).toEqual(['neighbour-heights', 'map-vintage', 'zone-polygons']);
  });

  it('neighbour heights give the share estimated, overall and near the plot', () => {
    const h = items.find((i) => i.id === 'neighbour-heights')!;
    expect(h.value).toMatch(/91 %/);
    expect(h.value).toMatch(/100 of 120/);
  });

  it('the map vintage carries the retrieval date', () => {
    expect(items.find((i) => i.id === 'map-vintage')!.value).toMatch(/4 Dec 2026/);
  });

  it('the zone item says only the code is read, not the GIS FAR/OSR fields', () => {
    const z = items.find((i) => i.id === 'zone-polygons')!;
    expect(z.value).toMatch(/ย\.10-4/);
    expect(z.basis).toMatch(/LUP_FAR/);
    expect(z.ruleIds).toEqual(expect.arrayContaining(['R3', 'R5']));
  });

  it('without stats it still reports, from the counts it has', () => {
    const x = dataAssumptions({ stats: null, near: null, zoneCode: null });
    expect(x.map((i) => i.id)).toEqual(['neighbour-heights', 'map-vintage', 'zone-polygons']);
  });
});

describe('ordering and rule links', () => {
  const mk = (id: string, severity: AssumptionItem['severity']): AssumptionItem => ({ id, label: id, value: '', basis: '', ifWrong: '', ruleIds: [], severity });

  it('high first, then medium, then low; stable within a level', () => {
    const out = bySeverity([mk('a', 'low'), mk('b', 'high'), mk('c', 'medium'), mk('d', 'high'), mk('e', 'low')]);
    expect(out.map((i) => i.id)).toEqual(['b', 'd', 'c', 'a', 'e']);
  });

  it('splits rule ids out of a basis so they can be linked, keeping unknown ids as text', () => {
    const parts = linkRuleIds('R13: CP56 ข้อ 54; see R29 and R99', new Set(['R13', 'R29']));
    expect(parts).toEqual([{ rule: 'R13' }, ': CP56 ข้อ 54; see ', { rule: 'R29' }, ' and R99']);
  });

  it('matches suffixed ids such as R15a and R8b whole', () => {
    expect(linkRuleIds('R8b and R15a', new Set(['R8b', 'R15a', 'R8', 'R15']))).toEqual([{ rule: 'R8b' }, ' and ', { rule: 'R15a' }]);
  });
});
