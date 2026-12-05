import { expect, test, type Page } from '@playwright/test';

// The in-app example plot on Soi Phrom Chit (ย.10-4), fronting the soi on its south side.
const PLOT: [number, number][] = [
  [100.5706, 13.737068],
  [100.5711, 13.737034],
  [100.57114, 13.7373],
  [100.57106, 13.73747],
  [100.57072, 13.7375],
  [100.57064, 13.73733],
];

interface Summary {
  on: boolean;
  dateISO: string;
  time: string;
  caster: string | null;
  current: boolean;
  tooLow: boolean;
  sun: { azimuthDeg: number; altitudeDeg: number };
  schemeShadowPieces: number;
  neighbourShadowPieces: number;
  schemeShadowCentroid: [number, number] | null;
  footprintCentroid: [number, number] | null;
  frontageShadedPct: number | null;
  openLandShadedPct: number | null;
  floors: { floorIndex: number; shadedPct: number }[];
  sunHours: number | null;
}

const summary = (page: Page) => page.evaluate(() => (window.__app as unknown as { sun: { getSummary(): unknown } }).sun.getSummary() as Summary);

async function openWithPlot(page: Page) {
  await page.goto('/');
  await page.waitForFunction(() => document.body.dataset.mapReady === '1', null, { timeout: 60_000 });
  await page.waitForFunction(() => !!document.body.dataset.siteData, null, { timeout: 30_000 });
  const v = Number(await page.evaluate(() => document.body.dataset.envelopeVersion ?? 0));
  await page.evaluate((p) => window.__app.setPlot(p), PLOT);
  await page.waitForFunction((n) => Number(document.body.dataset.envelopeVersion ?? 0) > n, v, { timeout: 30_000 });
}

async function setMoment(page: Page, date: 'mar' | 'jun' | 'sep' | 'dec', time: string) {
  await page.getByTestId(`sun-date-${date}`).click();
  await page.getByTestId('sun-time').fill(time);
  await page.waitForFunction(
    (t) => {
      const s = (window.__app as unknown as { sun: { getSummary(): { current: boolean; time: string; sunHours: number | null } } }).sun.getSummary();
      return s.current && s.time === t;
    },
    time,
    { timeout: 30_000 },
  );
}

/** Feature counts of the deck.gl shadow layers as drawn. */
const deckShadowCounts = (page: Page) =>
  page.evaluate(() => {
    const map = window.__app.map as unknown as { _controls: { _deck?: { props: { layers: { id: string; props: { data: unknown[] } }[] } } }[] };
    const deck = map._controls.find((c) => c._deck)?._deck;
    const count = (id: string) => deck?.props.layers.find((l) => l.id === id)?.props.data.length ?? -1;
    return { scheme: count('shadow-scheme'), neighbours: count('shadow-neighbours') };
  });

test('sun study: shadows and numbers in December, south-falling shadow at June noon', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openWithPlot(page);

  // Off by default: no shadow layers.
  expect((await deckShadowCounts(page)).scheme).toBe(-1);
  await page.getByTestId('sun-toggle').click();
  await expect(page.getByTestId('sun-panel')).toBeVisible();

  await setMoment(page, 'dec', '09:00');
  const dec = await summary(page);
  expect(dec.tooLow).toBe(false);
  expect(dec.schemeShadowPieces).toBeGreaterThan(0);
  expect(dec.neighbourShadowPieces).toBeGreaterThan(0);
  await expect.poll(() => deckShadowCounts(page)).toEqual({ scheme: dec.schemeShadowPieces, neighbours: dec.neighbourShadowPieces });

  // The numbers panel shows values.
  await expect(page.getByTestId('sun-frontage')).toHaveText(/^(\d+ %|No frontage)$/);
  await expect(page.getByTestId('sun-openland')).toHaveText(/^\d+ %$/);
  await expect(page.getByTestId('sun-hours')).toHaveText(/^\d+\.\d h$/);
  await expect(page.getByTestId('sun-floors').locator('li').first()).toContainText(/Floors? \d.*in shade/);
  await expect(page.getByTestId('sun-position')).toContainText(/Azimuth \d+°, altitude \d+°/);
  expect(dec.floors.length).toBeGreaterThan(0);
  expect(dec.sunHours).not.toBeNull();

  await page.waitForTimeout(1200);
  await page.screenshot({ path: 'docs/screens/sun-desktop.png' });

  // Bangkok, 21 June at noon: the sun stands north of the zenith, so the scheme's shadow falls south.
  await setMoment(page, 'jun', '12:00');
  const jun = await summary(page);
  expect(jun.sun.azimuthDeg < 90 || jun.sun.azimuthDeg > 270).toBe(true);
  expect(jun.schemeShadowCentroid).not.toBeNull();
  expect(jun.schemeShadowCentroid![1]).toBeLessThan(jun.footprintCentroid![1]);

  // A custom Bangkok date and rapid slider updates settle on the last requested moment.
  await page.getByTestId('sun-date-custom').fill('2026-04-15');
  const slider = page.getByTestId('sun-slider');
  for (const minute of [540, 600, 660, 720, 780, 840]) await slider.fill(String(minute));
  await expect.poll(async () => {
    const s = await summary(page);
    return [s.current, s.dateISO, s.time];
  }).toEqual([true, '2026-04-15', '14:00']);

  await page.getByRole('checkbox', { name: 'Scheme', exact: true }).uncheck();
  await expect.poll(async () => { const s = await summary(page); return [s.current, s.caster]; }).toEqual([true, 'envelope']);
  await page.getByRole('checkbox', { name: 'Scheme', exact: true }).check();
  await expect.poll(async () => { const s = await summary(page); return [s.current, s.caster]; }).toEqual([true, 'scheme']);

  // Early morning in December: sun too low, said in words, nothing drawn.
  await setMoment(page, 'dec', '06:30');
  await expect(page.getByTestId('sun-too-low')).toBeVisible();
  await expect.poll(async () => (await deckShadowCounts(page)).scheme).toBe(0);

  // Off again: layers gone.
  await page.getByTestId('sun-off').click();
  await expect.poll(async () => (await deckShadowCounts(page)).scheme).toBe(-1);
});

test('sun study on a phone leaves the map visible', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openWithPlot(page);
  await page.getByTestId('sun-toggle').click();
  const slider = page.getByTestId('sun-slider');
  await expect(slider).toBeVisible();
  await expect(page.getByTestId('sun-details-toggle')).toHaveAttribute('aria-expanded', 'false');
  const mapBox = (await page.getByTestId('map').boundingBox())!;
  const sunBox = (await page.getByTestId('sun-panel').boundingBox())!;
  const toolsBox = (await page.getByTestId('map-tools').boundingBox())!;
  expect(mapBox.height).toBeGreaterThanOrEqual(260);
  expect(sunBox.y).toBeGreaterThanOrEqual(mapBox.y + mapBox.height - 1);
  expect(toolsBox.y).toBeGreaterThanOrEqual(mapBox.y + mapBox.height - 1);
  expect(sunBox.y).toBeGreaterThanOrEqual(toolsBox.y);
  expect(sunBox.y + sunBox.height).toBeLessThanOrEqual(toolsBox.y + toolsBox.height);
  await page.getByTestId('sun-details-toggle').click();
  await setMoment(page, 'dec', '09:00');
  const detailBox = (await page.locator('#sun-details').boundingBox())!;
  expect(detailBox.y).toBeGreaterThanOrEqual(mapBox.y + mapBox.height - 1);
  await page.getByTestId('sun-numbers-toggle').click();
  await expect(page.getByTestId('sun-openland')).toHaveText(/^\d+ %$/);
  await page.getByTestId('sun-details-toggle').click();
  await expect(page.locator('#sun-details')).toHaveCount(0);
  await slider.focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await summary(page)).time).toBe('09:05');
  await expect.poll(async () => (await summary(page)).current).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
  await page.screenshot({ path: 'docs/screens/sun-mobile.png' });
});

test('desktop scheme label stays fully visible when the sun study opens', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openWithPlot(page);
  await page.getByTestId('sun-toggle').click();
  const label = page.getByTestId('scheme-map-label');
  await expect(label).toContainText(/Scheme A.*Roof deck.*R19.*Top.*R17/);
  const l = (await label.boundingBox())!;
  const sun = (await page.getByTestId('sun-panel').boundingBox())!;
  const viewport = page.viewportSize()!;
  expect(l.x).toBeGreaterThanOrEqual(0);
  expect(l.x + l.width).toBeLessThanOrEqual(viewport.width);
  expect(l.y).toBeGreaterThanOrEqual(sun.y + sun.height - 1);
  expect(l.y + l.height).toBeLessThanOrEqual(viewport.height);
  expect(await label.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true);
});
