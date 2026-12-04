// Unit mix editing: cell checks, presets and the share note. Pure functions; the engine scales shares
// to 100 % itself (resolveUnitMix), so the UI only refuses what cannot be a unit and explains the scaling.
import type { UnitMixEntry } from '../../engine/types';
import { ASSUMPTIONS, RULES } from '../../engine/rules';

export type Checked<T> = { ok: true; value: T } | { ok: false; reason: string };
export type MixEdit = { ok: true; mix: UnitMixEntry[] } | { ok: false; reason: string };
export type MixField = 'label' | 'sizeM2' | 'sharePct';

export const MIN_UNIT_M2 = RULES.R31.params.unitMinM2;
/** Above this a figure is a floor area, not a unit. */
export const MAX_UNIT_M2 = 400;
export const MAX_LABEL = 24;
export const MAX_ROWS = 6;

const pct = (x: number) => `${+x.toFixed(1)} %`;

export function checkLabel(raw: string): Checked<string> {
  const v = raw.trim();
  if (!v) return { ok: false, reason: 'Give the unit type a name.' };
  if (v.length > MAX_LABEL) return { ok: false, reason: `Keep the name to ${MAX_LABEL} characters.` };
  return { ok: true, value: v };
}

function number(raw: string): number | null {
  const t = raw.trim();
  if (t === '') return null;
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
}

export function checkSize(raw: string): Checked<number> {
  const v = number(raw);
  if (raw.trim() === '') return { ok: false, reason: 'Enter a size in m².' };
  if (v === null) return { ok: false, reason: `"${raw.trim()}" is not a number of m².` };
  if (v < MIN_UNIT_M2) return { ok: false, reason: `${v} m² is below the ${MIN_UNIT_M2} m² legal minimum for a unit (R31, MR55 ข้อ 19–20).` };
  if (v > MAX_UNIT_M2) return { ok: false, reason: `${v} m² is more than ${MAX_UNIT_M2} m²; enter the net size of one unit, not a floor area.` };
  return { ok: true, value: v };
}

export function checkShare(raw: string): Checked<number> {
  const v = number(raw);
  if (raw.trim() === '') return { ok: false, reason: 'Enter a share in %.' };
  if (v === null) return { ok: false, reason: `"${raw.trim()}" is not a percentage.` };
  if (v < 0 || v > 100) return { ok: false, reason: `A share is between 0 and 100 %, not ${v} %.` };
  return { ok: true, value: v };
}

export const shareTotal = (mix: readonly UnitMixEntry[]) => +mix.reduce((s, e) => s + e.sharePct, 0).toFixed(6);

const NEED_SHARE = 'At least one unit type needs a share above 0 %.';

/** Apply one cell edit; refused with a reason if the cell or the resulting mix is not usable. */
export function editMix(mix: readonly UnitMixEntry[], index: number, field: MixField, raw: string): MixEdit {
  const name = mix[index]?.label || `row ${index + 1}`;
  const c = field === 'label' ? checkLabel(raw) : field === 'sizeM2' ? checkSize(raw) : checkShare(raw);
  if (!c.ok) return { ok: false, reason: field === 'label' ? c.reason : `${name}: ${c.reason}` };
  const next = mix.map((e, i) => (i === index ? { ...e, [field]: c.value } : { ...e }));
  if (shareTotal(next) <= 0) return { ok: false, reason: NEED_SHARE };
  return { ok: true, mix: next };
}

export function addRow(mix: readonly UnitMixEntry[]): UnitMixEntry[] {
  const largest = Math.max(MIN_UNIT_M2, ...mix.map((e) => e.sizeM2));
  return [...mix.map((e) => ({ ...e })), { label: `type ${mix.length + 1}`, sizeM2: Math.min(MAX_UNIT_M2, Math.round(largest * 1.3)), sharePct: 0 }];
}

export function removeRow(mix: readonly UnitMixEntry[], index: number): MixEdit {
  if (mix.length <= 1) return { ok: false, reason: 'Keep at least one unit type.' };
  const next = mix.filter((_, i) => i !== index).map((e) => ({ ...e }));
  if (shareTotal(next) <= 0) return { ok: false, reason: NEED_SHARE };
  return { ok: true, mix: next };
}

/** A short note when shares do not add up to 100 % (the engine scales them, keeping their proportions). */
export function shareNote(mix: readonly UnitMixEntry[]): string | null {
  const t = shareTotal(mix);
  if (t <= 0 || Math.abs(t - 100) < 0.05) return null;
  const scaled = mix.filter((e) => e.sharePct > 0).map((e) => `${e.label} ${pct((100 * e.sharePct) / t)}`);
  return `Shares add up to ${pct(t)}. They are scaled to 100 %, keeping their proportions: ${scaled.join(', ')}.`;
}

export interface UnitMixPreset {
  id: string;
  label: string;
  hint: string;
  /** null = the engine default (ASSUMPTIONS.unitMix), so the link stays short. */
  mix: UnitMixEntry[] | null;
}

export const DEFAULT_MIX: UnitMixEntry[] = ASSUMPTIONS.unitMix.map((e) => ({ ...e }));

export const UNIT_MIX_PRESETS: UnitMixPreset[] = [
  { id: 'default', label: 'Default', hint: 'Mid-market Bangkok condo, mostly studios and 1-beds', mix: null },
  {
    id: 'investor',
    label: 'Small units (investor)',
    hint: 'Rental stock near transit: small studios and 1-beds',
    mix: [
      { label: 'studio', sizeM2: 24, sharePct: 50 },
      { label: '1-bed', sizeM2: 30, sharePct: 45 },
      { label: '2-bed', sizeM2: 48, sharePct: 5 },
    ],
  },
  {
    id: 'family',
    label: 'Family (larger units)',
    hint: 'Owner-occupiers: 2- and 3-beds, most of them 60 m² or more',
    mix: [
      { label: '1-bed', sizeM2: 40, sharePct: 10 },
      { label: '2-bed', sizeM2: 62, sharePct: 65 },
      { label: '3-bed', sizeM2: 85, sharePct: 25 },
    ],
  },
];

const same = (a: readonly UnitMixEntry[], b: readonly UnitMixEntry[]) =>
  a.length === b.length && a.every((e, i) => e.label === b[i].label && e.sizeM2 === b[i].sizeM2 && e.sharePct === b[i].sharePct);

export function presetIdOf(mix: readonly UnitMixEntry[] | null): string | null {
  if (!mix) return 'default';
  return UNIT_MIX_PRESETS.find((p) => same(p.mix ?? DEFAULT_MIX, mix))?.id ?? null;
}
