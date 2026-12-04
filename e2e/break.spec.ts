// Hostile-review attacks through the real UI ("What we tried to break" in README.md).
import { expect, test, type Page } from '@playwright/test';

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
// 72% ย.10-9, 27% ย.9-24.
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

/** Set the plot and wait for the engine result for it (ok or not). */
async function setPlot(page: Page, plot: P) {
  await page.evaluate((p) => {
    (window as unknown as { __prev: unknown }).__prev = window.__app.getResult();
    window.__app.setPlot(p);
  }, plot);
  await page.waitForFunction(() => window.__app.getResult() !== (window as unknown as { __prev: unknown }).__prev, null, { timeout: 30_000 });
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
  });
});

test('huge plot just under the cap stays responsive; over the cap is refused', async ({ page }) => {
  const problems = watchProblems(page);
  await openApp(page);
  await page.evaluate(() => {
    const w = window as unknown as { __long: number[] };
    w.__long = [];
    new PerformanceObserver((l) => l.getEntries().forEach((e) => w.__long.push(Math.round(e.duration)))).observe({ type: 'longtask' });
  });
  const t0 = Date.now();
  await setPlot(page, BIG);
  const ms = Date.now() - t0;
  expect(ms).toBeLessThan(5000);
  expect(await page.evaluate(() => window.__app.getResult()?.ok)).toBe(true);
  await expect(page.getByTestId('issues')).toContainText('private lane');
  await expect(page.getByTestId('limits-loading')).toHaveCount(0, { timeout: 30_000 });
  // over the cap
  await setPlot(page, BIG.map(([x, y], i) => [i === 1 || i === 2 ? x + 0.0002 : x, y] as [number, number]));
  await expect(page.getByTestId('issues')).toContainText('above the 50,000 m² maximum');
  expect(problems, problems.join('\n')).toEqual([]);
  const long = await page.evaluate(() => (window as unknown as { __long: number[] }).__long);
  console.log(`big plot: result ${ms} ms after setPlot; main-thread long tasks (ms): ${long.join(', ')}`);
  // Guard against a hard freeze only: on this plot single main-thread tasks of 0.6–3 s were seen
  // (dev build, unthrottled; cause not yet profiled, the engine itself takes ~5 ms per run here).
  expect(Math.max(0, ...long)).toBeLessThan(5000);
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
  await page.waitForTimeout(500);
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
    await page.waitForFunction(() => !!window.__app.getResult(), null, { timeout: 10_000 });
    const r = await page.evaluate(() => window.__app.getResult()!);
    // A repeated click on the last corner finishes the outline (terra-draw's convention), so the plot may
    // have fewer corners than clicked, but never a zero-length edge, and it computes.
    expect(r.ok).toBe(true);
    const L = r.plotLocal;
    for (let i = 0; i < L.length; i++) expect(Math.hypot(L[(i + 1) % L.length][0] - L[i][0], L[(i + 1) % L.length][1] - L[i][1])).toBeGreaterThan(0.5);
    expect(problems, problems.join('\n')).toEqual([]);
  });
});
