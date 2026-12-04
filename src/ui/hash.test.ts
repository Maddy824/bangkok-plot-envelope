import { describe, it, expect } from 'vitest';
import { readHash } from './hash';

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
