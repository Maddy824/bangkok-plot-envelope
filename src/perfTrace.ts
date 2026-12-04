// Opt-in User Timing breadcrumbs for the browser performance diagnosis. No work or
// retained timing entries in ordinary sessions; Playwright enables this before boot.
function enabled() {
  return typeof window !== 'undefined' && (window as Window & { __perfTrace?: boolean }).__perfTrace === true;
}

export function perfMark(name: string, detail?: unknown) {
  if (enabled()) performance.mark('app:' + name, { detail });
}

export function perfStart(): number | undefined {
  return enabled() ? performance.now() : undefined;
}

export function perfEnd(name: string, start: number | undefined, detail?: unknown) {
  if (start !== undefined) performance.measure('app:' + name, { start, end: performance.now(), detail });
}
