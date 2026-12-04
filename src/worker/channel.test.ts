import { describe, expect, it, vi } from 'vitest';
import { LatestWinsChannel, Superseded, type WorkerLike } from './channel';

/** A worker that records what it is sent and answers only when the test says so. */
class FakeWorker implements WorkerLike {
  posted: { id: number; slot: string; payload: unknown }[] = [];
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  terminated = false;
  postMessage(msg: unknown) {
    this.posted.push(msg as { id: number; slot: string; payload: unknown });
  }
  terminate() {
    this.terminated = true;
  }
  reply(i: number, value: unknown, ms = 1) {
    const m = this.posted[i];
    this.onmessage?.({ data: { id: m.id, ok: true, value: { echo: m.payload, value }, ms } });
  }
  fail(i: number, error: string) {
    this.onmessage?.({ data: { id: this.posted[i].id, ok: false, error, ms: 1 } });
  }
}

const tick = () => new Promise((r) => setTimeout(r, 0));

function make() {
  const w = new FakeWorker();
  return { w, ch: new LatestWinsChannel(() => w) };
}

describe('LatestWinsChannel', () => {
  it('posts a request at once when the worker is idle and resolves it with the reply', async () => {
    const { w, ch } = make();
    const p = ch.request('site', 'a');
    expect(w.posted.map((m) => m.payload)).toEqual(['a']);
    expect(ch.busy).toBe(true);
    w.reply(0, 1, 7);
    await expect(p).resolves.toEqual({ value: { echo: 'a', value: 1 }, ms: 7, id: w.posted[0].id });
    expect(ch.busy).toBe(false);
  });

  it('keeps at most one request in flight; while busy only the latest input waits, older ones are dropped', async () => {
    const { w, ch } = make();
    const a = ch.request('site', 'a');
    const b = ch.request('site', 'b');
    const c = ch.request('site', 'c');
    expect(w.posted.map((m) => m.payload)).toEqual(['a']);
    await expect(b).rejects.toBeInstanceOf(Superseded);
    w.reply(0, 1);
    await a;
    // the latest pending input goes out as soon as the worker is free; 'b' never does
    expect(w.posted.map((m) => m.payload)).toEqual(['a', 'c']);
    w.reply(1, 2);
    await expect(c).resolves.toMatchObject({ value: { echo: 'c' } });
    expect(ch.busy).toBe(false);
  });

  it('request ids increase, so a reply can be matched to the input version it was computed for', () => {
    const { w, ch } = make();
    void ch.request('site', 'a');
    w.reply(0, 1);
    void ch.request('site', 'b');
    expect(w.posted[1].id).toBeGreaterThan(w.posted[0].id);
    w.reply(1, 2);
  });

  it('keeps the latest pending input per slot, so analyses for different roads do not drop each other', async () => {
    const { w, ch } = make();
    const limits = ch.request('limits', 'L1');
    const s1 = ch.request('sens:r1', 'S1');
    const s2 = ch.request('sens:r2', 'S2');
    const s1b = ch.request('sens:r1', 'S1b');
    await expect(s1).rejects.toBeInstanceOf(Superseded);
    w.reply(0, 0);
    await limits;
    w.reply(1, 0);
    await tick();
    w.reply(2, 0);
    await Promise.all([s2, s1b]);
    expect(w.posted.map((m) => m.payload)).toEqual(['L1', 'S2', 'S1b']);
  });

  it('ignores replies whose id is not the request in flight', async () => {
    const { w, ch } = make();
    const a = ch.request('site', 'a');
    w.onmessage?.({ data: { id: 999, ok: true, value: 'stray', ms: 0 } });
    expect(ch.busy).toBe(true);
    w.reply(0, 1);
    await expect(a).resolves.toMatchObject({ value: { echo: 'a' } });
  });

  it('rejects with the worker error message when the computation threw inside the worker', async () => {
    const { w, ch } = make();
    const a = ch.request('site', 'a');
    w.fail(0, 'boom');
    await expect(a).rejects.toThrow('boom');
    expect(ch.busy).toBe(false);
  });

  it('rejects when construction fails and retries on the next request', async () => {
    const w = new FakeWorker();
    let attempts = 0;
    const ch = new LatestWinsChannel(() => {
      if (!attempts++) throw new Error('no Worker');
      return w;
    });
    await expect(ch.request('site', 'a')).rejects.toThrow(/start/);
    const b = ch.request('site', 'b');
    w.reply(0, 2);
    await expect(b).resolves.toMatchObject({ value: { echo: 'b' } });
  });

  it('rejects a startup crash and never runs inline', async () => {
    const w = new FakeWorker();
    const ch = new LatestWinsChannel(() => w);
    const a = ch.request('site', 'a');
    w.onerror?.(new Event('error'));
    await expect(a).rejects.toThrow(/stopped/);
    expect(w.terminated).toBe(true);
  });

  it('times out a silent worker and gives the queued request a fresh worker', async () => {
    vi.useFakeTimers();
    try {
      const workers: FakeWorker[] = [];
      const ch = new LatestWinsChannel(() => {
        const w = new FakeWorker();
        workers.push(w);
        return w;
      }, 100);
      const a = ch.request('site', 'a');
      const rejection = expect(a).rejects.toThrow(/timed out/);
      const b = ch.request('site', 'b');
      await vi.advanceTimersByTimeAsync(100);
      await rejection;
      expect(workers[0].terminated).toBe(true);
      workers[1].reply(0, 2);
      await expect(b).resolves.toMatchObject({ value: { echo: 'b' } });
    } finally { vi.useRealTimers(); }
  });
});

it('starts the module worker early, without sending a job or starting its deadline', async () => {
  vi.useFakeTimers();
  try {
    const w = new FakeWorker();
    const make = vi.fn(() => w);
    const ch = new LatestWinsChannel(make, 100);
    ch.start();
    ch.start();
    await vi.advanceTimersByTimeAsync(200);
    expect(make).toHaveBeenCalledTimes(1);
    expect(w.posted).toHaveLength(0);
    expect(w.terminated).toBe(false);
    const job = ch.request('site', 'actual plot');
    w.reply(0, 1);
    await expect(job).resolves.toMatchObject({ value: { value: 1 } });
  } finally { vi.useRealTimers(); }
});
