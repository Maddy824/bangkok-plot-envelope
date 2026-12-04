// The two compute workers. computeSite has a worker of its own so the slower analyses
// (computeLimits, computeWidthSensitivity) never delay the main result.
// A failed worker reports an error rather than blocking the UI.
import { LatestWinsChannel, type WorkerLike } from './channel';
import { withDataCache } from './dataWorker';
import { packSiteData } from '../data/siteWire';
import type { SiteData } from '../data/load';
import type { EnginePayload, PreparePayload } from './handle';

// DOM's Worker types its handlers with `this: Worker`; the channel only needs the plain shape.
const like = (w: Worker) => w as unknown as WorkerLike;

let site: LatestWinsChannel | null = null;
let analyses: LatestWinsChannel | null = null;

/** computeSite only. */
export function siteChannel(): LatestWinsChannel {
  site ??= new LatestWinsChannel(() => withDataCache(new Worker(new URL('./engine.worker.ts', import.meta.url), { type: 'module', name: 'site' }), packSiteData));
  return site;
}

/** computeLimits and computeWidthSensitivity, one slot per analysis. */
export function analysisChannel(): LatestWinsChannel {
  analyses ??= new LatestWinsChannel(() => like(new Worker(new URL('./engine.worker.ts', import.meta.url), { type: 'module', name: 'analyses' })));
  return analyses;
}

export type { EnginePayload };
export { Superseded } from './channel';

// A small plot on a soi, computed once in the site worker at start-up so the engine code is compiled before
// the first real plot arrives (a cold first run in a fresh worker costs ~100 ms on a slow laptop).
const WARM_UP: EnginePayload['input'] = {
  plot: [
    [100.5706, 13.737068],
    [100.5711, 13.737034],
    [100.57114, 13.7373],
    [100.57106, 13.73747],
    [100.57072, 13.7375],
    [100.57064, 13.73733],
  ],
  roads: [{ id: 'warm-up', name: 'warm-up', centerline: [[100.5703, 13.737018], [100.5714, 13.736984]], widthM: 9.5, widthSource: 'bma', osmClass: 'residential' }],
  buildingType: 'condo',
  zoneCode: 'ย.10-4',
  options: { disabledRules: [], farBonusPct: 0, blankWallEdges: [], stationDistanceM: null },
};

/** Start loading the worker module alongside the map. */
export function startSiteWorker(): void {
  siteChannel().start();
}

/** Cache data and compile engine before the first plot. Failures are handled by the actual study. */
export function warmUp(data: SiteData): void {
  const payload: PreparePayload = { kind: 'prepare', data, input: WARM_UP };
  siteChannel().request('prepare', payload).catch(() => {});
}
