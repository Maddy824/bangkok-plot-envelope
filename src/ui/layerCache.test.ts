import { describe, expect, it, vi } from 'vitest';
import { cacheByKeys } from './layerCache';

describe('static map layer cache', () => {
  it('does not rebuild unchanged geometry on sun-only refreshes; all static inputs invalidate it', () => {
    const build = vi.fn(() => ({}));
    const cached = cacheByKeys(build);
    const plot = {};
    const first = cached([plot, 'A', 'lowrise', true, null]);
    expect(cached([plot, 'A', 'lowrise', true, null])).toBe(first);
    expect(build).toHaveBeenCalledTimes(1);
    expect(cached([plot, 'B', 'highrise', true, null])).not.toBe(first);
    expect(build).toHaveBeenCalledTimes(2);
  });
});
