// The two compute workers. computeSite has a worker of its own so the slower analyses
// (computeLimits, computeWidthSensitivity) never delay the main result.
// Where Worker construction fails (tests, very old browsers), the same requests run on the main thread.
import { LatestWinsChannel, type WorkerLike } from './channel';
import { InlineWorker } from './inline';
import type { EnginePayload } from './handle';

// DOM's Worker types its handlers with `this: Worker`; the channel only needs the plain shape.
const like = (w: Worker) => w as unknown as WorkerLike;
const fallback = () => new InlineWorker(() => import('./handle').then((m) => m.handle));

let site: LatestWinsChannel | null = null;
let analyses: LatestWinsChannel | null = null;

/** computeSite only. */
export function siteChannel(): LatestWinsChannel {
  site ??= new LatestWinsChannel(() => like(new Worker(new URL('./engine.worker.ts', import.meta.url), { type: 'module', name: 'site' })), fallback);
  return site;
}

/** computeLimits and computeWidthSensitivity, one slot per analysis. */
export function analysisChannel(): LatestWinsChannel {
  analyses ??= new LatestWinsChannel(() => like(new Worker(new URL('./engine.worker.ts', import.meta.url), { type: 'module', name: 'analyses' })), fallback);
  return analyses;
}

export type { EnginePayload };
export { Superseded } from './channel';

// A small plot on a soi, computed once per worker at start-up so the engine code is compiled before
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

/** Start both workers and compile the engine in each; failures are ignored (the real request reports them). */
export function warmUp(): void {
  siteChannel().request('warm-up', { kind: 'site', input: WARM_UP }).catch(() => {});
  analysisChannel().request('warm-up', { kind: 'limits', input: WARM_UP }).catch(() => {});
}
