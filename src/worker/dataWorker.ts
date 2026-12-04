// Send the static site data just once per worker instance (and again if it changes).
// A restarted worker has its own empty cache.
import type { WorkerLike, WireRequest } from './channel';
export function withDataCache(worker: Worker): WorkerLike {
  let last: unknown;
  const w = worker as unknown as WorkerLike;
  const post = worker.postMessage.bind(worker);
  w.postMessage = (message) => {
    const msg = message as WireRequest<{ data?: unknown }>;
    const data = msg.payload.data;
    if (data && data === last) post({ ...msg, payload: { ...msg.payload, data: undefined } });
    else {
      post(msg);
      if (data) last = data;
    }
  };
  return w;
}
