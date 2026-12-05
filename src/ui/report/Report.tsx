import { ILLUSTRATIVE_NOTE } from '../mapPalette';
import { schemeEnvelope } from '../../engine/designStatus';
// One A4 feasibility summary; the browser prints the same sheet shown in the preview.
import './report.css';
import { RuleSource, RuleIdLink } from '../RuleSource';
import { towerScenarioTitle, towerScenarioSummary, TOWER_SCENARIO_NOTE, selectableConcept, fittingOptionsMessage } from '../schemeOptions';
import { NUMERIC_RULE_LIMITS } from '../../engine/rules';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AssumptionItem, Design, Envelope, Ring } from '../../engine';
import { formatRaiNganWa } from '../../data/geo';
import { useApp } from '../../store';
import { STATUS_COLOUR, STATUS_LABEL } from '../bits';
import { heightsOf } from '../sections';
import { formatRoadWidth } from '../../engine/roadWidth';
import { m, m2, n0, n1, n2, heightPlaneCaption } from '../format';
import { captureViews, PERSPECTIVE_ASPECT, PLAN_ASPECT, type Captured } from './capture';
import { useAssumptions } from '../assumptions/useAssumptions';
import { buildingTypeLabel, roundedGroupAreas, printScale, checkCounts, CONFIDENCE_WORD, floorName, groundFootprint, groupFloors, rulesToPrint, USE_LABEL } from './model';

type Shot = { status: 'pending' } | { status: 'ready'; views: Captured } | { status: 'failed'; reason: string };

const today = () => new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

/** A4 height less the 10 mm print margins, in CSS px. */
const PRINTABLE_PX = (277 * 96) / 25.4;

export default function Report({ onClose, showMassing }: { onClose(): void; showMassing: boolean }) {
  const result = useApp((s) => s.result);
  const plot = useApp((s) => s.plot);
  const site = useApp((s) => s.site);
  const rows = useApp((s) => s.roadRows);
  const data = useApp((s) => s.data);
  const buildingType = useApp((s) => s.buildingType);
  const selected = useApp((s) => s.design);
  const regime = useApp((s) => s.regime);
  const [shot, setShot] = useState<Shot>({ status: 'pending' });
  const [copied, setCopied] = useState(false);
  const [href] = useState(() => window.location.href);
  const [date] = useState(today);
  const [fit, setFit] = useState(1);
  const assumptions = useAssumptions();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const page1 = useRef<HTMLDivElement>(null);

  // Capture the map once, after the sheet is on screen (the sheet covers the camera moves).
  useEffect(() => {
    const map = window.__app?.map;
    if (!map || !plot) {
      setShot({ status: 'failed', reason: 'The 3D map is not running in this browser, so there is no map image.' });
      return;
    }
    const ctl = new AbortController();
    let views: Captured | null = null;
    const t = window.setTimeout(() => {
      captureViews(map, plot, ctl.signal).then(
        (v) => {
          views = v;
          if (ctl.signal.aborted) { URL.revokeObjectURL(v.perspective.url); URL.revokeObjectURL(v.plan.url); return; }
          setShot({ status: 'ready', views: v });
        },
        (e) => {
          if (!ctl.signal.aborted) setShot({ status: 'failed', reason: `The map image could not be made (${e instanceof Error ? e.message : String(e)}).` });
        },
      );
    }, 60);
    return () => {
      window.clearTimeout(t);
      ctl.abort();
      if (views) {
        URL.revokeObjectURL(views.perspective.url);
        URL.revokeObjectURL(views.plan.url);
      }
    };
  }, [plot]);

  // Escape closes; focus starts on the sheet title.
  useEffect(() => {
    titleRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const items = Array.from(document.querySelectorAll<HTMLElement>('.rp-root button:not(:disabled), .rp-root a[href]'));
      const first = items[0], last = items.at(-1);
      if (e.shiftKey && (document.activeElement === first || document.activeElement === titleRef.current)) { e.preventDefault(); last?.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Measure the natural content at print width; keep every row within one A4 page.
  useLayoutEffect(() => {
    const el = page1.current;
    if (!el) return;
    // Rescaling changes text wrapping, which changes the height again. Shrink as needed but grow
    // only on a real change, so the sheet settles instead of re-laying out every frame.
    const measure = () => setFit((prev) => {
      const next = printScale(el.offsetHeight, PRINTABLE_PX);
      // The shrink tolerance is in pixels so it stays inside the print margin at any height.
      return (prev - next) * el.offsetHeight > 4 || next > prev + 0.02 ? next : prev;
    });
    window.addEventListener('beforeprint', measure);
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    measure();
    return () => { observer.disconnect(); window.removeEventListener('beforeprint', measure); };
  }, []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(href);
      setCopied(true);
    } catch {
      window.prompt('Copy this link', href);
    }
    window.setTimeout(() => setCopied(false), 1800);
  };

  const scale = usePreviewScale();
  const t = result?.totals ?? null;
  const area = t?.plotAreaM2 ?? 0;
  const frontIds = new Set((result?.edges ?? []).flatMap(e => [e.roadId, ...(e.frontageSpans ?? []).map(s => s.roadId)]).filter(Boolean));
  const fronts = rows.filter((r) => frontIds.has(r.id));
  const roadName = (r: (typeof rows)[number]) => r.name_en || r.name || 'Unnamed lane';
  const place = fronts.length ? fronts.map(roadName).join(' and ') : 'Plot without a mapped frontage road';
  const zoneCode = site.zone?.code ?? 'zone not mapped';
  const designs = result?.designs ?? [];
  const rejectedTower = designs.find(d=>d.id==='B' && !d.feasible && selectableConcept(d));
  const rejected = designs.filter(d=>!d.feasible && d!==rejectedTower);
  const shownDesign = showMassing ? designs.find(d=>d.id===selected && selectableConcept(d) && schemeEnvelope(d) === regime) : undefined;
  const rules = useMemo(() => (result ? rulesToPrint(result, !!data && !data.waterways) : []), [result, data]);
  const ok = !!result?.ok && !!t;
  const pages = 'A4, 1 page';

  return (
    <div className="rp-root" role="dialog" aria-modal="true" aria-labelledby="rp-title" data-testid="report">
      <div className="rp-bar">
        <button className="btn" onClick={onClose}>
          Back to the study
        </button>
        <p className="rp-bar-note" aria-live="polite" data-testid="report-status">
          {shot.status === 'pending' ? 'Drawing the map views…' : shot.status === 'failed' ? `${pages}, without the map image` : pages}
        </p>
        <button className="btn" onClick={copy}>
          {copied ? 'Link copied' : 'Copy link'}
        </button>
        <button className="btn btn-primary" onClick={() => window.print()} disabled={shot.status === 'pending'} data-testid="report-print">
          Print / Save as PDF
        </button>
      </div>

      <div className="rp-scroll">
        <div className="rp-pages" data-testid="report-sheet" style={scale < 1 ? { zoom: scale } : undefined}>
          <article className="rp-sheet" aria-label="A4 study">
            <div className="rp-content" ref={page1} style={{ zoom: fit }}>
              {/* Title block */}
              <header className="rp-head" data-testid="report-header">
                <div className="rp-head-main">
                  {result && result.plotLocal.length >= 3 && <PlotMark ring={result.plotLocal} />}
                  <h1 id="rp-title" ref={titleRef} tabIndex={-1}>
                    {place}
                  </h1>
                  <p className="rp-head-sub">
                    {fronts.length
                      ? fronts.map((r) => `${formatRoadWidth(r.widthM)} m right-of-way (${r.widthSource === 'bma' ? 'BMA register' : r.widthSource === 'user' ? 'figure entered by hand' : 'guessed from the road type'})`).join('; ')
                      : 'No mapped frontage road'}
                    {site.station ? `, ${n0(site.station.distM)} m to ${site.station.name} station` : ''}
                  </p>
                </div>
                <dl className="rp-tb">
                  <div>
                    <dt>Zone</dt>
                    <dd>{zoneCode}</dd>
                  </div>
                  <div>
                    <dt>Plot area</dt>
                    <dd className="num" data-testid="report-area">
                      {n0(area)} m²
                    </dd>
                    <dd className="rp-tb-sub">{formatRaiNganWa(area)}</dd>
                  </div>
                  <div>
                    <dt>Building type</dt>
                    <dd>{buildingTypeLabel(buildingType)}</dd>
                  </div>
                  <div>
                    <dt>Date</dt>
                    <dd>{date}</dd>
                  </div>
                </dl>
                {ok && result?.issues.filter(i=>i.code==='frontage-manual' || i.code==='frontage-conflict').map(i=><p className="rp-head-sub" key={i.code+i.message} data-testid={i.code==='frontage-manual'?'report-frontage':'report-frontage-conflict'}>{i.message}</p>)}
                <p className="rp-link">
                  <span>Live link:</span>{' '}
                  <a href={href} data-testid="report-link" onClick={e => { if (!e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) { if (window.location.href === href) e.preventDefault(); onClose(); } }}>
                    Plot Envelope · reopen this plot and settings
                  </a>
                </p>
              </header>

              {/* Map views */}
              <section className="rp-figs" aria-label="Map views">
                <Figure aspect={PERSPECTIVE_ASPECT} shot={shot} which="perspective" testId="report-map-3d" alt={`3D view of the plot with the buildable volume${shownDesign ? ` and scheme ${shownDesign.id}` : ''}`} />
                <Figure aspect={PLAN_ASPECT} shot={shot} which="plan" testId="report-map-plan" alt="Plan of the plot, north up, with the setbacks" />
                <ul className="rp-key" aria-label="Map key">
                  <li>
                    <i style={{ background: 'var(--c-plot)' }} />
                    Plot boundary
                  </li>
                  {frontIds.size > 0 && <li><i style={{ background: '#087f83' }} />Road-facing side</li>}
                  <li>
                    <i style={{ background: 'var(--c-volume)' }} />
                    Buildable volume, {regime === 'highrise' ? 'high-rise / extra-large' : 'low-rise'}
                  </li>
                  {shownDesign && (
                    <li>
                      <i style={{ background: 'rgb(176,192,205)' }} />
                      Scheme {shownDesign.id}
                    </li>
                  )}
                  <li>
                    <i style={{ background: '#c7cfd3' }} />
                    Neighbouring buildings (OpenStreetMap)
                  </li>
                  <li data-testid="report-illustrative-note">{ILLUSTRATIVE_NOTE}</li>
                </ul>
              </section>

              {!ok ? (
                <section className="rp-block">
                  <h2>No result for this plot</h2>
                  <ul className="rp-issues">
                    {(result?.issues ?? []).map((i) => (
                      <li key={i.code + i.message}>{i.message}</li>
                    ))}
                  </ul>
                  {rules.length > 0 && <ul className="rp-rule-list" data-testid="report-rules">
                    {rules.map(r=><li key={r.id} data-testid="report-rule"><b>{r.id} · {r.title}</b> — {r.value}</li>)}
                  </ul>}
                </section>
              ) : (
                <>
                  {/* Volume */}
                  <section className="rp-block" data-testid="report-volume" aria-labelledby="rp-vol">
                    <h2 id="rp-vol">
                      The buildable volume
                      <span className="rp-h2-aside num">
                        FAR-counted area cap {m2(t.gfaCapM2)}, FAR {n2(t.farCap)} × {n0(area)} m²{t.farCap > t.farBase ? ` (base ${n2(t.farBase)} plus a bonus)` : ''}
                      </span>
                    </h2>
                    {t.bindingNote && <p className="rp-cap">{t.bindingNote}</p>}
                    {result.envelopes && (
                      <table className="rp-tbl rp-vol">
                        <thead>
                          <tr>
                            <th>Regime</th>
                            <th className="r">Modelled top*</th>
                            <th className="r">Footprint at ground</th>
                            <th className="r">Volume</th>
                            <th>Shaped mostly by</th>
                          </tr>
                        </thead>
                        <tbody>
                          <VolumeRow label="Low-rise (&lt;23 m, &lt;10,000 m²)" e={result.envelopes.lowrise} />
                          <VolumeRow label="High-rise / extra-large" e={result.envelopes.highrise} />
                        </tbody>
                      </table>
                    )}
                    <p className="rp-note">*Modelled top may be a display cutoff. Regime labels assume default rules; switched-off scenarios are not compliance findings. FAR, open-space and eligibility checks constrain designs, not this volume.</p>
                  </section>

                  {/* Schemes */}
                  <section className="rp-block" aria-labelledby="rp-sch">
                    <h2 id="rp-sch">Design options</h2>
                    <p className="rp-note" data-testid="report-fitting-options">{fittingOptionsMessage(designs)}</p>
                    <div className="rp-schemes">
                      {designs.filter(d=>d.feasible).map((d) => (
                        <Scheme key={d.id} d={d} area={area} farCap={t.farCap} buildingType={buildingType} shown={d.id === shownDesign?.id} />
                      ))}
                    </div>
                    {rejected.length > 0 && <div data-testid="report-rejected-concepts">
                      <h3>Attempts that do not fit</h3>
                      {rejected.map(d=>selectableConcept(d)
                        ? <Scheme key={d.id} d={d} area={area} farCap={t.farCap} buildingType={buildingType} shown={d.id===shownDesign?.id} />
                        : <p key={d.id} className="rp-note"><b>Scheme {d.id}:</b> {d.summary}</p>)}
                    </div>}
                    {(rejectedTower || result?.towerScenario?.feasible) && <div className="rp-conditional" data-testid="report-conditional-tower">
                      <h3>{towerScenarioTitle(result?.towerScenario)}</h3>
                      <p className="rp-note">{towerScenarioSummary(result?.towerScenario)}</p>
                      {rejectedTower && <p className="rp-note">{TOWER_SCENARIO_NOTE}</p>}
                      {rejectedTower && <Scheme d={rejectedTower} area={area} farCap={t.farCap} buildingType={buildingType} shown={rejectedTower.id===shownDesign?.id} />}
                    </div>}
                  </section>

                  <div className="rp-detail-grid">
                    <section className="rp-block" data-testid="report-rules" aria-labelledby="rp-rules">
                      <h2 id="rp-rules">Rules that apply</h2>
                      <ul className="rp-rule-list">
                        {rules.map((r) => (
                          <li key={r.id} data-testid="report-rule">
                            <b>{r.id} · {r.title}</b> — {r.value}
                            {!r.enabled && <b className="rp-off"> (Switched off)</b>}
                            <small><RuleSource clause={r.clause} /> · {CONFIDENCE_WORD[r.confidence]}{NUMERIC_RULE_LIMITS[r.id] && <> · Gold volume unchanged. {NUMERIC_RULE_LIMITS[r.id]}</>}</small>
                          </li>
                        ))}
                      </ul>
                    </section>
                    <section className="rp-block" data-testid="report-assumptions" aria-labelledby="rp-asm">
                      <h2 id="rp-asm">Assumptions</h2>
                      <ul className="rp-asm-list">
                        {assumptions.map((a) => <AssumptionRow key={a.id} a={a} />)}
                      </ul>
                      <p className="rp-note">See Assumptions in the linked study for the full basis and what changes if each is wrong.</p>
                    </section>
                  </div>
                </>
              )}
              <footer className="rp-foot">
                <p><b>Concept-stage feasibility, not legal advice.</b> Parking and unit layouts, actual planting, detailed fire access and fire stairs, special-area ordinances, airport heights and EIA determination are not checked or resolved.</p>
                <p>CP56: Bangkok Comprehensive Plan B.E. 2556. MR: Building Control Act ministerial regulations. BMA44: Bangkok Building Control Ordinance B.E. 2544. Data: © OpenStreetMap contributors (ODbL), BMA, OpenFreeMap.</p>
              </footer>
            </div>
          </article>
        </div>
      </div>
    </div>
  );
}

/** Shrinks the preview to fit narrow screens; print ignores it (see report.css). */
function usePreviewScale() {
  const [s, setS] = useState(1);
  useEffect(() => {
    const on = () => setS(Math.min(1, (window.innerWidth - 24) / 794));
    on();
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return s;
}

/** The plot's own outline, north up, as the sheet's mark. */
function PlotMark({ ring }: { ring: Ring }) {
  const xs = ring.map((p) => p[0]);
  const ys = ring.map((p) => p[1]);
  const x0 = Math.min(...xs);
  const y1 = Math.max(...ys);
  const span = Math.max(Math.max(...xs) - x0, y1 - Math.min(...ys), 1);
  const pts = ring.map(([x, y]) => `${(2 + ((x - x0) / span) * 36).toFixed(2)},${(2 + ((y1 - y) / span) * 36).toFixed(2)}`).join(' ');
  return (
    <svg className="rp-mark" viewBox="0 0 40 40" aria-hidden>
      <polygon points={pts} fill="var(--c-accent-soft)" stroke="var(--c-plot)" strokeWidth="2" strokeLinejoin="round" />
    </svg>
  );
}

function Figure({ aspect, shot, which, alt, testId }: { aspect: number; shot: Shot; which: 'perspective' | 'plan'; alt: string; testId: string }) {
  const v = shot.status === 'ready' ? shot.views : null;
  const img = v ? v[which] : null;
  return (
    <figure className={`rp-fig rp-fig-${which}`} style={{ aspectRatio: String(aspect) }} aria-busy={shot.status === 'pending'}>
      {img ? (
        <>
          <img src={img.url} alt={alt} data-testid={testId} />
          {which === 'plan' && v && <PlanMarks metresAcross={v.planMetresAcross} />}
        </>
      ) : shot.status === 'pending' ? (
        <div className="rp-fig-wait" role="status">
          <span className="rp-spin" aria-hidden />
          <span>Drawing the {which === 'plan' ? 'plan' : '3D view'}…</span>
        </div>
      ) : (
        <div className="rp-fig-wait">{shot.status === 'failed' ? shot.reason : ''}</div>
      )}
    </figure>
  );
}

/** North arrow and a scale bar for the north-up plan. */
function PlanMarks({ metresAcross }: { metresAcross: number }) {
  const target = metresAcross * 0.28;
  const nice = [5, 10, 20, 25, 50, 100, 200, 500].reduce((b, x) => (Math.abs(x - target) < Math.abs(b - target) ? x : b), 10);
  const frac = nice / metresAcross;
  return (
    <div className="rp-marks" aria-hidden>
      <svg className="rp-north" viewBox="0 0 20 26">
        <path d="M10 1 L17 22 L10 17 L3 22 Z" fill="var(--c-ink)" />
        <text x="10" y="26" textAnchor="middle" fontSize="7" fontWeight="600" fill="var(--c-ink)">
          N
        </text>
      </svg>
      <div className="rp-scalebar" style={{ width: `${frac * 100}%` }}>
        <span>{nice} m</span>
      </div>
    </div>
  );
}

function VolumeRow({ label, e }: { label: string; e: Envelope }) {
  if (e.empty)
    return (
      <tr>
        <td>{label}</td>
        <td colSpan={4} className="rp-bad">
          {e.emptyReason ?? 'Nothing is left after the setbacks.'}
        </td>
      </tr>
    );
  return (
    <tr>
      <td>{label}</td>
      <td className="r">{m(e.maxHeightM)}</td>
      <td className="r">{m2(groundFootprint(e))}</td>
      <td className="r">{n0(e.volumeM3)} m³</td>
      <td>{e.binding ? `${e.binding.label} (${e.binding.ruleId})` : '–'}</td>
    </tr>
  );
}

export function Scheme({ d, area, farCap, shown, buildingType }: { d: Design; area: number; farCap: number; shown: boolean; buildingType?: string }) {
  const h = heightsOf(d);
  const c = checkCounts(d);
  const share = d.farShareOfCap ?? (farCap > 0 ? d.far / farCap : 0);
  const groups = groupFloors(d.floors);
  const total = Math.round(d.gfaM2);
  const rounded = roundedGroupAreas(groups, d.gfaM2);
  const fails = d.checks.filter((x) => x.status === 'fail');
  const warns = d.checks.filter((x) => x.status === 'warn' && x.ruleId !== 'R27');
  const passes = d.checks.filter((x) => x.status === 'pass' && x.ruleId !== 'R27');
  const water = d.checks.find(x=>x.ruleId==='R27');
  const notPass = [...fails, ...warns];
  const mix = d.unitBreakdown?.filter((u) => u.count > 0);
  return (
    <article className="rp-scheme" data-testid={`report-scheme-${d.id}`}>
      <h3>
        <span>
          <span className="rp-scheme-id">{d.id}</span> {d.name}
        </span>
        <span className="rp-scheme-tags">
          {!d.feasible && <span className="rp-bad">Does not fit as drawn</span>}
          {shown && <span>In the map views</span>}
        </span>
      </h3>
      <div className="rp-gfa">
        <span className="num" data-testid="report-gfa">
          {n0(Math.round(d.gfaM2))}
        </span>{' '}
        m² floor area, <span className="num">FAR {n2(d.far)}</span> of {n2(farCap)} ({n1(share * 100)} % of the cap; {d.farAreaM2 < d.gfaM2 - 1e-6 ? 'parking excluded from FAR' : 'all floor area counted in FAR'})
      </div>
      <dl className="rp-facts">
        <dt>Roof deck</dt>
        <dd className="num">
          <b>{m(h.roofDeckM)}</b>, {n0(h.highRiseLineM)} m high-rise line (R19)
        </dd>
        <dt>Top</dt>
        <dd className="num">
          <b>{m(h.topM)}</b>, {heightPlaneCaption(d, 'report')}
        </dd>
        <dt>Storeys</dt>
        <dd className="num">
          {n0(d.floors.length)}
          <span className="rp-dt-inline">{buildingType === 'hotel' ? 'Rooms' : 'Units'}</span>
          <span data-testid="report-units">
            {d.units > 0 ? n0(d.units) : '–'}
            {mix && mix.length > 0 && <span className="rp-muted"> ({mix.map((u) => `${n0(u.count)} ${u.label}`).join(', ')})</span>}
          </span>
        </dd>
        <dt>Parking</dt>
        <dd className="num" data-testid="report-parking">
          {n0(d.parkingProvided)} spaces <span className="rp-muted">for {n0(d.parkingRequired)} required</span>
        </dd>
        <dt>Open land</dt>
        <dd className="num">
          {m2(d.openLandM2)} <span className="rp-muted">({area ? n0((d.openLandM2 / area) * 100) : '–'} % of the plot)</span>
        </dd>
        {d.binding && (
          <>
            <dt>Limited by</dt>
            <dd>
              {d.binding.label} ({d.binding.ruleId === 'ASSUMPTION' ? 'design assumption' : d.binding.ruleId})
            </dd>
          </>
        )}
      </dl>

      <div className="rp-checks" data-testid={`report-checks-${d.id}`}>
        <p className="rp-counts">
          <b>Checklist</b>
          <span style={{ color: STATUS_COLOUR.pass }}>{c.pass} Passes</span>
          <span style={{ color: STATUS_COLOUR.warn }}>{c.warn} Needs a check</span>
          <span style={{ color: STATUS_COLOUR.fail }}>{c.fail} Fails</span>
        </p>
        {passes.length > 0 && <p className="rp-pass-list">{passes.map((x,i)=><span key={i}>{i>0?'; ':''}{x.label} (<RuleIdLink id={x.ruleId} />)</span>)}</p>}
        {water && water.status !== 'fail' && <p className="rp-pass-list" data-rule-id="R27"><b>Waterway setback (<RuleIdLink id="R27" />)</b>: {water.notChecked ? 'Not checked' : STATUS_LABEL[water.status]} — {water.actual}.</p>}
        {notPass.length > 0 && (
          <ul>
            {fails.map((x, i) => (
              <li key={x.ruleId + i} data-status="fail">
                <span className="rp-st" style={{ color: STATUS_COLOUR.fail }}>
                  {STATUS_LABEL.fail}
                </span>
                <span>
                  <b>{x.label}</b> (<RuleIdLink id={x.ruleId} />): needs {x.required}; the scheme has {x.actual}
                </span>
              </li>
            ))}
            {warns.length > 0 && (
              <li data-status="warn">
                <span className="rp-st" style={{ color: STATUS_COLOUR.warn }}>
                  {STATUS_LABEL.warn}
                </span>
                <span>{warns.map((x,i) => <span key={i} data-rule-id={x.ruleId}>{i>0?'; ':''}{x.label} (<RuleIdLink id={x.ruleId} />){x.notChecked || x.ruleId==='R25' || x.ruleId==='R27' ? ': '+x.actual : ''}</span>)}</span>
              </li>
            )}
          </ul>
        )}
      </div>

      <table className="rp-tbl rp-floors" data-testid={`report-floors-${d.id}`}>
        <thead>
          <tr>
            <th>Floors</th>
            <th>Use</th>
            <th className="r">Per floor, m²</th>
            <th className="r">Area, m²</th>
          </tr>
        </thead>
        <tbody>
          {groups.map((g, i) => (
            <tr key={g.first.index}>
              <td className="num">{g.count === 1 ? floorName(g.first.index) : `${floorName(g.first.index)}–${floorName(g.last.index)}`}</td>
              <td>
                {buildingType === 'hotel' && g.use === 'residential' ? 'Guest rooms' : USE_LABEL[g.use]}
                {g.count > 1 ? <span className="rp-muted">, {g.count} floors</span> : null}
              </td>
              <td className="r">{Math.round(g.minArea) === Math.round(g.maxArea) ? n0(g.maxArea) : `${n0(g.maxArea)} to ${n0(g.minArea)}`}</td>
              <td className="r">{n0(rounded[i])}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={3}>Total floor area (GFA)</td>
            <td className="r" data-testid={`report-floors-total-${d.id}`}>
              {n0(total)}
            </td>
          </tr>
        </tfoot>
      </table>
      <p className="rp-note">Grouped floor areas rounded to whole m², reconciled to total.</p>
    </article>
  );
}

function AssumptionRow({ a }: { a: AssumptionItem }) {
  return <li data-testid="report-assumption" data-id={a.id}>
    <b>{a.label}</b> — {a.value}
  </li>;
}
