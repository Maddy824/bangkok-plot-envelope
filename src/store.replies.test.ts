import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useApp } from './store';
import { EMPTY_SITE, type RoadRow } from './data/derive';
import type { StudyReply } from './worker/handle';
import type { SiteData } from './data/load';
import type { LngLat, SiteResult } from './engine';
import { encodeHash } from './ui/hash';

const request = vi.hoisted(() => vi.fn());
vi.mock('./worker/client', async importOriginal => ({
  ...await importOriginal<typeof import('./worker/client')>(),
  siteChannel: () => ({ request }),
  warmUp: vi.fn(),
}));
const plot: LngLat[] = [[100.57,13.73],[100.571,13.73],[100.571,13.731],[100.57,13.731]];
const state = useApp.getState;
const pending: { resolve(value: {value: StudyReply; ms: number}): void; reject(err: Error): void }[] = [];
const road: RoadRow = { id: 'road', name: 'Road', cls: 'residential', width: 9.5, wsrc: 'bma', widthM: 9.5, widthSource: 'bma', distM: 0, centerline: plot.slice(0, 2) };
const site: StudyReply['site'] = { ...EMPTY_SITE, zone: { code: 'ย.10-4', zone: 'ย.10', colour: '#aaa' }, roads: [road], station: { name: 'Station', distM: 100 } };
const reply = (width = 9.5, ids = ['A','C']): StudyReply => ({
  site, roadRows: [{ ...road, widthM: width, widthSource: width === 9.5 ? 'bma' : 'user' }],
  input: { plot } as StudyReply['input'],
  result: { ok: true, issues: [], designs: ids.map(id => ({ id, floors: [{}], checks: [], feasible: true, isHighRise: false })) } as unknown as SiteResult,
});
let flush: FrameRequestCallback;
const send = () => flush(0);
async function answer(value: StudyReply) {
  pending.shift()!.resolve({ value, ms: 1 });
  await Promise.resolve();
}
beforeEach(async () => {
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { flush = cb; return 1; });
  vi.stubGlobal('cancelAnimationFrame', () => {});
  request.mockImplementation(() => new Promise((resolve, reject) => pending.push({ resolve, reject })));
  state().setData({ roads: {}, zones: {} } as SiteData);
  state().hydrate({ design: 'A', widthOverrides: {} });
  state().setPlot(plot, { now: true });
  await answer(reply());
});
afterEach(() => {
  state().setPlot(null, { now: true });
  pending.length = 0;
  vi.unstubAllGlobals();
});

it('keeps C and the restored register width and hash across an intermediate reply', async () => {
  state().setDesign('C');
  state().setRoadWidth('road', 8);
  send();
  state().setRoadWidth('road', null);
  send();
  const hash = encodeHash(state());
  await answer(reply(8, ['A']));
  expect(state().design).toBe('C');
  expect(encodeHash(state())).toBe(hash);
  expect(state().roadRows[0].widthM).toBe(9.5);
  expect(state().roadRows[0].widthSource).toBe('bma');
  await answer(reply());
  expect(state().design).toBe('C');
  expect(encodeHash(state())).toBe(hash);
});

it('keeps 12 m displayed when the earlier 8 m study completes', async () => {
  state().setRoadWidth('road', 8);
  send();
  state().setRoadWidth('road', 12);
  send();
  await answer(reply(8));
  expect(state().roadRows[0].widthM).toBe(12);
  expect(state().widthOverrides.road).toBe(12);
  await answer(reply(12));
  expect(state().roadRows[0].widthM).toBe(12);
  expect(state().resultVersion).toBe(state().inputVersion);
});

it('clears site facts when a replacement study worker fails', async () => {
  state().setPlot(plot.map(([x,y]) => [x+.001,y]), { now: true });
  pending.shift()!.reject(new Error('failed'));
  await Promise.resolve();
  expect(state().site).toEqual(EMPTY_SITE);
  expect(state().roadRows).toEqual([]);
  expect(state().result?.ok).toBe(false);
});
