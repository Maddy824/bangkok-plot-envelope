// R17 height planes and R18 governing road.
// For road r: h_r(p) = slope × (s_r(p) + W_r/2), where s_r is the signed distance from the
// infinite line through an adjoining centreline stretch (or, for a road the plot does
// not front, its nearest stretch), positive toward the plot.
// This is 2 × the distance to the far road boundary: a plane.
import type { Ring, RoadNetwork, XY } from './types';
import { ASSUMPTIONS, RULES, ruleEnabled } from './rules';
import { nearestSegment, type DetectedEdge, type LocalRoad } from './frontage';
import { physicalRoadIds } from './roadNetwork';
import { distToSegment } from './polygon';

export interface Plane {
  roadId: string;
  /** Physical road grouping for R18; geometry is still per stretch. */
  physicalRoadId?: string;
  widthM: number;
  nx: number; // unit normal toward the plot
  ny: number;
  s0: number; // s(p) = nx·x + ny·y + s0
  dirX: number; // road direction (unit)
  dirY: number;
  /** The plot fronts this road (MR55 ข้อ 45–46 apply only between such roads). */
  frontage: boolean;
}

/** Linear function f(p) = a·x + b·y + c. */
export interface Lin {
  a: number;
  b: number;
  c: number;
}

export const sDist = (pl: Plane, p: XY) => pl.nx * p[0] + pl.ny * p[1] + pl.s0;
export const planeHeight = (pl: Plane, p: XY) => RULES.R17.params.slope * (sDist(pl, p) + pl.widthM / 2);
export const planeLin = (pl: Plane): Lin => {
  const k = RULES.R17.params.slope;
  return { a: k * pl.nx, b: k * pl.ny, c: k * (pl.s0 + pl.widthM / 2) };
};
/** distance from p to r's near boundary */
const nearDist = (pl: Plane, p: XY) => sDist(pl, p) - pl.widthM / 2;
export const planeRoad = (pl: Plane) => pl.physicalRoadId ?? pl.roadId;

/** Distance of a centreline segment to the plot boundary. */
function segmentRingDistance(ring: Ring, a: XY, b: XY): number {
  let d = Infinity;
  for (let k = 0; k < ring.length; k++) {
    const p = ring[k], q = ring[(k + 1) % ring.length];
    d = Math.min(d, distToSegment(p, a, b), distToSegment(a, p, q), distToSegment(b, p, q));
  }
  return d;
}

/**
 * R17 uses every measured adjoining stretch, not a single selected frontage
 * edge. For non-fronted physical roads, use the nearest stretch(s), subject
 * to the existing search radius and right-of-way-extension exclusion.
 * R18 counts connected same-name public ways as one road, not one per plane.
 */
export function buildPlanes(ring: Ring, edges: DetectedEdge[], roads: LocalRoad[], network: RoadNetwork = {}): Plane[] {
  const out: Plane[] = [];
  const n = ring.length;
  const physical = physicalRoadIds(network);
  const cx = ring.reduce((s, p) => s + p[0], 0) / n;
  const cy = ring.reduce((s, p) => s + p[1], 0) / n;
  const make = (r: LocalRoad, i: number, frontage: boolean): Plane => {
    const q = r.line[i];
    const q2 = r.line[i + 1];
    const L = Math.hypot(q2[0] - q[0], q2[1] - q[1]);
    const dirX = (q2[0] - q[0]) / L;
    const dirY = (q2[1] - q[1]) / L;
    let nx = -dirY;
    let ny = dirX;
    // orient toward the plot centroid side
    if (nx * (cx - q[0]) + ny * (cy - q[1]) < 0) {
      nx = -nx;
      ny = -ny;
    }
    return { roadId: r.id, physicalRoadId: physical.get(r.id) ?? r.id, widthM: r.widthM, nx, ny, s0: -(nx * q[0] + ny * q[1]), dirX, dirY, frontage };
  };
  const groups = new Map<string, LocalRoad[]>();
  for (const r of roads) {
    if (r.line.length < 2 || r.privateLane) continue;
    const key = physical.get(r.id) ?? r.id;
    const group = groups.get(key);
    if (group) group.push(r);
    else groups.set(key,[r]);
  }
  const adjoining = new Map<string, Set<number>>();
  const add = (id: string, segment: number) => {
    if (!adjoining.has(id)) adjoining.set(id,new Set());
    adjoining.get(id)!.add(segment);
  };
  for (const e of edges) {
    for (const s of e.frontageSegments) add(s.roadId,s.segmentIndex);
    // A manual assignment can have no measured adjoining stretch. Retain
    // the manual plane without pretending it contributes to measured length.
    if (e.roadId && !e.frontageSegments.some(s=>s.roadId===e.roadId)) {
      const r = roads.find(r=>r.id===e.roadId);
      if (!r || r.line.length<2 || r.privateLane) continue;
      const a=ring[e.index], b=ring[(e.index+1)%n];
      add(r.id,nearestSegment([(a[0]+b[0])/2,(a[1]+b[1])/2],r.line).i);
    }
  }
  for (const group of groups.values()) {
    if (group.some(r=>adjoining.has(r.id))) {
      for (const r of group) for (const i of [...(adjoining.get(r.id)??[])].sort((a,b)=>a-b)) {
        out.push(make(r,i,true));
      }
    } else {
      // Find the nearest *physical* stretch before the line-extension test.
      // Include coincident minimum distances rather than selecting by ID.
      const segments = group.flatMap(r=>r.line.slice(1).map((b,i)=>({r,i,d:segmentRingDistance(ring,r.line[i],b)})));
      const min = Math.min(...segments.map(s=>s.d));
      if (min > ASSUMPTIONS.planeRoadMaxM) continue;
      for (const {r,i,d} of segments) {
        if (d > min + 1e-6) continue;
        const pl = make(r,i,false);
        const inside = r.widthM / 2 - RULES.R14.params.inRoadToleranceM;
        if (ring.some(p=>sDist(pl,p)<inside)) continue;
        out.push(pl);
      }
    }
  }
  // Merge redundant planes only within the same physical road. Coincident
  // stretches of different roads must retain their identities through the R18
  // eligibility test; nearestCells integrates coincident fields just once.
  const unique: Plane[] = [];
  for (const pl of out) {
    const same = unique.findIndex(p => planeRoad(p) === planeRoad(pl) && Math.abs(p.nx - pl.nx) < 1e-8 && Math.abs(p.ny - pl.ny) < 1e-8 &&
      Math.abs(p.s0 - pl.s0) < 1e-6 && p.widthM === pl.widthM);
    if (same < 0) unique.push(pl);
    else if (pl.frontage && !unique[same].frontage) unique[same] = pl;
  }
  return unique;
}

export interface GovPiece {
  plane: Plane;
  region: Ring; // convex, large; pieces partition the plane
  /** R18 where a fronted road's plane was replaced by the wider fronted road's (MR55 ข้อ 45–46), else R17. */
  ruleId: 'R17' | 'R18';
}

export interface Governance {
  pieces: GovPiece[];
  widerRoadId: string | null;
  /** boundaries between pieces, as lines f(p) = 0 (for exact envelope splitting) */
  lines: Lin[];
  note: string;
}

function extentAlong(ring: Ring, dx: number, dy: number): number {
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of ring) {
    const t = p[0] * dx + p[1] * dy;
    lo = Math.min(lo, t);
    hi = Math.max(hi, t);
  }
  return hi - lo;
}

/** Clip a convex polygon by the half-plane f(p) ≥ 0 (Sutherland–Hodgman). */
export function clipHalf(poly: Ring, f: Lin): Ring {
  const out: Ring = [];
  const val = (p: XY) => f.a * p[0] + f.b * p[1] + f.c;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    const vp = val(p);
    const vq = val(q);
    if (vp >= 0) out.push(p);
    if ((vp >= 0) !== (vq >= 0)) {
      const t = vp / (vp - vq);
      out.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]);
    }
  }
  return out;
}

export function bigBox(ring: Ring, pad = 2000): Ring {
  const xs = ring.map((p) => p[0]);
  const ys = ring.map((p) => p[1]);
  const x0 = Math.min(...xs) - pad;
  const x1 = Math.max(...xs) + pad;
  const y0 = Math.min(...ys) - pad;
  const y1 = Math.max(...ys) + pad;
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
}

/** The wider physical frontage road's planes if MR55 ข้อ 45–46 apply.
 * If widths vary, require every wider stretch to be strictly wider than
 * every competing road stretch. Check the geometric gates for all pairs:
 * a bend must not acquire the exemption by arbitrarily choosing one leg. */
function widerFronted(ring: Ring, front: Plane[], opts: { disabledRules: string[] }): Plane[] | null {
  if (front.length < 2 || !ruleEnabled(opts, 'R18')) return null;
  const groups = new Map<string, Plane[]>();
  for (const p of front) {
    const key=planeRoad(p);
    if (!groups.has(key)) groups.set(key,[]);
    groups.get(key)!.push(p);
  }
  if (groups.size < 2) return null;
  const p18 = RULES.R18.params;
  // Inclusive geometric lengths, at the mm resolution of the local frame.
  const lengthResolutionM = 0.001;
  const wide = [...groups.values()].find(group =>
    Math.min(...group.map(p=>p.widthM)) > Math.max(...front.filter(p=>planeRoad(p)!==planeRoad(group[0])).map(p=>p.widthM)));
  if (!wide) return null;
  const other = front.filter(p=>planeRoad(p)!==planeRoad(wide[0]));
  const cx = ring.reduce((s,p)=>s+p[0],0)/ring.length;
  const cy = ring.reduce((s,p)=>s+p[1],0)/ring.length;
  for (const w of wide) for (const o of other) {
    const cosA = Math.abs(o.dirX*w.dirX+o.dirY*w.dirY);
    const angle = Math.acos(Math.min(1,cosA))*180/Math.PI;
    let ok: boolean;
    if (angle > p18.cornerAngleDeg) {
      ok=extentAlong(ring,o.dirX,o.dirY)<=p18.maxLengthM+lengthResolutionM;
    } else {
      const opposite=o.nx*w.nx+o.ny*w.ny<0;
      const apart=nearDist(o,[cx,cy])+nearDist(w,[cx,cy]);
      ok=opposite && apart<=p18.maxApartM+lengthResolutionM && extentAlong(ring,w.dirX,w.dirY)<=p18.maxLengthM+lengthResolutionM;
    }
    if (!ok) return null;
  }
  return wide;
}

/** Partition one region by nearest near-boundary fields. A replacement plane
 * is constant within this region (one leg of a wider road, if R18 applies).
 * Coincident fields take the lower governed height; only identical fields
 * use cell indices to avoid integrating the same area twice. */
function nearestCells(planes: Plane[], box: Ring, lines: Lin[], replacement?: Plane, allWide = false): GovPiece[] {
  const gov = (p: Plane) => replacement && p.frontage ? replacement : p;
  const ruleOf = (p: Plane): 'R17'|'R18' => (allWide || (replacement && p.frontage)) ? 'R18':'R17';
  if (new Set(planes.map(gov)).size === 1) return [{plane:gov(planes[0]),region:box,ruleId:ruleOf(planes[0])}];
  const pieces: GovPiece[] = [];
  for (let i=0;i<planes.length;i++) {
    const a=planes[i];
    let region=box;
    for (let j=0;j<planes.length;j++) {
      if (i===j) continue;
      const b=planes[j];
      // nearDist_b − nearDist_a ≥ 0
      const f: Lin={a:b.nx-a.nx,b:b.ny-a.ny,c:b.s0-b.widthM/2-(a.s0-a.widthM/2)};
      if (Math.abs(f.a)<1e-8 && Math.abs(f.b)<1e-8 && Math.abs(f.c)<1e-6) {
        const ha=planeLin(gov(a)), hb=planeLin(gov(b));
        const lower={a:hb.a-ha.a,b:hb.b-ha.b,c:hb.c-ha.c};
        if (Math.abs(lower.a)<1e-8 && Math.abs(lower.b)<1e-8 && Math.abs(lower.c)<1e-6) {
          if (i>j) {region=[];break;}
        } else {
          region=clipHalf(region,lower);
          if (i<j) lines.push(lower);
        }
        continue;
      }
      region=clipHalf(region,f);
      if (i<j && gov(a)!==gov(b)) lines.push(f);
    }
    if (region.length>=3) pieces.push({plane:gov(a),region,ruleId:ruleOf(a)});
  }
  return pieces;
}

/**
 * R17 selects the nearest near-boundary field at each point. When R18 gives
 * the height to a wider physical road, take the nearest stretch of that
 * wider road wherever a frontage governs. Non-fronted roads retain their
 * ordinary nearest-road cells.
 */
export function governing(ring: Ring, planes: Plane[], opts: { disabledRules: string[] }): Governance {
  const box=bigBox(ring);
  if (!planes.length) return {pieces:[],widerRoadId:null,lines:[],note:'No height plane (R17 off or no road).'};
  const wide=widerFronted(ring,planes.filter(p=>p.frontage),opts);
  const lines: Lin[]=[];
  const allFront=planes.every(p=>p.frontage);
  let pieces: GovPiece[];
  if (!wide) {
    pieces=nearestCells(planes,box,lines);
  } else if (allFront) {
    pieces=nearestCells(wide,box,lines,undefined,true);
  } else if (wide.length===1) {
    pieces=nearestCells(planes,box,lines,wide[0]);
  } else {
    // First partition by the wide road's own geometry, then apply that
    // plane only in the frontage portions of each partition.
    const wideCells=nearestCells(wide,box,lines);
    pieces=wideCells.flatMap(pc=>nearestCells(planes,pc.region,lines,pc.plane));
  }
  const widerRoadId=wide?.[0].roadId??null;
  const note=wide
    ? allFront
      ? `The wider road (${wide[0].widthM} m) governs the height plane everywhere (MR55 ข้อ 45–46).`
      : `The wider road (${wide[0].widthM} m) governs the height plane next to the roads the plot fronts (MR55 ข้อ 45–46); elsewhere each point takes the nearest public road (ข้อ 44).`
    : planes.length===1 ? 'Height plane from the only road that governs here.' : 'Each point takes the height plane of the nearest public road (MR55 ข้อ 44).';
  return {pieces,widerRoadId,lines,note};
}

function inConvex(p: XY, poly: Ring): boolean {
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) < -1e-9) return false;
  }
  return true;
}

/** Governing piece at p (the nearest-road piece containing p; ties take the lower). */
export function pieceAt(g: Governance, p: XY): GovPiece | null {
  let best: GovPiece | null = null;
  let bh = Infinity;
  for (const pc of g.pieces) {
    if (!inConvex(p, pc.region)) continue;
    const h = planeHeight(pc.plane, p);
    if (h < bh) {
      bh = h;
      best = pc;
    }
  }
  return best;
}

/** Governing plane at p. */
export function planeAt(g: Governance, p: XY): Plane | null {
  return pieceAt(g, p)?.plane ?? null;
}

/** Allowed highest point at p: min(governing plane, cap). */
export function ceilingAt(g: Governance, p: XY, cap: number): number {
  const pl = planeAt(g, p);
  return pl ? Math.min(cap, planeHeight(pl, p)) : cap;
}
