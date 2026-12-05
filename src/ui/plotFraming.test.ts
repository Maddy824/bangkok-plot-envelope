import { describe, expect, it } from 'vitest';
import { plotCamera } from './plotFraming';
import { EXAMPLE_PLOT } from './format';

describe('plot framing', () => {
  it('scales to the actual canvas rather than a fixed neighbourhood zoom', () => {
    const desktop = plotCamera(EXAMPLE_PLOT, 22, { width: 768, height: 710 }, -20, 36.87, false, 22)!;
    const phone = plotCamera(EXAMPLE_PLOT, 22, { width: 390, height: 275 }, -20, 36.87, true, 22)!;
    expect(desktop.zoom).toBeGreaterThan(18);
    expect(phone.zoom).toBeLessThan(desktop.zoom);
    expect(desktop.pitch).toBe(55);
    expect(desktop.center.lat).toBeCloseTo(13.7373, 3);
  });
  it('makes extra vertical room for a tall envelope and respects the map zoom limit', () => {
    const size = { width: 768, height: 710 };
    const low = plotCamera(EXAMPLE_PLOT, 22, size, -20, 36.87, false, 22)!;
    const tall = plotCamera(EXAMPLE_PLOT, 300, size, -20, 36.87, false, 22)!;
    expect(tall.pitch).toBeLessThan(low.pitch);
    expect(tall.zoom).toBeLessThan(low.zoom);
    expect(plotCamera(EXAMPLE_PLOT, 0, size, -20, 36.87, false, 17)!.zoom).toBeLessThanOrEqual(17);
  });
  it('can explicitly frame a north-up plan without tilting it', () => {
    const camera = plotCamera(EXAMPLE_PLOT, 0, { width: 390, height: 275 }, 0, 36.87, true, 22, 0)!;
    expect(camera.pitch).toBe(0);
    expect(camera.bearing).toBe(0);
    expect(camera.center.lng).toBeCloseTo(100.57087, 5);
  });
  it('does not fit an empty or degenerate canvas/outline', () => {
    expect(plotCamera([], 0, { width: 768, height: 710 }, 0, 36.87, false, 22)).toBeUndefined();
    expect(plotCamera(EXAMPLE_PLOT, 0, { width: 0, height: 0 }, 0, 36.87, false, 22)).toBeUndefined();
  });
});
