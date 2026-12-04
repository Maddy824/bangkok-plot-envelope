import { expect, it, vi } from 'vitest';
import { withDataCache } from './dataWorker';

it('sends static data once to each worker, including after a restart', () => {
  const make = () => ({ postMessage: vi.fn() });
  const raw = make();
  const original = raw.postMessage;
  const worker = withDataCache(raw as unknown as Worker);
  const data = { roads: [] };
  const job = { id: 1, slot: 'site', payload: { kind: 'study', data } };
  worker.postMessage(job);
  worker.postMessage({ ...job, id: 2 });
  expect(original.mock.calls[0][0]).toEqual(job);
  expect(original.mock.calls[1][0].payload.data).toBeUndefined();
  expect(job.payload.data).toBe(data);
  const fresh = { roads: [1] };
  worker.postMessage({ ...job, payload: { ...job.payload, data: fresh } });
  expect(original.mock.calls[2][0].payload.data).toBe(fresh);
  const restarted = make();
  const post = restarted.postMessage;
  withDataCache(restarted as unknown as Worker).postMessage(job);
  expect(post).toHaveBeenCalledWith(job);
});

it('packs the first static-data message and transfers buffers only once per worker', () => {
  const post = vi.fn();
  const raw = { postMessage: post };
  const data = { roads: [] };
  const buffer = new ArrayBuffer(12);
  const pack = vi.fn(() => ({ data: { roads: buffer }, transfer: [buffer] }));
  const worker = withDataCache(raw as unknown as Worker, pack);
  const job = { id: 1, slot: 'prepare', payload: { kind: 'prepare', data } };
  worker.postMessage(job);
  expect(post).toHaveBeenCalledWith({ ...job, payload: { kind: 'prepare', data: { roads: buffer } } }, [buffer]);
  worker.postMessage({ id: 2, slot: 'site', payload: { kind: 'study', data } });
  expect(post.mock.calls[1][0].payload.data).toBeUndefined();
  expect(pack).toHaveBeenCalledTimes(1);
});
