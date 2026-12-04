import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
const css = readFileSync('src/index.css', 'utf8');
const color = (name: string) => css.match(new RegExp(`--c-${name}: (#(?:[0-9a-f]{6}));`, 'i'))![1];
const light = (hex: string) => {
  const rgb = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722;
};
const contrast = (a: string, b: string) => (Math.max(light(a), light(b)) + .05) / (Math.min(light(a), light(b)) + .05);
it('normal text palette reaches WCAG AA on paper and semantic tints', () => {
  for (const fg of ['ink', 'ink-2', 'muted', 'accent']) for (const bg of ['bg', 'surface', 'raise', 'ground']) expect(contrast(color(fg), color(bg)), fg + '/' + bg).toBeGreaterThanOrEqual(4.5);
  for (const fg of ['pass', 'check', 'fail', 'volume-ink']) {
    const tint = fg === 'volume-ink' ? 'volume-soft' : fg + '-soft';
    for (const bg of ['surface', 'bg', tint]) expect(contrast(color(fg), color(bg)), fg + '/' + bg).toBeGreaterThanOrEqual(4.5);
  }
  expect(contrast('#ffffff', color('accent'))).toBeGreaterThanOrEqual(4.5);
});
