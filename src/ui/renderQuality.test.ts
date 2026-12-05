import { describe, expect, it } from 'vitest';
import { RenderQuality, pixelRatioFor, DetailQuality, rendererProfile } from './renderQuality';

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

describe('automatic detailed look', () => {
  it('recognises software renderers without treating ANGLE hardware as software', () => {
    for (const renderer of ['ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)))', 'llvmpipe (LLVM 15.0)', 'Microsoft Basic Render Driver', 'Software Rasterizer']) {
      expect(rendererProfile(renderer)).toBe('software');
    }
    expect(rendererProfile('ANGLE (Apple, Apple M2, OpenGL 4.1)')).toBe('auto');
    expect(rendererProfile('')).toBe('auto');
  });

  it('never automatically enables software detail, even with fast frames', () => {
    const detail = new DetailQuality('software');
    expect(detail.enabled).toBe(false);
    for (let i = 0; i < 60; i++) detail.frame(i * 16.7);
    detail.finish();
    expect(detail.enabled).toBe(false);
    expect(detail.effective(true, 0)).toBe(true);
    expect(detail.effective(false, 0)).toBe(false);
  });

  it('starts detailed on hardware so a first visitor sees it without moving the map', () => {
    expect(new DetailQuality('auto').effective(null, 0)).toBe(true);
    expect(new DetailQuality('software').effective(null, 0)).toBe(false);
  });

  it('drops detail during slow movement and does not bring it back by itself', () => {
    const detail = new DetailQuality('auto');
    for (const t of [0, 33.3, 66.6, 83.3]) detail.frame(t);
    expect(detail.enabled).toBe(true);
    detail.frame(116.6); // third late frame, in a mixed cadence
    expect(detail.enabled).toBe(false);
    detail.finish();
    for (let i = 0; i < 30; i++) detail.frame(2000 + i * 16.7);
    detail.finish();
    expect(detail.enabled).toBe(false);
  });

  it('discards incomplete samples and respects manual choices and reduced map quality', () => {
    const detail = new DetailQuality('auto');
    for (const t of [0, 33.3, 66.6]) detail.frame(t);
    detail.reset(); // two late frames from an interrupted movement are discarded
    for (const t of [1000, 1033.3]) detail.frame(t);
    expect(detail.enabled).toBe(true);
    const fast = new DetailQuality('fast');
    expect(fast.effective(null, 0)).toBe(true);
    expect(fast.effective(null, 1)).toBe(false);
    expect(fast.effective(false, 0)).toBe(false);
    expect(fast.effective(true, 1)).toBe(true);
  });
});
