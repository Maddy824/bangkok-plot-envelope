import { useEffect, useMemo, useState } from 'react';
import { useApp } from '../store';
import { plotSides } from '../engine/plotSides';
import { makeFrame } from '../engine/geo';
import { detectFrontage, frontageConflict, straightRoadLine } from '../engine/frontage';
import { isPrivateLane } from '../engine/roadNetwork';
import type { LngLat } from '../engine/types';
import { RULES } from '../engine/rules';

export default function FrontageControl() {
  const plot = useApp(s => s.plot);
  const input = useApp(s => s.input);
  const choices = useApp(s => s.frontageOverride);
  const rows = useApp(s => s.roadRows);
  const setChoice = useApp(s => s.setFrontage);
  const reset = useApp(s => s.resetFrontage);
  const highlight = useApp(s => s.setHoverSide);
  const [hovered, setHovered] = useState<number | null>(null);
  const [focused, setFocused] = useState<number | null>(null);
  const [pointerLast, setPointerLast] = useState(true);
  const sides = useMemo(() => plotSides(plot), [plot]);
  const current = !!input && JSON.stringify(input.plot) === JSON.stringify(plot);
  const auto = useMemo(() => {
    if (!input || !current || !sides.length) return [];
    const origin: LngLat = [input.plot.reduce((s,p)=>s+p[0],0)/input.plot.length, input.plot.reduce((s,p)=>s+p[1],0)/input.plot.length];
    const frame = makeFrame(origin);
    const {minM,maxM} = RULES.R34.params;
    const roads = input.roads.map(r => ({ id:r.id, widthM:Math.min(maxM,Math.max(minM,Number.isFinite(r.widthM)?r.widthM:minM)), privateLane:isPrivateLane(r), line:straightRoadLine(r.centerline.map(frame.toLocal)) }));
    return detectFrontage(sides.map(s=>frame.toLocal(s.line[0])),roads);
  }, [input, current, sides]);

  useEffect(() => {
    const active = pointerLast ? hovered ?? focused : focused ?? hovered;
    highlight(sides[active ?? -1]?.line ?? null);
    return () => highlight(null);
  }, [sides, hovered, focused, pointerLast, highlight]);

  const name = (id: string) => {
    const r = rows.find(r=>r.id===id);
    return r ? r.name_en || r.name || 'Unnamed road (' + id + ')' : id;
  };
  const publicRoads = rows.filter(r => r.cls !== 'service' || r.wsrc === 'bma');
  if (!sides.length) return null;
  const manualCount = Object.keys(choices).length;
  const roadSides = new Map<string, number[]>();
  for (const side of sides) {
    const choice = choices[side.index];
    const ids = choice === undefined
      ? [...new Set(auto[side.index]?.frontageSpans?.map(span => span.roadId) ?? [])]
      : choice === null ? [] : [choice];
    const label = (ids.length ? [...new Set(ids.map(name))].join(' / ') : 'No road') + (frontageConflict(auto[side.index],choice) ? ' (mapped road remains)' : '');
    const group = roadSides.get(label) ?? [];
    group.push(side.index + 1);
    roadSides.set(label, group);
  }
  const mapping = current
    ? [...roadSides].sort(([a],[b])=>Number(a==='No road')-Number(b==='No road')).map(([road, indices]) => `S${indices.join(',')}: ${road}`).join(' · ')
    : 'Finding roads…';
  const status = manualCount ? `${manualCount} manual` : 'Automatic';
  return <details className="group mt-4 min-w-0 rounded-md border border-[var(--c-line)]" data-testid="frontage-control"
    onToggle={e=>{if (!e.currentTarget.open) {setHovered(null);setFocused(null);}}}>
    <summary className="flex cursor-pointer list-none items-center gap-2 px-2.5 py-2 text-[12px] hover:bg-[var(--c-ground)]"
      aria-label={`Which sides face a road: ${mapping}. ${status}`} title={`Which sides face a road: ${mapping} · ${status}`}>
      <span aria-hidden="true" className="shrink-0 text-[var(--c-muted)] group-open:rotate-90">▸</span>
      <span className="min-w-0 flex-1 truncate font-medium" data-testid="frontage-summary">Frontage: {mapping}</span>
      <span className={`shrink-0 ${manualCount ? 'font-semibold' : 'text-[var(--c-muted)]'}`}>{status}</span>
    </summary>
    <fieldset className="min-w-0 border-t border-[var(--c-line)] px-2.5 pb-1">
      <legend className="sr-only">Which sides face a road</legend>
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 py-1.5">
        <p className="text-[11px] leading-snug text-[var(--c-muted)]">Directions face outwards. Choices label frontage; mapped roads always limit the study.</p>
        <button type="button" className="link shrink-0 text-[12px]" disabled={!manualCount} onClick={reset}>Reset to automatic</button>
      </div>
      <div className="divide-y divide-[var(--c-line)]">
      {sides.map(side => {
        const id = choices[side.index];
        const automatic = auto[side.index]?.roadId;
        const unsupported = current && id != null && !auto[side.index]?.frontageSpans?.some(span => span.roadId === id);
        const conflict = current && frontageConflict(auto[side.index],id);
        const label = `Side ${side.index+1} · ${side.lengthM.toFixed(1)} m · ${side.direction}`;
        return <div key={side.index} data-testid={`frontage-side-${side.index}`} className="grid min-w-0 items-center gap-x-2 gap-y-1 py-1.5 focus-within:bg-[var(--c-ground)] hover:bg-[var(--c-ground)] sm:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)] sm:py-0.5"
          onMouseEnter={()=>{setHovered(side.index);setPointerLast(true);}} onMouseLeave={()=>setHovered(null)} onFocus={()=>{setFocused(side.index);setPointerLast(false);}} onBlur={()=>setFocused(null)}>
          <label htmlFor={`frontage-${side.index}`} className="text-[12px] font-medium">{label}</label>
          <select id={`frontage-${side.index}`} aria-label={label} aria-invalid={unsupported || undefined} aria-describedby={unsupported || conflict ? `frontage-problem-${side.index}` : undefined} disabled={!current} className="min-w-0 w-full rounded-md border border-[var(--c-line-strong)] bg-[var(--c-surface)] px-1.5 py-1 text-[12px]"
            value={id === undefined ? 'auto' : id === null ? 'none' : 'road:'+id}
            onChange={e=>setChoice(side.index,e.target.value==='auto' ? undefined : e.target.value==='none' ? null : e.target.value.slice(5))}>
            <option value="auto">Automatic: {!current ? 'Finding roads…' : automatic ? name(automatic) : 'No road'}</option>
            <option value="none">No road</option>
            {publicRoads.map(r=><option key={r.id} value={'road:'+r.id}>{name(r.id)} · {r.widthM} m ({r.id})</option>)}
            {id != null && !publicRoads.some(r=>r.id===id) && <option value={'road:'+id}>Unavailable road ({id})</option>}
          </select>
          {(unsupported || conflict) && <div id={`frontage-problem-${side.index}`} className="text-[12px] sm:col-span-2">
            {unsupported && <p className="text-[var(--c-fail)]">This road has no measured adjoining stretch on this side. Choose another road, Automatic or No road.</p>}
            {conflict && <p className="text-[var(--c-check)]">This choice leaves out mapped frontage; the mapped road still limits this side. All adjoining stretches count.</p>}
          </div>}
        </div>;
      })}
      </div>
    </fieldset>
  </details>;
}
