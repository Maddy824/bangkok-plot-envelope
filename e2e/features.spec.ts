import { expect, test, type Page } from '@playwright/test';
import { EXAMPLE_PLOT, m, m2, n0, n2 } from '../src/ui/format';

async function open(page: Page, example = true) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.waitForFunction(() => document.body.dataset.siteData === '1' && document.body.dataset.mapReady === '1', null, { timeout: 60_000 });
  if (example) {
    await page.getByTestId('cta-example').click();
    await settled(page);
  }
}
const settled = (page: Page) => page.waitForFunction(() => window.__app.isSettled() && window.__app.getResult()?.ok);
const hash = (page: Page, key: string) => page.evaluate(key => new URLSearchParams(location.hash.slice(1)).get(key), key);
const tools = (page: Page) => page.getByTestId('map-tools');
const type = (page: Page, id: string) => page.getByTestId('building-type').locator(`[data-value="${id}"]`);
const coords = (page: Page) => page.getByRole('textbox', { name: /longitude.*latitude/i });
const width = (page: Page) => page.getByRole('spinbutton', { name: 'Width of Soi Phrom Chit in metres' });
const settings = (page: Page) => page.getByTestId('retained-settings');

test('Clear drops road assumptions, discloses retained settings, and permits reset in both panels', async ({ page }) => {
  await open(page);
  await width(page).fill('12');
  await width(page).blur();
  await settled(page);
  await page.getByTestId('frontage-control').locator('summary').click();
  await page.getByTestId('frontage-side-0').locator('select').selectOption('none');
  await page.getByTestId('rule-toggle-R13').click();
  await page.getByLabel('FAR bonus percentage').press('End');
  await page.getByTestId('mix-preset-investor').click();
  await type(page, 'office').click();
  await expect(settings(page)).toContainText(/Office.*R13.*20.*mix/i);
  await tools(page).getByRole('button', { name: 'Clear' }).click();
  await expect(page.getByTestId('welcome')).toBeVisible();
  expect(await hash(page, 'w')).toBeNull();
  expect(await hash(page, 'f')).toBeNull();
  await expect(settings(page)).toContainText(/Office.*R13.*20.*mix/i);
  await page.getByTestId('cta-example').click();
  await settled(page);
  await expect(width(page)).toHaveValue('9.5');
  await expect(settings(page)).toContainText(/Office.*R13.*20.*mix/i);
  await settings(page).getByRole('button', { name: 'Reset settings' }).click();
  await expect(type(page, 'condo')).toHaveAttribute('aria-pressed', 'true');
  await expect(settings(page)).toHaveCount(0);
  await page.getByTestId('rule-toggle-R13').click();
  await tools(page).getByRole('button', { name: 'Clear' }).click();
  await settings(page).getByRole('button', { name: 'Reset settings' }).click();
  await expect(settings(page)).toHaveCount(0);
});

test('copied link restores hidden scheme and open sun date/time', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await open(page);
  await page.getByRole('checkbox', { name: 'Scheme', exact: true }).uncheck();
  await page.getByTestId('sun-toggle').click();
  await page.getByTestId('sun-date-custom').fill('2026-06-21');
  await page.getByTestId('sun-time').fill('13:37');
  await page.getByRole('button', { name: 'Copy link' }).click();
  await expect(page.getByRole('button', { name: 'Link copied' })).toBeVisible();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(new URL(link).hash).toContain('scheme=hidden');
  await page.goto(link);
  await page.reload();
  await settled(page);
  await expect(page.getByRole('checkbox', { name: 'Scheme', exact: true })).not.toBeChecked();
  await expect(page.getByTestId('sun-date-custom')).toHaveValue('2026-06-21');
  await expect(page.getByTestId('sun-time')).toHaveValue('13:37');
  await page.getByTestId('sun-off').click();
  await expect(page.getByTestId('sun-panel')).toHaveCount(0);
  await page.reload();
  await settled(page);
  await expect(page.getByTestId('sun-toggle')).toBeVisible();
});

test('phone coordinate draft survives tabs but not plot changes', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await page.getByText('Edit plot coordinates').click();
  await coords(page).fill('100,13\n101,13\n101,14');
  await page.getByTestId('part-rules').click();
  await page.getByTestId('part-site').click();
  if (!await coords(page).isVisible()) await page.getByText('Edit plot coordinates').click();
  await expect(coords(page)).toHaveValue('100,13\n101,13\n101,14');
  const replacement = EXAMPLE_PLOT.map(([x,y]) => [x + .00001,y] as [number, number]);
  await page.evaluate(p => window.__app.setPlot(p), replacement);
  await expect(coords(page)).toHaveValue(replacement.map(p => p.join(', ')).join('\n'));
});

test('history traverses placements, type and clear, not continuous changes', async ({ page }) => {
  await open(page, false);
  const length = await page.evaluate(() => history.length);
  await page.getByTestId('cta-example').click();
  await settled(page);
  await width(page).fill('12');
  await width(page).blur();
  await page.getByTestId('rule-toggle-R13').click();
  await page.getByLabel('FAR bonus percentage').press('End');
  await page.getByRole('checkbox', { name: 'Scheme', exact: true }).uncheck();
  await settled(page);
  const first = page.url();
  expect(await page.evaluate(() => history.length)).toBe(length + 1);
  await type(page, 'office').click();
  await settled(page);
  await page.getByTestId('sun-toggle').click();
  await page.getByTestId('sun-time').fill('13:00');
  const second = page.url();
  await page.getByText('Edit plot coordinates').click();
  const replacement = EXAMPLE_PLOT.map(([x,y]) => [x + .00001,y]);
  await coords(page).fill(replacement.map(p => p.join(', ')).join('\n'));
  await page.getByRole('button', { name: 'Use coordinates' }).click();
  await settled(page);
  const third = page.url();
  await tools(page).getByRole('button', { name: 'Clear' }).click();
  await expect(page.getByTestId('welcome')).toBeVisible();
  expect(await page.evaluate(() => history.length)).toBe(length + 4);
  for (const url of [third, second, first]) {
    await page.goBack();
    await expect(page).toHaveURL(url);
    await settled(page);
  }
  await page.goBack();
  await expect(page.getByTestId('welcome')).toBeVisible();
  await page.goForward();
  await expect(page).toHaveURL(first);
  await settled(page);
  await expect(width(page)).toHaveValue('12');
  await expect(page.getByRole('checkbox', { name: 'Scheme', exact: true })).not.toBeChecked();
  await page.goForward();
  await expect(page).toHaveURL(second);
  await expect(page.getByTestId('sun-time')).toHaveValue('13:00');
  await page.goForward();
  await expect(page).toHaveURL(third);
  await page.goForward();
  await expect(page.getByTestId('welcome')).toBeVisible();
  expect(await page.evaluate(() => history.length)).toBe(length + 4);
});

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test(`map controls and scheme comparison at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await open(page);
    const camera = () => page.evaluate(() => ({ pitch: window.__app.map!.getPitch(), bearing: window.__app.map!.getBearing() }));
    const top = tools(page).getByRole('button', { name: 'Top view' });
    await top.focus();
    await top.press('Enter');
    await expect.poll(camera).toEqual({ pitch: 0, bearing: 0 });
    await tools(page).getByRole('button', { name: '3D view' }).click();
    await expect.poll(async () => (await camera()).pitch).toBeGreaterThan(0);
    await page.evaluate(() => window.__app.map!.jumpTo({ center: [100.58,13.74], zoom: 15 }));
    await tools(page).getByRole('button', { name: 'Frame plot' }).click();
    await expect.poll(() => page.evaluate(() => window.__app.map!.getCenter().lng)).toBeCloseTo(100.571, 3);
    await page.getByTestId('part-schemes').click();
    const table = page.getByTestId('scheme-comparison');
    await expect(table).toBeVisible();
    const result = (await page.evaluate(() => window.__app.getResult()))!;
    for (const [i, d] of [...result.designs].sort((a, b) => Number(b.feasible) - Number(a.feasible)).entries()) {
      await expect(table.getByRole('columnheader', { name: `Scheme ${d.id}` })).toBeVisible();
      const cell = (name: string) => table.getByRole('row').filter({ has: page.getByRole('rowheader', { name, exact: true }) }).getByRole('cell').nth(i);
      await expect(cell('Floor area')).toHaveText(m2(Math.round(d.gfaM2)));
      await expect(cell('FAR')).toHaveText(`${n2(d.far)} / ${n2(result.totals!.farCap)}`);
      await expect(cell('Storeys')).toHaveText(n0(d.floors.length));
      await expect(cell('Top height')).toHaveText(m(d.heights?.topM ?? d.heightM));
      await expect(cell('Units')).toHaveText(d.units ? n0(d.units) : '–');
      await expect(cell('Parking (provided / needed)')).toHaveText(`${n0(d.parkingProvided)} / ${n0(d.parkingRequired)}`);
      await expect(cell('Open land')).toHaveText(`${n0(d.openLandM2 / result.totals!.plotAreaM2 * 100)} %`);
      for (const c of d.checks.filter(c => c.status === 'fail')) await expect(cell('Result')).toContainText(c.ruleId);
      if (!d.feasible) await expect(cell('Result')).toContainText(/fails|does not fit/i);
    }
    await expect(table).toContainText(/conditional/i);
    expect(await table.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    if (viewport.width === 390) {
      expect((await page.locator('.maplibregl-canvas').boundingBox())!.height).toBeGreaterThanOrEqual(260);
      expect((await page.getByTestId('study-scroll').boundingBox())!.height).toBeGreaterThanOrEqual(260);
    } else {
      await page.evaluate(() => window.__app.map!.jumpTo({ pitch: 22, bearing: 35, center: [100.58,13.74] }));
      await type(page, 'hotel').click();
      await settled(page);
      await expect(table.getByRole('rowheader', { name: 'Rooms', exact: true })).toBeVisible();
      await expect(table.getByRole('rowheader', { name: 'Units', exact: true })).toHaveCount(0);
      await expect.poll(camera).toEqual({ pitch: 22, bearing: 35 });
      expect(await page.evaluate(() => window.__app.map!.getCenter().lng)).toBeCloseTo(100.58, 5);
    }
  });
}

test('draw placement has one history entry, corner dragging replaces it', async ({ page }) => {
  await open(page, false);
  const length = await page.evaluate(() => history.length);
  await page.getByTestId('cta-draw').click();
  await page.evaluate(() => window.__app.map!.jumpTo({ center: [100.57087,13.73727], bearing: 0, pitch: 0, zoom: 18 }));
  const pixels = await page.evaluate(plot => plot.map(p => window.__app.map!.project(p)), EXAMPLE_PLOT);
  const canvas = page.locator('.maplibregl-canvas');
  const drawBox = (await canvas.boundingBox())!;
  for (const p of [...pixels, pixels[0]]) {
    await page.mouse.click(drawBox.x + p.x, drawBox.y + p.y);
    await page.waitForTimeout(120);
  }
  await expect.poll(() => hash(page, 'p')).not.toBeNull();
  await settled(page);
  expect(await page.evaluate(() => history.length)).toBe(length + 1);
  await page.evaluate(() => window.__app.map!.jumpTo({ center: [100.57087,13.73727], bearing: 0, pitch: 0, zoom: 18 }));
  const before = await hash(page, 'p');
  const box = (await canvas.boundingBox())!;
  const p = await page.evaluate(() => {
    const vertex = new URLSearchParams(location.hash.slice(1)).get('p')!.split(';')[2].split(',').map(Number) as [number, number];
    return window.__app.map!.project(vertex);
  });
  await page.mouse.move(box.x + p.x, box.y + p.y);
  await page.mouse.down();
  await page.mouse.move(box.x + p.x + 12, box.y + p.y, { steps: 10 });
  await page.mouse.up();
  await expect.poll(() => hash(page, 'p')).not.toBe(before);
  await settled(page);
  expect(await page.evaluate(() => history.length)).toBe(length + 1);
  await page.goBack();
  await expect(page.getByTestId('welcome')).toBeVisible();
  await page.goForward();
  await settled(page);
  await expect(page.getByTestId('plot-area')).toBeVisible();
});

test('invalid view parameters are reported and ignored', async ({ page }) => {
  await page.goto('/#p=' + EXAMPLE_PLOT.map(p => p.join(',')).join(';') + '&scheme=invalid&sun=2026-02-30:600');
  await settled(page);
  await expect(page.getByTestId('issues')).toContainText(/scheme visibility.*link/i);
  await expect(page.getByTestId('issues')).toContainText(/sun date or time.*link/i);
  await expect(page.getByRole('checkbox', { name: 'Scheme', exact: true })).toBeChecked();
  await expect(page.getByTestId('sun-toggle')).toBeVisible();
});
