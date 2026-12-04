import { expect, test, type Page } from '@playwright/test';

// Irregular ~2,450 m² plot on the north side of Soi Phrom Chit, zone ย.10-4 (same as the in-app example).
// Soi Phrom Chit has a BMA register width (9.5 m).
const PLOT: [number, number][] = [
  [100.5706, 13.737068],
  [100.5711, 13.737034],
  [100.57114, 13.7373],
  [100.57106, 13.73747],
  [100.57072, 13.7375],
  [100.57064, 13.73733],
];

// ~1,860 m² rectangle on the east side of Soi Phrom Si 2, whose width is a class default (8 m guess).
const GUESSED_ROAD_PLOT: [number, number][] = [
  [100.574105, 13.7369],
  [100.574475, 13.7369],
  [100.574475, 13.73732],
  [100.574105, 13.73732],
];

// E2E_QUERY='?mock' runs against the dev-only preview result while the engine is pending.
const QUERY = process.env.E2E_QUERY ?? '';

async function openApp(page: Page) {
  await page.goto('/' + QUERY);
  await page.waitForFunction(() => document.body.dataset.mapReady === '1', null, { timeout: 60_000 });
  // Site data must be in so the zone and roads are found.
  await page.waitForFunction(() => !!document.body.dataset.siteData, null, { timeout: 30_000 });
}

async function setPlot(page: Page, plot: [number, number][]) {
  const v = Number(await page.evaluate(() => document.body.dataset.envelopeVersion ?? 0));
  await page.evaluate((p) => window.__app.setPlot(p), plot);
  await page.waitForFunction((n) => Number(document.body.dataset.envelopeVersion ?? 0) > n, v, { timeout: 30_000 });
  // Let tiles settle for the screenshot.
  await page.waitForTimeout(1500);
}

test('desktop: first screen, plot to volume, limits, schemes and type switch', async ({ page }) => {
  const problems: string[] = [];
  // No React warnings or app errors in the console (basemap sprite warnings are the tile style's own).
  page.on('console', (m) => {
    const t = m.text();
    if ((m.type() === 'error' && !/Failed to load resource/.test(t)) || (m.type() === 'warning' && /React|Warning: /.test(t))) problems.push(t);
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await openApp(page);

  // First screen: one clear action and an example.
  await expect(page.getByTestId('welcome')).toBeVisible();
  await expect(page.getByTestId('cta-draw')).toHaveText('Draw your plot');
  await expect(page.getByTestId('cta-example')).toBeVisible();
  await page.waitForTimeout(1200);
  await page.screenshot({ path: 'docs/screens/first-screen.png' });

  await setPlot(page, PLOT);
  await expect(page.getByTestId('panel')).toBeVisible();
  await expect(page.getByTestId('zone-chip')).toContainText('ย.10');
  await expect(page.getByTestId('road-row').first()).toBeVisible();
  await expect(page.getByTestId('road-row').first()).toHaveAttribute('data-width-source', 'bma');

  const result = await page.evaluate(() => window.__app.getResult());
  expect(result?.ok).toBe(true);
  expect(result?.envelopes).not.toBeNull();
  expect(result?.designs.length).toBeGreaterThanOrEqual(2);

  await expect(page.getByTestId('design-tab-A')).toBeVisible();
  await expect(page.getByTestId('design-tab-B')).toBeVisible();
  await expect(page.getByTestId('design-tab-C')).toBeVisible();
  expect(result!.designs.filter(d=>d.feasible).map(d=>d.id)).toEqual(['A','C']);
  const conditional = page.getByTestId('conditional-tower');
  await expect(conditional).toContainText('What a 10 m road would allow');
  await expect(conditional).toContainText('Recomputed with Soi Phrom Chit at 10 m ROW');
  await expect(conditional.getByTestId('scheme-B')).toContainText('Does not fit as drawn');
  await expect(conditional.getByTestId('scheme-C')).toHaveCount(0);
  expect(await page.getByTestId('check-row').count()).toBeGreaterThan(3);
  // Roof deck and top are reported separately, each with what it is tested against.
  await expect(page.getByTestId('scheme-A').getByTestId('heights')).toContainText('Roof deck');
  await expect(page.getByTestId('scheme-A')).toContainText('all floor area counted in FAR');
  await expect(page.getByTestId('scheme-A').getByTestId('heights')).toContainText('R19');
  await expect(page.getByTestId('scheme-A').getByTestId('heights')).toContainText('R17');

  // The floor table total equals the scheme's GFA.
  const gfa = result!.designs[0].gfaM2;
  await expect(page.getByTestId('gfa-total')).toContainText(Math.round(gfa).toLocaleString('en-US'));
  const floorSum = async () => (await page.getByTestId('floor-table').locator('tbody tr td:last-child').allTextContents()).reduce((n,v)=>n+Number(v.replace(/[^0-9]/g,'')),0);
  expect(await floorSum()).toBe(Math.round(gfa));
  await page.getByTestId('design-tab-C').click();
  await expect(page.getByTestId('gfa-total')).toContainText(Math.round(result!.designs.find(d=>d.id==='C')!.gfaM2).toLocaleString('en-US'));
  expect(await floorSum()).toBe(Math.round(result!.designs.find(d=>d.id==='C')!.gfaM2));
  await expect(page.getByTestId('check-row').filter({hasText:'(R27)'})).toBeVisible();
  await expect(page.getByTestId('check-row').filter({hasText:'(R30)'})).toContainText('Not checked');
  await expect(page.locator('#rule-R3')).toContainText('Gold volume unchanged');
  await expect(page.locator('#rule-R3 a')).toHaveAttribute('href','https://download.asa.or.th/03media/04law/cpa/mr56-bma.pdf');
  await page.getByTestId('design-tab-A').click();

  await page.screenshot({ path: 'docs/screens/desktop-overview.png' });

  // What limits this plot: computed lazily, then a ranked list.
  await page.getByTestId('limits').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('limits-loading')).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByTestId('limit-row').first()).toBeVisible();
  await expect(page.getByTestId('limits')).toContainText('FAR-counted floor area each rule costs');
  await page.getByTestId('limits').evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await page.waitForTimeout(400);
  await page.screenshot({ path: 'docs/screens/desktop-limits.png' });

  // Building type switch changes the result.
  const before = JSON.stringify(result!.designs.map((d) => [d.gfaM2, d.units, d.checks.map((c) => c.status)]));
  const v = Number(await page.evaluate(() => document.body.dataset.envelopeVersion));
  await page.getByTestId('building-type').getByRole('button', { name: 'Office' }).click();
  await page.waitForFunction((n) => Number(document.body.dataset.envelopeVersion) > n, v);
  const after = await page.evaluate(() => window.__app.getResult());
  expect(JSON.stringify(after!.designs.map((d) => [d.gfaM2, d.units, d.checks.map((c) => c.status)]))).not.toBe(before);
  await page.getByTestId('building-type').getByRole('button', { name: 'Condominium' }).click();

  // Scheme B, scrolled into view.
  await page.getByTestId('design-tab-B').click();
  await expect(page.getByTestId('design-tab-B')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#schemes').evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await page.waitForTimeout(1200);
  await page.screenshot({ path: 'docs/screens/desktop-design-b.png' });

  expect(problems, problems.join('\n')).toEqual([]);
});

test('desktop: a guessed road width is flagged with its sensitivity', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openApp(page);
  await setPlot(page, GUESSED_ROAD_PLOT);
  const guess = page.getByTestId('width-guess');
  await expect(guess).toBeVisible();
  await expect(guess).toContainText('Width is a guess from the road type');
  await expect(guess.getByTestId('width-sens')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('road-row').first().evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await page.waitForTimeout(600);
  await page.screenshot({ path: 'docs/screens/road-width.png' });
});

test('exact road width and conditional setbacks are visible, and FAR labels follow R13', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openApp(page);
  await setPlot(page, PLOT);
  const width = page.getByRole('spinbutton', { name: 'Width of Soi Phrom Chit in metres' });
  await width.fill('9.999');
  await width.blur();
  await page.waitForFunction(() => window.__app.isSettled() && window.__app.getResult()?.designs[1]?.checks.some(c => c.ruleId === 'R24' && c.actual.includes('9.999 m')));
  await page.getByTestId('design-tab-B').click();
  const r24 = page.getByTestId('check-row').filter({ hasText: '(R24)' });
  await expect(r24).toHaveAttribute('data-status', 'fail');
  await expect(r24).toContainText('9.999 m');
  await expect(r24).toContainText('under 10 m');

  // At the exact R24 minimum, even this small ROW overlap must remain conditional.
  await width.fill('10');
  await width.blur();
  await page.waitForFunction(() => window.__app.isSettled() && window.__app.getResult()?.designs[1]?.checks.some(c => c.ruleId === 'R23' && c.status === 'warn'));
  await expect(r24).toHaveAttribute('data-status', 'pass');
  await expect(page.getByTestId('conditional-tower')).toHaveCount(0);
  await expect(page.getByTestId('scheme-C')).toHaveCount(0);
  await expect(page.getByTestId('check-row').filter({hasText:'Fire stairs (not checked)'})).toContainText('Not checked');
  for (const rule of ['R23', 'R25']) {
    const row = page.getByTestId('check-row').filter({ hasText: '(' + rule + ')' });
    await expect(row).toHaveAttribute('data-status', 'warn');
    await expect(row).toContainText('Needs a check');
  }

  await page.getByTestId('rule-toggle-R13').click();
  await page.waitForFunction(() => window.__app.isSettled() && window.__app.getResult()?.rules.find(r => r.id === 'R13')?.enabled === false);
  const b = (await page.evaluate(() => window.__app.getResult()))!.designs[1];
  expect(b.farAreaM2).toBeLessThan(b.gfaM2);
  await expect(page.getByTestId('scheme-B')).toContainText('parking excluded from FAR');
  await expect(page.getByTestId('scheme-B')).toContainText('FAR ' + b.far.toFixed(2));
  await expect(page.getByTestId('limits')).toContainText('FAR-counted floor area each rule costs');
});

test('mobile: map and bottom sheet', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openApp(page);
  await setPlot(page, PLOT);
  await expect(page.getByTestId('panel')).toBeVisible();
  await expect(page.getByTestId('zone-chip')).toBeVisible();
  await page.screenshot({ path: 'docs/screens/mobile-overview.png' });
});
