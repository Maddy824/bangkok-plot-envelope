import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// GitHub Pages serves the site under /<repo>/, so production builds (and `vite preview` of them) use that base.
export default defineConfig(({ command, isPreview }) => ({
  base: command === 'build' || isPreview ? '/bangkok-plot-envelope/' : '/',
  plugins: [react(), tailwindcss()],
  // Compute workers (src/worker) are module workers.
  worker: { format: 'es' },
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    // These files include real wall-clock engine/shadow latency assertions.
    // Run them without sibling CPU-heavy suites contending for the same cores;
    // keep the existing local and CI latency budgets unchanged.
    maxWorkers: 1,
  },
}));
