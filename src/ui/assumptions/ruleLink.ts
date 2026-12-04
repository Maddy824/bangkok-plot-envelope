// "Go to rule R13" from anywhere in the panel: the Rules section listens and scrolls its row into view.
// On phones only one part is mounted at a time, so the Rules tab is opened first and the request waits.
import { useEffect, useRef } from 'react';

let pending: string | null = null;
const listeners = new Set<(id: string) => void>();

export function focusRule(id: string) {
  pending = id;
  if (!document.getElementById('rules')) document.querySelector<HTMLButtonElement>('[data-testid="part-rules"]')?.click();
  for (const f of listeners) f(id);
}

/** The Rules section calls this; `onFocus` runs for each request, including one made before it mounted. */
export function useRuleFocus(onFocus: (id: string) => void) {
  const ref = useRef(onFocus);
  ref.current = onFocus;
  useEffect(() => {
    const f = (id: string) => {
      pending = null;
      ref.current(id);
    };
    listeners.add(f);
    if (pending) f(pending);
    return () => {
      listeners.delete(f);
    };
  }, []);
}
