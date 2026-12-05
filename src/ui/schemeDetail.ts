// Presentation geometry only, in the result's east/north metre frame. Nothing is fed back to the study.
import { Clipper, ClipType, FillRule, JoinType, EndType, PolyTree64, type PolyPath64, type Path64, type Paths64 } from 'clipper2-ts';
import { makeFrame } from '../engine/geo';
import { distToSegment, ringArea } from '../engine/polygon';
import type { RoadFC, WaterwayFC } from '../data/load';
import type { Design, Envelope, FloorUse, LngLat, Ring, RoadInput, XY, XYZ } from '../engine';

export const DETAIL_LIMITS = { vertices: 2800, dividers: 2400, trees: 12, roadSegments: 1500 } as const;
export type Finish = 'slab' | 'slab-edge' | 'glazing' | 'ground' | 'parking' | 'roof' | 'parapet' | 'trunk' | 'canopy';
export interface DetailSolid {
  polygon: XYZ[][];
  height: number;
  use: FloorUse;
  finish: Finish;
  tone?: number;
}
export interface DetailLine {
  path: XYZ[];
  use: FloorUse;
  kind: 'divider' | 'louvre';
}
export interface SchemeDetail {
  solids: DetailSolid[];
  lines: DetailLine[];
  ground: Ring[][];
  trees: XY[];
  degraded: boolean;
}
const lift = (p: Ring[], z: number): XYZ[][] => p.map(r => r.map(([x, y]) => [x, y, z]));
const empty = (): SchemeDetail => ({ solids: [], lines: [], ground: [], trees: [], degraded: true });

// Only the bounded illustrative ground and parapet need clipping. Use a separate
// millimetre-scale presentation mask; the legal geometry stays in its worker.
const MM = 1000;
const toPath = (r: Ring): Path64 => r.map(([x,y]) => ({ x: Math.round(x*MM), y: Math.round(y*MM) }));
const toPaths = (poly: Ring[]): Paths64 => poly.map((r, i) => toPath((ringArea(r) > 0) === (i === 0) ? r : [...r].reverse()));
const fromPath = (path: Path64): Ring => path.map(p => [p.x/MM, p.y/MM]);

function subtract(subject: Paths64, mask: Paths64): Ring[][] {
  const tree = new PolyTree64();
  Clipper.booleanOpWithPolyTree(ClipType.Difference, subject, mask, tree, FillRule.NonZero);
  const polygons: Ring[][] = [];
  // The tree alternates filled polygons, holes and filled islands.
  const walk = (parent: PolyPath64) => {
    for (let i = 0; i < parent.count; i++) {
      const outer = parent.child(i);
      if (!outer.polygon) continue;
      const rings = [fromPath(outer.polygon)];
      for (let j = 0; j < outer.count; j++) {
        const hole = outer.child(j);
        if (hole.polygon) rings.push(fromPath(hole.polygon));
        walk(hole);
      }
      polygons.push(rings);
    }
  };
  walk(tree);
  return polygons;
}

function inside(p: XY, ring: Ring): boolean {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [x, y] = ring[i], [u, v] = ring[j];
    if ((y > p[1]) !== (v > p[1]) && p[0] < x + (u - x) * (p[1] - y) / (v - y)) hit = !hit;
  }
  return hit;
}

function clearOfRing(p: XY, ring: Ring, radius: number): boolean {
  return ring.every((a, i) => distToSegment(p, a, ring[(i + 1) % ring.length]) >= radius);
}

const TREE_RADIUS = 1.8;
const TREE_CLEARANCE = 2.1;

// Stable seeded variation, independent of the number of candidates rejected by the mask.
function variation(x: number, y: number, channel: number): number {
  let n = Math.imul(x + 1, 73856093) ^ Math.imul(y + 1, 19349663) ^ Math.imul(channel + 1, 83492791);
  n = Math.imul(n ^ (n >>> 16), 0x45d9f3b);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

interface Tree { center: XY; radius: number; height: number; tone: number; angle: number }
function planting(ground: Ring[][]): Tree[] {
  if (!ground.length) return [];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [outer] of ground) for (const [x, y] of outer) {
    x0 = Math.min(x, x0); y0 = Math.min(y, y0);
    x1 = Math.max(x, x1); y1 = Math.max(y, y1);
  }
  // Stable grid, bounded even for very long/narrow or extremely large plots.
  const step = Math.max(6.5, (x1 - x0) / 20, (y1 - y0) / 20);
  const trees: Tree[] = [];
  const clear = (p: XY) => ground.some(poly => inside(p, poly[0]) && !poly.slice(1).some(r => inside(p, r))
    && poly.every(r => clearOfRing(p, r, TREE_CLEARANCE)));
  for (let j = 0, y = y0 + step / 2; y < y1; y += step, j++) {
    for (let i = 0, x = x0 + step / 2; x < x1; x += step, i++) {
      const p: XY = [x + (variation(i,j,0)-.5)*1.6, y + (variation(i,j,1)-.5)*1.6];
      const center: XY = clear(p) ? p : [x,y];
      if (clear(center)) {
        trees.push({ center, radius: TREE_RADIUS * (.76 + .24*variation(i,j,2)),
          height: 3.3 + .9*variation(i,j,3), tone: .12 + .68*variation(i,j,4), angle: variation(i,j,5)*Math.PI });
        if (trees.length === DETAIL_LIMITS.trees) return trees;
      }
    }
  }
  return trees;
}

function openGround(plot: Ring, design: Design, origin: LngLat, roads: readonly RoadInput[], mappedRoads?: RoadFC | null, mappedWaterways?: WaterwayFC | null): Ring[][] {
  if (plot.length < 3 || mappedRoads === null || mappedWaterways === null) return [];
  const frame = makeFrame(origin);
  const strips: Paths64 = [];
  const x0 = Math.min(...plot.map(p => p[0])), x1 = Math.max(...plot.map(p => p[0]));
  const y0 = Math.min(...plot.map(p => p[1])), y1 = Math.max(...plot.map(p => p[1]));
  // Candidate roads in the study are capped at eight. Check the complete mapped road
  // source too, including service lanes, and use the wider of mapped / study ROW.
  const overrides = new Map(roads.map(r => [r.id, r.widthM]));
  const addStrip = (centerline: LngLat[], width: number) => {
    const reach = Math.max(0, width) / 2 + .1;
    for (let i = 1; i < centerline.length; i++) {
      const a = frame.toLocal(centerline[i-1]), b = frame.toLocal(centerline[i]);
      const pad = reach * Math.SQRT2; // square end caps can extend diagonally
      if (Math.max(a[0], b[0]) + pad < x0 || Math.min(a[0], b[0]) - pad > x1 ||
          Math.max(a[1], b[1]) + pad < y0 || Math.min(a[1], b[1]) - pad > y1) continue;
      if (strips.length >= DETAIL_LIMITS.roadSegments) return false;
      if (Math.hypot(a[0]-b[0], a[1]-b[1]) > 0) strips.push(...Clipper.inflatePaths([toPath([a,b])], reach*MM, JoinType.Miter, EndType.Square));
    }
    return true;
  };
  for (const road of roads) if (!addStrip(road.centerline, road.widthM)) return [];
  for (const f of mappedRoads?.features ?? []) {
    if (!addStrip(f.geometry.coordinates as LngLat[], Math.max(f.properties.width, overrides.get(f.properties.id) ?? 0))) return [];
  }
  // Mask mapped open water independently of the legal setback switch.
  const water: Paths64 = [];
  let waterVertices = 0;
  for (const f of mappedWaterways?.features ?? []) {
    if (f.properties.covered) continue;
    const g = f.geometry;
    if (g.type === 'LineString') {
      // Square caps conservatively cover the full width at bends and endpoints.
      if (!addStrip(g.coordinates as LngLat[], f.properties.width)) return [];
    } else for (const coordinates of g.type === 'Polygon' ? [g.coordinates] : g.coordinates) {
      const poly = coordinates.map(r => (r as LngLat[]).map(frame.toLocal));
      const outer = poly[0];
      if (!outer?.length || outer.every(p => p[0] < x0) || outer.every(p => p[0] > x1) ||
          outer.every(p => p[1] < y0) || outer.every(p => p[1] > y1)) continue;
      waterVertices += poly.reduce((n, r) => n + r.length, 0);
      if (waterVertices > DETAIL_LIMITS.vertices) return [];
      water.push(...toPaths(poly));
    }
  }
  // Exclude the projection of every floor, not just the ground plate (including overhangs).
  const occupied = [...design.floors.flatMap(f => f.polygons.flatMap(toPaths)), ...strips, ...water];
  const ground = subtract(toPaths([plot]), occupied);
  return ground.reduce((sum, poly) => sum + poly.reduce((n, r) => n + r.length, 0), 0) <= DETAIL_LIMITS.vertices ? ground : [];
}

/** Bands occupy the original floor extents; the parapet stays within the displayed tier. */
export function buildSchemeDetail(design: Design, plot: Ring, origin: LngLat, roads: readonly RoadInput[], mappedRoads?: RoadFC | null, mappedWaterways?: WaterwayFC | null, envelope?: Envelope): SchemeDetail {
  let vertices = 0, estimatedDividers = 0;
  for (const f of design.floors) for (const poly of f.polygons) for (const r of poly) {
    vertices += r.length;
    if (vertices > DETAIL_LIMITS.vertices) return empty();
    for (let i = 0; i < r.length; i++) {
      const a = r[i], b = r[(i + 1) % r.length];
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (length >= 2.8) estimatedDividers += Math.max(0, Math.round(length / (f.index === 0 ? 3.8 : 2.8)) - 1) + (f.use === 'parking' ? 2 : 0);
    }
  }
  const degraded = design.floors.length >= 70 || estimatedDividers > DETAIL_LIMITS.dividers || Math.abs(ringArea(plot)) >= 20_000;
  // Very tall/large schemes keep the use-coloured bands, but not the fine linework.
  const out: SchemeDetail = { solids: [], lines: [], ground: [], trees: [], degraded };
  const top = Math.max(...design.floors.map(f => f.zTop));
  // The legal parapet exemption can extend above a displayed tier or cap.
  const tierTop = envelope?.tiers.find(t => top <= t.zTo + 1e-9)?.zTo ?? envelope?.maxHeightM ?? Infinity;
  const roofTop = Math.min(design.heightM, tierTop, envelope?.maxHeightM ?? Infinity);
  for (const f of design.floors) {
    const h = f.zTop - f.zBottom;
    if (!(h > 0)) continue;
    const ground = f.index === 0;
    const parking = f.use === 'parking';
    const sill = f.zBottom + h * (ground ? .08 : parking ? .17 : .22);
    const head = f.zTop - h * (parking ? .20 : ground ? .15 : .14);
    for (const poly of f.polygons) {
      const band = (z: number, end: number, finish: Finish) => {
        if (end > z) out.solids.push({ polygon: lift(poly, z), height: end - z, finish, use: f.use });
      };
      band(f.zBottom + (ground ? Math.min(.02, h * .01) : 0), sill, 'slab');
      band(sill, head, parking ? 'parking' : ground ? 'ground' : 'glazing');
      const lip = !degraded && f.zTop !== top ? Math.min(.12, (f.zTop-head)*.4) : 0;
      band(head, f.zTop - lip, f.zTop === top ? 'roof' : 'slab');
      band(f.zTop - lip, f.zTop, 'slab-edge');
      if (!degraded) for (const [ri, ring] of poly.entries()) {
        // Exterior of the solid is right of CCW outer / CW hole; also accept reversed inputs.
        const side = (ringArea(ring) >= 0) === (ri === 0) ? 1 : -1;
        for (let i = 0; i < ring.length; i++) {
          const a = ring[i], b = ring[(i + 1) % ring.length];
          const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy);
          if (len < 2.8) continue;
          const offset = .001 * side; // stay within the engine’s 3 mm construction margin
          const at = (t: number, z: number): XYZ => [a[0] + dx*t + dy/len*offset, a[1] + dy*t - dx/len*offset, z];
          const bays = Math.max(1, Math.round(len / (ground ? 3.8 : 2.8)));
          // Centred, equal-width bays per edge, never a divider on a corner.
          for (let k = 1; k < bays && out.lines.length < DETAIL_LIMITS.dividers; k++) {
            out.lines.push({ path: [at(k/bays, sill), at(k/bays, head)], use: f.use, kind: 'divider' });
          }
          if (parking && out.lines.length + 2 <= DETAIL_LIMITS.dividers) for (const t of [1/3, 2/3]) {
            const z = sill + (head - sill)*t;
            out.lines.push({ path: [at(.02, z), at(.98, z)], use: f.use, kind: 'louvre' });
          }
        }
      }
      if (f.zTop === top && roofTop > top) {
        // A thin wall wholly inside the plate, following its outer and courtyard boundaries.
        const paths = toPaths(poly);
        const inset = Clipper.inflatePaths(paths, -.19 * MM, JoinType.Miter, EndType.Polygon);
        if (inset.length) for (const rim of subtract(paths, inset)) {
          out.solids.push({ polygon: lift(rim, top), height: roofTop - top, use: f.use, finish: 'parapet' });
        }
      }
    }
  }
  if (!degraded) {
    out.ground = openGround(plot, design, origin, roads, mappedRoads, mappedWaterways);
    const trees = planting(out.ground);
    out.trees = trees.map(t => t.center);
    for (const {center: [x,y], radius, height, tone, angle} of trees) {
      const round = (r: number): Ring => Array.from({ length: 16 }, (_, i) => [
        x + r*Math.cos(angle+i*Math.PI/8), y + r*Math.sin(angle+i*Math.PI/8),
      ]);
      out.solids.push({ polygon: lift([round(.13)], .025), height: height*.45, use: 'lobby', finish: 'trunk' });
      // Rounded, tapered crown silhouette; every slice stays inside the original clearance disk.
      const crown = [[.37,.48,.58], [.48,.59,.88], [.59,.73,1], [.73,.85,.88], [.85,.95,.60], [.95,1,.28]];
      for (const [from,to,r] of crown) out.solids.push({
        polygon: lift([round(radius*r)], height*from), height: height*(to-from),
        use: 'amenity', finish: 'canopy', tone: Math.min(1, tone + (from-.6)*.25),
      });
    }
  }
  return out;
}
