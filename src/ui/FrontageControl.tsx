import { useEffect, useMemo, useState } from 'react';
import { useApp } from '../store';
import { plotSides } from '../engine/plotSides';
import { makeFrame } from '../engine/geo';
import { detectFrontage, straightRoadLine } from '../engine/frontage';
import { isPrivateLane } from '../engine/roadNetwork';
import type { LngLat } from '../engine/types';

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
    const roads = input.roads.map(r => ({ id:r.id, widthM:r.widthM, privateLane:isPrivateLane(r), line:straightRoadLine(r.centerline.map(frame.toLocal)) }));
    return detectFrontage(sides.map(s=>frame.toLocal(s.line[0])),roads,undefined);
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
  return <fieldset className="mt-4 min-w-0 rounded-md border border-[var(--c-line)] px-3 pb-3" data-testid="frontage-control">
    <legend className="px-1 text-[14px] font-semibold">Which sides face a road</legend>
    <div className="mb-2 flex items-start justify-between gap-2">
      <p className="text-[12px] leading-snug text-[var(--c-muted)]">Sides are numbered around the cleaned plot. Directions face outwards. Road choices must match the mapped geometry.</p>
      <button type="button" className="link shrink-0 text-[12px]" disabled={!Object.keys(choices).length} onClick={reset}>Reset to automatic</button>
    </div>
    <div className="divide-y divide-[var(--c-line)]">
      {sides.map(side => {
        const id = choices[side.index];
        const automatic = auto[side.index]?.roadId;
        const unsupported = current && id != null && !auto[side.index]?.frontageSpans?.some(span => span.roadId === id);
        const label = `Side ${side.index+1} · ${side.lengthM.toFixed(1)} m · ${side.direction}`;
        return <div key={side.index} data-testid={`frontage-side-${side.index}`} className="grid min-w-0 gap-1 py-2 focus-within:bg-[var(--c-ground)] hover:bg-[var(--c-ground)]"
          onMouseEnter={()=>{setHovered(side.index);setPointerLast(true);}} onMouseLeave={()=>setHovered(null)} onFocus={()=>{setFocused(side.index);setPointerLast(false);}} onBlur={()=>setFocused(null)}>
          <label htmlFor={`frontage-${side.index}`} className="text-[13px] font-medium">{label}</label>
          <div className="break-words text-[12px] text-[var(--c-muted)]">Automatic: {!current ? 'Finding roads…' : automatic ? name(automatic) : 'No road'}</div>
          <select id={`frontage-${side.index}`} aria-label={label} aria-invalid={unsupported || undefined} aria-describedby={unsupported ? `frontage-problem-${side.index}` : undefined} disabled={!current} className="min-w-0 w-full rounded-md border border-[var(--c-line-strong)] bg-[var(--c-surface)] px-2 py-2 text-[13px]"
            value={id === undefined ? 'auto' : id === null ? 'none' : 'road:'+id}
            onChange={e=>setChoice(side.index,e.target.value==='auto' ? undefined : e.target.value==='none' ? null : e.target.value.slice(5))}>
            <option value="auto">Automatic</option>
            <option value="none">No road</option>
            {publicRoads.map(r=><option key={r.id} value={'road:'+r.id}>{name(r.id)} · {r.widthM} m ({r.id})</option>)}
            {id != null && !publicRoads.some(r=>r.id===id) && <option value={'road:'+id}>Unavailable road ({id})</option>}
          </select>
          {unsupported && <p id={`frontage-problem-${side.index}`} className="text-[12px] text-[var(--c-fail)]">This road has no measured adjoining stretch on this side. Choose another road, Automatic or No road.</p>}
        </div>;
      })}
    </div>
  </fieldset>;
}
