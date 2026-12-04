// TEMPORARY STUB: replaced by the engine implementation.
import type { SiteInput, SiteResult } from './types';
export * from './types';
export function computeSite(input: SiteInput): SiteResult {
  return {
    ok: false,
    issues: [{ code: 'engine-pending', severity: 'error', message: 'Engine not built yet.' }],
    origin: input.plot[0] ?? [100.57, 13.737],
    plotLocal: [],
    edges: [],
    rules: [],
    totals: null,
    envelopes: null,
    designs: [],
  };
}
