import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { computeSite, type SiteInput } from '../../engine';
import type { RoadFC, StationFC, WaterwayFC, ZoneFC } from '../../data/load';
import { findRoads, nearWaterways, nearestStation, zoneShares } from '../../data/site';
import { EXAMPLE_PLOT } from '../format';
import { encodeHash, readHash } from '../hash';
import type { AppState } from '../../store';

const load = <T>(name: string): T => JSON.parse(readFileSync(new URL('../../../public/data/' + name, import.meta.url), 'utf8'));
const shares = zoneShares(EXAMPLE_PLOT, load<ZoneFC>('zones.geojson'));
const station = nearestStation(EXAMPLE_PLOT, load<StationFC>('stations.geojson'));
const input: SiteInput = {
  plot: EXAMPLE_PLOT,
  roads: findRoads(EXAMPLE_PLOT, load<RoadFC>('roads.geojson')).map(r => ({ id:r.id, name:r.name_en || r.name, centerline:r.centerline, widthM:r.width, widthSource:r.wsrc, osmClass:r.cls })),
  buildingType: 'condo', zoneCode: shares[0]?.code ?? null, zoneOverlaps: shares,
  waterways: nearWaterways(EXAMPLE_PLOT, load<WaterwayFC>('waterways.geojson')).inputs,
  options: { disabledRules:[], farBonusPct:0, blankWallEdges:[], stationDistanceM:station?.distM ?? null },
};

describe('actual example plot and hash integration', () => {
  it('a 60 m² mix changes parking and its checklist; the shared link gives the same result', () => {
    const before = computeSite(input);
    const mix = [{ label:'studio', sizeM2:60, sharePct:30 }, { label:'1-bed', sizeM2:60, sharePct:55 }, { label:'2-bed', sizeM2:60, sharePct:15 }];
    const edited = computeSite({ ...input, options: { ...input.options, unitMix: mix } });
    expect(edited.ok).toBe(true);
    expect(edited.designs[0].parkingRequired).toBeGreaterThan(before.designs[0].parkingRequired);
    expect(edited.designs[0].checks.find(c => c.ruleId === 'R29')!.required).not.toBe(before.designs[0].checks.find(c => c.ruleId === 'R29')!.required);
    const state = { plot: EXAMPLE_PLOT, buildingType: 'condo', widthOverrides: {}, disabledRules: [], farBonusPct: 0, design: 'A', regime: 'lowrise', unitMix: mix } as unknown as AppState;
    const restored = readHash(encodeHash(state)).saved;
    const after = computeSite({ ...input, plot: restored.plot!, options: { ...input.options, unitMix: restored.unitMix! } });
    expect(after.designs.map(d => [d.units, d.parkingRequired, d.checks])).toEqual(edited.designs.map(d => [d.units, d.parkingRequired, d.checks]));
  });
});
