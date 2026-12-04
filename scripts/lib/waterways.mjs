// Waterways and water areas from OSM, for the MR55 ข้อ 42 waterway setback (see docs/DATA.md).
import { ringAreaM2, pointInRing, bboxOf, bboxIntersects, normaliseRing, dedupe, roundCoord, joinRings } from './geo.mjs';

export const LINE_KINDS = ['river', 'canal', 'stream', 'drain', 'ditch'];
/** Assumed widths (m) when OSM has no usable `width` tag. Not measurements. */
export const DEFAULT_WIDTH = { river: 50, canal: 10, stream: 5, drain: 3, ditch: 2 };
const AREA_WATER = ['river', 'canal', 'pond', 'lake', 'reservoir'];
const MIN_AREA_M2 = 50;

export function waterwayQuery([w, s, e, n]) {
  const b = `${s},${w},${n},${e}`;
  const wt = `^(${AREA_WATER.join('|')})$`;
  return `[out:json][timeout:180];
(
  way["waterway"~"^(${LINE_KINDS.join('|')})$"](${b});
  way["natural"="water"](${b});
  relation["natural"="water"](${b});
  way["waterway"="riverbank"](${b});
  relation["waterway"="riverbank"](${b});
  way["water"~"${wt}"](${b});
  relation["water"~"${wt}"](${b});
);
out body;
>;
out skel qt;`;
}

/** Width in metres from an OSM `width` tag ("12", "12 m", "12,5"); null for feet, ranges or junk. */
export function parseWidth(v) {
  if (v == null) return null;
  const s = String(v).trim().toLowerCase().replace(',', '.');
  if (/ft|'|"|feet/.test(s)) return null;
  const m = s.match(/^(\d+(?:\.\d+)?)\s*(m|metres?|meters?)?$/);
  if (!m) return null;
  const x = parseFloat(m[1]);
  return Number.isFinite(x) && x > 0 ? x : null;
}

const isPool = (t) => t.leisure === 'swimming_pool' || t.water === 'swimming_pool' || t.water === 'pool' || t.swimming_pool != null;
const isFountain = (t) => t.amenity === 'fountain' || t.water === 'fountain' || t.water === 'reflecting_pool';
const isAreaWater = (t) =>
  t && (t.natural === 'water' || t.waterway === 'riverbank' || AREA_WATER.includes(t.water));
const nameOf = (t) => t.name || t['name:th'] || t['name:en'] || '';

/**
 * @param osm  { nodes: Map, ways: Map, rels: Map } (Overpass-style elements)
 * @param ctx  { proj, bbox: [w,s,e,n] }
 * @returns { features, stats }
 */
export function buildWaterways(osm, { proj, bbox }) {
  const { nodes, ways, rels } = osm;
  const coordsOf = (ids) => {
    const out = [];
    for (const id of ids) {
      const n = nodes.get(id);
      if (!n) return null;
      out.push([n.lon, n.lat]);
    }
    return out;
  };
  const st = {
    lines: 0, polygons: 0, byKind: {}, osmWidth: 0, defaultWidth: 0, unparsedWidth: 0, covered: 0,
    skippedIncomplete: 0, skippedSmall: 0, skippedPools: 0, skippedFountains: 0, named: {},
  };
  const features = [];

  // ---- lines
  for (const w of ways.values()) {
    const t = w.tags || {};
    if (!LINE_KINDS.includes(t.waterway)) continue;
    const c = coordsOf(w.nodes);
    if (!c) { st.skippedIncomplete++; continue; }
    const line = dedupe(c.map(roundCoord));
    if (line.length < 2 || !bboxIntersects(bboxOf(line), bbox)) continue;
    const kind = t.waterway;
    const ow = parseWidth(t.width);
    if (ow == null && t.width != null) st.unparsedWidth++;
    const width = ow ?? DEFAULT_WIDTH[kind];
    const wsrc = ow != null ? 'osm' : 'default';
    const layer = parseInt(t.layer, 10);
    const covered = t.tunnel === 'culvert' || t.tunnel === 'yes' || t.covered === 'yes' || (Number.isFinite(layer) && layer < 0);
    const name = nameOf(t);
    features.push({
      type: 'Feature',
      properties: { id: `osm-${w.id}`, name, kind, width: Math.round(width * 100) / 100, wsrc, covered },
      geometry: { type: 'LineString', coordinates: line },
    });
    st.lines++;
    st.byKind[kind] = (st.byKind[kind] || 0) + 1;
    if (wsrc === 'osm') st.osmWidth++; else st.defaultWidth++;
    if (covered) st.covered++;
    if (name) {
      const k = `${name}${t['name:en'] && t['name:en'] !== name ? ' (' + t['name:en'] + ')' : ''}`;
      const e = (st.named[k] ||= { kind, ways: 0, widths: {}, covered: 0 });
      e.ways++;
      e.widths[`${width} ${wsrc}`] = (e.widths[`${width} ${wsrc}`] || 0) + 1;
      if (covered) e.covered++;
    }
  }

  // ---- polygons
  const polys = []; // { id, rings: [outer, ...holes] lon/lat, tags }
  const usedAsOuter = new Set();
  for (const r of rels.values()) {
    const t = r.tags || {};
    if (t.type !== 'multipolygon' || !isAreaWater(t)) continue;
    const memberWays = (role) => r.members.filter((m) => m.type === 'way' && (m.role || 'outer') === role).map((m) => ways.get(m.ref)?.nodes);
    const outersIds = memberWays('outer');
    if (outersIds.some((x) => !x)) { st.skippedIncomplete++; continue; }
    const outers = joinRings(outersIds).map(coordsOf);
    const inners = joinRings(memberWays('inner').filter(Boolean)).map(coordsOf).filter(Boolean);
    if (!outers.length || outers.some((o) => !o)) { st.skippedIncomplete++; continue; }
    for (const m of r.members) if (m.type === 'way' && (m.role || 'outer') === 'outer') usedAsOuter.add(m.ref);
    outers.forEach((o, i) => polys.push({ id: `osm-r${r.id}${outers.length > 1 ? '-' + i : ''}`, rings: [o, ...inners.filter((h) => pointInRing(h[0], o))], tags: t }));
  }
  for (const w of ways.values()) {
    const t = w.tags || {};
    if (!isAreaWater(t) || LINE_KINDS.includes(t.waterway)) continue;
    if (usedAsOuter.has(w.id)) continue; // relation already covers it
    if (w.nodes[0] !== w.nodes[w.nodes.length - 1]) continue; // unclosed: not an area
    const c = coordsOf(w.nodes);
    if (!c) { st.skippedIncomplete++; continue; }
    polys.push({ id: `osm-${w.id}`, rings: [c], tags: t });
  }
  for (const p of polys) {
    if (isPool(p.tags)) { st.skippedPools++; continue; }
    if (isFountain(p.tags)) { st.skippedFountains++; continue; }
    const outer = normaliseRing(p.rings[0], true);
    if (!outer || !bboxIntersects(bboxOf(outer), bbox)) continue;
    const holes = p.rings.slice(1).map((h) => normaliseRing(h, false)).filter(Boolean);
    let area = Math.abs(ringAreaM2(outer, proj));
    for (const h of holes) area -= Math.abs(ringAreaM2(h, proj));
    if (area < MIN_AREA_M2) { st.skippedSmall++; continue; }
    features.push({
      type: 'Feature',
      properties: { id: p.id, name: nameOf(p.tags), kind: 'water', width: 0, wsrc: 'osm', covered: false },
      geometry: { type: 'Polygon', coordinates: [outer, ...holes] },
    });
    st.polygons++;
    st.byKind.water = (st.byKind.water || 0) + 1;
    if (nameOf(p.tags)) {
      const e = (st.named[nameOf(p.tags)] ||= { kind: 'water', ways: 0, widths: {}, covered: 0 });
      e.ways++;
      e.areaM2 = Math.round((e.areaM2 || 0) + area);
    }
  }
  st.count = features.length;
  return { features, stats: st };
}
