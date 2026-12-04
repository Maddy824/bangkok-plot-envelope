// One store for the whole app. Inputs live here; the engine result is derived from them.
// Input changes are coalesced: however many arrive in a frame (a vertex drag, typing a width),
// the engine runs once on the next animation frame with the latest inputs. Nothing is queued.
import { create } from 'zustand';
import { computeSite, type BuildingType, type LngLat, type RoadInput, type SiteInput, type SiteResult } from './engine';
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
  regime: Regime;
  design: DesignId;
  hoverRule: string | null;
  drawMessage: string | null;
  site: Derived;
  roadRows: RoadRow[];
  /** The exact engine input behind `result` (lazy analyses reuse it). */
  input: SiteInput | null;
  result: SiteResult | null;
  resultVersion: number;
  computeMs: number;

  setData(d: SiteData): void;
  setPlot(p: LngLat[] | null): void;
  setBuildingType(t: BuildingType): void;
  setRoadWidth(id: string, w: number | null): void;
  toggleRule(id: string): void;
  setFarBonus(p: number): void;
  setRegime(r: Regime): void;
  setDesign(d: DesignId): void;
  setHoverRule(id: string | null): void;
  setDrawMessage(m: string | null): void;
  hydrate(p: Partial<Pick<AppState, 'plot' | 'buildingType' | 'widthOverrides' | 'disabledRules' | 'farBonusPct' | 'regime' | 'design'>>): void;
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

function run(s: AppState, rows: RoadRow[], site: Derived): { input: SiteInput | null; result: SiteResult | null; computeMs: number } {
  if (!s.plot || s.plot.length < 3) return { input: null, result: null, computeMs: 0 };
  const input: SiteInput = {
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
    },
    waterways: site.water.inputs,
    zoneOverlaps: site.zoneShares.map((z) => ({ code: z.code, sharePct: z.sharePct })),
  };
  const t0 = performance.now();
  try {
    let result = computeSite(input);
    if (import.meta.env.DEV && devMock && result.issues.some((i) => i.code === 'engine-pending')) result = devMock(input);
    return { input, result, computeMs: performance.now() - t0 };
  } catch (err) {
    console.error(err);
    return {
      input,
      result: {
        ok: false,
        issues: [
          {
            code: 'engine-error',
            severity: 'error',
            message: `The calculation stopped on this shape (${err instanceof Error ? err.message : String(err)}). Adjust the outline and it will retry.`,
          },
        ],
        origin: s.plot[0],
        plotLocal: [],
        edges: [],
        rules: [],
        totals: null,
        envelopes: null,
        designs: [],
      },
      computeMs: performance.now() - t0,
    };
  }
}

export const useApp = create<AppState>((set, get) => {
  // Coalescing: inputs are written at once (the panel reflects them immediately); the engine runs
  // once per animation frame on whatever the inputs are by then.
  let frame = 0;
  let resitePending = false;
  const flush = () => {
    frame = 0;
    const s = get();
    const site = resitePending ? deriveSite(s.plot, s.data) : s.site;
    resitePending = false;
    const rows = roadRows(site, s.widthOverrides);
    const { input, result, computeMs } = run(s, rows, site);
    set({ site, roadRows: rows, input, result, computeMs, resultVersion: s.resultVersion + 1 });
  };
  /** Record inputs and schedule a recompute; `resite` re-derives zone/roads/stations/water (plot or data changed). */
  const update = (patch: Partial<AppState>, resite: boolean) => {
    if (resite) resitePending = true;
    set(patch);
    if (!frame) frame = requestAnimationFrame(flush);
  };

  return {
    data: null,
    plot: null,
    buildingType: 'condo',
    widthOverrides: {},
    disabledRules: [],
    farBonusPct: 0,
    regime: 'lowrise',
    design: 'A',
    hoverRule: null,
    drawMessage: null,
    site: EMPTY_SITE,
    roadRows: [],
    input: null,
    result: null,
    resultVersion: 0,
    computeMs: 0,

    setData: (data) => update({ data }, true),
    setPlot: (plot) => update({ plot, drawMessage: null }, true),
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
