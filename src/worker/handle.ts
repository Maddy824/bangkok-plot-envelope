// What a compute worker does with one request: run the engine function it names, time it, and
// answer with plain data.
import { computeLimits, computeSite, computeWidthSensitivity, type SiteInput } from '../engine';
import { deriveSite, roadRows, buildInput, type StudyInputs, type Derived, type RoadRow } from '../data/derive';
import { decodeSiteData, type SiteDataWire } from '../data/siteWire';
import type { SiteData } from '../data/load';
import type { SiteResult } from '../engine';
import type { WireReply, WireRequest } from './channel';

export type EnginePayload =
  | { kind: 'site'; input: SiteInput }
  | { kind: 'limits'; input: SiteInput }
  | { kind: 'sensitivity'; input: SiteInput; roadId: string };

export type StudyPayload = { kind: 'study'; inputs: StudyInputs; data?: SiteDataWire };
export type PreparePayload = { kind: 'prepare'; data?: SiteDataWire; input: SiteInput };
export interface StudyReply { site: Derived; roadRows: RoadRow[]; input: SiteInput; result: SiteResult }
let data: SiteData | undefined;
let cache: { plot: string; site: Derived } | undefined;

export function handle(req: WireRequest<EnginePayload | StudyPayload | PreparePayload>): WireReply {
  const t0 = performance.now();
  try {
    const p = req.payload;
    let value: unknown;
    if (p.kind === 'prepare') {
      if (p.data) { data = decodeSiteData(p.data); cache = undefined; }
      computeSite(p.input);
      value = null;
    }
    else if (p.kind === 'study') {
      if (p.data) { data = decodeSiteData(p.data); cache = undefined; }
      if (!data) throw new Error('Site data is unavailable');
      const key = JSON.stringify(p.inputs.plot);
      if (!cache || cache.plot !== key) cache = { plot: key, site: deriveSite(p.inputs.plot, data) };
      const site = cache.site;
      const rows = roadRows(site, p.inputs.widthOverrides);
      const input = buildInput(p.inputs, rows, site);
      if (!input) throw new Error('No plot');
      value = { site, roadRows: rows, input, result: computeSite(input) } satisfies StudyReply;
    }
    else if (p.kind === 'site') value = computeSite(p.input);
    else if (p.kind === 'limits') value = computeLimits(p.input);
    else if (p.kind === 'sensitivity') value = computeWidthSensitivity(p.input, p.roadId);
    else throw new Error(`unknown request kind ${String((p as { kind?: unknown }).kind)}`);
    return { id: req.id, ok: true, value, ms: performance.now() - t0 };
  } catch (err) {
    return { id: req.id, ok: false, error: err instanceof Error ? err.message : String(err), ms: performance.now() - t0 };
  }
}
