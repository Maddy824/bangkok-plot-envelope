import { expect, test, type Page } from '@playwright/test';

// The in-app example: ~2,450 m² on Soi Phrom Chit (BMA register width 9.5 m), zone ย.10-4.
const PLOT: [number, number][] = [
  [100.5706, 13.737068],
  [100.5711, 13.737034],
  [100.57114, 13.7373],
  [100.57106, 13.73747],
  [100.57072, 13.7375],
  [100.57064, 13.73733],
];
const SHOTS = process.env.E2E_SHOTS;

async function openApp(page: Page, hash = '') {
  await page.goto('/' + hash);
  await page.waitForFunction(() => document.body.dataset.mapReady === '1', null, { timeout: 60_000 });
  await page.waitForFunction(() => !!document.body.dataset.siteData, null, { timeout: 30_000 });
}

async function settled(page: Page) {
  await page.waitForFunction(() => window.__app.isSettled() && !!window.__app.getResult(), null, { timeout: 30_000 });
}

async function setPlot(page: Page) {
  await page.evaluate((p) => window.__app.setPlot(p), PLOT);
  await settled(page);
}

test('hotel from the registry: use check R8b, room parking, bonus eligibility', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openApp(page);
  await setPlot(page);
  const picker = page.getByTestId('building-type');
  await expect(picker.getByRole('button')).toHaveCount(3);
  await expect(page.getByTestId('bonus-caption')).not.toContainText('can earn for public open space');

  await picker.getByRole('button', { name: /Hotel/ }).click();
  await expect(picker.getByRole('button', { name: /Hotel/ })).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => page.evaluate(() => window.__app.getResult()?.designs[0]?.checks.some((c) => c.ruleId === 'R8b'))).toBe(true);
  await settled(page);
  await expect(page.getByTestId('summary-scheme-C')).toContainText('64 rooms');
  await expect(page.getByTestId('study-summary')).toContainText('Only one fits modelled checks');
  await page.getByTestId('summary-scheme-C').click();
  await expect(page.getByTestId('scheme-C')).toContainText(/Trimmed scheme A.*6 to 4 storeys.*R8b/);
  await expect(page.getByTestId('check-row').filter({ hasText: 'Hotel use in ย.10' })).toHaveCount(1);
  await expect(page.getByTestId('check-row').filter({ hasText: 'Hotel use in ย.10' })).toHaveAttribute('data-status','pass');
  await expect(page.getByTestId('type-facts')).toContainText('R8b');
  await expect(page.getByTestId('type-facts')).toContainText('R35');
  // Rooms are a fixed size, so the unit mix editor is hidden and the rooms and parking are shown instead.
  await expect(page.getByTestId('unit-mix')).toHaveCount(0);
  const rooms = page.getByTestId('unit-mix-fixed').getByTestId('mix-outcome');
  await expect(rooms).toContainText('rooms');
  const hotel = await page.evaluate(() => window.__app.getResult()!.designs.map((d) => [d.units, d.parkingRequired]));
  await expect(rooms.getByTestId('mix-outcome-A')).toHaveAttribute('data-parking', String(hotel[0][1]));
  await expect(rooms.getByTestId('mix-outcome-A')).toHaveAttribute('data-units', String(hotel[0][0]));
  // ข้อ 53/54 are for public buildings (a hotel is one); ข้อ 52 is residential only.
  await expect(page.getByTestId('bonus-caption')).toContainText('a hotel can earn for public open space (ข้อ 53), park-and-ride parking near a station (ข้อ 54)');
  await expect(page.getByTestId('bonus-caption')).toContainText('Not open to a hotel: affordable housing (ข้อ 52');
  expect(page.url()).toContain('t=hotel');
  if (SHOTS) {
    await page.getByTestId('building-type').evaluate((el) => el.scrollIntoView({ block: 'start' }));
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${SHOTS}/hotel-1440.png` });
  }

  await page.getByTestId('part-assumptions').click();
  await expect(page.locator('[data-testid=assumption-item][data-id=hotel-rooms]')).toBeVisible();
});

test('unit mix: large units raise parking, bad input is refused, the hash round-trips', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openApp(page);
  await setPlot(page);
  const mix = page.getByTestId('unit-mix');
  await expect(mix.getByTestId('mix-row')).toHaveCount(3);
  const parkingA = async () => Number(await page.getByTestId('mix-outcome-A').getAttribute('data-parking'));
  const before = await parkingA();
  expect(before).toBeGreaterThan(0);

  // A unit under the 20 m² legal minimum is refused with the reason; the mix in use does not change.
  const size0 = mix.getByTestId('mix-size').nth(0);
  await size0.fill('5');
  await expect(page.getByTestId('mix-error')).toContainText('R31');
  await expect(page.getByTestId('mix-error')).toContainText('still using 28 m²');
  await size0.blur();
  await expect(size0).toHaveValue('28');

  // Every unit 60 m²: one space each (R29) outnumbers ⌈GFA ÷ 120⌉.
  for (let i = 0; i < 3; i++) await mix.getByTestId('mix-size').nth(i).fill('60');
  await settled(page);
  await expect.poll(parkingA).toBeGreaterThan(before);
  await expect(page.getByTestId('mix-outcome-A')).toContainText('1 per unit ≥ 60 m²');
  const check = await page.evaluate(() => window.__app.getResult()!.designs[0].checks.find(c => c.ruleId === 'R29')!);
  const parkingRow = page.getByTestId('check-row').filter({ hasText: 'Parking' }).filter({ hasText: '(R29)' });
  await expect(parkingRow).toContainText(check.required);
  await expect(parkingRow).toHaveAttribute('data-status', check.status);
  const input = await page.evaluate(() => window.__app.getResult()?.assumptions?.find((a) => a.id === 'unit-mix')?.value);
  expect(input).toContain('Mix as entered');

  // Shares that do not add up get a note, not a refusal.
  await mix.getByTestId('mix-share').nth(2).fill('5');
  await expect(page.getByTestId('mix-total')).toHaveText('90 %');
  await expect(page.getByTestId('mix-note')).toContainText('scaled to 100 %');
  await settled(page);

  const url = page.url();
  expect(url).toMatch(/u=studio:60:30,1-bed:60:55,2-bed:60:5/);
  await page.reload();
  await page.waitForFunction(() => document.body.dataset.mapReady === '1' && !!document.body.dataset.siteData, null, { timeout: 60_000 });
  await settled(page);
  await expect(page.getByTestId('unit-mix').getByTestId('mix-size').nth(2)).toHaveValue('60');
  await expect(page.getByTestId('mix-total')).toHaveText('90 %');
  expect(await page.evaluate(() => window.__app.getResult()?.assumptions?.find((a) => a.id === 'unit-mix')?.value)).toContain('studio 60 m²');

  // Back to the default preset clears u= from the link.
  await page.getByTestId('mix-preset-default').click();
  await settled(page);
  expect(page.url()).not.toContain('u=');
});

test('assumptions panel: one click from the results, sorted, rule links, data items', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openApp(page);
  await setPlot(page);
  await page.getByTestId('part-assumptions').click();
  const panel = page.locator('#assumptions');
  await expect(panel).toBeInViewport();
  const item = (id: string) => panel.locator(`[data-testid=assumption-item][data-id="${id}"]`);
  await expect(panel.locator('[data-testid=assumption-item][data-id^="road-width:"]').first()).toContainText('BMA road register');
  await expect(item('parking-in-gfa')).toContainText('Parking floors count in GFA');
  await expect(item('parking-in-gfa').getByTestId('assumption-if-wrong')).toContainText(/rejected same-mask\/podium trial.*fails R24/);
  await expect(item('parking-in-gfa').getByTestId('assumption-if-wrong')).toContainText('No additional fitting area established');
  await expect(item('parking-in-gfa')).toContainText('conservative');
  await expect(item('unit-mix')).toContainText('Default mix');
  await expect(item('unit-mix').getByTestId('assumption-if-wrong')).toContainText('Scheme C requires');
  await expect(item('parking-in-gfa')).toContainText('scheme C');
  await expect(item('parking-efficiency').getByTestId('assumption-if-wrong')).toContainText('(C)');
  await expect(item('plan-2013')).toContainText('2013');
  await expect(item('neighbour-heights')).toContainText('91 %');
  await expect(item('map-vintage')).toContainText('4 Dec 2026');
  await expect(item('zone-polygons')).toContainText('LUP_FAR');

  // High first.
  const sev = await panel.getByTestId('assumption-item').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.severity));
  const rank = { high: 0, medium: 1, low: 2 } as Record<string, number>;
  expect(sev.map((s) => rank[s!])).toEqual([...sev.map((s) => rank[s!])].sort((a, b) => a - b));

  if (SHOTS) {
    await panel.evaluate((el) => el.scrollIntoView({ block: 'start' }));
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${SHOTS}/assumptions-1440.png` });
    await page.locator('#site').evaluate((el) => el.scrollIntoView({ block: 'start' }));
    await page.getByTestId('unit-mix').evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${SHOTS}/unitmix-1440.png` });
    await panel.evaluate((el) => el.scrollIntoView({ block: 'start' }));
  }

  // A rule id in the basis opens its row in the rule list.
  await item('parking-in-gfa').getByTestId('assumption-rule-link').filter({ hasText: 'R13' }).first().click();
  await expect(page.locator('#rule-R13')).toBeInViewport();
});

test('width sensitivity does not confirm towers with frontage switched off', async ({ page }) => {
  await openApp(page);
  await setPlot(page);
  await page.getByTestId('rule-toggle-R24').click();
  await settled(page);
  await page.getByTestId('part-site').click();
  const row=page.getByTestId('road-row').filter({hasText:'Soi Phrom Chit'});
  await row.getByText('Official BMA register width. What if it is off?').click();
  const sensitivity=row.getByTestId('width-sens');
  await expect(sensitivity).toBeVisible();
  await expect(sensitivity.getByText('Counterfactual (checks off)',{exact:true}).first()).toBeVisible();
  await expect(sensitivity.getByText('Confirmed',{exact:true})).toHaveCount(0);
  await page.getByTestId('design-tab-B').click();
  await expect(page.getByTestId('check-row').filter({hasText:'(R24)'})).toContainText('Not checked');
});

test('phone: assumptions tab and the unit mix fit at 390 px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openApp(page);
  await setPlot(page);
  await page.getByTestId('part-site').click();
  await page.getByTestId('unit-mix').scrollIntoViewIfNeeded();
  const overflow = () =>
    page.evaluate(() =>
      ['site', 'assumptions']
        .map((id) => document.getElementById(id))
        .filter(Boolean)
        .flatMap((p) => [...p!.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1).map((e) => `${e.tagName} ${e.className}`))
        .slice(0, 5),
    );
  expect(await overflow()).toEqual([]);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/unitmix-390.png` });
  await page.getByTestId('part-assumptions').scrollIntoViewIfNeeded();
  await page.getByTestId('part-assumptions').click();
  await expect(page.locator('#assumptions')).toBeVisible();
  expect(await overflow()).toEqual([]);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/assumptions-390.png` });
  // A rule link switches to the Rules part and shows the row.
  await page.getByTestId('assumption-rule-link').filter({ hasText: 'R13' }).first().click();
  await expect(page.locator('#rule-R13')).toBeInViewport();
});
