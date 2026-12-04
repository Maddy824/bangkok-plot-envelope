import { describe, expect, it } from 'vitest';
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
  const fallback = () => {
    throw new Error('fallback must not be used while the worker works');
  };
  return { w, ch: new LatestWinsChannel(() => w, fallback) };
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

  it('falls back to the main-thread backend when the worker cannot be constructed', async () => {
    const inline = new FakeWorker();
    const ch = new LatestWinsChannel(
      () => {
        throw new Error('no Worker here');
      },
      () => inline,
    );
    const a = ch.request('site', 'a');
    expect(inline.posted.map((m) => m.payload)).toEqual(['a']);
    inline.reply(0, 1);
    await expect(a).resolves.toMatchObject({ value: { echo: 'a' } });
    expect(ch.backend).toBe('main-thread');
  });

  it('when the worker fails to start (error before any reply), re-sends the request to the fallback', async () => {
    const w = new FakeWorker();
    const inline = new FakeWorker();
    const ch = new LatestWinsChannel(() => w, () => inline);
    expect(ch.backend).toBe('worker');
    const a = ch.request('site', 'a');
    w.onerror?.(new Event('error'));
    expect(w.terminated).toBe(true);
    expect(inline.posted.map((m) => m.payload)).toEqual(['a']);
    inline.reply(0, 1);
    await expect(a).resolves.toMatchObject({ value: { echo: 'a' } });
    expect(ch.backend).toBe('main-thread');
  });

  it('after the worker has worked, a crash restarts a fresh worker instead of computing on the main thread', async () => {
    const workers: FakeWorker[] = [];
    const ch = new LatestWinsChannel(
      () => {
        const w = new FakeWorker();
        workers.push(w);
        return w;
      },
      () => {
        throw new Error('fallback must not be used');
      },
    );
    const a = ch.request('site', 'a');
    workers[0].reply(0, 1);
    await a;
    const b = ch.request('site', 'b');
    workers[0].onerror?.(new Event('error'));
    await expect(b).rejects.toThrow(/stopped/);
    expect(workers).toHaveLength(2);
    expect(ch.backend).toBe('worker');
    const c = ch.request('site', 'c');
    workers[1].reply(0, 2);
    await expect(c).resolves.toMatchObject({ value: { echo: 'c' } });
  });
});
