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
