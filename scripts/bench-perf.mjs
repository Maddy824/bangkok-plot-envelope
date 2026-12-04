// Node-only workload comparison. Run after npm run build:
//   node scripts/bench-perf.mjs
// Uses the shipped dataset, actual wire pack/cache and quality policy. The baseline
// models the previous cold study (structured clone, lazy renderer, native resolution).
// These are host-side costs/work counts, not browser or GPU timing predictions.
import { readFileSync, readdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { serialize } from 'node:v8';
import { assignFeatureIds, decodeSiteData, packSiteData, rememberSource } from '../src/data/siteWire.ts';
import { withDataCache } from '../src/worker/dataWorker.ts';
import { RenderQuality, pixelRatioFor, contextOpacity } from '../src/ui/renderQuality.ts';

const names = ['buildings', 'roads', 'zones', 'stations', 'waterways'];
const raw = Object.fromEntries(names.map(name => [name, readFileSync(new URL('../public/data/' + name + '.geojson', import.meta.url))]));
const site = Object.fromEntries(names.map(name => [name, JSON.parse(raw[name].toString())]));
site.missing = [];
assignFeatureIds(site.buildings);
assignFeatureIds(site.roads);
const freshBytes = () => {
  for (const name of names) {
    const b = raw[name];
    rememberSource(site[name], b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  }
};
const input = { plot: [[100.5706, 13.737068], [100.5711, 13.737034], [100.57114, 13.7373], [100.57106, 13.73747], [100.57072, 13.7375], [100.57064, 13.73733]], buildingType: 'condo', disabledRules: [], farBonusPct: 0, unitMix: null, widthOverrides: {} };
const study = { id: 2, slot: 'site', payload: { kind: 'study', inputs: input, data: site } };
const prepare = { id: 1, slot: 'prepare', payload: { kind: 'prepare', input: { plot: input.plot, roads: [], buildingType: input.buildingType, zoneCode: 'ย.10-4', options: { disabledRules: [], farBonusPct: 0, blankWallEdges: [], stationDistanceM: null } }, data: site } };
const before = [], warm = [], after = [], workerParse = [];
let posted, transferBytes;
for (let i = 0; i < 21; i++) {
  let t = performance.now();
  structuredClone(study);
  before.push(performance.now() - t);

  // Buffer creation is not timed: production receives these from fetch.arrayBuffer().
  freshBytes();
  const worker = withDataCache({ postMessage(message, transfer = []) {
    transferBytes = transfer.reduce((size, b) => size + b.byteLength, 0);
    posted = structuredClone(message, { transfer });
  } }, packSiteData);
  t = performance.now();
  worker.postMessage(prepare);
  warm.push(performance.now() - t);
  const warmBytes = transferBytes;
  t = performance.now();
  const decoded = decodeSiteData(posted.payload.data);
  workerParse.push(performance.now() - t);
  if (decoded.buildings.features.length !== site.buildings.features.length) throw new Error('lost buildings');
  t = performance.now();
  worker.postMessage(study);
  after.push(performance.now() - t);
  if (posted.payload.data || transferBytes !== 0) throw new Error('study resent site data');
  if (i === 0) console.log('First plot wire (V8 serialized bytes):', serialize(study).length, '->', serialize(posted).length, '; transferred during warm-up:', warmBytes, 'bytes');
}
const median = xs => xs.sort((a,b) => a-b)[Math.floor(xs.length/2)].toFixed(3);
console.log('Sender median ms (21 runs): cold study', median(before), '-> warm study', median(after), '; early buffer transfer', median(warm), '; worker decode', median(workerParse));

// Direct renderer chunks, excluding their shared dependencies (lower bound).
// Before: requested by first valid result. After: requested at map-ready/draw start.
const assets = new URL('../dist/assets/', import.meta.url);
const rendererChunks = readdirSync(assets).filter(name => /^(layers|dist)-.*\.js$/.test(name));
if (rendererChunks.length !== 2) throw new Error('build the app first; expected renderer chunks');
const rendererBytes = rendererChunks.reduce((n, name) => n + gzipSync(readFileSync(new URL(name, assets))).length, 0);
console.log('Direct renderer gzip bytes deferred until first result:', rendererBytes, '-> 0 (if early loading completes)');

// Work proxy normalized to a 1440x900 CSS canvas. Real map is smaller.
// Replay a deterministic 24 fps cadence, then a healthy 30 fps cadence.
const q = new RenderQuality();
let now = 0, level = 0;
for (let i = 0; i < 9; i++) level = q.frame(now += i % 2 ? 50 : 33.3);
const pixelCount = l => Math.round(1440 * pixelRatioFor(1, l)) * Math.round(900 * pixelRatioFor(1, l));
const passes = l => contextOpacity(l) === 1 ? 1 : 2; // unpatterned fill-extrusion in MapLibre
console.log('Slow cadence adaptive level:', level, '; canvas pixels:', pixelCount(0), '->', pixelCount(level), '; context extrusion passes/tile:', passes(0), '->', passes(level));
for (let i = 0; i < 9; i++) level = q.frame(now += i % 2 ? 50 : 33.3);
console.log('If still slow: level', level, '; canvas pixels:', pixelCount(0), '->', pixelCount(level));
