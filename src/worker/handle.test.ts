import { describe, expect, it } from 'vitest';
import { handle, type StudyReply } from './handle';
import { type WireReply } from './channel';
import { computeSite, type SiteInput, type SiteResult } from '../engine';

// The example plot on Soi Phrom Chit (src/ui/format.ts); no roads, which is enough to check the protocol.
const INPUT: SiteInput = {
  plot: [
    [100.5706, 13.737068],
    [100.5711, 13.737034],
    [100.57114, 13.7373],
    [100.57106, 13.73747],
    [100.57072, 13.7375],
    [100.57064, 13.73733],
  ],
  roads: [],
  buildingType: 'condo',
  zoneCode: 'ย.10-4',
  options: { disabledRules: [], farBonusPct: 0, blankWallEdges: [], stationDistanceM: null },
};

describe('worker message handler', () => {
  it('answers a site request with exactly what computeSite returns, tagged with the request id', () => {
    const r = handle({ id: 42, slot: 'site', payload: { kind: 'site', input: INPUT } });
    expect(r.id).toBe(42);
    expect(r.ok).toBe(true);
    expect((r as Extract<WireReply, { ok: true }>).value).toEqual(computeSite(INPUT));
    expect(r.ms).toBeGreaterThanOrEqual(0);
  });

  it('reports an unknown request kind as an error instead of throwing', () => {
    const r = handle({ id: 1, slot: 'x', payload: { kind: 'nope' } as never });
    expect(r).toMatchObject({ id: 1, ok: false });
  });

  it('the result survives structured cloning (what postMessage does)', () => {
    const r = handle({ id: 1, slot: 'site', payload: { kind: 'site', input: INPUT } });
    expect(structuredClone(r)).toEqual(r);
  });
});


it('derives site context from static data in the worker and reuses it for new inputs', () => {
  const data = { buildings: null, roads: null, zones: null, stations: null, waterways: null, missing: ['roads', 'zones'] };
  const inputs = { plot: INPUT.plot, buildingType: 'condo' as const, disabledRules: [], farBonusPct: 0, unitMix: null, widthOverrides: {} };
  const first = handle({ id: 1, slot: 'site', payload: { kind: 'study', data, inputs } });
  const second = handle({ id: 2, slot: 'site', payload: { kind: 'study', inputs: { ...inputs, buildingType: 'office' } } });
  expect(first.ok && second.ok).toBe(true);
  const value = (second as Extract<WireReply, { ok: true }>).value as StudyReply;
  expect(value.input.buildingType).toBe('office');
  expect(value.result).toEqual(computeSite(value.input));
  expect(value.site).toEqual(((first as Extract<WireReply, { ok: true }>).value as StudyReply).site);
});

it('prepares static data without needing a user plot and replaces the cache on retry', () => {
  const data = { buildings: null, roads: null, zones: null, stations: null, waterways: null, missing: ['roads', 'zones'] };
  const inputs = { plot: INPUT.plot, buildingType: 'condo' as const, disabledRules: [], farBonusPct: 0, unitMix: null, widthOverrides: {} };
  expect(handle({ id: 1, slot: 'prepare', payload: { kind: 'prepare', data, input: INPUT } })).toMatchObject({ ok: true, value: null });
  const first = handle({ id: 2, slot: 'site', payload: { kind: 'study', inputs } });
  expect(first.ok).toBe(true);
  const zones = { type: 'FeatureCollection' as const, features: [{ type: 'Feature' as const, properties: { code: 'ย.10-4', zone: 'ย.10', colour: '#aaa' }, geometry: { type: 'Polygon' as const, coordinates: [[[100.56,13.73],[100.58,13.73],[100.58,13.74],[100.56,13.74],[100.56,13.73]]] } }] };
  expect(handle({ id: 3, slot: 'prepare', payload: { kind: 'prepare', data: { ...data, zones }, input: INPUT } })).toMatchObject({ ok: true, value: null });
  const second = handle({ id: 4, slot: 'site', payload: { kind: 'study', inputs } });
  expect(second).toMatchObject({ ok: true, value: { site: { zone: { code: 'ย.10-4' } } } });
});
