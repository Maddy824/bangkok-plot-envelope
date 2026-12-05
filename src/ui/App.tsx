import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { useApp, type DesignId } from '../store';
import { loadSiteData } from '../data/load';
import { encodeHash, restoreHash } from './hash';
import { MapView, mapCtl, useDrawMode } from './MapView';
import { Issues, RulesSection, SchemesSection, SiteSection, StatusChip, VolumeSection, Welcome } from './sections';
import { EXAMPLE_PLOT, heightPlaneCaption } from './format';
import { selectableConcept, fittingOptionsMessage } from './schemeOptions';
import { AssumptionsSection } from './assumptions/AssumptionsSection';
const SunControl = lazy(() => import('./sun/SunControl').then(m => ({ default: m.SunControl })));
import { ShareStudyButton } from './report';
import { LoadBoundary } from './LoadBoundary';
import { StudySummary } from './StudySummary';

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
  const panelHeaderRef = useRef<HTMLDivElement>(null);
  const plot = useApp((s) => s.plot);

  // Boot: restore the hash, load site data.
  useEffect(() => {
    const restore = () => {
      const { saved, problem } = restoreHash(window.location.hash);
      useApp.getState().hydrate(saved);
      useApp.getState().setDrawMessage(problem);
      setPart('site');
    };
    restore();
    window.addEventListener('hashchange', restore);
    let alive = true;
    loadSiteData().then((d) => {
      if (!alive) return;
      useApp.getState().setData(d);
      document.body.dataset.siteData = d.missing.length ? 'partial' : '1';
    });
    return () => {
      alive = false;
      window.removeEventListener('hashchange', restore);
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
          s.frontageOverride !== p.frontageOverride ||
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

  // The sticky summary varies with the number of fitting schemes. Keep scroll targets
  // and focus navigation clear of it as it updates.
  useEffect(() => {
    const header = panelHeaderRef.current;
    const panel = panelRef.current;
    if (!header || !panel || mobile) return;
    const measure = () => panel.style.scrollPaddingTop = `${header.offsetHeight}px`;
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    return () => { observer.disconnect(); panel.style.scrollPaddingTop = ''; };
  }, [mobile, !!plot]);

  // Desktop: highlight the part in view.
  useEffect(() => {
    const el = panelRef.current;
    if (!el || mobile || !plot) return;
    const on = () => {
      let cur: PartId = 'site';
      for (const s of PARTS) {
        const sec = el.querySelector<HTMLElement>(`#${s.id}`);
        if (sec && sec.offsetTop - el.offsetTop <= el.scrollTop + (panelHeaderRef.current?.offsetHeight ?? 40) + 39) cur = s.id;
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
      if (el && sec) el.scrollTo({ top: sec.offsetTop - el.offsetTop - (panelHeaderRef.current?.offsetHeight ?? 40), behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    } else {
      el?.scrollTo({ top: 0 });
    }
  };

  const openScheme = (id: DesignId) => {
    useApp.getState().setDesign(id);
    setShowMassing(true);
    goPart('schemes');
    // On a narrow screen the selected card may be below the other options.
    if (mobile) requestAnimationFrame(() => document.querySelector(`[data-testid="scheme-${id}"]`)?.scrollIntoView({ block: 'start' }));
  };

  const sections: Record<PartId, ReactNode> = {
    site: <SiteSection />,
    rules: <RulesSection />,
    volume: <VolumeSection />,
    schemes: <SchemesSection showMassing={showMassing} onShowMassing={() => setShowMassing(true)} />,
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
    <><DataNotice showLoading={false} /><Welcome /></>
  ) : mobile ? (
    <>
      <DataNotice />
      <Issues />
      <ResultNotice />
      {sections[part]}
    </>
  ) : (
    <>
      <DataNotice />
      <Issues />
      <ResultNotice />
      {PARTS.map((s) => (
        <div key={s.id}>{sections[s.id]}</div>
      ))}
      <Disclaimer />
    </>
  );

  const map = (
    <div className="relative min-h-0 flex flex-1 flex-col">
      <div className="relative min-h-0 flex-1"><MapView showMassing={showMassing} />
        {!mobile && <MapTools showMassing={showMassing} setShowMassing={setShowMassing} compact={false} />}
        {!mobile && <OptionalSun showMassing={showMassing} compact={false} />}
      </div>
      {mobile && <MapTools showMassing={showMassing} setShowMassing={setShowMassing} compact />}
      <MapCaption showMassing={showMassing} />
    </div>
  );

  return (
    <div className="flex h-full flex-col">
      <a href="#panel" onClick={e => { e.preventDefault(); document.getElementById('panel')?.focus(); }} className="sr-only-focusable btn absolute left-2 top-2 z-50">
        Skip to the study panel
      </a>
      <TopBar plotSet={!!plot} showMassing={showMassing} />
      {mobile ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="relative flex h-[calc(50%_-_24px)] min-h-0 flex-none flex-col">{map}</div>
          <div id="panel" tabIndex={-1} aria-label="Study panel" className="relative flex min-h-0 flex-1 flex-col border-t border-[var(--c-line-strong)] bg-[var(--c-bg)]" data-testid="panel">
            <div id="sun-mobile-details" className="absolute inset-0 z-30 overflow-y-auto bg-[var(--c-surface)] empty:hidden" />
            {plot && <div className="flex-none"><StudySummary onOpen={openScheme} />{tabs}</div>}
            <div ref={panelRef} className="min-h-0 flex-1 overflow-y-auto">
              {panelBody}
            </div>
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1">
          <aside
            id="panel"
            tabIndex={-1}
            ref={panelRef}
            data-testid="panel"
            aria-label="Study panel"
            className="relative w-[clamp(450px,40vw,620px)] flex-none overflow-y-auto border-r border-[var(--c-line-strong)] bg-[var(--c-bg)]"
          >
            {plot && <div ref={panelHeaderRef} className="sticky top-0 z-10"><StudySummary onOpen={openScheme} />{tabs}</div>}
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
  const settled = useApp((s) => s.resultVersion === s.inputVersion && !!s.result?.ok);
  const zone = useApp((s) => s.site.zone);
  const road = useApp((s) => Object.keys(s.frontageOverride).length ? s.roadRows.find(r=>s.result?.edges.some(e=>e.roadId===r.id || e.frontageSpans?.some(span=>span.roadId===r.id))) : s.roadRows[0]);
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
        <span role="status" className="sr-only">{copied ? 'Link copied' : ''}</span>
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
  const ready = useApp((s) => s.mapStatus === 'ready');
  const unavailable = useApp(s => s.mapStatus === 'unavailable');
  const hasEnv = useApp((s) => !!s.result?.envelopes);
  const ms = useApp((s) => s.computeMs);
  const hint =
    mode === 'draw'
      ? 'Include a side along a public road. Tap or click each corner, then the first corner again to finish.'
      : mode === 'edit'
        ? 'Drag a corner to move it, or a midpoint to add one. Results follow as you drag.'
        : plot
          ? 'Right-drag or Ctrl-drag to turn the view, scroll to zoom.'
          : data
            ? 'Zone ย.10 is outlined with a dashed line.'
            : 'Loading buildings, roads and zones…';
  if (unavailable && !plot) return null;
  return (
    <>
      {/* On phones the tools sit at the bottom of the map, clear of the scheme label and the zoom controls. */}
      <div data-testid="map-tools" className={compact ? "mobile-map-tools flex flex-none items-center gap-2 overflow-x-auto border-t border-[var(--c-line)] bg-[var(--c-surface)] px-2 py-0.5" : "pointer-events-none absolute inset-x-3 top-3 flex flex-wrap items-start justify-between gap-2"}>
        <div className={`pointer-events-auto flex items-center gap-1.5 ${compact ? 'flex-none' : 'flex-wrap rounded-lg border border-[var(--c-line-strong)] bg-[var(--c-surface)]/95 p-1.5 shadow-[0_2px_8px_rgba(20,32,41,.12)]'}`} role="group" aria-label="Plot drawing">
          <button className="btn" aria-pressed={mode === 'draw'} onClick={() => (mode === 'draw' ? mapCtl.cancelDraw() : mapCtl.startDraw())} disabled={!data?.roads || !data?.zones || !ready}>
            {mode === 'draw' ? 'Cancel' : plot ? 'Redraw' : 'Draw plot'}
          </button>
          <button className="btn" aria-pressed={mode === 'edit'} onClick={mapCtl.startEdit} disabled={!plot || !ready}>
            Edit corners
          </button>
          <button className="btn" onClick={() => ready ? mapCtl.clear() : useApp.getState().setPlot(null)} disabled={!plot}>
            Clear
          </button>
          {!compact && (
            <button className="btn" onClick={() => useApp.getState().setPlot(EXAMPLE_PLOT)} disabled={!data?.roads || !data?.zones}>
              Example plot
            </button>
          )}
        </div>
        {compact && <OptionalSun showMassing={showMassing} compact />}
        {plot && (
          <div className={`pointer-events-auto flex items-center gap-2 ${compact ? 'flex-none' : 'rounded-lg border border-[var(--c-line-strong)] bg-[var(--c-surface)]/95 p-1.5 shadow-[0_2px_8px_rgba(20,32,41,.12)]'}`}>
            <div className="seg" role="group" aria-label="Volume shown">
              <button aria-pressed={regime === 'lowrise'} onClick={() => setRegime('lowrise')} disabled={!hasEnv} title="Roof deck below 23 m and GFA below 10,000 m²">
                Low-rise
              </button>
              <button aria-pressed={regime === 'highrise'} onClick={() => setRegime('highrise')} disabled={!hasEnv} title="Roof deck at least 23 m or GFA at least 10,000 m²">
                High-rise / XL
              </button>
            </div>
            <label className="scheme-checkbox flex items-center gap-1.5 pr-1.5 text-[13px] text-[var(--c-ink-2)]">
              <input type="checkbox" checked={showMassing} onChange={(e) => setShowMassing(e.target.checked)} className="h-4 w-4 accent-[var(--c-accent)]" />
              Scheme
            </label>
          </div>
        )}
      </div>
      {compact && mode === 'draw' && <p role="status" className="bg-[var(--c-surface)] px-3 py-1 text-xs">{hint}</p>}
      {!compact && (
        <p className="pointer-events-none absolute bottom-10 left-3 flex max-w-[calc(100%-80px)] gap-3 rounded-md bg-[var(--c-ink)]/85 px-2.5 py-1.5 text-[12px] text-white" aria-live="polite">
          <span>{hint}</span>
          {plot && ms > 0 && <span className="num flex-none opacity-100">{ms < 1 ? '<1' : Math.round(ms)} ms</span>}
        </p>
      )}
    </>
  );
}

function DataNotice({ showLoading = true }: { showLoading?: boolean }) {
  const data = useApp(s => s.data);
  const [retrying, setRetrying] = useState(false);
  const basemapDown = useApp(s => s.basemapDown);
  if (!data) return showLoading ? <p role="status" className="px-5 py-2 text-sm">Loading buildings, roads and zones for central Sukhumvit…</p> : null;
  const missing = [...data.missing, ...(!data.waterways ? ['waterways'] : [])];
  if (!missing.length && !basemapDown) return null;
  const required = !data.zones || !data.roads;
  return <div className="border-b border-[var(--c-line)] bg-[var(--c-check-soft)] px-5 py-2 text-sm">
    {basemapDown && <p role="status" data-testid="basemap-notice">Street map tiles did not load. Use the mapped roads and buildings, or reload to try the street map again.</p>}
    {missing.length > 0 && <><p role="status" data-testid="data-notice">Site data did not load: {missing.join(', ')}. {required ? 'The zoning or road checks cannot run yet.' : 'Context and checks for missing layers are incomplete.'} Retry loading the data.</p>
    <button className="btn mt-2" disabled={retrying} onClick={async () => {
      setRetrying(true);
      const fresh = await loadSiteData();
      // Keep already loaded layers if a different file fails on retry.
      const merged = { ...fresh, buildings: fresh.buildings ?? data.buildings, roads: fresh.roads ?? data.roads, zones: fresh.zones ?? data.zones, stations: fresh.stations ?? data.stations, waterways: fresh.waterways ?? data.waterways };
      merged.missing = ['buildings', 'roads', 'zones', 'stations'].filter(k => !merged[k as 'buildings' | 'roads' | 'zones' | 'stations']);
      useApp.getState().setData(merged);
      document.body.dataset.siteData = merged.missing.length ? 'partial' : '1';
      setRetrying(false);
    }}>{retrying ? 'Loading data…' : 'Retry site data'}</button></>}
  </div>;
}

function ResultNotice() {
  const pending = useApp(s => s.inputVersion !== s.resultVersion);
  const version = useApp(s => s.resultVersion);
  const result = useApp(s => s.result);
  const data = useApp(s => s.data);
  const design = useApp(s => s.design);
  const regime = useApp(s => s.regime);
  const d = result?.designs.find(x => x.id === design);
  return <div role="status" aria-live="polite" aria-atomic="true" data-testid="result-status" className={pending || !result ? 'px-5 py-2 text-sm text-[var(--c-muted)]' : 'sr-only'}>
    {!data || !data.roads || !data.zones ? 'Waiting for site data. Retry loading if it fails.' : pending ? 'Updating the study. Previous results may still be shown.' : result?.ok ? `Study updated. ${regime === 'lowrise' ? 'Low-rise' : 'High-rise / extra-large'} volume. ${fittingOptionsMessage(result.designs)}. ${d && selectableConcept(d) ? 'Scheme '+design+(d.feasible ? '' : ' (conditional, does not fit)')+', '+Math.round(d.gfaM2).toLocaleString('en-US')+' square metres. ' : ''}Revision ${version}.` : result ? 'Calculation could not complete. Read the problem above for next steps.' : 'Preparing the plot study…'}
  </div>;
}

function MapCaption({ showMassing }: { showMassing: boolean }) {
  const design = useApp(s => s.result?.designs.find(d => d.id === s.design));
  const hasPlot = useApp(s => !!s.plot);
  const quality = useApp(s => s.mapQuality);
  return <div className="map-caption flex-none border-t border-[var(--c-line)] bg-[var(--c-surface)] px-3 py-1 text-xs leading-snug" data-testid="map-caption">
    {hasPlot && showMassing && design && selectableConcept(design) ? <div data-testid="scheme-map-label" className="font-medium">Scheme {design.id}{!design.feasible ? ' (conditional, does not fit)' : ''}, {design.floors.length} storeys · Roof deck {(design.heights?.roofDeckM ?? design.roofDeckM).toFixed(1)} m (23 m line, R19) · Top {(design.heights?.topM ?? design.heightM).toFixed(1)} m ({heightPlaneCaption(design, 'map')})</div> : null}
    <div id="map-legend" className="flex flex-wrap gap-x-3 text-[var(--c-ink-2)]"><span>Dashed brown: ย.10</span><span>Magenta: plot</span><span>Grey: buildings</span><span>Blue: water</span>{hasPlot && <><span>Teal: road-facing side</span><span>Gold: allowed volume</span><span>Blue-grey: scheme</span></>}
      {quality > 0 && <span role="status" data-testid="map-quality">Reduced map detail for smoother movement</span>}</div>
  </div>;
}

function OptionalSun({ compact, showMassing }: { compact: boolean; showMassing: boolean }) {
  const [loaded, setLoaded] = useState(false);
  const ok = useApp(s => !!s.result?.ok);
  const placement = compact ? 'flex-none' : 'absolute right-3 top-[62px]';
  if (!ok) return null;
  if (!loaded) return <div className={placement}><button className="btn" data-testid="sun-toggle" aria-expanded={false} onClick={() => setLoaded(true)}>Sun and shadow</button></div>;
  return <LoadBoundary fallback={<p role="status" className={`${placement} max-w-xs bg-[var(--c-surface)] p-2 text-sm`}>Sun study could not load. Reload the page to retry.</p>}><Suspense fallback={<div role="status" className={placement}>Loading sun study…</div>}><SunControl compact={compact} showMassing={showMassing} /></Suspense></LoadBoundary>;
}
