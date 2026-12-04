// Hostile-review attacks through the real UI ("What we tried to break" in README.md).
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

type P = [number, number][];
const EXAMPLE: P = [
  [100.5706, 13.737068],
  [100.5711, 13.737034],
  [100.57114, 13.7373],
  [100.57106, 13.73747],
  [100.57072, 13.7375],
  [100.57064, 13.73733],
];
const GUESSED: P = [
  [100.574105, 13.7369],
  [100.574475, 13.7369],
  [100.574475, 13.73732],
  [100.574105, 13.73732],
];
// 48,825 m² (just under the 50,000 m² cap) south of Sukhumvit 71, with private service lanes inside.
const BIG: P = [
  [100.5857, 13.7196],
  [100.5869, 13.7196],
  [100.5869, 13.723],
  [100.5857, 13.723],
];
// Whole block, 48,825 m², 100% in ย.10-8 (checked with zoneShares).
const STRADDLE: P = [
  [100.54975, 13.7186],
  [100.55025, 13.7186],
  [100.55025, 13.719],
  [100.54975, 13.719],
];

function watchProblems(page: Page): string[] {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push('pageerror: ' + e.message));
  page.on('console', (m) => {
    const t = m.text();
    if ((m.type() === 'error' && !/Failed to load resource/.test(t)) || (m.type() === 'warning' && /React|Warning: /.test(t))) problems.push(t);
  });
  return problems;
}

async function openApp(page: Page, hash = '') {
  await page.goto('/' + hash);
  await page.waitForFunction(() => document.body.dataset.mapReady === '1', null, { timeout: 60_000 });
  await page.waitForFunction(() => !!document.body.dataset.siteData, null, { timeout: 30_000 });
}

/** Set the plot and wait for the engine result for it (ok or not); results arrive from a worker. */
async function setPlot(page: Page, plot: P) {
  await page.evaluate((p) => {
    (window as unknown as { __prev: unknown }).__prev = window.__app.getResult();
    window.__app.setPlot(p);
  }, plot);
  await page.waitForFunction(() => window.__app.isSettled() && window.__app.getResult() !== (window as unknown as { __prev: unknown }).__prev, null, { timeout: 30_000 });
}

test.describe('URL hash tampering', () => {
  const cases: [string, string, RegExp][] = [
    ['garbage', '#%%%garbage&&==', /link could not be read/],
    ['NaN corner', '#p=100.5706,13.737068;NaN,NaN;100.5711,13.737034;100.57114,13.7373', /corner 2 has no valid coordinates/],
    ['huge numbers', '#p=1e308,1e308;2e308,1;3,4', /no valid coordinates/],
    ['very long', '#p=' + Array.from({ length: 5000 }, (_, i) => `${(100.5709 + Math.cos(i / 800) * 2e-4).toFixed(7)},${(13.7373 + Math.sin(i / 800) * 2e-4).toFixed(7)}`).join(';'), /5,000 corners/],
  ];
  for (const [name, hash, msg] of cases) {
    test(`${name}: the app loads and says what was wrong`, async ({ page }) => {
      const problems = watchProblems(page);
      await openApp(page, hash);
      await expect(page.getByTestId('welcome')).toBeVisible();
      await expect(page.getByTestId('welcome-message')).toContainText(msg);
      await expect(page.getByTestId('cta-draw')).toBeEnabled();
      expect(problems, problems.join('\n')).toEqual([]);
    });
  }

  test('a malformed percent-escape in the rule list does not blank the page', async ({ page }) => {
    const problems = watchProblems(page);
    const plot = EXAMPLE.map(([x, y]) => `${x},${y}`).join(';');
    await openApp(page, `#p=${plot}&off=%25`);
    await expect(page.getByTestId('zone-chip')).toContainText('ย.10');
    expect(problems, problems.join('\n')).toEqual([]);
  });

  test('a valid plot outside Bangkok loads with a clear message', async ({ page }) => {
    await openApp(page, '#p=2.3500,48.8500;2.3510,48.8500;2.3510,48.8507;2.3500,48.8507');
    await expect(page.getByTestId('issues')).toContainText('ย.10');
  });
});

test.describe('plots the rules do not cover', () => {
  test('straddling ย.10 and ย.9 is refused with the shares', async ({ page }) => {
    await openApp(page);
    await setPlot(page, STRADDLE);
    await expect(page.getByTestId('issues')).toContainText(/straddles zones: 7\d% in ย\.10-9, 2\d% in ย\.9-24/);
  });

  test('a road through the middle is refused; an interior lot has no frontage', async ({ page }) => {
    await openApp(page);
    // the example plot stretched south across Soi Phrom Chit
    await setPlot(page, EXAMPLE.map(([x, y], i) => [x, i < 2 ? y - 0.0003 : y] as [number, number]));
    await expect(page.getByTestId('issues')).toContainText('runs through the middle of the plot');
    // the example plot moved 60 m north, off the soi
    await setPlot(page, EXAMPLE.map(([x, y]) => [x, y + 0.00055] as [number, number]));
    await expect(page.getByTestId('issues')).toContainText(/No plot edge faces a public road|runs through/);
    await expect(page.getByTestId('issues')).toContainText(/redraw/i);
  });
});

// Optional Chrome thread trace: use the User Timing breadcrumbs to align the
// renderer's RunTask/animation frames with the worker, GPU and observer entries.
async function captureHugeTrace<T>(page: Page, info: TestInfo, action: () => Promise<T>): Promise<T> {
  if (!process.env.E2E_PERF_TRACE) return action();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Tracing.start', {
    categories: 'toplevel,devtools.timeline,disabled-by-default-devtools.timeline,blink.user_timing,gpu,viz',
    transferMode: 'ReturnAsStream',
  });
  try {
    return await action();
  } finally {
    const complete = new Promise<{ stream?: string }>(resolve => cdp.once('Tracing.tracingComplete', resolve));
    await cdp.send('Tracing.end');
    const { stream } = await complete;
    if (stream) {
      const chunks: Buffer[] = [];
      try {
        let eof = false;
        while (!eof) {
          const r = await cdp.send('IO.read', { handle: stream });
          chunks.push(Buffer.from(r.data, r.base64Encoded ? 'base64' : 'utf8'));
          eof = r.eof;
        }
      } finally {
        await cdp.send('IO.close', { handle: stream });
      }
      const path = info.outputPath('huge-plot-chrome-trace.json');
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, Buffer.concat(chunks));
      console.log('Chrome renderer/GPU trace: ' + path);
    }
    await cdp.detach();
  }
}

test('huge plot just under the cap: no main-thread long task over 200 ms while it computes, the map keeps drawing; over the cap is refused', async ({ page }, testInfo) => {
  const problems = watchProblems(page);
  await page.addInitScript(() => { (window as Window & { __perfTrace?: boolean }).__perfTrace = true; });
  await openApp(page);
  // The first envelope ever drawn compiles deck.gl's shaders on the main thread (0.5–3 s in software
  // WebGL); that is not the plot's computation, so draw a small plot first.
  await setPlot(page, EXAMPLE);
  await page.waitForFunction(() => Number(document.body.dataset.envelopeVersion ?? 0) > 0, null, { timeout: 30_000 });
  // MapLibre compiles a basemap shader program the first time a layer type is drawn in a new area
  // (profiled: renderLayer → useProgram → getProgram, ~180 ms in software WebGL, a few ms on a real GPU).
  // That is map start-up cost, not the plot's computation, so visit the big plot once and come back.
  await setPlot(page, BIG);
  await page.waitForFunction(() => window.__app.isSettled() && !document.querySelector('[data-testid="limits-loading"]'), null, { timeout: 60_000 });
  await page.evaluate(() => new Promise((r) => window.__app.map!.once('idle', r)));
  await setPlot(page, EXAMPLE);
  await page.waitForFunction(() => window.__app.isSettled(), null, { timeout: 60_000 });
  await page.evaluate(() => new Promise((r) => window.__app.map!.once('idle', r)));
  // From setPlot until the envelope is drawn and the lazy analyses are done: record long tasks and frame times.
  const m = await captureHugeTrace(page, testInfo, () => page.evaluate(
    (plot) =>
      new Promise<{
        ms: number; envMs: number; long: number[]; frames: number; maxGapMs: number;
        renders: number; beatGapMs: number; diagnostics: unknown;
      }>((resolve) => {
        // Keep the original assertion and observer (including its delivery tail).
        // Record timestamps/attribution separately to establish whether a task
        // occurred in the computation, the 300 ms tail, or straddled either.
        const tasks: ReturnType<PerformanceEntry['toJSON']>[] = [];
        const taskJSON = (e: PerformanceEntry) => ({
          ...e.toJSON(),
          attribution: (e as PerformanceEntry & { attribution?: PerformanceEntry[] }).attribution?.map(a => a.toJSON()),
        });
        const obs = new PerformanceObserver(l => l.getEntries().forEach(e => tasks.push(taskJSON(e))));
        obs.observe({ type: 'longtask' });
        const loaf: ReturnType<PerformanceEntry['toJSON']>[] = [];
        const loafObs = PerformanceObserver.supportedEntryTypes.includes('long-animation-frame')
          ? new PerformanceObserver(l => l.getEntries().forEach(e => loaf.push(e.toJSON())))
          : null;
        loafObs?.observe({ type: 'long-animation-frame' });
        const map = window.__app.map!;
        let renders = 0;
        const renderTimes: number[] = [];
        const onRender = () => { renders++; renderTimes.push(performance.now()); };
        map.on('render', onRender);
        const ts: number[] = [];
        const rafTimes: number[] = [];
        let on = true;
        const tick = (t: number) => {
          ts.push(t);
          rafTimes.push(performance.now());
          if (on) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
        // Main-thread heartbeat: frame pacing also depends on the GPU, this does not.
        let beat = performance.now();
        let beatGapMs = 0;
        const beats: number[] = [beat];
        const hb = window.setInterval(() => {
          const t = performance.now();
          if (on) beatGapMs = Math.max(beatGapMs, t - beat);
          beat = t;
          beats.push(t);
        }, 10);
        const v0 = Number(document.body.dataset.envelopeVersion ?? 0);
        const t0 = performance.now();
        performance.mark('app:huge-plot-start');
        let envMs = 0;
        window.__app.setPlot(plot);
        const poll = () => {
          const now = performance.now();
          if (!envMs && Number(document.body.dataset.envelopeVersion ?? 0) > v0) envMs = now - t0;
          const busy = !window.__app.isSettled() || !envMs || document.querySelector('[data-testid="limits-loading"]');
          if (busy && now - t0 < 30_000) return void setTimeout(poll, 20);
          on = false;
          performance.mark('app:huge-plot-settled');
          map.off('render', onRender);
          const drainBeatGap = now - beat;
          setTimeout(() => {
            const observedUntil = performance.now();
            performance.mark('app:huge-plot-observer-end');
            const undelivered = obs.takeRecords().map(taskJSON);
            loaf.push(...(loafObs?.takeRecords().map(e => e.toJSON()) ?? []));
            obs.disconnect();
            loafObs?.disconnect();
            window.clearInterval(hb);
            beats.push(observedUntil);
            const gaps = ts.slice(1).map((t, i) => t - ts[i]);
            const relative = (t: number) => Math.round(t - t0);
            const beatGaps = beats.slice(1).map((t, i) => ({
              start: relative(beats[i]), end: relative(t), duration: Math.round(t - beats[i]),
            }));
            const timeline = [...performance.getEntriesByType('mark'), ...performance.getEntriesByType('measure')]
              .filter(e => e.name.startsWith('app:') || /^(map-ready|volume-renderer-ready|envelope-rendered-)/.test(e.name))
              .sort((a, b) => a.startTime - b.startTime)
              .map(e => ({ name: e.name, start: relative(e.startTime), end: relative(e.startTime + e.duration), detail: (e as PerformanceMark | PerformanceMeasure).detail }));
            resolve({
              ms: Math.round(now - t0), envMs: Math.round(envMs),
              long: tasks.map(e => Math.round(e.duration)), frames: ts.length,
              maxGapMs: Math.round(Math.max(0, ...gaps)), renders, beatGapMs: Math.round(beatGapMs),
              diagnostics: {
                timeOrigin: performance.timeOrigin, t0, settledAt: relative(now), observedUntil: relative(observedUntil),
                frameCount: window.frames.length, isTop: window === window.top, visibility: document.visibilityState,
                tasks: tasks.map(e => ({ ...e, start: relative(e.startTime), end: relative(e.startTime + e.duration) })),
                undelivered: undelivered.map(e => ({ ...e, start: relative(e.startTime), end: relative(e.startTime + e.duration) })),
                loaf: loaf.map(e => ({ ...e, start: relative(e.startTime), end: relative(e.startTime + e.duration) })),
                // Report gaps crossing the endpoint and during the drain too, without
                // silently reclassifying any of the observed long tasks.
                lastBeatToSettled: Math.round(drainBeatGap),
                largestBeatGaps: beatGaps.sort((a, b) => b.duration - a.duration).slice(0, 10),
                rafTimes: rafTimes.map(relative), renderTimes: renderTimes.map(relative), timeline,
              },
            });
          }, 300);
        };
        poll();
      }),
    BIG,
  ));
  console.log(
    `big plot: envelope ${m.envMs} ms, settled ${m.ms} ms after setPlot; ${m.frames} frames (longest gap ${m.maxGapMs} ms), ${m.renders} map renders; ` +
      `longest main-thread gap ${m.beatGapMs} ms; long tasks (ms): ${m.long.join(', ') || 'none'}`,
  );
  if (process.env.E2E_PERF_TRACE || Math.max(0, ...m.long) > 200) {
    console.log('huge plot timing (start/end relative to setPlot, ms; raw startTime in navigation clock): ' + JSON.stringify(m.diagnostics));
  }
  expect(await page.evaluate(() => window.__app.getResult()?.ok)).toBe(true);
  expect(m.envMs).toBeGreaterThan(0);
  expect(Math.max(0, ...m.long)).toBeLessThanOrEqual(200);
  // The main thread stayed free and the map kept drawing. Frame gaps are only logged: in Playwright's
  // software WebGL (SwiftShader) they measure the emulated GPU, not the main thread.
  expect(m.beatGapMs).toBeLessThan(250);
  expect(m.frames).toBeGreaterThanOrEqual(3);
  expect(m.renders).toBeGreaterThanOrEqual(2);
  await expect(page.getByTestId('issues')).toContainText('private lane');
  // over the cap
  await setPlot(page, BIG.map(([x, y], i) => [i === 1 || i === 2 ? x + 0.0002 : x, y] as [number, number]));
  await expect(page.getByTestId('issues')).toContainText('above the 50,000 m² maximum');
  expect(problems, problems.join('\n')).toEqual([]);
});

test('during a fast drag the shown result never rolls back to an older shape, and ends on the final shape', async ({ page }) => {
  const problems = watchProblems(page);
  await openApp(page);
  await setPlot(page, EXAMPLE);
  // One corner moves outwards a little every frame for 60 frames, as in a vertex drag; the plot only
  // grows, so every applied result must show an area at least as large as the one before.
  const seen = await page.evaluate(
    (ex) =>
      new Promise<number[]>((resolve) => {
        const areas: number[] = [];
        let last: unknown = window.__app.getResult();
        const watch = () => {
          const r = window.__app.getResult();
          if (r !== last) {
            last = r;
            areas.push(r?.totals?.plotAreaM2 ?? -1);
          }
          if (window.__app.isSettled() && k >= 60) resolve(areas);
          else requestAnimationFrame(watch);
        };
        let k = 0;
        const drag = () => {
          k++;
          window.__app.setPlot(ex.map(([x, y], i) => [x + (i === 2 ? k * 2e-6 : 0), y + (i === 2 ? k * 1e-6 : 0)] as [number, number]));
          if (k < 60) requestAnimationFrame(drag);
        };
        requestAnimationFrame(drag);
        requestAnimationFrame(watch);
      }),
    EXAMPLE,
  );
  expect(seen.length).toBeGreaterThan(1);
  for (let i = 1; i < seen.length; i++) expect(seen[i], `area went back at step ${i}: ${seen.join(', ')}`).toBeGreaterThanOrEqual(seen[i - 1]);
  // settled: the shown result belongs to the last shape sent (frame 60), and it is the largest seen
  expect(await page.evaluate(() => window.__app.isSettled())).toBe(true);
  expect(seen[seen.length - 1]).toBe(Math.max(...seen));
  expect(problems, problems.join('\n')).toEqual([]);
});

test('200 rapid plot edits, type, width and rule toggles: no errors, the final result matches the final input', async ({ page }) => {
  const problems = watchProblems(page);
  await openApp(page);
  await setPlot(page, EXAMPLE);
  const road = await page.getByTestId('road-row').first().getAttribute('data-road-id');
  await page.evaluate(
    ({ ex, road }) => {
      for (let k = 0; k < 200; k++) {
        const j = (k % 7) * 2e-6;
        window.__app.setPlot(ex.map(([x, y], i) => [x + (i === 2 ? j : 0), y + (i === 3 ? j : 0)] as [number, number]));
        window.__app.setBuildingType(k % 2 ? 'office' : 'condo');
        window.__app.setRoadWidth(road!, 8 + (k % 9));
      }
    },
    { ex: EXAMPLE, road },
  );
  for (let k = 0; k < 15; k++) await page.getByTestId('building-type').getByRole('button', { name: k % 2 ? 'Office' : 'Condominium' }).click();
  // the last click (k = 14) is 'Condominium'
  // rule toggles: R14 switched 9 times (ends off), R21 8 times (ends on)
  for (let k = 0; k < 17; k++) await page.getByTestId(k % 2 ? 'rule-toggle-R21' : 'rule-toggle-R14').click();
  await page.waitForTimeout(100);
  await page.waitForFunction(() => window.__app.isSettled(), null, { timeout: 30_000 });
  const final = await page.evaluate(() => {
    const r = window.__app.getResult()!;
    return { ok: r.ok, uses: r.designs.flatMap((d) => d.floors.map((f) => f.use)), area: r.totals?.plotAreaM2, gfa: r.designs.map((d) => d.gfaM2), off: r.rules.filter((x) => !x.enabled).map((x) => x.id) };
  });
  expect(final.off).toEqual(['R14']);
  expect(final.ok).toBe(true);
  expect(final.uses).not.toContain('office');
  // width: the last setRoadWidth was 8 + (199 % 9) = 9 m
  await expect(page.locator(`[data-testid="road-row"][data-road-id="${road}"] input`)).toHaveValue('9');
  // the panel shows the final result
  await page.getByTestId('design-tab-A').click();
  await expect(page.getByTestId('gfa-total')).toContainText(Math.round(final.gfa[0]).toLocaleString('en-US'));
  await expect(page.getByTestId('limits-loading')).toHaveCount(0, { timeout: 30_000 });
  expect(problems, problems.join('\n')).toEqual([]);
});

test('lazy analyses never show a result computed for the previous plot', async ({ page }) => {
  await openApp(page);
  const settle = async (plot: P) => {
    await setPlot(page, plot);
    await page.getByTestId('limits').scrollIntoViewIfNeeded();
    await expect(page.getByTestId('limits-list')).toBeVisible({ timeout: 30_000 });
    return {
      area: (await page.getByTestId('plot-area').textContent())!,
      baseline: (await page.getByTestId('limits-list').getAttribute('data-baseline'))!,
    };
  };
  const a = await settle(EXAMPLE);
  const b = await settle(GUESSED);
  expect(a.baseline).not.toBe(b.baseline);
  await settle(EXAMPLE);
  // From here on, record every DOM state in which the limits list is shown.
  await page.evaluate(() => {
    const w = window as unknown as { __seen: string[][] };
    w.__seen = [];
    new MutationObserver(() => {
      const list = document.querySelector('[data-testid="limits-list"]');
      if (list) w.__seen.push([document.querySelector('[data-testid="plot-area"]')!.textContent!, list.getAttribute('data-baseline')!]);
    }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
  });
  await settle(GUESSED);
  const seen = await page.evaluate(() => (window as unknown as { __seen: string[][] }).__seen);
  const stale = seen.filter(([area, base]) => area === b.area && base === a.baseline);
  expect(stale, `limits for the old plot shown next to the new plot: ${JSON.stringify(stale.slice(0, 3))}`).toEqual([]);
});

test.describe('road width input', () => {
  for (const [typed, expectMsg] of [
    ['0', true],
    ['-5', true],
    ['1000000000', true],
    ['', false],
  ] as const) {
    test(`typing "${typed}" keeps the last valid width${expectMsg ? ' and says why' : ''}`, async ({ page }) => {
      const problems = watchProblems(page);
      await openApp(page);
      await setPlot(page, EXAMPLE);
      const row = page.getByTestId('road-row').first();
      const input = row.locator('input');
      const before = await input.inputValue();
      await input.fill(typed);
      await input.blur();
      await expect(input).toHaveValue(before);
      if (expectMsg) await expect(row.getByTestId('width-error')).toContainText('between 2 and 80 m');
      else await expect(row.getByTestId('width-error')).toHaveCount(0);
      expect(await page.evaluate(() => window.__app.getResult()?.ok)).toBe(true);
      expect(problems, problems.join('\n')).toEqual([]);
    });
  }

  test('typing letters is ignored', async ({ page }) => {
    await openApp(page);
    await setPlot(page, EXAMPLE);
    const input = page.getByTestId('road-row').first().locator('input');
    const before = await input.inputValue();
    await input.click();
    await page.keyboard.type('abc');
    await input.blur();
    await expect(input).toHaveValue(before);
  });
});

test.describe('drawing with the mouse', () => {
  async function px(page: Page, ll: [number, number]) {
    const box = (await page.locator('.maplibregl-canvas').boundingBox())!;
    const p = await page.evaluate((q) => window.__app.map!.project(q), ll);
    return { x: box.x + p.x, y: box.y + p.y };
  }
  async function startDraw(page: Page) {
    await page.evaluate(() => window.__app.map!.jumpTo({ center: [100.57088, 13.73727], zoom: 18, pitch: 0, bearing: 0 }));
    await page.waitForTimeout(300);
    await page.getByRole('button', { name: 'Draw plot' }).click();
  }

  test('a self-crossing outline is refused with a message; no crash', async ({ page }) => {
    const problems = watchProblems(page);
    await openApp(page);
    await startDraw(page);
    // bow-tie: 0 → 2 → 1 → 3
    const pts = [EXAMPLE[0], EXAMPLE[2], EXAMPLE[1], EXAMPLE[3]];
    for (const ll of pts) {
      const p = await px(page, ll);
      await page.mouse.click(p.x, p.y);
      await page.waitForTimeout(120);
    }
    const first = await px(page, pts[0]);
    await page.mouse.click(first.x, first.y);
    await page.waitForTimeout(500);
    // The drawing tool refuses the crossing click and says so; the engine never sees a crossing shape.
    await expect(page.getByTestId('panel')).toContainText(/cross/i);
    const r = await page.evaluate(() => window.__app.getResult());
    expect(r?.issues.some((i) => i.code === 'self-intersection') ?? false).toBe(false);
    expect(problems, problems.join('\n')).toEqual([]);
  });

  test('double clicks on the same corner still give a valid plot', async ({ page }) => {
    const problems = watchProblems(page);
    await openApp(page);
    await startDraw(page);
    const pts = [EXAMPLE[0], EXAMPLE[1], EXAMPLE[1], EXAMPLE[2], EXAMPLE[3], EXAMPLE[3], EXAMPLE[4]];
    for (const ll of pts) {
      const p = await px(page, ll);
      await page.mouse.click(p.x, p.y);
      await page.waitForTimeout(150);
    }
    const first = await px(page, EXAMPLE[0]);
    await page.mouse.click(first.x, first.y);
    await page.waitForFunction(() => !!window.__app.getResult() && window.__app.isSettled(), null, { timeout: 10_000 });
    const r = await page.evaluate(() => window.__app.getResult()!);
    // A repeated click on the last corner finishes the outline (terra-draw's convention), so the plot may
    // have fewer corners than clicked, but never a zero-length edge, and it computes.
    expect(r.ok).toBe(true);
    const L = r.plotLocal;
    for (let i = 0; i < L.length; i++) expect(Math.hypot(L[(i + 1) % L.length][0] - L[i][0], L[(i + 1) % L.length][1] - L[i][1])).toBeGreaterThan(0.5);
    expect(problems, problems.join('\n')).toEqual([]);
  });
});
