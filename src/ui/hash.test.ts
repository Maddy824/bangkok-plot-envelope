import { describe, it, expect } from 'vitest';
import { encodeHash, readHash } from './hash';
import { BUILDING_TYPES } from '../engine/rules';
import type { AppState } from '../store';

const GOOD = 'p=100.5706,13.737068;100.5711,13.737034;100.57114,13.7373;100.57106,13.73747&t=condo';

describe('URL hash tampering', () => {
  it('a valid link restores the plot with no problem', () => {
    const r = readHash('#' + GOOD);
    expect(r.saved.plot).toHaveLength(4);
    expect(r.problem).toBeNull();
  });

  it('an empty hash is not a problem', () => {
    expect(readHash('').problem).toBeNull();
    expect(readHash('#').problem).toBeNull();
  });

  it('garbage is reported, not silently ignored', () => {
    const r = readHash('#%%%garbage&&==');
    expect(r.saved.plot).toBeUndefined();
    expect(r.problem).toMatch(/link/i);
  });

  it('one NaN corner rejects the whole plot instead of silently dropping that corner', () => {
    const r = readHash('#p=100.5706,13.737068;NaN,NaN;100.5711,13.737034;100.57114,13.7373;100.57106,13.73747');
    expect(r.saved.plot).toBeUndefined();
    expect(r.problem).toMatch(/corner/i);
  });

  it('huge numbers are rejected', () => {
    const r = readHash('#p=1e308,1e308;2e308,1;3,4');
    expect(r.saved.plot).toBeUndefined();
    expect(r.problem).toMatch(/corner/i);
  });

  it('a very long plot is rejected before it reaches the engine', () => {
    const pts = Array.from({ length: 5000 }, (_, i) => `${(100.57 + Math.cos(i) * 1e-4).toFixed(7)},${(13.737 + Math.sin(i) * 1e-4).toFixed(7)}`).join(';');
    const r = readHash('#p=' + pts);
    expect(r.saved.plot).toBeUndefined();
    expect(r.problem).toMatch(/5,000 corners/);
  });

  it('an absurd road width in the link is clamped', () => {
    expect(readHash('#' + GOOD + '&w=osm-1:1e9').saved.widthOverrides).toEqual({ 'osm-1': 80 });
  });

  it('a malformed percent-escape in the rule or width list does not throw (it would blank the page at boot)', () => {
    expect(() => readHash('#' + GOOD + '&off=%25&w=%25:12')).not.toThrow();
    expect(readHash('#' + GOOD + '&off=%25').saved.plot).toHaveLength(4);
  });
});

describe('URL hash: building type and unit mix', () => {
  const base = { plot: null, buildingType: 'condo', widthOverrides: {}, disabledRules: [], farBonusPct: 0, design: 'A', regime: 'lowrise', unitMix: null } as unknown as AppState;

  it('any building type in the registry round-trips, including the hotel', () => {
    for (const t of Object.keys(BUILDING_TYPES)) {
      const h = encodeHash({ ...base, buildingType: t });
      expect(readHash(h).saved.buildingType).toBe(t);
    }
  });

  it('an unknown building type is reported, not silently swapped', () => {
    const r = readHash('#' + GOOD.replace('t=condo', 't=castle'));
    expect(r.saved.buildingType).toBeUndefined();
    expect(r.problem).toMatch(/castle/);
    expect(r.saved.plot).toHaveLength(4);
  });

  it('no unit mix in the state writes no u= (the engine default applies)', () => {
    expect(encodeHash(base)).not.toMatch(/u=/);
  });

  it('a unit mix round-trips, labels with commas, colons and Thai included', () => {
    const unitMix = [
      { label: 'studio, small', sizeM2: 24, sharePct: 40 },
      { label: '2-bed: corner', sizeM2: 62.5, sharePct: 35.5 },
      { label: 'สามห้องนอน', sizeM2: 95, sharePct: 24.5 },
    ];
    const r = readHash(encodeHash({ ...base, unitMix }));
    expect(r.problem).toBeNull();
    expect(r.saved.unitMix).toEqual(unitMix);
  });

  it('a unit mix with an invalid entry is refused whole, with a reason', () => {
    const r = readHash('#' + GOOD + '&u=studio:28:30,tiny:5:70');
    expect(r.saved.unitMix).toBeUndefined();
    expect(r.problem).toMatch(/unit mix/i);
    expect(r.problem).toMatch(/tiny/);
    expect(r.saved.plot).toHaveLength(4);
  });

  it('a garbled unit mix does not throw', () => {
    for (const u of ['', ':::', '%E0%A', 'a:b:c', 'x:30', 'x:30:30:30', 'x:30:0']) {
      expect(() => readHash('#' + GOOD + '&u=' + u), u).not.toThrow();
      expect(readHash('#' + GOOD + '&u=' + u).saved.unitMix, u).toBeUndefined();
    }
  });
});

it('preserves unit sizes either side of the parking threshold and small shares exactly', () => {
  const mix = [{ label: 'near threshold', sizeM2: 59.999, sharePct: 0.001 }, { label: 'big', sizeM2: 60, sharePct: 99.999 }];
  const state = { plot: null, buildingType: 'condo', widthOverrides: {}, disabledRules: [], farBonusPct: 0, design: 'A', regime: 'lowrise', unitMix: mix } as unknown as AppState;
  expect(readHash(encodeHash(state)).saved.unitMix).toEqual(mix);
});
