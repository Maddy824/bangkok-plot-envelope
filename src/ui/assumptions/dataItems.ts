// Assumptions that sit in the site data rather than the engine (it never sees neighbour heights, the map's
// age or the zone polygon's attributes), in the same shape as SiteResult.assumptions.
import type { AssumptionItem } from '../../engine/types';

export interface DataStats {
  retrieved?: string;
  bySrc?: Record<string, number>;
}

export interface NearCount {
  total: number;
  estimated: number;
  radiusM: number;
}

const nf = (x: number) => x.toLocaleString('en-US');
const pct = (a: number, b: number) => `${Math.round((100 * a) / Math.max(1, b))} %`;

function dateText(iso: string | undefined): string | null {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const d = new Date(iso + 'T00:00:00Z');
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

export function dataAssumptions(c: { stats: DataStats | null; near: NearCount | null; zoneCode: string | null }): AssumptionItem[] {
  const src = c.stats?.bySrc;
  const all = src ? Object.values(src).reduce((a, b) => a + b, 0) : 0;
  const est = src?.estimate ?? 0;
  const overall = all ? `${pct(est, all)} of ${nf(all)} mapped buildings in the study area have an estimated height` : 'Most mapped buildings have an estimated height';
  const near = c.near && c.near.total ? `; within ${c.near.radiusM} m of this plot, ${c.near.estimated} of ${c.near.total}` : '';
  const when = dateText(c.stats?.retrieved);
  return [
    {
      id: 'neighbour-heights',
      label: 'Neighbour building heights',
      value: `${overall}${near}. ${src ? `${nf(src['osm-height'] ?? 0)} have a mapped height and ${nf(src['osm-levels'] ?? 0)} a storey count (× 3.2 m).` : ''} Estimated ones are drawn paler on the map.`.replace(/\s+/g, ' ').trim(),
      basis: 'OpenStreetMap height, else building:levels × 3.2 m, else estimated from footprint size (DATA.md; public/data/stats.json)',
      ifWrong: 'No rule in this tool reads neighbour heights, so floor area and checks do not change. The 3D context, views and any shadow reading on or from neighbours can be off by several floors.',
      ruleIds: [],
      severity: 'low',
    },
    {
      id: 'map-vintage',
      label: 'Map data vintage',
      value: `Buildings, roads, stations and waterways from OpenStreetMap${when ? `, retrieved ${when}` : ''}; the basemap tiles (OpenFreeMap) update on their own schedule.`,
      basis: 'OpenStreetMap via Overpass (DATA.md); OpenFreeMap basemap, OpenMapTiles schema',
      ifWrong: 'A soi opened, widened or renamed since then is missing or wrong: a missing road is not found as a frontage, which changes the road setback, the height plane and whether a tower is allowed (R14, R17, R24). A new station changes station-distance gates.',
      ruleIds: ['R14', 'R17', 'R24'],
      severity: 'low',
    },
    {
      id: 'zone-polygons',
      label: 'Zone boundary from the BMA GIS',
      value: `${c.zoneCode ? `Zone ${c.zoneCode}` : 'The zone'} is taken from the BMA GIS polygon of the 2013 plan; only its code is read.`,
      basis: 'BMA City Planning GIS (BMAGI_Planing/MapServer/1). Its LUP_FAR and LUP_OSR fields are wrong for some polygons, so FAR and OSR come from R3 and R5 instead.',
      ifWrong: 'The GIS is not the legal map: boundaries are approximate along roads and canals. A plot near a zone line may be in a different zone, with another FAR, open-space ratio and use list; check the official plan sheet.',
      ruleIds: ['R1', 'R3', 'R5'],
      severity: 'medium',
    },
  ];
}

const RANK = { high: 0, medium: 1, low: 2 } as const;

/** High first, stable within a level. */
export const bySeverity = (items: AssumptionItem[]) => items.map((it, i) => [it, i] as const).sort((a, b) => RANK[a[0].severity] - RANK[b[0].severity] || a[1] - b[1]).map(([it]) => it);

/** Splits text around rule ids that exist in `known`, so the UI can link them to their rule row. */
export function linkRuleIds(text: string, known: Set<string>): (string | { rule: string })[] {
  const out: (string | { rule: string })[] = [];
  let last = 0;
  for (const m of text.matchAll(/\bR\d+[a-z]?\b/g)) {
    if (!known.has(m[0])) continue;
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push({ rule: m[0] });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
