// What a compute worker does with one request: run the engine function it names, time it, and
// answer with plain data. Shared by the worker entry and the main-thread fallback.
import { computeLimits, computeSite, computeWidthSensitivity, type SiteInput } from '../engine';
import type { WireReply, WireRequest } from './channel';

export type EnginePayload =
  | { kind: 'site'; input: SiteInput }
  | { kind: 'limits'; input: SiteInput }
  | { kind: 'sensitivity'; input: SiteInput; roadId: string };

export function handle(req: WireRequest<EnginePayload>): WireReply {
  const t0 = performance.now();
  try {
    const p = req.payload;
    let value: unknown;
    if (p.kind === 'site') value = computeSite(p.input);
    else if (p.kind === 'limits') value = computeLimits(p.input);
    else if (p.kind === 'sensitivity') value = computeWidthSensitivity(p.input, p.roadId);
    else throw new Error(`unknown request kind ${String((p as { kind?: unknown }).kind)}`);
    return { id: req.id, ok: true, value, ms: performance.now() - t0 };
  } catch (err) {
    return { id: req.id, ok: false, error: err instanceof Error ? err.message : String(err), ms: performance.now() - t0 };
  }
}
