// What the sun worker does with one request .
// Same wire protocol as src/worker (LatestWinsChannel): { id, slot, payload } -> WireReply.
import type { WireReply, WireRequest } from '../../worker/channel';
import { computeDay, computeNow, type DayInput, type NowInput } from './study';

import { selectNeighbours, type Neighbour } from './neighbours';
import type { SiteData } from '../../data/load';
import type { Ring } from '../../engine';
export type SunPayload = ({ kind: 'now'; input: NowInput } | { kind: 'day'; input: DayInput }) & {
  data?: SiteData | null;
  context?: { plot: Ring; hidden: number[] };
};
let data: SiteData | null = null;
let cache: { key: string; neighbours: Neighbour[] } | null = null;

export function handleSun(req: WireRequest<SunPayload>): WireReply {
  const t0 = performance.now();
  try {
    const p = req.payload;
    if (p.data) { data = p.data; cache = null; }
    if (p.context && data?.buildings) {
      const key = JSON.stringify([p.input.origin, p.context]);
      if (cache?.key !== key) cache = { key, neighbours: selectNeighbours(data.buildings, p.input.origin, p.context.plot, p.context.hidden) };
      p.input.neighbours = cache.neighbours;
    }
    let value: unknown;
    if (p.kind === 'now') value = computeNow(p.input);
    else if (p.kind === 'day') value = computeDay(p.input);
    else throw new Error(`unknown sun request ${String((p as { kind?: unknown }).kind)}`);
    return { id: req.id, ok: true, value, ms: performance.now() - t0 };
  } catch (err) {
    return { id: req.id, ok: false, error: err instanceof Error ? err.message : String(err), ms: performance.now() - t0 };
  }
}
