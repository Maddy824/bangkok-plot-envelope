// One store for the whole app. Inputs live here; the engine result is derived
// synchronously whenever an input changes (the engine takes milliseconds).
import { create } from 'zustand';
import { computeSite, type BuildingType, type LngLat, type RoadInput, type SiteInput, type SiteResult } from './engine';
import type { SiteData } from './data/load';
import { buildingsOnPlot, findRoads, findZone, nearestStation, type CandidateRoad, type StationHit, type ZoneHit } from './data/site';

export type Regime = 'lowrise' | 'highrise';
export type DesignId = 'A' | 'B';

export interface RoadRow extends CandidateRoad {
  widthM: number;
  widthSource: RoadInput['widthSource'];
}

interface Derived {
  zone: ZoneHit | null;
  roads: CandidateRoad[];
  station: StationHit | null;
  hiddenBuildings: number[];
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

const EMPTY_SITE: Derived = { zone: null, roads: [], station: null, hiddenBuildings: [] };

export const ROAD_WIDTH_MIN = 2;
export const ROAD_WIDTH_MAX = 80;

function deriveSite(plot: LngLat[] | null, data: SiteData | null): Derived {
  if (!plot || plot.length < 3 || !data) return EMPTY_SITE;
  return {
    zone: findZone(plot, data.zones),
    roads: findRoads(plot, data.roads),
    station: nearestStation(plot, data.stations),
    hiddenBuildings: buildingsOnPlot(plot, data.buildings),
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

function run(s: AppState, rows: RoadRow[], site: Derived): { result: SiteResult | null; computeMs: number } {
  if (!s.plot || s.plot.length < 3) return { result: null, computeMs: 0 };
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
  };
  const t0 = performance.now();
  try {
    let result = computeSite(input);
    if (import.meta.env.DEV && devMock && result.issues.some((i) => i.code === 'engine-pending')) result = devMock(input);
    return { result, computeMs: performance.now() - t0 };
  } catch (err) {
    console.error(err);
    return {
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
  /** Recompute; `resite` re-derives zone/roads/stations (only needed when the plot or data change). */
  const update = (patch: Partial<AppState>, resite: boolean) => {
    const next = { ...get(), ...patch } as AppState;
    const site = resite ? deriveSite(next.plot, next.data) : next.site;
    const rows = roadRows(site, next.widthOverrides);
    const { result, computeMs } = run(next, rows, site);
    set({ ...patch, site, roadRows: rows, result, computeMs, resultVersion: get().resultVersion + 1 });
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
