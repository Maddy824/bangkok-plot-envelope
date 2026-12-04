// Lazy analyses (limits ranking, road-width sensitivity) are slower than one engine run, so they
// start only after the inputs have been still for a moment, run when the browser is idle, and any
// result that arrives after a newer input is thrown away.
import { useEffect, useRef, useState } from 'react';

export type Lazy<T> = { status: 'idle' } | { status: 'pending' } | { status: 'done'; value: T } | { status: 'error'; message: string };

const DEBOUNCE_MS = 250;

type IdleWindow = Window & {
  requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  cancelIdleCallback?: (id: number) => void;
};

function idle(cb: () => void): () => void {
  const w = window as IdleWindow;
  if (w.requestIdleCallback && w.cancelIdleCallback) {
    const id = w.requestIdleCallback(cb, { timeout: 1000 });
    return () => w.cancelIdleCallback!(id);
  }
  const id = window.setTimeout(cb, 0);
  return () => window.clearTimeout(id);
}

/**
 * Runs `compute` lazily whenever `key` changes (by identity). `enabled = false` keeps it idle.
 * A version counter discards stale results; pending timers are cancelled on every new key.
 */
export function useLazy<T>(key: unknown, compute: () => T, enabled = true): Lazy<T> {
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
    let cancelIdle: (() => void) | null = null;
    const timer = window.setTimeout(() => {
      cancelIdle = idle(() => {
        if (v !== version.current) return;
        try {
          const value = computeRef.current();
          if (v === version.current) setState({ key, lazy: { status: 'done', value } });
        } catch (err) {
          console.error(err);
          if (v === version.current) setState({ key, lazy: { status: 'error', message: err instanceof Error ? err.message : String(err) } });
        }
      });
    }, DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      cancelIdle?.();
    };
  }, [key, enabled]);

  if (state.key !== key) return enabled && key != null ? { status: 'pending' } : { status: 'idle' };
  return state.lazy;
}
