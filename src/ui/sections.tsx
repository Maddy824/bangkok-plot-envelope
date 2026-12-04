import { useMemo, useState, type ReactNode } from 'react';
import type { Design, Envelope, Ring } from '../engine';
import { formatRaiNganWa, ringAreaM2 } from '../data/geo';
import { ROAD_WIDTH_MAX, ROAD_WIDTH_MIN, useApp, type RoadRow } from '../store';
import { Empty, STATUS_COLOUR, Section, Stat, StatusIcon } from './bits';
import { CONFIDENCE, EXAMPLE_PLOT, m, m2, n0, n1, n2 } from './format';
import { USE_COLOURS } from './layers';

const SRC_LABEL: Record<RoadRow['widthSource'], string> = { bma: 'BMA register', 'class-default': 'Class default', user: 'Your value' };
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

/* ---------------- Issues ---------------- */

export function Issues() {
  const result = useApp((s) => s.result);
  const drawMessage = useApp((s) => s.drawMessage);
  const zone = useApp((s) => s.site.zone);
  const plot = useApp((s) => s.plot);
  const data = useApp((s) => s.data);
  const items: { sev: 'error' | 'warning' | 'info'; text: string; key: string }[] = [];
  if (drawMessage) items.push({ sev: 'error', text: drawMessage, key: 'draw' });
  if (plot && data?.zones && (!zone || zone.zone !== 'ย.10')) {
    items.push({
      sev: 'warning',
      text: zone
        ? `This plot is in zone ${zone.code}, outside ย.10. The tool only checks ย.10 rules, so treat the numbers as indicative.`
        : 'This plot is outside the mapped zones. The tool only checks ย.10 rules.',
      key: 'zone',
    });
  }
  for (const i of result?.issues ?? []) {
    if (i.code === 'engine-pending') items.push({ sev: 'info', text: 'The rules engine is still loading in this build; rules, envelope and options will appear when it is ready.', key: i.code });
    else items.push({ sev: i.severity, text: i.message, key: i.code + i.message });
  }
  if (!items.length) return null;
  const colour = { error: 'var(--c-fail)', warning: 'var(--c-settle)', info: 'var(--c-envelope)' };
  return (
    <div data-testid="issues" role="status" aria-live="polite" className="space-y-1.5 border-b border-[var(--c-line)] bg-[var(--c-surface)] px-5 py-3 md:px-7">
      {items.map((it) => (
        <p key={it.key} className="flex gap-2 text-[13px] leading-snug">
          <span className="dot mt-[5px]" style={{ background: colour[it.sev] }} aria-hidden />
          <span>
            <span className="sr-only">{it.sev}: </span>
            {it.text}
          </span>
        </p>
      ))}
    </div>
  );
}

/* ---------------- 1 Plot (inputs) ---------------- */

export function PlotSection() {
  const plot = useApp((s) => s.plot);
  const data = useApp((s) => s.data);
  const site = useApp((s) => s.site);
  const rows = useApp((s) => s.roadRows);
  const buildingType = useApp((s) => s.buildingType);
  const setBuildingType = useApp((s) => s.setBuildingType);
  const bonus = useApp((s) => s.farBonusPct);
  const setFarBonus = useApp((s) => s.setFarBonus);
  const area = usePlotArea();
  const heightNote = useMemo(() => {
    const b = data?.buildings;
    if (!b) return null;
    const known = b.features.filter((f) => f.properties.src !== 'estimate').length;
    return `${n0(known)} of ${n0(b.features.length)} surrounding buildings have a mapped height or storey count; the rest are estimated from footprint size and drawn lighter.`;
  }, [data]);

  return (
    <Section id="plot" title="Plot" lead="Draw the plot boundary on the map, then confirm the road it faces and what you plan to build.">
      {!plot ? (
        <div className="space-y-3">
          <Empty>
            {data ? 'No plot yet. Use Draw plot under the map and click each corner; click the first corner again to close it.' : 'Loading site data for central Sukhumvit…'}
          </Empty>
          <button className="btn btn-primary" onClick={() => useApp.getState().setPlot(EXAMPLE_PLOT)} disabled={!data}>
            Load example plot
          </button>
        </div>
      ) : (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <Stat label="Plot area" value={n0(area)} unit="m²" sub={formatRaiNganWa(area)} />
            <div className="min-w-0 rounded-lg border border-[var(--c-line)] bg-[var(--c-surface)] px-3 py-2.5">
              <div className="text-[12px] text-[var(--c-muted)]">Zone</div>
              <div data-testid="zone-chip" className="mt-1 flex items-center gap-2">
                {site.zone ? (
                  <>
                    <span className="h-4 w-4 flex-none rounded-[4px]" style={{ background: site.zone.colour }} aria-hidden />
                    <span className="text-[18px] font-semibold">{site.zone.code}</span>
                  </>
                ) : (
                  <span className="text-[15px] font-semibold text-[var(--c-fail)]">{data?.zones ? 'Not mapped' : 'Unknown'}</span>
                )}
              </div>
              <div className="mt-0.5 text-[11.5px] leading-snug text-[var(--c-muted)]">
                {site.zone?.zone === 'ย.10' ? 'High-density residential' : site.zone ? 'Outside ย.10' : 'Outside ย.10'}
              </div>
            </div>
            <div className="col-span-2 grid sm:col-span-1">
            <Stat
              label="Nearest station"
              value={site.station ? n0(site.station.distM) : '–'}
              unit={site.station ? 'm' : undefined}
              sub={site.station ? site.station.name : data?.stations ? 'None in the data' : 'Station data missing'}
            />
            </div>
          </div>

          <div>
            <h3 className="mb-2 text-[13px] font-semibold">Building type</h3>
            <div className="seg" role="group" aria-label="Building type" data-testid="building-type">
              {(['condo', 'office'] as const).map((t) => (
                <button key={t} aria-pressed={buildingType === t} onClick={() => setBuildingType(t)} data-value={t}>
                  {t === 'condo' ? 'Condominium' : 'Office'}
                </button>
              ))}
            </div>
          </div>

          <div>
            <h3 className="mb-1 text-[13px] font-semibold">Roads next to the plot</h3>
            <p className="mb-2 text-[12px] text-[var(--c-muted)]">Right-of-way width (เขตทาง), boundary to boundary. Edit it if you have the survey figure.</p>
            {rows.length === 0 ? (
              <Empty>{data?.roads ? 'No mapped road within 40 m. Without a road the frontage rules cannot be met.' : 'Road data is missing, so frontage cannot be checked.'}</Empty>
            ) : (
              <RoadList rows={rows} />
            )}
          </div>

          <div>
            <div className="mb-1 flex items-baseline justify-between">
              <label htmlFor="bonus" className="text-[13px] font-semibold">
                FAR bonus
              </label>
              <span className="num text-[13px] font-medium">+{bonus} %</span>
            </div>
            <input id="bonus" type="range" min={0} max={20} step={1} value={bonus} onChange={(e) => setFarBonus(Number(e.target.value))} className="w-full" />
            <p className="text-[12px] text-[var(--c-muted)]">Bonus floor area a condominium can earn: affordable housing (ข้อ 52), rainwater retention (ข้อ 55) or a certified energy-efficient building (ข้อ 56), up to 20 % of the base FAR combined (ผังเมืองรวม กทม. 2556, ข้อ 57). Public open space and park-and-ride bonuses apply only to public buildings.</p>
          </div>
          {heightNote && <p className="text-[12px] text-[var(--c-muted)]">{heightNote}</p>}
          {data && data.missing.length > 0 && (
            <p className="text-[12px] text-[var(--c-settle)]">Some site data did not load ({data.missing.join(', ')}). Those layers are left out.</p>
          )}
        </div>
      )}
    </Section>
  );
}

function RoadList({ rows }: { rows: RoadRow[] }) {
  const edges = useApp((s) => s.result?.edges);
  const [open, setOpen] = useState(false);
  const isFront = (id: string) => edges?.some((e) => e.roadId === id) ?? false;
  // Frontage roads first; otherwise the nearest named road leads.
  const sorted = [...rows].sort((a, b) => Number(isFront(b.id)) - Number(isFront(a.id)) || Number(!!b.name) - Number(!!a.name) || a.distM - b.distM);
  const nFront = sorted.filter((r) => isFront(r.id)).length;
  const head = Math.max(1, nFront);
  const shown = open ? sorted : sorted.slice(0, head);
  return (
    <>
      <ul className="divide-y divide-[var(--c-line)] rounded-lg border border-[var(--c-line)] bg-[var(--c-surface)]">
        {shown.map((r) => (
          <RoadRowItem key={r.id} r={r} frontage={isFront(r.id)} />
        ))}
      </ul>
      {sorted.length > head && (
        <button className="mt-2 text-[12.5px] font-medium text-[var(--c-ink-2)] underline underline-offset-2" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? 'Show frontage only' : `Show ${sorted.length - head} more within 40 m`}
        </button>
      )}
    </>
  );
}

function RoadRowItem({ r, frontage }: { r: RoadRow; frontage: boolean }) {
  const setRoadWidth = useApp((s) => s.setRoadWidth);
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft == null) return;
    const v = Number(draft);
    if (draft.trim() !== '' && Number.isFinite(v)) setRoadWidth(r.id, v);
    setDraft(null);
  };
  const title = r.name_en || r.name || 'Unnamed lane';
  return (
    <li data-testid="road-row" data-road-id={r.id} className="flex items-center gap-3 px-3 py-2.5">
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px] font-medium">
          {title}
          {r.name && r.name_en && <span className="ml-1.5 font-normal text-[var(--c-muted)]">{r.name}</span>}
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-[var(--c-muted)]">
          <span>{CLS_LABEL[r.cls] ?? r.cls}</span>
          <span>{r.distM < 0.5 ? 'touches plot' : `${n0(r.distM)} m away`}</span>
          {frontage && <span className="font-medium text-[var(--c-envelope)]">Frontage</span>}
          <span
            className="rounded-full px-1.5 py-px text-[10.5px] font-medium"
            style={{
              background: r.widthSource === 'bma' ? '#e7f1ea' : r.widthSource === 'user' ? 'var(--c-select)' : 'var(--c-ground)',
              color: r.widthSource === 'bma' ? 'var(--c-comply)' : r.widthSource === 'user' ? 'var(--c-envelope)' : 'var(--c-ink-2)',
            }}
          >
            {SRC_LABEL[r.widthSource]}
          </span>
          {r.widthSource === 'user' && (
            <button className="underline underline-offset-2" onClick={() => setRoadWidth(r.id, null)}>
              Reset
            </button>
          )}
        </div>
      </div>
      <label className="flex items-center gap-1 text-[12px] text-[var(--c-muted)]">
        <span className="sr-only">Width of {title} in metres</span>
        <input
          type="number"
          inputMode="decimal"
          min={ROAD_WIDTH_MIN}
          max={ROAD_WIDTH_MAX}
          step={0.5}
          value={draft ?? String(r.widthM)}
          onChange={(e) => {
            setDraft(e.target.value);
            const v = Number(e.target.value);
            if (e.target.value.trim() !== '' && Number.isFinite(v) && v >= ROAD_WIDTH_MIN && v <= ROAD_WIDTH_MAX) setRoadWidth(r.id, v);
          }}
          onBlur={commit}
          onKeyDown={(e) => e.key === 'Enter' && commit()}
          className="num h-8 w-[68px] rounded-[10px] border border-[var(--c-line-strong)] bg-white px-2 text-right text-[13px] text-[var(--c-ink)]"
        />
        m
      </label>
    </li>
  );
}

/* ---------------- 2 Permitted (rules) ---------------- */

export function PermittedSection() {
  const result = useApp((s) => s.result);
  const toggleRule = useApp((s) => s.toggleRule);
  const setHoverRule = useApp((s) => s.setHoverRule);
  const hoverRule = useApp((s) => s.hoverRule);
  const area = usePlotArea();
  const t = result?.totals;
  return (
    <Section id="permitted" title="Permitted on this plot" lead="What the law allows before any design. Switch a rule off to see how much it costs; hover it to see where it cuts the envelope.">
      {!result ? (
        <Empty>Draw or load a plot to see the rules that apply.</Empty>
      ) : (
        <div className="space-y-4">
          {t ? (
            <>
              <div className="grid grid-cols-2 gap-2">
                <Stat label="Plot area" value={n0(t.plotAreaM2)} unit="m²" sub={formatRaiNganWa(t.plotAreaM2)} />
                <Stat label="FAR (floor area ratio)" value={`≤ ${n2(t.farCap)} : 1`} sub={t.farCap > t.farBase ? `Base ${n0(t.farBase)} plus bonus` : `Base FAR for the zone`} />
                <Stat label="Built-up area (GFA)" value={`≤ ${n0(t.gfaCapM2)}`} unit="m²" sub={`FAR ${n2(t.farCap)} × ${n0(t.plotAreaM2)} m² plot`} />
                <Stat
                  label="Open land required"
                  value={`≥ ${n0(t.plotAreaM2 - t.coverageMaxAtCapM2)}`}
                  unit="m²"
                  sub={`OSR ${n1(t.osrPct)} % of GFA, and at least ${n0(t.openSpacePctOfPlot)} % of plot`}
                />
              </div>
              <p className="rounded-lg bg-[var(--c-select)] px-3 py-2.5 text-[13px] leading-snug">
                <span className="font-semibold">What binds: </span>
                {t.bindingNote}
              </p>
            </>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <Stat label="Plot area" value={n0(area)} unit="m²" sub={formatRaiNganWa(area)} />
            </div>
          )}

          {result.rules.length === 0 ? (
            <Empty>No rules evaluated yet{result.ok ? '' : ' for this plot. See the notes above'}.</Empty>
          ) : (
            <div className="-mx-2 overflow-x-auto">
              <table className="tbl">
                <thead>
                  <tr>
                    <th className="w-9">
                      <span className="sr-only">Applied</span>
                    </th>
                    <th>Parameter</th>
                    <th>Permitted</th>
                    <th>Clause</th>
                  </tr>
                </thead>
                <tbody>
                  {result.rules.map((r) => (
                    <tr
                      key={r.id}
                      onMouseEnter={() => setHoverRule(r.id)}
                      onMouseLeave={() => setHoverRule(null)}
                      className={`${!r.applies ? 'text-[var(--c-muted)]' : ''} ${hoverRule === r.id ? 'bg-[#fdf3e7]' : ''}`}
                    >
                      <td>
                        <input
                          type="checkbox"
                          role="switch"
                          data-testid={`rule-toggle-${r.id}`}
                          aria-label={`Apply ${r.title}`}
                          checked={r.enabled}
                          onChange={() => toggleRule(r.id)}
                          onFocus={() => setHoverRule(r.id)}
                          onBlur={() => setHoverRule(null)}
                          className="h-4 w-4 accent-[var(--c-ink)]"
                        />
                      </td>
                      <td>
                        <div className={`font-medium ${!r.enabled ? 'line-through decoration-[var(--c-muted)]' : ''}`}>{r.title}</div>
                        <div className="text-[11px] text-[var(--c-muted)]">
                          {r.id}
                          {!r.applies && ', not relevant here'}
                          {!r.enabled && ', switched off'}
                        </div>
                      </td>
                      <td className="num">{r.value}</td>
                      <td className="text-[12px]">
                        <div>{r.clause}</div>
                        <div title={CONFIDENCE[r.confidence]} className="mt-0.5 flex items-center gap-1 text-[11px] text-[var(--c-muted)]">
                          <span
                            className="dot"
                            style={{ background: r.confidence === 'H' ? 'var(--c-comply)' : r.confidence === 'M' ? 'var(--c-settle)' : 'var(--c-fail)' }}
                            aria-hidden
                          />
                          {r.confidence === 'H' ? 'High' : r.confidence === 'M' ? 'Medium' : 'Low'} confidence
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </Section>
  );
}

/* ---------------- 3 Envelope ---------------- */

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

export function EnvelopeSection() {
  const result = useApp((s) => s.result);
  const regime = useApp((s) => s.regime);
  const setRegime = useApp((s) => s.setRegime);
  const envs = result?.envelopes;
  return (
    <Section
      id="envelope"
      title="Buildable envelope"
      lead="Setbacks at the ground, the height limit above. Below 23 m the boundary setbacks are 2–3 m; at 23 m and over every part of the building stays 6 m from every boundary."
    >
      {!envs ? (
        <Empty>{result ? 'The envelope appears once the plot passes the checks above.' : 'Draw or load a plot to see its envelope.'}</Empty>
      ) : (
        <div className="space-y-4">
          <div className="seg" role="group" aria-label="Envelope shown on the map">
            <button aria-pressed={regime === 'lowrise'} onClick={() => setRegime('lowrise')}>
              Below 23 m
            </button>
            <button aria-pressed={regime === 'highrise'} onClick={() => setRegime('highrise')}>
              High-rise, 23 m and over
            </button>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {(['lowrise', 'highrise'] as const).map((k) => {
              const e = envs[k];
              return (
                <div
                  key={k}
                  className="rounded-lg border bg-[var(--c-surface)] px-3 py-3"
                  style={{ borderColor: regime === k ? 'var(--c-envelope)' : 'var(--c-line)', background: regime === k ? 'var(--c-select)' : undefined }}
                >
                  <div className="text-[13px] font-semibold">{k === 'lowrise' ? 'Below 23 m' : 'High-rise'}</div>
                  {e.empty ? (
                    <p className="mt-1 text-[12.5px] text-[var(--c-fail)]">{e.emptyReason ?? 'Nothing remains after the setbacks.'}</p>
                  ) : (
                    <dl className="mt-1.5 grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-[12.5px]">
                      <dt className="text-[var(--c-muted)]">Height limit</dt>
                      <dd className="num text-right font-medium">{m(e.maxHeightM)}</dd>
                      <dt className="text-[var(--c-muted)]">Volume</dt>
                      <dd className="num text-right font-medium">{n0(e.volumeM3)} m³</dd>
                      {envelopeRows(e).map((r) => (
                        <FragmentRow key={r.band} label={`Footprint ${r.band}`} value={m2(r.area)} />
                      ))}
                    </dl>
                  )}
                </div>
              );
            })}
          </div>
          <Legend />
        </div>
      )}
    </Section>
  );
}

function FragmentRow({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt className="text-[var(--c-muted)]">{label}</dt>
      <dd className="num text-right font-medium">{value}</dd>
    </>
  );
}

function Legend() {
  const rgb = (c: number[]) => `rgb(${c[0]},${c[1]},${c[2]})`;
  const items: [string, string][] = [
    ['Plot boundary', 'var(--c-plot)'],
    ['Buildable envelope', '#c9d4ea'],
    ['Residential', rgb(USE_COLOURS.residential)],
    ['Office', rgb(USE_COLOURS.office)],
    ['Parking', rgb(USE_COLOURS.parking)],
    ['Lobby', rgb(USE_COLOURS.lobby)],
    ['Amenity', rgb(USE_COLOURS.amenity)],
  ];
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-[12px] text-[var(--c-ink-2)]" aria-label="Map legend">
      {items.map(([l, c]) => (
        <li key={l} className="flex items-center gap-1.5">
          <span className="h-3 w-3 rounded-[3px] border border-black/10" style={{ background: c }} aria-hidden />
          {l}
        </li>
      ))}
    </ul>
  );
}

/* ---------------- 4 Options (designs) ---------------- */

function counts(d: Design) {
  return {
    pass: d.checks.filter((c) => c.status === 'pass').length,
    warn: d.checks.filter((c) => c.status === 'warn').length,
    fail: d.checks.filter((c) => c.status === 'fail').length,
  };
}

export function ComplianceChip() {
  const result = useApp((s) => s.result);
  const design = useApp((s) => s.design);
  const d = result?.designs.find((x) => x.id === design);
  if (!d) return null;
  const c = counts(d);
  return (
    <div className="flex items-center gap-3 rounded-full border border-[var(--c-line)] bg-[var(--c-surface)] px-3 py-1 text-[12px]" aria-label={`Option ${d.id} compliance`}>
      <span className="font-medium">Option {d.id}</span>
      <span className="flex items-center gap-1">
        <span className="dot" style={{ background: 'var(--c-comply)' }} />
        {c.pass} comply
      </span>
      {c.warn > 0 && (
        <span className="flex items-center gap-1">
          <span className="dot" style={{ background: 'var(--c-settle)' }} />
          {c.warn} to settle
        </span>
      )}
      {c.fail > 0 && (
        <span className="flex items-center gap-1">
          <span className="dot" style={{ background: 'var(--c-fail)' }} />
          {c.fail} fail
        </span>
      )}
    </div>
  );
}

function Elevation({ d, maxH }: { d: Design; maxH: number }) {
  const W = 120;
  const H = 72;
  const maxA = Math.max(1, ...d.floors.map((f) => f.areaM2));
  const sy = (H - 4) / Math.max(1, maxH);
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden className="mx-auto block">
      <line x1="0" x2={W} y1={H - 0.5} y2={H - 0.5} stroke="var(--c-line-strong)" />
      {d.floors.map((f) => {
        const w = Math.max(6, (f.areaM2 / maxA) * (W - 20));
        const c = USE_COLOURS[f.use] ?? USE_COLOURS.residential;
        return (
          <rect
            key={f.index}
            x={(W - w) / 2}
            y={H - 1 - f.zTop * sy}
            width={w}
            height={Math.max(0.8, (f.zTop - f.zBottom) * sy - 0.6)}
            fill={`rgb(${c[0]},${c[1]},${c[2]})`}
            stroke="rgba(0,0,0,.18)"
            strokeWidth="0.4"
          />
        );
      })}
    </svg>
  );
}

export function OptionsSection() {
  const result = useApp((s) => s.result);
  const selected = useApp((s) => s.design);
  const setDesign = useApp((s) => s.setDesign);
  const designs = result?.designs ?? [];
  const area = result?.totals?.plotAreaM2 ?? 0;
  const farCap = result?.totals?.farCap ?? 0;
  const maxH = Math.max(1, ...designs.map((d) => d.heightM));
  const d = designs.find((x) => x.id === selected) ?? designs[0];

  const rows: [string, (d: Design) => ReactNode][] = [
    ['Built-up area', (d) => m2(d.gfaM2)],
    ['FAR used', (d) => (
      <>
        {n2(d.far)} <span className="text-[var(--c-muted)]">of {n2(farCap)}</span>
      </>
    )],
    ['Storeys', (d) => n0(d.floors.length)],
    ['Height', (d) => m(d.heightM)],
    ['Units', (d) => (d.units > 0 ? n0(d.units) : '–')],
    ['Parking', (d) => (
      <>
        {n0(d.parkingProvided)} <span className="text-[var(--c-muted)]">of {n0(d.parkingRequired)} required</span>
      </>
    )],
    ['Open space', (d) => (
      <>
        {area ? n0((d.openLandM2 / area) * 100) : '–'} % <span className="text-[var(--c-muted)]">of plot</span>
      </>
    )],
    ['Checks', (d) => {
      const c = counts(d);
      return (
        <span className="inline-flex flex-wrap justify-end gap-x-2">
          <span style={{ color: 'var(--c-comply)' }}>{c.pass} comply</span>
          {c.warn > 0 && <span style={{ color: 'var(--c-settle)' }}>{c.warn} to settle</span>}
          {c.fail > 0 && <span style={{ color: 'var(--c-fail)' }}>{c.fail} fail</span>}
        </span>
      );
    }],
  ];

  return (
    <Section id="options" title="Options" lead="Two schemes that fit the envelope, worked floor by floor. Select one to show it on the map.">
      {designs.length === 0 ? (
        <Empty>{result ? 'No option fits yet. The notes at the top say why.' : 'Draw or load a plot to generate options.'}</Empty>
      ) : (
        <div className="space-y-6">
          <div className="-mx-2 overflow-x-auto">
            <table className="tbl" style={{ tableLayout: 'fixed' }}>
              <thead>
                <tr>
                  <th className="w-[28%]" />
                  {designs.map((x) => (
                    <th key={x.id} className="align-top" style={{ background: x.id === d?.id ? 'var(--c-select)' : undefined, borderRadius: '8px 8px 0 0' }}>
                      <Elevation d={x} maxH={maxH} />
                      <div className="mt-2 text-[13.5px] font-semibold text-[var(--c-ink)]">
                        {x.id}. {x.name}
                      </div>
                      <p className="mt-0.5 text-[12px] font-normal leading-snug text-[var(--c-muted)]">{x.summary}</p>
                      <button
                        className={`btn mt-2 ${x.id === d?.id ? 'btn-primary' : ''}`}
                        data-testid={`design-tab-${x.id}`}
                        aria-pressed={x.id === d?.id}
                        onClick={() => setDesign(x.id)}
                      >
                        {x.id === d?.id ? 'Selected' : 'Select'}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map(([label, f]) => (
                  <tr key={label}>
                    <td className="text-[var(--c-muted)]">{label}</td>
                    {designs.map((x) => (
                      <td key={x.id} className="r" style={{ background: x.id === d?.id ? 'var(--c-select)' : undefined }}>
                        {f(x)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {d && <Scheme d={d} plotArea={area} />}
        </div>
      )}
    </Section>
  );
}

function Scheme({ d, plotArea }: { d: Design; plotArea: number }) {
  const total = d.floors.reduce((s, f) => s + f.areaM2, 0);
  return (
    <div className="space-y-5">
      <div>
        <h3 className="text-[15px] font-semibold">
          Option {d.id} checklist
          {!d.feasible && <span className="ml-2 text-[12px] font-medium text-[var(--c-fail)]">Does not fit as drawn</span>}
        </h3>
        <ul className="mt-2 divide-y divide-[var(--c-line)] rounded-lg border border-[var(--c-line)] bg-[var(--c-surface)]">
          {d.checks.map((c, i) => (
            <li key={c.ruleId + i} data-testid="check-row" data-status={c.status} className="flex gap-2.5 px-3 py-2.5">
              <StatusIcon status={c.status} />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-[13px] font-medium">{c.label}</span>
                  <span className="flex-none text-[11px] text-[var(--c-muted)]">{c.ruleId}</span>
                </div>
                <div className="num mt-0.5 grid grid-cols-[auto_1fr] gap-x-2 text-[12px] text-[var(--c-ink-2)]">
                  <span className="text-[var(--c-muted)]">Required</span>
                  <span>{c.required}</span>
                  <span className="text-[var(--c-muted)]">This option</span>
                  <span style={{ color: c.status === 'pass' ? undefined : STATUS_COLOUR[c.status] }}>{c.actual}</span>
                </div>
              </div>
            </li>
          ))}
        </ul>
      </div>
      <div>
        <h3 className="text-[15px] font-semibold">Area statement, option {d.id}</h3>
        <p className="mt-0.5 text-[12px] text-[var(--c-muted)]">
          Footprint {m2(d.footprintM2)}, open land {m2(d.openLandM2)}
          {plotArea ? ` (${n0((d.openLandM2 / plotArea) * 100)} % of plot)` : ''}. Roof deck at {m(d.roofDeckM)}
          {d.isHighRise ? ', a high-rise building' : ', below the 23 m high-rise line'}.
        </p>
        <div className="-mx-2 mt-2 max-h-[420px] overflow-auto">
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
              {[...d.floors].reverse().map((f) => {
                const c = USE_COLOURS[f.use] ?? USE_COLOURS.residential;
                return (
                  <tr key={f.index}>
                    <td className="num">{f.index === 0 ? 'G' : f.index + 1}</td>
                    <td>
                      <span className="inline-flex items-center gap-1.5 capitalize">
                        <span className="h-2.5 w-2.5 rounded-[2px] border border-black/10" style={{ background: `rgb(${c[0]},${c[1]},${c[2]})` }} aria-hidden />
                        {f.use}
                      </span>
                    </td>
                    <td className="r">
                      {n1(f.zBottom)}–{n1(f.zTop)} m
                    </td>
                    <td className="r">{m2(f.areaM2)}</td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-[var(--c-ink)]">
                <td className="pt-2 font-semibold" colSpan={3}>
                  Total built-up area (GFA), {d.floors.length} storeys
                </td>
                <td className="r pt-2 font-semibold" data-testid="gfa-total">
                  {m2(total)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
        {Math.abs(total - d.gfaM2) > 0.5 && (
          <p className="mt-1 text-[12px] text-[var(--c-fail)]">Floor areas sum to {m2(total)} but the option reports {m2(d.gfaM2)}.</p>
        )}
      </div>
    </div>
  );
}
