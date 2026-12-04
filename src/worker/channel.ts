// A request channel to one worker with latest-wins scheduling.
// - At most one request is in flight per worker.
// - While the worker is busy, each slot (e.g. 'site', 'limits', 'sens:<road>') keeps only its latest
//   input; an older pending input is dropped (its promise rejects with Superseded), never queued.
// - Request ids increase, so callers can tell which input version a reply belongs to.
// - A failed or timed-out worker is terminated; the next job starts a fresh worker. No inline computation.

import { perfMark, perfStart, perfEnd } from '../perfTrace';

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
  private worker: WorkerLike | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private nextId = 1;
  private inFlight: Job | null = null;
  private pending = new Map<string, Job>();
  constructor(private makeWorker: () => WorkerLike, private timeoutMs = 15000) {}

  get busy(): boolean {
    return this.inFlight !== null;
  }

  /** Fetch and evaluate the module in advance. A real request still owns the deadline and retry. */
  start(): void {
    const start = perfStart();
    try {
      this.worker ??= this.attach(this.makeWorker());
    } catch {
      // Speculative start: the next request reports a failure if construction still fails.
    } finally {
      perfEnd('worker-start', start);
    }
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
    const start = perfStart();
    try {
      this.worker ??= this.attach(this.makeWorker());
      this.timer = setTimeout(() => this.fail('The calculation timed out. Try again or simplify the plot.'), this.timeoutMs);
      this.worker.postMessage(msg);
    } catch {
      this.fail('The calculation worker could not start. Try again or reload the page.');
    } finally {
      perfEnd('worker-post', start, { slot: job.slot, id: job.id });
    }
  }

  private next() {
    clearTimeout(this.timer);
    this.inFlight = null;
    const first = this.pending.values().next();
    if (first.done) return;
    this.pending.delete(first.value.slot);
    this.post(first.value);
  }

  private fail(message: string) {
    this.worker?.terminate?.();
    this.worker = null;
    this.inFlight?.reject(new Error(message));
    this.next();
  }

  private attach(w: WorkerLike): WorkerLike {
    w.onmessage = (e) => {
      if (w !== this.worker) return;
      const r = e.data as WireReply;
      const job = this.inFlight;
      if (!job || r?.id !== job.id) return;
      perfMark('worker-reply', { slot: job.slot, id: job.id, workerMs: r.ms, ok: r.ok });
      if (r.ok) job.resolve({ id: r.id, value: r.value, ms: r.ms });
      else job.reject(new Error(r.error));
      this.next();
    };
    w.onerror = () => {
      if (w === this.worker) this.fail('The calculation stopped unexpectedly. Try again or reload the page.');
    };
    return w;
  }
}
