import { describe, expect, it } from 'vitest';
import { framingInsets, plotCamera } from './plotFraming';
import { MercatorCoordinate } from 'maplibre-gl';
import { makeFrame } from '../engine/geo';
import type { LngLat } from '../engine';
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


// Independent screen projection from the camera's ground target and eye-space basis.
function projected(plot: LngLat[], z: number, size: { width: number; height: number }, camera: NonNullable<ReturnType<typeof plotCamera>>) {
  const origin = MercatorCoordinate.fromLngLat(camera.center);
  const scale = 512 * 2 ** camera.zoom;
  const a = camera.bearing * Math.PI / 180, p = camera.pitch * Math.PI / 180;
  const distance = size.height / (2 * Math.tan(36.87 * Math.PI / 360));
  return plot.map(ll => {
    const point = MercatorCoordinate.fromLngLat(ll, z);
    const east = (point.x-origin.x)*scale, north = (origin.y-point.y)*scale;
    const right = east*Math.cos(a)-north*Math.sin(a);
    const forward = north*Math.cos(a)+east*Math.sin(a);
    const up = point.z*scale;
    const depth = distance + forward*Math.sin(p)-up*Math.cos(p);
    return { x: size.width/2 + distance*right/depth,
      y: size.height/2 - distance*(forward*Math.cos(p)+up*Math.sin(p))/depth, depth };
  });
}
const ll = makeFrame([100.57, 13.73]).toLngLat;
const rectangle = (w: number, h: number): LngLat[] => [[0,0],[w,0],[w,h],[0,h]].map(p => ll(p as [number,number]));
const extent = (p: { x: number; y: number }[]) => Math.max(
  Math.max(...p.map(v=>v.x))-Math.min(...p.map(v=>v.x)),
  Math.max(...p.map(v=>v.y))-Math.min(...p.map(v=>v.y)),
);

describe.each([
  { width: 864, height: 808, mobile: false },
  { width: 390, height: 280, mobile: true },
])('overlay-safe framing at $width × $height', ({ mobile, ...size }) => {
  it.each([
    [rectangle(8, 10), 5, -20],
    [EXAMPLE_PLOT, 24, -20],
    [rectangle(34, 50), 250, 45],
    [rectangle(500, 750), 250, 115],
    [rectangle(10, 600), 90, -70],
  ] as [LngLat[], number, number][])('contains the full ground-to-roof prism', (plot, z, bearing) => {
    const camera = plotCamera(plot, z, size, bearing, 36.87, mobile, 22)!;
    const insets = framingInsets(size, mobile);
    for (const point of [...projected(plot, 0, size, camera), ...projected(plot, z, size, camera)]) {
      expect(point.depth).toBeGreaterThan(0);
      // Local Mercator height scaling varies slightly with latitude.
      expect(point.x).toBeGreaterThanOrEqual(insets.side - 1);
      expect(point.x).toBeLessThanOrEqual(size.width - insets.side + 1);
      expect(point.y).toBeGreaterThanOrEqual(insets.top - 1);
      expect(point.y).toBeLessThanOrEqual(size.height - insets.bottom + 1);
    }
  });

  it('gives the ordinary plot substantially more of the canvas and fills available safe space', () => {
    const camera = plotCamera(EXAMPLE_PLOT, 24, size, -20, 36.87, mobile, 22)!;
    const ground = projected(EXAMPLE_PLOT, 0, size, camera);
    expect(extent(ground)/Math.min(size.width,size.height)).toBeGreaterThan(.48);
    expect(extent(ground)/Math.min(size.width,size.height)).toBeLessThan(.78);
  });

  it('contains a tall volume in top view as well as 3D', () => {
    const plot = rectangle(34, 50);
    const camera = plotCamera(plot, 250, size, 0, 36.87, mobile, 22, 0)!;
    expect(camera.pitch).toBe(0);
    for (const p of projected(plot, 250, size, camera)) {
      const { side, top, bottom } = framingInsets(size, mobile);
      expect(p.depth).toBeGreaterThan(0);
      expect(p.x).toBeGreaterThanOrEqual(side - 1);
      expect(p.x).toBeLessThanOrEqual(size.width - side + 1);
      expect(p.y).toBeGreaterThanOrEqual(top - 1);
      expect(p.y).toBeLessThanOrEqual(size.height - bottom + 1);
    }
  });
});

it('shifts the desktop framing into the clear area beside an open sun panel', () => {
  const size = {width:864,height:808};
  const camera = plotCamera(EXAMPLE_PLOT, 24, size, -20, 36.87, false, 22, undefined, 314)!;
  const inset = framingInsets(size,false,314);
  const scene = [...projected(EXAMPLE_PLOT,0,size,camera),...projected(EXAMPLE_PLOT,24,size,camera)];
  for (const point of scene) {
    expect(point.x).toBeGreaterThanOrEqual(inset.side-1);
    expect(point.x).toBeLessThanOrEqual(size.width-inset.right+1);
    expect(point.y).toBeGreaterThanOrEqual(inset.top-1);
    expect(point.y).toBeLessThanOrEqual(size.height-inset.bottom+1);
  }
  expect(extent(scene)/Math.min(size.width,size.height)).toBeGreaterThan(.35);
});

it('keeps an elongated empty plot clear of the phone attribution band', () => {
  const size = { width: 390, height: 273 };
  const plot = rectangle(8, 600);
  const camera = plotCamera(plot, 0, size, 33, 36.87, true, 22)!;
  for (const p of projected(plot, 0, size, camera)) {
    expect(p.y).toBeLessThanOrEqual(size.height - 40 + 1);
  }
});
