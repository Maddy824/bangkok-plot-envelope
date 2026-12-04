// One store for the whole app. Inputs live here; the engine result is derived from them.
// Input changes are coalesced: however many arrive in a frame (a vertex drag, typing a width), the
// engine input is rebuilt once on the next animation frame with the latest inputs. computeSite runs
// in a worker (src/worker): at most one request in flight, only the latest waiting input is kept,
// and a result is applied only if it is newer than the one shown, so the plot never rolls back.
import { create } from 'zustand';
import type { BuildingType, LngLat, RoadInput, SiteInput, SiteResult, UnitMixEntry } from './engine';
import { siteChannel, Superseded, type EnginePayload } from './worker/client';
import type { SiteData } from './data/load';
import {
  buildingsOnPlot,
  findRoads,
  findZone,
  nearWaterways,
  nearestStation,
  zoneShares,
  type CandidateRoad,
  type NearWaterways,
  type StationHit,
  type ZoneHit,
  type ZoneShare,
} from './data/site';

export type Regime = 'lowrise' | 'highrise';
export type DesignId = 'A' | 'B';

export interface RoadRow extends CandidateRoad {
  widthM: number;
  widthSource: RoadInput['widthSource'];
}

interface Derived {
  zone: ZoneHit | null;
  /** Share of the plot in each zone polygon, largest first; more than one entry means it straddles zones. */
  zoneShares: ZoneShare[];
  roads: CandidateRoad[];
  station: StationHit | null;
  hiddenBuildings: number[];
  water: NearWaterways;
}

export interface AppState {
  data: SiteData | null;
  plot: LngLat[] | null;
  buildingType: BuildingType;
  widthOverrides: Record<string, number>;
  disabledRules: string[];
  farBonusPct: number;
  /** Residential unit mix (SiteOptions.unitMix); null = the engine default (ASSUMPTIONS.unitMix). */
  unitMix: UnitMixEntry[] | null;
  regime: Regime;
  design: DesignId;
  hoverRule: string | null;
  drawMessage: string | null;
  site: Derived;
  roadRows: RoadRow[];
  /** The exact engine input behind `result` (lazy analyses reuse it). */
  input: SiteInput | null;
  result: SiteResult | null;
  /** Version of the latest inputs (bumped on every input change; a coalesced recompute uses the latest). */
  inputVersion: number;
  /** Input version behind `result`; less than `inputVersion` while a newer result is being computed. */
  resultVersion: number;
  /** Engine time for `result`, measured inside the worker. */
  computeMs: number;

  setData(d: SiteData): void;
  /** `now`: rebuild the input and send it at once instead of on the next frame (end of a drag). */
  setPlot(p: LngLat[] | null, opts?: { now?: boolean }): void;
  setBuildingType(t: BuildingType): void;
  setRoadWidth(id: string, w: number | null): void;
  toggleRule(id: string): void;
  setFarBonus(p: number): void;
  /** A validated mix (src/ui/assumptions/unitMix.ts), or null for the default. */
  setUnitMix(m: UnitMixEntry[] | null): void;
  setRegime(r: Regime): void;
  setDesign(d: DesignId): void;
  setHoverRule(id: string | null): void;
  setDrawMessage(m: string | null): void;
  hydrate(p: Partial<Pick<AppState, 'plot' | 'buildingType' | 'widthOverrides' | 'disabledRules' | 'farBonusPct' | 'regime' | 'design' | 'unitMix'>>): void;
}

// Dev-only preview result (?mock) for reviewing the UI while the engine is pending.
let devMock: ((i: SiteInput) => SiteResult) | null = null;
if (import.meta.env.DEV && new URLSearchParams(window.location.search).has('mock')) {
  void import('./ui/devMock').then((m) => (devMock = m.mockResult));
}

const EMPTY_SITE: Derived = { zone: null, zoneShares: [], roads: [], station: null, hiddenBuildings: [], water: { inputs: [], covered: [], listed: [] } };

export const ROAD_WIDTH_MIN = 2;
export const ROAD_WIDTH_MAX = 80;

function deriveSite(plot: LngLat[] | null, data: SiteData | null): Derived {
  if (!plot || plot.length < 3 || !data) return EMPTY_SITE;
  const shares = zoneShares(plot, data.zones);
  const centroidZone = findZone(plot, data.zones);
  // The zone holding most of the plot names it; the centroid is the fallback if clipping found nothing.
  const zone = shares.length ? { code: shares[0].code, zone: shares[0].zone, colour: shares[0].colour } : centroidZone;
  return {
    zone,
    zoneShares: shares,
    roads: findRoads(plot, data.roads),
    station: nearestStation(plot, data.stations),
    hiddenBuildings: buildingsOnPlot(plot, data.buildings),
    water: nearWaterways(plot, data.waterways),
  };
}

function roadRows(site: Derived, overrides: Record<string, number>): RoadRow[] {
  return site.roads.map((r) => {
    const o = overrides[r.id];
    return o != null
      ? { ...r, widthM: o, widthSource: 'user' as const }
      : { ...r, widthM: r.width, widthSource: r.wsrc };
  });
}

function buildInput(s: AppState, rows: RoadRow[], site: Derived): SiteInput | null {
  if (!s.plot || s.plot.length < 3) return null;
  return {
    plot: s.plot,
    roads: rows.map((r) => ({
      id: r.id,
      name: r.name_en || r.name,
      centerline: r.centerline,
      widthM: r.widthM,
      widthSource: r.widthSource,
      osmClass: r.cls,
    })),
    buildingType: s.buildingType,
    zoneCode: site.zone?.code ?? null,
    options: {
      disabledRules: s.disabledRules,
      farBonusPct: s.farBonusPct,
      blankWallEdges: [],
      stationDistanceM: site.station ? site.station.distM : null,
      ...(s.unitMix ? { unitMix: s.unitMix } : {}),
    },
    waterways: site.water.inputs,
    zoneOverlaps: site.zoneShares.map((z) => ({ code: z.code, sharePct: z.sharePct })),
  };
}

function engineError(plot: LngLat[], err: unknown): SiteResult {
  return {
    ok: false,
    issues: [
      {
        code: 'engine-error',
        severity: 'error',
        message: `The calculation stopped on this shape (${err instanceof Error ? err.message : String(err)}). Adjust the outline and it will retry.`,
      },
    ],
    origin: plot[0],
    plotLocal: [],
    edges: [],
    rules: [],
    totals: null,
    envelopes: null,
    designs: [],
  };
}

export const useApp = create<AppState>((set, get) => {
  // Coalescing: inputs are written at once (the panel reflects them immediately); the engine input is
  // rebuilt once per animation frame on whatever the inputs are by then and sent to the site worker.
  let frame = 0;
  let resitePending = false;
  // Zone, roads, etc. for the latest plot. The shown `site` and `roadRows` change together with the
  // result they belong to, so the panel and the map never mix two plots.
  let latestSite: Derived = EMPTY_SITE;
  const flush = () => {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    const s = get();
    if (resitePending) latestSite = deriveSite(s.plot, s.data);
    resitePending = false;
    const site = latestSite;
    const rows = roadRows(site, s.widthOverrides);
    const input = buildInput(s, rows, site);
    const v = s.inputVersion;
    if (!input) {
      set({ site, roadRows: rows, input: null, result: null, computeMs: 0, resultVersion: v });
      return;
    }
    // Same plot as shown (a width, type or rule change): the road rows are inputs, show them at once.
    if (site === s.site) set({ roadRows: rows });
    const payload: EnginePayload = { kind: 'site', input };
    siteChannel()
      .request<SiteResult>('site', payload)
      .then(
        (r) => ({ result: r.value, ms: r.ms }),
        (err) => (err instanceof Superseded ? null : (console.error(err), { result: engineError(input.plot, err), ms: 0 })),
      )
      .then((done) => {
        // Apply only results newer than the one shown: an older plot never replaces a newer one.
        if (!done || v <= get().resultVersion) return;
        let result = done.result;
        if (import.meta.env.DEV && devMock && result.issues.some((i) => i.code === 'engine-pending')) result = devMock(input);
        set({ site, roadRows: rows, input, result, computeMs: done.ms, resultVersion: v });
      });
  };
  /** Record inputs and schedule a recompute; `resite` re-derives zone/roads/stations/water (plot or data changed). */
  const update = (patch: Partial<AppState>, resite: boolean, now = false) => {
    if (resite) resitePending = true;
    set({ ...patch, inputVersion: get().inputVersion + 1 });
    if (now) flush();
    else if (!frame) frame = requestAnimationFrame(flush);
  };

  return {
    data: null,
    plot: null,
    buildingType: 'condo',
    widthOverrides: {},
    disabledRules: [],
    farBonusPct: 0,
    unitMix: null,
    regime: 'lowrise',
    design: 'A',
    hoverRule: null,
    drawMessage: null,
    site: EMPTY_SITE,
    roadRows: [],
    input: null,
    result: null,
    inputVersion: 0,
    resultVersion: 0,
    computeMs: 0,

    setData: (data) => update({ data }, true),
    setPlot: (plot, opts) => update({ plot, drawMessage: null }, true, opts?.now),
    setBuildingType: (buildingType) => update({ buildingType }, false),
    setRoadWidth: (id, w) => {
      const widthOverrides = { ...get().widthOverrides };
      if (w == null || !Number.isFinite(w)) delete widthOverrides[id];
      else widthOverrides[id] = Math.min(ROAD_WIDTH_MAX, Math.max(ROAD_WIDTH_MIN, w));
      update({ widthOverrides }, false);
    },
    toggleRule: (id) => {
      const cur = get().disabledRules;
      update({ disabledRules: cur.includes(id) ? cur.filter((r) => r !== id) : [...cur, id] }, false);
    },
    setFarBonus: (p) => update({ farBonusPct: Math.min(20, Math.max(0, p)) }, false),
    setUnitMix: (unitMix) => update({ unitMix }, false),
    setRegime: (regime) => set({ regime }),
    setDesign: (design) => {
      // Design A is the mid-rise, B the tower: follow with the matching envelope.
      const r = get().result?.designs.find((d) => d.id === design);
      set({ design, regime: r ? (r.isHighRise ? 'highrise' : 'lowrise') : get().regime });
    },
    setHoverRule: (hoverRule) => {
      if (get().hoverRule !== hoverRule) set({ hoverRule });
    },
    setDrawMessage: (drawMessage) => set({ drawMessage }),
    hydrate: (p) => update(p, true),
  };
});
