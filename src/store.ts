import { schemeEnvelope } from './engine/designStatus';
// One store for the whole app. Inputs live here; the engine result is derived from them.
// Input changes are coalesced: however many arrive in a frame (a vertex drag, typing a width), the
// engine input is rebuilt once on the next animation frame with the latest inputs. computeSite runs
// in a worker (src/worker): at most one request in flight, only the latest waiting input is kept,
// and a result is applied only if it is newer than the one shown, so the plot never rolls back.
import { create } from 'zustand';
import { restoredDesign } from './ui/schemeOptions';
import type { BuildingType, LngLat, SiteInput, SiteResult, UnitMixEntry } from './engine';
import { siteChannel, Superseded, warmUp } from './worker/client';
import { plotSides, retainFrontage, type FrontageOverride } from './engine/plotSides';
import type { SiteData } from './data/load';
import type { Derived, RoadRow, StudyInputs } from './data/derive';
export type { RoadRow } from './data/derive';
export type Regime = 'lowrise' | 'highrise';
export type DesignId = 'A' | 'B' | 'C';

export interface AppState {
  data: SiteData | null;
  basemapDown: boolean;
  setBasemapDown(v: boolean): void;
  mapStatus: 'loading' | 'ready' | 'unavailable';
  setMapStatus(status: AppState['mapStatus']): void;
  mapQuality: 0 | 1 | 2;
  setMapQuality(quality: AppState['mapQuality']): void;
  plot: LngLat[] | null;
  buildingType: BuildingType;
  plotPlacement: number;
  coordinateDraft: string | null;
  coordinateError: boolean;
  showMassing: boolean;
  widthOverrides: Record<string, number>;
  frontageOverride: FrontageOverride;
  hoverSide: [LngLat, LngLat] | null;
  disabledRules: string[];
  farBonusPct: number;
  /** Residential unit mix (SiteOptions.unitMix); null = the engine default (ASSUMPTIONS.unitMix). */
  unitMix: UnitMixEntry[] | null;
  regime: Regime;
  design: DesignId;
  hoverRule: string | null;
  drawMessage: string | null;
  site: Derived;
  /** The last study failed, so site facts are unknown rather than absent. */
  siteFailed: boolean;
  roadRows: RoadRow[];
  /** The exact engine input behind `result` (lazy analyses reuse it). */
  input: SiteInput | null;
  result: SiteResult | null;
  /** Version of the latest inputs (bumped on every input change; a coalesced recompute uses the latest). */
  inputVersion: number;
  /** Input version behind `result`; less than `inputVersion` while a newer result is being computed. */
  resultVersion: number;
  /** Site lookup and engine time for `result`, measured inside the worker. */
  computeMs: number;

  setData(d: SiteData): void;
  retry(): void;
  /** `now`: send at once. `edit`: change corners without establishing a new history entry. */
  setPlot(p: LngLat[] | null, opts?: { now?: boolean; edit?: boolean }): void;
  setCoordinateDraft(text: string | null): void;
  setCoordinateError(error: boolean): void;
  setShowMassing(show: boolean): void;
  resetSettings(): void;
  setBuildingType(t: BuildingType): void;
  setFrontage(index: number, road: string | null | undefined): void;
  resetFrontage(): void;
  setHoverSide(line: [LngLat, LngLat] | null): void;
  setRoadWidth(id: string, w: number | null): void;
  toggleRule(id: string): void;
  setFarBonus(p: number): void;
  /** A validated mix (src/ui/assumptions/unitMix.ts), or null for the default. */
  setUnitMix(m: UnitMixEntry[] | null): void;
  setRegime(r: Regime): void;
  setDesign(d: DesignId): void;
  setHoverRule(id: string | null): void;
  setDrawMessage(m: string | null): void;
  hydrate(p: Partial<Pick<AppState, 'plot' | 'buildingType' | 'widthOverrides' | 'frontageOverride' | 'disabledRules' | 'farBonusPct' | 'regime' | 'design' | 'unitMix' | 'showMassing'>>): void;
}

// Dev-only preview result (?mock) for reviewing the UI while the engine is pending.
let devMock: ((i: SiteInput) => SiteResult) | null = null;
if (import.meta.env.DEV && typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('mock')) {
  void import('./ui/devMock').then((m) => (devMock = m.mockResult));
}

const EMPTY_SITE: Derived = { zone: null, zoneShares: [], roads: [], station: null, hiddenBuildings: [], nearCount: null, water: { inputs: [], covered: [], listed: [] } };
export const ROAD_WIDTH_MIN = 2;
export const ROAD_WIDTH_MAX = 80;

function requestedWidth(row: RoadRow, overrides: Record<string, number>): RoadRow {
  const width = overrides[row.id];
  return width == null ? { ...row, widthM: row.width, widthSource: row.wsrc } : { ...row, widthM: width, widthSource: 'user' };
}

function engineError(plot: LngLat[], err: unknown): SiteResult {
  return {
    ok: false,
    issues: [
      {
        code: 'engine-error',
        severity: 'error',
        message: `The calculation did not finish. ${err instanceof Error ? err.message : String(err)} Use Retry calculation, or redraw the plot.`,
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
  let restoringEnvelope = false;
  const flush = () => {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    const s = get();
    const v = s.inputVersion;
    if (!s.plot || !s.data || !s.data.zones || !s.data.roads) {
      set({ site: EMPTY_SITE, siteFailed: false, roadRows: [], input: null, result: null, computeMs: 0, resultVersion: v });
      return;
    }
    const inputs: StudyInputs = { plot: s.plot, buildingType: s.buildingType, disabledRules: s.disabledRules, farBonusPct: s.farBonusPct, unitMix: s.unitMix, widthOverrides: s.widthOverrides, frontageOverride: s.frontageOverride };
    const payload = { kind: 'study' as const, inputs, data: s.data };
    siteChannel().request<import('./worker/handle').StudyReply>('site', payload).then(
      ({ value, ms }) => {
        if (v <= get().resultVersion) return;
        const result = import.meta.env.DEV && devMock && value.result.issues.some(i => i.code === 'engine-pending') ? devMock(value.input) : value.result;
        const current = get();
        const selected = current.design;
        // Intermediate geometry can keep a drag responsive, but only a settled result
        // may resolve the user's selection. Width controls always show the latest input.
        const settled = v === current.inputVersion;
        const design = settled ? restoredDesign(result.designs, selected) : selected;
        const previousScheme = current.result?.designs.find(d => d.id === selected);
        const nextScheme = result.designs.find(d => d.id === design);
        // Follow the selected scheme's actual envelope unless the user is
        // deliberately comparing the other volume.
        const followingScheme = current.regime === (previousScheme ? schemeEnvelope(previousScheme) : selected === 'B' ? 'highrise' : 'lowrise');
        const regime = settled && nextScheme && (design !== selected || (!restoringEnvelope && followingScheme)) ? schemeEnvelope(nextScheme) : current.regime;
        if (settled) restoringEnvelope = false;
        set({ ...value, siteFailed: false, roadRows: settled ? value.roadRows : value.roadRows.map(row => requestedWidth(row, current.widthOverrides)), result, design, regime, computeMs: ms, resultVersion: v });
      },
      (err) => {
        if (err instanceof Superseded || v !== get().inputVersion || v <= get().resultVersion) return;
        set({ site: EMPTY_SITE, siteFailed: true, roadRows: [], result: engineError(s.plot!, err), input: null, computeMs: 0, resultVersion: v });
      },
    );
  };
  /** Record inputs and schedule a recompute in the worker. */
  const update = (patch: Partial<AppState>, now = false) => {
    set({ ...patch, inputVersion: get().inputVersion + 1 });
    if (now) flush();
    else if (!frame) frame = requestAnimationFrame(flush);
  };

  return {
    data: null,
    basemapDown: false,
    setBasemapDown: (basemapDown) => set({ basemapDown }),
    mapStatus: 'loading',
    setMapStatus: (mapStatus) => set({ mapStatus }),
    mapQuality: 0,
    setMapQuality: (mapQuality) => set({ mapQuality }),
    plot: null,
    plotPlacement: 0,
    coordinateDraft: null,
    coordinateError: false,
    showMassing: true,
    buildingType: 'condo',
    widthOverrides: {},
    frontageOverride: {},
    hoverSide: null,
    disabledRules: [],
    farBonusPct: 0,
    unitMix: null,
    regime: 'lowrise',
    design: 'A',
    hoverRule: null,
    drawMessage: null,
    site: EMPTY_SITE,
    siteFailed: false,
    roadRows: [],
    input: null,
    result: null,
    inputVersion: 0,
    resultVersion: 0,
    computeMs: 0,

    setData: (data) => {
      // If a saved plot is already present, send its real study instead of speculative work.
      if (!get().plot && data.roads && data.zones) warmUp(data);
      update({ data });
    },
    retry: () => update({}),
    setPlot: (plot, opts) => {
      restoringEnvelope = false;
      update({
        plot, drawMessage: null, hoverSide: null, coordinateDraft: null, coordinateError: false,
        plotPlacement: get().plotPlacement + (opts?.edit ? 0 : 1),
        frontageOverride: retainFrontage(get().plot, plot, get().frontageOverride),
        ...(!plot ? { widthOverrides: {} } : {}),
      }, opts?.now);
    },
    setCoordinateDraft: (coordinateDraft) => set({ coordinateDraft }),
    setCoordinateError: (coordinateError) => set({ coordinateError }),
    setShowMassing: (showMassing) => {
      const d = get().result?.designs.find(d => d.id === get().design);
      set({ showMassing, ...(showMassing && d ? { regime: schemeEnvelope(d) } : {}) });
    },
    resetSettings: () => update({ buildingType: 'condo', disabledRules: [], farBonusPct: 0, unitMix: null }),
    setFrontage: (index, road) => {
      if (!plotSides(get().plot).some(s => s.index === index)) return;
      const frontageOverride = { ...get().frontageOverride };
      if (road === undefined) delete frontageOverride[index];
      else frontageOverride[index] = road;
      update({ frontageOverride });
    },
    resetFrontage: () => update({ frontageOverride: {} }),
    setHoverSide: (hoverSide) => set({ hoverSide }),
    setBuildingType: (buildingType) => update({ buildingType }),
    setRoadWidth: (id, w) => {
      const widthOverrides = { ...get().widthOverrides };
      if (w == null || !Number.isFinite(w)) delete widthOverrides[id];
      else widthOverrides[id] = Math.min(ROAD_WIDTH_MAX, Math.max(ROAD_WIDTH_MIN, w));
      update({ widthOverrides, roadRows: get().roadRows.map(r => r.id !== id ? r : requestedWidth(r, widthOverrides)) });
    },
    toggleRule: (id) => {
      const cur = get().disabledRules;
      update({ disabledRules: cur.includes(id) ? cur.filter((r) => r !== id) : [...cur, id] });
    },
    setFarBonus: (p) => update({ farBonusPct: Math.min(20, Math.max(0, p)) }),
    setUnitMix: (unitMix) => update({ unitMix }),
    setRegime: (regime) => set({ regime }),
    setDesign: (design) => {
      restoringEnvelope = false;
      // Design A is the mid-rise, B the tower: follow with the matching envelope.
      const r = get().result?.designs.find((d) => d.id === design);
      set({ design, regime: r ? schemeEnvelope(r) : get().regime });
    },
    setHoverRule: (hoverRule) => {
      if (get().hoverRule !== hoverRule) set({ hoverRule });
    },
    setDrawMessage: (drawMessage) => set({ drawMessage }),
    hydrate: (p) => {
      restoringEnvelope = !!p.plot && p.regime !== undefined;
      update({ ...p, ...(Object.hasOwn(p, 'plot') ? { coordinateDraft: null, coordinateError: false, hoverSide: null } : {}) });
    },
  };
});
