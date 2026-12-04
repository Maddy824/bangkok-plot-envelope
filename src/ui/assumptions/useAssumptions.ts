import { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../store';
import { bySeverity, dataAssumptions, type DataStats } from './dataItems';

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

export function useAssumptions() {
  const result = useApp((s) => s.result);
  const near = useApp((s) => s.site.nearCount);
  const zoneCode = useApp((s) => s.site.zone?.code ?? null);
  const stats = useStats();
  const engine = result?.assumptions;
  const items = useMemo(() => bySeverity([...(engine ?? []), ...dataAssumptions({ stats, near, zoneCode })]), [engine, stats, near, zoneCode]);
  return items;
}
