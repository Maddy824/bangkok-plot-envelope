// Reproduces the table in docs/ground-truth/GROUND-TRUTH.md from docs/ground-truth/cases.json.
// npx vitest run --config scripts/ground-truth/vitest.config.ts
// Writes docs/ground-truth/results.json (every number in the table) and prints the table.
// Assertions are on the documented verdicts (cases.json `expected`), so a change in the engine that moves
// a verdict shows up here as a failure to look at, not as a silent change in the doc.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { evaluate, type GtCase, type Row } from './harness';

const docDir = fileURLToPath(new URL('../../docs/ground-truth/', import.meta.url));
const file = JSON.parse(readFileSync(docDir + 'cases.json', 'utf8')) as {
  cases: (GtCase & { expected?: Partial<Pick<Row, 'fits' | 'highRiseLegalR24' | 'footprintInside' | 'topUnderPlane' | 'gfaUnderCap' | 'openSpaceOk'>> })[];
};

const fmt = (x: number | null | undefined, d = 0) => (x == null ? '–' : x.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d }));
const yn = (b: boolean | null | undefined) => (b == null ? '?' : b ? 'yes' : 'NO');

function line(c: GtCase, r: Row): string {
  if (!r.ok) return `| ${c.name} | ${r.zone} | – | – | – | engine refused: ${r.issues.join(', ')} |`;
  const f = r.frontage.map((x) => `${x.name || x.roadId} ${x.widthM} m (${x.source}), ${x.frontageM} m frontage`).join('; ');
  const schemes = r.schemes.map((s) => `${s.id} ${s.feasible ? Object.values(s.roadChecks).includes('warn') ? 'conditional (road checks)' : 'ok' : 'fails ' + s.fails.join('/')} ${fmt(s.gfaM2)} m²`).join('; ');
  return [
    '',
    `${c.name} (${r.variant})`,
    r.zone,
    `${c.published.roadName}: ${fmt(c.published.roadWidthM, 1)} m published; tool: ${f}`,
    `${fmt(c.published.plotM2)} / ${fmt(r.plotM2)} (${r.plotDiffPct! > 0 ? '+' : ''}${fmt(r.plotDiffPct, 1)}%)`,
    `${fmt(c.published.gfaM2)} m² (FAR ${fmt(r.farPublished, 2)}), ${c.published.storeys ?? '–'} st, ${fmt(c.published.heightM, 1)} m`,
    `FAR ${r.farCap}, cap ${fmt(r.gfaCapM2)} m²; plane ${fmt(r.planeMinAtFootprintM, 1)}–${fmt(r.planeMaxAtFootprintM, 1)} m at footprint vs top ${r.topM} m; R24 ${r.highRiseLegalR24 === null ? 'needs a check' : yn(r.highRiseLegalR24)}; ${schemes}; best ${r.bestScheme ? `${r.bestScheme.id} ${fmt(r.bestScheme.gfaM2)} m² FAR ${r.bestScheme.far}` : 'none'}`,
    `fits ${r.regime}: ${yn(r.fits)}${r.failures.length ? ' — ' + r.failures.join('; ') : ''}`,
    '',
  ].join(' | ');
}

describe('ground truth: real ย.10 condominiums through the engine', () => {
  const rows: Row[] = [];
  for (const c of file.cases) {
    const notRun = (c as { notRun?: string }).notRun;
    if (notRun || !c.plot.outline.length) {
      // Figures-only case: FAR and regime from the published numbers, no geometry.
      it(`${c.id}: ${c.name} (figures only)`, () => {
        const p = c.published;
        const far = p.gfaM2 != null && p.plotM2 ? p.gfaM2 / p.plotM2 : null;
        console.log(`| ${c.name} | figures only: ${notRun} | plot ${p.plotM2} m², GFA ${p.gfaM2} m², FAR ${far?.toFixed(2)} (cap 8), ${p.storeys} storeys, GFA < 10,000 m²: ${p.gfaM2 != null && p.gfaM2 < 10000} |`);
        if (far != null) expect(far).toBeLessThanOrEqual(8);
      });
      continue;
    }
    it(`${c.id}: ${c.name}`, () => {
      const { row } = evaluate(c);
      rows.push(row);
      console.log(line(c, row));
      for (const v of c.variants ?? []) {
        const alt = evaluate(c, v).row;
        rows.push(alt);
        console.log(line(c, alt));
      }
      expect.soft(row.ok, row.issues.join(', ')).toBe((c.expected as { ok?: boolean } | undefined)?.ok ?? true);
      for (const [k, v] of Object.entries(c.expected ?? {})) expect.soft((row as unknown as Record<string, unknown>)[k], `${c.id}.${k}`).toBe(v);
    });
  }
  it('writes results.json', () => {
    writeFileSync(docDir + 'results.json', JSON.stringify({ generated: 'npx vitest run --config scripts/ground-truth/vitest.config.ts', rows }, null, 2) + '\n');
    expect(rows.length).toBeGreaterThan(0);
  });
});
