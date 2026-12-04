// Ground-truth harness: builds a SiteInput for a real building the way src/store.ts does
// (zone shares, candidate roads with BMA/class-default widths, waterways, nearest station),
// runs computeSite, then tests the REAL building against the tool's envelope.
// Read-only use of the engine; nothing here changes engine behaviour.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ASSUMPTIONS, computeSite, isPrivateLane, type LngLat, type Ring, type SiteInput, type SiteResult, type XY } from '../../src/engine';
import { findRoads, roadNetworkFor, nearWaterways, nearestStation, zoneShares } from '../../src/data/site';
import type { BuildingFC, RoadFC, StationFC, WaterwayFC, ZoneFC } from '../../src/data/load';
import { makeFrame } from '../../src/engine/geo';
import { detectFrontage, straightRoadLine } from '../../src/engine/frontage';
import { buildRoadNetwork } from '../../src/engine/roadNetwork';
import { buildPlanes, ceilingAt, governing } from '../../src/engine/heightPlane';
import { difference, intersect, multiArea, multiToPaths, pathsToMulti } from '../../src/engine/clip';
import { planeExtrema } from '../../src/engine/envelope';
import { r24Check } from '../../src/engine/designs';
import { distToRing, ensureCCW, ringArea } from '../../src/engine/polygon';

const dataDir = fileURLToPath(new URL('../../public/data/', import.meta.url));
const load = <T>(f: string): T => JSON.parse(readFileSync(dataDir + f, 'utf8')) as T;

export const data = {
  roads: load<RoadFC>('roads.geojson'),
  zones: load<ZoneFC>('zones.geojson'),
  stations: load<StationFC>('stations.geojson'),
  waterways: load<WaterwayFC>('waterways.geojson'),
  buildings: load<BuildingFC>('buildings.geojson'),
};

export interface Source {
  figure: string;
  value: string;
  url: string;
  lang: 'TH' | 'EN';
  kind: 'primary' | 'secondary';
  confidence: 'H' | 'M' | 'L';
  note?: string;
}

export interface GtCase {
  id: string;
  name: string;
  nameTh?: string;
  developer?: string;
  plot: { outline: LngLat[]; method: string; osmRefs?: string[] };
  building: {
    /** One ring per footprint feature, lng/lat. */
    footprint: LngLat[][];
    footprintSource: string;
    /** Highest point (parapet / crown), tested against the height plane. */
    topM: number;
    /** Roof-deck floor, tested against the 23 m high-rise line. */
    roofDeckM: number;
    heightSource: string;
  };
  published: {
    plotM2: number | null;
    plotRaiNganWa?: string | null;
    gfaM2: number | null;
    storeys: number | null;
    basements?: number | null;
    heightM: number | null;
    units: number | null;
    roadName: string;
    roadWidthM: number | null;
    approved?: string | null;
    completed?: string | null;
    greenBuilding?: string | null;
  };
  sources: Source[];
  /** Extra runs: a published road width, a different outline, a manual frontage. The first run is always 'data'. */
  variants?: Variant[];
  notes?: string[];
}

export interface Variant {
  label: string;
  why: string;
  /** road id -> width (m), entered as a user width */
  widthOverrides?: Record<string, number>;
  outline?: LngLat[];
  /** cleaned plot edge index -> road id, as the UI's "mark the edge that faces the road" */
  frontageOverride?: Record<number, string | null>;
  /** building figures that differ in this run (e.g. a published GFA instead of an estimate) */
  gfaM2?: number;
  /** FAR bonus in % (CP56 ข้อ 52–57, capped at 20 by the engine) */
  farBonusPct?: number;
  /** road ids left out (e.g. an OSM lane that is most likely private) */
  excludeRoads?: string[];
}

export interface Row {
  id: string;
  variant: string;
  ok: boolean;
  issues: string[];
  zone: string;
  plotM2: number;
  plotPublishedM2: number | null;
  plotDiffPct: number | null;
  frontage: { roadId: string; name: string; widthM: number; source: string; frontageM: number }[];
  farCap: number;
  gfaCapM2: number;
  gfaPublishedM2: number | null;
  farPublished: number | null;
  regime: 'lowrise' | 'highrise';
  regimeWhy: string;
  planeMinAtFootprintM: number | null;
  planeMaxAtFootprintM: number | null;
  topM: number;
  topUnderPlane: boolean | null;
  /** share of the footprint where the plane allows the full top (the rest would have to step down) */
  planeOkSharePct: number | null;
  footprintM2: number;
  footprintOutsideM2: number;
  footprintMaxIntrusionM: number;
  footprintInside: boolean;
  highRiseLegalR24: boolean | null; // null = mapped continuity unknown, not a pass
  r24Detail: string;
  gfaUnderCap: boolean | null;
  openLandM2: number;
  openLandNeedM2: number | null;
  openSpaceOk: boolean | null;
  schemes: { id: string; feasible: boolean; gfaM2: number; far: number; fails: string[]; roadChecks: Record<string, string> }[];
  bestScheme: { id: string; gfaM2: number; far: number } | null;
  fits: boolean | null;
  failures: string[];
}

export function buildInput(c: GtCase, v?: Variant): SiteInput {
  const widthOverrides = v?.widthOverrides ?? {};
  const plot = v?.outline ?? c.plot.outline;
  const shares = zoneShares(plot, data.zones);
  const roads = findRoads(plot, data.roads).filter((r) => !(v?.excludeRoads ?? []).includes(r.id));
  const roadNetwork = roadNetworkFor(data.roads, roads);
  for (const id of v?.excludeRoads ?? []) delete roadNetwork[id];
  const station = nearestStation(plot, data.stations);
  const water = nearWaterways(plot, data.waterways);
  return {
    plot,
    roadNetwork,
    roads: roads.map((r) => {
      const o = widthOverrides[r.id];
      return {
        id: r.id,
        name: r.name_en || r.name,
        centerline: r.centerline,
        widthM: o ?? r.width,
        widthSource: o != null ? 'user' : r.wsrc,
        osmClass: r.cls,
        registered: r.wsrc === 'bma',
      };
    }),
    ...(v?.frontageOverride ? { frontageOverride: v.frontageOverride } : {}),
    buildingType: 'condo',
    zoneCode: shares[0]?.code ?? null,
    options: { disabledRules: [], farBonusPct: v?.farBonusPct ?? 0, blankWallEdges: [], stationDistanceM: station ? station.distM : null },
    waterways: water.inputs,
    zoneOverlaps: shares.map((z) => ({ code: z.code, sharePct: z.sharePct })),
  };
}

const round = (x: number, d = 1) => Math.round(x * 10 ** d) / 10 ** d;

function distOutside(p: XY, region: Ring[][]): number {
  let best = Infinity;
  for (const poly of region) for (const r of poly) best = Math.min(best, distToRing(p, r));
  return best;
}

function insideMulti(p: XY, m: Ring[][]): boolean {
  for (const poly of m) {
    let inside = false;
    for (const r of poly)
      for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
        const [xi, yi] = r[i];
        const [xj, yj] = r[j];
        if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
      }
    if (inside) return true;
  }
  return false;
}

export function evaluate(c: GtCase, v?: Variant): { row: Row; result: SiteResult; input: SiteInput } {
  const variant = v?.label ?? 'data';
  const input = buildInput(c, v);
  const result = computeSite(input);
  const pub = { ...c.published, gfaM2: v?.gfaM2 ?? c.published.gfaM2 };
  const base = {
    id: c.id,
    variant,
    ok: result.ok,
    issues: result.issues.map((i) => `${i.severity}:${i.code}`),
    zone: (input.zoneOverlaps ?? []).map((z) => `${z.code} ${round(z.sharePct, 0)}%`).join(', ') || 'none',
  };
  if (!result.ok || !result.totals || !result.envelopes) {
    return { row: { ...base, failures: result.issues.map((i) => i.message) } as unknown as Row, result, input };
  }
  const frame = makeFrame(result.origin);
  const ring = result.plotLocal;
  const A = result.totals.plotAreaM2;

  // frontage per road
  const byRoad = new Map<string, number>();
  for (const e of result.edges) if (e.roadId) byRoad.set(e.roadId, (byRoad.get(e.roadId) ?? 0) + e.lengthM);
  const frontage = [...byRoad.entries()].map(([id, len]) => {
    const r = input.roads.find((x) => x.id === id)!;
    return { roadId: id, name: r.name, widthM: r.widthM, source: r.widthSource, frontageM: round(len) };
  });

  // regime of the REAL building (R19 roof deck >= 23 m, or R20 GFA >= 10,000 m2)
  const gfa = pub.gfaM2;
  const hr = c.building.roofDeckM >= 23;
  const xl = gfa != null && gfa >= 10000;
  const regime: Row['regime'] = hr || xl ? 'highrise' : 'lowrise';
  const regimeWhy = hr ? `roof deck ${c.building.roofDeckM} m ≥ 23 m (R19)` : xl ? `GFA ${gfa} m² ≥ 10,000 m² (R20 extra-large)` : `roof deck ${c.building.roofDeckM} m < 23 m and GFA < 10,000 m²`;

  // footprint (local), clipped to the plot for coverage
  const fp: Ring[][] = c.building.footprint.map((r) => {
    const open = r.length > 1 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1] ? r.slice(0, -1) : r;
    return [ensureCCW(open.map((p) => frame.toLocal(p))).ring];
  });
  const fpUnion = pathsToMulti(intersect(multiToPaths(fp), multiToPaths(fp)), 0.01);
  const fpOnPlot = pathsToMulti(intersect(multiToPaths(fpUnion), multiToPaths([[ring]])), 0.01);
  const footprintM2 = multiArea(fpUnion);

  // allowed region for a prism of this height: the tier containing its top (tiers are nested)
  const env = result.envelopes[regime];
  const tiers = env.tiers;
  const regionTier = regime === 'lowrise' ? tiers.filter((t) => t.zFrom < Math.min(c.building.topM, 23)).pop() ?? tiers[0] : tiers[0];
  const outside = pathsToMulti(difference(multiToPaths(fpUnion), multiToPaths(regionTier.polygons)), 0.01);
  const footprintOutsideM2 = multiArea(outside);
  let maxIntrusion = 0;
  for (const poly of fpUnion) for (const p of poly[0]) if (!insideMulti(p, regionTier.polygons)) maxIntrusion = Math.max(maxIntrusion, distOutside(p, regionTier.polygons));
  const footprintInside = footprintOutsideM2 < 1 && maxIntrusion < 0.5;

  // exact extrema at vertices of clipped governing cells, including interior road-plane boundaries
  const localRoads = input.roads.map((r) => ({ id: r.id, widthM: r.widthM, line: straightRoadLine(r.centerline.map((p) => frame.toLocal(p))), privateLane: isPrivateLane(r) }));
  const planes = buildPlanes(ring, detectFrontage(ring, localRoads, input.frontageOverride), localRoads, input.roadNetwork ?? buildRoadNetwork(input.roads));
  const gov = governing(ring, planes, input.options);
  const { min: pMin, max: pMax } = planeExtrema(gov, fpUnion);
  const hasPlane = gov.pieces.length > 0 && isFinite(pMin);
  // share of the footprint (1 m grid) where the plane allows the building's full top
  let nIn = 0;
  let nOk = 0;
  if (hasPlane) {
    const xs = fpUnion.flatMap((poly) => poly[0].map((q) => q[0]));
    const ys = fpUnion.flatMap((poly) => poly[0].map((q) => q[1]));
    for (let x = Math.min(...xs) + 0.5; x < Math.max(...xs); x += 1)
      for (let y = Math.min(...ys) + 0.5; y < Math.max(...ys); y += 1) {
        if (!insideMulti([x, y], fpUnion)) continue;
        nIn++;
        if (ceilingAt(gov, [x, y], Infinity) + ASSUMPTIONS.heightPlaneToleranceM >= c.building.topM) nOk++;
      }
  }
  const planeOkSharePct = nIn ? Math.round((nOk / nIn) * 100) : null;
  const topUnderPlane = hasPlane ? c.building.topM <= pMin + ASSUMPTIONS.heightPlaneToleranceM : null;

  // R24 for the real building
  const r24Result = r24Check(result.edges,
    input.roads, input.roadNetwork ?? {}, gfa ?? 0, input.options)!;
  const r24 = r24Result.status === 'warn' ? null : r24Result.status === 'pass';
  const r24Detail = `${r24Result.required}${gfa == null ? ' (GFA unknown; 10 m used)' : ''}; ${r24Result.actual}`;

  const gfaUnderCap = gfa != null ? gfa <= result.totals.gfaCapM2 + 1e-6 : null;
  const openLandM2 = A - multiArea(fpOnPlot);
  const openLandNeedM2 = gfa != null ? Math.max(0.04 * gfa, 0.3 * A) : 0.3 * A;
  const openSpaceOk = openLandM2 >= openLandNeedM2 - 1e-6;

  const schemes = result.designs.map((d) => ({
    id: d.id,
    feasible: d.feasible,
    gfaM2: Math.round(d.gfaM2),
    far: round(d.far, 2),
    fails: d.checks.filter((k) => k.status === 'fail').map((k) => k.ruleId),
    roadChecks: Object.fromEntries(d.checks.filter(k => ['R23', 'R24', 'R25'].includes(k.ruleId)).map(k => [k.ruleId, k.status])),
  }));
  const feas = schemes.filter((s) => s.feasible).sort((a, b) => b.gfaM2 - a.gfaM2);
  const bestScheme = feas[0] ? { id: feas[0].id, gfaM2: feas[0].gfaM2, far: feas[0].far } : null;

  const failures: string[] = [];
  if (!footprintInside) failures.push(`footprint ${round(footprintOutsideM2, 0)} m² outside the ${regime} setback region (up to ${round(maxIntrusion)} m in)`);
  if (topUnderPlane === false) failures.push(`top ${c.building.topM} m over the height plane (${round(pMin)} m at the worst point of the footprint; full height allowed on ${planeOkSharePct}% of the footprint)`);
  if (gfaUnderCap === false) failures.push(`GFA ${gfa} m² over the FAR cap ${Math.round(result.totals.gfaCapM2)} m²`);
  if (!openSpaceOk) failures.push(`open land ${Math.round(openLandM2)} m² under ${Math.round(openLandNeedM2)} m²`);
  if (regime === 'highrise' && r24 === false) failures.push(`high-rise not allowed on this frontage (R24: ${r24Detail})`);

  const row: Row = {
    ...base,
    plotM2: Math.round(A),
    plotPublishedM2: pub.plotM2,
    plotDiffPct: pub.plotM2 ? round(((A - pub.plotM2) / pub.plotM2) * 100) : null,
    frontage,
    farCap: result.totals.farCap,
    gfaCapM2: Math.round(result.totals.gfaCapM2),
    gfaPublishedM2: gfa,
    farPublished: gfa != null && pub.plotM2 ? round(gfa / pub.plotM2, 2) : null,
    regime,
    regimeWhy,
    planeMinAtFootprintM: hasPlane ? round(pMin) : null,
    planeMaxAtFootprintM: hasPlane ? round(pMax) : null,
    topM: c.building.topM,
    topUnderPlane,
    planeOkSharePct,
    footprintM2: Math.round(footprintM2),
    footprintOutsideM2: Math.round(footprintOutsideM2),
    footprintMaxIntrusionM: round(maxIntrusion),
    footprintInside,
    highRiseLegalR24: r24,
    r24Detail,
    gfaUnderCap,
    openLandM2: Math.round(openLandM2),
    openLandNeedM2: Math.round(openLandNeedM2),
    openSpaceOk,
    schemes,
    bestScheme,
    fits: failures.length ? false : regime === 'highrise' && r24 === null ? null : true,
    failures,
  };
  return { row, result, input };
}

/** Building features from buildings.geojson containing a point (for extracting footprints into cases.json). */
export function buildingsAt(p: LngLat) {
  const out: { ring: LngLat[]; h: number; src: string; areaM2: number }[] = [];
  const frame = makeFrame(p);
  for (const f of data.buildings.features) {
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    for (const poly of polys) {
      const outer = poly[0] as LngLat[];
      const loc = outer.map((q) => frame.toLocal(q));
      if (insideMulti([0, 0], [[loc]])) out.push({ ring: outer, h: f.properties.h, src: f.properties.src, areaM2: Math.abs(ringArea(loc)) });
    }
  }
  return out;
}
