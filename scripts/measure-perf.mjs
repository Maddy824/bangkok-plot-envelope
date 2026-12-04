// Laptop-profile performance measurement for the production build.
// Usage:
//   npm run build && npx vite preview --port 5191 --strictPort &
//   node scripts/measure-perf.mjs [--base URL] [--gpu real|swiftshader] [--cpu 4] [--runs 3] [--label NAME]
// Each run: fresh browser context (cold HTTP cache, cache disabled via CDP), CPU slowdown via CDP (default 4x).
// --gpu swiftshader runs WebGL in software (ANGLE SwiftShader): a pessimistic stand-in for a weak laptop GPU.
// Output: docs/perf-<label>.json (label defaults to the GPU mode).
// Metrics:
//   mapMs              navigation start -> map ready (first MapLibre load), from performance.mark('map-ready')
//   envelopeMs         closing click of a hand-drawn plot -> first rendered envelope (performance.mark('envelope-rendered-n'))
//   orbitP95Ms/MeanMs  frame times while the camera orbits 180° over 6 s around the plot (fps = 1000 / mean)
//   huge*              window.__app.setPlot(~48,800 m² block) -> its envelope rendered (hugeEnvelopeMs), and the
//                      main-thread long tasks from setPlot until the lazy analyses are done (hugeLongestTaskMs)
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright-core';

const { values: opt, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    base: { type: 'string' },
    gpu: { type: 'string', default: 'real' },
    cpu: { type: 'string', default: '4' },
    runs: { type: 'string', default: '3' },
    label: { type: 'string' },
  },
});
const BASE = opt.base ?? positionals[0] ?? 'http://127.0.0.1:5191/bangkok-plot-envelope/';
const GPU = opt.gpu;
if (GPU !== 'real' && GPU !== 'swiftshader') throw new Error(`--gpu must be real or swiftshader, not ${GPU}`);
const CPU = Number(opt.cpu);
const RUNS = Number(opt.runs);
const LABEL = (opt.label ?? GPU).replace(/[^\w.-]+/g, '-');
const GPU_ARGS = GPU === 'swiftshader' ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : [];

// The example plot from src/ui/format.ts, drawn by hand-like clicks.
const src = readFileSync(new URL('../src/ui/format.ts', import.meta.url), 'utf8');
const block = src.slice(src.indexOf('EXAMPLE_PLOT'), src.indexOf('];', src.indexOf('EXAMPLE_PLOT')));
const PLOT = [...block.matchAll(/\[\s*(100\.\d+)\s*,\s*(13\.\d+)\s*\]/g)].map((m) => [Number(m[1]), Number(m[2])]);
if (PLOT.length < 3) throw new Error('could not read EXAMPLE_PLOT');
// 48,825 m² (just under the 50,000 m² cap) south of Sukhumvit 71: the same block as e2e/break.spec.ts.
const HUGE = [
  [100.5857, 13.7196],
  [100.5869, 13.7196],
  [100.5869, 13.723],
  [100.5857, 13.723],
];

const pct = (xs, p) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
};

const results = [];
for (let run = 1; run <= RUNS; run++) {
  const browser = await chromium.launch({ channel: 'chrome', args: GPU_ARGS });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  if (CPU > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU });

  await page.goto(BASE, { waitUntil: 'commit' });
  await page.waitForFunction(() => document.body.dataset.mapReady === '1' && !!document.body.dataset.siteData, null, { timeout: 180000 });
  const mapMs = await page.evaluate(() => performance.getEntriesByName('map-ready')[0].startTime);
  const renderer = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2');
    const e = gl.getExtension('WEBGL_debug_renderer_info');
    return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  });

  // Centre on the plot and draw it with real clicks; the last click closes it on the first vertex.
  await page.evaluate((plot) => {
    const c = plot.reduce((a, p) => [a[0] + p[0] / plot.length, a[1] + p[1] / plot.length], [0, 0]);
    window.__app.map.jumpTo({ center: c, zoom: 18, pitch: 0, bearing: 0 });
  }, PLOT);
  await page.evaluate(() => new Promise((r) => window.__app.map.once('idle', r)));
  await page.getByRole('button', { name: 'Draw plot' }).click();
  const box = await page.locator('.maplibregl-canvas').boundingBox();
  const px = await page.evaluate((plot) => plot.map((p) => window.__app.map.project(p)).map((q) => [q.x, q.y]), PLOT);
  await page.evaluate(() => {
    window.__lastDown = 0;
    addEventListener('pointerdown', () => (window.__lastDown = performance.now()), true);
  });
  for (const [x, y] of [...px, px[0]]) {
    await page.mouse.click(box.x + x, box.y + y);
    await page.waitForTimeout(250);
  }
  const envelopeMs = await page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const t0 = window.__lastDown;
        const find = () =>
          performance
            .getEntriesByType('mark')
            .filter((m) => m.name.startsWith('envelope-rendered-') && m.startTime >= t0)
            .map((m) => m.startTime)[0];
        const started = performance.now();
        const poll = () => {
          const t = find();
          if (t !== undefined) resolve(t - t0);
          else if (performance.now() - started > 30000) reject(new Error('no envelope after closing click'));
          else setTimeout(poll, 20);
        };
        poll();
      }),
  );
  await page.waitForFunction(() => window.__app.getResult()?.ok !== undefined, null, { timeout: 30000 });
  const result = await page.evaluate(() => window.__app.getResult());
  if (!result?.ok) throw new Error('drawn plot did not compute: ' + JSON.stringify(result?.issues));

  // Orbit 180° around the plot at a client-style oblique angle.
  await page.evaluate((plot) => {
    const c = plot.reduce((a, p) => [a[0] + p[0] / plot.length, a[1] + p[1] / plot.length], [0, 0]);
    window.__app.map.jumpTo({ center: c, zoom: 17.2, pitch: 60, bearing: -20 });
  }, PLOT);
  await page.evaluate(() => new Promise((r) => window.__app.map.once('idle', r)));
  const frames = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const m = window.__app.map;
        const ts = [];
        let on = true;
        const tick = (t) => {
          ts.push(t);
          if (on) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
        m.once('moveend', () => {
          on = false;
          resolve(ts.slice(1).map((t, i) => t - ts[i]));
        });
        m.easeTo({ bearing: m.getBearing() + 180, duration: 6000, easing: (t) => t });
      }),
  );
  const orbitMeanMs = frames.reduce((a, b) => a + b, 0) / frames.length;

  // Huge plot: long tasks from setPlot until its envelope is drawn and the lazy analyses have finished.
  await page.evaluate(() => new Promise((r) => window.__app.map.once('idle', r)));
  const huge = await page.evaluate(
    (plot) =>
      new Promise((resolve) => {
        const long = [];
        const obs = new PerformanceObserver((l) => l.getEntries().forEach((e) => long.push(e.duration)));
        obs.observe({ type: 'longtask' });
        const v0 = Number(document.body.dataset.envelopeVersion ?? 0);
        let frames = 0;
        let counting = true;
        const tick = () => {
          frames++;
          if (counting) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
        const t0 = performance.now();
        window.__app.setPlot(plot);
        let envMs = null;
        const poll = () => {
          const now = performance.now();
          if (envMs === null && Number(document.body.dataset.envelopeVersion ?? 0) > v0) envMs = now - t0;
          const analysing = document.querySelector('[data-testid="limits-loading"], [data-testid="width-sens-loading"]');
          if ((envMs !== null && !analysing && now - t0 > 1500) || now - t0 > 30000) {
            counting = false;
            // Long-task entries are delivered asynchronously; give the observer a moment.
            setTimeout(() => {
              obs.disconnect();
              resolve({ envMs, settledMs: performance.now() - t0, long, frames, ok: window.__app.getResult()?.ok ?? null });
            }, 300);
          } else setTimeout(poll, 25);
        };
        poll();
      }),
    HUGE,
  );
  results.push({
    run,
    mapMs: Math.round(mapMs),
    envelopeMs: Math.round(envelopeMs),
    orbitP95Ms: Number(pct(frames, 95).toFixed(1)),
    orbitMeanMs: Number(orbitMeanMs.toFixed(1)),
    ...(GPU === 'swiftshader' ? { orbitFps: Number((1000 / orbitMeanMs).toFixed(1)) } : {}),
    frames: frames.length,
    plotAreaM2: Math.round(result.totals.plotAreaM2),
    hugeOk: huge.ok,
    hugeEnvelopeMs: huge.envMs === null ? null : Math.round(huge.envMs),
    hugeLongestTaskMs: Math.round(Math.max(0, ...huge.long)),
    hugeLongTasks: huge.long.length,
    hugeLongTaskTotalMs: Math.round(huge.long.reduce((a, b) => a + b, 0)),
    hugeWindowMs: Math.round(huge.settledMs),
    hugeFrames: huge.frames,
    renderer,
  });
  console.log(JSON.stringify(results.at(-1)));
  await browser.close();
}
const out = new URL(`../docs/perf-${LABEL}.json`, import.meta.url);
writeFileSync(out, JSON.stringify({ date: new Date().toISOString(), base: BASE, gpu: GPU, cpuThrottle: CPU, chromeArgs: GPU_ARGS, results }, null, 2) + '\n');
console.log('wrote', out.pathname);
