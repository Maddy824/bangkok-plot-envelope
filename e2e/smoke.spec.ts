import { expect, test, type Page } from '@playwright/test';

// Irregular ~2,450 m² plot on the north side of Soi Phrom Chit, zone ย.10-4 (same as the in-app example).
const PLOT: [number, number][] = [
  [100.5706, 13.737068],
  [100.5711, 13.737034],
  [100.57114, 13.7373],
  [100.57106, 13.73747],
  [100.57072, 13.7375],
  [100.57064, 13.73733],
];

// E2E_QUERY='?mock' runs against the dev-only preview result while the engine is pending.
const QUERY = process.env.E2E_QUERY ?? '';

async function openWithPlot(page: Page) {
  await page.goto('/' + QUERY);
  await page.waitForFunction(() => document.body.dataset.mapReady === '1', null, { timeout: 60_000 });
  // Site data must be in so the zone and roads are found.
  await page.waitForFunction(() => !!document.body.dataset.siteData, null, { timeout: 30_000 });
  await page.evaluate((p) => window.__app.setPlot(p), PLOT);
  await page.waitForFunction(() => Number(document.body.dataset.envelopeVersion ?? 0) >= 1, null, { timeout: 30_000 });
  // Let tiles settle for the screenshot.
  await page.waitForTimeout(1500);
}

test('desktop: plot to envelope, options and type switch', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openWithPlot(page);

  await expect(page.getByTestId('panel')).toBeVisible();
  await expect(page.getByTestId('zone-chip')).toContainText('ย.10');
  await expect(page.getByTestId('road-row').first()).toBeVisible();

  const result = await page.evaluate(() => window.__app.getResult());
  expect(result?.ok).toBe(true);
  expect(result?.envelopes).not.toBeNull();
  expect(result?.designs.length).toBeGreaterThanOrEqual(2);

  await expect(page.getByTestId('design-tab-A')).toBeVisible();
  await expect(page.getByTestId('design-tab-B')).toBeVisible();
  expect(await page.getByTestId('check-row').count()).toBeGreaterThan(3);

  // The floor table total equals the option's GFA.
  const gfa = result!.designs[0].gfaM2;
  await expect(page.getByTestId('gfa-total')).toContainText(Math.round(gfa).toLocaleString('en-US'));

  await page.screenshot({ path: 'docs/screens/desktop-overview.png' });

  // Building type switch changes the result.
  const before = JSON.stringify(result!.designs.map((d) => [d.gfaM2, d.units, d.checks.map((c) => c.status)]));
  const v = Number(await page.evaluate(() => document.body.dataset.envelopeVersion));
  await page.getByTestId('building-type').getByRole('button', { name: 'Office' }).click();
  await page.waitForFunction((n) => Number(document.body.dataset.envelopeVersion) > n, v);
  const after = await page.evaluate(() => window.__app.getResult());
  expect(JSON.stringify(after!.designs.map((d) => [d.gfaM2, d.units, d.checks.map((c) => c.status)]))).not.toBe(before);
  await page.getByTestId('building-type').getByRole('button', { name: 'Condominium' }).click();

  // Option B, scrolled into view.
  await page.getByTestId('design-tab-B').click();
  await expect(page.getByTestId('design-tab-B')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('floor-table').scrollIntoViewIfNeeded();
  await page.locator('#options').evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await page.waitForTimeout(1200);
  await page.screenshot({ path: 'docs/screens/desktop-design-b.png' });
});

test('mobile: map and bottom sheet', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openWithPlot(page);
  await expect(page.getByTestId('panel')).toBeVisible();
  await expect(page.getByTestId('zone-chip')).toBeVisible();
  await page.screenshot({ path: 'docs/screens/mobile-overview.png' });
});
