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
// tower — 300 m² plates, typical floor heights — that would exhaust the FAR cap). Above that height
// no legal design gains floor area, so the solid is cut there for display.
import earcut from 'earcut';
import type { EdgeInfo, Envelope, Face, Ring, Tier, XY, XYZ } from './types';
import { ASSUMPTIONS, RULES, ruleEnabled } from './rules';
import { edgeDistances, setbackFootprint, type Regime, type SetbackOpts } from './setbacks';
import { type Governance, type Lin, planeLin, ceilingAt, clipHalf, bigBox } from './heightPlane';
import { toPath, multiToPaths, pathsToMulti, intersect, difference, union } from './clip';

export interface EnvContext {
  ring: Ring;
  edges: (EdgeInfo & { widthM: number | null })[];
  gov: Governance;
  opts: SetbackOpts;
  gfaCap: number;
  /** typical upper floor height (residential or office) for the display cap */
  floorM?: number;
}

export interface EnvModel {
  envelope: Envelope;
  /** distances per tier (for checks) */
  tierDistances: number[][];
  cap: number;
  /** allowed plate region for a floor whose top is at z (setback tier and cap at z) and whose
   * highest point (z plus any parapet) is at zPlane (height-plane test) */
  regionAt(z: number, zPlane?: number): Ring[][];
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
}

function tierLevels(regime: Regime, cap: number, opts: SetbackOpts): number[] {
  const lv = new Set<number>();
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

export function displayCapHighrise(ctx: EnvContext, F0: Ring[][]): number {
  const floorM = ctx.floorM ?? ASSUMPTIONS.residentialFloorM;
  const nF = Math.max(1, Math.ceil(ctx.gfaCap / ASSUMPTIONS.minTowerPlateM2));
  const farH = ASSUMPTIONS.groundFloorM + (nF - 1) * floorM + ASSUMPTIONS.parapetM;
  let planeMax = 0;
  const any = ctx.gov.pieces.length > 0;
  for (const poly of F0) for (const p of poly[0]) planeMax = Math.max(planeMax, ceilingAt(ctx.gov, p, Infinity));
  return Math.min(ASSUMPTIONS.displayCapM, farH, any ? planeMax : Infinity);
}

export function buildEnvelope(ctx: EnvContext, regime: Regime): EnvModel {
  const { ring, opts, gov } = ctx;
  const lowCap = ruleEnabled(opts, 'R19') ? RULES.R19.params.highRiseM : ASSUMPTIONS.displayCapM;

  // footprints first (cap for high-rise depends on F_0)
  const provisionalCap = regime === 'lowrise' ? lowCap : ASSUMPTIONS.displayCapM;
  let levels = tierLevels(regime, provisionalCap, opts);
  const footprints: Ring[][][] = [];
  const tierDistances: number[][] = [];
  for (let k = 0; k < levels.length; k++) {
    const d = edgeDistances(ctx.edges, regime, levels[k], opts);
    tierDistances.push(d);
    let F = setbackFootprint(ring, d);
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
  const slopeRule = gov.widerRoadId ? 'R18' : 'R17';
  const stepRule = (z: number) => (z === RULES.R22.params.lowM && opts.blankWallEdges.length ? 'R22' : 'R21');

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
      const P = intersect(D, [toPath(pc.region)]);
      if (!P.length) continue;
      const h = planeLin(pc.plane);
      const flat = pathsToMulti(intersect(P, [halfPlanePath(ring, { a: h.a, b: h.b, c: h.c - Z })]), 1e-6);
      const slope = pathsToMulti(
        intersect(intersect(P, [halfPlanePath(ring, { a: -h.a, b: -h.b, c: Z - h.c })]), [halfPlanePath(ring, h)]),
        1e-6,
      );
      if (flat.length) cells.push({ polys: flat, f: flatF, kind: 'roof', ruleId: topRule });
      if (slope.length) cells.push({ polys: slope, f: h, kind: 'slope', ruleId: slopeRule });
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
    if (e.roadId) return 'R14';
    return opts.blankWallEdges.includes(i) ? 'R22' : 'R21';
  });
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
      const L = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const off = ((q[0] - p[0]) * (m[1] - p[1]) - (q[1] - p[1]) * (m[0] - p[0])) / L;
      if (Math.abs(off - d[i]) < bd) {
        bd = Math.abs(off - d[i]);
        best = edgeRule[i];
      }
    }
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

  const envelope: Envelope = {
    regime,
    maxHeightM: cap,
    tiers,
    faces: empty ? [] : faces,
    volumeM3: empty ? 0 : volume,
    empty,
    emptyReason,
  };

  const tierAt = (z: number) => {
    const k = tiers.findIndex((t) => z <= t.zTo + 1e-9);
    return k < 0 ? tiers.length - 1 : k;
  };
  const regionAt = (z: number, zPlane: number = z): Ring[][] => {
    if (empty || z > cap + 1e-9) return [];
    const F = multiToPaths(footprints[tierAt(z)]);
    if (!gov.pieces.length) return pathsToMulti(F);
    const parts = gov.pieces.flatMap((pc) => {
      const h = planeLin(pc.plane);
      return intersect(intersect(F, [toPath(pc.region)]), [halfPlanePath(ring, { a: h.a, b: h.b, c: h.c - zPlane })]);
    });
    return pathsToMulti(union(parts));
  };

  return { envelope, tierDistances, cap, regionAt, tierAt, ceiling };
}
