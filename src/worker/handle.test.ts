import { describe, expect, it } from 'vitest';
import { handle } from './handle';
import { InlineWorker } from './inline';
import { LatestWinsChannel, type WireReply, type WorkerLike } from './channel';
import { computeSite, type SiteInput, type SiteResult } from '../engine';

// The example plot on Soi Phrom Chit (src/ui/format.ts); no roads, which is enough to check the protocol.
const INPUT: SiteInput = {
  plot: [
    [100.5706, 13.737068],
    [100.5711, 13.737034],
    [100.57114, 13.7373],
    [100.57106, 13.73747],
    [100.57072, 13.7375],
    [100.57064, 13.73733],
  ],
  roads: [],
  buildingType: 'condo',
  zoneCode: 'ย.10-4',
  options: { disabledRules: [], farBonusPct: 0, blankWallEdges: [], stationDistanceM: null },
};

describe('worker message handler', () => {
  it('answers a site request with exactly what computeSite returns, tagged with the request id', () => {
    const r = handle({ id: 42, slot: 'site', payload: { kind: 'site', input: INPUT } });
    expect(r.id).toBe(42);
    expect(r.ok).toBe(true);
    expect((r as Extract<WireReply, { ok: true }>).value).toEqual(computeSite(INPUT));
    expect(r.ms).toBeGreaterThanOrEqual(0);
  });

  it('reports an unknown request kind as an error instead of throwing', () => {
    const r = handle({ id: 1, slot: 'x', payload: { kind: 'nope' } as never });
    expect(r).toMatchObject({ id: 1, ok: false });
  });

  it('the result survives structured cloning (what postMessage does)', () => {
    const r = handle({ id: 1, slot: 'site', payload: { kind: 'site', input: INPUT } });
    expect(structuredClone(r)).toEqual(r);
  });
});

describe('main-thread fallback', () => {
  it('computes asynchronously through the same channel when no Worker exists', async () => {
    const ch = new LatestWinsChannel(
      () => new Worker('x') as unknown as WorkerLike,
      () => new InlineWorker(async () => handle),
    );
    expect(ch.backend).toBe('main-thread');
    const p = ch.request<SiteResult>('site', { kind: 'site', input: INPUT });
    let settled = false;
    void p.then(() => (settled = true));
    await Promise.resolve();
    expect(settled).toBe(false);
    const r = await p;
    expect(r.value.origin).toEqual(computeSite(INPUT).origin);
  });
});
