import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useApp } from '../store';
import { loadSiteData } from '../data/load';
import { decodeHash, encodeHash } from './hash';
import { MapView, mapCtl, type DrawMode } from './MapView';
import { ComplianceChip, EnvelopeSection, Issues, OptionsSection, PermittedSection, PlotSection } from './sections';
import { EXAMPLE_PLOT } from './format';

const STEPS = [
  { id: 'plot', label: 'Plot' },
  { id: 'permitted', label: 'Permitted' },
  { id: 'envelope', label: 'Envelope' },
  { id: 'options', label: 'Options' },
] as const;
type StepId = (typeof STEPS)[number]['id'];

function useIsMobile() {
  const q = '(max-width: 899px)';
  const [m, setM] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const on = () => setM(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return m;
}

function useDrawMode() {
  const [mode, setMode] = useState<DrawMode>(mapCtl.mode);
  useEffect(() => {
    mapCtl.listeners.add(setMode);
    return () => void mapCtl.listeners.delete(setMode);
  }, []);
  return mode;
}

export function App() {
  const mobile = useIsMobile();
  const [showMassing, setShowMassing] = useState(true);
  const [step, setStep] = useState<StepId>('plot');
  const panelRef = useRef<HTMLDivElement>(null);
  const plot = useApp((s) => s.plot);

  // Boot: restore the hash, load site data.
  useEffect(() => {
    const saved = decodeHash(window.location.hash);
    if (Object.keys(saved).length) useApp.getState().hydrate(saved);
    let alive = true;
    loadSiteData().then((d) => {
      if (!alive) return;
      useApp.getState().setData(d);
      document.body.dataset.siteData = d.missing.length ? 'partial' : '1';
    });
    return () => {
      alive = false;
    };
  }, []);

  // Keep the hash in step with the inputs.
  useEffect(
    () =>
      useApp.subscribe((s, p) => {
        if (
          s.plot !== p.plot ||
          s.buildingType !== p.buildingType ||
          s.widthOverrides !== p.widthOverrides ||
          s.disabledRules !== p.disabledRules ||
          s.farBonusPct !== p.farBonusPct ||
          s.design !== p.design ||
          s.regime !== p.regime
        ) {
          history.replaceState(null, '', encodeHash(s));
        }
      }),
    [],
  );

  // Desktop: highlight the step whose section is in view.
  useEffect(() => {
    const el = panelRef.current;
    if (!el || mobile) return;
    const on = () => {
      let cur: StepId = 'plot';
      for (const s of STEPS) {
        const sec = el.querySelector<HTMLElement>(`#${s.id}`);
        if (sec && sec.offsetTop - el.offsetTop <= el.scrollTop + 120) cur = s.id;
      }
      setStep(cur);
    };
    el.addEventListener('scroll', on, { passive: true });
    return () => el.removeEventListener('scroll', on);
  }, [mobile]);

  const goStep = (id: StepId) => {
    setStep(id);
    if (!mobile) {
      const el = panelRef.current;
      const sec = el?.querySelector<HTMLElement>(`#${id}`);
      if (el && sec) el.scrollTo({ top: sec.offsetTop - el.offsetTop, behavior: 'smooth' });
    } else {
      panelRef.current?.scrollTo({ top: 0 });
    }
  };

  const sections: Record<StepId, ReactNode> = {
    plot: <PlotSection />,
    permitted: <PermittedSection />,
    envelope: <EnvelopeSection />,
    options: <OptionsSection />,
  };

  const stepPills = (
    <nav aria-label="Steps" className="flex items-center gap-1">
      {STEPS.map((s, i) => (
        <button
          key={s.id}
          onClick={() => goStep(s.id)}
          aria-current={step === s.id ? 'step' : undefined}
          className={`flex h-8 items-center gap-1.5 rounded-full pl-1.5 pr-3 text-[13px] font-medium transition-colors ${
            step === s.id ? 'bg-[var(--c-ink)] text-white' : 'text-[var(--c-ink-2)] hover:bg-[var(--c-ground)]'
          }`}
        >
          <span
            className={`num flex h-5 w-5 items-center justify-center rounded-full text-[11px] ${
              step === s.id ? 'bg-white text-[var(--c-ink)]' : 'bg-[var(--c-ground)] text-[var(--c-ink-2)]'
            }`}
          >
            {i + 1}
          </span>
          {s.label}
        </button>
      ))}
    </nav>
  );

  return (
    <div className="flex h-full flex-col">
      <TopBar steps={mobile ? null : stepPills} plotSet={!!plot} />
      {mobile ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="relative flex h-[55%] flex-none flex-col">
            <div className="min-h-0 flex-1">
              <MapView showMassing={showMassing} />
            </div>
            <MapBar showMassing={showMassing} setShowMassing={setShowMassing} compact />
          </div>
          <div className="flex min-h-0 flex-1 flex-col rounded-t-2xl border-t border-[var(--c-line)] bg-[var(--c-bg)] shadow-[0_-8px_24px_rgba(40,30,20,.10)]" data-testid="panel">
            <div className="flex-none overflow-x-auto border-b border-[var(--c-line)] px-3 py-2">{stepPills}</div>
            <div ref={panelRef} className="min-h-0 flex-1 overflow-y-auto">
              <Issues />
              {sections[step]}
            </div>
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1">
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="relative min-h-0 flex-1">
              <MapView showMassing={showMassing} />
            </div>
            <MapBar showMassing={showMassing} setShowMassing={setShowMassing} />
          </div>
          <aside
            ref={panelRef}
            data-testid="panel"
            aria-label="Study panel"
            className="relative w-[clamp(420px,40vw,600px)] flex-none overflow-y-auto border-l border-[var(--c-line)] bg-[var(--c-bg)]"
          >
            <Issues />
            {STEPS.map((s) => (
              <div key={s.id}>{sections[s.id]}</div>
            ))}
            <p className="px-7 pb-8 text-[11.5px] leading-relaxed text-[var(--c-muted)]">
              A first study, not a permit opinion. Rules follow the Bangkok Comprehensive Plan B.E. 2556 and the Building Control Act ministerial regulations; special-area ordinances and EIA thresholds are flagged, not resolved. Check
              with the district office before you commit.
            </p>
          </aside>
        </div>
      )}
    </div>
  );
}

function TopBar({ steps, plotSet }: { steps: ReactNode; plotSet: boolean }) {
  const area = useApp((s) => s.result?.totals?.plotAreaM2);
  const zone = useApp((s) => s.site.zone);
  const road = useApp((s) => s.roadRows[0]);
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
    } catch {
      window.prompt('Copy this link', window.location.href);
    }
    window.setTimeout(() => setCopied(false), 1800);
  };
  return (
    <header className="flex h-[52px] flex-none items-center gap-4 border-b border-[var(--c-line)] bg-[var(--c-surface)] px-4">
      <div className="flex min-w-0 items-center gap-3">
        <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden className="flex-none">
          <path d="M3 18.5L11 3l8 15.5z" fill="none" stroke="var(--c-ink)" strokeWidth="1.6" strokeLinejoin="round" />
          <path d="M3 18.5h16" stroke="var(--c-plot)" strokeWidth="2" strokeLinecap="round" />
        </svg>
        <div className="min-w-0 leading-tight">
          <div className="text-[13.5px] font-semibold">Plot envelope study</div>
          <div className="num truncate text-[11.5px] text-[var(--c-muted)]">
            {plotSet
              ? [road ? road.name_en || road.name : null, zone ? `zone ${zone.code}` : null, area ? `${Math.round(area).toLocaleString('en-US')} m²` : null].filter(Boolean).join(', ')
              : 'Bangkok, zone ย.10'}
          </div>
        </div>
      </div>
      <div className="flex flex-1 justify-center">{steps}</div>
      <div className="flex flex-none items-center gap-2">
        <div className="hidden lg:block">
          <ComplianceChip />
        </div>
        <button className="btn" onClick={copy} disabled={!plotSet}>
          {copied ? 'Link copied' : 'Copy link'}
        </button>
      </div>
    </header>
  );
}

function MapBar({ showMassing, setShowMassing, compact }: { showMassing: boolean; setShowMassing(v: boolean): void; compact?: boolean }) {
  const mode = useDrawMode();
  const plot = useApp((s) => s.plot);
  const data = useApp((s) => s.data);
  const regime = useApp((s) => s.regime);
  const setRegime = useApp((s) => s.setRegime);
  const hasEnv = useApp((s) => !!s.result?.envelopes);
  const ms = useApp((s) => s.computeMs);
  const caption =
    mode === 'draw'
      ? 'Click each corner of the plot. Click the first corner again to close it.'
      : mode === 'edit'
        ? 'Drag a corner to move it, drag a midpoint to add one. Changes recompute as you drag.'
        : 'Blue is the space the law allows; tan is the selected option. Right-drag or Ctrl-drag to turn, scroll to zoom.';
  return (
    <div className="flex-none border-t border-[var(--c-line)] bg-[var(--c-surface)] px-3 py-2">
      <div className="flex items-center gap-2 overflow-x-auto">
        <button className="btn" aria-pressed={mode === 'draw'} onClick={() => (mode === 'draw' ? mapCtl.cancelDraw() : mapCtl.startDraw())}>
          {mode === 'draw' ? 'Cancel' : 'Draw plot'}
        </button>
        <button className="btn" aria-pressed={mode === 'edit'} onClick={mapCtl.startEdit} disabled={!plot}>
          Edit
        </button>
        <button className="btn" onClick={mapCtl.clear} disabled={!plot}>
          Clear
        </button>
        <button className="btn" onClick={() => useApp.getState().setPlot(EXAMPLE_PLOT)} disabled={!data}>
          {compact ? 'Example' : 'Load example plot'}
        </button>
        <span className="mx-1 h-5 w-px flex-none bg-[var(--c-line)]" aria-hidden />
        <div className="seg flex-none" role="group" aria-label="Envelope regime">
          <button aria-pressed={regime === 'lowrise'} onClick={() => setRegime('lowrise')} disabled={!hasEnv}>
            Below 23 m
          </button>
          <button aria-pressed={regime === 'highrise'} onClick={() => setRegime('highrise')} disabled={!hasEnv}>
            High-rise
          </button>
        </div>
        <label className="ml-1 flex flex-none items-center gap-1.5 text-[13px] text-[var(--c-ink-2)]">
          <input type="checkbox" checked={showMassing} onChange={(e) => setShowMassing(e.target.checked)} className="h-4 w-4 accent-[var(--c-ink)]" />
          Massing
        </label>
      </div>
      {!compact && (
        <p className="mt-1.5 flex justify-between gap-4 text-[12px] text-[var(--c-muted)]">
          <span>{data ? caption : 'Loading buildings, roads and zones…'}</span>
          {plot && ms > 0 && <span className="num flex-none">Computed in {ms < 1 ? '<1' : Math.round(ms)} ms</span>}
        </p>
      )}
    </div>
  );
}
