// Reads the building-type registry (rules.ts BUILDING_TYPES). Formulas here are per *kind*
// (zone-use gate, unit counting, parking formula), never per type id.
import type { Design, Issue, UnitMixEntry } from './types';
import { ASSUMPTIONS, BUILDING_TYPES, RULES, ruleEnabled, type BuildingTypeDef, type ParkingKind } from './rules';

const TYPES: Record<string, BuildingTypeDef> = BUILDING_TYPES;

export function buildingTypeOf(id: unknown): BuildingTypeDef | null {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(TYPES, id) ? TYPES[id] : null;
}

export const knownBuildingTypes = (): string[] => Object.keys(TYPES);

export function unknownTypeIssue(id: unknown): Issue {
  const list = Object.values(TYPES).map((t) => `'${t.id}' (${t.label.en})`).join(', ');
  return { code: 'unknown-building-type', severity: 'error', message: `Building type '${String(id)}' is not one this tool knows. Choose one of ${list}.` };
}

/** Building-law open space, % of plot, for this type (0 if its rule is switched off). */
export function openSpacePctFor(def: BuildingTypeDef, opts: { disabledRules: string[] }): number {
  return ruleEnabled(opts, def.openSpaceRuleId) ? RULES[def.openSpaceRuleId].params.pct : 0;
}

/** All rule ids that some type owns; such a rule applies only to the types that list it. */
export function typeSpecificRuleIds(): Set<string> {
  const s = new Set<string>();
  for (const t of Object.values(TYPES)) for (const id of ownRuleIds(t)) s.add(id);
  return s;
}

export function ownRuleIds(def: BuildingTypeDef): string[] {
  return [def.zoneUse.ruleId, def.openSpaceRuleId, def.parking.ruleId, ...def.ruleIds];
}

/** Road eligibility matters only when neither the size nor the station alternative suffices. */
export function zoneUseGate(def: BuildingTypeDef, d: Pick<Design, 'gfaM2' | 'units'>, station: number | null) {
  const g = def.zoneUse;
  const amount = g.measure === 'operatingArea' ? d.gfaM2 * def.netToGross : d.units;
  const needsRoad = g.measure !== 'none' &&
    !(amount <= (g.limit ?? Infinity) || (station !== null && station <= (g.stationM ?? -Infinity)));
  return { amount, needsRoad };
}

// ---------------------------------------------------------------------------
// Units

export interface UnitCount {
  total: number;
  /** Units at or above the R29 per-unit parking size (60 m²). */
  bigUnits: number;
  byEntry: { label: string; sizeM2: number; count: number }[];
}

export const defaultUnitMix = (): UnitMixEntry[] => ASSUMPTIONS.unitMix.map((e) => ({ ...e }));

/** Validate and normalise a unit mix. Invalid entries are dropped with a warning; shares are scaled to 100 with an info issue. */
export function resolveUnitMix(mix: UnitMixEntry[] | undefined): { mix: UnitMixEntry[]; issues: Issue[]; isDefault: boolean } {
  if (mix === undefined || mix === null) return { mix: defaultUnitMix(), issues: [], isDefault: true };
  const issues: Issue[] = [];
  const minM2 = RULES.R31.params.unitMinM2;
  const ok: UnitMixEntry[] = [];
  const bad: string[] = [];
  (Array.isArray(mix) ? mix : []).forEach((e, k) => {
    const name = e && typeof e.label === 'string' && e.label.trim() ? `'${e.label}'` : `entry ${k + 1}`;
    if (!e || !Number.isFinite(e.sizeM2) || e.sizeM2 <= 0) bad.push(`${name} has no valid size (got ${e?.sizeM2})`);
    else if (!Number.isFinite(e.sharePct) || e.sharePct < 0) bad.push(`${name} has no valid share (got ${e.sharePct})`);
    else if (e.sharePct > 0) ok.push({ label: e.label || `type ${k + 1}`, sizeM2: e.sizeM2, sharePct: e.sharePct });
  });
  if (bad.length) issues.push({ code: 'unit-mix-invalid', severity: 'warning', message: `Unit mix: ${bad.join('; ')}. ${ok.length ? 'Those entries are ignored.' : ''}`.trim() });
  if (!ok.length) {
    issues.push({ code: 'unit-mix-invalid', severity: 'warning', message: `The unit mix has no usable entry (each needs a size above 0 m² and a share above 0%), so the default mix (${mixText(defaultUnitMix())}) is used.` });
    return { mix: defaultUnitMix(), issues, isDefault: true };
  }
  const small = ok.filter((e) => e.sizeM2 < minM2);
  if (small.length) issues.push({ code: 'unit-below-minimum', severity: 'warning', message: `Unit mix: ${small.map((e) => `'${e.label}' (${e.sizeM2} m²)`).join(', ')} is below the ${minM2} m² legal minimum (R31, MR55 ข้อ 19–20).` });
  const sum = ok.reduce((s, e) => s + e.sharePct, 0);
  if (Math.abs(sum - 100) > 0.01) {
    for (const e of ok) e.sharePct = (100 * e.sharePct) / sum;
    issues.push({ code: 'unit-mix-normalised', severity: 'info', message: `Unit mix shares add up to ${+sum.toFixed(2)}%, not 100%; they were scaled to 100% (${mixText(ok)}).` });
  }
  return { mix: ok, issues, isDefault: false };
}

export const mixText = (mix: UnitMixEntry[]) => mix.map((e) => `${e.label} ${e.sizeM2} m² ${+e.sharePct.toFixed(1)}%`).join(' / ');

/** Weighted average unit size of a mix (shares need not sum to 100). */
export function averageUnitM2(mix: UnitMixEntry[]): number {
  const s = mix.reduce((a, e) => a + e.sharePct, 0);
  return mix.reduce((a, e) => a + e.sizeM2 * e.sharePct, 0) / s;
}

/** Split a nominal total by share. Allocate the leftover units by largest
 * remainder only if their net area fits; skip an oversized remainder rather
 * than allocating imaginary net area or repeating an unbounded search. */
function splitByShare(total: number, mix: UnitMixEntry[], net: number): number[] {
  const s = mix.reduce((a, e) => a + e.sharePct, 0);
  const exact = mix.map((e) => (total * e.sharePct) / s);
  const counts = exact.map(Math.floor);
  let left = total - counts.reduce((a, b) => a + b, 0);
  const order = exact.map((x, i) => [x - Math.floor(x), i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  let remaining = net - counts.reduce((a,n,i)=>a+n*mix[i].sizeM2,0);
  for (const [, i] of order) {
    if (left <= 0) break;
    if (mix[i].sizeM2 > remaining + 1e-9) continue;
    counts[i]++;
    remaining -= mix[i].sizeM2;
    left--;
  }
  return counts;
}

/** Units (or rooms) on `grossM2` of the type's floors. */
export function countUnits(def: BuildingTypeDef, grossM2: number, mix: UnitMixEntry[], largestPlateM2 = grossM2): UnitCount {
  const net = Math.max(0, grossM2 * def.netToGross);
  const u = def.units;
  if (u.kind === 'none') return { total: 0, bigUnits: 0, byEntry: [] };
  if (u.kind === 'fixed-size') {
    const total = u.sizeM2 > largestPlateM2 ? 0 : Math.floor(net / u.sizeM2 + 1e-9);
    return { total, bigUnits: u.sizeM2 >= RULES.R29.params.unitMinM2 ? total : 0, byEntry: [{ label: 'room', sizeM2: u.sizeM2, count: total }] };
  }
  const nominal = Math.min(Number.MAX_SAFE_INTEGER, Math.floor(net / averageUnitM2(mix) + 1e-9));
  const counts = splitByShare(nominal, mix, net).map((n, i) => mix[i].sizeM2 > largestPlateM2 ? 0 : n);
  const total = counts.reduce((s,n)=>s+n,0);
  const byEntry = mix.map((e, i) => ({ label: e.label, sizeM2: e.sizeM2, count: counts[i] }));
  return { total, bigUnits: byEntry.filter((e) => e.sizeM2 >= RULES.R29.params.unitMinM2).reduce((a, e) => a + e.count, 0), byEntry };
}

// ---------------------------------------------------------------------------
// Parking

/** Required spaces for a building of this type. `useM2` is the gross area of the type's own floors (default: GFA). */
export function requiredParking(def: BuildingTypeDef, b: { gfaM2: number; units: number; bigUnits: number; useM2?: number }, opts: { disabledRules: string[] }): number {
  if (!ruleEnabled(opts, def.parking.ruleId)) return 0;
  switch (def.parking.kind) {
    case 'units-or-area': {
      const p = RULES.R29.params;
      if (b.gfaM2 <= p.appliesAboveM2) return 0;
      return Math.max(b.bigUnits, Math.ceil(b.gfaM2 / p.m2PerSpace));
    }
    case 'rooms-or-area': {
      const p = RULES.R35.params;
      const r = Math.max(0, b.units);
      const byRooms = r <= p.firstRooms
        ? p.firstSpaces
        : r <= p.midRooms
          ? p.firstSpaces + Math.ceil((r - p.firstRooms) / p.perRoomsLow)
          : p.firstSpaces + Math.ceil((p.midRooms - p.firstRooms) / p.perRoomsLow) + Math.ceil((r - p.midRooms) / p.perRoomsHigh);
      return b.gfaM2 > p.largeAboveM2 ? Math.max(byRooms, Math.ceil(b.gfaM2 / p.m2PerSpace)) : byRooms;
    }
    case 'use-area-or-large': {
      const p = RULES.R36.params;
      const use = Math.max(0, b.useM2 ?? b.gfaM2);
      const byUse = use >= p.appliesFromM2 ? Math.ceil(use / p.m2PerSpace - 1e-9) : 0;
      return b.gfaM2 > p.largeAboveM2 ? Math.max(byUse, Math.ceil(b.gfaM2 / p.largeM2PerSpace - 1e-9)) : byUse;
    }
    case 'not-researched':
      return 0;
  }
}

/** One-line description of the type's parking rule (rule list and checks). */
export function parkingRuleText(def: BuildingTypeDef): string {
  return parkingText(def.parking.kind, def.parking.note);
}

export function parkingText(kind: ParkingKind, note?: string): string {
  switch (kind) {
    case 'units-or-area':
      return `Above ${RULES.R29.params.appliesAboveM2.toLocaleString("en-US")} m² gross GFA: max(units ≥ ${RULES.R29.params.unitMinM2} m², ⌈GFA ÷ ${RULES.R29.params.m2PerSpace}⌉); at or below that threshold, exempt`;
    case 'rooms-or-area': {
      const p = RULES.R35.params;
      return `${p.firstSpaces} for the first ${p.firstRooms} rooms, +1 per ${p.perRoomsLow} rooms to ${p.midRooms}, +1 per ${p.perRoomsHigh} above; at least ⌈GFA ÷ ${p.m2PerSpace}⌉ above ${p.largeAboveM2.toLocaleString('en-US')} m²`;
    }
    case 'use-area-or-large': {
      const p = RULES.R36.params;
      return `1 per ${p.m2PerSpace} m² of ${note ?? 'the building type\'s'} floor area (from ${p.appliesFromM2} m²); at least ⌈GFA ÷ ${p.largeM2PerSpace}⌉ above ${p.largeAboveM2.toLocaleString('en-US')} m²`;
    }
    case 'not-researched':
      return note ?? 'Not researched';
  }
}
