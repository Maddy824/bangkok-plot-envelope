// Lazy analyses (limits ranking, road-width sensitivity) are slower than one engine run, so they
// start only after the inputs have been still for a moment and run in their own worker (so they
// never delay the main result). Any result that arrives after a newer input is thrown away.
import { useEffect, useRef, useState } from 'react';
import type { SiteInput } from '../engine';
import { analysisChannel, Superseded, type EnginePayload } from '../worker/client';

export type Lazy<T> = { status: 'idle' } | { status: 'pending' } | { status: 'done'; value: T } | { status: 'error'; message: string };

const DEBOUNCE_MS = 250;

// One request per analysis slot and input: two views of the same analysis share it instead of
// superseding each other in the worker's latest-wins queue.
const shared = new Map<string, { input: SiteInput; promise: Promise<unknown> }>();

/** Runs one analysis in the analysis worker; `slot` names the analysis (one latest input is kept per slot). */
export function analyse<T>(slot: string, payload: EnginePayload): Promise<T> {
  const hit = shared.get(slot);
  if (hit && hit.input === payload.input) return hit.promise as Promise<T>;
  const promise = analysisChannel()
    .request<T>(slot, payload)
    .then((r) => r.value);
  shared.set(slot, { input: payload.input, promise });
  // A failed request is not reused, so the next render retries it.
  promise.catch(() => shared.get(slot)?.promise === promise && shared.delete(slot));
  return promise;
}

/**
 * Runs `compute` lazily whenever `key` changes (by identity). `enabled = false` keeps it idle.
 * A version counter discards stale results; pending timers are cancelled on every new key.
 */
export function useLazy<T>(key: unknown, compute: () => T | Promise<T>, enabled = true): Lazy<T> {
  // The state remembers which key it belongs to: in the render right after the key changes (before
  // the effect below runs) the old value would otherwise be painted next to the new inputs.
  const [state, setState] = useState<{ key: unknown; lazy: Lazy<T> }>({ key: undefined, lazy: { status: 'idle' } });
  const version = useRef(0);
  const computeRef = useRef(compute);
  computeRef.current = compute;

  useEffect(() => {
    const v = ++version.current;
    if (!enabled || key == null) {
      setState({ key, lazy: { status: 'idle' } });
      return;
    }
    setState((s) => (s.key === key && s.lazy.status === 'pending' ? s : { key, lazy: { status: 'pending' } }));
    const fail = (err: unknown) => {
      // Superseded: a newer input for the same analysis is already on its way; stay pending.
      if (err instanceof Superseded || v !== version.current) return;
      console.error(err);
      setState({ key, lazy: { status: 'error', message: err instanceof Error ? err.message : String(err) } });
    };
    const timer = window.setTimeout(() => {
      if (v !== version.current) return;
      try {
        Promise.resolve(computeRef.current()).then((value) => {
          if (v === version.current) setState({ key, lazy: { status: 'done', value } });
        }, fail);
      } catch (err) {
        fail(err);
      }
    }, DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [key, enabled]);

  if (state.key !== key) return enabled && key != null ? { status: 'pending' } : { status: 'idle' };
  return state.lazy;
}
