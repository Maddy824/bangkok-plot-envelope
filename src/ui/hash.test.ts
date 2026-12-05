import { describe, it, expect } from 'vitest';
import { encodeHash, readHash, restoreHash, historyChange } from './hash';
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

describe('third review', () => {
  it('4 shared links preserve the full result for perturbed example and random plots', async () => {
    const { EXAMPLE_PLOT } = await import('./format');
    const { computeSite } = await import('../engine');
    const { deriveSite, roadRows, buildInput } = await import('../data/derive');
    const { readFileSync } = await import('node:fs');
    const load = (name: string) => JSON.parse(readFileSync('public/data/' + name + '.geojson', 'utf8'));
    const data = { roads: load('roads'), zones: load('zones'), stations: load('stations'), waterways: load('waterways'), buildings: null, missing: [] };
    const base = { buildingType: 'condo', widthOverrides: {}, disabledRules: [], farBonusPct: 0, design: 'B', regime: 'highrise', unitMix: null } as const;
    const perturbed = [1, -1].map(sign => EXAMPLE_PLOT.map(([x, y], k) => [x + sign * (k % 2 ? -1 : 1) * 0.000000049, y + 0.000000049] as [number, number]));
    let seed = 813;
    const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
    const plots = [...perturbed, ...Array.from({length: 24}, () => EXAMPLE_PLOT.map(([x,y]) => [x + (random() - 0.5) * 0.00001, y + (random() - 0.5) * 0.00001] as [number, number]))];
    for (const plot of plots) {
      const site = deriveSite(plot, data);
      const id = site.roads.find(r => r.name_en === 'Soi Phrom Chit' || r.name === 'Soi Phrom Chit')!.id;
      const state = { ...base, disabledRules: [], plot, widthOverrides: { [id]: 9.87 } } as unknown as AppState;
      const result = (s: AppState) => {
        const derived = deriveSite(s.plot, data);
        return computeSite(buildInput(s, roadRows(derived, s.widthOverrides), derived)!);
      };
      const original = result(state);
      expect(original.ok).toBe(true);
      const decoded = readHash(encodeHash(state));
      expect(decoded.problem).toBeNull();
      const restored = result({ ...base, ...decoded.saved } as AppState);
      expect({ gfa: restored.designs[1].gfaM2, checks: restored.designs[1].checks }).toEqual({ gfa: original.designs[1].gfaM2, checks: original.designs[1].checks });
      expect(restored).toEqual(original);
    }
  });
});

describe('frontage choices in shared links', () => {
  const base = { plot:readHash('#'+GOOD).saved.plot!, buildingType:'condo', widthOverrides:{}, disabledRules:[], farBonusPct:0, design:'A', regime:'lowrise', unitMix:null } as const;
  it('round-trips explicit road and no-road choices; absence stays automatic', () => {
    expect(encodeHash({...base,disabledRules:[]})).not.toContain('&f=');
    const hash = encodeHash({...base,disabledRules:[],frontageOverride:{0:'osm-123',2:null}});
    expect(hash).toContain('&f=0:osm-123,2:');
    expect(readHash(hash)).toMatchObject({saved:{frontageOverride:{0:'osm-123',2:null}},problem:null});
    expect(readHash('#'+GOOD).saved.frontageOverride).toBeUndefined();
  });
  it.each(['','4:osm-1','-1:osm-1','00:osm-1','0:osm-1,0:','0:%E0%A','0:__proto__','__proto__:x','0:bad%3Cid','0:osm-1&f=1:','0:foo:bar','0:'+ 'x'.repeat(129)])('rejects malformed choices %s as a whole', f => {
    const r = readHash('#'+GOOD+'&f='+f);
    expect(r.saved.frontageOverride).toBeUndefined();
    expect(r.problem).toMatch(/frontage choices/i);
  });
  it('rejects side indexes removed by cleaning', () => {
    const r=readHash('#p=100.57,13.73;100.5705,13.73;100.571,13.73;100.571,13.731;100.57,13.731&f=4:osm-1');
    expect(r.saved.frontageOverride).toBeUndefined();
    expect(r.problem).toMatch(/frontage/i);
  });
});

it('history navigation replaces the whole study, including omitted options', () => {
  const previous = restoreHash('#' + GOOD + '&w=osm-1:12&f=0:&off=R14&b=10&d=B&r=highrise&u=studio:30:100').saved;
  const next = restoreHash('#' + GOOD.replace('t=condo', 't=office'));
  expect(next.problem).toBeNull();
  expect({ ...previous, ...next.saved }).toEqual({
    plot: readHash('#' + GOOD).saved.plot, buildingType: 'office', widthOverrides: {},
    frontageOverride: {}, disabledRules: [], farBonusPct: 0, design: 'A', regime: 'lowrise', unitMix: null, showMassing: true, sun: null,
  });
  expect(restoreHash('').saved.plot).toBeNull();
});

describe('view settings in shared links', () => {
  const base = restoreHash('#' + GOOD).saved;
  it('round-trips hidden massing and an open sun study', () => {
    const sun = { dateISO: '2026-06-21', minutes: 817 };
    expect(restoreHash(encodeHash({ ...base, showMassing: false, sun })).saved).toEqual({ ...base, showMassing: false, sun });
    expect(readHash(encodeHash({ ...base, showMassing: false, sun })).problem).toBeNull();
  });
  it('old links restore the default view', () => {
    expect(base).toMatchObject({ showMassing: true, sun: null });
  });
  it.each(['scheme=maybe', 'sun=2026-02-30:540', 'sun=2026-06-21:389', 'sun=2026-06-21:1111', 'sun=2026-06-21:540.5', 'sun=2026-06-21:', 'sun=2026-06-21:540&sun=2026-06-21:600'])('reports and ignores invalid view setting %s', setting => {
    const r = restoreHash('#' + GOOD + '&' + setting);
    expect(r.problem).toMatch(/link/i);
    expect(r.saved).toMatchObject({ showMassing: true, sun: null });
  });
});

it('only plot placements and building type changes warrant a new history entry', () => {
  const base = { ...restoreHash('#' + GOOD).saved, plotPlacement: 1 } as unknown as AppState;
  const moved = base.plot!.map(([x, y]) => [x + .001, y] as [number, number]);
  expect(historyChange({ ...base, plot: moved }, base)).toBe('replace');
  expect(historyChange({ ...base, plot: moved, plotPlacement: 2 }, base)).toBe('push');
  expect(historyChange({ ...base, plot: null, plotPlacement: 2 }, base)).toBe('push');
  expect(historyChange({ ...base, buildingType: 'office' }, base)).toBe('push');
  for (const change of [
    { widthOverrides: { road: 12 } }, { frontageOverride: { 0: null } },
    { farBonusPct: 10 }, { disabledRules: ['R13'] }, { unitMix: [{ label: 'Studio', sizeM2: 30, sharePct: 100 }] },
    { design: 'B' as const }, { regime: 'highrise' as const }, { showMassing: false },
  ]) expect(historyChange({ ...base, ...change }, base)).toBe('replace');
  expect(historyChange({ ...base, coordinateDraft: 'draft', inputVersion: 3 }, base)).toBeNull();
});

it.each([
  ['w=osm-24910882:bad', /osm-24910882.*mapped.*width/i],
  ['w=osm-24910882:', /osm-24910882.*mapped.*width/i],
  ['w=osm-24910882:100', /osm-24910882.*80 m/i],
  ['b=bad', /bonus.*0%/i],
  ['b=99', /bonus.*20%/i],
  ['d=old', /scheme.*A/i],
  ['r=old', /regime.*low-rise/i],
  ['off=R999', /R999.*enabled/i],
] as const)('damaged link %s states the fallback', (setting, message) => {
  expect(restoreHash('#'+GOOD+'&'+setting).problem).toMatch(message);
});
it('empty width retains mapped road width and obsolete plot key is disclosed', () => {
  expect(restoreHash('#'+GOOD+'&w=osm-24910882:').saved.widthOverrides).toEqual({});
  expect(restoreHash('#plot=100.57,13.73;100.571,13.73;100.57,13.731&t=condo').problem).toMatch(/plot.*empty/i);
});

it('ambiguous repeated settings and malformed road identifiers are disclosed', () => {
  const r = restoreHash('#'+GOOD+'&b=10&b=20&w=%25:12,osm-1:10,osm-1:12');
  expect(r.problem).toMatch(/bonus.*first/i);
  expect(r.problem).toMatch(/road width.*mapped/i);
  expect(r.problem).toMatch(/osm-1.*12 m/i);
  expect(r.saved.farBonusPct).toBe(10);
  expect(r.saved.widthOverrides).toEqual({'osm-1':12});
});

it('restores the sixth side of an old stepped-plot frontage link', async () => {
  const { makeFrame } = await import('../engine/geo');
  const plot = [[1,0],[40,0],[40,100],[.5000013,100],[.5000013,99],[0,99]].map(p => makeFrame([100.57,13.737]).toLngLat(p as [number,number]));
  const link = readHash('#p='+plot.map(p=>p.join(',')).join(';')+'&f=5:');
  expect(link.problem).toBeNull();
  expect(link.saved.frontageOverride).toEqual({5:null});
});

it('maps an old frontage index by physical side rather than its new index, and rejects a removed diagonal', async () => {
  const { makeFrame } = await import('../engine/geo');
  const plot = [[0,0],[39.8,0],[40,.2],[40,40],[0,40]].map(p => makeFrame([100.57,13.737]).toLngLat(p as [number,number]));
  const prefix = '#p='+plot.map(p=>p.join(',')).join(';');
  expect(readHash(prefix+'&f=2:').saved.frontageOverride).toEqual({3:null});
  expect(readHash(prefix+'&f=1:').problem).toMatch(/frontage choices/i);
  const saved = restoreHash(prefix).saved;
  expect(readHash(encodeHash({...saved,frontageOverride:{2:null}})).saved.frontageOverride).toEqual({2:null});
});
