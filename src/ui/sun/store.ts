import { selectableConcept } from '../schemeOptions';
// Sun study state, kept apart from the main store. The controller watches both stores and sends the
// study to the sun worker: 'now' (shadows and numbers at the chosen moment) on any change, 'day'
// (sun hours over the date) only when the date, plot or scheme changes. Latest wins; stale replies
// are dropped by sequence number.
import { create } from 'zustand';
import type { LngLat, Ring, SiteResult } from '../../engine';
import { useApp } from '../../store';
import { LatestWinsChannel, Superseded } from '../../worker/channel';
import { sunPosition, MIN_SHADOW_ALTITUDE_DEG, type SunPosition } from '../../engine/sun';
import type { SunPayload } from './handle';
import type { DayResult, NowResult } from './study';
import { withDataCache } from '../../worker/dataWorker';
import { bangkokToUtc, fmtHM, presetDate, todayBangkok, toBangkok, TIME_MAX, TIME_MIN, validDateISO, type Preset } from './time';
import { connectShadows, connectSunPlayback, notifyShadows } from './bridge';
import { sameSunContext } from './context';
import { centroidOf } from './summary';

export interface SunState {
  on: boolean;
  error: string | null;
  preset: Preset;
  dateISO: string;
  minutes: number;
  playing: boolean;
  schemeShown: boolean;
  /** Latest applied results, with the inputs they belong to. */
  now: (NowResult & { origin: LngLat; key: string }) | null;
  day: (DayResult & { key: string }) | null;
  nowMs: number;
  /** Keys of the latest requested inputs (results are current when keys match). */
  wantNow: string;
  wantDay: string;
  /** Inputs changed and the next frame has not sent them yet. */
  dirty: boolean;
  setOn(on: boolean): void;
  setPreset(p: Exclude<Preset, 'custom'>): void;
  setDate(dateISO: string): void;
  setMinutes(m: number): void;
  setPlaying(p: boolean): void;
  setSchemeShown(v: boolean): void;
}

const clampTime = (m: number) => Math.min(TIME_MAX, Math.max(TIME_MIN, Math.round(m)));

function dateFor(p: Exclude<Preset, 'custom'>): string {
  const today = todayBangkok();
  return p === 'today' ? today : presetDate(p, Number(today.slice(0, 4)));
}

export const useSun = create<SunState>((set) => ({
  on: false,
  error: null,
  preset: 'today',
  dateISO: todayBangkok(),
  minutes: (() => {
    const m = toBangkok(new Date()).minutes;
    return m >= TIME_MIN && m <= TIME_MAX ? m - (m % 5) : 9 * 60;
  })(),
  playing: false,
  schemeShown: true,
  now: null,
  day: null,
  nowMs: 0,
  wantNow: '',
  wantDay: '',
  dirty: false,
  setOn: (on) => set(on ? { on, error: null, wantNow: '', wantDay: '' } : { on, playing: false }),
  setPreset: (preset) => set({ preset, dateISO: dateFor(preset) }),
  setDate: (dateISO) => { if (validDateISO(dateISO)) set({ dateISO, preset: 'custom' }); },
  setMinutes: (m) => set({ minutes: clampTime(m) }),
  setPlaying: (playing) => set({ playing }),
  setSchemeShown: (schemeShown) => set({ schemeShown }),
}));

/** Sun position at the chosen moment over the plot (or central Bangkok before a result exists). */
export function currentSun(s: SunState, origin: LngLat | null | undefined): SunPosition {
  const o = origin ?? [100.5708, 13.7375];
  return sunPosition(bangkokToUtc(s.dateISO, s.minutes), o[1], o[0]);
}

/** What the map draws, or null when the study is off or nothing matches the shown plot. */
export function shadowLayerData(result: SiteResult | null): { origin: LngLat; scheme: Ring[][]; neighbours: Ring[][]; strips: Ring[] } | null {
  const s = useSun.getState();
  if (!s.on || !s.now || !result || result !== lastResult || !sameSunContext(s.now.key, s.wantNow)) return null;
  if (s.now.origin[0] !== result.origin[0] || s.now.origin[1] !== result.origin[1]) return null;
  return { origin: s.now.origin, scheme: s.now.schemeShadow, neighbours: s.now.neighbourShadow, strips: s.now.strips };
}

// --- worker ------------------------------------------------------------------

let channel: LatestWinsChannel | null = null;
function sunChannel(): LatestWinsChannel {
  channel ??= new LatestWinsChannel(
    () => withDataCache(new Worker(new URL('./sun.worker.ts', import.meta.url), { type: 'module', name: 'sun' })),
  );
  return channel;
}

// --- controller ----------------------------------------------------------------

let started = false;
let seqNow = 0;
let seqDay = 0;
let appliedNow = 0;
let lastResult: SiteResult | null = null;

/** Start watching the stores (idempotent). */
export function startSunController(): void {
  if (started) return;
  started = true;
  connectShadows(shadowLayerData);
  connectSunPlayback(() => useSun.getState().setPlaying(false));
  useSun.subscribe((s, p) => {
    if (s.now !== p.now || s.on !== p.on || (s.wantNow !== p.wantNow && !sameSunContext(s.wantNow, p.wantNow))) notifyShadows();
  });
  let frame = 0;
  let resultId = 0;
  const schedule = () => {
    if (!useSun.getState().dirty) useSun.setState({ dirty: true });
    if (!frame) frame = requestAnimationFrame(run);
  };
  const run = () => {
    frame = 0;
    useSun.setState({ dirty: false });
    const s = useSun.getState();
    const a = useApp.getState();
    const r = a.result;
    if (!s.on || !r || !r.ok || r.plotLocal.length < 3) {
      seqNow++; seqDay++; appliedNow = seqNow;
      if (s.now || s.day || s.wantNow || s.wantDay) useSun.setState({ now: null, day: null, wantNow: '', wantDay: '' });
      return;
    }
    if (r !== lastResult) {
      lastResult = r;
      resultId += 1;
    }
    const design = r.designs.find(d=>d.id===a.design && selectableConcept(d)) ?? null;
    const env = r.envelopes ? r.envelopes[a.regime] : null;
    const useEnvelope = !s.schemeShown || !design;
    const envelopeFaces = useEnvelope && env && !env.empty ? env.faces : useEnvelope ? [] : null;
    const floors = design?.floors ?? [];
    const context = { plot: r.plotLocal, hidden: a.site.hiddenBuildings };

    const nowKey = `${resultId}|${a.design}|${a.regime}|${useEnvelope}|${s.dateISO}|${s.minutes}`;
    const dayKey = `${resultId}|${a.design}|${s.dateISO}`;
    if (nowKey !== s.wantNow) {
      const seq = ++seqNow;
      const origin = r.origin;
      useSun.setState({ wantNow: nowKey, error: null });
      const payload: SunPayload = {
        kind: 'now', data: a.data, context,
        input: { utcMs: bangkokToUtc(s.dateISO, s.minutes).getTime(), origin, plotLocal: r.plotLocal, frontage: r.edges, floors, envelopeFaces, neighbours: [] },
      };
      sunChannel()
        .request<NowResult>('now', payload)
        .then(
          (rep) => {
            // An older reply may still show (scrubbing feels live) but never replaces a newer one.
            const st = useSun.getState();
            if (!st.on || r !== useApp.getState().result || !sameSunContext(nowKey, st.wantNow) || seq <= appliedNow) return;
            appliedNow = seq;
            useSun.setState({ now: { ...rep.value, origin, key: nowKey }, nowMs: rep.ms });
          },
          (err) => { if (!(err instanceof Superseded) && useSun.getState().on && r === useApp.getState().result && useSun.getState().wantNow === nowKey) useSun.setState({ error: String(err), playing: false }); },
        );
    }
    if (dayKey !== s.wantDay) {
      const seq = ++seqDay;
      useSun.setState({ wantDay: dayKey });
      const payload: SunPayload = { kind: 'day', data: a.data, context, input: { dateISO: s.dateISO, origin: r.origin, floors, neighbours: [] } };
      sunChannel()
        .request<DayResult>('day', payload)
        .then(
          (rep) => {
            if (!useSun.getState().on || r !== useApp.getState().result || seq !== seqDay) return;
            useSun.setState({ day: { ...rep.value, key: dayKey } });
          },
          (err) => { if (!(err instanceof Superseded) && useSun.getState().on && r === useApp.getState().result && seq === seqDay && useSun.getState().wantDay === dayKey) useSun.setState({ error: String(err), playing: false, wantDay: '', day: null }); },
        );
    }
  };
  useApp.subscribe((a, p) => {
    if (a.result !== p.result || a.design !== p.design || a.regime !== p.regime || a.data !== p.data) schedule();
  });
  useSun.subscribe((s, p) => {
    if (s.on !== p.on || s.dateISO !== p.dateISO || s.minutes !== p.minutes || s.schemeShown !== p.schemeShown) schedule();
  });
  schedule();
}

/** The shown 'now' and 'day' results belong to the latest inputs. */
export const isCurrent = (s: SunState) => s.on && !s.dirty && !!s.now && s.now.key === s.wantNow && !!s.day && s.day.key === s.wantDay;

/** Read-only summary for tests (window.__app.sun.getSummary()). */
export function sunSummary() {
  const s = useSun.getState();
  const r = useApp.getState().result;
  const sun = currentSun(s, r?.origin);
  const n = s.now;
  return {
    on: s.on,
    dateISO: s.dateISO,
    time: fmtHM(s.minutes),
    sun: { azimuthDeg: sun.azimuthDeg, altitudeDeg: sun.altitudeDeg },
    tooLow: sun.altitudeDeg < MIN_SHADOW_ALTITUDE_DEG,
    /** True when the shown numbers belong to the chosen moment and plot. */
    current: isCurrent(s),
    caster: n?.caster ?? null,
    schemeShadowPieces: n?.schemeShadow.length ?? 0,
    neighbourShadowPieces: n?.neighbourShadow.length ?? 0,
    schemeShadowCentroid: n ? centroidOf(n.schemeShadow) : null,
    footprintCentroid: n?.footprintCentroid ?? null,
    frontageShadedPct: n?.frontageShadedPct ?? null,
    openLandShadedPct: n?.openLandShadedPct ?? null,
    floors: n?.floors ?? [],
    sunHours: s.day?.hours ?? null,
    sunHoursFloorIndex: s.day?.floorIndex ?? null,
    computeMs: s.nowMs,
  };
}
