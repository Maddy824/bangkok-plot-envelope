// Allowed envelope per regime, as an exact closed solid.
//
// The envelope is a height field over the ground tier footprint F_0:
//   T(p) = min(Z(p), ceiling(p)),  Z(p) = top of the highest setback tier whose footprint contains p,
// ceiling(p) = governing R17/R18 plane at p. Tier footprints are nested (setbacks only grow with
// height), so this equals the union of tier prisms cut by the planes. The solid is split into
// cells where T is a single linear function (a tier band × governing road × flat/sloped), each top
// is a planar polygon, walls are emitted wherever T jumps (plot setback line, tier steps, R18
// boundaries), and the base is F_0 at z = 0.
//
// Low-rise cap: 23 m is the roof-deck limit (R19). The envelope top is drawn at 23 m; parapets and
// roof structures (ASSUMPTIONS.parapetM) are excluded from the R19 test by definition, so designs
// keep the roof deck < 23 m and check only the highest point (deck + parapet) against the plane.
//
// High-rise display cap = min(250 m, highest plane value over F_0, height of the slimmest viable
// tower — 300 m² plates, typical floor heights — using the nominal base FAR allowance).
// The cutoff is a massing/display assumption, not a legal height limit, and does not change
// with FAR or OSR toggles or bonuses.
import earcut from 'earcut';
import type { Binding, EdgeInfo, Envelope, Face, Ring, Tier, XY, XYZ } from './types';
import { ringArea } from './polygon';
import { ASSUMPTIONS, RULES, ruleEnabled } from './rules';
import { edgeDistances, roadSetbackStretches, setbackStretches, setbackFootprintByStretch, type Regime, type SetbackOpts } from './setbacks';
import { type Governance, type Lin, planeLin, ceilingAt, clipHalf, bigBox } from './heightPlane';
import { toPath, multiToPaths, pathsToMulti, intersect, difference, union, multiArea, FIT_SCALE, SCALE, pathAtScale } from './clip';
import { Clipper, JoinType, EndType, type Paths64 } from 'clipper2-ts';
import { distToPaths } from './waterway';

export interface EnvContext {
  ring: Ring;
  edges: (EdgeInfo & { widthM: number | null })[];
  gov: Governance;
  opts: SetbackOpts;
  /** Nominal base FAR area for the fixed display / massing cutoff. */
  gfaCap: number;
  /** typical upper floor height (residential or office) for the display cap */
  floorM?: number;
  /** R27 forbidden zone around waterways (mm paths), subtracted from every tier; empty if none */
  water?: Paths64;
  /** R23 forbidden strips around actual mapped public road right-of-way. */
  roadForbidden?: Paths64;
  /** road id -> display name, for binding labels */
  roadNames?: Record<string, string>;
}

export interface EnvModel {
  envelope: Envelope;
  /** distances per tier (for checks) */
  tierDistances: number[][];
  cap: number;
  /** allowed plate region for a floor whose top is at z (setback tier and cap at z) and whose
   * highest point (z plus any parapet) is at zPlane (height-plane test) */
  regionAt(z: number, zPlane?: number, tallBuilding?: boolean): Ring[][];
  /** footprint tier index containing height z (setbacks for parts of the building up to z) */
  tierAt(z: number): number;
  ceiling(p: XY, cap: number): number;
}

const linAt = (f: Lin, p: XY) => f.a * p[0] + f.b * p[1] + f.c;

function halfPlanePath(ring: Ring, f: Lin) {
  return toPath(clipHalf(bigBox(ring), f));
}

function pointInMulti(p: XY, m: Ring[][]): boolean {
  for (const poly of m) {
    let inside = false;
    for (const r of poly) {
      for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
        const [xi, yi] = r[i];
        const [xj, yj] = r[j];
        if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
      }
    }
    if (inside) return true;
  }
  return false;
}

/** ∫ f dA over a multipolygon (rings signed: outers CCW, holes CW). */
function integrateLin(m: Ring[][], f: Lin): number {
  let A = 0;
  let Sx = 0;
  let Sy = 0;
  for (const poly of m)
    for (const r of poly)
      for (let i = 0; i < r.length; i++) {
        const [x0, y0] = r[i];
        const [x1, y1] = r[(i + 1) % r.length];
        const cr = x0 * y1 - x1 * y0;
        A += cr / 2;
        Sx += ((x0 + x1) * cr) / 6;
        Sy += ((y0 + y1) * cr) / 6;
      }
  return f.a * Sx + f.b * Sy + f.c * A;
}

function triangulate(poly: Ring[], z: (p: XY) => number): XYZ[][] {
  const flat: number[] = [];
  const holes: number[] = [];
  for (let k = 0; k < poly.length; k++) {
    if (k > 0) holes.push(flat.length / 2);
    for (const p of poly[k]) flat.push(p[0], p[1]);
  }
  const idx = earcut(flat, holes.length ? holes : undefined, 2);
  const tris: XYZ[][] = [];
  for (let i = 0; i < idx.length; i += 3) {
    const t = [idx[i], idx[i + 1], idx[i + 2]].map((j) => {
      const p: XY = [flat[2 * j], flat[2 * j + 1]];
      return [p[0], p[1], z(p)] as XYZ;
    });
    tris.push(t);
  }
  return tris;
}

interface Cell {
  polys: Ring[][];
  f: Lin; // T on this cell
  kind: 'roof' | 'slope';
  ruleId: string | null;
  roadId?: string;
}

function tierLevels(regime: Regime, cap: number, opts: SetbackOpts, roadStep: boolean): number[] {
  const lv = new Set<number>();
  if (roadStep) lv.add(RULES.R14.params.smallHeightM);
  if (!(regime === 'highrise' && ruleEnabled(opts, 'R23'))) {
    lv.add(RULES.R21.params.lowM);
    if (opts.blankWallEdges.length) lv.add(RULES.R22.params.lowM);
  }
  return [...lv].filter((z) => z < cap).sort((a, b) => a - b).concat([cap]);
}

/** Reverse a planar face if needed so its right-hand-rule (Newell) normal agrees with `hint` (outward). */
export function orientFace(points: XYZ[], hint: XYZ): XYZ[] {
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    nx += (a[1] - b[1]) * (a[2] + b[2]);
    ny += (a[2] - b[2]) * (a[0] + b[0]);
    nz += (a[0] - b[0]) * (a[1] + b[1]);
  }
  return nx * hint[0] + ny * hint[1] + nz * hint[2] < 0 ? [...points].reverse() : points;
}

/** Exact extrema of each linear height field over its clipped governing cell.
 * Cell vertices include the interior road-plane ridges missed by footprint-only sampling. */
export function planeExtrema(gov: Governance, footprint: Ring[][]): { min: number; max: number } {
  let min = Infinity, max = -Infinity;
  if (gov.pieces.length === 1) {
    const h = planeLin(gov.pieces[0].plane);
    for (const poly of footprint) for (const p of poly[0]) { const v = linAt(h, p); min = Math.min(min, v); max = Math.max(max, v); }
    return { min, max };
  }
  const F = multiToPaths(footprint);
  for (const pc of gov.pieces) {
    const h = planeLin(pc.plane);
    for (const poly of pathsToMulti(intersect(F, [toPath(pc.region)]), 1e-6)) for (const ring of poly) for (const p of ring) {
      const v = linAt(h, p);
      min = Math.min(min, v);
      max = Math.max(max, v);
    }
  }
  return { min, max };
}

export function displayCapHighrise(ctx: EnvContext, F0: Ring[][]): number {
  const floorM = ctx.floorM ?? ASSUMPTIONS.residentialFloorM;
  const nF = Math.max(1, Math.ceil(ctx.gfaCap / ASSUMPTIONS.minTowerPlateM2));
  const farH = ASSUMPTIONS.groundFloorM + (nF - 1) * floorM + ASSUMPTIONS.parapetM;
  const planeMax = ctx.gov.pieces.length ? Math.max(0, planeExtrema(ctx.gov, F0).max) : Infinity;
  return Math.min(ASSUMPTIONS.displayCapM, farH, planeMax);
}

export function buildEnvelope(ctx: EnvContext, regime: Regime): EnvModel {
  const { ring, opts, gov } = ctx;
  const lowCap = ruleEnabled(opts, 'R19') ? RULES.R19.params.highRiseM : ASSUMPTIONS.displayCapM;

  // footprints first (cap for high-rise depends on F_0)
  const provisionalCap = regime === 'lowrise' ? lowCap : ASSUMPTIONS.displayCapM;
  const roadStep = regime === 'lowrise' && ruleEnabled(opts, 'R14') && ctx.edges.some(e =>
    roadSetbackStretches(e, true).some((s,i) => s.requiredM > roadSetbackStretches(e,false)[i].requiredM));
  let levels = tierLevels(regime, provisionalCap, opts, roadStep);
  // A tall building must obey R14 at its ground plate too, not just above 8 m.
  const roadOnly = {...opts, disabledRules: [...opts.disabledRules,'R21','R22','R23']};
  const tallRoadMask = roadStep ? multiToPaths(setbackFootprintByStretch(ring,ctx.edges,edgeDistances(ctx.edges,'lowrise',9,roadOnly,true),'lowrise',roadOnly,true,9)) : null;
  const footprints: Ring[][][] = [];
  const tierDistances: number[][] = [];
  let waterLossM2 = 0;
  for (let k = 0; k < levels.length; k++) {
    const d = edgeDistances(ctx.edges, regime, levels[k], opts);
    tierDistances.push(d);
    let F = setbackFootprintByStretch(ring,ctx.edges,d,regime,opts,regime === 'highrise' || levels[k] > RULES.R14.params.smallHeightM,levels[k]);
    if (ctx.water?.length) {
      const before = multiArea(F);
      F = pathsToMulti(difference(multiToPaths(F), ctx.water));
      if (k === 0) waterLossM2 = before - multiArea(F);
    }
    if (regime === 'highrise' && ctx.roadForbidden?.length && ruleEnabled(opts, 'R23')) F = pathsToMulti(difference(multiToPaths(F), ctx.roadForbidden));
    if (k > 0) F = pathsToMulti(intersect(multiToPaths(F), multiToPaths(footprints[k - 1])));
    footprints.push(F);
  }
  let cap = provisionalCap;
  if (regime === 'highrise') {
    cap = displayCapHighrise(ctx, footprints[0]);
    const keep = levels.filter((z) => z < cap).length;
    levels = levels.slice(0, keep).concat([cap]);
    footprints.length = levels.length;
    tierDistances.length = levels.length;
  }

  const tiers: Tier[] = levels.map((zTo, k) => ({ zFrom: k === 0 ? 0 : levels[k - 1], zTo, polygons: footprints[k] }));
  const stepRule = (z: number) => (roadStep && z === RULES.R14.params.smallHeightM ? 'R14' : z === RULES.R22.params.lowM && opts.blankWallEdges.length ? 'R22' : 'R21');

  // cells
  const cells: Cell[] = [];
  const pieces = gov.pieces.length ? gov.pieces : [null];
  for (let k = 0; k < tiers.length; k++) {
    const Z = tiers[k].zTo;
    const D = k + 1 < tiers.length ? difference(multiToPaths(footprints[k]), multiToPaths(footprints[k + 1])) : multiToPaths(footprints[k]);
    if (!D.length) continue;
    const topRule = k + 1 < tiers.length ? stepRule(Z) : regime === 'lowrise' ? 'R19' : null;
    for (const pc of pieces) {
      const flatF: Lin = { a: 0, b: 0, c: Z };
      if (!pc) {
        cells.push({ polys: pathsToMulti(D, 1e-6), f: flatF, kind: 'roof', ruleId: topRule });
        continue;
      }
      const P = gov.pieces.length === 1 ? D : intersect(D, [toPath(pc.region)]);
      if (!P.length) continue;
      const h = planeLin(pc.plane);
      const flat = pathsToMulti(intersect(P, [halfPlanePath(ring, { a: h.a, b: h.b, c: h.c - Z })]), 1e-6);
      const slope = pathsToMulti(
        intersect(intersect(P, [halfPlanePath(ring, { a: -h.a, b: -h.b, c: Z - h.c })]), [halfPlanePath(ring, h)]),
        1e-6,
      );
      if (flat.length) cells.push({ polys: flat, f: flatF, kind: 'roof', ruleId: topRule });
      if (slope.length) cells.push({ polys: slope, f: h, kind: 'slope', ruleId: pc.ruleId, roadId: pc.plane.roadId });
    }
  }

  const ceiling = (p: XY, c: number) => ceilingAt(gov, p, c);
  const T = (p: XY): number => {
    let Z = -1;
    for (let k = tiers.length - 1; k >= 0; k--) {
      if (pointInMulti(p, footprints[k])) {
        Z = tiers[k].zTo;
        break;
      }
    }
    if (Z < 0) return 0;
    return Math.max(0, ceiling(p, Z));
  };

  // kink lines along which T or a neighbour's T may change form
  const kinks: Lin[] = [...gov.lines];
  const planesL = gov.pieces.map((pc) => planeLin(pc.plane));
  for (const h of planesL) {
    kinks.push(h);
    for (const t of tiers) kinks.push({ a: h.a, b: h.b, c: h.c - t.zTo });
    for (const g of planesL) if (g !== h) kinks.push({ a: h.a - g.a, b: h.b - g.b, c: h.c - g.c });
  }

  // edge -> rule for walls on the setback line
  const edgeRule = ctx.edges.map((e, i) => {
    if (regime === 'highrise' && ruleEnabled(opts, 'R23')) return 'R23';
    if (roadSetbackStretches(e,true).some(s=>s.road)) return 'R14';
    return opts.blankWallEdges.includes(i) ? 'R22' : 'R21';
  });
  const variableEdges = ctx.edges.map(e=>roadSetbackStretches(e,true).length>1);
  const wallStretches = tiers.map(t=>ctx.edges.map((e,i)=>variableEdges[i]
    ? setbackStretches(e,i,regime,t.zTo,opts,regime==='highrise'||t.zTo>RULES.R14.params.smallHeightM) : []));
  const wallRule = (a: XY, b: XY, top: number): string | null => {
    const m: XY = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const n = ring.length;
    const k = tiers.findIndex((t) => top <= t.zTo + 1e-9);
    const d = tierDistances[Math.max(0, k)];
    let best: string | null = null;
    let bd = 0.05;
    for (let i = 0; i < n; i++) {
      const p = ring[i];
      const q = ring[(i + 1) % n];
      if (variableEdges[i]) continue;
      const L = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const off = ((q[0] - p[0]) * (m[1] - p[1]) - (q[1] - p[1]) * (m[0] - p[0])) / L;
      if (Math.abs(off - d[i]) < bd) {
        bd = Math.abs(off - d[i]);
        best = edgeRule[i];
      }
    }
    if (!best) {
      for (let i=0;i<ctx.edges.length;i++) {
        const e=ctx.edges[i];
        const ss=wallStretches[Math.max(0,k)][i];
        if (ss.length<2) continue;
        const p=ring[i], q=ring[(i+1)%n], ux=(q[0]-p[0])/e.lengthM, uy=(q[1]-p[1])/e.lengthM;
        const along=(m[0]-p[0])*ux+(m[1]-p[1])*uy, off=(m[1]-p[1])*ux-(m[0]-p[0])*uy;
        const hit=ss.find(s=>along>=s.fromM-0.05&&along<=s.toM+0.05&&Math.abs(off-s.requiredM)<0.05);
        const rule = (s: typeof ss[number]) => edgeRule[i]==='R23' ? 'R23' : s.road ? 'R14' : opts.blankWallEdges.includes(i) ? 'R22' : 'R21';
        if (hit) return rule(hit);
        const step=ss.findIndex((s,j)=>j>0 && Math.abs(along-s.fromM)<0.05 && off>=Math.min(s.requiredM,ss[j-1].requiredM)-0.05 && off<=Math.max(s.requiredM,ss[j-1].requiredM)+0.05);
        if (step>0) return rule(ss[step].requiredM>=ss[step-1].requiredM ? ss[step] : ss[step-1]);
      }
    }
    if (!best && regime === 'highrise' && ctx.roadForbidden?.length && ruleEnabled(opts, 'R23') && distToPaths(m, ctx.roadForbidden) < 0.05) return 'R23';
    if (!best && ctx.water?.length && distToPaths(m, ctx.water) < 0.05) return 'R27';
    return best;
  };

  const faces: Face[] = [];
  let volume = 0;
  const EPS = 1e-6;
  for (const cell of cells) {
    volume += integrateLin(cell.polys, cell.f);
    for (const poly of cell.polys) {
      for (const tri of triangulate(poly, (p) => linAt(cell.f, p))) faces.push({ points: orientFace(tri, [0, 0, 1]), kind: cell.kind, ruleId: cell.ruleId });
      for (const r of poly) {
        for (let i = 0; i < r.length; i++) {
          const a = r[i];
          const b = r[(i + 1) % r.length];
          const dx = b[0] - a[0];
          const dy = b[1] - a[1];
          const L = Math.hypot(dx, dy);
          if (L < 1e-6) continue;
          const out: XY = [dy / L, -dx / L]; // right side = outside (outer CCW, hole CW)
          const ts = [0, 1];
          for (const f of kinks) {
            const fa = linAt(f, a);
            const fb = linAt(f, b);
            if ((fa > 0 && fb < 0) || (fa < 0 && fb > 0)) ts.push(fa / (fa - fb));
          }
          ts.sort((x, y) => x - y);
          for (let s = 0; s + 1 < ts.length; s++) {
            if (ts[s + 1] - ts[s] < 1e-9) continue;
            const P: XY = [a[0] + dx * ts[s], a[1] + dy * ts[s]];
            const Q: XY = [a[0] + dx * ts[s + 1], a[1] + dy * ts[s + 1]];
            const probe = (X: XY, toward: XY): XY => {
              const e = 1e-3;
              return [X[0] + (toward[0] - X[0]) * e + out[0] * 0.005, X[1] + (toward[1] - X[1]) * e + out[1] * 0.005];
            };
            let ownP = linAt(cell.f, P);
            let ownQ = linAt(cell.f, Q);
            let nbP = T(probe(P, Q));
            let nbQ = T(probe(Q, P));
            let P2 = P;
            let Q2 = Q;
            const dP = ownP - nbP;
            const dQ = ownQ - nbQ;
            if (dP <= EPS && dQ <= EPS) continue;
            if (dP <= EPS || dQ <= EPS) {
              // trim to where own rises above the neighbour
              const t = dP / (dP - dQ);
              const X: XY = [P[0] + (Q[0] - P[0]) * t, P[1] + (Q[1] - P[1]) * t];
              const zX = ownP + (ownQ - ownP) * t;
              if (dP <= EPS) {
                P2 = X;
                ownP = zX;
                nbP = zX;
              } else {
                Q2 = X;
                ownQ = zX;
                nbQ = zX;
              }
            }
            const pts: XYZ[] = [
              [P2[0], P2[1], nbP],
              [Q2[0], Q2[1], nbQ],
              [Q2[0], Q2[1], ownQ],
              [P2[0], P2[1], ownP],
            ];
            const dedup = pts.filter((p, j) => {
              const q = pts[(j + 1) % pts.length];
              return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) > 1e-9;
            });
            if (dedup.length >= 3) faces.push({ points: orientFace(dedup, [out[0], out[1], 0]), kind: 'wall', ruleId: nbP < 1e-9 && nbQ < 1e-9 ? wallRule(P2, Q2, Math.max(ownP, ownQ)) : stepRule(Math.min(nbP, nbQ)) });
          }
        }
      }
    }
  }
  // base
  for (const poly of footprints[0] ?? []) {
    for (const tri of triangulate(poly, () => 0)) faces.push({ points: orientFace(tri, [0, 0, -1]), kind: 'roof', ruleId: null, isBase: true } as Face);
  }

  const empty = !footprints[0]?.length || volume < 1;
  let emptyReason: string | null = null;
  if (empty) {
    const used = regime === 'highrise' && ruleEnabled(opts, 'R23') ? 'the road setback (R14) and the 6 m high-rise distance from every boundary (R23)' : 'the road setback (R14) and the boundary setbacks (R21)';
    emptyReason = !footprints[0]?.length
      ? `After ${used}, nothing of the plot is left to build on.`
      : `The height plane (R17) leaves no usable height above the setback footprint.`;
  }

  const binding = envelopeBinding({ ctx, regime, cap, empty, footprints, tierDistances, cells, waterLossM2, edgeRule });

  const envelope: Envelope = {
    regime,
    maxHeightM: cap,
    tiers,
    faces: empty ? [] : faces,
    volumeM3: empty ? 0 : volume,
    empty,
    emptyReason,
    binding,
  };

  const tierAt = (z: number) => {
    const k = tiers.findIndex((t) => z <= t.zTo + 1e-9);
    return k < 0 ? tiers.length - 1 : k;
  };
  const regionAt = (z: number, zPlane: number = z, tallBuilding = zPlane > RULES.R14.params.smallHeightM): Ring[][] => {
    if (empty || z > cap + 1e-9) return [];
    const base = multiToPaths(footprints[tierAt(z)]);
    const F = tallBuilding && tallRoadMask && z <= RULES.R14.params.smallHeightM ? intersect(base, tallRoadMask) : base;
    if (!gov.pieces.length) return pathsToMulti(F);
    if (gov.pieces.length === 1) {
      const h = planeLin(gov.pieces[0].plane);
      return pathsToMulti(intersect(F, [halfPlanePath(ring, { a: h.a, b: h.b, c: h.c - zPlane })]));
    }
    // Remove the below-height parts of the governing cells from the whole
    // footprint. Independently intersecting permitted cells with F can round
    // opposite sides of a shared edge differently, splitting an otherwise
    // continuous roof. Keep the exclusion mask on the fine grid until after
    // the Boolean operation; a two-unit outward rounding guard closes any
    // sub-micrometre cracks in the forbidden mask, conservatively.
    const forbidden = gov.pieces.flatMap(pc => {
      const h = planeLin(pc.plane);
      const bad = clipHalf(pc.region, { a: -h.a, b: -h.b, c: zPlane - h.c });
      if (bad.length < 3 || Math.abs(ringArea(bad)) < 1e-12) return [];
      return Clipper.inflatePaths([pathAtScale(bad, FIT_SCALE)], 2, JoinType.Miter, EndType.Polygon);
    });
    if (!forbidden.length) return pathsToMulti(F);
    const ratio = FIT_SCALE / SCALE;
    const fine = F.map(path => path.map(p => ({x:p.x*ratio,y:p.y*ratio})));
    const permitted = difference(fine, forbidden);
    return pathsToMulti(union(permitted.map(path => path.map(p => ({x:Math.round(p.x/ratio),y:Math.round(p.y/ratio)})))));
  };

  return { envelope, tierDistances, cap, regionAt, tierAt, ceiling };
}

const fmt0 = (x: number) => Math.round(x).toLocaleString('en-US');

/** The rule that shapes most of this envelope's top or sides, in words. */
function envelopeBinding(a: {
  ctx: EnvContext;
  regime: Regime;
  cap: number;
  empty: boolean;
  footprints: Ring[][][];
  tierDistances: number[][];
  cells: Cell[];
  waterLossM2: number;
  edgeRule: string[];
}): Binding {
  const { ctx, regime, cap, cells } = a;
  const opts = ctx.opts;
  const A0 = Math.abs(ringArea(ctx.ring));
  const F0 = multiArea(a.footprints[0] ?? []);
  const name = (id: string) => ctx.roadNames?.[id] ?? id;

  // setback losses per rule (edge length × distance, the rule's own share), for the sides
  const d = regime === 'lowrise' ? a.tierDistances[a.tierDistances.length - 1] : a.tierDistances[0];
  const loss: Record<string, number> = {};
  ctx.edges.forEach((e, i) => {
    const r = a.edgeRule[i];
    loss[r] = (loss[r] ?? 0) + e.lengthM * (d?.[i] ?? 0);
  });
  if (a.waterLossM2 > 0) loss.R27 = a.waterLossM2;
  const sides = (): Binding => {
    const [rid] = Object.entries(loss).sort((x, y) => y[1] - x[1])[0] ?? ['R21', 0];
    const lost = Math.max(0, A0 - F0);
    const share = A0 > 0 ? Math.round((lost / A0) * 100) : 0;
    switch (rid) {
      case 'R23':
        return { ruleId: 'R23', label: '6 m from every boundary (high-rise)', detail: `Every part of a high-rise, podium and basements included, must be 6 m from each boundary (R23, MR33 ข้อ 4); the setbacks take ${fmt0(lost)} m² (${share}%) of the plot at every height.` };
      case 'R14':
        return { ruleId: 'R14', label: 'Road setback', detail: `The road setback (R14, MR55 ข้อ 41) keeps the building back from the road; with the other setbacks it takes ${fmt0(lost)} m² (${share}%) of the plot.` };
      case 'R27':
        return { ruleId: 'R27', label: 'Waterway setback', detail: `The waterway setback (R27, MR55 ข้อ 42) takes ${fmt0(a.waterLossM2)} m² of the plot at every height.` };
      case 'R22':
        return { ruleId: 'R22', label: 'Blank-wall boundary distance', detail: `Blank walls must be 1 m from the boundary up to 15 m and 2 m above (R22); the setbacks take ${fmt0(lost)} m² (${share}%) of the plot.` };
      default:
        return { ruleId: 'R21', label: 'Side and rear setbacks (low-rise)', detail: `Walls with openings must be 2 m from the side and rear boundaries up to 9 m and 3 m above (R21, MR55 ข้อ 50); the setbacks take ${fmt0(lost)} m² (${share}%) of the plot.` };
    }
  };

  if (a.empty) {
    if (!a.footprints[0]?.length) return sides();
    return { ruleId: 'R17', label: 'Height plane', detail: 'The height plane (R17) leaves no usable height above the setback footprint.' };
  }

  // top: share of the footprint where the height plane is below the envelope's flat top
  const slopeBy: Record<string, number> = {};
  for (const c of cells) if (c.kind === 'slope' && c.roadId) slopeBy[c.roadId] = (slopeBy[c.roadId] ?? 0) + multiArea(c.polys);
  const slopeTotal = Object.values(slopeBy).reduce((s, x) => s + x, 0);
  if (F0 > 0 && slopeTotal / F0 > 0.5) {
    const [rid] = Object.entries(slopeBy).sort((x, y) => y[1] - x[1])[0];
    const pc = ctx.gov.pieces.find((p) => p.plane.roadId === rid)!;
    const pl = pc.plane;
    const back = Math.max(0, cap / 2 - pl.widthM);
    const ruleId = pc.ruleId;
    const why = ruleId === 'R18' ? ', the wider road, MR55 ข้อ 45–46' : pl.frontage ? '' : '; the plot does not front it, but it is the nearest public road, MR55 ข้อ 44';
    return {
      ruleId,
      label: `Height plane from ${name(rid)} (2:1)`,
      detail: `Height may be at most 2 × the distance to the far side of ${name(rid)} (${pl.widthM} m wide${why}), which keeps the envelope below its ${fmt0(cap)} m top over ${Math.round((slopeTotal / F0) * 100)}% of the footprint; it reaches ${fmt0(cap)} m only ${back.toFixed(1)} m behind the road boundary.`,
    };
  }
  if (regime === 'lowrise' && ruleEnabled(opts, 'R19')) {
    return {
      ruleId: 'R19',
      label: '23 m high-rise line (low-rise top)',
      detail: `A low-rise building's roof deck must stay below 23.00 m (R19, MR33 ข้อ 1), so the envelope is flat at 23 m over ${Math.round(100 - (F0 > 0 ? (slopeTotal / F0) * 100 : 0))}% of its footprint; going higher makes it a high-rise with 6 m setbacks all round (R23).`,
    };
  }
  return sides();
}
