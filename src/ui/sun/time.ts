// Bangkok local time for the sun study: Indochina Time, UTC+7, no daylight saving.
// Dates are 'YYYY-MM-DD' in Bangkok; times are minutes after Bangkok midnight.

const OFFSET_MIN = 7 * 60;
const MS_MIN = 60_000;

/** The time-of-day slider runs 06:30 to 18:30 Bangkok time. */
export const TIME_MIN = 6 * 60 + 30;
export const TIME_MAX = 18 * 60 + 30;

export type Preset = 'mar' | 'jun' | 'sep' | 'dec' | 'today' | 'custom';
export const PRESETS: { id: Exclude<Preset, 'custom'>; label: string }[] = [
  { id: 'mar', label: '21 Mar' },
  { id: 'jun', label: '21 Jun' },
  { id: 'sep', label: '23 Sep' },
  { id: 'dec', label: '21 Dec' },
  { id: 'today', label: 'Today' },
];
const PRESET_MD: Record<Exclude<Preset, 'today' | 'custom'>, string> = { mar: '03-21', jun: '06-21', sep: '09-23', dec: '12-21' };

export function bangkokToUtc(dateISO: string, minutes: number): Date {
  const [y, m, d] = dateISO.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d) + (minutes - OFFSET_MIN) * MS_MIN);
}

export function toBangkok(t: Date): { dateISO: string; minutes: number } {
  const local = new Date(t.getTime() + OFFSET_MIN * MS_MIN);
  return {
    dateISO: local.toISOString().slice(0, 10),
    minutes: local.getUTCHours() * 60 + local.getUTCMinutes(),
  };
}

const pad = (n: number) => String(n).padStart(2, '0');
export const fmtHM = (minutes: number) => `${pad(Math.floor(minutes / 60))}:${pad(Math.round(minutes % 60))}`;

export function parseHM(s: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim());
  if (!m) return null;
  const h = Number(m[1]), min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

export function presetDate(p: Exclude<Preset, 'today' | 'custom'>, year: number): string {
  return `${year}-${PRESET_MD[p]}`;
}

/** 'Today' in Bangkok. */
export const todayBangkok = (now = new Date()) => toBangkok(now).dateISO;

/** Short date for labels: '21 Dec'. */
export function fmtDate(dateISO: string): string {
  const [, m, d] = dateISO.split('-').map(Number);
  return `${d} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]}`;
}

/**
 * The day in half-hour slots, each sampled at its middle (05:15 for 05:00–05:30 … 19:15), wide enough
 * for every sunrise (earliest ~05:50) and sunset (latest ~18:50) in Bangkok.
 */
export function daySlots(dateISO: string): Date[] {
  const out: Date[] = [];
  for (let m = 5 * 60 + 15; m <= 19 * 60 + 15; m += 30) out.push(bangkokToUtc(dateISO, m));
  return out;
}

/** A complete calendar date (not a Date rollover or a partial edit). */
export function validDateISO(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number(value.slice(0, 4)) < 100) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
