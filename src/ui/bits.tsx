import type { ReactNode } from 'react';
import type { CheckStatus } from '../engine';

export const STATUS_COLOUR: Record<CheckStatus, string> = {
  pass: 'var(--c-comply)',
  warn: 'var(--c-settle)',
  fail: 'var(--c-fail)',
};
export const STATUS_LABEL: Record<CheckStatus, string> = { pass: 'Complies', warn: 'To settle', fail: 'Fails' };

export function StatusIcon({ status }: { status: CheckStatus }) {
  const c = STATUS_COLOUR[status];
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-label={STATUS_LABEL[status]} role="img" className="mt-px flex-none">
      <circle cx="8" cy="8" r="7.25" fill="none" stroke={c} strokeWidth="1.5" />
      {status === 'pass' && <path d="M4.8 8.2l2.1 2.1 4.3-4.6" fill="none" stroke={c} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />}
      {status === 'fail' && <path d="M5.5 5.5l5 5m0-5l-5 5" fill="none" stroke={c} strokeWidth="1.6" strokeLinecap="round" />}
      {status === 'warn' && (
        <>
          <path d="M8 4.4v4.4" stroke={c} strokeWidth="1.6" strokeLinecap="round" />
          <circle cx="8" cy="11.3" r="0.95" fill={c} />
        </>
      )}
    </svg>
  );
}

export function Section({ id, title, lead, children, right }: { id: string; title: string; lead?: ReactNode; children: ReactNode; right?: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className="scroll-mt-14 border-b border-[var(--c-line)] px-5 py-6 last:border-b-0 md:px-7">
      <div className="mb-4 flex items-start justify-between gap-4">
        <div>
          <h2 id={`${id}-h`} className="text-[19px] font-semibold tracking-[-0.01em]">
            {title}
          </h2>
          {lead && <p className="mt-1 max-w-[62ch] text-[13px] text-[var(--c-muted)]">{lead}</p>}
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}

export function Stat({ label, value, unit, sub, testId }: { label: string; value: string; unit?: string; sub?: ReactNode; testId?: string }) {
  return (
    <div className="min-w-0 rounded-lg border border-[var(--c-line)] bg-[var(--c-surface)] px-3 py-2.5">
      <div className="text-[12px] text-[var(--c-muted)]">{label}</div>
      <div className="num mt-0.5 truncate text-[20px] font-semibold tracking-[-0.01em]" data-testid={testId}>
        {value}
        {unit && <span className="ml-1 text-[13px] font-medium text-[var(--c-ink-2)]">{unit}</span>}
      </div>
      {sub && <div className="mt-0.5 text-[11.5px] leading-snug text-[var(--c-muted)]">{sub}</div>}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-lg border border-dashed border-[var(--c-line-strong)] px-4 py-5 text-[13px] text-[var(--c-muted)]">{children}</p>;
}
