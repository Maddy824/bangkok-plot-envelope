// Main-thread stand-in for a compute worker, used only where Worker construction fails or the worker
// script cannot load. Same message protocol; each request runs in its own macrotask.
import type { WireReply, WireRequest, WorkerLike } from './channel';

export class InlineWorker implements WorkerLike {
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;

  constructor(private load: () => Promise<(req: WireRequest<never>) => WireReply>) {}

  postMessage(msg: unknown): void {
    this.load().then(
      (handle) => setTimeout(() => this.onmessage?.({ data: handle(msg as WireRequest<never>) }), 0),
      (err) => this.onerror?.(err),
    );
  }
}
