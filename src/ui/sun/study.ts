// The sun study's computations, run in the sun worker (or the main-thread fallback).
// Everything in the engine's local metres around `origin` (x east, y north, z up).
import { Clipper, FillRule, type Paths64 } from 'clipper2-ts';
import type { Face, Floor, LngLat, Ring } from '../../engine';
import { MIN_SHADOW_ALTITUDE_DEG, sunPosition, type SunPosition } from '../../engine/sun';
import { facadeShade, groundShadows, solidShadow, type Prism } from '../../engine/shadow';
import { multiToPaths, toPath } from '../../engine/clip';
import { daySlots } from './time';
import { centroidOf, frontageStrips } from './summary';

type FloorLike = Pick<Floor, 'index' | 'use' | 'zBottom' | 'zTop' | 'polygons'>;

export interface NowInput {
  utcMs: number;
  origin: LngLat;
  plotLocal: Ring;
  frontage: { index: number; roadId: string | null }[];
  /** The selected scheme's floors (facade numbers; the caster unless envelopeFaces is set). */
  floors: FloorLike[];
  /** Set when the scheme is hidden on the map: the envelope casts the shadow instead. */
  envelopeFaces: Face[] | null;
  neighbours: Prism[];
}

export interface NowResult {
  utcMs: number;
  sun: SunPosition;
  tooLow: boolean;
  caster: 'scheme' | 'envelope';
  schemeShadow: Ring[][];
  neighbourShadow: Ring[][];
  strips: Ring[];
  /** Share (%) of the 10 m street strip along the frontage shaded by the scheme (or envelope); null if none / sun too low. */
  frontageShadedPct: number | null;
  /** Share (%) of the plot's open land (plot minus the scheme's footprint) shaded by neighbours. */
  openLandShadedPct: number | null;
  /** Per floor of the scheme, share (%) of its facade shaded by neighbours. */
  floors: { floorIndex: number; shadedPct: number }[];
  footprintCentroid: [number, number] | null;
}

const floorPrisms = (floors: FloorLike[]): Prism[] =>
  floors.flatMap((f) => f.polygons.filter((p) => p[0]?.length >= 3).map((p) => ({ ring: p[0], zBottom: f.zBottom, zTop: f.zTop })));

const areaOf = (paths: Paths64) => paths.reduce((s, p) => s + Clipper.area(p), 0);

/** Share (%) of `region` covered by `shadow`, or null when the region has no area. */
function coveredPct(region: Paths64, shadow: Ring[][]): number | null {
  const whole = areaOf(region);
  if (whole < 1e6) return null; // < 1 m²
  if (!shadow.length) return 0;
  const hit = areaOf(Clipper.intersect(region, multiToPaths(shadow), FillRule.NonZero));
  return Math.min(100, Math.max(0, (100 * hit) / whole));
}

export function computeNow(i: NowInput): NowResult {
  const sun = sunPosition(new Date(i.utcMs), i.origin[1], i.origin[0]);
  const tooLow = !(sun.altitudeDeg >= MIN_SHADOW_ALTITUDE_DEG);
  const caster = i.envelopeFaces ? 'envelope' : 'scheme';
  const own = floorPrisms(i.floors);
  const strips = frontageStrips(i.plotLocal, i.frontage);
  const ground = i.floors.find((f) => f.index === 0) ?? i.floors[0];
  const footprintCentroid = ground ? centroidOf(ground.polygons) : null;
  const base = { utcMs: i.utcMs, sun, tooLow, caster, strips, footprintCentroid } as const;
  if (tooLow) return { ...base, schemeShadow: [], neighbourShadow: [], frontageShadedPct: null, openLandShadedPct: null, floors: [] };

  const schemeShadow = i.envelopeFaces ? solidShadow(i.envelopeFaces, sun) : groundShadows(own, sun);
  const neighbourShadow = groundShadows(i.neighbours, sun);

  const stripPaths = strips.length ? Clipper.union(strips.map(toPath), FillRule.NonZero) : [];
  const frontageShadedPct = strips.length ? coveredPct(stripPaths, schemeShadow) : null;

  const plotPaths: Paths64 = i.plotLocal.length >= 3 ? [toPath(i.plotLocal)] : [];
  const open = own.length ? Clipper.difference(plotPaths, own.map((p) => toPath(p.ring)), FillRule.NonZero) : Clipper.union(plotPaths, FillRule.NonZero);
  const openLandShadedPct = coveredPct(open, neighbourShadow);

  const floors = facadeShade(i.floors, sun, i.neighbours);
  return { ...base, schemeShadow, neighbourShadow, frontageShadedPct, openLandShadedPct, floors };
}

export interface DayInput {
  dateISO: string;
  origin: LngLat;
  floors: FloorLike[];
  neighbours: Prism[];
}
export interface DayResult {
  dateISO: string;
  /** The lowest residential floor (index), or null if the scheme has none. */
  floorIndex: number | null;
  /** Hours of direct sun on that floor's facade, averaged over its perimeter (30-min samples). */
  hours: number | null;
}

/**
 * Hours of direct sun on the lowest residential floor's facade, averaged along its perimeter: every
 * 30 min, the sunlit share of the facade (not shaded by neighbours, and not facing away from the sun:
 * the scheme's own floors are included as blockers) times half an hour.
 */
export function computeDay(i: DayInput): DayResult {
  const floor = i.floors.find((f) => f.use === 'residential');
  if (!floor) return { dateISO: i.dateISO, floorIndex: null, hours: null };
  const blockers = [...i.neighbours, ...floorPrisms(i.floors)];
  let hours = 0;
  for (const t of daySlots(i.dateISO)) {
    const sun = sunPosition(t, i.origin[1], i.origin[0]);
    if (!(sun.altitudeDeg > 0)) continue;
    const [r] = facadeShade([floor], sun, blockers);
    hours += 0.5 * (1 - r.shadedPct / 100);
  }
  return { dateISO: i.dateISO, floorIndex: floor.index, hours };
}
