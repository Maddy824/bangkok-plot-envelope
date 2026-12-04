// Development-only stand-in result (open the app with ?mock) used to review the
// UI while the rules engine is pending. Never used in production builds.
import type { Design, Face, Floor, Ring, SiteInput, SiteResult, XYZ } from '../engine';
import { centroidLngLat, makeProjector } from '../data/geo';

function inset(r: Ring, d: number): Ring {
  const c = r.reduce((a, p) => [a[0] + p[0] / r.length, a[1] + p[1] / r.length], [0, 0]);
  return r.map((p) => {
    const dx = p[0] - c[0];
    const dy = p[1] - c[1];
    const l = Math.hypot(dx, dy) || 1;
    const k = Math.max(0.05, (l - d) / l);
    return [c[0] + dx * k, c[1] + dy * k];
  });
}
const area = (r: Ring) => Math.abs(r.reduce((s, p, i) => s + p[0] * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * p[1], 0)) / 2;

function prism(r: Ring, z0: number, z1: number, rule: string): Face[] {
  const faces: Face[] = [{ points: r.map(([x, y]) => [x, y, z1] as XYZ), kind: 'roof', ruleId: 'R17' }];
  r.forEach((p, i) => {
    const q = r[(i + 1) % r.length];
    faces.push({ points: [[p[0], p[1], z0], [q[0], q[1], z0], [q[0], q[1], z1], [p[0], p[1], z1]], kind: 'wall', ruleId: i === 0 ? 'R14' : rule });
  });
  return faces;
}

function design(id: 'A' | 'B', plot: number, fp: Ring, n: number, h: number, podium: number): Design {
  const floors: Floor[] = [];
  const tower = inset(fp, 4);
  for (let i = 0; i < n; i++) {
    const ring = i < podium ? fp : tower;
    floors.push({ index: i, use: i === 0 ? 'lobby' : i < podium ? 'parking' : 'residential', zBottom: i * h, zTop: (i + 1) * h, polygons: [[ring]], areaM2: area(ring) });
  }
  const gfa = floors.reduce((s, f) => s + f.areaM2, 0);
  return {
    id,
    name: id === 'A' ? 'Mid-rise slab' : 'Tower on podium',
    summary: id === 'A' ? 'Stops below the 23 m line, so 2–3 m side setbacks apply.' : 'Clears 6 m from every boundary and climbs to the FAR cap.',
    floors,
    gfaM2: gfa,
    farAreaM2: gfa,
    far: gfa / plot,
    footprintM2: area(fp),
    openLandM2: plot - area(fp),
    heightM: n * h,
    roofDeckM: n * h,
    isHighRise: n * h >= 23,
    units: Math.round((gfa * 0.7) / 45),
    parkingRequired: Math.ceil(gfa / 120),
    parkingProvided: Math.ceil(gfa / 115),
    checks: [
      { ruleId: 'R3', label: 'FAR within cap', required: '≤ 8.00', actual: (gfa / plot).toFixed(2), status: 'pass' },
      { ruleId: 'R15', label: 'Open space, 30 % of plot', required: '≥ 30 %', actual: `${Math.round(((plot - area(fp)) / plot) * 100)} %`, status: 'pass' },
      { ruleId: 'R24', label: 'High-rise road frontage', required: 'Road ≥ 10 m', actual: '9.5 m', status: id === 'B' ? 'fail' : 'pass' },
      { ruleId: 'R33', label: 'EIA threshold', required: '< 80 units', actual: 'Check', status: 'warn' },
    ],
    feasible: id === 'A',
  };
}

export function mockResult(input: SiteInput): SiteResult {
  const origin = centroidLngLat(input.plot);
  const proj = makeProjector(origin);
  const plotLocal: Ring = input.plot.map(proj);
  const A = area(plotLocal);
  const low = inset(plotLocal, 3);
  const high = inset(plotLocal, 6);
  const off = input.buildingType === 'office' ? 1 : 0;
  return {
    ok: true,
    issues: [{ code: 'mock', severity: 'info', message: 'Preview data: the rules engine is not connected in this build.' }],
    origin,
    plotLocal,
    edges: plotLocal.map((_, i) => ({ index: i, lengthM: 10, roadId: i === 0 ? input.roads[0]?.id ?? null : null, centerlineDistM: null })),
    rules: [
      { id: 'R3', title: 'FAR (floor area ratio)', value: '≤ 8 : 1', clause: 'Bangkok plan 2556, ข้อ 22', confidence: 'H', enabled: true, applies: true },
      { id: 'R14', title: 'Road setback', value: '3.0 m from boundary', clause: 'MR55 ข้อ 41', confidence: 'H', enabled: !input.options.disabledRules.includes('R14'), applies: true },
      { id: 'R17', title: 'Height from road width', value: '≤ 2 × distance to far side', clause: 'MR55 ข้อ 44', confidence: 'M', enabled: true, applies: true },
      { id: 'R21', title: 'Boundary setback', value: '2 m to 9 m, 3 m above', clause: 'MR55 ข้อ 50', confidence: 'H', enabled: true, applies: true },
    ],
    totals: {
      plotAreaM2: A,
      farBase: 8,
      farCap: 8 * (1 + input.options.farBonusPct / 100),
      gfaCapM2: A * 8 * (1 + input.options.farBonusPct / 100),
      osrPct: 4,
      openSpacePctOfPlot: 30,
      coverageMaxAtCapM2: A * 0.68,
      bindingNote: 'The 23 m high-rise line limits option A; the 6 m ring limits option B.',
    },
    envelopes: {
      lowrise: { regime: 'lowrise', maxHeightM: 22.99, tiers: [{ zFrom: 0, zTo: 22.99, polygons: [[low]] }], faces: prism(low, 0, 22.99, 'R21'), volumeM3: area(low) * 23, empty: false, emptyReason: null },
      highrise: { regime: 'highrise', maxHeightM: 60, tiers: [{ zFrom: 0, zTo: 60, polygons: [[high]] }], faces: prism(high, 0, 60, 'R23'), volumeM3: area(high) * 60, empty: false, emptyReason: null },
    },
    designs: [design('A', A, inset(low, 0.5), 7 - off, 3.2, 1), design('B', A, inset(high, 0.5), 16 + off, 3.2, 3)],
  };
}
