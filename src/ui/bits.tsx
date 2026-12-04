import type { ReactNode } from 'react';
import type { CheckStatus } from '../engine';

export const STATUS_COLOUR: Record<CheckStatus, string> = {
  pass: 'var(--c-pass)',
  warn: 'var(--c-check)',
  fail: 'var(--c-fail)',
};
export const STATUS_LABEL: Record<CheckStatus, string> = { pass: 'Passes', warn: 'Needs a check', fail: 'Fails' };

export function StatusIcon({ status }: { status: CheckStatus }) {
  const c = STATUS_COLOUR[status];
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-label={STATUS_LABEL[status]} role="img" className="mt-[2px] flex-none">
      {status === 'pass' && (
        <>
          <rect x="0.75" y="0.75" width="14.5" height="14.5" rx="3" fill={c} />
          <path d="M4.6 8.3l2.2 2.2 4.6-4.9" fill="none" stroke="#fff" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
        </>
      )}
      {status === 'fail' && (
        <>
          <rect x="0.75" y="0.75" width="14.5" height="14.5" rx="3" fill={c} />
          <path d="M5.3 5.3l5.4 5.4m0-5.4l-5.4 5.4" fill="none" stroke="#fff" strokeWidth="1.7" strokeLinecap="round" />
        </>
      )}
      {status === 'warn' && (
        <>
          <rect x="1.25" y="1.25" width="13.5" height="13.5" rx="3" fill="var(--c-check-soft)" stroke={c} strokeWidth="1.5" />
          <path d="M8 4.4v4.3" stroke={c} strokeWidth="1.7" strokeLinecap="round" />
          <circle cx="8" cy="11.3" r="1" fill={c} />
        </>
      )}
    </svg>
  );
}

export function Section({ id, title, lead, children, right }: { id: string; title: string; lead?: ReactNode; children: ReactNode; right?: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className="scroll-mt-12 border-b border-[var(--c-line)] px-5 pb-8 pt-7 last:border-b-0 md:px-7">
      <div className="mb-5 flex items-start justify-between gap-4">
        <div>
          <h2 id={`${id}-h`} className="cond text-[24px] font-semibold leading-tight">
            {title}
          </h2>
          {lead && <p className="mt-1.5 max-w-[60ch] text-[13.5px] leading-relaxed text-[var(--c-muted)]">{lead}</p>}
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}

export function SubHead({ children, right, id }: { children: ReactNode; right?: ReactNode; id?: string }) {
  return (
    <div className="mb-2 flex items-baseline justify-between gap-3">
      <h3 id={id} className="text-[14px] font-semibold">
        {children}
      </h3>
      {right}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-md border border-dashed border-[var(--c-line-strong)] px-4 py-5 text-[13px] leading-relaxed text-[var(--c-muted)]">{children}</p>;
}

/** A horizontal meter: `value` of `max`, optional cap marker. */
export function Meter({ value, max, colour = 'var(--c-ink)', label }: { value: number; max: number; colour?: string; label: string }) {
  const pct = max > 0 ? Math.max(0, Math.min(1, value / max)) * 100 : 0;
  return (
    <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={Number(value.toFixed(2))} className="relative h-2 overflow-hidden rounded-[2px] bg-[var(--c-ground)]">
      <div className="absolute inset-y-0 left-0 rounded-[2px]" style={{ width: `${pct}%`, background: colour }} />
    </div>
  );
}

export function Skeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-2.5" aria-hidden>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skel h-9" style={{ width: `${100 - i * 9}%` }} />
      ))}
    </div>
  );
}
