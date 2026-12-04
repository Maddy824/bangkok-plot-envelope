import { describe, expect, it } from 'vitest';
import type { Design, SiteResult } from '../engine';
import { studySummary } from './summary';
import { m, m2, n0, n2 } from './format';

const design = (id: Design['id'], feasible = true, units = 17): Design => ({
  id, name: id, summary: '', floors: [{ index: 0, use: 'residential', areaM2: 1000.5, zBottom: 0, zTop: 3, polygons: [] }],
  gfaM2: 1000.5, far: 2, farAreaM2: 1000.5, footprintM2: 200, openLandM2: 300,
  heightM: 3.04, roofDeckM: 3, isHighRise: false, units, parkingRequired: 0,
  parkingProvided: 0, checks: [], feasible,
});
const result = (designs: Design[] = [design('A'), design('B', false), design('C')]): SiteResult => ({
  ok: true, issues: [], origin: [100.57, 13.73], plotLocal: [], edges: [], rules: [],
  totals: { plotAreaM2: 500.1875, farBase: 8, farCap: 8, gfaCapM2: 4001.5, osrPct: 3,
    openSpacePctOfPlot: 30, coverageMaxAtCapM2: 350, bindingNote: 'Zoning cap' },
  envelopes: null, designs,
});
const rule = (id: string, enabled: boolean) => ({ id, enabled, applies: true, title: '', value: '', clause: '', confidence: 'H' as const });

describe('study summary', () => {
  it('uses the exact settled totals and the same headline rounding as the cards and report', () => {
    const r = result();
    r.designs[0].heights = { roofDeckM: 3, topM: 3.05, highRiseLineM: 23, heightPlaneMarginM: 1, isHighRise: false };
    const s = studySummary(r, true, 'units');
    expect(s).toMatchObject({
      state: 'ready', cap: `${m2(r.totals!.gfaCapM2)} FAR-counted cap`, limit: `FAR ${n2(r.totals!.farCap)} × plot area (R3)`,
      schemes: [{ id: 'A', area: m2(Math.round(r.designs[0].gfaM2)), storeys: '1 storey', height: `${m(3.05)} top`, units: '17 units' },
        { id: 'C', area: '1,001 m²', storeys: '1 storey', height: '3.0 m top', units: '17 units' }],
    });
  });

  it('never displays failed attempts or the hypothetical tower, and states when no or one design fits', () => {
    const r = result([design('B', false)]);
    r.towerScenario = { feasible: true, widthM: 10, roadId: 'road', roadName: 'Road', gfaM2: 4000, heightM: 45, units: 55, checks: [] };
    expect(studySummary(r, true, 'units')).toMatchObject({ state: 'ready', schemes: [], message: 'No fitting design' });
    r.designs.push(design('C'));
    expect(studySummary(r, true, 'units')).toMatchObject({ state: 'ready', schemes: [{ id: 'C' }], message: 'Only one fits modelled checks' });
  });

  it('discloses the bonus and the nominal cap when zoning is not checked', () => {
    const r = result();
    r.totals!.farCap = 8.8;
    r.totals!.gfaCapM2 = 4401.65;
    expect(studySummary(r, true, 'units')).toMatchObject({ limit: 'FAR 8.80 incl. bonus × plot area (R3)', cap: '4,402 m² FAR-counted cap' });
    r.rules = [rule('R3', false), rule('R26', true)];
    r.totals!.farBase = r.totals!.farCap = 10;
    expect(studySummary(r, true, 'units')).toMatchObject({ limit: 'Nominal FAR 10.00 · search limit based on R26' });
    r.rules[1].enabled = false;
    expect(studySummary(r, true, 'units')).toMatchObject({ limit: 'Nominal FAR 10.00 · search limit, not a legal cap' });
  });

  it('honours the hotel room label and the existing no-unit dash', () => {
    const r = result([design('A', true, 1234), design('B', true, 0)]);
    expect(studySummary(r, true, 'rooms')).toMatchObject({ schemes: [{ units: `${n0(1234)} rooms` }, { units: '– rooms' }] });
  });

  it('never exposes numbers in refused, absent or outdated results, even if old values remain', () => {
    const r = result();
    expect(studySummary(r, false, 'units')).toEqual({ state: 'pending', message: 'Preparing the study…' });
    expect(studySummary(null, true, 'units')).toEqual({ state: 'pending', message: 'Preparing the study…' });
    expect(studySummary({ ...r, ok: false }, true, 'units')).toEqual({ state: 'refused', message: 'Study refused — see the issues below.' });
    expect(studySummary({ ...r, totals: null }, true, 'units')).toEqual({ state: 'refused', message: 'Study refused — see the issues below.' });
  });
});
