// A request channel to one worker with latest-wins scheduling.
// - At most one request is in flight per worker.
// - While the worker is busy, each slot (e.g. 'site', 'limits', 'sens:<road>') keeps only its latest
//   input; an older pending input is dropped (its promise rejects with Superseded), never queued.
// - Request ids increase, so callers can tell which input version a reply belongs to.
// - If the worker cannot be built, or fails before its first reply (e.g. the script did not load),
//   the channel switches to the fallback backend (main-thread compute). Once a worker has answered,
//   a crash restarts a fresh worker instead: nothing runs on the main thread while workers work.

export interface WorkerLike {
  postMessage(msg: unknown): void;
  onmessage: ((e: { data: unknown }) => void) | null;
  onerror: ((e: unknown) => void) | null;
  terminate?(): void;
}

export interface WireRequest<P = unknown> {
  id: number;
  slot: string;
  payload: P;
}
export type WireReply = { id: number; ok: true; value: unknown; ms: number } | { id: number; ok: false; error: string; ms: number };

export interface Reply<T> {
  id: number;
  value: T;
  /** Compute time inside the worker. */
  ms: number;
}

/** The input was replaced by a newer one for the same slot before it was sent. */
export class Superseded extends Error {
  constructor() {
    super('superseded by a newer input');
    this.name = 'Superseded';
  }
}

interface Job {
  id: number;
  slot: string;
  payload: unknown;
  resolve(r: Reply<unknown>): void;
  reject(e: Error): void;
}

export class LatestWinsChannel {
  private worker: WorkerLike;
  private answered = false;
  private nextId = 1;
  private inFlight: Job | null = null;
  private pending = new Map<string, Job>();
  backend: 'worker' | 'main-thread' = 'worker';

  constructor(
    private makeWorker: () => WorkerLike,
    private makeFallback: () => WorkerLike,
  ) {
    let w: WorkerLike;
    try {
      w = makeWorker();
    } catch {
      w = makeFallback();
      this.backend = 'main-thread';
    }
    this.worker = this.attach(w);
  }

  get busy(): boolean {
    return this.inFlight !== null;
  }

  request<T>(slot: string, payload: unknown): Promise<Reply<T>> {
    return new Promise<Reply<T>>((resolve, reject) => {
      const job: Job = { id: this.nextId++, slot, payload, resolve: resolve as Job['resolve'], reject };
      if (!this.inFlight) return this.post(job);
      this.pending.get(slot)?.reject(new Superseded());
      this.pending.delete(slot);
      this.pending.set(slot, job);
    });
  }

  private post(job: Job) {
    this.inFlight = job;
    const msg: WireRequest = { id: job.id, slot: job.slot, payload: job.payload };
    this.worker.postMessage(msg);
  }

  private next() {
    this.inFlight = null;
    const first = this.pending.values().next();
    if (first.done) return;
    this.pending.delete(first.value.slot);
    this.post(first.value);
  }

  private attach(w: WorkerLike): WorkerLike {
    w.onmessage = (e) => {
      if (w !== this.worker) return;
      const r = e.data as WireReply;
      const job = this.inFlight;
      if (!job || r?.id !== job.id) return;
      this.answered = true;
      if (r.ok) job.resolve({ id: r.id, value: r.value, ms: r.ms });
      else job.reject(new Error(r.error));
      this.next();
    };
    w.onerror = () => {
      if (w !== this.worker) return;
      w.terminate?.();
      if (!this.answered && this.backend === 'worker') {
        // The worker never worked here: compute on the main thread instead, starting with the job in flight.
        this.backend = 'main-thread';
        this.worker = this.attach(this.makeFallback());
        if (this.inFlight) this.post(this.inFlight);
        return;
      }
      const job = this.inFlight;
      this.worker = this.attach(this.backend === 'worker' ? this.makeWorker() : this.makeFallback());
      job?.reject(new Error('The calculation stopped unexpectedly; it will retry on the next change.'));
      this.next();
    };
    return w;
  }
}
