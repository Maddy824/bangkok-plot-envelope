import { expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((f) => f.isDirectory() ? files(join(dir, f.name)) : [join(dir, f.name)]);
}
it('UI and store do not import or call geometry engines or inline worker handlers', () => {
  const paths = [...files('src/ui'), 'src/store.ts', 'src/worker/client.ts'].filter(p => /\.tsx?$/.test(p) && !p.endsWith('.test.ts') && !/sun\/(study|handle|neighbours|sun.worker)\.ts$/.test(p));
  for (const p of paths) {
    const code = readFileSync(p, 'utf8').replace(/^(?:import|export) type .*$/gm, '');
    expect(code, p).not.toMatch(/\b(?:computeSite|computeLimits|computeWidthSensitivity|computeNow|computeDay|selectNeighbours|deriveSite|nearCount|InlineWorker)\s*\(/);
    expect(code, p).not.toMatch(/import\s*\{[^}]*\b(?:computeSite|computeLimits|computeWidthSensitivity|computeNow|computeDay|selectNeighbours|deriveSite|nearCount)\b/);
    expect(code, p).not.toMatch(/from ['"][^'"]*(?:\/clip|\/inline|\/handle|\/neighbours|\/data\/(?:site|derive|neighbourStats))['"]/);
  }
});
