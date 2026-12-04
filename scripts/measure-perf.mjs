// Laptop-profile performance measurement for the production build.
// Usage: npm run build && npx vite preview --port 5191 --strictPort &  node scripts/measure-perf.mjs [baseUrl]
// Each run: fresh browser context (cold HTTP cache, cache disabled via CDP), 4x CPU slowdown via CDP.
// Metrics:
//   mapMs       navigation start -> map ready (first MapLibre load), from performance.mark('map-ready')
//   envelopeMs  closing click of a hand-drawn plot -> first rendered envelope (performance.mark('envelope-rendered-n'))
//   orbit p95   95th percentile frame time while the camera orbits 180° over 6 s around the plot
import { readFileSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const BASE = process.argv[2] ?? 'http://127.0.0.1:5191/bangkok-plot-envelope/';
const RUNS = 3;

// The example plot from src/ui/format.ts, drawn by hand-like clicks.
const src = readFileSync(new URL('../src/ui/format.ts', import.meta.url), 'utf8');
const block = src.slice(src.indexOf('EXAMPLE_PLOT'), src.indexOf('];', src.indexOf('EXAMPLE_PLOT')));
const PLOT = [...block.matchAll(/\[\s*(100\.\d+)\s*,\s*(13\.\d+)\s*\]/g)].map((m) => [Number(m[1]), Number(m[2])]);
if (PLOT.length < 3) throw new Error('could not read EXAMPLE_PLOT');

const pct = (xs, p) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
};

const results = [];
for (let run = 1; run <= RUNS; run++) {
  const browser = await chromium.launch({ channel: 'chrome' });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });

  await page.goto(BASE, { waitUntil: 'commit' });
  await page.waitForFunction(() => document.body.dataset.mapReady === '1' && !!document.body.dataset.siteData, null, { timeout: 180000 });
  const mapMs = await page.evaluate(() => performance.getEntriesByName('map-ready')[0].startTime);
  const renderer = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2');
    const e = gl.getExtension('WEBGL_debug_renderer_info');
    return gl.getParameter(e.UNMASKED_RENDERER_WEBGL);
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
  results.push({
    run,
    mapMs: Math.round(mapMs),
    envelopeMs: Math.round(envelopeMs),
    orbitP95Ms: Number(pct(frames, 95).toFixed(1)),
    orbitMeanMs: Number((frames.reduce((a, b) => a + b, 0) / frames.length).toFixed(1)),
    frames: frames.length,
    plotAreaM2: Math.round(result.totals.plotAreaM2),
    renderer,
  });
  console.log(JSON.stringify(results.at(-1)));
  await browser.close();
}
writeFileSync(new URL('../docs/perf.json', import.meta.url), JSON.stringify({ date: new Date().toISOString(), base: BASE, cpuThrottle: 4, results }, null, 2) + '\n');
