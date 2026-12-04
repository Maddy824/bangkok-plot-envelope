// "Share study": a header button that opens the printable study sheet over the app.
// The sheet itself is loaded on first use, so it adds nothing to the first screen.
import { lazy, Suspense, useCallback, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import './report.css';

const Report = lazy(() => import('./Report'));

export function ShareStudyButton({ disabled, showMassing }: { disabled?: boolean; showMassing: boolean }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => {
    setOpen(false);
    btn.current?.focus();
  }, []);
  return (
    <>
      <button ref={btn} className="btn !px-2 sm:!px-3" onClick={() => setOpen(true)} disabled={disabled} aria-haspopup="dialog" data-testid="share-study">
        Share study
      </button>
      {open &&
        createPortal(
          <Suspense
            fallback={
              <div className="rp-root">
                <p className="rp-boot">Preparing the study sheet…</p>
              </div>
            }
          >
            <Report onClose={close} showMassing={showMassing} />
          </Suspense>,
          document.body,
        )}
    </>
  );
}
