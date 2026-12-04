// What the sun worker does with one request (shared with the main-thread fallback).
// Same wire protocol as src/worker (LatestWinsChannel): { id, slot, payload } -> WireReply.
import type { WireReply, WireRequest } from '../../worker/channel';
import { computeDay, computeNow, type DayInput, type NowInput } from './study';

export type SunPayload = { kind: 'now'; input: NowInput } | { kind: 'day'; input: DayInput };

export function handleSun(req: WireRequest<SunPayload>): WireReply {
  const t0 = performance.now();
  try {
    const p = req.payload;
    let value: unknown;
    if (p.kind === 'now') value = computeNow(p.input);
    else if (p.kind === 'day') value = computeDay(p.input);
    else throw new Error(`unknown sun request ${String((p as { kind?: unknown }).kind)}`);
    return { id: req.id, ok: true, value, ms: performance.now() - t0 };
  } catch (err) {
    return { id: req.id, ok: false, error: err instanceof Error ? err.message : String(err), ms: performance.now() - t0 };
  }
}
