// Two concept designs, discrete floors (ASSUMPTIONS), each checked against the rules.
// A: mid-rise below 23 m (low-rise regime). B: tower on podium (high-rise regime).
import type { BuildingType, Check, Design, EdgeInfo, Floor, FloorUse, Ring, SiteOptions, Totals, XY } from './types';
import { ASSUMPTIONS, RULES, ruleEnabled } from './rules';
import type { EnvModel } from './envelope';
import { edgeDistances, type Regime } from './setbacks';
import { largestRect, trimRect, candidateAngles, makeRect, type RectFit } from './rect';
import { distToSegment } from './polygon';
import { multiToPaths, difference, intersect, pathsToMulti, toPath, multiArea } from './clip';
import { planeAt, planeHeight, type Plane } from './heightPlane';
import { openLandMin } from './totals';
import type { Governance } from './heightPlane';

export function regimeOf(roofDeckM: number, gfaM2: number): Regime {
  return roofDeckM >= RULES.R19.params.highRiseM || gfaM2 >= RULES.R20.params.extraLargeM2 ? 'highrise' : 'lowrise';
}

export interface DesignContext {
  A: number;
  ring: Ring;
  edges: (EdgeInfo & { widthM: number | null })[];
  totals: Totals;
  type: BuildingType;
  opts: SiteOptions;
  low: EnvModel;
  high: EnvModel;
  gov: Governance;
}

const fmt = (x: number, d = 0) => x.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });

interface Plate {
  use: FloorUse;
  height: number;
  rect: RectFit;
}

function stack(plates: Plate[]): Floor[] {
  let z = 0;
  return plates.map((p, i) => {
    const f: Floor = { index: i, use: p.use, zBottom: z, zTop: z + p.height, polygons: [[p.rect.ring]], areaM2: p.rect.area };
    z += p.height;
    return f;
  });
}

function rectInside(r: RectFit, region: Ring[][]): boolean {
  if (!region.length) return false;
  const out = pathsToMulti(difference([toPath(r.ring)], multiToPaths(region)), 0);
  let a = 0;
  for (const poly of out) for (const ring of poly) for (let i = 0; i < ring.length; i++) {
    const p = ring[i], q = ring[(i + 1) % ring.length];
    a += (p[0] * q[1] - q[0] * p[1]) / 2;
  }
  return a < 1e-3;
}

function parkingRequired(gfa: number, ctx: DesignContext): number {
  if (ctx.type !== 'condo' || !ruleEnabled(ctx.opts, 'R29')) return 0;
  const p = RULES.R29.params;
  if (gfa <= p.appliesAboveM2) return 0;
  const unitsBig = 0; // ASSUMPTIONS.avgUnitM2 < 60: no unit ≥ 60 m²
  return Math.max(unitsBig, Math.ceil(gfa / p.m2PerSpace));
}

const spacesOn = (f: Floor) => (f.use === 'parking' ? Math.floor(f.areaM2 / ASSUMPTIONS.parkingM2PerSpace) : f.use === 'lobby' ? Math.floor(Math.max(0, f.areaM2 - ASSUMPTIONS.lobbyM2) / ASSUMPTIONS.parkingM2PerSpace) : 0);

function finish(id: 'A' | 'B', name: string, floors: Floor[], ctx: DesignContext, summary: string, extraChecks: Check[] = []): Design {
  const gfa = floors.reduce((s, f) => s + f.areaM2, 0);
  const footprint = floors.length ? floors[0].areaM2 : 0;
  const top = floors[floors.length - 1];
  const roofDeck = top ? top.zTop : 0;
  const height = top ? roofDeck + ASSUMPTIONS.parapetM : 0;
  const resUse: FloorUse = ctx.type === 'office' ? 'office' : 'residential';
  const resGfa = floors.filter((f) => f.use === resUse).reduce((s, f) => s + f.areaM2, 0);
  const units = ctx.type === 'condo' ? Math.floor((resGfa * ASSUMPTIONS.netToGross) / ASSUMPTIONS.avgUnitM2) : 0;
  const d: Design = {
    id,
    name,
    summary,
    floors,
    gfaM2: gfa,
    far: gfa / ctx.A,
    footprintM2: footprint,
    openLandM2: ctx.A - footprint,
    heightM: height,
    roofDeckM: roofDeck,
    isHighRise: floors.length > 0 && regimeOf(roofDeck, gfa) === 'highrise',
    units,
    parkingRequired: parkingRequired(gfa, ctx),
    parkingProvided: floors.reduce((s, f) => s + spacesOn(f), 0),
    checks: [],
    feasible: false,
  };
  d.checks = [...extraChecks, ...checksFor(d, id === 'A' ? 'lowrise' : 'highrise', ctx)];
  d.feasible = floors.length > 0 && !d.checks.some((c) => c.status === 'fail');
  return d;
}

/** Turn bottom floors into parking until R29 is met (GFA, hence the requirement, is unchanged). */
function assignParking(floors: Floor[], ctx: DesignContext, from: number) {
  const req = parkingRequired(floors.reduce((s, f) => s + f.areaM2, 0), ctx);
  let prov = floors.reduce((s, f) => s + spacesOn(f), 0);
  for (let i = from; i < floors.length - 1 && prov < req; i++) {
    if (floors[i].use === 'parking') continue;
    floors[i].use = 'parking';
    prov = floors.reduce((s, f) => s + spacesOn(f), 0);
  }
}

export function designA(ctx: DesignContext): Design {
  const name = 'Mid-rise below 23 m';
  const typ = ctx.type === 'office' ? ASSUMPTIONS.officeFloorM : ASSUMPTIONS.residentialFloorM;
  const resUse: FloorUse = ctx.type === 'office' ? 'office' : 'residential';
  const angles = candidateAngles(ctx.ring);
  const [minD, maxD] = ASSUMPTIONS.slabDepthM;
  const hrLimit = ruleEnabled(ctx.opts, 'R19') ? RULES.R19.params.highRiseM : ctx.low.cap;
  const xlLimit = ruleEnabled(ctx.opts, 'R20') ? RULES.R20.params.extraLargeM2 - 1 : Infinity;
  const osPct = ctx.totals.openSpacePctOfPlot / 100;
  const osr = ctx.totals.osrPct / 100;
  let best: { n: number; rect: RectFit; gfa: number; limit: string } | null = null;
  let nMax = 0;
  while (ASSUMPTIONS.groundFloorM + (nMax + 1) * typ < hrLimit - 1e-9 && ASSUMPTIONS.groundFloorM + (nMax + 1) * typ <= ctx.low.cap + 1e-9) nMax++;
  if (ASSUMPTIONS.groundFloorM >= hrLimit - 1e-9) nMax = -1;
  const cache = new Map<string, RectFit | null>();
  // tallest first; prune when even a plate filling the whole region could not beat the best
  for (let n = nMax; n >= 0; n--) {
    const deck = ASSUMPTIONS.groundFloorM + n * typ;
    const region = ctx.low.regionAt(deck, deck + ASSUMPTIONS.parapetM);
    const N = n + 1;
    const lim: [number, string][] = [
      [ctx.A * (1 - osPct), `open space (${ctx.type === 'office' ? 'R16' : 'R15'})`],
      [ctx.A / (1 + osr * N), 'the OSR (R4–R5)'],
      [ctx.totals.gfaCapM2 / N, 'the FAR cap (R3)'],
      [xlLimit / N, 'the 10,000 m² extra-large threshold (R20)'],
    ];
    const regionA = multiArea(region);
    const ub = N * Math.min(regionA, ...lim.map((l) => l[0]));
    if (best && ub <= best.gfa + 1e-6) continue;
    const key = `${ctx.low.tierAt(deck)}:${regionA.toFixed(3)}`;
    let r = cache.get(key);
    if (r === undefined) {
      r = largestRect(region, angles, { minDepth: minD, maxDepth: maxD, maxLength: Infinity });
      cache.set(key, r);
    }
    if (!r) continue;
    lim.unshift([r.area, 'the largest slab that fits the setbacks and height plane']);
    const [maxF, limit] = lim.reduce((a, b) => (b[0] < a[0] - 1e-9 ? b : a));
    const rr = trimRect(r, maxF);
    const gfa = N * rr.area;
    if (rr.area > 0 && (!best || gfa > best.gfa + 1e-6 || (Math.abs(gfa - best.gfa) <= 1e-6 && n < best.n))) best = { n, rect: rr, gfa, limit };
  }
  if (!best) {
    const why = ctx.low.envelope.empty ? ctx.low.envelope.emptyReason! : `No ${minD}–${maxD} m deep slab fits inside the low-rise setbacks and height plane.`;
    return finish('A', name, [], ctx, `No fit: ${why}`);
  }
  const plates: Plate[] = [{ use: 'lobby', height: ASSUMPTIONS.groundFloorM, rect: best.rect }];
  for (let i = 0; i < best.n; i++) plates.push({ use: resUse, height: typ, rect: best.rect });
  const floors = stack(plates);
  if (ctx.type === 'condo') assignParking(floors, ctx, 1);
  const N = floors.length;
  const deck = floors[N - 1].zTop;
  const summary = `${N} storeys of a ${fmt(best.rect.depth, 1)} × ${fmt(best.rect.length, 1)} m slab, roof deck ${fmt(deck, 1)} m (below the 23 m high-rise line, R19); plate limited by ${best.limit}; reaches FAR ${fmt(best.gfa / ctx.A, 2)} of ${fmt(ctx.totals.farCap, 1)}.`;
  return finish('A', name, floors, ctx, summary);
}

export function designB(ctx: DesignContext): Design {
  const name = 'Tower on podium';
  const typ = ctx.type === 'office' ? ASSUMPTIONS.officeFloorM : ASSUMPTIONS.residentialFloorM;
  const resUse: FloorUse = ctx.type === 'office' ? 'office' : 'residential';
  const angles = candidateAngles(ctx.ring);
  const frontCheck = r24Check(ctx, ctx.totals.gfaCapM2);
  if (ctx.high.envelope.empty) {
    return finish('B', name, [], ctx, `No fit: ${ctx.high.envelope.emptyReason}`, frontCheck ? [frontCheck] : []);
  }
  const cap = ctx.totals.gfaCapM2;
  const coverage = Math.max(0, ctx.totals.coverageMaxAtCapM2);
  const [tMin, tMax] = ASSUMPTIONS.towerDepthM;
  let result: { floors: Floor[]; stop: string } | null = null;
  const cache = new Map<string, RectFit | null>();
  const search = (tag: string, region: Ring[][], o: { minDepth: number; maxDepth: number; maxLength: number }, angs: number[]) => {
    const key = `${tag}:${multiArea(region).toFixed(3)}`;
    if (!cache.has(key)) cache.set(key, largestRect(region, angs, o));
    return cache.get(key)!;
  };
  const towerOpts = { minDepth: tMin, maxDepth: tMax, maxLength: ASSUMPTIONS.towerMaxLengthM };
  // podium floors: enough parking for GFA at the cap (actual GFA ≤ cap, so this never under-provides);
  // the loop only advances if the podium plate shrinks with height
  let pStart = 1;
  {
    const pod0 = search('pod', ctx.high.regionAt(ASSUMPTIONS.groundFloorM, ASSUMPTIONS.groundFloorM + ASSUMPTIONS.parapetM), { minDepth: ASSUMPTIONS.rasterM, maxDepth: Infinity, maxLength: Infinity }, angles);
    if (pod0) {
      const a = trimRect(pod0, coverage).area;
      const need = parkingRequired(cap, ctx);
      const ground = Math.floor(Math.max(0, a - ASSUMPTIONS.lobbyM2) / ASSUMPTIONS.parkingM2PerSpace);
      const per = Math.floor(a / ASSUMPTIONS.parkingM2PerSpace);
      if (need > ground && per > 0) pStart = Math.min(ASSUMPTIONS.maxPodiumFloors, 1 + Math.ceil((need - ground) / per));
    }
  }
  for (let p = pStart; p <= ASSUMPTIONS.maxPodiumFloors; p++) {
    const zPod = ASSUMPTIONS.groundFloorM + (p - 1) * ASSUMPTIONS.parkingFloorM;
    if (zPod > ctx.high.cap) break;
    const podReg = ctx.high.regionAt(zPod, zPod + ASSUMPTIONS.parapetM);
    const pod0 = search('pod', podReg, { minDepth: ASSUMPTIONS.rasterM, maxDepth: Infinity, maxLength: Infinity }, angles);
    if (!pod0) break;
    const pod = trimRect(pod0, coverage);
    if (pod.area <= 0) break;
    const plates: Plate[] = [{ use: 'lobby', height: ASSUMPTIONS.groundFloorM, rect: pod }];
    for (let i = 1; i < p; i++) plates.push({ use: 'parking', height: ASSUMPTIONS.parkingFloorM, rect: pod });
    const P = p * pod.area;
    // uniform tower of k floors: plate = best rectangle in the region allowed at its top (∩ podium)
    const plateFor = (k: number): RectFit | null => {
      const zt = zPod + k * typ;
      if (zt > ctx.high.cap + 1e-9) return null;
      const reg = pathsToMulti(intersect(multiToPaths(ctx.high.regionAt(zt, zt + ASSUMPTIONS.parapetM)), [toPath(pod.ring)]));
      const r = search('tower', reg, towerOpts, [pod.angle]);
      return r && r.area >= ASSUMPTIONS.minTowerPlateM2 ? r : null;
    };
    let stop: string;
    let k = 0;
    let plate: RectFit | null = null;
    if (cap - P < ASSUMPTIONS.minTowerPlateM2) stop = 'the FAR cap (R3)';
    else if (!plateFor(1)) stop = `no ${tMin}–${tMax} m deep tower plate of ${ASSUMPTIONS.minTowerPlateM2} m² fits`;
    else {
      // kMax: tallest feasible tower (feasibility is monotone: the region shrinks with height)
      let lo = 1;
      let hi = 2;
      while (plateFor(hi) && hi < 400) { lo = hi; hi *= 2; }
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (plateFor(m)) lo = m; else hi = m; }
      const kMax = lo;
      const gfaOf = (kk: number) => Math.min(cap, P + kk * plateFor(kk)!.area);
      // best k on a geometric grid (k × plate(k) is a step function of the plane cuts)
      let kBest = kMax;
      for (let kk = 1; ; kk *= 2) {
        const kc = Math.min(kk, kMax);
        const g = gfaOf(kc);
        const gb = gfaOf(kBest);
        if (g > gb + 1e-6 || (g >= gb - 1e-6 && kc < kBest)) kBest = kc;
        if (kc === kMax) break;
      }
      if (gfaOf(kBest) >= cap - 1e-6) {
        const a0 = plateFor(kBest)!.area;
        k = Math.min(kBest, Math.max(1, Math.ceil((cap - P) / a0 - 1e-9)));
        stop = 'the FAR cap (R3)';
      } else {
        k = kBest;
        stop = 'the height plane (R17)';
      }
      plate = plateFor(k)!;
    }
    let gfa = P;
    let z = zPod;
    for (let i = 0; i < k && plate; i++) {
      const rem = cap - gfa;
      if (rem < ASSUMPTIONS.minTowerPlateM2) break;
      const r = plate.area > rem ? trimRect(plate, rem) : plate;
      plates.push({ use: resUse, height: typ, rect: r });
      gfa += r.area;
      z += typ;
    }
    // keep stacking above, stepping back where the height plane cuts
    let cur = plate;
    while (cur && cap - gfa >= ASSUMPTIONS.minTowerPlateM2 && z + typ <= ctx.high.cap + 1e-9) {
      const zt = z + typ;
      let next: RectFit | null =
        ctx.high.tierAt(zt) === ctx.high.tierAt(z) && underPlane(cur.ring, zt + ASSUMPTIONS.parapetM, ctx.gov) ? cur : null;
      if (!next && ctx.gov.pieces.length === 1 && ctx.high.tierAt(zt) === ctx.high.tierAt(z)) {
        next = stepBack(cur, ctx.gov.pieces[0].plane, zt + ASSUMPTIONS.parapetM, tMin);
      } else if (!next) {
        const reg = pathsToMulti(intersect(multiToPaths(ctx.high.regionAt(zt, zt + ASSUMPTIONS.parapetM)), [toPath(cur.ring)]));
        next = rectInside(cur, reg) ? cur : largestRect(reg, [cur.angle], towerOpts);
      }
      if (!next || next.area < ASSUMPTIONS.minTowerPlateM2) break;
      const rem = cap - gfa;
      const r = next.area > rem ? trimRect(next, rem) : next;
      plates.push({ use: resUse, height: typ, rect: r });
      gfa += r.area;
      cur = next;
      z = zt;
      stop = cap - gfa < ASSUMPTIONS.minTowerPlateM2 ? 'the FAR cap (R3)' : 'the height plane (R17)';
    }
    const floors = stack(plates);
    result = { floors, stop };
    const req = parkingRequired(gfa, ctx);
    const prov = floors.reduce((s, f) => s + spacesOn(f), 0);
    if (prov >= req) break;
  }
  if (!result) return finish('B', name, [], ctx, 'No fit: no podium fits inside the 6 m high-rise setbacks (R23).', frontCheck ? [frontCheck] : []);
  const fl = result.floors;
  const tower = fl.filter((f) => f.use === resUse);
  const gfa = fl.reduce((s, f) => s + f.areaM2, 0);
  const pods = fl.length - tower.length;
  const summary = tower.length
    ? `${pods}-storey podium and ${tower.length}-storey tower (roof deck ${fmt(fl[fl.length - 1].zTop, 1)} m); stops at ${result.stop}; reaches FAR ${fmt(gfa / ctx.A, 2)} of ${fmt(ctx.totals.farCap, 1)}.`
    : `No tower: ${result.stop}. Podium only.`;
  return finish('B', name, fl, ctx, summary, frontCheck ? [frontCheck] : []);
}

function r24Check(ctx: DesignContext, gfa: number): Check | null {
  if (!ruleEnabled(ctx.opts, 'R24')) return null;
  const p = RULES.R24.params;
  const need = gfa > p.largeGfaM2 ? p.roadMinLargeM : p.roadMinM;
  const byRoad = new Map<string, { w: number; len: number }>();
  for (const e of ctx.edges) {
    if (!e.roadId || e.widthM === null) continue;
    const r = byRoad.get(e.roadId) ?? { w: e.widthM, len: 0 };
    r.len += e.lengthM;
    byRoad.set(e.roadId, r);
  }
  const best = [...byRoad.values()].sort((a, b) => b.w - a.w)[0];
  const ok = [...byRoad.values()].some((r) => r.w >= need && r.len >= p.frontageM);
  return {
    ruleId: 'R24',
    label: 'High-rise frontage and road width',
    required: `≥ ${p.frontageM} m of frontage on a road ≥ ${need} m wide`,
    actual: best ? `${fmt(best.len, 1)} m on a ${fmt(best.w, 1)} m road` : 'no frontage',
    status: ok ? 'pass' : 'fail',
  };
}

/**
 * True if every point of the convex ring is under the governing plane at height H. The ceiling is
 * linear inside each R18 piece, so corners plus both sides of every crossing of a piece boundary suffice.
 */
function underPlane(r: Ring, H: number, gov: Governance): boolean {
  if (!gov.pieces.length) return true;
  const pts: XY[] = [...r];
  for (let i = 0; i < r.length; i++) {
    const a = r[i], b = r[(i + 1) % r.length];
    for (const f of gov.lines) {
      const fa = f.a * a[0] + f.b * a[1] + f.c;
      const fb = f.a * b[0] + f.b * b[1] + f.c;
      if ((fa > 0) !== (fb > 0)) {
        const t = fa / (fa - fb);
        for (const e of [-1e-6, 1e-6]) pts.push([a[0] + (b[0] - a[0]) * (t + e), a[1] + (b[1] - a[1]) * (t + e)]);
      }
    }
  }
  return pts.every((p) => {
    const pl = planeAt(gov, p);
    return !pl || planeHeight(pl, p) >= H - 1e-9;
  });
}

/**
 * Largest sub-rectangle of r (same orientation) under a single plane at height H, cutting either
 * the length or the depth from the low side. Exact for one plane: h is linear on the rectangle.
 */
function stepBack(r: RectFit, pl: Plane, H: number, minDepth: number): RectFit | null {
  const h0 = planeHeight(pl, r.origin);
  const k = RULES.R17.params.slope;
  const gu = k * (pl.nx * r.u[0] + pl.ny * r.u[1]);
  const gv = k * (pl.nx * r.v[0] + pl.ny * r.v[1]);
  const L = r.length;
  const D = r.depth;
  const cands: RectFit[] = [];
  const shift = (du: number, dv: number, l: number, d: number) =>
    makeRect([r.origin[0] + r.u[0] * du + r.v[0] * dv, r.origin[1] + r.u[1] * du + r.v[1] * dv], r.u, r.v, l, d, r.angle);
  // cut along u: keep the side where h is higher; the worst v is the low end of v
  if (Math.abs(gu) > 1e-12) {
    const minV = Math.min(0, gv * D);
    const uStar = (H - h0 - minV) / gu; // h(u, worst v) = H
    if (gu > 0 && uStar < L) cands.push(shift(Math.max(0, uStar), 0, L - Math.max(0, uStar), D));
    if (gu < 0 && uStar > 0) cands.push(shift(0, 0, Math.min(L, uStar), D));
  }
  if (Math.abs(gv) > 1e-12) {
    const minU = Math.min(0, gu * L);
    const vStar = (H - h0 - minU) / gv;
    if (gv > 0 && vStar < D && D - Math.max(0, vStar) >= minDepth) cands.push(shift(0, Math.max(0, vStar), L, D - Math.max(0, vStar)));
    if (gv < 0 && vStar > 0 && Math.min(D, vStar) >= minDepth) cands.push(shift(0, 0, L, Math.min(D, vStar)));
  }
  const ok = cands.filter((c) => c.ring.every((p) => planeHeight(pl, p) >= H - 1e-6));
  return ok.length ? ok.reduce((a, b) => (b.area > a.area ? b : a)) : null;
}

function pointInRect(p: XY, r: Ring): boolean {
  for (let i = 0; i < r.length; i++) {
    const a = r[i], b = r[(i + 1) % r.length];
    if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) < -1e-6) return false;
  }
  return true;
}

function checksFor(d: Design, regime: Regime, ctx: DesignContext): Check[] {
  const { opts, totals, A } = ctx;
  const on = (id: string) => ruleEnabled(opts, id);
  const out: Check[] = [];
  const st = (ok: boolean): 'pass' | 'fail' => (ok ? 'pass' : 'fail');
  if (!d.floors.length) return out;
  const hr = d.isHighRise;
  // zone use
  if (ctx.type === 'condo') {
    if (on('R8')) out.push({ ruleId: 'R8', label: 'Condominium allowed in ย.10', required: 'Allowed, no size, road or station condition', actual: 'Condominium', status: 'pass' });
  } else if (on('R8a')) {
    const p = RULES.R8a.params;
    const opArea = d.gfaM2 * ASSUMPTIONS.netToGross;
    const road = Math.max(0, ...ctx.edges.filter((e) => e.roadId).map((e) => e.widthM ?? 0));
    const station = opts.stationDistanceM;
    const ok = opArea <= p.officeAreaM2 || road >= p.roadMinM || (station !== null && station <= p.stationM);
    out.push({
      ruleId: 'R8a',
      label: 'Office use in ย.10',
      required: `Operating area ≤ ${fmt(p.officeAreaM2)} m², or a road ≥ ${p.roadMinM} m, or a station ≤ ${p.stationM} m`,
      actual: `≈ ${fmt(opArea)} m² operating area (75% of GFA, assumption); road ${fmt(road, 1)} m; station ${station === null ? 'unknown' : fmt(station) + ' m'}`,
      status: st(ok),
    });
  }
  out.push({ ruleId: 'R3', label: 'Floor area ratio', required: `GFA ≤ ${fmt(totals.gfaCapM2)} m² (FAR ${fmt(totals.farCap, 2)})`, actual: `${fmt(d.gfaM2)} m² (FAR ${fmt(d.far, 2)})`, status: st(d.gfaM2 <= totals.gfaCapM2 + 1e-6) });
  if (on('R5')) {
    const need = (totals.osrPct / 100) * d.gfaM2;
    out.push({ ruleId: 'R5', label: 'Open space ratio (OSR)', required: `Open land ≥ ${totals.osrPct}% of GFA = ${fmt(need)} m²`, actual: `${fmt(d.openLandM2)} m²`, status: st(d.openLandM2 >= need - 1e-6) });
  }
  if (on('R6')) out.push({ ruleId: 'R6', label: 'Permeable planting', required: '≥ 50% of the OSR open space', actual: 'All open land assumed plantable (no basement under it)', status: 'pass' });
  const osId = ctx.type === 'office' ? 'R16' : 'R15';
  if (on(osId)) {
    const need = (totals.openSpacePctOfPlot / 100) * A;
    out.push({ ruleId: osId, label: 'Open space, % of plot', required: `≥ ${totals.openSpacePctOfPlot}% of plot = ${fmt(need)} m²`, actual: `${fmt(d.openLandM2)} m² (${fmt((100 * d.openLandM2) / A, 1)}%)`, status: st(d.openLandM2 >= need - 1e-6) });
  }
  // setbacks per floor
  const n = ctx.ring.length;
  let worstRoad = Infinity, worstSide = Infinity, reqRoad = 0, reqSide = 0;
  for (const f of d.floors) {
    const zEff = regime === 'lowrise' && f.index >= RULES.R21.params.lowFloors ? Math.max(f.zTop, RULES.R21.params.lowM + 1e-6) : f.zTop;
    const dist = edgeDistances(ctx.edges, regime, zEff, opts);
    for (const poly of f.polygons) for (const p of poly[0]) for (let i = 0; i < n; i++) {
      const s = distToSegment(p, ctx.ring[i], ctx.ring[(i + 1) % n]) - dist[i];
      if (ctx.edges[i].roadId) { if (s < worstRoad) { worstRoad = s; reqRoad = dist[i]; } }
      else if (s < worstSide) { worstSide = s; reqSide = dist[i]; }
    }
  }
  if (on('R14') && isFinite(worstRoad)) out.push({ ruleId: 'R14', label: 'Road setback', required: `≥ ${fmt(reqRoad, 2)} m from the road edge`, actual: `${fmt(reqRoad + worstRoad, 2)} m`, status: st(worstRoad >= -1e-3) });
  const sideId = regime === 'highrise' && on('R23') ? 'R23' : 'R21';
  if (on(sideId) && isFinite(worstSide)) out.push({ ruleId: sideId, label: sideId === 'R23' ? '6 m from every boundary (high-rise)' : 'Boundary distance (2 m ≤ 9 m / floors 1–2, 3 m above)', required: `≥ ${fmt(reqSide, 2)} m at the tightest point`, actual: `${fmt(reqSide + worstSide, 2)} m`, status: st(worstSide >= -1e-3) });
  // height plane at every plate vertex: highest point above that vertex
  if (on('R17') && ctx.gov.pieces.length) {
    let worst = Infinity, at = 0, lim = 0;
    for (const f of d.floors) for (const poly of f.polygons) for (const p of poly[0]) {
      let top = 0;
      for (const g of d.floors) if (g.polygons.some((q) => pointInRect(p, q[0]))) top = Math.max(top, g.zTop);
      const H = top + ASSUMPTIONS.parapetM;
      const c = ctx.high.ceiling(p, Infinity);
      if (c - H < worst) { worst = c - H; at = H; lim = c; }
    }
    out.push({ ruleId: ctx.gov.widerRoadId ? 'R18' : 'R17', label: 'Height plane (2 × distance to far road boundary)', required: `Highest point ≤ plane at every plate corner (tightest: ${fmt(lim, 1)} m)`, actual: `${fmt(at, 1)} m`, status: st(worst >= -1e-3) });
  }
  if (on('R19')) out.push(regime === 'lowrise'
    ? { ruleId: 'R19', label: 'Roof deck below 23 m (stays low-rise)', required: '< 23.00 m', actual: `${fmt(d.roofDeckM, 2)} m`, status: st(d.roofDeckM < RULES.R19.params.highRiseM) }
    : { ruleId: 'R19', label: 'High-rise building', required: 'High-rise rules applied (MR33)', actual: `Roof deck ${fmt(d.roofDeckM, 2)} m`, status: 'pass' });
  if (on('R20') && regime === 'lowrise') out.push({ ruleId: 'R20', label: 'Below extra-large (10,000 m²)', required: '< 10,000 m²', actual: `${fmt(d.gfaM2)} m²`, status: st(d.gfaM2 < RULES.R20.params.extraLargeM2) });
  if (hr || regime === 'highrise') {
    if (on('R25')) out.push({ ruleId: 'R25', label: 'Fire lane all round', required: '≥ 6 m clear all round', actual: on('R23') ? 'Provided by the 6 m ring of R23 (by construction)' : 'R23 is switched off: not guaranteed', status: on('R23') ? 'pass' : 'warn' });
    if (on('R26')) out.push({ ruleId: 'R26', label: 'Building-law FAR cap (high-rise)', required: `≤ ${RULES.R26.params.far}`, actual: fmt(d.far, 2), status: st(d.far <= RULES.R26.params.far + 1e-9) });
    if (on('R32')) {
      const top = d.floors[d.floors.length - 1];
      const side = RULES.R32.params.roofSideM;
      const rect = top.polygons[0][0];
      const e1 = Math.hypot(rect[1][0] - rect[0][0], rect[1][1] - rect[0][1]);
      const e2 = Math.hypot(rect[2][0] - rect[1][0], rect[2][1] - rect[1][1]);
      out.push({ ruleId: 'R32', label: 'Roof clear area for air rescue', required: `${side} × ${side} m`, actual: `Top plate ${fmt(e1, 1)} × ${fmt(e2, 1)} m`, status: st(Math.min(e1, e2) >= side - 1e-9) });
    }
  }
  if (on('R29')) {
    if (ctx.type === 'condo') out.push({ ruleId: 'R29', label: 'Parking', required: `${d.parkingRequired} spaces (max(units ≥ 60 m² = 0, ⌈GFA ÷ 120⌉))`, actual: `${d.parkingProvided} spaces (30 m² each, assumption)`, status: st(d.parkingProvided >= d.parkingRequired) });
    else out.push({ ruleId: 'R29', label: 'Parking', required: 'Office parking ratio not researched', actual: `${d.parkingProvided} spaces on the ground floor`, status: 'warn' });
  }
  if (on('R31') && ctx.type === 'condo') out.push({ ruleId: 'R31', label: 'Minimum unit size', required: `≥ ${RULES.R31.params.unitMinM2} m²`, actual: `Average ${ASSUMPTIONS.avgUnitM2} m² (assumption)`, status: 'pass' });
  if (on('R33') && ctx.type === 'condo') out.push({ ruleId: 'R33', label: 'EIA (threshold unverified)', required: `Commonly quoted: ≥ ${RULES.R33.params.units} units or ≥ ${fmt(RULES.R33.params.gfaM2)} m²`, actual: `${d.units} units, ${fmt(d.gfaM2)} m²; not verified`, status: 'warn' });
  if (on('R28')) out.push({ ruleId: 'R28', label: 'Special-area ordinances', required: 'Not checked by this tool', actual: 'Not checked', status: 'warn' });
  return out;
}

export { openLandMin };
