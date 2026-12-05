import { expect, it } from 'vitest';
import { contextLight, lightDirection, STUDIO_LIGHT } from './studyLight';

it('points incoming deck rays away from the sun and encodes the same compass bearing and polar angle for MapLibre', () => {
  for (const azimuthDeg of [0,90,180,270,315]) {
    const sun = { azimuthDeg, altitudeDeg: 35 };
    const [x,y,z] = lightDirection(sun)!;
    const [,az,polar] = contextLight(sun).position;
    expect(az).toBe(azimuthDeg);
    expect(polar).toBe(90 - sun.altitudeDeg);
    const a = az*Math.PI/180, p = polar*Math.PI/180;
    expect(Math.sin(a)*Math.sin(p)).toBeCloseTo(-x);
    expect(Math.cos(a)*Math.sin(p)).toBeCloseTo(-y);
    expect(Math.cos(p)).toBeCloseTo(-z);
    expect(Math.hypot(x,y,z)).toBeCloseTo(1);
  }
  expect(lightDirection(STUDIO_LIGHT)?.[2]).toBeLessThan(0);
  expect(lightDirection(null)).toBeNull();
  expect(lightDirection({azimuthDeg:0,altitudeDeg:-5})).toBeNull();
  expect(contextLight(null).intensity).toBe(0);
});
