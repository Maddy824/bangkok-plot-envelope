import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useApp } from '../store';
import { loadSiteData } from '../data/load';
import { encodeHash, readHash } from './hash';
import { MapView, mapCtl, useDrawMode } from './MapView';
import { Issues, RulesSection, SchemesSection, SiteSection, StatusChip, VolumeSection, Welcome } from './sections';
import { EXAMPLE_PLOT } from './format';
import { AssumptionsSection } from './assumptions/AssumptionsSection';
import { SunControl } from './sun/SunControl';
import { ShareStudyButton } from './report';

// The panel follows the order a developer works in: the land, the law, the volume, the schemes.
const PARTS = [
  { id: 'site', label: 'Plot and road' },
  { id: 'rules', label: 'Rules' },
  { id: 'volume', label: 'Volume' },
  { id: 'schemes', label: 'Schemes' },
  { id: 'assumptions', label: 'Assumptions' },
] as const;
type PartId = (typeof PARTS)[number]['id'];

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

export function App() {
  const mobile = useIsMobile();
  const [showMassing, setShowMassing] = useState(true);
  const [part, setPart] = useState<PartId>('site');
  const panelRef = useRef<HTMLDivElement>(null);
  const plot = useApp((s) => s.plot);

  // Boot: restore the hash, load site data.
  useEffect(() => {
    const { saved, problem } = readHash(window.location.hash);
    if (Object.keys(saved).length) useApp.getState().hydrate(saved);
    if (problem) useApp.getState().setDrawMessage(problem);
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
          s.regime !== p.regime ||
          s.unitMix !== p.unitMix
        ) {
          history.replaceState(null, '', encodeHash(s));
        }
      }),
    [],
  );

  // A new plot starts the panel at the top.
  useEffect(() => {
    if (!plot) setPart('site');
  }, [plot]);

  // Desktop: highlight the part in view.
  useEffect(() => {
    const el = panelRef.current;
    if (!el || mobile || !plot) return;
    const on = () => {
      let cur: PartId = 'site';
      for (const s of PARTS) {
        const sec = el.querySelector<HTMLElement>(`#${s.id}`);
        if (sec && sec.offsetTop - el.offsetTop <= el.scrollTop + 80) cur = s.id;
      }
      setPart(cur);
    };
    el.addEventListener('scroll', on, { passive: true });
    return () => el.removeEventListener('scroll', on);
  }, [mobile, plot]);

  const goPart = (id: PartId) => {
    setPart(id);
    const el = panelRef.current;
    if (!mobile) {
      const sec = el?.querySelector<HTMLElement>(`#${id}`);
      if (el && sec) el.scrollTo({ top: sec.offsetTop - el.offsetTop - 41, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    } else {
      el?.scrollTo({ top: 0 });
    }
  };

  const sections: Record<PartId, ReactNode> = {
    site: <SiteSection />,
    rules: <RulesSection />,
    volume: <VolumeSection />,
    schemes: <SchemesSection />,
    assumptions: <AssumptionsSection />,
  };

  const tabs = (
    <nav aria-label="Study parts" className="tabs overflow-x-auto border-b border-[var(--c-line)] bg-[var(--c-bg)] px-3 md:px-5">
      {PARTS.map((s) => (
        <button key={s.id} onClick={() => goPart(s.id)} aria-current={part === s.id ? 'true' : undefined} data-testid={`part-${s.id}`}>
          {s.label}
        </button>
      ))}
    </nav>
  );

  const panelBody = !plot ? (
    <Welcome />
  ) : mobile ? (
    <>
      <Issues />
      {sections[part]}
    </>
  ) : (
    <>
      <Issues />
      {PARTS.map((s) => (
        <div key={s.id}>{sections[s.id]}</div>
      ))}
      <Disclaimer />
    </>
  );

  const map = (
    <div className="relative min-h-0 flex-1">
      <MapView showMassing={showMassing} />
      <MapTools showMassing={showMassing} setShowMassing={setShowMassing} compact={mobile} />
      <SunControl showMassing={showMassing} compact={mobile} />
    </div>
  );

  return (
    <div className="flex h-full flex-col">
      <a href="#panel" className="sr-only-focusable btn absolute left-2 top-2 z-50">
        Skip to the study panel
      </a>
      <TopBar plotSet={!!plot} showMassing={showMassing} />
      {mobile ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="relative flex h-[52%] flex-none flex-col">{map}</div>
          <div id="panel" className="flex min-h-0 flex-1 flex-col border-t border-[var(--c-line-strong)] bg-[var(--c-bg)]" data-testid="panel">
            {plot && <div className="flex-none">{tabs}</div>}
            <div ref={panelRef} className="min-h-0 flex-1 overflow-y-auto">
              {panelBody}
            </div>
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1">
          <aside
            id="panel"
            ref={panelRef}
            data-testid="panel"
            aria-label="Study panel"
            className="relative w-[clamp(450px,40vw,620px)] flex-none overflow-y-auto border-r border-[var(--c-line-strong)] bg-[var(--c-bg)]"
          >
            {plot && <div className="sticky top-0 z-10">{tabs}</div>}
            {panelBody}
          </aside>
          <div className="flex min-w-0 flex-1 flex-col">{map}</div>
        </div>
      )}
    </div>
  );
}

function Disclaimer() {
  return (
    <p className="px-7 pb-10 pt-2 text-[12px] leading-relaxed text-[var(--c-muted)]">
      A first feasibility study, not a permit opinion. The rules follow the Bangkok Comprehensive Plan B.E. 2556 and the Building Control Act ministerial regulations. Special-area ordinances, airport heights and EIA
      thresholds are flagged, not resolved. Confirm with the district office before you commit.
    </p>
  );
}

function TopBar({ plotSet, showMassing }: { plotSet: boolean; showMassing: boolean }) {
  const area = useApp((s) => s.result?.totals?.plotAreaM2);
  const settled = useApp((s) => s.resultVersion === s.inputVersion && !!s.result);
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
  const where = plotSet ? [road ? road.name_en || road.name : null, zone?.code ?? null, area ? `${Math.round(area).toLocaleString('en-US')} m²` : null].filter(Boolean) : [];
  return (
    <header className="flex h-[52px] flex-none items-center gap-2 border-b border-[var(--c-line-strong)] bg-[var(--c-surface)] px-2 sm:gap-4 sm:px-4">
      <div className="flex min-w-0 items-center gap-2.5">
        <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden className="flex-none">
          <path d="M3 20.5h18" stroke="var(--c-accent)" strokeWidth="2.2" strokeLinecap="round" />
          <path d="M5 20.5V9l6-4.5v16M11 20.5V8.5l8 4v8" fill="none" stroke="var(--c-ink)" strokeWidth="1.6" strokeLinejoin="round" />
        </svg>
        <div className="flex min-w-0 items-baseline gap-2.5 leading-tight">
          <span className="cond text-[17px] font-semibold">Plot Envelope</span>
          <span className="hidden text-[12.5px] text-[var(--c-muted)] sm:inline">Bangkok ย.10</span>
        </div>
        {where.length > 0 && (
          <span className="num ml-2 hidden min-w-0 truncate border-l border-[var(--c-line)] pl-3 text-[12.5px] text-[var(--c-ink-2)] md:inline">{where.join(', ')}</span>
        )}
      </div>
      <div className="flex-1" />
      <div className="flex flex-none items-center gap-2">
        <div className="hidden lg:block">
          <StatusChip />
        </div>
        <button className="btn !px-2 sm:!px-3" onClick={copy} disabled={!plotSet}>
          {copied ? 'Link copied' : 'Copy link'}
        </button>
        <ShareStudyButton disabled={!plotSet || !settled} showMassing={showMassing} />
      </div>
    </header>
  );
}

/** Tools float on the map: drawing on the left, what is shown on the right, a one-line hint below. */
function MapTools({ showMassing, setShowMassing, compact }: { showMassing: boolean; setShowMassing(v: boolean): void; compact?: boolean }) {
  const mode = useDrawMode();
  const plot = useApp((s) => s.plot);
  const data = useApp((s) => s.data);
  const regime = useApp((s) => s.regime);
  const setRegime = useApp((s) => s.setRegime);
  const hasEnv = useApp((s) => !!s.result?.envelopes);
  const ms = useApp((s) => s.computeMs);
  const hint =
    mode === 'draw'
      ? 'Click each corner of the plot. Click the first corner again to finish.'
      : mode === 'edit'
        ? 'Drag a corner to move it, or a midpoint to add one. Results follow as you drag.'
        : plot
          ? 'Right-drag or Ctrl-drag to turn the view, scroll to zoom.'
          : data
            ? 'Zone ย.10 is outlined with a dashed line.'
            : 'Loading buildings, roads and zones…';
  return (
    <>
      {/* On phones the tools sit at the bottom of the map, clear of the scheme label and the zoom controls. */}
      <div className={`pointer-events-none absolute flex flex-wrap justify-between gap-2 ${compact ? 'bottom-3 left-3 right-14 items-end' : 'inset-x-3 top-3 items-start'}`}>
        <div className="pointer-events-auto flex flex-wrap items-center gap-1.5 rounded-lg border border-[var(--c-line-strong)] bg-[var(--c-surface)]/95 p-1.5 shadow-[0_2px_8px_rgba(20,32,41,.12)]" role="toolbar" aria-label="Plot drawing">
          <button className="btn" aria-pressed={mode === 'draw'} onClick={() => (mode === 'draw' ? mapCtl.cancelDraw() : mapCtl.startDraw())} disabled={!data}>
            {mode === 'draw' ? 'Cancel' : plot ? 'Redraw' : 'Draw plot'}
          </button>
          <button className="btn" aria-pressed={mode === 'edit'} onClick={mapCtl.startEdit} disabled={!plot}>
            Edit corners
          </button>
          <button className="btn" onClick={mapCtl.clear} disabled={!plot}>
            Clear
          </button>
          {!compact && (
            <button className="btn" onClick={() => useApp.getState().setPlot(EXAMPLE_PLOT)} disabled={!data}>
              Example plot
            </button>
          )}
        </div>
        {plot && (
          <div className="pointer-events-auto flex items-center gap-2 rounded-lg border border-[var(--c-line-strong)] bg-[var(--c-surface)]/95 p-1.5 shadow-[0_2px_8px_rgba(20,32,41,.12)]">
            <div className="seg" role="group" aria-label="Volume shown">
              <button aria-pressed={regime === 'lowrise'} onClick={() => setRegime('lowrise')} disabled={!hasEnv}>
                Under 23 m
              </button>
              <button aria-pressed={regime === 'highrise'} onClick={() => setRegime('highrise')} disabled={!hasEnv}>
                High-rise
              </button>
            </div>
            <label className="flex items-center gap-1.5 pr-1.5 text-[13px] text-[var(--c-ink-2)]">
              <input type="checkbox" checked={showMassing} onChange={(e) => setShowMassing(e.target.checked)} className="h-4 w-4 accent-[var(--c-accent)]" />
              Scheme
            </label>
          </div>
        )}
      </div>
      {!compact && (
        <p className="pointer-events-none absolute bottom-10 left-3 flex max-w-[calc(100%-80px)] gap-3 rounded-md bg-[var(--c-ink)]/85 px-2.5 py-1.5 text-[12px] text-white" aria-live="polite">
          <span>{hint}</span>
          {plot && ms > 0 && <span className="num flex-none opacity-70">{ms < 1 ? '<1' : Math.round(ms)} ms</span>}
        </p>
      )}
    </>
  );
}
