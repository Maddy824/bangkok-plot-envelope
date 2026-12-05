import { RuleIdLink, RuleSource } from './RuleSource';
import { towerScenarioTitle, towerScenarioSummary, TOWER_SCENARIO_NOTE, selectableConcept, fittingOptionsMessage } from './schemeOptions';
import { NUMERIC_RULE_LIMITS } from '../engine/rules';
import { roundedGroupAreas } from './report/model';
import { parseCoordinates } from './coordinates';
import { lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from 'react';
import { type Design, type Envelope, type HeightReport, type LimitsResult, type Ring, type WidthSensitivity } from '../engine';
import { formatRaiNganWa, ringAreaM2 } from '../data/geo';
import { WATERWAY_SEARCH_M } from '../data/constants';
import { ROAD_WIDTH_MAX, ROAD_WIDTH_MIN, useApp, type RoadRow } from '../store';
import { Empty, Meter, STATUS_COLOUR, STATUS_LABEL, Section, Skeleton, StatusIcon, SubHead } from './bits';
import { formatRoadWidth } from '../engine/roadWidth';
import { CONFIDENCE, EXAMPLE_PLOT, m, m2, n0, n1, n2, heightPlaneCaption } from './format';
import { USE_COLOURS, rgb } from './mapPalette';
import { analyse, useLazy } from './lazy';
import { mapCtl, useDrawMode } from './MapView';
import { BonusCaption, BuildingTypePicker, typeDef } from './assumptions/TypePicker';
import { UnitMixInput } from './assumptions/UnitMixInput';
import { LoadBoundary } from './LoadBoundary';
import { useRuleFocus } from './assumptions/ruleLink';

const FrontageControl = lazy(() => import('./FrontageControl'));

const CLS_LABEL: Record<string, string> = {
  primary: 'Primary road',
  secondary: 'Secondary road',
  tertiary: 'Tertiary road',
  residential: 'Soi',
  service: 'Service lane',
  unclassified: 'Minor road',
  living_street: 'Living street',
  trunk: 'Trunk road',
};

function usePlotArea(): number {
  const plot = useApp((s) => s.plot);
  const totals = useApp((s) => s.result?.totals);
  return useMemo(() => totals?.plotAreaM2 ?? (plot ? ringAreaM2(plot) : 0), [plot, totals]);
}

export function heightsOf(d: Design): HeightReport & { reported: boolean } {
  if (d.heights) return { ...d.heights, reported: true };
  return { roofDeckM: d.roofDeckM, topM: d.heightM, highRiseLineM: 23, isHighRise: d.isHighRise, heightPlaneMarginM: null, reported: false };
}

/** "Roof deck 22.5 m (23 m high-rise line, R19) · Top 24.0 m (height plane, R17)" as two lines. */
function Heights({ d, compact }: { d: Design; compact?: boolean }) {
  const h = heightsOf(d);
  const over = h.roofDeckM >= h.highRiseLineM;
  return (
    <dl className={`grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 ${compact ? 'text-[12.5px]' : 'text-[13px]'}`} data-testid="heights">
      <dt className="text-[var(--c-muted)]">Roof deck</dt>
      <dd className="num">
        <span className="font-semibold">{m(h.roofDeckM)}</span>{' '}
        <span className="text-[var(--c-muted)]">
          ({n0(h.highRiseLineM)} m high-rise line, R19{over ? ', at or above it' : ''})
        </span>
      </dd>
      <dt className="text-[var(--c-muted)]">Top</dt>
      <dd className="num">
        <span className="font-semibold">{m(h.topM)}</span>{' '}
        <span className="text-[var(--c-muted)]">
          ({heightPlaneCaption(d)})
        </span>
      </dd>
    </dl>
  );
}

/* ---------------- Notes and problems ---------------- */

export function Issues() {
  const result = useApp((s) => s.result);
  const drawMessage = useApp((s) => s.drawMessage);
  const zone = useApp((s) => s.site.zone);
  const plot = useApp((s) => s.plot);
  const data = useApp((s) => s.data);
  const items: { sev: 'error' | 'warning' | 'info'; text: string; key: string }[] = [];
  if (drawMessage) items.push({ sev: 'error', text: drawMessage, key: 'draw' });
  if (plot && data?.zones && (!zone || zone.zone !== 'ย.10') && !result?.issues.some((i) => i.code === 'outside-zone' || i.code === 'straddles-zones')) {
    items.push({
      sev: 'warning',
      text: zone ? `This plot is in zone ${zone.code}, outside ย.10. Draw a plot fully inside the dashed ย.10 boundary.` : 'This plot is outside the mapped zones. Draw a plot fully inside the dashed ย.10 boundary.',
      key: 'zone',
    });
  }
  for (const i of result?.issues ?? []) {
    if (i.code === 'engine-pending') items.push({ sev: 'info', text: 'The rules engine is still loading in this build; rules, volume and schemes appear when it is ready.', key: i.code });
    else items.push({ sev: i.severity, text: i.message, key: i.code + i.message });
  }
  if (!items.length) return null;
  const tone = {
    error: { bg: 'var(--c-fail-soft)', fg: 'var(--c-fail)', label: 'Problem' },
    warning: { bg: 'var(--c-check-soft)', fg: 'var(--c-check)', label: 'Check' },
    info: { bg: 'var(--c-ground)', fg: 'var(--c-ink-2)', label: 'Note' },
  };
  return (
    <div data-testid="issues" role="status" aria-live="polite" className="space-y-2 border-b border-[var(--c-line)] px-5 py-4 md:px-7">
      {items.map((it) => (
        <p key={it.key} className="flex gap-2.5 rounded-md px-3 py-2 text-[13px] leading-snug" style={{ background: tone[it.sev].bg }}>
          <span className="flex-none font-semibold" style={{ color: tone[it.sev].fg }}>
            {tone[it.sev].label}
          </span>
          <span>{it.text}</span>
        </p>
      ))}
      {result?.issues.some(i => i.code === 'engine-error') && <button className="btn" onClick={() => useApp.getState().retry()}>Retry calculation</button>}
    </div>
  );
}

/* ---------------- First screen ---------------- */

export function Welcome() {
  const data = useApp((s) => s.data);
  const mode = useDrawMode();
  const drawing = mode === 'draw';
  const ready = useApp(s => s.mapStatus);
  const message = useApp((s) => s.drawMessage);
  return (
    <div className="px-5 pb-10 pt-4 md:px-7 md:pt-9" data-testid="welcome">
      {message && (
        <p role="alert" data-testid="welcome-message" className="mb-6 flex gap-2.5 rounded-md bg-[var(--c-fail-soft)] px-3 py-2 text-[13px] leading-snug">
          <span className="flex-none font-semibold text-[var(--c-fail)]">Problem</span>
          <span>{message}</span>
        </p>
      )}
      <h1 className="cond max-w-[22ch] text-[27px] font-semibold leading-[1.08] tracking-[-0.01em] md:text-[36px]">Find out how much you can build on a Bangkok plot</h1>
      <p className="mt-3 max-w-[48ch] text-[15px] leading-relaxed text-[var(--c-ink-2)]">
        Outline the land on the map. You get the ย.10 rules that apply to it, the modelled volume in 3D, and design options with checks wherever they fit.
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-3">
        {drawing ? (
          <button className="btn btn-lg" onClick={mapCtl.cancelDraw}>
            Stop drawing
          </button>
        ) : (
          <button className="btn btn-primary btn-lg" onClick={mapCtl.startDraw} disabled={!data?.roads || !data?.zones || ready !== 'ready'} data-testid="cta-draw">
            Draw your plot
          </button>
        )}
        <button className="link text-[14px]" onClick={() => useApp.getState().setPlot(EXAMPLE_PLOT)} disabled={!data?.roads || !data?.zones} data-testid="cta-example">
          or try an example plot on Soi Phrom Chit
        </button>
      </div>
      <p className="mt-3 min-h-[20px] text-[13px] text-[var(--c-muted)]" aria-live="polite">
        {!data
          ? 'Loading buildings, roads and zones for central Sukhumvit…'
          : drawing
            ? 'Tap or click each corner of the land. Include a side along a public road. Tap the first corner again to finish.'
            : ready === 'unavailable'
              ? 'The 3D map is unavailable. Try the example plot to start a study without it.'
              : ready === 'loading' ? 'Loading the map. You can try the example plot while you wait.' : 'Covers zone ย.10 in central Sukhumvit, outlined with a dashed line on the map.'}
      </p>

      <CoordinatesInput />
      <ol className="mt-9 space-y-4 border-t border-[var(--c-line)] pt-6">
        {[
          ['Outline the plot', 'Click its corners on the map, including a side along a public road. Drag them later to adjust; the study recomputes without a reload.'],
          ['Check the road', 'Road width decides the setback, the height slope and whether a tower is allowed. We flag widths that are guesses.'],
          ['Compare schemes', 'Try a mid-rise and a tower, or a garden alternative if the tower fails. Each usable option has a checklist and floor schedule.'],
        ].map(([t, d], i) => (
          <li key={t} className="grid grid-cols-[28px_1fr] gap-x-2">
            <span className="cond num text-[18px] font-semibold leading-6 text-[var(--c-accent)]">{i + 1}</span>
            <div>
              <div className="text-[14px] font-semibold">{t}</div>
              <p className="text-[13px] leading-relaxed text-[var(--c-muted)]">{d}</p>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

/* ---------------- Site: plot, road, water ---------------- */

export function SiteSection() {
  const siteFailed = useApp((s) => s.siteFailed);
  const data = useApp((s) => s.data);
  const site = useApp((s) => s.site);
  const rows = useApp((s) => s.roadRows);
  const bonus = useApp((s) => s.farBonusPct);
  const setFarBonus = useApp((s) => s.setFarBonus);
  const area = usePlotArea();
  const pending = useApp(s => s.inputVersion !== s.resultVersion);
  const heightNote = useMemo(() => {
    const b = data?.buildings;
    if (!b) return null;
    const known = b.features.filter((f) => f.properties.src !== 'estimate').length;
    return `${n0(known)} of ${n0(b.features.length)} buildings in the shipped area have a mapped height or storey count. The rest are estimated from their footprint and drawn paler.`;
  }, [data]);

  return (
    <Section id="site" title="Plot and road" lead="Where the land is, what you plan to build, and how wide the road in front of it really is.">
      <div className="space-y-7">
        <div className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3">
          <Fact label="Plot area" value={n0(area)} unit="m²" sub={formatRaiNganWa(area)} testId="plot-area" />
          <ZoneFact />
          <Fact
            label="Nearest rail station"
            value={site.station ? n0(site.station.distM) : '–'}
            unit={site.station ? 'm' : undefined}
            sub={siteFailed ? 'Not available' : site.station ? site.station.name : data?.stations ? 'None in the data' : 'Station data missing'}
          />
        </div>

        <CoordinatesInput />
        <BuildingTypePicker />

        <UnitMixInput />

        <div>
          <SubHead>Roads beside the plot</SubHead>
          <p className="-mt-1 mb-3 text-[12.5px] text-[var(--c-muted)]">Right-of-way (เขตทาง), boundary to boundary. Type the surveyed figure if you have it.</p>
          {rows.length === 0 ? (
            <Empty>{pending ? 'Finding roads beside the plot…' : siteFailed ? 'Road facts are not available because the study did not finish.' : data?.roads ? 'No mapped road within 40 m. Redraw the plot alongside a public road.' : 'Road data is missing. Retry loading the site data.'}</Empty>
          ) : (
            <RoadList rows={rows} />
          )}
          <LoadBoundary fallback={<p role="alert" className="text-[12px]">Side choices could not load. Reload to retry.</p>}><Suspense fallback={<p className="text-[12px] text-[var(--c-muted)]">Loading side choices…</p>}><FrontageControl /></Suspense></LoadBoundary>
        </div>

        <WaterNear />

        <div>
          <div className="mb-1 flex items-baseline justify-between">
            <label htmlFor="bonus" className="text-[14px] font-semibold">
              FAR bonus
            </label>
            <span className="num text-[13px] font-medium">+{bonus} %</span>
          </div>
          <input id="bonus" aria-label="FAR bonus percentage" type="range" min={0} max={20} step={1} value={bonus} onChange={(e) => setFarBonus(Number(e.target.value))} className="w-full" />
          <BonusCaption />
        </div>
        {heightNote && <p className="text-[12.5px] text-[var(--c-muted)]">{heightNote}</p>}
      </div>
    </Section>
  );
}

function Fact({ label, value, unit, sub, testId, children }: { label: string; value?: string; unit?: string; sub?: ReactNode; testId?: string; children?: ReactNode }) {
  return (
    <div className="min-w-0 border-l-2 border-[var(--c-line-strong)] pl-3">
      <div className="text-[12px] text-[var(--c-muted)]">{label}</div>
      {children ?? (
        <div className="cond num mt-0.5 truncate text-[24px] font-semibold leading-tight" data-testid={testId}>
          {value}
          {unit && <span className="ml-1 text-[14px] font-medium text-[var(--c-ink-2)]">{unit}</span>}
        </div>
      )}
      {sub && <div className="mt-0.5 text-[12px] leading-snug text-[var(--c-muted)]">{sub}</div>}
    </div>
  );
}

function ZoneFact() {
  const siteFailed = useApp((s) => s.siteFailed);
  const zone = useApp((s) => s.site.zone);
  const shares = useApp((s) => s.site.zoneShares);
  const data = useApp((s) => s.data);
  const split = shares.length > 1;
  return (
    <Fact label="Zone" sub={split ? `Plot straddles ${shares.length} zones` : zone?.zone === 'ย.10' ? 'High-density residential (mapped zone)' : zone ? 'Outside ย.10' : undefined}>
      <div data-testid="zone-chip" className="mt-0.5 flex items-center gap-2">
        {zone ? (
          <>
            <span className="h-3.5 w-3.5 flex-none rounded-[3px]" style={{ background: zone.colour }} aria-hidden />
            <span className="cond text-[24px] font-semibold leading-tight">{zone.code}</span>
          </>
        ) : (
          <span className="cond text-[20px] font-semibold text-[var(--c-fail)]">{siteFailed ? 'Unavailable' : data?.zones ? 'Not mapped' : 'Unknown'}</span>
        )}
      </div>
      {split && (
        <ul className="mt-1.5 space-y-1" data-testid="zone-shares" aria-label="Share of the plot in each zone">
          {shares.map((z) => (
            <li key={z.code} className="text-[12px]">
              <div className="flex justify-between gap-2">
                <span>{z.code}</span>
                <span className="num font-medium">{z.sharePct >= 99.95 ? '100' : n1(z.sharePct)} %</span>
              </div>
              {<Meter value={z.sharePct} max={100} colour={z.colour} label={`${z.code} share of plot`} />}
            </li>
          ))}
        </ul>
      )}
    </Fact>
  );
}

function RoadList({ rows }: { rows: RoadRow[] }) {
  const edges = useApp((s) => s.result?.edges);
  const [open, setOpen] = useState(false);
  const isFront = (id: string) => edges?.some((e) => e.roadId === id || e.frontageSpans?.some(s => s.roadId === id)) ?? false;
  const sorted = [...rows].sort((a, b) => Number(isFront(b.id)) - Number(isFront(a.id)) || Number(!!b.name) - Number(!!a.name) || a.distM - b.distM);
  const nFront = sorted.filter((r) => isFront(r.id)).length;
  const head = Math.max(1, nFront);
  const shown = open ? sorted : sorted.slice(0, head);
  return (
    <>
      <ul className="space-y-3">
        {shown.map((r) => (
          <RoadRowItem key={r.id} r={r} frontage={isFront(r.id)} />
        ))}
      </ul>
      {sorted.length > head && (
        <button className="link mt-3 text-[13px]" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? 'Show frontage roads only' : `Show ${sorted.length - head} more within 40 m`}
        </button>
      )}
    </>
  );
}

function RoadRowItem({ r, frontage }: { r: RoadRow; frontage: boolean }) {
  const setRoadWidth = useApp((s) => s.setRoadWidth);
  const [draft, setDraft] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const inRange = (v: number) => Number.isFinite(v) && v >= ROAD_WIDTH_MIN && v <= ROAD_WIDTH_MAX;
  // Out-of-range entries are refused with a reason, not silently clamped: a 0 typed by mistake would
  // otherwise become 2 m, which can cut the plot off from its road.
  const commit = () => {
    if (draft == null) return;
    const v = Number(draft);
    if (draft.trim() === '') setErr(null);
    else if (inRange(v)) {
      setRoadWidth(r.id, v);
      setErr(null);
    } else setErr(`${draft} m was not applied: enter a width between ${ROAD_WIDTH_MIN} and ${ROAD_WIDTH_MAX} m. Still using ${formatRoadWidth(r.widthM)} m.`);
    setDraft(null);
  };
  const title = r.name_en || r.name || 'Unnamed lane';
  const guess = r.widthSource === 'class-default';
  const source = r.widthSource === 'bma' ? 'Official BMA register width' : r.widthSource === 'user' ? 'Your figure' : 'Guessed from the road type';
  return (
    <li
      data-testid="road-row"
      data-road-id={r.id}
      data-width-source={r.widthSource}
      className="card scroll-mt-12 overflow-hidden"
      style={guess && frontage ? { borderColor: 'var(--c-check-line)' } : undefined}
    >
      <div className="flex items-start gap-3 px-3.5 py-3">
        <div className="min-w-0 flex-1">
          <div className="truncate text-[14px] font-medium">
            {title}
            {r.name && r.name_en && <span className="ml-1.5 font-normal text-[var(--c-muted)]">{r.name}</span>}
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] text-[var(--c-muted)]">
            <span>{CLS_LABEL[r.cls] ?? r.cls}</span>
            <span>{r.distM < 0.5 ? 'touches the plot' : `${n0(r.distM)} m away`}</span>
            {frontage && <span className="font-semibold text-[var(--c-ink)]">Plot fronts this road</span>}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 text-[12px]">
            <span className="font-medium" style={{ color: r.widthSource === 'bma' ? 'var(--c-pass)' : r.widthSource === 'user' ? 'var(--c-ink)' : 'var(--c-check)' }}>
              {source}
            </span>
            {r.widthSource === 'user' && (
              <button className="link text-[12px]" onClick={() => setRoadWidth(r.id, null)}>
                Use the {r.wsrc === 'bma' ? 'register' : 'default'} width ({formatRoadWidth(r.width)} m)
              </button>
            )}
          </div>
        </div>
        <label className="flex flex-none items-center gap-1.5 text-[13px] text-[var(--c-muted)]">
          <span className="sr-only">Width of {title} in metres</span>
          <input
            type="number"
            inputMode="decimal"
            min={ROAD_WIDTH_MIN}
            max={ROAD_WIDTH_MAX}
            step="any"
            value={draft ?? String(r.widthM)}
            onChange={(e) => {
              setDraft(e.target.value);
              const v = Number(e.target.value);
              if (e.target.value.trim() !== '' && inRange(v)) {
                setRoadWidth(r.id, v);
                setErr(null);
              }
            }}
            onBlur={commit}
            onKeyDown={(e) => e.key === 'Enter' && commit()}
            className="num h-9 w-[72px] rounded-[6px] border border-[var(--c-line-strong)] bg-white px-2 text-right text-[14px] font-medium text-[var(--c-ink)]"
          />
          m
        </label>
      </div>
      {err && (
        <p role="alert" data-testid="width-error" className="border-t border-[var(--c-line)] bg-[var(--c-fail-soft)] px-3.5 py-2 text-[12.5px] leading-snug">
          {err}
        </p>
      )}
      {frontage && guess && (
        <div className="border-t border-[var(--c-check-line)] bg-[var(--c-check-soft)] px-3.5 py-3" data-testid="width-guess">
          <p className="flex gap-2 text-[13px] font-medium leading-snug text-[#5c3700]">
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden className="mt-[2px] flex-none">
              <path d="M8 1.5l7 13H1z" fill="var(--c-volume)" stroke="#8a5a00" strokeWidth="1" strokeLinejoin="round" />
              <path d="M8 6v4" stroke="#3d2500" strokeWidth="1.6" strokeLinecap="round" />
              <circle cx="8" cy="12" r=".9" fill="#3d2500" />
            </svg>
            Width is a guess from the road type, not a survey or the BMA register. Check it before you rely on the numbers below.
          </p>
          <div className="mt-3">
            <WidthSensitivityView roadId={r.id} name={title} />
          </div>
        </div>
      )}
      {frontage && r.widthSource !== 'class-default' && <SensitivityDisclosure r={r} title={title} />}
    </li>
  );
}

/** Collapsed by default; the analysis is mounted (and so computed) only while open. */
function SensitivityDisclosure({ r, title }: { r: RoadRow; title: string }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="group border-t border-[var(--c-line)]" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-3.5 py-2.5 text-[12.5px] font-medium text-[var(--c-ink-2)] hover:bg-[var(--c-ground)]">
        <span>{r.widthSource === 'bma' ? 'Official BMA register width. What if it is off?' : 'What changes at nearby widths?'}</span>
        <span aria-hidden className="transition-transform group-open:rotate-90">
          ›
        </span>
      </summary>
      {open && (
        <div className="px-3.5 pb-3.5">
          <WidthSensitivityView roadId={r.id} name={title} />
        </div>
      )}
    </details>
  );
}

function WidthSensitivityView({ roadId, name }: { roadId: string; name: string }) {
  const input = useApp((s) => s.input);
  const ok = useApp((s) => !!s.result?.ok);
  const [attempt, setAttempt] = useState(0);
  const key = useMemo(() => ({ input, attempt }), [input, attempt]);
  const lazy = useLazy(ok && input ? key : null, () => analyse<WidthSensitivity>(`sens:${roadId}`, { kind: 'sensitivity', input: input!, roadId }), ok);
  if (!ok) return <p className="text-[12.5px] text-[var(--c-muted)]">Fix the problems above to see how the width changes the result.</p>;
  if (lazy.status === 'pending' || lazy.status === 'idle')
    return (
      <div data-testid="width-sens-loading" aria-busy="true">
        <span className="sr-only">Working out how the result changes with the width of {name}</span>
        <div className="skel h-[96px]" />
      </div>
    );
  if (lazy.status === 'error') return <div className="text-[12.5px] text-[var(--c-fail)]"><p>This analysis stopped ({lazy.message}).</p><button className="btn mt-2" onClick={() => setAttempt(n => n + 1)}>Retry</button></div>;
  return <WidthChart s={lazy.value} name={name} />;
}

function WidthChart({ s, name }: { s: WidthSensitivity; name: string }) {
  const setRoadWidth = useApp((st) => st.setRoadWidth);
  if (!s.samples.length) return <p className="text-[12.5px] text-[var(--c-muted)]">The width range analysis isn't available in this build yet.</p>;
  const samples = [...s.samples].sort((a, b) => a.widthM - b.widthM);
  const [w0, w1] = s.rangeM[1] > s.rangeM[0] ? s.rangeM : [samples[0].widthM, samples[samples.length - 1].widthM];
  const maxG = Math.max(1, ...samples.map((x) => x.bestGfaM2));
  const W = 320;
  const H = 80;
  const padL = 2;
  const padB = 2;
  const x = (w: number) => padL + ((w - w0) / Math.max(0.01, w1 - w0)) * (W - padL * 2);
  const y = (g: number) => 6 + (1 - g / maxG) * (H - padB - 6);
  let path = '';
  samples.forEach((p, i) => {
    const px = x(p.widthM);
    const py = y(p.bestGfaM2);
    path += i === 0 ? `M${px},${py}` : `H${px}V${py}`;
  });
  path += `H${x(w1)}`;
  const area = `${path}V${H - padB}H${x(samples[0].widthM)}Z`;
  const cur = s.currentWidthM;
  // Stepped table: only widths where the answer moves noticeably (5 % of the best) or the tower rule flips.
  const changes: typeof samples = [];
  for (const p of samples) {
    const last = changes[changes.length - 1];
    if (!last || Math.abs(p.bestGfaM2 - last.bestGfaM2) > 0.05 * maxG || p.towerAllowed !== last.towerAllowed || p.towerCounterfactual !== last.towerCounterfactual) changes.push(p);
  }
  return (
    <div data-testid="width-sens">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="block h-[84px] w-full" role="img" aria-label={`Best floor area for widths of ${name} from ${formatRoadWidth(w0)} to ${formatRoadWidth(w1)} m`}>
        <path d={area} fill="var(--c-ink)" opacity="0.08" />
        <path d={path} fill="none" stroke="var(--c-ink)" strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
        {s.flips.map((f) => (
          <g key={f.what + f.atWidthM}>
            <line x1={x(f.atWidthM)} x2={x(f.atWidthM)} y1={4} y2={H - padB} stroke="var(--c-check)" strokeDasharray="3 2" vectorEffect="non-scaling-stroke" />
          </g>
        ))}
        {cur >= w0 && cur <= w1 && (
          <g>
            <line x1={x(cur)} x2={x(cur)} y1={2} y2={H - padB} stroke="var(--c-accent)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
          </g>
        )}
      </svg>
      <div className="num flex justify-between text-[11.5px] text-[var(--c-muted)]">
        <span>{formatRoadWidth(w0)} m</span>
        <span>{formatRoadWidth(w1)} m</span>
      </div>
      <p className="mt-1 text-[12px] text-[var(--c-muted)]">
        Best gross floor area across tested widths (prefers concepts with no failed checks; otherwise a usable rejected concept, or 0 if none). <span className="font-medium text-[var(--c-accent)]">Magenta</span> is the width in use ({formatRoadWidth(cur)} m)
        {s.flips.length ? '; dashed lines show rule thresholds or changes between tested samples.' : '.'}
      </p>
      {s.flips.length > 0 && (
        <ul className="mt-2 space-y-1" data-testid="width-flips">
          {s.flips.map((f) => (
            <li key={f.what + f.atWidthM} className="flex items-baseline gap-2 text-[13px]">
              <button className="link num flex-none text-[13px]" onClick={() => setRoadWidth(s.roadId, f.atWidthM)} title={`Set the width to ${formatRoadWidth(f.atWidthM)} m`}>
                {formatRoadWidth(f.atWidthM)} m
              </button>
              <span>{f.what}</span>
            </li>
          ))}
        </ul>
      )}
      <table className="tbl mt-2" aria-label={`Floor area by width of ${name}`}>
        <thead>
          <tr>
            <th>Width from</th>
            <th className="r">Best usable area</th>
            <th className="r">FAR</th>
            <th className="r">Tower</th>
          </tr>
        </thead>
        <tbody>
          {changes.slice(0, 8).map((p) => (
            <tr key={p.widthM}>
              <td className="num">{formatRoadWidth(p.widthM)} m</td>
              <td className="r">{m2(p.bestGfaM2)}</td>
              <td className="r">{n2(p.bestFar)}</td>
              <td className="r">{p.towerCounterfactual ? 'Counterfactual (checks off)' : p.towerAllowed ? 'Confirmed' : 'Not confirmed'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function WaterNear() {
  const data = useApp((s) => s.data);
  const water = useApp((s) => s.site.water);
  if (!data) return null;
  return (
    <div data-testid="waterways">
      <SubHead>Waterways within {WATERWAY_SEARCH_M} m</SubHead>
      {!data.waterways ? (
        <p className="text-[12.5px] text-[var(--c-muted)]">No waterway data for this area, so the khlong setback (R27) is not handled. Check for a canal or drain on site.</p>
      ) : water.listed.length === 0 && water.covered.length === 0 ? (
        <p className="text-[12.5px] text-[var(--c-muted)]">None mapped. The khlong setback (R27) does not apply.</p>
      ) : (
        <ul className="space-y-1.5 text-[13px]">
          {water.listed.map((w) => (
            <li key={w.id} className="flex items-baseline gap-2">
              <span className="mt-[3px] h-2.5 w-2.5 flex-none rounded-[2px] bg-[var(--c-water)]" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="font-medium">{w.name}</span>{' '}
                <span className="text-[var(--c-muted)]">
                  {w.kind}
                  {w.widthM > 0 ? `, ${n0(w.widthM)} m wide (${w.widthSource === 'osm' ? 'mapped' : 'assumed'})` : ''}
                </span>
              </span>
              <span className="num flex-none text-[12px] text-[var(--c-muted)]">{w.distM < 0.5 ? 'touches' : `${n0(w.distM)} m`}</span>
            </li>
          ))}
          {water.covered.map((w) => (
            <li key={w.id} className="flex items-baseline gap-2 text-[var(--c-muted)]">
              <span className="mt-[3px] h-2.5 w-2.5 flex-none rounded-[2px] border border-[var(--c-water)]" aria-hidden />
              <span className="min-w-0 flex-1">
                {w.name}: covered or culverted, not checked
              </span>
              <span className="num flex-none text-[12px]">{w.distM < 0.5 ? 'touches' : `${n0(w.distM)} m`}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ---------------- Rules ---------------- */

export function RulesSection() {
  const result = useApp((s) => s.result);
  const data = useApp((s) => s.data);
  const toggleRule = useApp((s) => s.toggleRule);
  const disabled = useApp(s => s.disabledRules);
  const setHoverRule = useApp((s) => s.setHoverRule);
  const hoverRule = useApp((s) => s.hoverRule);
  const [all, setAll] = useState(false);
  // "R13" links in the assumptions list land here: show the row (even if hidden as not applying), scroll, flash it.
  useRuleFocus((id) => {
    if (!result?.rules.some((r) => r.id === id && (r.applies || !r.enabled))) setAll(true);
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const row = document.getElementById(`rule-${id}`);
        if (!row) return;
        row.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
        row.focus({ preventScroll: true });
        setHoverRule(id);
        window.setTimeout(() => useApp.getState().hoverRule === id && setHoverRule(null), 2000);
      }),
    );
  });
  const t = result?.totals;
  const noWaterData = !!data && !data.waterways;
  const rules = (result?.rules ?? []).map((r) => (r.id === 'R27' && noWaterData ? { ...r, value: 'Not checked: no waterway data here', applies: true } : r));
  const shown = all ? rules : rules.filter((r) => r.applies || !r.enabled || disabled.includes(r.id));
  return (
    <Section id="rules" title="What the rules allow" lead="The limits ย.10 puts on this plot before anything is designed. Untick a modelled rule to see what it costs. Geometric rules shape the gold volume; numeric and eligibility rules constrain the schemes.">
      {!result ? (
        <Empty>Outline a plot to see the rules that apply to it.</Empty>
      ) : (
        <div className="space-y-7">
          {t && (
            <div>
              <div className="text-[12.5px] text-[var(--c-muted)]">Modelled FAR-counted area cap</div>
              <div className="cond num text-[34px] font-semibold leading-tight" data-testid="gfa-cap">
                {n0(t.gfaCapM2)} <span className="text-[18px] font-medium text-[var(--c-ink-2)]">m²</span>
              </div>
              <p className="text-[13px] text-[var(--c-muted)]">
                FAR {n2(t.farCap)} × {n0(t.plotAreaM2)} m² of land{t.farCap > t.farBase ? ` (base ${n0(t.farBase)} plus a bonus)` : ''}
              </p>
              <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 text-[13px]">
                <div>
                  <dt className="text-[var(--c-muted)]">Open land at nominal cap</dt>
                  <dd className="num font-semibold">≥ {m2(t.plotAreaM2 - t.coverageMaxAtCapM2)}</dd>
                  <dd className="text-[12px] text-[var(--c-muted)]">
                    OSR {n1(t.osrPct)} % of floor area, and ≥ {n0(t.openSpacePctOfPlot)} % of the land
                  </dd>
                </div>
                <div>
                  <dt className="text-[var(--c-muted)]">Footprint at nominal cap</dt>
                  <dd className="num font-semibold">{m2(t.coverageMaxAtCapM2)}</dd>
                </div>
              </dl>
              {t.bindingNote && <p className="mt-4 border-l-2 border-[var(--c-accent)] pl-3 text-[13px] leading-relaxed">{t.bindingNote}</p>}
            </div>
          )}

          <Limits />

          {rules.length === 0 ? (
            <Empty>No rules were checked{result.ok ? '' : ' because of the problem at the top of the panel'}.</Empty>
          ) : (
            <div>
              <SubHead
                right={
                  <button className="link text-[12.5px]" onClick={() => setAll(!all)} aria-expanded={all}>
                    {all ? 'Hide rules that do not apply' : `Show all ${rules.length}`}
                  </button>
                }
              >
                Rules and checks
              </SubHead>
              <ul className="divide-y divide-[var(--c-line)] border-y border-[var(--c-line)]" data-testid="rules-list">
                {shown.map((r) => (
                  <li
                    key={r.id}
                    id={`rule-${r.id}`}
                    tabIndex={-1}
                    data-testid="rule-row"
                    onMouseEnter={() => setHoverRule(r.id)}
                    onMouseLeave={() => setHoverRule(null)}
                    className={`grid grid-cols-[40px_1fr] gap-x-2 py-2.5 pl-1 ${!r.applies ? 'text-[var(--c-muted)]' : ''}`}
                    style={hoverRule === r.id ? { background: 'var(--c-volume-soft)' } : undefined}
                  >
                    <label className="rule-switch flex h-10 w-10 cursor-pointer items-center justify-center rounded-md">
                      <input
                        type="checkbox"
                        role="switch"
                        data-testid={`rule-toggle-${r.id}`}
                        aria-label={`Apply ${r.title}`}
                        checked={!disabled.includes(r.id)}
                        disabled={r.id === 'R30' || r.id === 'R28'}
                        onChange={() => toggleRule(r.id)}
                        onFocus={() => setHoverRule(r.id)}
                        onBlur={() => setHoverRule(null)}
                        className="h-4 w-4 accent-[var(--c-accent)]"
                      />
                    </label>
                    <div className="min-w-0">
                      <div className="flex items-baseline justify-between gap-3">
                        <span className={`text-[13.5px] font-medium ${disabled.includes(r.id) ? 'line-through decoration-[var(--c-muted)]' : ''}`}>{r.title}</span>
                        <span className="num flex-none text-[11.5px] text-[var(--c-muted)]">{r.id}</span>
                      </div>
                      <div className="num text-[13px] text-[var(--c-ink-2)]">
                        {r.value}
                        {disabled.includes(r.id) && <span className="ml-1.5 font-medium text-[var(--c-accent)]">switched off</span>}
                      </div>
                      {NUMERIC_RULE_LIMITS[r.id] && <p className="text-[12px] text-[var(--c-muted)]">Gold volume unchanged. {NUMERIC_RULE_LIMITS[r.id]}</p>}
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[12px] text-[var(--c-muted)]" title={CONFIDENCE[r.confidence]}>
                        <span><RuleSource clause={r.clause} /></span>
                        <span aria-hidden>·</span>
                        <span>{r.confidence === 'H' ? 'read in the source' : r.confidence === 'M' ? 'our reading of the clause' : 'assumption, confirm with the district'}</span>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </Section>
  );
}

function Limits() {
  const input = useApp((s) => s.input);
  const ok = useApp((s) => !!s.result?.ok);
  const area = useApp((s) => s.result?.totals?.plotAreaM2 ?? 0);
  const disabled = useApp((s) => s.disabledRules);
  const toggleRule = useApp((s) => s.toggleRule);
  const lazy = useLazy<LimitsResult>(ok ? input : null, () => analyse<LimitsResult>('limits', { kind: 'limits', input: input! }), ok);
  if (!ok) return null;
  let body: ReactNode;
  if (lazy.status === 'pending' || lazy.status === 'idle') {
    body = (
      <div aria-busy="true" data-testid="limits-loading">
        <span className="sr-only">Ranking the rules by the floor area they cost</span>
        <Skeleton rows={3} />
      </div>
    );
  } else if (lazy.status === 'error') {
    body = <p className="text-[13px] text-[var(--c-fail)]">The ranking stopped ({lazy.message}). Change an input or reload to retry.</p>;
  } else {
    const res = lazy.value;
    const rows = res.rows.filter((r) => r.gfaGainM2 > 0.5 || r.volumeGainM3 > 100).slice(0, 6);
    const maxGain = Math.max(1, ...rows.map((r) => r.gfaGainM2));
    if (res.rows.length === 0 && res.baselineBestGfaM2 === 0) body = <p className="text-[13px] text-[var(--c-muted)]">The ranking isn't available in this build yet.</p>;
    else if (!rows.length) body = <p className="text-[13px] text-[var(--c-muted)]">No single rule releases additional FAR-counted floor area or envelope volume here.</p>;
    else
      body = (
        <ol className="space-y-1.5" data-testid="limits-list" data-baseline={Math.round(res.baselineBestGfaM2)}>
          {rows.map((r, i) => {
            const off = disabled.includes(r.ruleId);
            return (
              <li key={r.ruleId}>
                <button
                  className="grid w-full grid-cols-[18px_1fr_auto] gap-x-2 rounded-md px-2 py-2 text-left hover:bg-[var(--c-ground)]"
                  onClick={() => toggleRule(r.ruleId)}
                  aria-pressed={off}
                  title={off ? `Switch ${r.ruleId} back on` : `Switch ${r.ruleId} off to see the result without it`}
                  data-testid="limit-row"
                >
                  <span className="cond num pt-px text-[14px] font-semibold text-[var(--c-muted)]">{i + 1}</span>
                  <span className="min-w-0">
                    <span className="block text-[13.5px] font-medium">
                      {r.title} {off && <span className="ml-1 text-[12px] font-semibold text-[var(--c-accent)]">off</span>}
                    </span>
                    <span className="block text-[12px] text-[var(--c-muted)]">
                      {r.ruleId}, {r.clause}
                    </span>
                    {r.note && <span className="mt-0.5 block text-[12.5px] leading-snug text-[var(--c-ink-2)]">{r.note}</span>}
                    <span className="mt-1.5 block">
                      <Meter value={r.gfaGainM2} max={maxGain} colour="var(--c-accent)" label={`${r.title}: FAR-counted floor area it costs`} />
                    </span>
                  </span>
                  <span className="num text-right">
                    <span className="block text-[13.5px] font-semibold">{r.gfaGainM2 > 0.5 ? `−${n0(r.gfaGainM2)} m²` : '0 m²'}</span>
                    <span className="block text-[12px] text-[var(--c-muted)]">{area > 0 && r.gfaGainM2 > 0.5 ? `−${n2(r.gfaGainM2 / area)} FAR` : `${n0(r.volumeGainM3)} m³ volume`}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      );
  }
  return (
    <div data-testid="limits" className="scroll-mt-12">
      <SubHead>What limits this plot</SubHead>
      <p className="-mt-1 mb-2 text-[12.5px] text-[var(--c-muted)]">FAR-counted floor area each rule costs the best scheme, largest first. Select one to switch it off and see the difference.</p>
      {body}
    </div>
  );
}

/* ---------------- Volume ---------------- */

const ringArea = (r: Ring) => {
  let a = 0;
  for (let i = 0; i < r.length; i++) {
    const p = r[i];
    const q = r[(i + 1) % r.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
};
const polysArea = (polys: Ring[][]) => polys.reduce((s, [outer, ...holes]) => s + Math.abs(ringArea(outer)) - holes.reduce((h, r) => h + Math.abs(ringArea(r)), 0), 0);

function envelopeRows(e: Envelope) {
  return e.tiers.map((t) => ({ band: `${n1(t.zFrom)}–${n1(Math.min(t.zTo, e.maxHeightM))} m`, area: polysArea(t.polygons) }));
}

export function VolumeSection() {
  const result = useApp((s) => s.result);
  const regime = useApp((s) => s.regime);
  const setRegime = useApp((s) => s.setRegime);
  const envs = result?.envelopes;
  return (
    <Section
      id="volume"
      title="Buildable volume"
      lead="Setbacks at ground level and the slope up from the road, drawn in marigold on the map. With default rules: below 23 m roof deck and 10,000 m² gross GFA, side setbacks are 2–3 m. At either threshold, 6 m clearance applies to every part, including podium and basement; only above-ground massing is modelled."
    >
      {!envs ? (
        <Empty>{result ? 'The volume appears once the problems at the top of the panel are fixed.' : 'Outline a plot to see its buildable volume.'}</Empty>
      ) : (
        <div className="space-y-5">
          <div className="seg" role="group" aria-label="Volume shown on the map">
            <button aria-pressed={regime === 'lowrise'} onClick={() => setRegime('lowrise')}>
              Low-rise / below 10,000 m²
            </button>
            <button aria-pressed={regime === 'highrise'} onClick={() => setRegime('highrise')}>
              High-rise / extra-large
            </button>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {(['lowrise', 'highrise'] as const).map((k) => {
              const e = envs[k];
              const on = regime === k;
              return (
                <button
                  key={k}
                  onClick={() => setRegime(k)}
                  aria-pressed={on}
                  className="card px-3.5 py-3 text-left"
                  style={on ? { borderColor: 'var(--c-volume)', boxShadow: 'inset 0 0 0 1px var(--c-volume)', background: 'var(--c-volume-soft)' } : undefined}
                >
                  <span className="block text-[14px] font-semibold">{k === 'lowrise' ? 'Low-rise' : 'High-rise / extra-large'}</span>
                  {e.empty ? (
                    <span className="mt-1 block text-[12.5px] text-[var(--c-fail)]">{e.emptyReason ?? 'Nothing is left after the setbacks.'}</span>
                  ) : (
                    <span className="mt-1.5 grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 text-[12.5px]">
                      <span className="text-[var(--c-muted)]">Modelled envelope top</span>
                      <span className="num text-right font-medium">{m(e.maxHeightM)}</span>
                      <span className="text-[var(--c-muted)]">Volume</span>
                      <span className="num text-right font-medium">{n0(e.volumeM3)} m³</span>
                      {envelopeRows(e).map((r) => (
                        <FragmentRow key={r.band} label={`Footprint ${r.band}`} value={m2(r.area)} />
                      ))}
                      {e.binding && (
                        <span className="col-span-2 mt-1 text-[12px] text-[var(--c-ink-2)]">
                          Shaped mostly by {e.binding.label} ({e.binding.ruleId})
                        </span>
                      )}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          <p className="text-[12.5px] text-[var(--c-muted)]">The top shown may be a massing/display cutoff, not a legal height limit. Regime labels describe the default rules; switched-off scenarios are not compliance findings.</p>
          <Legend />
        </div>
      )}
    </Section>
  );
}

function FragmentRow({ label, value }: { label: string; value: string }) {
  return (
    <>
      <span className="text-[var(--c-muted)]">{label}</span>
      <span className="num text-right font-medium">{value}</span>
    </>
  );
}

function Legend() {
  const items: [string, string, string?][] = [
    ['Plot boundary', 'var(--c-plot)'],
    ['Buildable volume', 'var(--c-volume)'],
    ['Waterway', 'var(--c-water)'],
    ['Homes / guest rooms', rgb(USE_COLOURS.residential)],
    ['Offices', rgb(USE_COLOURS.office)],
    ['Parking', rgb(USE_COLOURS.parking)],
    ['Lobby', rgb(USE_COLOURS.lobby)],
    ['Amenity', rgb(USE_COLOURS.amenity)],
  ];
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-[12px] text-[var(--c-ink-2)]" aria-label="Map key">
      {items.map(([l, c]) => (
        <li key={l} className="flex items-center gap-1.5">
          <span className="h-3 w-3 rounded-[2px] border border-black/15" style={{ background: c }} aria-hidden />
          {l}
        </li>
      ))}
    </ul>
  );
}

/* ---------------- Schemes ---------------- */

function counts(d: Design) {
  return {
    pass: d.checks.filter((c) => c.status === 'pass').length,
    warn: d.checks.filter((c) => c.status === 'warn').length,
    fail: d.checks.filter((c) => c.status === 'fail').length,
  };
}

function Counts({ d }: { d: Design }) {
  const c = counts(d);
  return (
    <span className="inline-flex flex-wrap gap-x-3 gap-y-0.5 text-[12.5px]">
      <span style={{ color: 'var(--c-pass)' }}>{c.pass} pass</span>
      {c.warn > 0 && <span style={{ color: 'var(--c-check)' }}>{c.warn} need a check</span>}
      {c.fail > 0 && <span style={{ color: 'var(--c-fail)' }}>{c.fail} fail</span>}
    </span>
  );
}

export function StatusChip() {
  const result = useApp((s) => s.result);
  const design = useApp((s) => s.design);
  const d = result?.designs.find((x) => x.id === design);
  if (!d) return null;
  const c = counts(d);
  return (
    <div className="flex items-center gap-3 rounded-md border border-[var(--c-line)] bg-[var(--c-surface)] px-3 py-1.5 text-[12.5px]" aria-label={`Scheme ${d.id} checklist summary`}>
      <span className="font-semibold">Scheme {d.id}</span>
      <span className="flex items-center gap-1.5">
        <span className="dot" style={{ background: 'var(--c-pass)' }} />
        {c.pass} pass
      </span>
      {c.warn > 0 && (
        <span className="flex items-center gap-1.5">
          <span className="dot" style={{ background: 'var(--c-check)' }} />
          {c.warn} to check
        </span>
      )}
      {c.fail > 0 && (
        <span className="flex items-center gap-1.5">
          <span className="dot" style={{ background: 'var(--c-fail)' }} />
          {c.fail} fail
        </span>
      )}
    </div>
  );
}

function Elevation({ d, maxH }: { d: Design; maxH: number }) {
  const W = 132;
  const H = 76;
  const maxA = Math.max(1, ...d.floors.map((f) => f.areaM2));
  const sy = (H - 6) / Math.max(1, maxH);
  const deck = heightsOf(d).roofDeckM;
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden className="block">
      <line x1="0" x2={W} y1={H - 0.5} y2={H - 0.5} stroke="var(--c-line-strong)" />
      <line x1="0" x2={W} y1={H - 1 - 23 * sy} y2={H - 1 - 23 * sy} stroke="var(--c-accent)" strokeDasharray="2 2" strokeWidth="0.8" />
      {d.floors.map((f) => {
        const w = Math.max(6, (f.areaM2 / maxA) * (W - 24));
        return (
          <rect
            key={f.index}
            x={(W - w) / 2}
            y={H - 1 - f.zTop * sy}
            width={w}
            height={Math.max(0.8, (f.zTop - f.zBottom) * sy - 0.6)}
            fill={rgb(USE_COLOURS[f.use] ?? USE_COLOURS.residential)}
            stroke="rgba(20,32,41,.25)"
            strokeWidth="0.4"
          />
        );
      })}
      <title>{`Roof deck ${n1(deck)} m; dashed line is the 23 m high-rise line`}</title>
    </svg>
  );
}

export function SchemesSection({ showMassing, onShowMassing }: { showMassing: boolean; onShowMassing(): void }) {
  const result = useApp((s) => s.result);
  const selected = useApp((s) => s.design);
  const select = (id: Design['id']) => { useApp.getState().setDesign(id); onShowMassing(); };
  const designs = result?.designs ?? [];
  const area = result?.totals?.plotAreaM2 ?? 0;
  const farCap = result?.totals?.farCap ?? 0;
  const maxH = Math.max(24, ...designs.map((d) => heightsOf(d).topM));
  const d = designs.find(x=>x.id===selected && selectableConcept(x));
  const rejectedTower = designs.find(x=>x.id==='B' && !x.feasible && selectableConcept(x));
  const options = designs.filter(x=>x.feasible);
  const rejected = designs.filter(x=>!x.feasible && x!==rejectedTower);

  return (
    <Section id="schemes" title="Design options" lead="Compare concepts with their own rule checks and floor tables. Passing the modelled checks does not establish a building permit. Pick one to draw it on the map.">
      {designs.length === 0 ? (
        <Empty>{result ? 'No scheme fits yet. The note at the top of the panel says why.' : 'Outline a plot to generate schemes.'}</Empty>
      ) : (
        <div className="space-y-8">
          <SchemeComparison designs={designs} area={area} farCap={farCap} />
          <div data-testid="design-options">
            <SubHead>{fittingOptionsMessage(designs)}</SubHead>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {options.map((x) => (
              <SchemeCard key={x.id} d={x} on={showMassing && x.id === d?.id} maxH={maxH} farCap={farCap} area={area} onSelect={() => select(x.id)} />
            ))}
            </div>
          </div>
          {rejected.length > 0 && <section data-testid="rejected-concepts" className="space-y-2">
            <SubHead>Attempts that do not fit</SubHead>
            {rejected.map(x=>selectableConcept(x)
              ? <SchemeCard key={x.id} d={x} on={showMassing && x.id===d?.id} maxH={maxH} farCap={farCap} area={area} onSelect={()=>select(x.id)} />
              : <p key={x.id} className="text-[12.5px] text-[var(--c-muted)]"><b>Scheme {x.id}:</b> {x.summary}</p>)}
          </section>}
          {(rejectedTower || result?.towerScenario?.feasible) && <section className="border-t border-[var(--c-line)] pt-5" data-testid="conditional-tower">
            <SubHead>{towerScenarioTitle(result?.towerScenario)}</SubHead>
            <p className="mb-3 text-[12.5px] text-[var(--c-muted)]">{towerScenarioSummary(result?.towerScenario)}</p>
            {rejectedTower && <p className="text-[12px]">{TOWER_SCENARIO_NOTE}</p>}
            {rejectedTower && <SchemeCard d={rejectedTower} on={showMassing && rejectedTower.id===d?.id} maxH={maxH} farCap={farCap} area={area} onSelect={()=>select(rejectedTower.id)} />}
          </section>}
          {d && <SchemeDetail d={d} plotArea={area} />}
        </div>
      )}
    </Section>
  );
}

function SchemeComparison({ designs, area, farCap }: { designs: Design[]; area: number; farCap: number }) {
  const noun = useApp(s => typeDef(s.buildingType)?.unitNoun ?? 'units');
  // Options that fit come first; failing or conditional schemes sit to the right.
  const ordered = [...designs].sort((a, b) => Number(b.feasible) - Number(a.feasible));
  const rows: [string, (d: Design) => ReactNode][] = [
    ['Floor area', d => m2(Math.round(d.gfaM2))],
    ['FAR', d => `${n2(d.far)} / ${n2(farCap)}`],
    ['Storeys', d => n0(d.floors.length)],
    ['Top height', d => m(heightsOf(d).topM)],
    [noun[0].toUpperCase() + noun.slice(1), d => d.units > 0 ? n0(d.units) : '–'],
    ['Parking (provided / needed)', d => `${n0(d.parkingProvided)} / ${n0(d.parkingRequired)}`],
    ['Open land', d => area ? `${n0((d.openLandM2 / area) * 100)} %` : '–'],
    ['Result', d => {
      const failed = [...new Set(d.checks.filter(c => c.status === 'fail').map(c => c.ruleId))];
      const warns = d.checks.some(c => c.status === 'warn');
      return <span className="font-medium" style={{ color: !d.feasible ? 'var(--c-fail)' : warns ? 'var(--c-check)' : 'var(--c-pass)' }}>
        {!d.feasible ? (selectableConcept(d) ? 'Conditional — fails' : 'Does not fit') : warns ? 'Needs a check' : 'Passes'}
        {failed.length > 0 && <span className="block">{failed.join(', ')}</span>}
      </span>;
    }],
  ];
  return <div>
    <SubHead id="comparison-h">Compare schemes</SubHead>
    <table aria-labelledby="comparison-h" data-testid="scheme-comparison" className="w-full table-fixed border-collapse text-[12px] leading-snug">
      <thead className="bg-[var(--c-ground)]">
        <tr><th scope="col" className="w-[28%] px-1.5 py-2 text-left">Measure</th>
          {ordered.map(d => <th key={d.id} scope="col" className="px-1 py-2 text-right">Scheme {d.id}</th>)}
        </tr>
      </thead>
      <tbody className="divide-y divide-[var(--c-line)] border-b border-[var(--c-line)]">
        {rows.map(([label, value]) => <tr key={label}>
          <th scope="row" className="break-words px-1.5 py-1.5 text-left font-normal text-[var(--c-muted)]">{label}</th>
          {ordered.map(d => <td key={d.id} className="num break-words px-1 py-1.5 text-right align-top">{value(d)}</td>)}
        </tr>)}
      </tbody>
    </table>
  </div>;
}

function SchemeCard({ d, on, maxH, farCap, area, onSelect }: { d: Design; on: boolean; maxH: number; farCap: number; area: number; onSelect(): void }) {
  const noun = useApp((s) => typeDef(s.buildingType)?.unitNoun ?? 'units');
  const share = d.farShareOfCap ?? (farCap > 0 ? d.far / farCap : 0);
  return (
    <article
      className="card flex flex-col px-4 pb-4 pt-3.5"
      style={on ? { borderColor: 'var(--c-ink)', boxShadow: 'inset 0 0 0 1px var(--c-ink)' } : undefined}
      aria-label={`Scheme ${d.id}`}
      data-testid={`scheme-${d.id}`}
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="cond text-[20px] font-semibold leading-tight">
            {d.id}. {d.name}
          </div>
          <div className="mt-0.5">
            {d.feasible ? <Counts d={d} /> : <span className="text-[12.5px] font-semibold text-[var(--c-fail)]">Does not fit as drawn</span>}
          </div>
        </div>
      </div>
      <div className="mt-3">
        <Elevation d={d} maxH={maxH} />
      </div>
      <p className="mt-2 text-[12.5px] leading-snug text-[var(--c-muted)]">{d.summary}</p>

      <div className="mt-3">
        <div className="flex items-baseline justify-between text-[13px]">
          <span className="cond num text-[22px] font-semibold">{m2(Math.round(d.gfaM2))}</span>
          <span className="num text-[var(--c-muted)]">
            FAR {n2(d.far)} / {n2(farCap)}
          </span>
        </div>
        <Meter value={share} max={1} colour={on ? 'var(--c-accent)' : 'var(--c-ink-2)'} label={`Scheme ${d.id} FAR reached as a share of the cap`} />
        <div className="num mt-1 text-[12px] text-[var(--c-muted)]">{n1(share * 100)} % of the FAR cap reached · {d.farAreaM2 < d.gfaM2 - 1e-6 ? 'parking excluded from FAR' : 'all floor area counted in FAR'}</div>
      </div>

      <div className="mt-3 border-t border-[var(--c-line)] pt-3">
        <Heights d={d} compact />
      </div>

      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[12.5px]">
        <dt className="text-[var(--c-muted)]">Storeys</dt>
        <dd className="num">{n0(d.floors.length)}</dd>
        <dt className="text-[var(--c-muted)] first-letter:uppercase">{noun}</dt>
        <dd className="num">{d.units > 0 ? n0(d.units) : '–'}</dd>
        <dt className="text-[var(--c-muted)]">Parking</dt>
        <dd className="num">
          {n0(d.parkingProvided)} <span className="text-[var(--c-muted)]">for {n0(d.parkingRequired)} needed</span>
        </dd>
        <dt className="text-[var(--c-muted)]">Open land</dt>
        <dd className="num">{area ? `${n0((d.openLandM2 / area) * 100)} % of the plot` : '–'}</dd>
      </dl>

      {d.binding && (
        <p className="mt-3 rounded-md bg-[var(--c-ground)] px-3 py-2 text-[12.5px] leading-snug" data-testid="binding">
          <span className="font-semibold">Limited by: </span>
          {d.binding.label} <span className="text-[var(--c-muted)]">({d.binding.ruleId === 'ASSUMPTION' ? 'design assumption' : d.binding.ruleId})</span>
          {d.binding.detail && <span className="mt-0.5 block text-[var(--c-ink-2)]">{d.binding.detail}</span>}
        </p>
      )}
      {d.variant && (
        <p className="mt-2 text-[12px] text-[var(--c-muted)]" data-testid="variant">
          {d.id === 'C' && d.name === 'Garden low-rise' ? 'Garden alternative: ' : `Best of ${d.variantsTried ? n0(d.variantsTried) : 'several'} layouts tried: `}{d.variant}
        </p>
      )}

      <div className="mt-auto pt-4">
        <button className={`btn w-full justify-center ${on ? 'btn-primary' : ''}`} data-testid={`design-tab-${d.id}`} aria-pressed={on} onClick={onSelect}>
          {on ? `Scheme ${d.id} is on the map` : `Show scheme ${d.id} on the map`}
        </button>
      </div>
    </article>
  );
}

export function SchemeDetail({ d, plotArea }: { d: Design; plotArea: number }) {
  const guestFloors = useApp(s => typeDef(s.buildingType)?.unitNoun === 'rooms');
  const total = d.gfaM2;
  const actualTotal = d.floors.reduce((s,f)=>s+f.areaM2,0);
  const rounded = roundedGroupAreas(d.floors.map(f => ({ total: f.areaM2 })), d.gfaM2);
  return (
    <div className="space-y-8">
      <div>
        <SubHead right={<Counts d={d} />}>Scheme {d.id} checklist</SubHead>
        <ul className="divide-y divide-[var(--c-line)] border-y border-[var(--c-line)]">
          {d.checks.map((c, i) => (
            <li key={c.ruleId + i} data-testid="check-row" data-rule-id={c.ruleId} data-status={c.status} className="flex gap-2.5 py-2.5">
              <StatusIcon status={c.status} />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-[13.5px] font-medium">{c.label}</span>
                  <span className="flex-none text-[12px] font-medium" style={{ color: STATUS_COLOUR[c.status] }}>
                    {c.notChecked ? 'Not checked' : STATUS_LABEL[c.status]}
                  </span>
                </div>
                <div className="num mt-0.5 grid grid-cols-[auto_1fr] gap-x-2 text-[12.5px] text-[var(--c-ink-2)]">
                  <span className="text-[var(--c-muted)]">Rule</span>
                  <span>
                    {c.required} <span className="text-[var(--c-muted)]">(<RuleIdLink id={c.ruleId} />)</span>
                  </span>
                  <span className="text-[var(--c-muted)]">Scheme</span>
                  <span style={{ color: c.status === 'pass' ? undefined : STATUS_COLOUR[c.status] }}>{c.actual}</span>
                </div>
              </div>
            </li>
          ))}
        </ul>
      </div>
      <div>
        <SubHead>Floor schedule, scheme {d.id}</SubHead>
        <p className="-mt-1 text-[12.5px] text-[var(--c-muted)]">
          Footprint {m2(d.footprintM2)}, open land {m2(d.openLandM2)}
          {plotArea ? ` (${n0((d.openLandM2 / plotArea) * 100)} % of the plot)` : ''}.
        </p>
        <div className="mt-2">
          <Heights d={d} />
        </div>
        <div className="-mx-2 mt-3 max-h-[420px] overflow-auto">
          <table className="tbl" data-testid="floor-table">
            <thead className="sticky top-0 bg-[var(--c-bg)]">
              <tr>
                <th>Floor</th>
                <th>Use</th>
                <th className="r">Level</th>
                <th className="r">Area</th>
              </tr>
            </thead>
            <tbody>
              {[...d.floors].reverse().map((f) => (
                <tr key={f.index}>
                  <td className="num">{f.index === 0 ? 'G' : f.index + 1}</td>
                  <td>
                    <span className="inline-flex items-center gap-1.5 capitalize">
                      <span className="h-2.5 w-2.5 rounded-[2px] border border-black/15" style={{ background: rgb(USE_COLOURS[f.use] ?? USE_COLOURS.residential) }} aria-hidden />
                      {guestFloors && f.use === 'residential' ? 'guest rooms' : f.use}
                    </span>
                  </td>
                  <td className="r">
                    {n1(f.zBottom)}–{n1(f.zTop)} m
                  </td>
                  <td className="r">{m2(rounded[f.index])}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-[var(--c-ink)]">
                <td className="pt-2 font-semibold" colSpan={3}>
                  Total floor area (GFA), {d.floors.length} storeys
                </td>
                <td className="r pt-2 font-semibold" data-testid="gfa-total">
                  {m2(Math.round(total))}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
        <p className="mt-1 text-[12px] text-[var(--c-muted)]">Whole-m² floor areas reconciled to total GFA.</p>
        {Math.abs(actualTotal - d.gfaM2) > 0.5 && <p className="mt-1 text-[12px] text-[var(--c-fail)]">Floor areas add up to {m2(actualTotal)} but the scheme reports {m2(d.gfaM2)}.</p>}
      </div>
    </div>
  );
}

function CoordinatesInput() {
  const plot = useApp(s => s.plot);
  const data = useApp(s => s.data);
  const text = useApp(s => s.coordinateDraft);
  const error = useApp(s => s.coordinateError);
  const setText = useApp(s => s.setCoordinateDraft);
  const setError = useApp(s => s.setCoordinateError);
  return <details className="mt-2 text-sm">
    <summary className="link cursor-pointer">{plot ? 'Edit plot coordinates' : 'Enter plot coordinates instead'}</summary>
    <label className="mt-2 block">Longitude, latitude or latitude, longitude (one corner per line)
      <textarea rows={4} value={text ?? plot?.map(p => p.join(', ')).join('\n') ?? ''} onChange={e => setText(e.target.value)} className="mt-1 block w-full rounded border border-[var(--c-line-strong)] bg-white p-2" />
    </label>
    {error && <p role="alert">Coordinates could not be read. Enter 3–200 valid coordinate pairs, one per line, all in the same order (longitude, latitude or latitude, longitude when every longitude is beyond ±90°).</p>}
    <button className="btn mt-2" disabled={!data?.zones || !data?.roads} onClick={() => {
      const parsed = parseCoordinates(text ?? plot?.map(p => p.join(', ')).join('\n') ?? '');
      setError(!parsed);
      if (parsed) useApp.getState().setPlot(parsed);
    }}>Use coordinates</button>
  </details>;
}
