import { useEffect, useMemo, useState } from 'react';
import type { LngLat } from '../../engine/types';
import type { BuildingFC } from '../../data/load';
import { useApp } from '../../store';
import { bySeverity, dataAssumptions, type DataStats, type NearCount } from './dataItems';

let statsPromise: Promise<DataStats | null> | null = null;
function useStats(): DataStats | null {
  const [s, setS] = useState<DataStats | null>(null);
  useEffect(() => {
    statsPromise ??= fetch(`${import.meta.env.BASE_URL}data/stats.json`)
      .then((r) => (r.ok && !(r.headers.get('content-type') ?? '').includes('text/html') ? r.json() : null))
      .then((j) => (j ? { retrieved: j.retrieved, bySrc: j.buildings?.bySrc } : null))
      .catch(() => null);
    let alive = true;
    void statsPromise.then((v) => alive && setS(v));
    return () => {
      alive = false;
    };
  }, []);
  return s;
}

const RADIUS = 150;
function nearCount(plot: LngLat[] | null, b: BuildingFC | null | undefined): NearCount | null {
  if (!plot || plot.length < 3 || !b) return null;
  const lon0 = plot.reduce((s, p) => s + p[0], 0) / plot.length;
  const lat0 = plot.reduce((s, p) => s + p[1], 0) / plot.length;
  const kx = 111320 * Math.cos((lat0 * Math.PI) / 180);
  const ky = 110574;
  let total = 0;
  let estimated = 0;
  for (const f of b.features) {
    const g = f.geometry;
    const p = (g.type === 'Polygon' ? g.coordinates[0]?.[0] : g.coordinates[0]?.[0]?.[0]) as number[] | undefined;
    if (!p) continue;
    const dx = (p[0] - lon0) * kx;
    const dy = (p[1] - lat0) * ky;
    if (dx * dx + dy * dy > RADIUS * RADIUS) continue;
    total++;
    if (f.properties.src === 'estimate') estimated++;
  }
  return { total, estimated, radiusM: RADIUS };
}

export function useAssumptions() {
  const result = useApp((s) => s.result);
  const plot = useApp((s) => s.plot);
  const buildings = useApp((s) => s.data?.buildings);
  const zoneCode = useApp((s) => s.site.zone?.code ?? null);
  const stats = useStats();
  const near = useMemo(() => nearCount(plot, buildings), [plot, buildings]);
  const engine = result?.assumptions;
  const items = useMemo(() => bySeverity([...(engine ?? []), ...dataAssumptions({ stats, near, zoneCode })]), [engine, stats, near, zoneCode]);
  return items;
}
