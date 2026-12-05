// Lightweight state for sharing and restoring the view without loading the analysis controller.
import { create } from 'zustand';
import type { LngLat } from '../../engine';
import type { DayResult, NowResult } from './study';
import { presetDate, todayBangkok, toBangkok, TIME_MAX, TIME_MIN, validDateISO, type Preset } from './time';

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

