// Send the static site data just once per worker instance (and again if it changes).
// A restarted worker has its own empty cache.
import type { WorkerLike, WireRequest } from './channel';
import { perfStart, perfEnd } from '../perfTrace';
export function withDataCache<T = unknown>(worker: Worker, pack?: (data: T) => { data: unknown; transfer: Transferable[] }): WorkerLike {
  let last: unknown;
  const w = worker as unknown as WorkerLike;
  const post = worker.postMessage.bind(worker);
  w.postMessage = (message) => {
    const msg = message as WireRequest<{ data?: T }>;
    const data = msg.payload.data;
    if (data && data === last) post({ ...msg, payload: { ...msg.payload, data: undefined } });
    else {
      if (data && pack) {
        const start = perfStart();
        const packed = pack(data);
        const bytes = start === undefined ? 0 : packed.transfer.reduce<number>((n, b) => n + (b instanceof ArrayBuffer ? b.byteLength : 0), 0);
        post({ ...msg, payload: { ...msg.payload, data: packed.data } }, packed.transfer);
        perfEnd('site-data-transfer', start, { slot: msg.slot, id: msg.id, bytes });
      } else post(msg);
      if (data) last = data;
    }
  };
  return w;
}
