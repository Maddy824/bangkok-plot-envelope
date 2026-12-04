// URL hash <-> app state, so a reload or a shared link restores the same study.
// Format: #p=lon,lat;lon,lat;...&t=condo&w=roadId:12.0,...&off=R14,R21&b=10&d=A&r=lowrise
import type { BuildingType, LngLat } from '../engine';
import type { AppState, DesignId, Regime } from '../store';

type Saved = Partial<Pick<AppState, 'plot' | 'buildingType' | 'widthOverrides' | 'disabledRules' | 'farBonusPct' | 'regime' | 'design'>>;

export function encodeHash(s: AppState): string {
  const parts: string[] = [];
  if (s.plot && s.plot.length >= 3) parts.push('p=' + s.plot.map(([x, y]) => `${x.toFixed(7)},${y.toFixed(7)}`).join(';'));
  parts.push('t=' + s.buildingType);
  const w = Object.entries(s.widthOverrides);
  if (w.length) parts.push('w=' + w.map(([k, v]) => `${encodeURIComponent(k)}:${v}`).join(','));
  if (s.disabledRules.length) parts.push('off=' + s.disabledRules.map(encodeURIComponent).join(','));
  if (s.farBonusPct) parts.push('b=' + s.farBonusPct);
  if (s.design !== 'A') parts.push('d=' + s.design);
  if (s.regime !== 'lowrise') parts.push('r=' + s.regime);
  return '#' + parts.join('&');
}

export function decodeHash(hash: string): Saved {
  const out: Saved = {};
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const p = params.get('p');
  if (p) {
    const pts = p
      .split(';')
      .map((s) => s.split(',').map(Number) as LngLat)
      .filter((q) => q.length === 2 && q.every(Number.isFinite) && Math.abs(q[0]) <= 180 && Math.abs(q[1]) <= 90);
    if (pts.length >= 3) out.plot = pts;
  }
  const t = params.get('t');
  if (t === 'condo' || t === 'office') out.buildingType = t as BuildingType;
  const w = params.get('w');
  if (w) {
    out.widthOverrides = {};
    for (const kv of w.split(',')) {
      const i = kv.lastIndexOf(':');
      const v = Number(kv.slice(i + 1));
      if (i > 0 && Number.isFinite(v)) out.widthOverrides[decodeURIComponent(kv.slice(0, i))] = Math.min(80, Math.max(2, v));
    }
  }
  const off = params.get('off');
  if (off) out.disabledRules = off.split(',').filter(Boolean).map(decodeURIComponent);
  const b = Number(params.get('b'));
  if (Number.isFinite(b) && b > 0) out.farBonusPct = Math.min(20, b);
  const d = params.get('d');
  if (d === 'A' || d === 'B') out.design = d as DesignId;
  const r = params.get('r');
  if (r === 'lowrise' || r === 'highrise') out.regime = r as Regime;
  return out;
}
