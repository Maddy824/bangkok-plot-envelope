#!/usr/bin/env node
// Prefetch static site data for the browser tool (see docs/DATA.md).
//
//   node scripts/prefetch.mjs
//
// Env:
//   PREFETCH_CACHE   directory for raw response cache (default: <os tmp>/bangkok-plot-envelope-prefetch).
//                    Must be outside the repo. Delete it to force a refetch.
//   OVERPASS_TRIES   tries per Overpass endpoint (default 5). Set 0 to skip Overpass and use the OSM API.
//
// Outputs (public/data/): buildings.geojson, roads.geojson, zones.geojson, stations.geojson,
// waterways.geojson, ATTRIBUTION.md, and stats.json (counts and match statistics, used for docs/DATA.md).
//
// No dependencies: Node >= 22 (global fetch), node:zlib, node:fs.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  makeProjector, round6, roundCoord, ringAreaM2, pointInRing, bboxOf, bboxIntersects,
  normaliseRing, dedupe, distToSegment, axisAngleDiffDeg, samplePolyline, SegmentGrid, joinRings,
} from './lib/geo.mjs';
import { waterwayQuery, buildWaterways, DEFAULT_WIDTH as WATER_DEFAULT_WIDTH } from './lib/waterways.mjs';

// ---------------------------------------------------------------- config
const BBOX = { s: 13.715, w: 100.55, n: 13.75, e: 100.6 };
const BBOX_ARR = [BBOX.w, BBOX.s, BBOX.e, BBOX.n];
const UA = 'bangkok-plot-envelope-prefetch/0.1';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'public', 'data');
const CACHE = process.env.PREFETCH_CACHE || path.join(os.tmpdir(), 'bangkok-plot-envelope-prefetch');
const OVERPASS_TRIES = Number(process.env.OVERPASS_TRIES ?? 5);
const OVERPASS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];
const OSM_API = 'https://api.openstreetmap.org/api/0.6/map.json';
const BMA_ROAD = 'https://cpudgiapp.bangkok.go.th/arcgis/rest/services/ROAD/ROAD_BMA/MapServer';
const BMA_ZONES = 'https://cpudgiapp.bangkok.go.th/arcgis/rest/services/GI_Platform/BMAGI_Planing/MapServer/1/query';

const LEVEL_H = 3.2;
const DEBUG = !!process.env.PREFETCH_DEBUG; // writes <cache>/debug-roads.json
const SHED_MIN_M2 = Number(process.env.SHED_MIN_M2 ?? 0); // raise (e.g. 15) if buildings get too big
const MATCH = { stepM: 10, maxDistM: 12, maxAngleDeg: 25, minShare: 0.6, looseDistM: 25, looseMinShare: 0.3 };

const CAR_CLASSES = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street', 'service'];
const CLASS_WIDTH = { motorway: 40, trunk: 40, primary: 30, secondary: 20, tertiary: 12, unclassified: 8, residential: 8, living_street: 4, service: 4 };

if (path.resolve(CACHE).startsWith(ROOT + path.sep)) throw new Error('PREFETCH_CACHE must be outside the repo');
fs.mkdirSync(CACHE, { recursive: true });
fs.mkdirSync(OUT, { recursive: true });

const proj = makeProjector((BBOX.w + BBOX.e) / 2, (BBOX.s + BBOX.n) / 2);
const log = (...a) => console.log('[prefetch]', ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- cached HTTP
function cachePath(key) {
  return path.join(CACHE, crypto.createHash('sha1').update(key).digest('hex').slice(0, 16) + '.json.gz');
}
function cacheGet(key) {
  const p = cachePath(key);
  return fs.existsSync(p) ? JSON.parse(zlib.gunzipSync(fs.readFileSync(p)).toString('utf8')) : null;
}
function cachePut(key, obj) {
  fs.writeFileSync(cachePath(key), zlib.gzipSync(JSON.stringify(obj)));
}

async function httpJson(url, opts = {}) {
  const res = await fetch(url, {
    ...opts,
    headers: { 'User-Agent': UA, Accept: 'application/json', ...(opts.headers || {}) },
    signal: AbortSignal.timeout(opts.timeoutMs ?? 240_000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 160).replace(/\s+/g, ' ')}`);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`non-JSON response: ${text.slice(0, 200).replace(/\s+/g, ' ')}`);
  }
}

async function cachedJson(key, fn) {
  const hit = cacheGet(key);
  if (hit) return hit;
  const v = await fn();
  cachePut(key, v);
  return v;
}

// ---------------------------------------------------------------- OSM fetch
const HW_RE = `^(${CAR_CLASSES.join('|')})(_link)?$`;
function overpassQuery([w, s, e, n]) {
  const b = `${s},${w},${n},${e}`;
  return `[out:json][timeout:180];
(
  way["building"](${b});
  relation["building"]["type"="multipolygon"](${b});
  way["building:part"](${b});
  relation["building:part"]["type"="multipolygon"](${b});
  way["highway"~"${HW_RE}"](${b});
  nwr["railway"~"^(station|platform|halt)$"](${b});
  nwr["public_transport"~"^(station|platform)$"](${b});
);
out body;
>;
out skel qt;`;
}

async function overpassFetch(bbox, queryFn = overpassQuery) {
  const q = queryFn(bbox);
  const key = 'overpass:' + q;
  const hit = cacheGet(key);
  if (hit) return hit;
  for (const ep of OVERPASS) {
    for (let t = 0; t < OVERPASS_TRIES; t++) {
      try {
        const j = await httpJson(ep, {
          method: 'POST',
          body: new URLSearchParams({ data: q }),
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        });
        if (!Array.isArray(j.elements) || (j.remark && /error/i.test(j.remark))) throw new Error('bad payload: ' + (j.remark || ''));
        cachePut(key, j);
        log(`overpass ok via ${ep}: ${j.elements.length} elements`);
        return j;
      } catch (err) {
        const wait = Math.min(60_000, 10_000 * 2 ** t);
        log(`overpass ${ep} try ${t + 1}/${OVERPASS_TRIES} failed (${err.message}); ${t + 1 < OVERPASS_TRIES ? `waiting ${wait / 1000}s` : 'giving up'}`);
        if (t + 1 < OVERPASS_TRIES) await sleep(wait);
      }
    }
  }
  return null;
}

/** Fallback: OSM editing API /map calls, tiled 4x4, splitting further on node-limit errors. */
async function osmApiFetch([w, s, e, n], depth = 0) {
  const key = `osmapi:${w},${s},${e},${n}`;
  const hit = cacheGet(key);
  if (hit) return hit.elements;
  const url = `${OSM_API}?bbox=${w},${s},${e},${n}`;
  for (let t = 0; t < 4; t++) {
    try {
      const j = await httpJson(url, { timeoutMs: 180_000 });
      cachePut(key, { elements: j.elements });
      log(`osm api tile ${key}: ${j.elements.length} elements`);
      return j.elements;
    } catch (err) {
      if (/HTTP 400/.test(err.message) && depth < 3) {
        const mx = (w + e) / 2, my = (s + n) / 2;
        const parts = [];
        for (const bb of [[w, s, mx, my], [mx, s, e, my], [w, my, mx, n], [mx, my, e, n]]) parts.push(...(await osmApiFetch(bb, depth + 1)));
        return parts;
      }
      log(`osm api ${key} try ${t + 1} failed: ${err.message}`);
      await sleep(5_000 * (t + 1));
    }
  }
  throw new Error('OSM API fetch failed for ' + key);
}

function tiles([w, s, e, n], k) {
  const out = [];
  for (let i = 0; i < k; i++)
    for (let j = 0; j < k; j++)
      out.push([w + ((e - w) * i) / k, s + ((n - s) * j) / k, w + ((e - w) * (i + 1)) / k, s + ((n - s) * (j + 1)) / k].map(round6));
  return out;
}

async function fetchOsm() {
  let elements = null;
  let source = null;
  if (OVERPASS_TRIES > 0) {
    const whole = await overpassFetch(BBOX_ARR);
    if (whole) {
      elements = whole.elements;
      source = 'overpass';
    } else {
      log('whole-bbox Overpass failed; trying 4 tiles');
      const parts = [];
      for (const tb of tiles(BBOX_ARR, 2)) {
        const r = await overpassFetch(tb);
        if (!r) { parts.length = 0; break; }
        parts.push(...r.elements);
      }
      if (parts.length) { elements = parts; source = 'overpass (4 tiles)'; }
    }
  }
  if (!elements) {
    log('Overpass unavailable; falling back to the OSM API /map endpoint (4x4 tiles)');
    elements = [];
    for (const tb of tiles(BBOX_ARR, 4)) elements.push(...(await osmApiFetch(tb)));
    source = 'osm-api-0.6-map';
  }
  const osm = indexElements(elements);
  log(`OSM (${source}): ${osm.nodes.size} nodes, ${osm.ways.size} ways, ${osm.rels.size} relations`);
  return { ...osm, source };
}

/** Waterways: one Overpass query (same endpoints/retries), then 4 tiles, then the OSM API /map tiles. */
async function fetchWaterwaysOsm() {
  let elements = null;
  let source = null;
  if (OVERPASS_TRIES > 0) {
    const whole = await overpassFetch(BBOX_ARR, waterwayQuery);
    if (whole) { elements = whole.elements; source = 'overpass'; }
    else {
      log('waterways: whole-bbox Overpass failed; trying 4 tiles');
      const parts = [];
      for (const tb of tiles(BBOX_ARR, 2)) {
        const r = await overpassFetch(tb, waterwayQuery);
        if (!r) { parts.length = 0; break; }
        parts.push(...r.elements);
      }
      if (parts.length) { elements = parts; source = 'overpass (4 tiles)'; }
    }
  }
  if (!elements) {
    log('waterways: Overpass unavailable; using OSM API /map tiles (4x4)');
    elements = [];
    for (const tb of tiles(BBOX_ARR, 4)) elements.push(...(await osmApiFetch(tb)));
    source = 'osm-api-0.6-map';
  }
  const osm = indexElements(elements);
  log(`waterways OSM (${source}): ${osm.nodes.size} nodes, ${osm.ways.size} ways, ${osm.rels.size} relations`);
  return { ...osm, source };
}

function indexElements(elements) {
  const nodes = new Map(), ways = new Map(), rels = new Map();
  for (const el of elements) {
    if (el.type === 'node') {
      const prev = nodes.get(el.id);
      if (!prev || (!prev.tags && el.tags)) nodes.set(el.id, el);
    } else if (el.type === 'way') {
      const prev = ways.get(el.id);
      if (!prev || (!prev.tags && el.tags)) ways.set(el.id, el);
    } else if (el.type === 'relation') {
      const prev = rels.get(el.id);
      if (!prev || (!prev.tags && el.tags)) rels.set(el.id, el);
    }
  }
  return { nodes, ways, rels };
}

// ---------------------------------------------------------------- buildings
function parseMetres(v) {
  if (v == null) return null;
  const s = String(v).trim().toLowerCase().replace(',', '.');
  if (/ft|'|"|feet/.test(s)) return null;
  const m = s.match(/^(-?\d+(?:\.\d+)?)\s*(m|metres?|meters?)?$/);
  if (!m) return null;
  const x = parseFloat(m[1]);
  return Number.isFinite(x) && x >= 0 ? x : null;
}
function parseNum(v) {
  if (v == null) return null;
  const x = parseFloat(String(v).replace(',', '.'));
  return Number.isFinite(x) && x >= 0 ? x : null;
}

function heightOf(tags, areaM2) {
  const h = parseMetres(tags.height);
  if (h != null && h > 0) return { h, src: 'osm-height' };
  const lv = parseNum(tags['building:levels']);
  if (lv != null && lv > 0) return { h: lv * LEVEL_H + (lv >= 20 ? 1 : 0), src: 'osm-levels' };
  return { h: areaM2 < 100 ? 6.5 : areaM2 <= 500 ? 13 : 26, src: 'estimate' };
}
function minHeightOf(tags) {
  const m = parseMetres(tags.min_height);
  if (m != null) return m;
  const ml = parseNum(tags['building:min_level']);
  return ml != null ? ml * LEVEL_H : 0;
}
const isBuildingTags = (t) =>
  t && ((t.building && t.building !== 'no') || (t['building:part'] && t['building:part'] !== 'no'));

function buildBuildings(osm, stats) {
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
  const raw = []; // {rings:[outer, ...holes] lonlat, tags, isPart}
  const usedAsOuter = new Set();
  const st = (stats.buildings = { skippedIncomplete: 0, skippedTooFewCoords: 0, droppedOutlineWithParts: 0, droppedSheds: 0, fixedMinGeH: 0 });

  for (const r of rels.values()) {
    if (r.tags?.type !== 'multipolygon' || !isBuildingTags(r.tags)) continue;
    const memberWays = (role) => r.members.filter((m) => m.type === 'way' && (m.role || 'outer') === role).map((m) => ways.get(m.ref)?.nodes);
    const outersIds = memberWays('outer');
    if (outersIds.some((x) => !x)) { st.skippedIncomplete++; continue; }
    const innersIds = memberWays('inner').filter(Boolean);
    const outers = joinRings(outersIds).map(coordsOf);
    const inners = joinRings(innersIds).map(coordsOf).filter(Boolean);
    if (!outers.length || outers.some((o) => !o)) { st.skippedIncomplete++; continue; }
    for (const m of r.members) if (m.type === 'way' && (m.role || 'outer') === 'outer') usedAsOuter.add(m.ref);
    for (const o of outers) {
      const holes = inners.filter((h) => pointInRing(h[0], o));
      raw.push({ rings: [o, ...holes], tags: r.tags, isPart: !r.tags.building || r.tags.building === 'no' });
    }
  }
  for (const w of ways.values()) {
    if (!isBuildingTags(w.tags)) continue;
    if (usedAsOuter.has(w.id) && !w.tags['building:part']) continue; // relation already covers it
    const c = coordsOf(w.nodes);
    if (!c) { st.skippedIncomplete++; continue; }
    if (w.nodes[0] !== w.nodes[w.nodes.length - 1]) { st.skippedIncomplete++; continue; }
    raw.push({ rings: [c], tags: w.tags, isPart: !w.tags.building || w.tags.building === 'no' });
  }

  // Simple 3D Buildings: an outline that contains building:part features is replaced by its parts.
  const partGrid = new Map();
  const cell = 0.001;
  const gk = (x, y) => `${Math.floor(x / cell)}:${Math.floor(y / cell)}`;
  const centroid = (ring) => {
    let x = 0, y = 0;
    const n = ring.length - 1 || 1;
    for (let i = 0; i < n; i++) { x += ring[i][0]; y += ring[i][1]; }
    return [x / n, y / n];
  };
  for (const b of raw) {
    if (!b.isPart) continue;
    const c = centroid(b.rings[0]);
    const k = gk(c[0], c[1]);
    if (!partGrid.has(k)) partGrid.set(k, []);
    partGrid.get(k).push(c);
  }

  const features = [];
  for (const b of raw) {
    const outerRaw = b.rings[0];
    if (outerRaw.length < 4) { st.skippedTooFewCoords++; continue; }
    if (!bboxIntersects(bboxOf(outerRaw), BBOX_ARR)) continue;
    if (!b.isPart && b.tags['building:part'] == null) {
      const [w, s, e, n] = bboxOf(outerRaw);
      let hasPart = false;
      for (let x = Math.floor(w / cell); x <= Math.floor(e / cell) && !hasPart; x++)
        for (let y = Math.floor(s / cell); y <= Math.floor(n / cell) && !hasPart; y++)
          for (const c of partGrid.get(`${x}:${y}`) || []) if (pointInRing(c, outerRaw)) { hasPart = true; break; }
      if (hasPart) { st.droppedOutlineWithParts++; continue; }
    }
    const outer = normaliseRing(outerRaw, true);
    if (!outer) { st.skippedTooFewCoords++; continue; }
    const holes = b.rings.slice(1).map((h) => normaliseRing(h, false)).filter(Boolean);
    let area = Math.abs(ringAreaM2(outer, proj));
    for (const h of holes) area -= Math.abs(ringAreaM2(h, proj));
    if (SHED_MIN_M2 > 0 && area < SHED_MIN_M2 && !b.isPart) { st.droppedSheds++; continue; }
    let { h, src } = heightOf(b.tags, area);
    const min_h = minHeightOf(b.tags);
    if (h <= min_h) { h = min_h + LEVEL_H; st.fixedMinGeH++; }
    features.push({
      type: 'Feature',
      properties: { h: Math.round(h * 10) / 10, min_h: Math.round(min_h * 10) / 10, src },
      geometry: { type: 'Polygon', coordinates: [outer, ...holes] },
    });
  }
  return features;
}

// ---------------------------------------------------------------- BMA roads + matching
const THAI_DIGITS = '๐๑๒๓๔๕๖๗๘๙';
const thaiToArabic = (s) => String(s ?? '').replace(/[๐-๙]/g, (d) => String(THAI_DIGITS.indexOf(d)));

/** Set of normalised name variants: main name and each parenthesised alias. */
function nameKeys(...names) {
  const keys = new Set();
  for (const raw of names) {
    if (!raw) continue;
    const s = thaiToArabic(raw).toLowerCase();
    const parts = [s.replace(/\([^)]*\)/g, ' ')];
    for (const m of s.matchAll(/\(([^)]*)\)/g)) parts.push(m[1]);
    for (let p of parts) {
      p = p
        .replace(/(^|\s)(ถนน|ถ\.|ซอย|ซ\.|ตรอก|ทางเชื่อม|road|rd\.?|soi|street|st\.?)\s*/g, ' ')
        .replace(/[\s.\-–,]/g, '');
      if (p.length >= 2) keys.add(p);
    }
  }
  return keys;
}
function bigrams(s) {
  const out = new Map();
  for (let i = 0; i < s.length - 1; i++) out.set(s.slice(i, i + 2), (out.get(s.slice(i, i + 2)) || 0) + 1);
  return out;
}
/** Dice similarity on character bigrams (tolerates small Thai spelling differences). */
function dice(a, b) {
  if (a.length < 2 || b.length < 2) return a === b ? 1 : 0;
  const A = bigrams(a), B = bigrams(b);
  let inter = 0;
  for (const [k, v] of A) inter += Math.min(v, B.get(k) || 0);
  return (2 * inter) / (a.length - 1 + b.length - 1);
}
const digitsOf = (s) => (s.match(/\d+/g) || []).join('/');
function namesAgree(a, b) {
  for (const x of a)
    for (const y of b) {
      if (x === y) return true;
      // numbers must agree exactly: "สุขุมวิท23" is not "สุขุมวิท21", and not "สุขุมวิท"
      if (digitsOf(x) !== digitsOf(y)) continue;
      const [short, long] = x.length < y.length ? [x, y] : [y, x];
      if (short.length >= 3 && long.startsWith(short)) return true; // "อโศก" ~ "อโศกมนตรี"
      if (dice(x, y) >= 0.75) return true; // "พิชัยรณรงค์สงคราม" ~ "พิชัยณรงค์สงคราม"
    }
  return false;
}

async function fetchBmaLayer(layer) {
  const all = [];
  for (let offset = 0; ; offset += 1000) {
    const params = new URLSearchParams({
      where: '1=1',
      geometry: BBOX_ARR.join(','),
      geometryType: 'esriGeometryEnvelope',
      inSR: '4326',
      spatialRel: 'esriSpatialRelIntersects',
      outSR: '4326',
      outFields: 'ROAD_NAME,ROAD_WIDTH,SURFACE_WIDTH',
      orderByFields: 'OBJECTID',
      resultOffset: String(offset),
      resultRecordCount: '1000',
      f: 'geojson',
    });
    const url = `${BMA_ROAD}/${layer}/query?${params}`;
    const j = await cachedJson('bma:' + url, async () => {
      for (let t = 0; ; t++) {
        try { return await httpJson(url, { timeoutMs: 120_000 }); }
        catch (e) { if (t >= 3) throw e; log(`BMA layer ${layer} retry: ${e.message}`); await sleep(5000 * (t + 1)); }
      }
    });
    const feats = j.features || [];
    all.push(...feats);
    const exceeded = j.exceededTransferLimit || j.properties?.exceededTransferLimit;
    if (feats.length < 1000 && !exceeded) break;
  }
  log(`BMA ROAD_BMA layer ${layer}: ${all.length} features`);
  return all.map((f) => ({ ...f, layer }));
}

function buildRoads(osm, bma, stats) {
  // index BMA segments
  const grid = new SegmentGrid(50);
  const bmaInfo = bma.map((f, i) => {
    const p = f.properties || {};
    const width = Number(p.ROAD_WIDTH);
    const g = f.geometry;
    const lines = !g ? [] : g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
    for (const line of lines) {
      const pts = line.map(proj.fwd);
      for (let k = 0; k < pts.length - 1; k++) grid.insert(pts[k], pts[k + 1], i);
    }
    return { i, name: p.ROAD_NAME || '', keys: nameKeys(p.ROAD_NAME), width: Number.isFinite(width) && width > 0 ? width : 0, layer: f.layer };
  });

  const st = (stats.roads = {
    osmWays: 0, matchedGeom: 0, matchedLooseByName: 0, matchedWithWidth: 0, matchedNoWidth: 0, rejectedNameConflict: 0, nameAgreeing: 0,
    byClass: {}, namedSois: { total: 0, bma: 0 },
    bmaFeatures: bma.length, bmaWithWidth: bmaInfo.filter((b) => b.width > 0).length,
  });
  const features = [];
  const debugRoads = [];
  for (const w of osm.ways.values()) {
    const t = w.tags || {};
    const m = (t.highway || '').match(new RegExp(HW_RE));
    if (!m) continue;
    if (t.highway === 'service' && (t.service === 'parking_aisle' || t.service === 'driveway')) continue;
    if (t.area === 'yes') continue;
    const coords = [];
    let ok = true;
    for (const id of w.nodes) {
      const n = osm.nodes.get(id);
      if (!n) { ok = false; break; }
      coords.push([n.lon, n.lat]);
    }
    if (!ok) continue;
    const line = dedupe(coords.map(roundCoord));
    if (line.length < 2 || !bboxIntersects(bboxOf(line), BBOX_ARR)) continue;
    st.osmWays++;
    const cls = t.highway;
    const parent = m[1];
    const name = t.name || t['name:th'] || t['name:en'] || '';
    const osmMainKeys = nameKeys(t.name, t['name:th'], t['name:en']);
    const osmKeys = nameKeys(t.name, t['name:th'], t.alt_name, t.official_name, t.old_name, t['name:en']);

    // geometric match: strict (12 m) for any candidate, loose (25 m, 30%) only when names agree
    const samples = samplePolyline(line.map(proj.fwd), MATCH.stepM);
    const hits = new Map(); // bma idx -> { strict, loose } sample counts
    for (const s of samples) {
      const seen = new Map();
      for (const seg of grid.near(s.p, MATCH.looseDistM)) {
        if (seen.get(seg.ref) === 'strict') continue;
        if (axisAngleDiffDeg(s.ang, seg.ang) > MATCH.maxAngleDeg) continue;
        const d = distToSegment(s.p, seg.a, seg.b);
        if (d <= MATCH.maxDistM) seen.set(seg.ref, 'strict');
        else if (d <= MATCH.looseDistM && !seen.has(seg.ref)) seen.set(seg.ref, 'loose');
      }
      for (const [ref, kind] of seen) {
        const h = hits.get(ref) || { strict: 0, loose: 0 };
        h.loose++;
        if (kind === 'strict') h.strict++;
        hits.set(ref, h);
      }
    }
    const cands = [];
    for (const [i, h] of hits) {
      const share = h.strict / samples.length;
      const looseShare = h.loose / samples.length;
      const b = bmaInfo[i];
      const bothNamed = osmKeys.size > 0 && b.keys.size > 0;
      const agree = bothNamed && namesAgree(osmKeys, b.keys);
      if (share < MATCH.minShare && !(agree && looseShare >= MATCH.looseMinShare)) continue;
      const mainAgree = agree && namesAgree(osmMainKeys, b.keys);
      cands.push({ b, share: Math.max(share, looseShare * 0.5), strict: share >= MATCH.minShare, agree, mainAgree, conflict: bothNamed && !agree });
    }
    let best = null;
    const agreeing = cands.some((c) => c.mainAgree) ? cands.filter((c) => c.mainAgree) : cands.filter((c) => c.agree);
    const neutral = cands.filter((c) => !c.agree && !c.conflict);
    const pool = agreeing.length ? agreeing : neutral;
    const score = (c) => c.share + (c.b.width > 0 ? 0.05 : 0);
    for (const c of pool) if (!best || score(c) > score(best)) best = c;
    if (best && !best.strict) st.matchedLooseByName++;
    if (!best && cands.length) st.rejectedNameConflict++;

    let width, wsrc;
    if (best) {
      st.matchedGeom++;
      if (best.agree) st.nameAgreeing++;
    }
    if (best && best.b.width > 0) {
      width = Math.round(best.b.width * 100) / 100;
      wsrc = 'bma';
      st.matchedWithWidth++;
    } else {
      if (best) st.matchedNoWidth++;
      width = CLASS_WIDTH[parent];
      wsrc = 'class-default';
    }
    const bc = (st.byClass[cls] ||= { n: 0, bma: 0 });
    bc.n++;
    if (wsrc === 'bma') bc.bma++;
    if (t.name && /ซอย|soi/i.test(t.name + ' ' + (t['name:en'] || ''))) {
      st.namedSois.total++;
      if (wsrc === 'bma') st.namedSois.bma++;
    }
    const props = { id: `osm-${w.id}`, name, cls, width, wsrc };
    if (t['name:en'] && t['name:en'] !== name) props.name_en = t['name:en'];
    features.push({ type: 'Feature', properties: props, geometry: { type: 'LineString', coordinates: line } });
    if (best) features[features.length - 1]._bma = best.b.name; // debug only, stripped before write
    if (DEBUG) debugRoads.push({ id: w.id, cls, name, osmKeys: [...osmKeys], chosen: best?.b.name ?? null,
      cands: [...hits].map(([i, c]) => ({ n: bmaInfo[i].name, w: bmaInfo[i].width, share: +(c.strict / samples.length).toFixed(2), loose: +(c.loose / samples.length).toFixed(2), keys: [...bmaInfo[i].keys] })) });
  }
  if (DEBUG) fs.writeFileSync(path.join(CACHE, 'debug-roads.json'), JSON.stringify({ roads: debugRoads, bma: bmaInfo.map((b) => ({ ...b, keys: [...b.keys] })) }));
  return features;
}

// ---------------------------------------------------------------- zones
function zoneColour(zone) {
  const m = zone.match(/^ย\.(\d+)/);
  if (m) {
    const k = +m[1];
    return k <= 4 ? '#ffff00' : k <= 7 ? '#ff9830' : '#b05800';
  }
  if (zone.startsWith('พ.')) return '#ff2121';
  if (zone.startsWith('ศ.')) return '#c8a070'; // conservation: light brown
  if (zone.startsWith('ส.')) return '#3b6fd4'; // government/institutional: blue
  if (zone.startsWith('อก.')) return '#c99be0'; // warehouse: light purple
  if (zone.startsWith('อ.')) return '#9b4fc0'; // industrial: purple
  if (/^ก\.[123]$/.test(zone)) return '#d8efd0'; // rural/agricultural conservation: white with green hatch
  if (zone.startsWith('ก.')) return '#5cb85c'; // agricultural: green
  return '#c8c8c8'; // ขาว, ทหาร and anything else: grey
}

async function fetchZones(stats) {
  const params = new URLSearchParams({
    where: '1=1',
    geometry: BBOX_ARR.join(','),
    geometryType: 'esriGeometryEnvelope',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    outFields: 'LUP_ZONE,LUP_SUBZON,LUP_COLOUR',
    returnGeometry: 'true',
    outSR: '4326',
    f: 'geojson',
  });
  const url = `${BMA_ZONES}?${params}`;
  const j = await cachedJson('zones:' + url, () => httpJson(url, { timeoutMs: 120_000 }));
  const features = [];
  const codes = {};
  for (const f of j.features || []) {
    const p = f.properties || {};
    const zone = thaiToArabic(p.LUP_ZONE).trim();
    const code = thaiToArabic(p.LUP_SUBZON || p.LUP_ZONE).trim();
    const colour = zoneColour(zone);
    const g = f.geometry;
    const polys = !g ? [] : g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
    for (const poly of polys) {
      const outer = normaliseRing(poly[0], true);
      if (!outer) continue;
      const holes = poly.slice(1).map((h) => normaliseRing(h, false)).filter(Boolean);
      features.push({ type: 'Feature', properties: { code, zone, colour }, geometry: { type: 'Polygon', coordinates: [outer, ...holes] } });
    }
    codes[code] = (codes[code] || 0) + 1;
  }
  stats.zones = { sourceFeatures: (j.features || []).length, polygons: features.length, codes };
  return features;
}

// ---------------------------------------------------------------- stations
const RAIL_MODES = ['train', 'subway', 'light_rail', 'monorail'];
function isRailStation(t) {
  if (!t) return null;
  const railFlag = RAIL_MODES.some((m) => t[m] === 'yes');
  if (t.railway === 'station' && ['subway', 'light_rail', 'monorail'].includes(t.station)) return 'station';
  if (t.public_transport === 'station' && railFlag) return 'station';
  if (t.railway === 'station' && railFlag) return 'station';
  if (t.railway === 'platform' && (railFlag || !t.bus)) return 'platform';
  if (t.public_transport === 'platform' && railFlag) return 'platform';
  return null;
}

function buildStations(osm, stats) {
  const features = [];
  const centroidOf = (ids) => {
    let x = 0, y = 0, n = 0;
    for (const id of ids) {
      const nd = osm.nodes.get(id);
      if (!nd) continue;
      x += nd.lon; y += nd.lat; n++;
    }
    return n ? [x / n, y / n] : null;
  };
  const add = (t, pt) => {
    const kind = isRailStation(t);
    if (!kind || !pt) return;
    if (pt[0] < BBOX.w || pt[0] > BBOX.e || pt[1] < BBOX.s || pt[1] > BBOX.n) return;
    const name = t['name:en'] || t.name || '';
    features.push({ type: 'Feature', properties: { name, kind }, geometry: { type: 'Point', coordinates: roundCoord(pt) } });
  };
  for (const n of osm.nodes.values()) if (n.tags) add(n.tags, [n.lon, n.lat]);
  for (const w of osm.ways.values()) if (w.tags) add(w.tags, centroidOf(w.nodes.slice(0, w.nodes[0] === w.nodes.at(-1) ? -1 : undefined)));
  for (const r of osm.rels.values()) {
    if (!r.tags || !isRailStation(r.tags)) continue;
    const ids = [];
    for (const m of r.members) if (m.type === 'way') ids.push(...(osm.ways.get(m.ref)?.nodes || [])); else if (m.type === 'node') ids.push(m.ref);
    add(r.tags, centroidOf(ids));
  }
  stats.stations = {
    stations: features.filter((f) => f.properties.kind === 'station').length,
    platforms: features.filter((f) => f.properties.kind === 'platform').length,
  };
  return features;
}

// ---------------------------------------------------------------- write
function writeGeojson(name, features) {
  const fc = { type: 'FeatureCollection', features };
  const text = JSON.stringify(fc);
  const p = path.join(OUT, name);
  fs.writeFileSync(p, text);
  const gz = zlib.gzipSync(text, { level: 9 }).length;
  return { file: name, features: features.length, rawBytes: Buffer.byteLength(text), gzipBytes: gz };
}

function writeAttribution(stats) {
  const md = `# Data attribution

Retrieved ${stats.retrieved} by \`scripts/prefetch.mjs\` for the bounding box
S ${BBOX.s}, W ${BBOX.w}, N ${BBOX.n}, E ${BBOX.e} (central Sukhumvit, Bangkok).
Details, schema and known weaknesses: \`docs/DATA.md\`.

## OpenStreetMap: buildings.geojson, roads.geojson (geometry, class, name), stations.geojson, waterways.geojson

© OpenStreetMap contributors. https://www.openstreetmap.org/copyright

These files are derived from OpenStreetMap and are made available under the
**Open Database License (ODbL) 1.0**: https://opendatacommons.org/licenses/odbl/1-0/
Any rights in individual contents of the database are licensed under the Database Contents License.
If you publicly use an adapted version of these files, you must also offer it under the ODbL.

OSM data was fetched via ${stats.osmSource === 'osm-api-0.6-map' ? 'the OpenStreetMap API 0.6 (/map)' : 'the Overpass API'}.
Building heights marked \`src: "estimate"\` are assumptions (by footprint area), not OSM data.
Waterway widths marked \`wsrc: "default"\` in waterways.geojson are assumptions by waterway kind, not OSM data.

## Bangkok Metropolitan Administration (BMA): road widths in roads.geojson (\`wsrc: "bma"\`), zones.geojson

© สำนักผังเมือง กรุงเทพมหานคร (City Planning and Urban Development Department, Bangkok Metropolitan Administration).

- Road right-of-way widths: BMA road register, ArcGIS service \`ROAD/ROAD_BMA\` layers 0 and 1, field \`ROAD_WIDTH\`
  (ความกว้างเขตถนน), ${BMA_ROAD}
- Land-use zones: Bangkok Comprehensive Plan B.E. 2556 (2013) land-use map, ArcGIS service
  \`GI_Platform/BMAGI_Planing\` layer 1 (แผนผังข้อกำหนดการใช้ประโยชน์ที่ดิน), https://cpudgiapp.bangkok.go.th/arcgis/rest/services/GI_Platform/BMAGI_Planing/MapServer/1

No licence or terms of use are stated on these services. They are cited here as publicly accessible
government data, all rights reserved by the BMA; only the minimum fields needed (zone code, road width)
are kept. They are not legal documents: check the official plan and the district office before relying on them.
`;
  fs.writeFileSync(path.join(OUT, 'ATTRIBUTION.md'), md);
}

// ---------------------------------------------------------------- main
async function main() {
  const stats = { retrieved: new Date().toISOString().slice(0, 10), bbox: BBOX };
  const [osm, bma0, bma1, zones] = await Promise.all([
    fetchOsm(),
    fetchBmaLayer(0),
    fetchBmaLayer(1),
    fetchZones(stats),
  ]);
  stats.osmSource = osm.source;

  const buildings = buildBuildings(osm, stats);
  const roads = buildRoads(osm, [...bma0, ...bma1], stats);
  const stations = buildStations(osm, stats);

  const bsrc = {};
  for (const f of buildings) bsrc[f.properties.src] = (bsrc[f.properties.src] || 0) + 1;
  stats.buildings.count = buildings.length;
  stats.buildings.bySrc = bsrc;
  const rsrc = {};
  for (const f of roads) rsrc[f.properties.wsrc] = (rsrc[f.properties.wsrc] || 0) + 1;
  stats.roads.count = roads.length;
  stats.roads.byWsrc = rsrc;

  // sanity checks on well-known roads
  const probe = (re) => {
    const hits = roads.filter((f) => re.test(f.properties.name) || re.test(f.properties.name_en || ''));
    const widths = {};
    for (const f of hits) {
      const k = `${f.properties.width} (${f.properties.wsrc}${f._bma ? ': ' + f._bma : ''})`;
      widths[k] = (widths[k] || 0) + 1;
    }
    return { ways: hits.length, widths };
  };
  stats.sanity = {
    'ถนนสุขุมวิท (Sukhumvit Rd)': probe(/^(ถนน)?สุขุมวิท$|^Sukhumvit Road$/),
    'ซอยสุขุมวิท 23': probe(/^ซอยสุขุมวิท 23$|^Soi Sukhumvit 23$/),
    'ถนนรัชดาภิเษก (Ratchadaphisek)': probe(/รัชดาภิเษก|Ratchadaphisek/),
    'ถนนอโศกมนตรี (Asok Montri)': probe(/อโศกมนตรี|Asok Montri/),
    'ซอยสุขุมวิท 55 (Thong Lo)': probe(/สุขุมวิท 55|ทองหล่อ|Thong ?Lo/i),
    'ซอยสุขุมวิท 63 (Ekkamai)': probe(/สุขุมวิท 63|เอกมัย|Ekkamai/i),
    'ถนนพระราม 4 (Rama IV)': probe(/พระรามที่ 4|พระราม 4|Rama IV/i),
  };
  for (const f of roads) delete f._bma;

  const wosm = await fetchWaterwaysOsm();
  const water = buildWaterways(wosm, { proj, bbox: BBOX_ARR });
  stats.waterways = { osmSource: wosm.source, defaultWidths: WATER_DEFAULT_WIDTH, ...water.stats };

  stats.files = [
    writeGeojson('buildings.geojson', buildings),
    writeGeojson('roads.geojson', roads),
    writeGeojson('zones.geojson', zones),
    writeGeojson('stations.geojson', stations),
    writeGeojson('waterways.geojson', water.features),
  ];
  stats.totalGzipBytes = stats.files.reduce((a, f) => a + f.gzipBytes, 0);
  stats.totalRawBytes = stats.files.reduce((a, f) => a + f.rawBytes, 0);
  writeAttribution(stats);
  fs.writeFileSync(path.join(OUT, 'stats.json'), JSON.stringify(stats, null, 2) + '\n');
  console.log(JSON.stringify(stats, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
