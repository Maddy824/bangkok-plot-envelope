// Ground-truth runs: real Bangkok condominiums through the engine.
// Run: npx vitest run --config scripts/ground-truth/vitest.config.ts
import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  root: fileURLToPath(new URL('../..', import.meta.url)),
  test: {
    include: ['scripts/ground-truth/*.gt.ts'],
    environment: 'node',
    testTimeout: 120_000,
    silent: false,
  },
});
