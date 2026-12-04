import { afterEach, expect, it, vi } from 'vitest';
import { loadSiteData } from './load';

const empty = { type: 'FeatureCollection', features: [] };
const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it('distinguishes failed required files and malformed optional context from loaded data', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('roads.geojson')) return new Response('', { status: 503 });
    if (url.endsWith('buildings.geojson')) return json({ type: 'FeatureCollection', features: [null] });
    return json(empty);
  }));
  const data = await loadSiteData();
  expect(data.missing).toEqual(['buildings', 'roads']);
  expect(data.roads).toBeNull();
  expect(data.zones).toEqual(empty);
  expect(data.waterways).toEqual(empty);
});

it('ends loading when a file hangs, retaining layers that arrived', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', vi.fn((url: string, opts: RequestInit) => {
    if (!url.endsWith('zones.geojson')) return Promise.resolve(json(empty));
    return new Promise<Response>((_, reject) => opts.signal!.addEventListener('abort', () => reject(new Error('aborted'))));
  }));
  const next = loadSiteData();
  await vi.advanceTimersByTimeAsync(15000);
  const data = await next;
  expect(data.missing).toEqual(['zones']);
  expect(data.roads).toEqual(empty);
});
