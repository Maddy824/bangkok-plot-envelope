// Two concept designs, discrete floors (ASSUMPTIONS), each checked against the rules.
// A: mid-rise, roof deck under 23 m (low-rise regime). B: tower on podium (high-rise regime).
// Plates are cut from the envelope region at each floor (massing.ts); several variants are tried per design.
import type { Binding, Check, Design, EdgeInfo, Floor, FloorUse, FrontageSpan, Ring, RoadInput, RoadNetwork, SiteOptions, Totals, UnitMixEntry, XY } from './types';
import { ASSUMPTIONS, RULES, ruleEnabled, type BuildingTypeDef } from './rules';
import { countUnits, parkingRuleText, requiredParking, zoneUseGate, type UnitCount } from './buildingType';
import type { EnvModel } from './envelope';
import { edgeDistances, roadSetbackStretches, setbackStretches, stretchStrip, type Regime } from './setbacks';
import { candidateAngles, roofSquareFits } from './rect';
import { distToSegment, polylineCrossesInterior } from './polygon';
import { SCALE, FIT_SCALE, multiToPaths, multiArea, toPath, pathAtScale } from './clip';
import { Clipper, EndType, FillRule, JoinType, type Paths64 } from 'clipper2-ts';
import { MASSING, daylightOK, extent, frameOf, inter, minus, offsetPaths, opening, pathsArea, pathsToMulti, strip, trimToArea, usablePlate } from './massing';
import { openLandMin } from './totals';
import { pieceAt, planeHeight, type Governance } from './heightPlane';
import { connectingRoad } from './roadNetwork';
import { type WaterAnalysis, waterRuleText } from './waterway';
import { formatRoadWidth } from './roadWidth';

export function regimeOf(roofDeckM: number, gfaM2: number): Regime {
  return roofDeckM >= RULES.R19.params.highRiseM || gfaM2 >= RULES.R20.params.extraLargeM2 ? 'highrise' : 'lowrise';
}

export interface DesignContext {
  A: number;
  roads: RoadInput[];
  roadNetwork: RoadNetwork;
  roadOverlap: boolean;
  roadForbidden?: Paths;
  waterKnown?: boolean;
  water?: WaterAnalysis;
  ring: Ring;
  edges: (EdgeInfo & { widthM: number | null })[];
  totals: Totals;
  def: BuildingTypeDef;
  /** Resolved unit mix (validated, shares sum to 100). */
  mix: UnitMixEntry[];
  opts: SiteOptions;
  low: EnvModel;
  high: EnvModel;
  gov: Governance;
}

// Checks are formatted for every checked candidate. Reuse the same locale
// formatters rather than constructing one for each measured value.
const NUMBER_FORMATS = new Map<number,Intl.NumberFormat>();
function fmt(x:number,d=0):string {
  let format=NUMBER_FORMATS.get(d);
  if (!format) {
    format=new Intl.NumberFormat('en-US',{minimumFractionDigits:d,maximumFractionDigits:d});
    NUMBER_FORMATS.set(d,format);
  }
  return format.format(x);
}

/** Use the check itself, including the shared numeric tolerance, rather than guessing
 * from the rounded top height. R18 can be the governing height-plane check. */
function planeSummary(d: Design): string {
  const check = d.checks.find(c => c.ruleId === 'R17' || c.ruleId === 'R18');
  return check?.status === 'pass' ? (d.heights!.heightPlaneMarginM < 0 ? `at the height plane (${check.ruleId}, within 1 mm tolerance)` : `under the height plane (${check.ruleId})`)
    : check?.status === 'fail' ? `exceeds the height plane (${check.ruleId})` : 'height plane not checked';
}

const sumArea = (floors: Floor[]) => floors.reduce((s, f) => s + f.areaM2, 0);

// Keep the already generated physical variants available for the no-fit
// fallback, without repeating mask construction in the common fitting case.
interface TrimSeed { id: 'A' | 'B'; floors: Floor[]; variant: string }
const TRIM_SEEDS = new WeakMap<DesignContext, TrimSeed[]>();
function rememberSeeds(ctx: DesignContext, seeds: TrimSeed[]) {
  const existing = TRIM_SEEDS.get(ctx) ?? [];
  existing.push(...seeds.filter(s => s.floors.length >= 2));
  TRIM_SEEDS.set(ctx, existing);
}

/** Units (or rooms) on the type's floors. */
function unitsOf(floors: Floor[], ctx: DesignContext): UnitCount {
  return countUnits(ctx.def, sumArea(floors.filter((f) => f.use === ctx.def.floorUse)), ctx.mix);
}

/** Gross area of the type's own floors (e.g. office floors; lobby and parking excluded). */
const useArea = (floors: Floor[], ctx: DesignContext) => sumArea(floors.filter((f) => f.use === ctx.def.floorUse));

/** Required parking for these floors: depends on GFA (parking floors count, R13), on the type's floor area and on
 * the units, so on the mix. */
function parkingFor(floors: Floor[], ctx: DesignContext): number {
  const u = unitsOf(floors, ctx);
  return requiredParking(ctx.def, { gfaM2: sumArea(floors), units: u.total, bigUnits: u.bigUnits, useM2: useArea(floors, ctx) }, ctx.opts);
}

function usable(d: Design, ctx: DesignContext): boolean {
  return useArea(d.floors,ctx) > 0 && (ctx.def.units.kind === 'none' || d.units > 0);
}

function noUseReason(d: Design, ctx: DesignContext): string {
  const use = ctx.def.units.kind === 'fixed-size' ? 'guest-room' : ctx.def.floorUse;
  return useArea(d.floors,ctx) > 0
    ? `Nothing usable fits: the main-use area cannot accommodate any of the proposed ${ctx.def.unitNoun}.`
    : `Nothing usable fits: no ${use} floor fits above the lobby/parking within the modelled setbacks, height and minimum usable plate (${ASSUMPTIONS.minPlateWidthM} m width, ${MASSING.minPlateM2} m² area).${d.gfaM2 > 0 ? ` The attempt contains only ${fmt(d.gfaM2)} m² of lobby/parking.` : ''}`;
}

/** Floor area counted against the FAR cap: all floors (R13 on), or all but parking floors (R13 switched off). */
export function farArea(floors: Floor[], opts: { disabledRules: string[] }): number {
  return ruleEnabled(opts, 'R13') ? sumArea(floors) : sumArea(floors.filter((f) => f.use !== 'parking'));
}

const spacesOn = (f: Floor) => (f.use === 'parking' ? Math.floor(f.areaM2 / ASSUMPTIONS.parkingM2PerSpace) : f.use === 'lobby' ? Math.floor(Math.max(0, f.areaM2 - ASSUMPTIONS.lobbyM2) / ASSUMPTIONS.parkingM2PerSpace) : 0);

function finish(id: Design['id'], name: string, floors: Floor[], ctx: DesignContext, summary: string): Design {
  // A stack cannot continue above an unusable supporting plate. Recheck
  // retained geometry as well as newly generated candidates.
  for (let i=0;i<floors.length;i++) {
    const f=floors[i];
    const polygons=usablePlate(f.polygons);
    if (!polygons.length) { floors=floors.slice(0,i); break; }
    if (polygons!==f.polygons) {
      floors=[...floors];
      floors[i]={...f,polygons,areaM2:multiArea(polygons)};
      // A retained upper floor cannot extend over a removed wing below.
      for (let j=i+1;j<floors.length;j++) {
        const upper=floors[j];
        floors[j]=toFloor(upper.index,upper.use,upper.zBottom,upper.zTop,inter(multiToPaths(floors[j-1].polygons),multiToPaths(upper.polygons)));
      }
    }
  }
  const gfa = floors.reduce((s, f) => s + f.areaM2, 0);
  const footprint = floors.length ? floors[0].areaM2 : 0;
  const top = floors[floors.length - 1];
  const roofDeck = top ? top.zTop : 0;
  const height = top ? roofDeck + ASSUMPTIONS.parapetM : 0;
  const u = unitsOf(floors, ctx);
  const d: Design = {
    id,
    name,
    summary,
    floors,
    gfaM2: gfa,
    far: farArea(floors, ctx.opts) / ctx.A,
    farAreaM2: farArea(floors, ctx.opts),
    footprintM2: footprint,
    openLandM2: ctx.A - footprint,
    heightM: height,
    roofDeckM: roofDeck,
    isHighRise: floors.length > 0 && regimeOf(roofDeck, gfa) === 'highrise',
    units: u.total,
    parkingRequired: requiredParking(ctx.def, { gfaM2: gfa, units: u.total, bigUnits: u.bigUnits, useM2: useArea(floors, ctx) }, ctx.opts),
    parkingProvided: floors.reduce((s, f) => s + spacesOn(f), 0),
    checks: [],
    feasible: false,
  };
  const plane = planeMargin(floors, ctx);
  d.heights = {
    roofDeckM: roofDeck,
    topM: height,
    highRiseLineM: RULES.R19.params.highRiseM,
    isHighRise: d.isHighRise,
    heightPlaneMarginM: plane.margin,
  };
  if (u.byEntry.length) d.unitBreakdown = u.byEntry;
  d.farShareOfCap = d.far / ctx.totals.farCap;
  const regime = id === 'B' || d.isHighRise ? 'highrise' : 'lowrise';
  const frontage = regime === 'highrise' ? r24Check(ctx.edges, ctx.roads, ctx.roadNetwork, gfa, ctx.opts) : null;
  d.checks = [...(frontage ? [frontage] : []), ...checksFor(d, regime, ctx, plane)];
  if (!usable(d,ctx)) d.checks.unshift({ruleId:'ASSUMPTION',label:'Usable building concept',required:ctx.def.units.kind === 'none' ? 'At least one office floor' : `At least one of the proposed ${ctx.def.unitNoun}`,actual:noUseReason(d,ctx),status:'fail'});
  d.feasible = floors.length > 0 && !d.checks.some((c) => c.status === 'fail');
  return d;
}

/** Recheck a candidate from a stricter search, without changing its geometry
 * or parking layout. A relaxed bounded search must not discard that option. */
export function retainDesign(prior: Design, ctx: DesignContext): Design {
  const d = finish(prior.id, prior.name, prior.floors, ctx, '');
  d.summary = `Retained the fitting ${prior.floors.length}-storey option from the stricter search; all remaining checks reapplied. Roof deck ${fmt(d.roofDeckM, 1)} m, top ${fmt(d.heightM, 1)} m, ${planeSummary(d)}.`;
  if (prior.binding?.label==='Smaller fitting alternative') {
    d.summary += ' ' + prior.binding.detail;
    d.binding = prior.binding;
  } else d.binding = {ruleId:'ASSUMPTION', label:'Retained fitting option', detail:'The relaxed bounded search did not find a larger fitting candidate for this option; this earlier geometry still passes the remaining checks.'};
  d.variant = prior.variant;
  d.variantsTried = prior.variantsTried;
  const hint = designBHint(prior);
  if (hint) B_HINTS.set(d, hint);
  return d;
}

/** Add explicit non-checks after selection, so diagnostics do not affect search. */
export function discloseDisabledChecks(d: Design, opts: SiteOptions): void {
  const disabled = new Set(opts.disabledRules);
  if (!disabled.size) return;
  if (disabled.has('R3') && d.binding?.ruleId === 'R3') {
    d.binding = {ruleId:'ASSUMPTION',label:'FAR search limit',detail:'The nominal FAR search limit bounds the generated massing; it is not a zoning compliance check.'};
    d.summary = d.summary.replace('stops at the FAR cap (R3)', 'stops at the nominal FAR search limit').replace('the FAR cap (R3)', 'the nominal FAR search limit');
  }
  d.checks = d.checks.filter(c=>!disabled.has(c.ruleId));
  const threshold = (id: string) => id === 'R19'
    ? `; roof deck ${fmt(d.roofDeckM, 2)} m is ${d.roofDeckM >= RULES.R19.params.highRiseM ? 'at or above' : 'below'} 23 m`
    : id === 'R20' ? `; gross GFA ${fmt(d.gfaM2)} m² is ${d.gfaM2 >= RULES.R20.params.extraLargeM2 ? 'at or above' : 'below'} 10,000 m²` : '';
  for (const r of Object.values(RULES)) if (disabled.has(r.id)) {
    d.checks.push({ruleId:r.id,label:r.title,required:'Switched off',actual:`Not checked (switched off)${threshold(r.id)}`,status:'warn',notChecked:true});
  }
  if (d.isHighRise && (disabled.has('R19') || disabled.has('R20'))) {
    if (d.id==='A') d.name = 'Threshold-relaxed study: high-rise / extra-large';
    d.summary += ` Actual classification: ${d.roofDeckM >= RULES.R19.params.highRiseM ? 'high-rise (roof deck ≥ 23 m)' : 'roof deck below 23 m'}; ${d.gfaM2 >= RULES.R20.params.extraLargeM2 ? 'extra-large (gross GFA ≥ 10,000 m²)' : 'gross GFA below 10,000 m²'}. Remaining high-rise / extra-large rules checked.`;
  }
}

/** Turn bottom floors into parking until the parking rule is met. GFA is unchanged (parking counts, R13), but each
 * converted floor removes units, so the requirement is recomputed each step: a fixed point, reached monotonically. */
function assignParking(floors: Floor[], ctx: DesignContext, from: number) {
  let req = parkingFor(floors, ctx);
  let prov = floors.reduce((s, f) => s + spacesOn(f), 0);
  for (let i = from; i < floors.length - 1 && prov < req; i++) {
    if (floors[i].use === 'parking') continue;
    floors[i].use = 'parking';
    prov = floors.reduce((s, f) => s + spacesOn(f), 0);
    req = parkingFor(floors, ctx);
  }
}

type Paths = Paths64;

interface Mask {
  label: string;
  /** null = the whole region; else plate = region ∩ keep − sub */
  keep: Paths | null;
  sub: Paths | null;
  trimDir: XY;
}

const applyMask = (m: Mask, region: Paths): Paths => {
  let p = m.keep ? inter(region, m.keep) : region;
  if (m.sub) p = minus(p, m.sub);
  return p;
};

// Repeated floors and overlapping search masks often produce byte-for-byte
// identical mm geometry. Share the screened immutable plate and its area,
// with a bounded cache across site edits (not a cache of any rule verdict).
interface PlateGeometry { polygons: Floor['polygons']; areaM2: number; unchanged: boolean }
const FLOOR_GEOMETRY = new Map<string, PlateGeometry>();
const FLOOR_GEOMETRY_LIMIT = 4096;
const FLOOR_UNCHANGED = new WeakSet<Floor>();
const PATH_KEYS = new WeakMap<Paths,string>();
function pathsKey(p:Paths):string {
  let key=PATH_KEYS.get(p);
  if (key===undefined) {
    key=p.map(path=>path.map(q=>`${q.x},${q.y}`).join(';')).join('|');
    PATH_KEYS.set(p,key);
  }
  return key;
}
function toFloor(index: number, use: FloorUse, zBottom: number, zTop: number, p: Paths): Floor {
  const key=pathsKey(p);
  let geometry=FLOOR_GEOMETRY.get(key);
  if (!geometry) {
    const input=pathsToMulti(p);
    const polygons=usablePlate(input);
    geometry={
      polygons, areaM2:multiArea(polygons),
      unchanged:polygons===input && input.reduce((n,poly)=>n+poly.length,0)===p.length,
    };
    if (FLOOR_GEOMETRY.size>=FLOOR_GEOMETRY_LIMIT) FLOOR_GEOMETRY.delete(FLOOR_GEOMETRY.keys().next().value!);
    FLOOR_GEOMETRY.set(key,geometry);
  }
  const f:Floor={index,use,zBottom,zTop,polygons:geometry.polygons,areaM2:geometry.areaM2};
  if (geometry.unchanged) FLOOR_UNCHANGED.add(f);
  return f;
}

// Preserve the original mm paths when the screen retained the whole plate.
function retainedPaths(f: Floor, p: Paths): Paths {
  return FLOOR_UNCHANGED.has(f)?p:multiToPaths(f.polygons);
}

// Keep the established cut where it works. An orthogonal cut (and, on
// asymmetric outlines, the opposite ends) can retain a usable top plate.
function trimFloor(ctx: DesignContext, f: Floor, p: Paths, dir: XY, maxArea: number): Floor {
  if (f.areaM2<=maxArea) return f;
  let best=toFloor(f.index,f.use,f.zBottom,f.zTop,trimToArea(ctx.ring,p,dir,maxArea,true));
  if (best.areaM2>=maxArea-Math.max(1,maxArea*0.002)) return best;
  const across: XY=[-dir[1],dir[0]];
  for (const [axis,end] of [[across,true],[dir,false],[across,false]] as const) {
    const next=toFloor(f.index,f.use,f.zBottom,f.zTop,trimToArea(ctx.ring,p,axis,maxArea,end));
    if (next.areaM2>best.areaM2) best=next;
    if (best.areaM2>=maxArea-Math.max(1,maxArea*0.002)) break;
  }
  return best;
}

const ROOF_FITS = new WeakMap<Floor['polygons'], boolean>();
function roofFits(f: Floor): boolean {
  let fits = ROOF_FITS.get(f.polygons);
  if (fits === undefined) {
    fits = roofSquareFits(f.polygons,RULES.R32.params.roofSideM);
    ROOF_FITS.set(f.polygons,fits);
  }
  return fits;
}

/** Inward unit normal of the longest road edge (points from the road into the plot: "back"). */
function inwardNormal(ctx: DesignContext): XY {
  const n = ctx.ring.length;
  let best: XY = [0, 1], L = -1;
  let start: XY = [Infinity,Infinity];
  for (const e of ctx.edges) {
    if (!e.roadId) continue;
    const p = ctx.ring[e.index], q = ctx.ring[(e.index + 1) % n];
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (l>L+1e-6 || (Math.abs(l-L)<=1e-6 && (p[0]<start[0] || (p[0]===start[0] && p[1]<start[1])))) { L = l; start=p; best = [-(q[1] - p[1]) / l, (q[0] - p[0]) / l]; }
  }
  return best;
}

function orientLabel(u: XY, back: XY): string {
  const c = Math.abs(u[0] * back[0] + u[1] * back[1]);
  if (c < Math.sin((10 * Math.PI) / 180)) return 'along the road';
  if (c > Math.cos((10 * Math.PI) / 180)) return 'end-on to the road';
  return `at ${fmt((Math.acos(c) * 180) / Math.PI)}° to the road normal`;
}

/** Plate masks for one region: whole region (if daylit), perimeter rings round a courtyard, bars and twin bars. */
function masks(ctx: DesignContext, R0: Paths, depths: readonly number[], habitable: boolean, maxLen = Infinity): Mask[] {
  const back = inwardNormal(ctx);
  const out: Mask[] = [];
  if (!R0.length) return out;
  if (!habitable || daylightOK(R0)) out.push({ label: 'plate fills the allowed region', keep: null, sub: null, trimDir: back });
  if (habitable) {
    for (const w of [2 * MASSING.maxFacadeDistM, 1.5 * MASSING.maxFacadeDistM, MASSING.maxFacadeDistM]) {
      const core = offsetPaths(R0, -w);
      if (pathsArea(core) < 1) continue;
      const court = opening(offsetPaths(R0, -w), MASSING.minCourtM / 2);
      if (pathsArea(court) < 1) continue;
      const plate = minus(R0, court);
      if (daylightOK(plate)) { out.push({ label: `perimeter block ${fmt(w)} m deep round a courtyard`, keep: null, sub: court, trimDir: back }); break; }
    }
  }
  const angs = candidateAngles(ctx.ring).slice(0, MASSING.maxAngles).flatMap((a) => [a, a + Math.PI / 2]);
  for (const a of angs) {
    const f = frameOf(a);
    const [v0, v1] = extent(R0, f.v);
    const backHigh = f.v[0] * back[0] + f.v[1] * back[1] > 0;
    let lenWin: Paths | null = null;
    if (isFinite(maxLen)) {
      const [u0, u1] = extent(R0, f.u);
      if (u1 - u0 > maxLen) { const m = (u0 + u1) / 2; lenWin = strip(ctx.ring, f.u, m - maxLen / 2, m + maxLen / 2); }
    }
    const o = orientLabel(f.u, back);
    const bar = (s: Paths, label: string): Mask => ({ label, keep: lenWin ? inter(s, lenWin) : s, sub: null, trimDir: f.u });
    for (const d of depths) {
      if (v1 - v0 <= d + 0.5) {
        out.push(bar(strip(ctx.ring, f.v, v0 - 1, v1 + 1), `bar ${fmt(v1 - v0, 1)} m deep ${o}`));
        break;
      }
      const lo = strip(ctx.ring, f.v, v0, v0 + d);
      const hi = strip(ctx.ring, f.v, v1 - d, v1);
      out.push(bar(hi, `bar ${fmt(d)} m deep ${o}, ${backHigh ? 'at the back' : 'at the front'}`));
      out.push(bar(lo, `bar ${fmt(d)} m deep ${o}, ${backHigh ? 'at the front' : 'at the back'}`));
      out.push(bar(strip(ctx.ring, f.v, (v0 + v1 - d) / 2, (v0 + v1 + d) / 2), `bar ${fmt(d)} m deep ${o}, centred`));
      if (habitable && v1 - v0 >= 2 * d + MASSING.minCourtM) out.push(bar(Clipper.union([...lo, ...hi], FillRule.NonZero), `twin bars ${fmt(d)} m deep ${o}, ${fmt(v1 - v0 - 2 * d)} m apart`));
    }
  }
  return out;
}

// Three millimetre-grid units leave room for the rounded region boundary
// and subsequent mask/area cuts without changing the checked clearance.
const CLIP_SAFETY_M = 3 / SCALE;

// One memo per envelope model (i.e. per computeSite call), shared by every design run on it.
interface RegionMemo { levels: Map<number, Paths>; shapes: Map<string, Paths> }
const REGION_MEMO = new WeakMap<EnvModel, RegionMemo>();
const regionCache = (model: EnvModel, tallBuilding = true) => {
  let memo = REGION_MEMO.get(model);
  if (!memo) { memo = {levels:new Map(),shapes:new Map()}; REGION_MEMO.set(model, memo); }
  return (z: number): Paths => {
    const k = Math.round(z * 1000) * 2 + Number(tallBuilding);
    let r = memo.levels.get(k);
    if (!r) {
      // Reserve a small construction margin for mm clipping and subsequent
      // mask intersections. The legal envelope and check tolerance stay exact.
      r = offsetPaths(multiToPaths(model.regionAt(z, z + ASSUMPTIONS.parapetM, tallBuilding)), -CLIP_SAFETY_M);
      // Many adjacent storeys occupy exactly the same setback-tier shape.
      const key=pathsKey(r);
      const existing=memo.shapes.get(key);
      if (existing) r=existing;
      else memo.shapes.set(key,r);
      memo.levels.set(k, r);
    }
    return r;
  };
};

// Reuse intersections of the same mask and unchanged envelope shape
// across repeated storeys. Weak keys limit this to live study geometry.
const FLOOR_INTERSECTIONS = new WeakMap<Paths,WeakMap<Paths,Paths>>();
function intersectFloor(base:Paths,region:Paths):Paths {
  let memo=FLOOR_INTERSECTIONS.get(base);
  if (!memo) { memo=new WeakMap(); FLOOR_INTERSECTIONS.set(base,memo); }
  let p=memo.get(region);
  if (!p) { p=inter(base,region); memo.set(region,p); }
  return p;
}

/** Pick the physical massing independently of R24, then check its actual total floor area against R24. */
const massingOK = (d: Design) => d.floors.length > 0 && !d.checks.some((c) => c.status === 'fail' && c.ruleId !== 'R24');

function pick(cands: (() => Design)[], tried: number): { d: Design; why: string | null } {
  let first: Design | null = null;
  for (const c of cands) {
    const d = c();
    if (!first) first = d;
    if (massingOK(d)) { d.variantsTried = tried; return { d, why: null }; }
  }
  const d = first!;
  d.variantsTried = tried;
  const fails = d.checks.filter((c) => c.status === 'fail').map((c) => c.ruleId);
  return { d, why: fails.length ? `no variant passes ${fails.join(', ')}` : null };
}

const osId = (ctx: DesignContext) => ctx.def.openSpaceRuleId;

export function designA(ctx: DesignContext): Design {
  const tall = designACore(ctx, false);
  // If small-building R14 differs, try a genuinely small scheme as well. All its
  // floors use the small setback; all floors of the tall scheme use the tall one.
  if (!ctx.low.envelope.tiers.some(t => t.zTo === RULES.R14.params.smallHeightM)) return tall;
  const p = RULES.R14.params;
  const maxSmallFloors = Math.min(p.smallFloors, 1 + Math.floor((p.smallHeightM - ASSUMPTIONS.groundFloorM - ASSUMPTIONS.parapetM) / ctx.def.floorM));
  const maxSmallGfa = ctx.A * (1 - ctx.totals.openSpacePctOfPlot / 100) * maxSmallFloors;
  if (tall.feasible && tall.gfaM2 > maxSmallGfa + 1e-6) return tall;
  const small = designACore(ctx, true);
  return small.feasible && (!tall.feasible || small.gfaM2 > tall.gfaM2) ? small : tall;
}

function designACore(ctx: DesignContext, small: boolean): Design {
  const name = ruleEnabled(ctx.opts, 'R19') ? 'Mid-rise: roof deck under 23 m' : 'Mid-rise study: roof deck limit off';
  const typ = ctx.def.floorM;
  const resUse: FloorUse = ctx.def.floorUse;
  const hrOn = ruleEnabled(ctx.opts, 'R19');
  const hrLimit = hrOn ? RULES.R19.params.highRiseM : ctx.low.cap;
  const xlLimit = ruleEnabled(ctx.opts, 'R20') ? RULES.R20.params.extraLargeM2 - 1 : Infinity;
  const osPct = ctx.totals.openSpacePctOfPlot / 100;
  const osr = ctx.totals.osrPct / 100;
  let nMax = 0;
  while (ASSUMPTIONS.groundFloorM + (nMax + 1) * typ < hrLimit - 1e-9 && ASSUMPTIONS.groundFloorM + (nMax + 1) * typ <= ctx.low.cap + 1e-9) nMax++;
  if (small) {
    const p = RULES.R14.params;
    nMax = Math.max(0, Math.min(nMax, p.smallFloors - 1, Math.floor((p.smallHeightM - ASSUMPTIONS.groundFloorM - ASSUMPTIONS.parapetM) / typ)));
  }
  const R = regionCache(ctx.low, !small);
  const R0 = ASSUMPTIONS.groundFloorM < hrLimit - 1e-9 ? R(ASSUMPTIONS.groundFloorM) : [];
  if (!R0.length || !toFloor(0,'lobby',0,ASSUMPTIONS.groundFloorM,R0).polygons.length) {
    const why = ctx.low.envelope.empty ? ctx.low.envelope.emptyReason! : R0.length
      ? `The ground region cannot accommodate a ${ASSUMPTIONS.minPlateWidthM} m wide, ${MASSING.minPlateM2} m² usable plate.`
      : 'No floor fits inside the low-rise setbacks and height plane.';
    const d = finish('A', name, [], ctx, `No fit: ${why}`);
    d.binding = R0.length ? { ruleId: 'ASSUMPTION', label: 'Minimum usable plate', detail: why } : { ruleId: 'R21', label: 'Low-rise setbacks', detail: why };
    d.summary = noUseReason(d,ctx) + ' ' + d.summary;
    d.variant = 'none';
    d.variantsTried = 0;
    return d;
  }
  const N = nMax + 1;
  const lim: [number, string, string][] = [
    [ctx.A * (1 - osPct), osId(ctx), `open space ≥ ${ctx.totals.openSpacePctOfPlot}% of the plot`],
    [ctx.A / (1 + osr * N), 'R5', `OSR ≥ ${ctx.totals.osrPct}% of floor area`],
    [ctx.totals.gfaCapM2 / N, 'R3', `the FAR cap`],
    [xlLimit / N, 'R20', `the 10,000 m² extra-large threshold`],
  ];
  const [gMax, gRule, gText] = lim.reduce((a, b) => (b[0] < a[0] - 1e-9 ? b : a));
  const ms = masks(ctx, R0, MASSING.barDepthsM, true);
  type Cand = { m: Mask; g0: number; ground: Paths; floors?: Floor[]; gfa?: number; trimmed?: boolean; dropped?: number; droppedWidth?: boolean };
  const cands: Cand[] = ms.flatMap(m => {
    const ground=applyMask(m,R0);
    const g0 = pathsArea(ground);
    // When a coverage cap requires trimming, either end can retain more
    // of the upper setback/height-plane tiers. Never choose by compass sign.
    const opposite = {...m, trimDir: [-m.trimDir[0], -m.trimDir[1]] as XY};
    return g0 > gMax ? [{m,g0,ground},{m:opposite,g0,ground}] : [{m,g0,ground}];
  });
  cands.sort((a, b) => b.g0 - a.g0);
  let best = 0;
  const done: Cand[] = [];
  for (const c of cands) {
    if (N * Math.min(c.g0, gMax) <= best + 1e-6 || done.length >= 10) continue;
    const raw = toFloor(0,'lobby',0,ASSUMPTIONS.groundFloorM,c.ground);
    if (!raw.polygons.length) continue;
    const ground = retainedPaths(raw,c.ground);
    let g = trimToArea(ctx.ring, ground, c.m.trimDir, gMax, true);
    const floors: Floor[] = [];
    let z = 0;
    for (let i = 0; i < N; i++) {
      const h = i === 0 ? ASSUMPTIONS.groundFloorM : typ;
      const p = i === 0 ? g : intersectFloor(g, R(z + h));
      const f = i===0 && g===ground ? raw : toFloor(i, i === 0 ? 'lobby' : resUse, z, z + h, p);
      if (!f.polygons.length) { c.dropped = N - i; c.droppedWidth = pathsArea(p) >= MASSING.minPlateM2; break; }
      const retained=f===raw?ground:retainedPaths(f,p);
      if (retained!==p) g=retained;
      floors.push(f);
      z += h;
    }
    c.floors = floors;
    c.gfa = floors.reduce((s, f) => s + f.areaM2, 0);
    c.trimmed = raw.areaM2 > gMax + 1;
    if (useArea(floors,ctx)>0 && (ctx.def.units.kind==='none' || unitsOf(floors,ctx).total>0)) best = Math.max(best, c.gfa);
    done.push(c);
  }
  done.sort((a, b) => b.gfa! - a.gfa!);
  const build = (c: Cand) => () => {
    const floors = c.floors!.map((f) => ({ ...f }));
    assignParking(floors, ctx, 1);
    const n = floors.length;
    const deck = floors[n - 1].zTop;
    const d = finish('A', name, floors, ctx, '');
    let binding: Binding;
    if (d.farAreaM2 >= ctx.totals.gfaCapM2 - 1) binding = { ruleId: 'R3', label: 'FAR cap', detail: `FAR-counted floor area ${fmt(d.farAreaM2)} m² reaches the FAR ${fmt(ctx.totals.farCap, 1)} cap of ${fmt(ctx.totals.gfaCapM2)} m².` };
    else if (c.trimmed && gRule !== 'R3') binding = { ruleId: gRule, label: gText, detail: `Footprint trimmed to ${fmt(gMax)} m² by ${gText} (${gRule}) across ${n} storeys${small ? '; more storeys would require the taller-building road setback (R14)' : '; additional storeys limited by the modelled height range'}.` };
    else if (c.dropped && ctx.gov.pieces.length) binding = { ruleId: 'R17', label: 'Height plane and setbacks', detail: `Above roof deck ${fmt(deck, 1)} m the plate under the height plane and 3 m setbacks would ${c.droppedWidth ? `not meet the ${ASSUMPTIONS.minPlateWidthM} m width minimum` : `be under ${fmt(MASSING.minPlateM2)} m²`}, so ${c.dropped} storey(s) are dropped.` };
    else if (c.dropped) binding = { ruleId: 'ASSUMPTION', label: 'Massing limit', detail: `Above roof deck ${fmt(deck, 1)} m a plate would ${c.droppedWidth ? `not meet the ${ASSUMPTIONS.minPlateWidthM} m width minimum` : `be under ${fmt(MASSING.minPlateM2)} m²`}, so ${c.dropped} storey(s) are dropped; height plane not checked.` };
    else if (small && n === N) binding = { ruleId: 'R14', label: 'Small-building road setback', detail: `At ${n} storey(s) and top ${fmt(d.heightM, 1)} m, the relaxed setback applies. Another storey would exceed 2 storeys or 8 m and require the taller-building road setback (R14).` };
    else if (hrOn && n === N) binding = { ruleId: 'R19', label: 'The 23 m high-rise line', detail: `Roof deck ${fmt(deck, 1)} m; one more ${fmt(typ, 1)} m storey would put the roof deck at ${fmt(deck + typ, 1)} m, over the 23.00 m line, and make it a high-rise.` };
    else binding = { ruleId: gRule, label: gText, detail: `Ground plate capped at ${fmt(gMax)} m² by ${gText}.` };
    const plateNote = c.trimmed ? `plates trimmed to a ${fmt(gMax)} m² footprint by ${gText} (${gRule})` : ctx.gov.pieces.length ? 'plates limited by the setbacks and height plane' : 'plates limited by the setbacks and modelled massing limits';
    d.summary = `${n} storeys, ${c.m.label}; roof deck ${fmt(deck, 1)} m (${deck < RULES.R19.params.highRiseM ? 'below' : 'at or above'} the 23 m high-rise line, R19${hrOn ? '' : '; R19 off'}); top ${fmt(deck + ASSUMPTIONS.parapetM, 1)} m incl. parapet, ${planeSummary(d)}; ${plateNote}; reaches FAR ${fmt(d.far, 2)} of ${fmt(ctx.totals.farCap, 1)}.`;
    d.binding = binding;
    d.variant = c.m.label;
    if (!usable(d,ctx)) d.summary = noUseReason(d,ctx) + ' ' + d.summary;
    return d;
  };
  if (!done.length || !done[0].floors!.length) {
    const d = finish('A', name, [], ctx, 'No fit: no plate fits inside the low-rise setbacks and height plane.');
    d.binding = { ruleId: 'R21', label: 'Low-rise setbacks', detail: `No plate meets the assumed ${ASSUMPTIONS.minPlateWidthM} m width and ${fmt(MASSING.minPlateM2)} m² area.` };
    d.summary = noUseReason(d,ctx) + ' ' + d.summary;
    d.variant = 'none';
    d.variantsTried = ms.length;
    return d;
  }
  const { d, why } = pick(done.filter((c) => c.floors!.length).map(build), ms.length);
  if (why && usable(d,ctx)) d.summary += ` Best variant shown; ${why}.`;
  if (!d.feasible) rememberSeeds(ctx, done.map(c=>({id:'A',floors:c.floors!,variant:c.m.label})));
  return d;
}

/** Last resort when the ordinary search has no fitting concept. Search
 * nested prefixes first (keeping the large ground plate helps parking), then
 * smaller blocks from both ends of two axes. Include exact area breakpoints,
 * rather than hoping a percentage cut lands on the right side of a rule.
 * Every alternative is classified by its actual deck/GFA and fully checked. */
export function recoverDesign(ctx: DesignContext, attempts: Design[]): Design | null {
  if (attempts.some(d=>d.feasible)) return null;
  if (ctx.def.ruleIds.includes('R31') && ruleEnabled(ctx.opts,'R31') &&
      ctx.mix.some(e=>e.sizeM2 < RULES.R31.params.unitMinM2)) return null;
  // Canonicalise cyclic ring starts and component ordering: different masks
  // and the selected failed attempt often describe the very same stack.
  const ringKey = (r: Ring) => {
    let first = 0;
    for (let i=1;i<r.length;i++) if (r[i][0]<r[first][0] || (r[i][0]===r[first][0] && r[i][1]<r[first][1])) first=i;
    return JSON.stringify([...r.slice(first),...r.slice(0,first)]);
  };
  const seen = new Set<string>();
  const seeds: TrimSeed[] = [
    ...attempts.filter(d=>d.id==='A' || d.id==='B').map(d=>({id:d.id as 'A'|'B',floors:d.floors,variant:d.variant ?? d.name})),
    ...(TRIM_SEEDS.get(ctx) ?? []),
  ].filter(s=>{
    if (s.floors.length<2 || (ctx.def.units.kind!=='none' && countUnits(ctx.def,sumArea(s.floors.slice(1)),ctx.mix).total===0)) return false;
    const key = JSON.stringify(s.floors.map(f=>[f.zBottom,f.zTop,f.polygons.map(poly=>JSON.stringify([ringKey(poly[0]),poly.slice(1).map(ringKey).sort()])).sort()]));
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  // Optimistic parking bound: all lower floors can be parking, the last
  // floor is the smallest useful main-use plate. The true capacity can
  // only be lower after clipping. For condos, zero big units is a safe
  // lower bound even for mixes with integer rounding.
  const minUse = MASSING.minPlateM2;
  const minUnits = ctx.def.units.kind==='fixed-size' ? countUnits(ctx.def,minUse,ctx.mix).total : 0;
  const minDemand = (gross:number) => requiredParking(ctx.def,{gfaM2:gross,units:minUnits,bigUnits:0,useM2:minUse},ctx.opts);
  const canFit = (stack: Floor[], maxArea = Infinity, fixedLower = false) => {
    if (stack.length<2) return false;
    const last=stack.at(-1)!;
    if (last.zTop-last.zBottom<ctx.def.floorM-1e-6 || Math.min(last.areaM2,maxArea)<minUse) return false;
    let prov=0, gross=minUse;
    for (let i=0;i<stack.length-1;i++) {
      const a=Math.min(stack[i].areaM2,maxArea);
      if (a<minUse) return false;
      prov+=Math.floor(Math.max(0,a-(i===0?ASSUMPTIONS.lobbyM2:0))/ASSUMPTIONS.parkingM2PerSpace);
      gross+=fixedLower?a:minUse;
    }
    if (prov<minDemand(gross)) return false;
    // Every surviving storey needs the minimum area; these are lower
    // bounds, so they cannot exclude a smaller viable threshold crossing.
    const ground=fixedLower?stack[0].areaM2:minUse;
    const counted=ruleEnabled(ctx.opts,'R13')?gross:ground+minUse;
    if (ruleEnabled(ctx.opts,'R3') && counted>ctx.totals.gfaCapM2+1e-6) return false;
    if (ctx.A-ground<openLandMin(ctx.A,gross,ctx.def,ctx.opts)-1e-6) return false;
    return true;
  };
  const canTrim = (stack:Floor[], maxArea=Infinity) => {
    for (let n=2;n<=stack.length;n++) if (canFit(stack.slice(0,n),maxArea)) return true;
    return false;
  };
  const back = inwardNormal(ctx);
  const axes: XY[] = [back,[-back[1],back[0]]];
  const parkingThreshold = ctx.def.parking.kind==='rooms-or-area' ? RULES.R35.params.largeAboveM2
    : ctx.def.parking.kind==='use-area-or-large' ? RULES.R36.params.largeAboveM2 : RULES.R29.params.appliesAboveM2;
  const thresholds = [RULES.R24.params.largeGfaM2, RULES.R20.params.extraLargeM2-1, parkingThreshold,ctx.totals.gfaCapM2];
  const g = ctx.def.zoneUse;
  if (g.measure==='operatingArea' && g.limit) thresholds.push(g.limit/ctx.def.netToGross);
  const maxRoad = Math.max(0,...ctx.edges.flatMap(e=>(e.frontageSpans ?? []).map(s=>s.widthM)));
  const r24SmallFails = r24Check(ctx.edges,ctx.roads,ctx.roadNetwork,0,ctx.opts)?.status==='fail';
  const r24LargeFails = r24Check(ctx.edges,ctx.roads,ctx.roadNetwork,RULES.R24.params.largeGfaM2+1,ctx.opts)?.status==='fail';
  let tried = 0;
  const tryStack = (seed: TrimSeed, stack: Floor[], allowSurplus: boolean): Design | null => {
    if (!canFit(stack,Infinity,true)) return null;
    const gross = sumArea(stack);
    const hr = regimeOf(stack.at(-1)!.zTop,gross)==='highrise';
    if (hr && (r24SmallFails || (gross>RULES.R24.params.largeGfaM2 && r24LargeFails))) return null;
    if (ruleEnabled(ctx.opts,'R3') && ruleEnabled(ctx.opts,'R13') && gross>ctx.totals.gfaCapM2+1e-6) return null;
    if (ctx.A-stack[0].areaM2 < openLandMin(ctx.A,gross,ctx.def,ctx.opts)-1e-6) return null;
    if (g.measure==='operatingArea' && ruleEnabled(ctx.opts,g.ruleId) &&
        maxRoad < (g.roadMinM ?? Infinity) && zoneUseGate(ctx.def,{gfaM2:gross,units:0},ctx.opts.stationDistanceM).needsRoad) return null;
    const floors = stack.map((f,i):Floor=>({...f,use:i===0?'lobby':ctx.def.floorUse}));
    // A genuine podium can be shorter than a main-use floor. Do not turn
    // those storeys into hotel rooms or offices without the required height.
    let minPodium = 1;
    for (let i=1;i<floors.length;i++) if (floors[i].zTop-floors[i].zBottom < ctx.def.floorM-1e-6) minPodium=i+1;
    for (let i=1;i<minPodium;i++) floors[i].use='parking';
    for (let podium=minPodium;podium<floors.length;podium++) {
      if (podium>minPodium) floors[podium-1].use='parking';
      if (parkingFor(floors,ctx)>floors.reduce((s,f)=>s+spacesOn(f),0)) continue;
      if (ruleEnabled(ctx.opts,g.ruleId) && maxRoad < (g.roadMinM ?? Infinity) &&
          zoneUseGate(ctx.def,{gfaM2:gross,units:unitsOf(floors,ctx).total},ctx.opts.stationDistanceM).needsRoad) {
        // Prefer shortening the building to padding a full-size design with
        // unnecessary parking just to get below the use-size limit.
        if (!allowSurplus) return null;
        continue;
      }
      tried++;
      const d = finish('C',hr?'Reduced high-rise / extra-large':'Reduced low-rise',floors,ctx,'');
      if (!d.feasible) continue;
      const original = seed.floors;
      const failures = attempts.find(a=>a.id===seed.id)?.checks.filter(c=>c.status==='fail').map(c=>c.ruleId) ?? [];
      const reason = failures.length ? failures.join(', ') : 'the original checks';
      const storeys = floors.length < original.length ? `from ${original.length} to ${floors.length} storeys` : `keeping ${floors.length} storeys`;
      const footprint = d.footprintM2 < original[0].areaM2-1e-6 ? `reducing the footprint from ${fmt(original[0].areaM2)} to ${fmt(d.footprintM2)} m²` : `keeping the ${fmt(d.footprintM2)} m² footprint`;
      const roofTrim = floors.at(-1)!.areaM2 < original[floors.length-1].areaM2-1e-6 && d.footprintM2 >= original[0].areaM2-1e-6
        ? `, cutting the last plate to ${fmt(floors.at(-1)!.areaM2)} m²` : '';
      const reduction = `Trimmed scheme ${seed.id} (${seed.variant}) ${storeys}, ${footprint}${roofTrim} (${fmt(sumArea(original))} → ${fmt(gross)} m² gross GFA) to find a fit after ${reason} prevented the larger search from fitting.`;
      const limits = [
        gross<=parkingThreshold && sumArea(original)>parkingThreshold ? 'at or below 2,000 m² (large-building parking threshold)' : '',
        gross<RULES.R20.params.extraLargeM2 && sumArea(original)>=RULES.R20.params.extraLargeM2 ? 'below 10,000 m² (R20)' : '',
        !hr && regimeOf(original.at(-1)!.zTop,sumArea(original))==='highrise' ? 'in the low-rise regime' : '',
        g.measure!=='none' && failures.includes(g.ruleId) && !zoneUseGate(ctx.def,d,ctx.opts.stationDistanceM).needsRoad
          ? `within the ${fmt(g.limit ?? 0)} ${g.measure==='units' ? ctx.def.unitNoun : 'm² operating area'} use-size limit (${g.ruleId})` : '',
      ].filter(Boolean);
      d.summary = `${reduction}${limits.length ? ' Now '+limits.join('; ')+'.' : ''} Roof deck ${fmt(d.roofDeckM,1)} m, top ${fmt(d.heightM,1)} m, ${planeSummary(d)}. Parking and all applicable checks recalculated.`;
      d.variant = 'Reduced block / shorter floor stack';
      d.binding = {ruleId:'ASSUMPTION',label:'Smaller fitting alternative',detail:reduction};
      d.variantsTried = tried;
      return d;
    }
    return null;
  };
  const prefixes = (seed:TrimSeed, floors:Floor[], trimmed = false, allowSurplus = false) => {
    for (let n=floors.length-(trimmed?0:1);n>=2;n--) {
      const fit=tryStack(seed,floors.slice(0,n),allowSurplus);
      if (fit) return fit;
    }
    return null;
  };
  // Prefixes include the parking-exemption and extra-large boundaries even
  // on a narrow road (B's reduced stack may actually be a low-rise).
  for (const seed of seeds) {
    const fit=prefixes(seed,seed.floors);
    if (fit) return fit;
  }
  // A partial last storey can cross a threshold without losing ground-floor
  // parking. Try these before reducing the entire block's footprint.
  for (const seed of seeds) {
    for (let n=seed.floors.length;n>=2;n--) {
      const lower=seed.floors.slice(0,n-1);
      const last=seed.floors[n-1];
      const areaBelow=sumArea(lower);
      for (const limit of thresholds) {
        const rem=limit-areaBelow;
        if (rem<MASSING.minPlateM2 || rem>=last.areaM2 || !canFit(seed.floors.slice(0,n),Infinity,true)) continue;
        const plate=multiToPaths(last.polygons);
        for (const axis of axes) for (const end of [true,false]) {
          const f=toFloor(last.index,last.use,last.zBottom,last.zTop,trimToArea(ctx.ring,plate,axis,rem,end));
          if (!f.polygons.length) continue;
          const fit=tryStack(seed,[...lower,f],false);
          if (fit) return fit;
        }
      }
    }
  }
  for (const seed of seeds) {
    if (!canTrim(seed.floors)) continue;
    const base = multiToPaths(seed.floors[0].polygons);
    const footprint = seed.floors[0].areaM2;
    const plates = seed.floors.map(f=>multiToPaths(f.polygons));
    const targets = new Set<number>();
    // Threshold divided by a whole number of floors is conservative even
    // when upper plates taper. Also try the minimum main-use plate.
    for (let n=2;n<=seed.floors.length;n++) for (const limit of thresholds) {
      if (limit/n<footprint && limit/n>MASSING.minPlateM2) targets.add(limit/n);
    }
    for (const fraction of [0.9,0.8,0.7,0.6,0.5,0.4,0.3,0.2,0.1]) if (footprint*fraction>MASSING.minPlateM2) targets.add(footprint*fraction);
    targets.add(MASSING.minPlateM2+1);
    for (const target of [...targets].sort((a,b)=>b-a)) {
      if (target>=footprint || !canTrim(seed.floors,target)) continue;
      for (const axis of axes) for (const fromLow of [true,false]) {
        let cut = trimToArea(ctx.ring,base,axis,target,fromLow);
        const floors:Floor[]=[];
        for (const f of seed.floors) {
          const p=f.index===0?cut:inter(cut,plates[f.index]);
          const next = toFloor(f.index,f.use,f.zBottom,f.zTop,p);
          if (!next.polygons.length) break;
          const retained=retainedPaths(next,p);
          if (retained!==p) cut=retained;
          floors.push(next);
        }
        const fit=prefixes(seed,floors,true,true);
        if (fit) return fit;
      }
    }
  }
  return null;
}

/** A second, garden-oriented low-rise: give up part of the ground plate and
 * one storey to create a larger contiguous open area. Reuse A's checked nested
 * plates instead of repeating the full mask search; recalculate units, parking
 * and every check for this new geometry. */
export function designC(ctx: DesignContext, a: Design): Design | null {
  if (!a.feasible || !a.floors.length || a.isHighRise) return null;
  const dir = inwardNormal(ctx);
  const ground = multiToPaths(a.floors[0].polygons);
  const n = a.floors.length > 3 ? a.floors.length - 1 : a.floors.length;
  let tried = 0;
  // Preserve the original garden target when possible. Smaller trims, a
  // transverse cut, and retaining the last storey are bounded fallbacks.
  for (const fraction of [0.7,0.8,0.9,0.95]) {
    const candidates: Design[] = [];
    const cuts = new Map<string, Floor[]>();
    const axes: XY[] = [dir,[-dir[1],dir[0]]];
    for (const count of n === a.floors.length ? [n] : [n,a.floors.length]) for (const axis of axes) {
      for (const fromLow of [true,false]) {
        tried++;
        const key = `${axis===dir}:${fromLow}`;
        let stack=cuts.get(key);
        if (!stack) {
          let keep = trimToArea(ctx.ring,ground,axis,a.footprintM2 * fraction,fromLow);
          stack=[];
          for (const f of a.floors) {
            const p = f.index === 0 ? keep : inter(keep,multiToPaths(f.polygons));
            const next = toFloor(f.index,f.index === 0 ? 'lobby' : ctx.def.floorUse,f.zBottom,f.zTop,p);
            if (!next.polygons.length) break;
            const retained=retainedPaths(next,p);
            if (retained!==p) keep=retained;
            stack.push(next);
          }
          cuts.set(key,stack);
        }
        const floors=stack.slice(0,count).map(f=>({...f}));
        if (floors.length < 2) continue;
        assignParking(floors,ctx,1);
        // The selector maximises main-use area, keeping the first tie.
        // Do not repeat the geometric checklist for a dominated garden stack.
        if (candidates.some(d=>useArea(d.floors,ctx)>=useArea(floors,ctx))) continue;
        if (parkingFor(floors,ctx)>floors.reduce((s,f)=>s+spacesOn(f),0)) continue;
        const d = finish('C','Garden low-rise',floors,ctx,'');
        if (!d.feasible || d.footprintM2 >= a.footprintM2-1e-6 || d.gfaM2 >= a.gfaM2-1e-6) continue;
        d.variant = `Smaller block ${axis === dir ? (fromLow ? 'at the back' : 'at the front') : 'along one side'}, with a larger open garden`;
        d.binding = {ruleId:'ASSUMPTION',label:'Garden and lower massing',detail:`Voluntarily reserves about ${fmt(100*(1-fraction))}% of A’s footprint for additional open land${d.floors.length === a.floors.length-1 ? ', with one fewer storey' : d.floors.length < a.floors.length ? ', with fewer storeys' : ''}.`};
        d.summary = `${d.floors.length} storeys; ${d.variant.toLowerCase()}; ${fmt(d.openLandM2-a.openLandM2)} m² more open land than A, ${planeSummary(d)}. Parking and floor area checked for this alternative.`;
        candidates.push(d);
      }
      if (candidates.length) {
        const best = candidates.reduce((a,b)=>useArea(b.floors,ctx)>useArea(a.floors,ctx)?b:a);
        best.variantsTried = tried;
        return best;
      }
    }
  }
  return null;
}

/** Which mask and podium height won design B; lets a re-run (assumptions, R13) search only around it. */
export interface DesignBHint {
  mask: Mask;
  pods: number;
}
const B_HINTS = new WeakMap<Design, DesignBHint>();
export const designBHint = (d: Design): DesignBHint | undefined => B_HINTS.get(d);

export function designB(ctx: DesignContext, collectSeeds = false): Design {
  return designBCore(ctx, undefined, false, collectSeeds) as Design;
}

/** Cheap assumptions trial: same mask/podium, but checked against the
 * actual new gross GFA, parking demand, and all applicable rules. */
export function designBTrial(ctx: DesignContext, hint: DesignBHint): Design {
  const r = designBCore(ctx, hint, true);
  return Array.isArray(r) ? finish('B','Tower on podium',r,ctx,'') : r;
}

function designBCore(ctx: DesignContext, hint: DesignBHint | undefined, lite: boolean, collectSeeds = false): Design | Floor[] {
  const name = 'Tower on podium';
  const typ = ctx.def.floorM;
  const resUse: FloorUse = ctx.def.floorUse;
  const r24Note = (d: Design) => {
    const c = d.checks.find(c => c.ruleId === 'R24');
    return c?.status === 'fail' ? ` Not buildable here: R24 needs ${c.required}; this plot has ${c.actual}.` :
      c?.status === 'warn' ? ` R24 needs a check: ${c.actual}.` : '';
  };
  const none = (why: string, b: Binding, tried = 0) => {
    const d = finish('B', name, [], ctx, `No fit: ${why}`);
    if (!ruleEnabled(ctx.opts, 'R17')) d.summary += ' Height plane not checked (R17 off).';
    d.summary += r24Note(d);
    d.binding = b;
    d.summary = noUseReason(d,ctx) + ' ' + d.summary;
    d.variant = 'none';
    d.variantsTried = tried;
    return d;
  };
  const r23On = ruleEnabled(ctx.opts, 'R23');
  if (ctx.high.envelope.empty) return none(ctx.high.envelope.emptyReason!, ctx.high.envelope.binding ?? {
    ruleId: 'ASSUMPTION', label: 'No buildable envelope', detail: ctx.high.envelope.emptyReason!,
  });
  const cap = ctx.totals.gfaCapM2;
  const coverage = Math.max(0, ctx.totals.coverageMaxAtCapM2);
  const R = regionCache(ctx.high);
  const back = inwardNormal(ctx);
  const g0 = R(ASSUMPTIONS.groundFloorM);
  const rawGround=toFloor(0,'lobby',0,ASSUMPTIONS.groundFloorM,g0);
  const groundFloor=trimFloor(ctx,rawGround,retainedPaths(rawGround,g0),back,coverage);
  const pod0=groundFloor===rawGround?retainedPaths(groundFloor,g0):multiToPaths(groundFloor.polygons);
  const podA=groundFloor.areaM2;
  if (!groundFloor.polygons.length) {
    const available=Math.min(pathsArea(g0),coverage);
    if (r23On && available < MASSING.minPlateM2) return none('no podium fits inside the 6 m high-rise setbacks (R23).', { ruleId: 'R23', label: '6 m from every boundary', detail: `No podium fits under R23: the 6 m high-rise setbacks leave ${fmt(available)} m² at ground level.` });
    const detail = `No podium fits: the available ${fmt(available)} m² ground plate does not meet the assumed ${ASSUMPTIONS.minPlateWidthM} m width and ${fmt(MASSING.minPlateM2)} m² minimum area.`;
    return none(detail, { ruleId: 'ASSUMPTION', label: 'Minimum plate size', detail });
  }
  // Gross area is limited independently of the zoning FAR (parking may be exempt there).
  // Use the actual ground footprint, not coverage at the theoretical zoning cap.
  const osr = ctx.totals.osrPct / 100;
  const osrCap = osr > 0 ? (ctx.A - podA) / osr : Infinity;
  const buildingCap = ruleEnabled(ctx.opts, 'R26') ? RULES.R26.params.far * ctx.A : Infinity;
  const grossCap = Math.min(osrCap, buildingCap);
  const grossRule = osrCap <= buildingCap ? 'R5' : 'R26';
  let pStart = 1;
  {
    // Search seed only: the actual generated scheme determines how many podium floors are needed.
    const need = requiredParking(ctx.def, { gfaM2: cap, units: 0, bigUnits: 0, useM2: 0 }, ctx.opts);
    const ground = Math.floor(Math.max(0, podA - ASSUMPTIONS.lobbyM2) / ASSUMPTIONS.parkingM2PerSpace);
    const per = Math.floor(podA / ASSUMPTIONS.parkingM2PerSpace);
    if (need > ground && per > 0) pStart = Math.min(ASSUMPTIONS.maxPodiumFloors, 1 + Math.ceil((need - ground) / per));
  }
  type Cand = { m: Mask; a1: number; floors?: Floor[]; gfa?: number; stop?: 'cap' | 'plane' | 'none' | 'roof'; capRule?: string; nextA?: number; nextZ?: number; trimFailed?: boolean };
  const built = new Map<Cand, Design>(); // each checked variant is built once
  const build = (c: Cand) => () => {
    const hit = built.get(c);
    if (hit) return hit;
    const fl = c.floors!;
    const tower = fl.filter((f) => f.use === resUse);
    const pods = fl.length - tower.length;
    const deck = fl[fl.length - 1].zTop;
    const d = finish('B', name, fl, ctx, '');
    let b: Binding;
    if (c.stop === 'cap') b = c.capRule === 'R5'
      ? { ruleId: 'R5', label: 'Open space ratio (OSR)', detail: `The actual ${fmt(d.openLandM2)} m² of open land limits gross floor area to ${fmt(osrCap)} m² (R4–R5).` }
      : c.capRule === 'R26'
        ? { ruleId: 'R26', label: 'Building-law FAR cap', detail: `Gross floor area is limited to ${fmt(buildingCap)} m² (FAR ${RULES.R26.params.far}:1, including parking).` }
        : { ruleId: 'R3', label: 'FAR cap', detail: `FAR-counted floor area ${fmt(d.farAreaM2)} m² reaches the FAR ${fmt(ctx.totals.farCap, 1)} cap of ${fmt(cap)} m².` };
    else if (d.parkingProvided < d.parkingRequired) b = { ruleId: ctx.def.parking.ruleId, label: 'Parking', detail: `Only ${d.parkingProvided} of ${d.parkingRequired} required spaces fit in ${pods} podium floors.` };
    else if (c.stop === 'roof') b = { ruleId:'R32', label:'Clear roof area', detail:`Retained the highest plate with room for a ${RULES.R32.params.roofSideM} × ${RULES.R32.params.roofSideM} m rescue square; the next plate is too small for it.` };
    else if (c.stop === 'none') b = r23On
      ? { ruleId: 'R23', label: '6 m from every boundary', detail: `Above the ${pods}-storey podium no tower plate meeting the ${ASSUMPTIONS.minPlateWidthM} m width / ${fmt(MASSING.minPlateM2)} m² area screen fits inside the 6 m setbacks${ctx.gov.pieces.length ? ' and height plane' : '; height plane not checked'}.` }
      : { ruleId: 'ASSUMPTION', label: 'Minimum plate size', detail: `Above the ${pods}-storey podium no tower plate meets the assumed ${ASSUMPTIONS.minPlateWidthM} m width / ${fmt(MASSING.minPlateM2)} m² area minimum within the available envelope.` };
    else if (!ctx.gov.pieces.length) b = { ruleId: 'ASSUMPTION', label: 'Massing height limit', detail: `Above ${fmt(deck, 1)} m roof deck, no further plate fits within the modelled massing limits; height plane not checked.` };
    else b = { ruleId: ctx.gov.pieces.every((p) => p.ruleId === 'R18') ? 'R18' : 'R17', label: 'Height plane (2:1)', detail: `At top ${fmt((c.nextZ ?? deck) + ASSUMPTIONS.parapetM, 1)} m the plate under the height plane would be ${fmt(c.nextA ?? 0)} m², ${(c.nextA ?? 0) >= MASSING.minPlateM2 ? `below the ${ASSUMPTIONS.minPlateWidthM} m minimum usable width` : `below the ${fmt(MASSING.minPlateM2)} m² minimum plate`} (assumption).` };
    if (c.trimFailed && c.stop==='cap') b.detail = `The remaining area under ${b.label} cannot accommodate another usable plate in the tried cut directions.`;
    d.binding = b;
    d.variant = `${c.m.label}; ${pods}-storey podium`;
    B_HINTS.set(d, { mask: c.m, pods });
    const stopTxt = b.ruleId === 'R3' ? 'stops at the FAR cap (R3)' : b.ruleId === 'R5' || b.ruleId === 'R26' ? `stops at the gross floor area cap (${b.ruleId})` : b.ruleId === 'ASSUMPTION' ? 'stops at the modelled massing limit' : b.ruleId === ctx.def.parking.ruleId ? `parking short (${b.ruleId})` : b.ruleId === 'R23' ? 'no tower plate fits (R23)' : b.ruleId === 'R32' ? 'stops at the highest roof fitting the rescue square (R32)' : `stops where the height plane (${b.ruleId}) leaves ${(c.nextA ?? 0) >= MASSING.minPlateM2 ? `no ${ASSUMPTIONS.minPlateWidthM} m wide plate` : `under ${fmt(MASSING.minPlateM2)} m²`}`;
    d.summary = tower.length
      ? `${pods}-storey podium and ${tower.length}-storey tower (${c.m.label}); roof deck ${fmt(deck, 1)} m, top ${fmt(deck + ASSUMPTIONS.parapetM, 1)} m, ${planeSummary(d)}; ${stopTxt}; reaches FAR ${fmt(d.far, 2)} of ${fmt(ctx.totals.farCap, 1)}.${r24Note(d)}`
      : `No tower: ${stopTxt}. Podium only.${!ruleEnabled(ctx.opts, 'R17') ? ' Height plane not checked (R17 off).' : ''}${r24Note(d)}`;
    if (!usable(d,ctx)) d.summary = noUseReason(d,ctx) + ' ' + d.summary;
    built.set(c, d);
    return d;
  };
  let tried = 0;
  let fallback: Design | null = null;
  let winner: Design | null = null;
  let winnerStable = false;
  // Bracket the actual parking fixed point. Seed near the likely solution, but
  // shrink as well as grow the podium; never replace a legal variant with a failure.
  let lower = 0, upper = ASSUMPTIONS.maxPodiumFloors + 1;
  let p = hint ? hint.pods : pStart;
  const visited = new Set<number>();
  while (true) {
    if (p <= lower || p >= upper || visited.has(p)) {
      // Unit/roof/area thresholds can make the demand discontinuous. If the
      // bracket never produced a stable legal scheme, test the remaining sizes
      // before retaining a surplus or a gross-cap-limited failed variant.
      if (hint || winnerStable || (!winner && ruleEnabled(ctx.opts, 'R13'))) break;
      lower = 0;
      upper = ASSUMPTIONS.maxPodiumFloors + 1;
      p = 1;
      while (p < upper && visited.has(p)) p++;
      if (p === upper) break;
    }
    visited.add(p);
    const pods: Floor[] = [groundFloor];
    let z: number = ASSUMPTIONS.groundFloorM;
    let top = pod0, podBase=pod0;
    for (let i = 1; i < p; i++) {
      const pl = intersectFloor(podBase, R(z + ASSUMPTIONS.parkingFloorM));
      const f = toFloor(i, 'parking', z, z + ASSUMPTIONS.parkingFloorM, pl);
      if (!f.polygons.length || sumArea(pods) + f.areaM2 > grossCap + 1e-6 ||
          farArea(pods, ctx.opts) + (ruleEnabled(ctx.opts, 'R13') ? f.areaM2 : 0) > cap + 1e-6) break;
      pods.push(f);
      top = retainedPaths(f,pl);
      if (top!==pl) podBase=top;
      z += ASSUMPTIONS.parkingFloorM;
    }
    const zPod = z;
    const P = farArea(pods, ctx.opts);
    // For upper floors every m² counts toward both caps. The smaller remaining
    // allowance governs the tower; exempt podium parking consumes gross allowance.
    const countedCap = Math.min(cap, P + grossCap - sumArea(pods));
    const capRule = countedCap < cap - 1e-6 ? grossRule : 'R3';
    const prov = pods.reduce((s, f) => s + spacesOn(f), 0);
    const R1 = inter(top, R(zPod + typ));
    const ms = hint ? [hint.mask] : masks(ctx, R1, ASSUMPTIONS.towerDepthM.slice().reverse(), true, ASSUMPTIONS.towerMaxLengthM);
    tried = ms.length;
    const cands: Cand[] = ms.map((m) => ({ m, a1: hint ? 0 : pathsArea(applyMask(m, R1)) }));
    cands.sort((a, b) => b.a1 - a.a1);
    // A broad first tower plate can taper away early. For inexpensive
    // outlines, reserve search slots for masks retaining area farther up
    // the envelope as well as the largest first plates. Complex outlines
    // retain the original bounded shortlist to keep interactive latency.
    let shortlist = cands.slice(0,8);
    if (!hint && ctx.ring.length <= 16 && cands.length > 1) {
      const midFloor = Math.max(2,Math.floor((ctx.high.cap-zPod)/typ/2));
      const midRegion = inter(top,R(zPod+midFloor*typ));
      const scored = cands.map(c=>({c, score:c.a1+2*pathsArea(applyMask(c.m,midRegion))}))
        .sort((a,b)=>b.score-a.score);
      shortlist = [...new Set([...scored.slice(0,6).map(s=>s.c),...cands.slice(0,4)])].slice(0,8);
    }
    const done: Cand[] = [];
    for (const c of shortlist) {
      let base = applyMask(c.m, top);
      const floors = pods.map((f) => ({ ...f }));
      let gfa = P; // floor area counted against the FAR cap
      let zz = zPod;
      c.stop = 'plane';
      while (true) {
        const zt = zz + typ;
        const rem = countedCap - gfa;
        if (rem < MASSING.minPlateM2) { c.stop = 'cap'; c.capRule = capRule; break; }
        if (zt > ctx.high.cap + 1e-9) { c.nextZ = zt; c.nextA = 0; break; }
        const pl = intersectFloor(base, R(zt));
        let f = toFloor(floors.length, resUse, zz, zt, pl);
        if (!f.polygons.length) { c.nextZ = zt; c.nextA = pathsArea(pl); if (floors.length === pods.length) c.stop = 'none'; break; }
        const retained=retainedPaths(f,pl);
        if (retained!==pl) base=retained;
        if (f.areaM2>rem) {
          f=trimFloor(ctx,f,retained,c.m.trimDir,rem);
          if (!f.polygons.length) { c.stop='cap'; c.capRule=capRule; c.trimFailed=true; break; }
          base=multiToPaths(f.polygons);
        }
        floors.push(f);
        gfa += f.areaM2;
        zz = zt;
      }
      // The last tapered/trimmed roof may fail R32 even though the entire
      // lower stack is legal. Keep the largest usable prefix rather than
      // discarding that mask (and potentially most of the site's capacity).
      if (ruleEnabled(ctx.opts,'R32') && floors.length > pods.length && !roofFits(floors.at(-1)!)) {
        let last = floors.length-2;
        while (last >= pods.length && !roofFits(floors[last])) last--;
        if (last >= pods.length) {
          floors.length = last+1;
          gfa = farArea(floors,ctx.opts);
          c.stop = 'roof';
        }
      }
      c.floors = floors;
      c.gfa = sumArea(floors);
      done.push(c);
      // Stop only for a passing variant very close to the cap. A one-plate
      // shortfall (300 m²) can otherwise mask a materially better variant.
      if (!lite && gfa >= countedCap - Math.min(MASSING.minPlateM2, countedCap * 0.002) && prov >= parkingFor(floors, ctx) && massingOK(build(c)())) break;
    }
    done.sort((a, b) => b.gfa! - a.gfa!);
    if (lite) return done[0]?.floors ?? [];
    if (collectSeeds) rememberSeeds(ctx,done.map(c=>({id:'B', floors:c.floors!,variant:c.m.label})));
    const bestC = done[0];
    if (!bestC) { p = 0; continue; }
    const bestParking = done.filter(c => parkingFor(c.floors!, ctx) <= prov);
    // Avoid expensive geometry checks on candidates already known to be short of parking.
    let legal: Design | undefined;
    for (const c of bestParking) { const d = build(c)(); if (massingOK(d)) { legal = d; break; } }
    if (!legal) {
      const diagnostic = build(bestParking[0] ?? bestC)();
      // Prefer a parking-served physical scheme when an independent gate
      // prevents any legal candidate, rather than the first under-parked seed.
      const served = diagnostic.parkingProvided >= diagnostic.parkingRequired;
      if (!fallback || (served && fallback.parkingProvided < fallback.parkingRequired) ||
          (served === (fallback.parkingProvided >= fallback.parkingRequired) && diagnostic.gfaM2 > fallback.gfaM2)) fallback = diagnostic;
    }
    if (legal) {
      legal.variantsTried = tried;
      // A fixed-point candidate takes precedence over gross area swollen by
      // surplus parking. Among equally stable variants, keep the largest one.
      const stable = pods.length === 1 || prov - spacesOn(pods[pods.length - 1]) < legal.parkingRequired;
      if (!winner || (stable && !winnerStable) || (stable === winnerStable &&
          (legal.gfaM2 > winner.gfaM2 + 1e-6 ||
           (Math.abs(legal.gfaM2 - winner.gfaM2) <= 1e-6 && useArea(legal.floors, ctx) > useArea(winner.floors, ctx))))) {
        winner = legal;
        winnerStable = stable;
      }
    }
    // Search based on the actual largest massing's parking demand, even where a
    // separate check fails (e.g. a type gate). With sufficient parking, see
    // whether removing whole podium floors could still serve the scheme.
    // A smaller parked candidate may be legal already, but must not prevent
    // trying another podium for a materially larger candidate.
    const largestNeed = parkingFor(bestC.floors!, ctx);
    const req = prov >= largestNeed && legal ? legal.parkingRequired : largestNeed;
    if (prov >= req) {
      upper = p;
      let served = 0, target = 0;
      for (const f of pods) {
        target++;
        served += spacesOn(f);
        if (served >= req) break;
      }
      // If the last podium floor is needed, the bracket has reached its fixed point.
      p = target >= p ? upper : Math.max(lower + 1, target);
    } else {
      lower = p;
      if (pods.length < p || lower + 1 >= upper) { p = 0; continue; }
      const per = Math.floor(podA / ASSUMPTIONS.parkingM2PerSpace);
      const jump = per > 0 ? Math.max(1, Math.ceil((req - prov) / per)) : 1;
      p = Math.min(upper - 1, p + jump);
    }
  }
  if (winner) return winner;
  if (!fallback) return none('no tower plate fits above the podium.', r23On
    ? { ruleId: 'R23', label: '6 m from every boundary', detail: `No ${fmt(MASSING.minPlateM2)} m² tower plate fits inside the 6 m setbacks.` }
    : { ruleId: 'ASSUMPTION', label: 'Minimum plate size', detail: `No tower plate meets the assumed ${fmt(MASSING.minPlateM2)} m² minimum within the available envelope.` }, tried);
  const d = fallback;
  d.variantsTried = tried;
  const fails = d.checks.filter(c => c.status === 'fail').map(c => c.ruleId);
  if (fails.length && usable(d,ctx)) d.summary += ` Best variant shown; no variant passes ${fails.join(', ')}.`;
  return d;
}

/** Merge only adjoining intervals from the same mapped road (same ID or connected, same-name
 * segments); each segment must meet the selected width. Separate plot sides never merge. */
export function frontageRuns(spans: FrontageSpan[], network: RoadNetwork): { lengthM: number; widthM: number; roadIds: string[] }[] {
  const byId = new Map<string, FrontageSpan[]>();
  for (const s of spans) {
    const group = byId.get(s.roadId) ?? [];
    group.push(s);
    byId.set(s.roadId, group);
  }
  const runs: { lengthM: number; widthM: number; roadIds: string[] }[] = [];
  for (const [id, first] of byId) {
    const group = [...first];
    byId.delete(id);
    const name = network[id]?.name;
    const queue = [id];
    for (let k = 0; k < queue.length; k++) {
      for (const next of network[queue[k]]?.neighbours ?? []) {
        const spans = byId.get(next);
        if (spans && name && network[next]?.name === name) {
          group.push(...spans);
          byId.delete(next);
          queue.push(next);
        }
      }
    }
    group.sort((a, b) => a.fromM - b.fromM);
    let lo = group[0].fromM, hi = group[0].toM, width = group[0].widthM;
    let ids = new Set([group[0].roadId]);
    for (const span of group.slice(1)) {
      if (span.fromM <= hi + 0.001) {
        hi = Math.max(hi, span.toM);
        width = Math.min(width, span.widthM);
        ids.add(span.roadId);
      } else {
        runs.push({ lengthM: hi - lo, widthM: width, roadIds: [...ids] });
        lo = span.fromM; hi = span.toM; width = span.widthM;
        ids = new Set([span.roadId]);
      }
    }
    runs.push({ lengthM: hi - lo, widthM: width, roadIds: [...ids] });
  }
  return runs;
}

/** R24 checks one contiguous qualifying stretch on a plot side, not the length of an
 * entire midpoint-tagged side. Unknown continuity is a warning, never a verified pass. */
export function r24Check(edges: EdgeInfo[], roads: RoadInput[], network: RoadNetwork, gfa: number, opts: { disabledRules: string[] }): Check | null {
  if (!ruleEnabled(opts, 'R24')) return null;
  const p = RULES.R24.params;
  const need = gfa > p.largeGfaM2 ? p.roadMinLargeM : p.roadMinM;
  const eligible = edges.flatMap(e => frontageRuns((e.frontageSpans ?? []).filter(s => s.widthM >= need), network));
  eligible.sort((a, b) => b.lengthM - a.lengthM);
  // Coordinate round trips through makeFrame and the mm geometry kernel introduce sub-mm error.
  const qualifying = eligible.filter(e => e.lengthM >= p.frontageM - 0.001);
  const connected = qualifying.map(e => ({ e, to: e.roadIds.map(id => connectingRoad(network, roads, id, need)).find(Boolean) })).find(x => x.to);
  const widest = () => {
    const width = Math.max(0, ...edges.flatMap(e => (e.frontageSpans ?? []).map(s => s.widthM)));
    return edges.flatMap(e => frontageRuns((e.frontageSpans ?? []).filter(s => s.widthM === width), network))
      .sort((a, b) => b.lengthM - a.lengthM)[0];
  };
  const best = connected?.e ?? eligible[0] ?? widest();
  const actual = best ? `${fmt(best.lengthM, 1)} m on a ${formatRoadWidth(best.widthM)} m road${best.widthM < need ? ` (under ${need} m)` : best.lengthM < p.frontageM - 0.001 ? ` (under ${p.frontageM} m frontage)` : ''}` : 'no public frontage';
  return {
    ruleId: 'R24',
    label: 'High-rise frontage and road width',
    required: `One plot side ≥ ${p.frontageM} m on a public road ≥ ${need} m wide, continuing to another public road of that width`,
    actual: connected ? `${actual}; mapped connection to ${connected.to}` : qualifying.length ? `${actual}; continuity to another qualifying public road cannot be established from the mapped data` : actual,
    status: connected ? 'pass' : qualifying.length ? 'warn' : 'fail',
  };
}

/** p inside the polygon (outer + holes) or within 1 mm of its boundary. */
function pointInPoly(p: XY, poly: Ring[]): boolean {
  let inside = false;
  for (const r of poly) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i], [xj, yj] = r[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  if (inside) return true;
  for (const r of poly) for (let i = 0, j = r.length - 1; i < r.length; j = i++) if (distToSegment(p, r[j], r[i]) < 1e-3) return true;
  return false;
}

/** min over plate vertices of (plane height − top above that vertex incl. parapet). Plates are nested, so the
 * top above a vertex is the highest floor containing it (searched from the top down, bbox first). */
function planeMargin(floors: Floor[], ctx: DesignContext): { margin: number; at: number; lim: number; ruleId: 'R17' | 'R18' } {
  let margin = Infinity, at = 0, lim = 0;
  let worst: XY | null = null;
  if (!ctx.gov.pieces.length) return { margin, at, lim, ruleId: 'R17' };
  if (ctx.gov.pieces.length === 1) {
    // A single linear plane attains its minimum on each plate at a vertex.
    // Checking each plate at its own top is exact, without testing every lower
    // vertex for membership of every upper floor (the common single-road case).
    const pc = ctx.gov.pieces[0];
    for (const f of floors) {
      const H = f.zTop + ASSUMPTIONS.parapetM;
      for (const poly of f.polygons) for (const p of poly[0]) {
        const h = planeHeight(pc.plane, p);
        if (h - H < margin) { margin = h - H; at = H; lim = h; }
      }
    }
    return { margin, at, lim, ruleId: pc.ruleId };
  }
  const boxes = floors.map((f) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const poly of f.polygons) for (const q of poly[0]) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]); }
    return [x0 - 1e-3, y0 - 1e-3, x1 + 1e-3, y1 + 1e-3];
  });
  for (let i = 0; i < floors.length; i++) for (const poly of floors[i].polygons) for (const p of poly[0]) {
    let top = floors[i].zTop;
    for (let j = floors.length - 1; j > i; j--) {
      const b = boxes[j];
      if (p[0] < b[0] || p[0] > b[2] || p[1] < b[1] || p[1] > b[3]) continue;
      if (floors[j].polygons.some((q) => pointInPoly(p, q))) { top = floors[j].zTop; break; }
    }
    const H = top + ASSUMPTIONS.parapetM;
    const c = ctx.high.ceiling(p, Infinity);
    if (c - H < margin) { margin = c - H; at = H; lim = c; worst = p; }
  }
  return { margin, at, lim, ruleId: (worst && pieceAt(ctx.gov, worst)?.ruleId) || 'R17' };
}

// A 6 m carriageway needs a centre path at least 3 m from plot sides.
// Inset components disconnected from a frontage cannot prove fire access to a
// building in them. This is a conservative plan-width check, not a swept-path design.
const FIRE_ACCESS = new WeakMap<DesignContext, { hasAccess: boolean; unreachable: Paths[] }>();
function fireAccess(d: Design, ctx: DesignContext): boolean {
  let access = FIRE_ACCESS.get(ctx);
  if (!access) {
    const radius = RULES.R25.params.laneM / 2;
    // A mm-grid inset can collapse a legal 6.001 m neck in one orientation
    // but retain it in another. Preserve sub-mm topology for this predicate.
    // Encode the closed inset with one fine-grid unit of thickness so a
    // centreline exactly tangent to both sides is not discarded as zero area.
    const components = pathsToMulti(Clipper.inflatePaths([pathAtScale(ctx.ring,FIT_SCALE)],
      -(radius * FIT_SCALE - 1), JoinType.Miter, EndType.Polygon, 4, 50), 0, FIT_SCALE);
    const roadSegments = ctx.edges.flatMap((e,i) => {
      if (!e.roadId) return [];
      const a = ctx.ring[i], b = ctx.ring[(i+1)%ctx.ring.length];
      const u: XY = [(b[0]-a[0])/e.lengthM,(b[1]-a[1])/e.lengthM];
      const spans = (e.frontageSpans ?? []).filter(s=>s.widthM >= 2*radius).sort((a,b)=>a.fromM-b.fromM);
      const runs: {fromM:number;toM:number}[] = [];
      for (const s of spans) {
        const last = runs.at(-1);
        if (last && s.fromM <= last.toM + 1e-6) last.toM = Math.max(last.toM,s.toM);
        else runs.push({fromM:s.fromM,toM:s.toM});
      }
      // Both sides of the carriageway must fit across the measured opening.
      // Test its centreline where it reaches the inset, not mere proximity to
      // any point of the original (possibly very short) frontage.
      // Place the probe just inside the inset, rather than requiring an
      // exact mm-rounded tangency at radius. The entrance width is unchanged.
      const depth = radius + CLIP_SAFETY_M;
      const at = (t:number):XY => [a[0]+t*u[0]-depth*u[1],a[1]+t*u[1]+depth*u[0]];
      return runs.filter(s=>s.toM-s.fromM >= 2*radius-1e-6)
        .map(s=>[at(s.fromM+radius),at(s.toM-radius)] as [XY,XY]);
    });
    const unreachable = components.filter(poly => !roadSegments.some(([a,b]) =>
      pointInPoly(a,poly) || pointInPoly(b,poly) || polylineCrossesInterior([a,b],poly[0],0)
    )).map(poly=>multiToPaths([poly]));
    access = {hasAccess: components.length > unreachable.length, unreachable};
    FIRE_ACCESS.set(ctx,access);
  }
  if (!access.hasAccess) return false;
  if (!access.unreachable.length) return true;
  const ground = multiToPaths(d.floors[0].polygons);
  return access.unreachable.every(p=>pathsArea(inter(ground,p)) < 1e-6);
}

function checksFor(d: Design, regime: Regime, ctx: DesignContext, plane: ReturnType<typeof planeMargin>): Check[] {
  const { opts, totals, A } = ctx;
  const on = (id: string) => ruleEnabled(opts, id);
  const out: Check[] = [];
  const st = (ok: boolean): 'pass' | 'fail' => (ok ? 'pass' : 'fail');
  if (!d.floors.length) return out;
  const hr = d.isHighRise;
  // zone use (CP56 gate from the building-type registry)
  const zc = zoneUseCheck(d, ctx);
  if (zc && on(zc.ruleId)) out.push(zc);
  const counted = farArea(d.floors, opts);
  const exempt = counted < d.gfaM2 - 1e-6 ? `; ${fmt(d.gfaM2 - counted)} m² of parking not counted (R13 switched off)` : '';
  if (on('R3')) out.push({ ruleId: 'R3', label: 'Floor area ratio', required: `FAR-counted area ≤ ${fmt(totals.gfaCapM2)} m² (FAR ${fmt(totals.farCap, 2)})`, actual: `${fmt(counted)} m² (FAR ${fmt(counted / A, 2)})${exempt}`, status: st(counted <= totals.gfaCapM2 + 1e-6) });
  if (on('R5')) {
    const need = (totals.osrPct / 100) * d.gfaM2;
    out.push({ ruleId: 'R5', label: 'Open space ratio (OSR)', required: `Open land ≥ ${totals.osrPct}% of GFA = ${fmt(need)} m²`, actual: `${fmt(d.openLandM2)} m²`, status: st(d.openLandM2 >= need - 1e-6) });
  }
  if (on('R6')) out.push({ ruleId: 'R6', label: 'Permeable planting', required: '≥ 50% of the OSR open space', actual: 'All open land assumed plantable (no basement under it)', status: 'pass' });
  const osId = ctx.def.openSpaceRuleId;
  if (on(osId)) {
    const need = (totals.openSpacePctOfPlot / 100) * A;
    out.push({ ruleId: osId, label: 'Open space, % of plot', required: `≥ ${totals.openSpacePctOfPlot}% of plot = ${fmt(need)} m²`, actual: `${fmt(d.openLandM2)} m² (${fmt((100 * d.openLandM2) / A, 1)}%)`, status: st(d.openLandM2 >= need - 1e-6) });
  }
  // setbacks per floor
  const n = ctx.ring.length;
  let worstRoad = Infinity, reqRoad = 0, worstR23 = Infinity;
  const p14 = RULES.R14.params;
  const tallBuilding = d.floors.length > p14.smallFloors || d.heightM > p14.smallHeightM;
  const r23On = regime === 'highrise' && on('R23');
  const r25On = (hr || regime === 'highrise') && on('R25');
  const independentLane = r25On && !r23On;
  // Keep the established combined neighbour row for the all-on study. In
  // toggle studies attribute opening-wall and blank-wall measurements separately.
  const separateBlank = opts.disabledRules.length > 0 && opts.blankWallEdges.length > 0;
  const sideRule = (i: number) => separateBlank && opts.blankWallEdges.includes(i) ? 'R22' : 'R21';
  const sideMeasures = {
    R21: { worst: Infinity, req: 0, intrusion: false, max: 0, partial: false },
    R22: { worst: Infinity, req: 0, intrusion: false, max: 0, partial: false },
  };
  const withoutR23 = { ...opts, disabledRules: [...opts.disabledRules, 'R23'] };
  const r23Only = { ...opts, disabledRules: [...opts.disabledRules, 'R14', 'R21', 'R22'] };
  const roadStretches = ctx.edges.map(e=>roadSetbackStretches(e,tallBuilding));
  const roadEdge = roadStretches.map(ss=>ss.some(s=>s.road));
  const variable = roadStretches.map(ss => ss.length > 1 && ss.some(s=>s.requiredM !== ss[0].requiredM || s.road !== ss[0].road));
  let maxStretch = 0, stretchIntrusion = false;
  const stretchZones = roadStretches.flatMap((ss,i) => variable[i] ? ss.filter(s=>s.road).flatMap(s => {
    maxStretch = Math.max(maxStretch,s.requiredM);
    return s.requiredM > 0.001 ? [toPath(stretchStrip(ctx.ring,i,s.fromM,s.toM,s.requiredM - 0.001))] : [];
  }) : []);
  const r23Distances = r23On ? edgeDistances(ctx.edges, regime, 0, r23Only, tallBuilding) : [];
  const laneM = RULES.R25.params.laneM;
  let worstLane = Infinity;
  for (const f of d.floors) {
    const zEff = regime === 'lowrise' && f.index >= RULES.R21.params.lowFloors ? Math.max(f.zTop, RULES.R21.params.lowM + 1e-6) : f.zTop;
    const dist = edgeDistances(ctx.edges, regime, zEff, withoutR23, tallBuilding);
    if (on('R14') && stretchZones.length && pathsArea(inter(multiToPaths(f.polygons),stretchZones)) > 1e-6) stretchIntrusion = true;
    if (!r23On && variable.some(Boolean)) {
      const zones: Record<'R21' | 'R22', Paths> = { R21: [], R22: [] };
      ctx.edges.forEach((e,i)=>{
        if (!variable[i]) return;
        const id = sideRule(i), m = sideMeasures[id];
        for (const s of setbackStretches(e,i,regime,zEff,withoutR23,tallBuilding).filter(s=>!s.road)) {
          m.partial = true;
          m.max = Math.max(m.max,s.requiredM);
          if (s.requiredM > 0.001) zones[id].push(toPath(stretchStrip(ctx.ring,i,s.fromM,s.toM,s.requiredM-0.001)));
        }
      });
      for (const id of ['R21','R22'] as const) {
        if (on(id) && zones[id].length && pathsArea(inter(multiToPaths(f.polygons),zones[id])) > 1e-6) sideMeasures[id].intrusion = true;
      }
    }
    for (const poly of f.polygons) for (const p of poly[0]) for (let i = 0; i < n; i++) {
      const distance = distToSegment(p, ctx.ring[i], ctx.ring[(i + 1) % n]);
      const s = distance - dist[i];
      if (roadEdge[i]) { if (!variable[i] && s < worstRoad) { worstRoad = s; reqRoad = dist[i]; } }
      else {
        const m = sideMeasures[sideRule(i)];
        if (s < m.worst) { m.worst = s; m.req = dist[i]; }
      }
      if (r23On) worstR23 = Math.min(worstR23, distance - r23Distances[i]);
      if (independentLane) worstLane = Math.min(worstLane, distance - laneM);
    }
    // On concave plots a boundary vertex can approach the interior of a
    // plate edge more closely than either plate vertex approaches the plot.
    if (independentLane && worstLane >= -1e-3) {
      for (const poly of f.polygons) for (const p of ctx.ring) for (let j=0;j<poly[0].length;j++) {
        worstLane = Math.min(worstLane, distToSegment(p,poly[0][j],poly[0][(j+1)%poly[0].length]) - laneM);
      }
    }
  }
  if (on('R14') && variable.some(Boolean)) out.push({ruleId:'R14',label:'Road setback',required:`Each frontage stretch: up to ${fmt(Math.max(maxStretch,reqRoad),2)} m from the drawn edge (${tallBuilding ? 'over 2 storeys or 8 m' : 'small building'})`,actual:stretchIntrusion || worstRoad < -1e-3 ? 'A plate intrudes into a required setback' : 'Every plate clears the setback for its frontage stretch',status:st(!stretchIntrusion && worstRoad >= -1e-3)});
  else if (on('R14') && isFinite(worstRoad)) out.push({ ruleId: 'R14', label: 'Road setback', required: `≥ ${fmt(reqRoad, 2)} m from the drawn plot edge (${tallBuilding ? 'over 2 storeys or 8 m' : 'small building'})`, actual: `${fmt(reqRoad + worstRoad, 2)} m`, status: st(worstRoad >= -1e-3) });
  if (r23On) {
    // A relaxed threshold can generate A from the low-rise envelope. Unlike
    // B, its plates were not necessarily clipped against every public road.
    if (d.id !== 'B' && ctx.roadForbidden?.length && d.floors.some(f=>pathsArea(inter(multiToPaths(f.polygons),ctx.roadForbidden!)) > 0.01)) worstR23 = -1;
    out.push({ ruleId: 'R23', label: '6 m from public roads and other plot boundaries', required: '≥ 6 m from actual road boundaries and other owners’ land', actual: worstR23 < -1e-3 ? 'A plate intrudes into the required setback' : ctx.roadOverlap ? '6 m clearance modelled from the road boundary, but the drawn plot overlaps the right-of-way; verify the boundary' : '6 m clearance from mapped road boundaries and plot boundaries (by construction)', status: worstR23 < -1e-3 ? 'fail' : ctx.roadOverlap ? 'warn' : 'pass' });
  } else for (const id of ['R21','R22'] as const) {
    if (!on(id)) continue;
    const m = sideMeasures[id];
    const label = id === 'R22' ? 'Blank-wall boundary distance (1 m ≤ 15 m, 2 m above)' : 'Boundary distance (2 m ≤ 9 m / floors 1–2, 3 m above)';
    if (m.partial) out.push({ruleId:id,label:id === 'R22' ? 'Blank-wall boundary distance (including unfronted stretches)' : 'Boundary distance (including unfronted stretches)',required:`Each neighbouring boundary stretch: up to ${fmt(Math.max(m.max,m.req),2)} m`,actual:m.intrusion || m.worst < -1e-3 ? 'A plate intrudes into a required neighbour setback' : 'Every plate clears the required neighbour setbacks',status:st(!m.intrusion && m.worst >= -1e-3)});
    else if (isFinite(m.worst)) out.push({ruleId:id,label,required:`≥ ${fmt(m.req, 2)} m at the tightest point`,actual:`${fmt(m.req + m.worst, 2)} m`,status:st(m.worst >= -1e-3)});
  }
  // height plane at every plate vertex: highest point above that vertex
  if (on('R17') && ctx.gov.pieces.length) {
    const { margin, at, lim, ruleId } = plane;
    out.push({ ruleId, label: 'Height plane (2 × distance to far road boundary)', required: `Top (incl. parapet) ≤ plane at every plate corner (tightest: ${fmt(lim, 1)} m)`, actual: `${fmt(at, 1)} m${margin < -ASSUMPTIONS.heightPlaneToleranceM ? ` (${-margin < 0.05 ? `${fmt(-margin * 1000, 2)} mm` : `${fmt(-margin, 2)} m`} over the plane)` : ''}`, status: st(margin >= -ASSUMPTIONS.heightPlaneToleranceM) });
  }
  if (on('R19')) out.push(regime === 'lowrise'
    ? { ruleId: 'R19', label: 'Roof deck below 23 m (stays low-rise)', required: '< 23.00 m', actual: `${fmt(d.roofDeckM, 2)} m`, status: st(d.roofDeckM < RULES.R19.params.highRiseM) }
    : { ruleId: 'R19', label: 'High-rise / extra-large regime modelled', required: 'MR33 rules applied at ≥23 m roof deck or ≥10,000 m² gross GFA', actual: `Roof deck ${fmt(d.roofDeckM, 2)} m; gross GFA ${fmt(d.gfaM2)} m²`, status: 'pass' });
  if (on('R20') && regime === 'lowrise') out.push({ ruleId: 'R20', label: 'Below extra-large (10,000 m²)', required: '< 10,000 m²', actual: `${fmt(d.gfaM2)} m²`, status: st(d.gfaM2 < RULES.R20.params.extraLargeM2) });
  if (hr || regime === 'highrise') {
    if (on('R25')) {
      // R25 requires a clear ring in its own right. Removing R23 from the
      // envelope must not remove the measurement or downgrade a known breach.
      const breached = worstR23 < -1e-3 || worstLane < -1e-3 || (independentLane && !!ctx.roadForbidden?.length &&
        d.floors.some(f=>pathsArea(inter(multiToPaths(f.polygons),ctx.roadForbidden!)) > 0.01));
      const clearance = !breached && !ctx.roadOverlap;
      const access = clearance && fireAccess(d, ctx);
      const actual = breached
        ? (independentLane && worstLane < -1e-3 ? `Minimum plot clearance ${fmt(laneM + worstLane, 3)} m; ` : '') + 'A plate intrudes into the required 6 m clear fire lane'
        : !clearance ? (independentLane ? 'Drawn plot overlaps the mapped right-of-way; fire lane clearance needs verification' : 'R23 clearance is not confirmed: fire lane not guaranteed')
        : !access ? 'The plot narrows below the required 6 m lane or access to a building plate cannot be established; verify fire-lane access through the neck'
        : '6 m ring and width of access modelled; actual carriageway layout needs verification';
      out.push({ ruleId: 'R25', label: 'Fire lane all round', required: '≥ 6 m clear all round and accessible from the road', actual, status: breached ? 'fail' : access ? 'pass' : 'warn' });
    }
    if (on('R26')) out.push({ ruleId: 'R26', label: 'Building-law FAR cap (high-rise)', required: `≤ ${RULES.R26.params.far}`, actual: fmt(d.gfaM2 / A, 2), status: st(d.gfaM2 / A <= RULES.R26.params.far + 1e-9) });
    if (on('R32')) {
      const top = d.floors[d.floors.length - 1];
      const side = RULES.R32.params.roofSideM;
      const fits = roofFits(top);
      out.push({ ruleId: 'R32', label: 'Roof clear area for air rescue', required: `${side} × ${side} m`, actual: fits ? `A ${side} × ${side} m square fits on the top plate` : 'Top plate too small for the square', status: st(fits) });
    }
    out.push({ruleId:'R32',label:'Fire stairs (not checked)',required:'At least 2 fire stairs',actual:'Not checked: stairs and egress layout are not modelled',status:'warn'});
  }
  if (on('R27')) {
    const forbidden = ctx.water?.forbidden ?? [];
    const intrusion = forbidden.length > 0 && d.floors.some(f=>pathsArea(inter(multiToPaths(f.polygons),forbidden)) > 0.01);
    out.push({ruleId:'R27',label:'Waterway setback',required:waterRuleText(ctx.water?.near ?? []),actual:!ctx.waterKnown ? 'Not checked: waterway data unavailable' : intrusion ? 'A floor overlaps the mapped waterway setback' : 'Mapped waterway clearance satisfied',status:!ctx.waterKnown ? 'warn' : st(!intrusion)});
  }
  const pk = ctx.def.parking;
  if (on(pk.ruleId)) {
    if (pk.kind === 'not-researched') out.push({ ruleId: pk.ruleId, label: 'Parking', required: parkingRuleText(ctx.def), actual: `${d.parkingProvided} spaces on the ground floor`, status: 'warn' });
    else {
      const u = unitsOf(d.floors, ctx);
      const byArea = Math.ceil(d.gfaM2 / RULES.R29.params.m2PerSpace);
      const p36 = RULES.R36.params;
      const how = pk.kind === 'units-or-area'
        ? d.gfaM2 <= RULES.R29.params.appliesAboveM2
          ? `R29 applies only above ${fmt(RULES.R29.params.appliesAboveM2)} m² GFA; this condominium has ${fmt(d.gfaM2)} m²`
          : `max(units ≥ ${RULES.R29.params.unitMinM2} m² = ${u.bigUnits}, ⌈GFA ÷ ${RULES.R29.params.m2PerSpace}⌉ = ${byArea})`
        : pk.kind === 'use-area-or-large'
          ? `${fmt(useArea(d.floors, ctx))} m² of ${pk.note ?? 'type'} floor: ${parkingRuleText(ctx.def)}; ⌈GFA ÷ ${p36.largeM2PerSpace}⌉ = ${Math.ceil(d.gfaM2 / p36.largeM2PerSpace - 1e-9)}`
          : `${u.total} ${ctx.def.unitNoun}: ${parkingRuleText(ctx.def)}`;
      out.push({ ruleId: pk.ruleId, label: 'Parking', required: `${d.parkingRequired} spaces (${how})`, actual: `${d.parkingProvided} spaces (30 m² each, assumption)`, status: st(d.parkingProvided >= d.parkingRequired) });
    }
  }
  out.push({ruleId:'R30',label:'Parking geometry (not checked)',required:'Bay dimensions, aisles, driveway width and junction clearance',actual:'Not checked: parking capacity is estimated from gross area',status:'warn'});
  const own = (id: string) => ctx.def.ruleIds.includes(id) && on(id);
  if (own('R31')) {
    const min = Math.min(...ctx.mix.map((e) => e.sizeM2));
    out.push({ ruleId: 'R31', label: 'Minimum unit size (mix only)', required: `≥ ${RULES.R31.params.unitMinM2} m²`, actual: `Smallest unit in the mix ${fmt(min, 1)} m² (assumption)`, status: st(min >= RULES.R31.params.unitMinM2) });
  }
  if (own('R33')) out.push({ ruleId: 'R33', label: 'EIA (threshold unverified)', required: `Commonly quoted: ≥ ${RULES.R33.params.units} ${ctx.def.unitNoun} or ≥ ${fmt(RULES.R33.params.gfaM2)} m²`, actual: `${d.units} ${ctx.def.unitNoun}, ${fmt(d.gfaM2)} m²; not verified`, status: 'warn' });
  if (on('R28')) out.push({ ruleId: 'R28', label: 'Special-area ordinances', required: 'Not checked by this tool', actual: 'Not checked', status: 'warn' });
  return out;
}

/** CP56 zone-use gate for this type (R8 / R8a / R8b …), from the registry. */
function zoneUseCheck(d: Design, ctx: DesignContext): Check | null {
  const g = ctx.def.zoneUse;
  if (g.measure === 'none') return { ruleId: g.ruleId, label: g.label, required: g.allowedText ?? 'Allowed', actual: ctx.def.label.en, status: 'pass' };
  // Zone use needs an adjoining public road of the required width; R24's
  // separate minimum-length and onward-connection requirements do not apply here.
  const road = Math.max(0, ...ctx.edges.flatMap(e => (e.frontageSpans ?? []).map(s => s.widthM)));
  const station = ctx.opts.stationDistanceM;
  const limit = g.limit ?? Infinity, roadMin = g.roadMinM ?? Infinity, stationMax = g.stationM ?? -Infinity;
  const pct = fmt(ctx.def.netToGross * 100);
  const { amount, needsRoad } = zoneUseGate(ctx.def, d, station);
  const [required, what] = g.measure === 'operatingArea'
    ? [`Operating area ≤ ${fmt(limit)} m²`, `≈ ${fmt(amount)} m² operating area (${pct}% of GFA, assumption)`]
    : [`≤ ${fmt(limit)} ${ctx.def.unitNoun}`, `${amount} ${ctx.def.unitNoun} (assumption: ${pct}% of floor area ÷ unit size)`];
  const ok = !needsRoad || road >= roadMin;
  return {
    ruleId: g.ruleId,
    label: g.label,
    required: `${required}, or a road ≥ ${roadMin} m, or a station ≤ ${stationMax} m`,
    actual: `${what}; road ${formatRoadWidth(road)} m; station ${station === null ? 'unknown' : fmt(station) + ' m'}`,
    status: ok ? 'pass' : 'fail',
  };
}

export { openLandMin };
