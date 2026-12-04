// Which plot edges front which road.
import type { EdgeInfo, FrontageSpan, Ring, XY } from './types';
import { ASSUMPTIONS } from './rules';
import { distToSegment } from './polygon';

export interface LocalRoad {
  id: string;
  widthM: number;
  line: XY[]; // centreline polyline in local metres
  /** An OSM service lane not in the BMA register: most likely private, so not a public road for R17. */
  privateLane?: boolean;
}

/** Ignore redundant vertices for geometric calculations only. The original
 * road vertices are retained for network/junction evidence. Do not collapse
 * a reversal or a genuine bend. */
export function straightRoadLine(line: XY[]): XY[] {
  const out: XY[] = [];
  for (const p of line) {
    const last = out.at(-1);
    if (last && Math.hypot(p[0]-last[0],p[1]-last[1]) < 1e-6) continue;
    while (out.length >= 2) {
      const a = out[out.length-2], b = out[out.length-1];
      const dx = p[0]-a[0], dy = p[1]-a[1];
      const along = (b[0]-a[0])*dx+(b[1]-a[1])*dy;
      if (along <= 0 || along >= dx*dx+dy*dy || distToSegment(b,a,p)>1e-6) break;
      out.pop();
    }
    out.push(p);
  }
  return out;
}

export function nearestSegment(p: XY, line: XY[]): { i: number; d: number } {
  let best = { i: 0, d: Infinity };
  for (let i = 0; i + 1 < line.length; i++) {
    const d = distToSegment(p, line[i], line[i + 1]);
    if (d < best.d) best = { i, d };
  }
  return best;
}

export interface FrontageHint {
  edge: number;
  roadId: string;
  centerlineDistM: number;
  widthM: number;
  /** smallest width at which the edge would be detected as a frontage of this road */
  widthNeededM: number;
}

interface MeasuredSpan extends FrontageSpan {
  distanceM: number;
  segmentIndex: number;
}

/** Segment references are engine-local evidence for R17, not extra public
 * frontage spans or user-facing road identifiers. */
export interface DetectedEdge extends EdgeInfo {
  frontageSegments: { roadId: string; segmentIndex: number }[];
}

// Project each road segment onto the side and clip to the offset band. The
// measured stretch (not an arbitrary point on the side) drives frontage and hints.
function adjoiningSpans(a: XY, b: XY, length: number, roads: LocalRoad[], override: string | null | undefined, hint = false): MeasuredSpan[] {
  if (override === null || length <= 0) return [];
  const ux = (b[0] - a[0]) / length, uy = (b[1] - a[1]) / length;
  const minCos = Math.cos(ASSUMPTIONS.frontageAngleDeg * Math.PI / 180);
  const parts: {span: MeasuredSpan; offset: number; slope: number}[] = [];
  for (const r of roads) {
    if (r.privateLane || (override !== undefined && r.id !== override)) continue;
    const reach = hint ? ASSUMPTIONS.frontageHintM : r.widthM / 2 + ASSUMPTIONS.frontageExtraM;
    for (let k = 1; k < r.line.length; k++) {
      const p = r.line[k - 1], q = r.line[k];
      const dx = q[0] - p[0], dy = q[1] - p[1], L = Math.hypot(dx, dy);
      if (!L) continue;
      const cos = (dx * ux + dy * uy) / L;
      if (override === undefined && Math.abs(cos) < minCos) continue;
      const t0 = (p[0] - a[0]) * ux + (p[1] - a[1]) * uy;
      const t1 = t0 + L * cos;
      let lo = Math.max(0, Math.min(t0, t1)), hi = Math.min(length, Math.max(t0, t1));
      // Signed perpendicular distance from a + t*u to the road line.
      const d = (dx * (a[1] - p[1]) - dy * (a[0] - p[0])) / L;
      const slope = (dx * uy - dy * ux) / L;
      if (override === undefined && hi > lo) {
        if (Math.abs(slope) < 1e-12) {
          if (Math.abs(d) > reach) continue;
        } else {
          const tA = (-reach - d) / slope, tB = (reach - d) / slope;
          lo = Math.max(lo, Math.min(tA, tB));
          hi = Math.min(hi, Math.max(tA, tB));
        }
      }
      if (hi - lo > 1e-6) {
        const d0 = d + lo * slope, d1 = d + hi * slope;
        const distanceM = d0 * d1 <= 0 ? 0 : Math.min(Math.abs(d0), Math.abs(d1));
        // Normalise the signed line equation to the edge direction, so
        // opposite digitisation directions describe the same physical line.
        const sign = cos < 0 ? -1 : 1;
        parts.push({span:{roadId:r.id,widthM:r.widthM,fromM:lo,toM:hi,distanceM,segmentIndex:k-1},offset:sign*d,slope:sign*slope});
      }
    }
  }
  // Different mapped ways can also split one straight, equal-width road.
  // Preserve their IDs and intervals for R24, but use the minimum distance
  // over the entire contiguous physical stretch for the conservative R14
  // setback. A bend, width change or actual gap remains a separate stretch.
  parts.sort((a,b)=>a.span.fromM-b.span.fromM);
  const parent=parts.map((_,i)=>i);
  const root=(i:number):number => parent[i]===i ? i : (parent[i]=root(parent[i]));
  for (let i=0;i<parts.length;i++) for (let j=i+1;j<parts.length;j++) {
    const a=parts[i], b=parts[j];
    if (b.span.fromM>a.span.toM+1e-6) break;
    if (a.span.widthM!==b.span.widthM ||
        Math.abs(a.offset-b.offset)>1e-6 ||
        Math.abs(a.offset-b.offset+(a.slope-b.slope)*length)>1e-6) continue;
    parent[root(j)]=root(i);
  }
  const distances=new Map<number,number>();
  for (let i=0;i<parts.length;i++) {
    const k=root(i);
    distances.set(k,Math.min(distances.get(k)??Infinity,parts[i].span.distanceM));
  }
  return parts.map((p,i)=>({...p.span,distanceM:distances.get(root(i))!}));
}

/** Width-dependent warning uses the same projected stretches, in the wider hint band. */
export function frontageHints(ring: Ring, roads: LocalRoad[], edges: EdgeInfo[], override: Record<number, string | null> | undefined): FrontageHint[] {
  const out: FrontageHint[] = [];
  for (const e of edges) {
    if (e.roadId || (override && Object.prototype.hasOwnProperty.call(override, e.index))) continue;
    const spans = adjoiningSpans(ring[e.index], ring[(e.index + 1) % ring.length], e.lengthM, roads, undefined, true);
    let best: FrontageHint | null = null;
    for (const s of spans) {
      if (s.distanceM <= s.widthM / 2 + ASSUMPTIONS.frontageExtraM) continue;
      if (!best || s.distanceM < best.centerlineDistM) {
        best = { edge: e.index, roadId: s.roadId, centerlineDistM: s.distanceM, widthM: s.widthM, widthNeededM: 2 * (s.distanceM - ASSUMPTIONS.frontageExtraM) };
      }
    }
    if (best) out.push(best);
  }
  return out;
}

/**
 * An edge fronts a public road wherever its projected stretch lies within the
 * W/2 + 3 m band and 20° direction tolerance. Choose a deterministic representative road for the edge label; retain measured
 * stretches for setbacks and width gates.
 * Public-road overrides win even without an automatic adjoining stretch.
 */
export function detectFrontage(ring: Ring, roads: LocalRoad[], override: Record<number, string | null> | undefined): DetectedEdge[] {
  const n = ring.length;
  const out: DetectedEdge[] = [];
  for (let i = 0; i < n; i++) {
    const a = ring[i], b = ring[(i + 1) % n];
    const lengthM = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const marked = override && Object.prototype.hasOwnProperty.call(override, i) ? override[i] : undefined;
    const spans = adjoiningSpans(a, b, lengthM, roads, marked).sort((a,b) => a.fromM - b.fromM || a.toM - b.toM || a.roadId.localeCompare(b.roadId));
    const closest = spans.reduce<MeasuredSpan | null>((best, s) => !best || s.distanceM < best.distanceM - 1e-6 || (Math.abs(s.distanceM - best.distanceM) <= 1e-6 && s.roadId < best.roadId) ? s : best, null);
    const manual = marked != null ? roads.find(r => r.id === marked && !r.privateLane && r.line.length >= 2) : undefined;
    const roadId = manual?.id ?? closest?.roadId ?? null;
    const centerlineDistM = manual
      ? Math.min(nearestSegment(a, manual.line).d, nearestSegment(b, manual.line).d, nearestSegment([(a[0]+b[0])/2,(a[1]+b[1])/2], manual.line).d)
      : closest?.distanceM ?? null;
    out.push({
      index: i, lengthM, roadId, centerlineDistM,
      frontageSpans: spans.map(({segmentIndex: _, ...s}) => s),
      frontageSegments: spans.map(({roadId,segmentIndex}) => ({roadId,segmentIndex})),
    });
  }
  return out;
}
