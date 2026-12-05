// URL hash <-> app state, so a reload or a shared link restores the same study.
// Format: #p=lon,lat;lon,lat;...&t=condo&w=roadId:12.0,...&off=R14,R21&b=10&d=A&r=lowrise&u=studio:28:30,1-bed:35:55
// f=side:roadId,side: (zero-based cleaned side, empty ID = no road; absent = automatic)
// fv=2 identifies conservative side numbering; absent means the historical cleaner.
// (u = unit mix, label:size m²:share %, labels percent-encoded; absent = the engine's default mix)
import type { BuildingType, LngLat, UnitMixEntry } from '../engine/types';
import { plotSides } from '../engine/plotSides';
import { BUILDING_TYPES, RULES } from '../engine/rules';
import type { AppState, DesignId, Regime } from '../store';
import { TIME_MIN, TIME_MAX, validDateISO } from './sun/time';
import { checkLabel, checkShare, checkSize, MAX_ROWS } from './assumptions/unitMix';

type HashState = Pick<AppState, 'plot' | 'buildingType' | 'widthOverrides' | 'disabledRules' | 'farBonusPct' | 'regime' | 'design' | 'unitMix'> & Partial<Pick<AppState, 'frontageOverride' | 'showMassing'>> & { sun?: { dateISO: string; minutes: number } | null };
type Saved = Partial<HashState>;

const isBuildingType = (t: string) => Object.prototype.hasOwnProperty.call(BUILDING_TYPES, t);

export function encodeUnitMix(mix: readonly UnitMixEntry[]): string {
  return mix.map((e) => `${encodeURIComponent(e.label)}:${e.sizeM2}:${e.sharePct}`).join(',');
}

/** Reads the raw (still percent-encoded) u= value; refuses the whole mix with a reason if any entry is unusable. */
export function decodeUnitMix(raw: string): { mix: UnitMixEntry[] } | { problem: string } {
  const why = (s: string) => ({ problem: `The unit mix in this link was not used (${s}); the default mix applies.` });
  const parts = raw.split(',');
  if (!raw || parts.length > MAX_ROWS) return why(raw ? `more than ${MAX_ROWS} unit types` : 'it is empty');
  const mix: UnitMixEntry[] = [];
  for (let k = 0; k < parts.length; k++) {
    const f = parts[k].split(':');
    if (f.length !== 3) return why(`entry ${k + 1} is not name:size:share`);
    let name: string;
    try { name = decodeURIComponent(f[0]); } catch { return why(`entry ${k+1}: invalid name encoding`); }
    const label = checkLabel(name);
    if (!label.ok) return why(`entry ${k + 1}: ${label.reason}`);
    const size = checkSize(f[1]);
    if (!size.ok) return why(`${label.value}: ${size.reason}`);
    const share = checkShare(f[2]);
    if (!share.ok) return why(`${label.value}: ${share.reason}`);
    mix.push({ label: label.value, sizeM2: size.value, sharePct: share.value });
  }
  if (!mix.some((e) => e.sharePct > 0)) return why('every share is 0 %');
  return { mix };
}

/** Only discrete user actions establish history entries; result updates can only amend them. */
export function historyChange(s: AppState, p: AppState): 'push' | 'replace' | null {
  if (s.plotPlacement !== p.plotPlacement || s.buildingType !== p.buildingType) return 'push';
  if (s.plot !== p.plot || s.widthOverrides !== p.widthOverrides ||
      s.frontageOverride !== p.frontageOverride || s.disabledRules !== p.disabledRules ||
      s.farBonusPct !== p.farBonusPct || s.design !== p.design || s.regime !== p.regime ||
      s.unitMix !== p.unitMix || s.showMassing !== p.showMassing) return 'replace';
  return null;
}

export function encodeHash(s: HashState): string {
  const parts: string[] = [];
  // Number-to-string preserves the exact binary coordinates on parse; fixed decimal
  // rounding can move a boundary across the engine's millimetre tolerance.
  if (s.plot && s.plot.length >= 3) parts.push('p=' + s.plot.map(([x, y]) => `${x},${y}`).join(';'));
  parts.push('t=' + s.buildingType);
  const w = Object.entries(s.widthOverrides);
  if (w.length) parts.push('w=' + w.map(([k, v]) => `${encodeURIComponent(k)}:${v}`).join(','));
  const f = Object.entries(s.frontageOverride ?? {});
  if (f.length) parts.push('f=' + f.map(([i,id]) => `${i}:${id === null ? '' : encodeURIComponent(id)}`).join(','), 'fv=2');
  if (s.disabledRules.length) parts.push('off=' + s.disabledRules.map(encodeURIComponent).join(','));
  if (s.farBonusPct) parts.push('b=' + s.farBonusPct);
  if (s.design !== 'A') parts.push('d=' + s.design);
  if (s.regime !== 'lowrise') parts.push('r=' + s.regime);
  if (s.unitMix) parts.push('u=' + encodeUnitMix(s.unitMix));
  if (s.showMassing === false) parts.push('scheme=hidden');
  if (s.sun) parts.push('sun=' + s.sun.dateISO + ':' + s.sun.minutes);
  return '#' + parts.join('&');
}

/** Max corners accepted from a link (the engine refuses more; this stops a huge hash before any work). */
export const MAX_HASH_CORNERS = 200;
const KNOWN = ['p', 't', 'w', 'off', 'b', 'd', 'r', 'u', 'f', 'fv', 'scheme', 'sun'];
const decode = (x: string) => {
  try {
    return decodeURIComponent(x);
  } catch {
    return x;
  }
};

export function decodeHash(hash: string): Saved {
  return readHash(hash).saved;
}

/** Decode the hash, and say in words what could not be used (null if nothing was wrong). */
export function readHash(hash: string): { saved: Saved; problem: string | null } {
  const raw = hash.replace(/^#/, '');
  let problem: string | null = null;
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(raw);
  } catch {
    params = new URLSearchParams();
  }
  const out: Saved = {};
  const p = params.get('p');
  if (p != null) {
    const parts = p.split(';');
    if (parts.length > MAX_HASH_CORNERS) {
      problem = `The plot in this link has ${parts.length.toLocaleString('en-US')} corners; up to ${MAX_HASH_CORNERS} are supported. Draw the plot again.`;
    } else {
      const pts = parts.map((s) => s.split(',').map((x) => (x.trim() === '' ? NaN : Number(x))) as LngLat);
      const bad = pts.findIndex((q) => q.length !== 2 || !q.every(Number.isFinite) || Math.abs(q[0]) > 180 || Math.abs(q[1]) > 90);
      if (bad >= 0) problem = `The plot in this link could not be read (corner ${bad + 1} has no valid coordinates). Draw the plot again.`;
      else if (pts.length < 3) problem = 'The plot in this link has fewer than three corners. Draw the plot again.';
      else out.plot = pts;
    }
  } else if (raw.trim() !== '' && ![...params.keys()].some((k) => KNOWN.includes(k))) {
    problem = 'This link could not be read, so the study starts empty. Draw a plot or try the example.';
  }
  const more: string[] = [];
  const names: Record<string, string> = { p:'plot', t:'building type', w:'road widths', off:'rule switches', b:'FAR bonus', d:'scheme', r:'envelope regime', u:'unit mix' };
  for (const [key, name] of Object.entries(names)) if (params.getAll(key).length > 1)
    more.push(`This link repeats the ${name} setting; using the first occurrence.`);
  for (const key of new Set(params.keys())) if (!KNOWN.includes(key)) more.push(`Unknown link setting "${key}" ignored.${p === null ? ' The plot starts empty.' : ''}`);
  const t = params.get('t');
  if (t != null) {
    if (isBuildingType(t)) out.buildingType = t as BuildingType;
    else more.push(`This link asks for a building type "${t}" that this tool does not know, so a condominium is shown.`);
  }
  // u= is read from the raw hash: URLSearchParams would decode the labels' escaped "," and ":" before the split.
  const u = /(?:^|&)u=([^&]*)/.exec(raw);
  if (params.has('u') && !u) more.push('The unit mix in this link was not used (invalid encoding); the default mix applies.');
  if (u) {
    const r = decodeUnitMix(u[1]);
    if ('mix' in r) out.unitMix = r.mix;
    else more.push(r.problem);
  }
  // f=cleaned side index:road ID, empty ID means explicitly no road; absence means automatic.
  // Reject the whole selection on malformed syntax, duplicate sides or nonexistent side indices.
  const f = /(?:^|&)f=([^&]*)/.exec(raw);
  if (params.has('f') && !f) more.push('The frontage choices in this link were not used (invalid encoding); automatic detection applies.');
  if (f) {
    const choices: NonNullable<HashState['frontageOverride']> = {};
    const sides = plotSides(out.plot ?? null);
    const version = params.get('fv');
    const savedSides = version === '2' ? sides : plotSides(out.plot ?? null, true);
    const count = savedSides.length;
    const entries = f[1].split(',');
    let valid = count > 0 && entries.length <= count && params.getAll('f').length === 1 && (version === null || version === '2') && params.getAll('fv').length <= 1;
    for (const entry of entries) {
      if (!valid) break;
      const match = /^(0|[1-9]\d*):([^:]*)$/.exec(entry);
      if (!match) { valid = false; break; }
      const index = Number(match[1]);
      let id: string;
      try { id = decodeURIComponent(match[2]); } catch { valid = false; break; }
      // Old indices describe the previous cleaner's physical sides. Only
      // an identical segment can inherit that choice; never guess at a split.
      const side = savedSides[index];
      const mapped = side && sides.find(s => s.line.every((p,k) => p[0] === side.line[k][0] && p[1] === side.line[k][1]))?.index;
      if (mapped === undefined || Object.hasOwn(choices,mapped) || id.length > 128 ||
          (id !== '' && !/^[A-Za-z0-9_-]+$/.test(id)) ||
          ['__proto__','constructor','prototype'].includes(id)) { valid = false; break; }
      choices[mapped] = id || null;
    }
    if (valid) out.frontageOverride = choices;
    else more.push('The frontage choices in this link were not used (invalid or changed side, or invalid road identifier); automatic detection applies.');
  }
  const w = params.get('w');
  if (w !== null) {
    out.widthOverrides = {};
    for (const kv of w.split(',')) {
      const i = kv.lastIndexOf(':');
      const id = i > 0 ? decode(kv.slice(0, i)) : '';
      const rawWidth = kv.slice(i + 1).trim();
      const v = rawWidth === '' ? NaN : Number(rawWidth);
      if (!/^[A-Za-z0-9_-]+$/.test(id) || !Number.isFinite(v) || ['__proto__','constructor','prototype'].includes(id)) {
        more.push(`Road width ${id || '(missing road identifier)'} in this link was unusable; ${Object.hasOwn(out.widthOverrides,id) ? `retaining the earlier ${out.widthOverrides[id]} m width` : 'the mapped road width applies'}.`);
        continue;
      }
      const width = Math.min(80, Math.max(2, v));
      if (Object.hasOwn(out.widthOverrides,id)) more.push(`Road width ${id} is repeated in this link; using the last valid width, ${width} m.`);
      out.widthOverrides[id] = width;
      if (width !== v) more.push(`Road width ${id} in this link was out of range (${v} m); using ${width} m.`);
    }
  }
  const off = params.get('off');
  if (off) {
    out.disabledRules = off.split(',').filter(Boolean).map(decode).filter(id => {
      if (Object.hasOwn(RULES, id)) return true;
      more.push(`Unknown rule ${id} in this link ignored; known rules stay enabled unless explicitly switched off.`);
      return false;
    });
  }
  const bonus = params.get('b');
  if (bonus !== null) {
    const b = bonus.trim() === '' ? NaN : Number(bonus);
    if (Number.isFinite(b) && b >= 0 && b <= 20) out.farBonusPct = b;
    else {
      out.farBonusPct = Number.isFinite(b) ? Math.min(20, Math.max(0, b)) : 0;
      more.push(`The FAR bonus in this link was unusable or out of range; using ${out.farBonusPct}%.`);
    }
  }
  const d = params.get('d');
  if (d === 'A' || d === 'B' || d === 'C') out.design = d as DesignId;
  else if (d !== null) more.push(`Unknown scheme "${d}" in this link; starting with scheme A.`);
  const r = params.get('r');
  if (r === 'lowrise' || r === 'highrise') out.regime = r as Regime;
  else if (r !== null) more.push(`Unknown envelope regime "${r}" in this link; using low-rise.`);
  const scheme = params.get('scheme');
  if (scheme !== null) {
    if (scheme === 'hidden' && params.getAll('scheme').length === 1) out.showMassing = false;
    else more.push('The scheme visibility in this link was not used; the scheme is shown.');
  }
  const sun = params.get('sun');
  if (sun !== null) {
    const match = /^(\d{4}-\d{2}-\d{2}):(\d{1,4})$/.exec(sun);
    const minutes = Number(match?.[2]);
    if (match && validDateISO(match[1]) && minutes >= TIME_MIN && minutes <= TIME_MAX && params.getAll('sun').length === 1 && out.plot)
      out.sun = { dateISO: match[1], minutes };
    else more.push('The sun date or time in this link was not used; the sun study starts closed.');
  }
  if (more.length) problem = [problem, ...more].filter(Boolean).join(' ');
  return { saved: out, problem };
}

/** A shared link is a complete study, not a patch over the current one. */
export function restoreHash(hash: string): { saved: Required<HashState>; problem: string | null } {
  const { saved, problem } = readHash(hash);
  return {
    saved: {
      plot: null, buildingType: 'condo', widthOverrides: {}, frontageOverride: {},
      disabledRules: [], farBonusPct: 0, design: 'A', regime: 'lowrise', unitMix: null, showMassing: true, sun: null,
      ...saved,
    },
    problem,
  };
}
