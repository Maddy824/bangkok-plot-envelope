import { describe, it, expect } from 'vitest';
import { makeFrame } from './geo';

describe('local tangent plane', () => {
  const f = makeFrame([100.5708, 13.7375]);

  it('origin maps to 0,0', () => {
    const [x, y] = f.toLocal([100.5708, 13.7375]);
    expect(Math.abs(x)).toBeLessThan(1e-9);
    expect(Math.abs(y)).toBeLessThan(1e-9);
  });

  it('round-trips within 1 mm', () => {
    const pts: [number, number][] = [
      [100.571, 13.738],
      [100.5695, 13.7362],
      [100.5735, 13.7401],
    ];
    for (const p of pts) {
      const q = f.toLngLat(f.toLocal(p));
      const [x0, y0] = f.toLocal(p);
      const [x1, y1] = f.toLocal(q);
      expect(Math.hypot(x1 - x0, y1 - y0)).toBeLessThan(0.001);
      expect(Math.abs(q[0] - p[0])).toBeLessThan(1e-9);
      expect(Math.abs(q[1] - p[1])).toBeLessThan(1e-9);
    }
  });

  it('one degree of latitude at 13.74 N is ~110,637 m (meridian arc tables: 110,574 at 0, 110,649 at 15)', () => {
    const [, y] = f.toLocal([100.5708, 13.7385]);
    expect(y * 1000).toBeGreaterThan(110630);
    expect(y * 1000).toBeLessThan(110645);
  });

  it('one degree of longitude at 13.74 N is ~108,140 m (N cos phi)', () => {
    const [x] = f.toLocal([100.5718, 13.7375]);
    // N = 6378137/sqrt(1-e2 sin^2) = 6379341; x 0.001 deg = N cos(phi) pi/180 /1000
    expect(x).toBeCloseTo(108.143, 1);
  });
});
