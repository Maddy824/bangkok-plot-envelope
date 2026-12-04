import { describe, expect, it } from 'vitest';
import { RenderQuality, pixelRatioFor } from './renderQuality';

describe('map render quality', () => {
  it('keeps native resolution at 60 fps and ignores isolated stalls and idle gaps', () => {
    const q = new RenderQuality();
    let t = 0;
    for (let i = 0; i < 60; i++) expect(q.frame(t += 16.7)).toBe(0);
    expect(q.frame(t += 150)).toBe(0);
    for (let i = 0; i < 30; i++) expect(q.frame(t += 16.7)).toBe(0);
    q.reset();
    expect(q.frame(t += 10000)).toBe(0);
  });

  it('reduces quality after sustained slow frames, then re-evaluates before reducing further', () => {
    const q = new RenderQuality();
    let t = 0;
    for (let i = 0; i < 8; i++) expect(q.frame(t += 42)).toBe(0);
    expect(q.frame(t += 42)).toBe(1);
    for (let i = 0; i < 8; i++) expect(q.frame(t += 42)).toBe(1);
    expect(q.frame(t += 42)).toBe(2);
    q.reset();
    expect(q.frame(t += 1000)).toBe(2);
    expect(pixelRatioFor(1, 0)).toBe(1);
    expect(pixelRatioFor(1, 1)).toBe(.75);
    expect(pixelRatioFor(1, 2)).toBe(.6);
    expect(pixelRatioFor(2, 1)).toBe(1);
    expect(pixelRatioFor(2, 2)).toBe(.75);
  });

  it('does not degrade at a stable 30 fps or from a single late frame in a window', () => {
    const q = new RenderQuality();
    let t = 0;
    for (let i = 0; i < 60; i++) expect(q.frame(t += i === 10 ? 80 : 33.3)).toBe(0);
  });
});

it('recognises the alternating 33 and 50 ms cadence of a 24 fps map', () => {
  const q = new RenderQuality();
  let t = 0;
  for (let i = 0; i < 9; i++) q.frame(t += i % 2 ? 50 : 33.3);
  expect(q.frame(t += 33.3)).toBe(1);
});

it('discards an unapplied resize proposal when movement ends or a plot fit interrupts it', () => {
  const q = new RenderQuality();
  let t = 0;
  for (let i = 0; i < 8; i++) expect(q.frame(t += 42)).toBe(0);
  expect(q.frame(t += 42)).toBe(1);
  q.reset(0);
  for (let i = 0; i < 8; i++) expect(q.frame(t += 42)).toBe(0);
  expect(q.frame(t += 42)).toBe(1);
  q.reset(1);
  expect(q.frame(t += 42)).toBe(1);
});
