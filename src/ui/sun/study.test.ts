import { describe, expect, it } from 'vitest';
import type { Floor, Ring } from '../../engine';
import { sunPosition } from '../../engine/sun';
import { bangkokToUtc } from './time';
import { centroidOf } from './summary';
import { computeDay, computeNow, type NowInput } from './study';

const ORIGIN: [number, number] = [100.5708, 13.7375];

const box = (x0: number, y0: number, x1: number, y1: number): Ring => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
];

// 30 x 30 m plot fronting a soi on its south edge; a 20 x 20 m, 10-storey block in the middle.
const PLOT = box(0, 0, 30, 30);
const FLOORS: Floor[] = Array.from({ length: 10 }, (_, i) => ({
  index: i,
  use: i === 0 ? 'lobby' : 'residential',
  zBottom: i * 3.2,
  zTop: (i + 1) * 3.2,
  polygons: [[box(5, 5, 25, 25)]],
  areaM2: 400,
}));

function input(dateISO: string, minutes: number, over: Partial<NowInput> = {}): NowInput {
  return {
    utcMs: bangkokToUtc(dateISO, minutes).getTime(),
    origin: ORIGIN,
    plotLocal: PLOT,
    frontage: [{ index: 0, roadId: 'soi' }],
    floors: FLOORS,
    envelopeFaces: null,
    neighbours: [],
    ...over,
  };
}

describe('sun study at one moment', () => {
  it('Bangkok, 21 June at noon: the sun is north of the zenith, so the scheme shadow falls south of its footprint', () => {
    const r = computeNow(input('2026-06-21', 12 * 60));
    expect(r.sun.altitudeDeg).toBeGreaterThan(75);
    // azimuth in the northern half (NNE before solar noon at ~12:20)
    expect(r.sun.azimuthDeg < 90 || r.sun.azimuthDeg > 270).toBe(true);
    const c = centroidOf(r.schemeShadow)!;
    expect(c[1]).toBeLessThan(15); // footprint centroid y = 15
    // ...and it reaches the soi on the south side
    expect(r.frontageShadedPct).toBeGreaterThan(0);
  });

  it('21 December at noon: the sun is low in the south, the shadow falls north and misses the south frontage', () => {
    const r = computeNow(input('2026-12-21', 12 * 60));
    expect(r.sun.azimuthDeg).toBeGreaterThan(150);
    expect(r.sun.azimuthDeg).toBeLessThan(210);
    expect(centroidOf(r.schemeShadow)![1]).toBeGreaterThan(15);
    expect(r.frontageShadedPct).toBe(0);
  });

  it('a tall neighbour to the east shades the open land and the east facade in the morning', () => {
    const tower = { ring: box(40, 0, 60, 30), zBottom: 0, zTop: 90 };
    const r = computeNow(input('2026-03-21', 8 * 60, { neighbours: [tower] }));
    expect(r.openLandShadedPct).toBeGreaterThan(20);
    expect(r.floors).toHaveLength(10);
    expect(r.floors[0].shadedPct).toBeGreaterThan(15);
    expect(r.neighbourShadow.length).toBeGreaterThan(0);
  });

  it('with the scheme hidden, the envelope casts instead (the scheme numbers stay)', () => {
    const faces = [
      { points: [[0, 0, 0], [30, 0, 0], [30, 0, 40], [0, 0, 40]] as [number, number, number][], kind: 'wall' as const, ruleId: null },
    ];
    const r = computeNow(input('2026-12-21', 9 * 60, { envelopeFaces: faces }));
    expect(r.caster).toBe('envelope');
    expect(r.schemeShadow.length).toBeGreaterThan(0);
  });

  it('below 2° of altitude nothing is drawn and the result says the sun is too low', () => {
    const r = computeNow(input('2026-12-21', 6 * 60 + 30));
    expect(sunPosition(new Date(r.utcMs), 13.7375, 100.5708).altitudeDeg).toBeLessThan(2);
    expect(r.tooLow).toBe(true);
    expect(r.schemeShadow).toEqual([]);
    expect(r.frontageShadedPct).toBeNull();
  });
});

describe('sun over the day', () => {
  it('a free-standing block: the lowest residential floor averages several hours of direct sun', () => {
    const d = computeDay({ dateISO: '2026-03-21', origin: ORIGIN, floors: FLOORS, neighbours: [] });
    expect(d.floorIndex).toBe(1);
    // four facades, each sunlit about half the day: ~6 h on average
    expect(d.hours).toBeGreaterThan(4.5);
    expect(d.hours).toBeLessThan(7.5);
  });

  it('a wall of tall neighbours all round cuts it down', () => {
    // tall slabs on all four sides
    const slabs = [
      { ring: box(-40, -40, 70, -10), zBottom: 0, zTop: 150 },
      { ring: box(-40, 40, 70, 70), zBottom: 0, zTop: 150 },
      { ring: box(-40, -10, -10, 40), zBottom: 0, zTop: 150 },
      { ring: box(40, -10, 70, 40), zBottom: 0, zTop: 150 },
    ];
    const free = computeDay({ dateISO: '2026-03-21', origin: ORIGIN, floors: FLOORS, neighbours: [] });
    const boxed = computeDay({ dateISO: '2026-03-21', origin: ORIGIN, floors: FLOORS, neighbours: slabs });
    expect(boxed.hours!).toBeLessThan(free.hours! - 2);
  });

  it('no residential floor: no number', () => {
    const d = computeDay({ dateISO: '2026-03-21', origin: ORIGIN, floors: FLOORS.map((f) => ({ ...f, use: 'office' as const })), neighbours: [] });
    expect(d.floorIndex).toBeNull();
    expect(d.hours).toBeNull();
  });
});
