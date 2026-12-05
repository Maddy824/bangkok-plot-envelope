// "Share study": a header button that opens the printable study sheet over the app.
// The sheet itself is loaded on first use, so it adds nothing to the first screen.
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { pauseSunPlayback } from '../sun/bridge';
import { LoadBoundary } from '../LoadBoundary';

const Report = lazy(() => import('./Report'));

export function ShareStudyButton({ disabled, showMassing }: { disabled?: boolean; showMassing: boolean }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => {
    setOpen(false);
    requestAnimationFrame(() => btn.current?.focus());
  }, []);
  useEffect(() => {
    if (!open) return;
    const root = document.getElementById('root');
    if (root) root.inert = true;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', onKey);
    return () => { if (root) root.inert = false; window.removeEventListener('keydown', onKey); };
  }, [open, close]);
  return (
    <>
      <button ref={btn} className="btn !px-2 sm:!px-3" onClick={() => { pauseSunPlayback(); setOpen(true); }} disabled={disabled} aria-haspopup="dialog" data-testid="share-study">
        Share study
      </button>
      {open &&
        createPortal(
          <LoadBoundary fallback={<div className="fixed inset-0 z-[1000] grid place-content-center gap-3 bg-[var(--c-ground)] p-4" role="alert">
            <p>The study sheet could not load. Close it and reload the page to try again.</p>
            <button className="btn" onClick={close} autoFocus>Close study</button>
          </div>}>
          <Suspense
            fallback={
              <div className="fixed inset-0 z-[1000] grid place-content-center bg-[var(--c-ground)]" role="status">
                <p className="text-sm">Preparing the study sheet…</p>
                <button className="btn mt-3" onClick={close} autoFocus>Cancel</button>
              </div>
            }
          >
            <Report onClose={close} showMassing={showMassing} />
          </Suspense></LoadBoundary>,
          document.body,
        )}
    </>
  );
}
