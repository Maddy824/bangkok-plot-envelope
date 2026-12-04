// URL hash <-> app state, so a reload or a shared link restores the same study.
// Format: #p=lon,lat;lon,lat;...&t=condo&w=roadId:12.0,...&off=R14,R21&b=10&d=A&r=lowrise&u=studio:28:30,1-bed:35:55
// (u = unit mix, label:size m²:share %, labels percent-encoded; absent = the engine's default mix)
import type { BuildingType, LngLat, UnitMixEntry } from '../engine/types';
import { BUILDING_TYPES } from '../engine/rules';
import type { AppState, DesignId, Regime } from '../store';
import { checkLabel, checkShare, checkSize, MAX_ROWS } from './assumptions/unitMix';

type HashState = Pick<AppState, 'plot' | 'buildingType' | 'widthOverrides' | 'disabledRules' | 'farBonusPct' | 'regime' | 'design' | 'unitMix'>;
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
    const label = checkLabel(decode(f[0]));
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

export function encodeHash(s: HashState): string {
  const parts: string[] = [];
  // Number-to-string preserves the exact binary coordinates on parse; fixed decimal
  // rounding can move a boundary across the engine's millimetre tolerance.
  if (s.plot && s.plot.length >= 3) parts.push('p=' + s.plot.map(([x, y]) => `${x},${y}`).join(';'));
  parts.push('t=' + s.buildingType);
  const w = Object.entries(s.widthOverrides);
  if (w.length) parts.push('w=' + w.map(([k, v]) => `${encodeURIComponent(k)}:${v}`).join(','));
  if (s.disabledRules.length) parts.push('off=' + s.disabledRules.map(encodeURIComponent).join(','));
  if (s.farBonusPct) parts.push('b=' + s.farBonusPct);
  if (s.design !== 'A') parts.push('d=' + s.design);
  if (s.regime !== 'lowrise') parts.push('r=' + s.regime);
  if (s.unitMix) parts.push('u=' + encodeUnitMix(s.unitMix));
  return '#' + parts.join('&');
}

/** Max corners accepted from a link (the engine refuses more; this stops a huge hash before any work). */
export const MAX_HASH_CORNERS = 200;
const KNOWN = ['p', 't', 'w', 'off', 'b', 'd', 'r', 'u'];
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
  const t = params.get('t');
  if (t != null) {
    if (isBuildingType(t)) out.buildingType = t as BuildingType;
    else more.push(`This link asks for a building type "${t}" that this tool does not know, so a condominium is shown.`);
  }
  // u= is read from the raw hash: URLSearchParams would decode the labels' escaped "," and ":" before the split.
  const u = /(?:^|&)u=([^&]*)/.exec(raw);
  if (u) {
    const r = decodeUnitMix(u[1]);
    if ('mix' in r) out.unitMix = r.mix;
    else more.push(r.problem);
  }
  const w = params.get('w');
  if (w) {
    out.widthOverrides = {};
    for (const kv of w.split(',')) {
      const i = kv.lastIndexOf(':');
      const v = Number(kv.slice(i + 1));
      if (i > 0 && Number.isFinite(v)) out.widthOverrides[decode(kv.slice(0, i))] = Math.min(80, Math.max(2, v));
    }
  }
  const off = params.get('off');
  if (off) out.disabledRules = off.split(',').filter(Boolean).map(decode);
  const b = Number(params.get('b'));
  if (Number.isFinite(b) && b > 0) out.farBonusPct = Math.min(20, b);
  const d = params.get('d');
  if (d === 'A' || d === 'B' || d === 'C') out.design = d as DesignId;
  const r = params.get('r');
  if (r === 'lowrise' || r === 'highrise') out.regime = r as Regime;
  if (more.length) problem = [problem, ...more].filter(Boolean).join(' ');
  return { saved: out, problem };
}
