// The Sun control on the map: date presets, a time-of-day slider (Bangkok time) with play, a small
// sky dial of the day's sun path, a legend, and the numbers a developer asks for at that moment.
import { createPortal } from 'react-dom';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useApp } from '../../store';
import { sunPosition, MIN_SHADOW_ALTITUDE_DEG } from '../../engine/sun';
import { css, SHADOW_NEIGHBOUR, SHADOW_SCHEME } from './palette';
import { currentSun, isCurrent, startSunController, sunSummary, useSun } from './store';
import { bangkokToUtc, fmtDate, fmtHM, parseHM, PRESETS, TIME_MAX, TIME_MIN } from './time';
import { bandText, floorBands, type ShadeLevel } from './summary';

const STEP_MIN = 5;
const PLAY_STEP_MIN = 10;
const PLAY_TICK_MS = 160;

/** Read-only test hook, window.__app.sun.getSummary() (main.tsx creates window.__app before render). */
function installHook() {
  const w = window as unknown as { __app?: Record<string, unknown> };
  if (w.__app) w.__app.sun = { getSummary: sunSummary };
}

function SunGlyph({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden className="flex-none">
      <circle cx="8" cy="8" r="3.2" fill="var(--c-volume)" stroke="var(--c-volume-ink)" strokeWidth="1" />
      {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => {
        const r = (a * Math.PI) / 180;
        return <line key={a} x1={8 + Math.sin(r) * 5.2} y1={8 - Math.cos(r) * 5.2} x2={8 + Math.sin(r) * 7} y2={8 - Math.cos(r) * 7} stroke="var(--c-volume-ink)" strokeWidth="1.2" strokeLinecap="round" />;
      })}
    </svg>
  );
}

/**
 * Plan view of the sky, north up: the horizon is the rim, the zenith the centre. The day's path is
 * drawn from sunrise to sunset; the dot is the sun now, the ink tick the way shadows point.
 * In Bangkok from April to August the noon sun passes north of the centre, so shadows point south.
 */
function SkyDial({ dateISO, minutes, origin }: { dateISO: string; minutes: number; origin: [number, number] }) {
  const R = 34;
  const toXY = (az: number, alt: number): [number, number] => {
    const r = (R * (90 - Math.max(0, alt))) / 90;
    const a = (az * Math.PI) / 180;
    return [R + 4 + r * Math.sin(a), R + 4 - r * Math.cos(a)];
  };
  const path = useMemo(() => {
    const pts: string[] = [];
    for (let m = 5 * 60; m <= 19 * 60 + 30; m += 10) {
      const p = sunPosition(bangkokToUtc(dateISO, m), origin[1], origin[0]);
      if (p.altitudeDeg > 0) pts.push(toXY(p.azimuthDeg, p.altitudeDeg).map((v) => v.toFixed(1)).join(','));
    }
    return pts.join(' ');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dateISO, origin[0], origin[1]]);
  const now = sunPosition(bangkokToUtc(dateISO, minutes), origin[1], origin[0]);
  const up = now.altitudeDeg > 0;
  const [sx, sy] = toXY(now.azimuthDeg, now.altitudeDeg);
  const c = R + 4;
  const a = (now.azimuthDeg * Math.PI) / 180;
  const len = up ? Math.min(R, 6 + R * (1 - now.altitudeDeg / 90)) : 0;
  return (
    <svg width={2 * c} height={2 * c} viewBox={`0 0 ${2 * c} ${2 * c}`} role="img" aria-label={`Sun path on ${fmtDate(dateISO)}, plan view with north up`} className="flex-none">
      <circle cx={c} cy={c} r={R} fill="var(--c-raise)" stroke="var(--c-line-strong)" />
      <circle cx={c} cy={c} r={R / 2} fill="none" stroke="var(--c-line)" strokeDasharray="2 2" />
      <line x1={c} y1={c - R} x2={c} y2={c - R + 5} stroke="var(--c-ink-2)" />
      <text x={c} y={c - R + 13} textAnchor="middle" fontSize="8" fill="var(--c-muted)" fontFamily="var(--font-cond)">
        N
      </text>
      {path && <polyline points={path} fill="none" stroke="var(--c-volume)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />}
      {up && <line x1={c} y1={c} x2={c - Math.sin(a) * len} y2={c + Math.cos(a) * len} stroke="var(--c-ink)" strokeWidth="2" strokeLinecap="round" />}
      {up && <circle cx={sx} cy={sy} r="4" fill="var(--c-volume)" stroke="var(--c-volume-ink)" strokeWidth="1.2" />}
      <circle cx={c} cy={c} r="1.6" fill="var(--c-ink)" />
    </svg>
  );
}

const LEVEL_FILL: Record<ShadeLevel, string> = { most: 'var(--c-ink)', part: 'var(--c-ink-2)', little: 'var(--c-line-strong)' };

/** Floors stacked like a section, ground at the bottom; each bar's length is its facade share in shade. */
function FloorStack({ rows }: { rows: { floorIndex: number; shadedPct: number }[] }) {
  const n = rows.length;
  const h = Math.max(2, Math.min(7, Math.floor(112 / Math.max(1, n))));
  const gap = h >= 5 ? 1 : 0.5;
  return (
    <svg width="64" height={n * (h + gap)} aria-hidden className="flex-none">
      {[...rows].reverse().map((r, i) => (
        <g key={r.floorIndex}>
          <rect x="0" y={i * (h + gap)} width="64" height={h} fill="var(--c-ground)" />
          <rect x="0" y={i * (h + gap)} width={(64 * r.shadedPct) / 100} height={h} fill={LEVEL_FILL[r.shadedPct >= 70 ? 'most' : r.shadedPct >= 30 ? 'part' : 'little']} />
        </g>
      ))}
    </svg>
  );
}

const pct = (v: number | null | undefined) => (v == null ? '–' : `${Math.round(v)} %`);

export function SunControl({ showMassing, compact }: { showMassing: boolean; compact?: boolean }) {
  const on = useSun((s) => s.on);
  const plot = useApp((s) => s.plot);
  useEffect(() => {
    installHook();
    startSunController();
    useSun.getState().setOn(true);
    return () => useSun.getState().setOn(false);
  }, []);
  useEffect(() => useSun.getState().setSchemeShown(showMassing), [showMassing]);
  useEffect(() => {
    const f = requestAnimationFrame(() => {
      const control = document.querySelector<HTMLElement>(on ? '[data-testid="sun-slider"]' : '[data-testid="sun-toggle"]');
      control?.focus({ preventScroll: !compact });
      if (compact && on) control?.parentElement?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
    return () => cancelAnimationFrame(f);
  }, [on, compact]);
  if (!plot) return null;
  const place = compact ? 'relative flex-none' : 'absolute right-3 top-[62px]';
  if (!on)
    return (
      <div className={`pointer-events-none ${place} flex justify-end`}>
        <button className="btn pointer-events-auto shadow-[0_2px_8px_rgba(20,32,41,.12)]" aria-expanded={false} onClick={() => useSun.getState().setOn(true)} data-testid="sun-toggle">
          <SunGlyph />
          Sun and shadow
        </button>
      </div>
    );
  return <SunPanel compact={compact} place={place} />;
}

function SunPanel({ compact, place }: { compact?: boolean; place: string }) {
  const s = useSun();
  const result = useApp((a) => a.result);
  const design = useApp((a) => a.design);
  const origin = (result?.origin ?? [100.5708, 13.7375]) as [number, number];
  const sun = currentSun(s, origin);
  const tooLow = sun.altitudeDeg < MIN_SHADOW_ALTITUDE_DEG;
  const [open, setOpen] = useState(!compact);
  const [details, setDetails] = useState(false);
  const [timeText, setTimeText] = useState(fmtHM(s.minutes));
  useEffect(() => setTimeText(fmtHM(s.minutes)), [s.minutes]);

  // Play: step through the day; stop at the end.
  useEffect(() => {
    if (!s.playing) return;
    const t = window.setInterval(() => {
      const st = useSun.getState();
      if (!st.playing) return;
      if (st.minutes >= TIME_MAX) return st.setPlaying(false);
      st.setMinutes(st.minutes + PLAY_STEP_MIN);
    }, PLAY_TICK_MS);
    return () => window.clearInterval(t);
  }, [s.playing]);

  const current = isCurrent(s);
  const n = current ? s.now : null;
  const day = s.day?.key === s.wantDay && !s.dirty ? s.day : null;
  const bands = n ? floorBands(n.floors) : [];
  const casterWord = !s.schemeShown || n?.caster === 'envelope' ? 'the allowed volume' : `scheme ${design}`;
  const at = fmtHM(s.minutes);
  const legend = compact ? document.getElementById('map-legend') : null;

  return (
    <section
      aria-label="Sun and shadow study"
      data-testid="sun-panel"
      className={`pointer-events-auto ${compact ? 'flex flex-none items-center gap-2' : `${place} z-10 w-[288px] max-h-[calc(100%-120px)] overflow-y-auto rounded-lg border border-[var(--c-line-strong)] shadow-[0_2px_10px_rgba(20,32,41,.16)]`} bg-[var(--c-surface)] text-[13px]`}
    >
      {compact && <div className="flex w-[320px] max-w-[calc(100vw-16px)] flex-none items-center gap-2">
        <button className="btn !px-2" aria-label="Sun and shadow details" aria-expanded={details} aria-controls="sun-mobile-details" data-testid="sun-details-toggle" onClick={() => setDetails(!details)}><SunGlyph /> Sun {details ? '▾' : '▴'}</button>
        <input type="range" min={TIME_MIN} max={TIME_MAX} step={STEP_MIN} value={s.minutes} onChange={e => s.setMinutes(Number(e.target.value))} aria-label="Time of day, Bangkok" aria-valuetext={at} className="h-10 min-w-0 flex-1" data-testid="sun-slider" />
        <span className="num">{at}</span>
        <button className="btn !px-2" aria-label="Turn the sun study off" onClick={() => s.setOn(false)} data-testid="sun-off">×</button>
      </div>}
      <span role="status" className="sr-only">{s.playing ? 'Sun study playing' : current ? `Shade results updated for ${at} Bangkok time.` : s.error ? 'Sun study unavailable' : 'Updating shade results…'}</span>
      {legend && createPortal(<span>{tooLow ? 'Sun too low for shadows. Choose a different time.' : 'Magenta: scheme / volume shadow · Slate: neighbour shadow'}</span>, legend)}
      {s.error && <p role="status" className={`px-2 py-1 text-xs text-[var(--c-fail)] ${compact ? 'max-w-[260px]' : ''}`}>Sun analysis did not finish. Turn the sun study off and on again to retry.</p>}
      <SunDetails compact={compact} open={details}>
      <div className={`flex items-center gap-2 border-b border-[var(--c-line)] bg-[var(--c-surface)] px-3 py-2 ${compact ? 'sticky top-0 z-10' : ''}`}>
        <SunGlyph />
        <div className="min-w-0 flex-1 leading-tight">
          <h2 className="cond text-[15px] font-semibold">Sun and shadow</h2>
          <p className="num text-[12px] text-[var(--c-ink-2)]" data-testid="sun-position">
            {sun.altitudeDeg > 0 ? `Azimuth ${Math.round(sun.azimuthDeg)}°, altitude ${Math.round(sun.altitudeDeg)}°` : 'Sun below the horizon'}
          </p>
        </div>
        {compact && <button className="btn" onClick={() => { setDetails(false); document.querySelector<HTMLElement>('[data-testid="sun-details-toggle"]')?.focus(); }}>Close sun details</button>}
        {!compact && <button className="-mr-1 rounded p-1 text-[var(--c-muted)] hover:bg-[var(--c-ground)]" aria-label="Turn the sun study off" onClick={() => s.setOn(false)} data-testid="sun-off">
          <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden>
            <path d="M3 3l8 8M11 3l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
        </button>}
      </div>

      <div className="space-y-2 px-3 py-2.5">
        <div className="seg w-full" role="group" aria-label="Date">
          {PRESETS.map((p) => (
            <button key={p.id} className="flex-1" style={{ padding: "0 4px" }} aria-pressed={s.preset === p.id} onClick={() => s.setPreset(p.id)} data-testid={`sun-date-${p.id}`}>
              {p.label}
            </button>
          ))}
        </div>
        <label className="flex items-center justify-between gap-2 text-[12px]">
          <span>Date in Bangkok (UTC+7)</span>
          <input type="date" value={s.dateISO} onChange={(e) => s.setDate(e.target.value)} className="num min-w-0 rounded-md border border-[var(--c-line-strong)] bg-[var(--c-raise)] px-1.5 py-1" data-testid="sun-date-custom" />
        </label>
        <div className="flex items-center gap-2">
          <button
            className="btn h-8 w-8 justify-center px-0"
            aria-label={s.playing ? 'Pause' : 'Play the day'}
            aria-pressed={s.playing}
            onClick={() => {
              if (!s.playing && s.minutes >= TIME_MAX) s.setMinutes(TIME_MIN);
              s.setPlaying(!s.playing);
            }}
            data-testid="sun-play"
          >
            <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden>
              {s.playing ? <path d="M3 2v8M9 2v8" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" /> : <path d="M3 1.5v9l7.5-4.5z" fill="currentColor" />}
            </svg>
          </button>
          {!compact && <input
            type="range"
            min={TIME_MIN}
            max={TIME_MAX}
            step={STEP_MIN}
            value={s.minutes}
            onChange={(e) => s.setMinutes(Number(e.target.value))}
            aria-label="Time of day, Bangkok"
            aria-valuetext={fmtHM(s.minutes)}
            className="min-w-0 flex-1 accent-[var(--c-volume-ink)]"
            data-testid="sun-slider"
          />}
          <input
            type="time"
            min="06:30"
            max="18:30"
            step={300}
            value={timeText}
            onChange={(e) => {
              setTimeText(e.target.value);
              const m = parseHM(e.target.value);
              if (m != null) {
                s.setMinutes(m);
                setTimeText(fmtHM(useSun.getState().minutes));
              }
            }}
            onBlur={() => setTimeText(fmtHM(useSun.getState().minutes))}
            aria-label="Time, Bangkok (UTC+7)"
            className="num h-8 w-[124px] flex-none rounded-md border border-[var(--c-line-strong)] bg-[var(--c-raise)] px-1.5 text-[13px]"
            data-testid="sun-time"
          />
        </div>
        <p className={`justify-between text-[11.5px] text-[var(--c-muted)] ${compact ? 'hidden' : 'flex'}`}>
          <span>06:30</span>
          <span>{fmtDate(s.dateISO)}, Bangkok time (UTC+7)</span>
          <span>18:30</span>
        </p>
      </div>

      <div className="flex items-start gap-3 border-t border-[var(--c-line)] px-3 py-2.5">
        {!compact && <SkyDial dateISO={s.dateISO} minutes={s.minutes} origin={origin} />}
        <div className={`min-w-0 flex-1 text-[12px] leading-snug ${compact ? 'flex flex-wrap gap-x-3 gap-y-1 [&>p:first-child]:w-full' : 'space-y-1.5'}`}>
          {tooLow ? (
            <p className="font-medium text-[var(--c-check)]" role="status" data-testid="sun-too-low">
              Sun too low for shadows (below 2°). Pick a later or earlier time.
            </p>
          ) : (
            <p className="text-[var(--c-ink-2)]">Shadows on the ground at {at}.</p>
          )}
          <p className="flex items-center gap-1.5">
            <span className="inline-block h-3 w-3 flex-none rounded-[2px]" style={{ background: css(SHADOW_SCHEME) }} />
            Cast by {casterWord}
          </p>
          <p className="flex items-center gap-1.5">
            <span className="inline-block h-3 w-3 flex-none rounded-[2px]" style={{ background: css(SHADOW_NEIGHBOUR) }} />
            Cast by buildings within 250 m (heights may be estimated)
          </p>
          <p className="flex items-center gap-1.5 text-[var(--c-muted)]">
            <span className="inline-block h-3 w-3 flex-none rounded-[2px] border border-[var(--c-accent-hover)]" />
            10 m street strip
          </p>
        </div>
      </div>

      <div className="border-t border-[var(--c-line)]">
        <button className="sun-numbers-button flex w-full items-center justify-between px-3 py-2 text-left text-[12.5px] font-medium hover:bg-[var(--c-ground)]" aria-expanded={open} onClick={() => setOpen(!open)} data-testid="sun-numbers-toggle">
          <span>Shade at {at} on {fmtDate(s.dateISO)}</span>
          <span className="num text-[11.5px] font-normal text-[var(--c-muted)]">{s.error ? 'Unavailable' : current ? (open ? 'Hide' : 'Show') : 'Updating…'}</span>
        </button>
        {open && (
          <div className="space-y-2.5 px-3 pb-3" data-testid="sun-numbers" aria-busy={!current}>
            <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1">
              <dt className="text-[var(--c-ink-2)]">Street frontage shaded by {casterWord}</dt>
              <dd className="cond num text-right text-[15px] font-semibold" data-testid="sun-frontage">
                {n?.frontageShadedPct == null && n && !n.tooLow && !n.strips.length ? 'No frontage' : pct(n?.frontageShadedPct)}
              </dd>
              <dt className="text-[var(--c-ink-2)]">Open land on the plot shaded by neighbours</dt>
              <dd className="cond num text-right text-[15px] font-semibold" data-testid="sun-openland">
                {pct(n?.openLandShadedPct)}
              </dd>
              <dt className="text-[var(--c-ink-2)]">
                Direct sun on the facade of the lowest home floor{day?.floorIndex != null ? ` (floor ${day.floorIndex + 1})` : ''}, {fmtDate(s.dateISO)}, average
              </dt>
              <dd className="cond num text-right text-[15px] font-semibold" data-testid="sun-hours">
                {day?.hours != null ? `${day.hours.toFixed(1)} h` : day ? 'No homes' : '–'}
              </dd>
            </dl>
            {n && n.floors.length > 0 && (
              <div>
                <p className="mb-1 text-[12px] text-[var(--c-ink-2)]">
                  Facade of scheme {design} in neighbours’ shade at {at}
                </p>
                <div className="flex items-end gap-2.5">
                  <FloorStack rows={n.floors} />
                  <ul className="min-w-0 space-y-0.5 text-[12px]" data-testid="sun-floors">
                    {bands.slice(0, 5).map((b) => (
                      <li key={b.from} className="num">
                        {bandText(b)}
                      </li>
                    ))}
                    {bands.length > 5 && <li className="text-[var(--c-muted)]">and {bands.length - 5} more bands</li>}
                  </ul>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
      </SunDetails>
    </section>
  );
}


// Keep expanded controls in the study panel on phones, not over the map.
function SunDetails({ compact, open, children }: { compact?: boolean; open: boolean; children: ReactNode }) {
  if (!compact) return <div id="sun-details">{children}</div>;
  const host = document.getElementById('sun-mobile-details');
  return open && host ? createPortal(<div id="sun-details" className="border-b border-[var(--c-line)] bg-[var(--c-surface)] text-[13px]">{children}</div>, host) : null;
}
