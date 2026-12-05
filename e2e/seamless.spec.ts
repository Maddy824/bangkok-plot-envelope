import { expect, test, type Page } from '@playwright/test';
import { EXAMPLE_PLOT } from '../src/ui/format';

test.use({ locale: 'en-US' });

async function open(page: Page, example = true) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.waitForFunction(() => document.body.dataset.siteData === '1' && document.body.dataset.mapReady === '1', null, { timeout: 60_000 });
  if (example) {
    await page.getByTestId('cta-example').click();
    await settled(page);
  }
}
async function settled(page: Page) {
  await page.waitForFunction(() => window.__app.isSettled() && window.__app.getResult()?.ok);
}
const tools = (page: Page) => page.getByTestId('map-tools');
const edit = (page: Page) => tools(page).getByRole('button', { name: 'Edit corners' });
const canvas = (page: Page) => page.locator('.maplibregl-canvas');
const plotHash = (page: Page) => page.evaluate(() => new URLSearchParams(location.hash.slice(1)).get('p'));
const coords = (page: Page) => page.getByRole('textbox', { name: /longitude.*latitude/i });
const asText = (plot: number[][]) => plot.map(p => p.join(', ')).join('\n');

test('Escape cancels drawing or finishes editing, but closes only the study sheet when open', async ({ page }) => {
  await open(page, false);
  await page.getByTestId('cta-draw').click();
  await expect(tools(page).getByRole('button', { name: 'Cancel' })).toBeVisible();
  await canvas(page).click({ position: { x: 120, y: 150 } });
  await page.keyboard.press('Escape');
  await expect(tools(page).getByRole('button', { name: 'Draw plot' })).toBeVisible();
  await expect(page.getByTestId('cta-draw')).toBeVisible();
  await page.getByTestId('cta-example').click();
  await settled(page);
  const before = await plotHash(page);
  await tools(page).getByRole('button', { name: 'Redraw' }).click();
  await page.keyboard.press('Escape');
  await expect(tools(page).getByRole('button', { name: 'Redraw' })).toBeVisible();
  expect(await plotHash(page)).toBe(before);
  await edit(page).click();
  await expect(edit(page)).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('share-study').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(edit(page)).toHaveAttribute('aria-pressed', 'true');
  // Escape typed in a form control leaves corner editing alone.
  await page.getByText('Edit plot coordinates').click();
  await coords(page).press('Escape');
  await expect(edit(page)).toHaveAttribute('aria-pressed', 'true');
  await edit(page).focus();
  await page.keyboard.press('Escape');
  await expect(edit(page)).toHaveAttribute('aria-pressed', 'false');
});

test('Edit corners toggles off, subsequent dragging cannot change the plot', async ({ page }) => {
  await open(page);
  await edit(page).click();
  await expect(edit(page)).toHaveAttribute('aria-pressed', 'true');
  await edit(page).click();
  await expect(edit(page)).toHaveAttribute('aria-pressed', 'false');
  const before = await plotHash(page);
  const box = (await canvas(page).boundingBox())!;
  await page.evaluate(() => window.__app.map!.jumpTo({ center: [100.57087,13.73727], bearing: 0, pitch: 0, zoom: 18 }));
  const p = await page.evaluate(p => window.__app.map!.project(p), EXAMPLE_PLOT[0]);
  await page.mouse.move(box.x + p.x, box.y + p.y);
  await page.mouse.down();
  await page.mouse.move(box.x + p.x + 35, box.y + p.y + 15, { steps: 8 });
  await page.mouse.up();
  expect(await plotHash(page)).toBe(before);
});

test('map Delete and Backspace cannot remove the studied polygon', async ({ page }) => {
  await open(page);
  await edit(page).click();
  const before = await plotHash(page);
  const polygons = () => page.evaluate(async () => {
    const source = window.__app.map!.getSource<import('maplibre-gl').GeoJSONSource>('td-polygon')!;
    const data = await source.getData();
    return data.type === 'FeatureCollection' ? data.features.filter(f => f.geometry.type === 'Polygon').length : 0;
  });
  // Inspect the actual drawn feature, not just the unchanged study hash.
  await expect.poll(polygons).toBeGreaterThan(0);
  await canvas(page).focus();
  await page.keyboard.press('Delete');
  await page.keyboard.press('Backspace');
  expect(await polygons()).toBeGreaterThan(0);
  expect(await plotHash(page)).toBe(before);
  await expect(page.getByTestId('study-summary')).toBeVisible();
});

test('coordinate entry accepts copied map coordinates', async ({ page }) => {
  await open(page, false);
  await page.getByText('Enter plot coordinates instead').click();
  await coords(page).fill(asText(EXAMPLE_PLOT.map(([x,y]) => [y,x])));
  await page.getByRole('button', { name: 'Use coordinates' }).click();
  await expect.poll(() => plotHash(page)).toBe(EXAMPLE_PLOT.map(p => p.join(',')).join(';'));
  await settled(page);
  await page.getByText('Edit plot coordinates').click();
  await expect(coords(page)).toHaveValue(asText(EXAMPLE_PLOT));
});

test('coordinate entry discards stale drafts on example placement and corner drag', async ({ page }) => {
  await open(page);
  await page.getByText('Edit plot coordinates').click();
  const replacement = EXAMPLE_PLOT.map(([x,y]) => [x + .00001,y] as [number, number]);
  await coords(page).fill(asText(replacement));
  await page.getByRole('button', { name: 'Use coordinates' }).click();
  await settled(page);
  await coords(page).fill('100,13\n101,13\n101,14');
  await tools(page).getByRole('button', { name: 'Example plot' }).click();
  await expect(coords(page)).toHaveValue(asText(EXAMPLE_PLOT));
  await settled(page);
  const before = await plotHash(page);
  await page.getByRole('button', { name: 'Use coordinates' }).click();
  expect(await plotHash(page)).toBe(before);
  await settled(page);

  await coords(page).fill('100,13\n101,13\n101,14');
  await edit(page).click();
  await page.evaluate(() => window.__app.map!.jumpTo({ center: [100.57087,13.73727], bearing: 0, pitch: 0, zoom: 18 }));
  const box = (await canvas(page).boundingBox())!;
  const p = await page.evaluate(p => window.__app.map!.project(p), EXAMPLE_PLOT[2]);
  await page.mouse.move(box.x + p.x, box.y + p.y);
  await page.mouse.down();
  await page.mouse.move(box.x + p.x + 2, box.y + p.y);
  await page.mouse.move(box.x + p.x + 10, box.y + p.y, { steps: 12 });
  await page.mouse.up();
  await expect.poll(() => plotHash(page)).not.toBe(before);
  const current = (await plotHash(page))!.split(';').map(pair => pair.split(',').map(Number));
  await expect(coords(page)).toHaveValue(asText(current));
});

for (const viewport of [{width: 1440, height: 900}, {width: 390, height: 844}]) {
  test(`drawing hints at ${viewport.width}px say to include a public-road side`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await open(page, false);
    await expect(page.getByTestId('welcome')).toContainText('public road');
    await page.getByTestId('cta-draw').click();
    await expect(page.getByText('Include a side along a public road. Tap or click each corner, then the first corner again to finish.', { exact: true })).toBeVisible();
    await expect(page.getByTestId('welcome')).toContainText('Include a side along a public road');
  });
}

test('cancelling an invalid drawing removes its explanation', async ({ page }) => {
  await open(page, false);
  await page.getByTestId('cta-draw').click();
  await page.evaluate(() => window.__app.map!.jumpTo({ pitch: 0, bearing: 0 }));
  const box = (await canvas(page).boundingBox())!;
  for (const [x,y] of [[120,160],[240,280],[240,160],[120,280]]) {
    await page.mouse.click(box.x + x, box.y + y);
  }
  await expect(page.getByTestId('welcome-message')).toContainText('cross itself');
  await tools(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByTestId('welcome-message')).toHaveCount(0);
});

test('rule switch reflects the request even while the study worker is held', async ({ page }) => {
  await page.addInitScript(() => {
    const Native = window.Worker;
    window.Worker = class extends Native {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        if (options?.name !== 'site') return;
        const post = this.postMessage.bind(this);
        this.postMessage = ((message: any, transfer: Transferable[] = []) => {
          if (!(window as any).holdStudy) post(message, transfer);
          else (window as any).releaseStudy = () => post(message, transfer);
        }) as Worker['postMessage'];
      }
    };
  });
  await open(page);
  await page.evaluate(() => { (window as any).holdStudy = true; });
  const rule = page.getByTestId('rule-toggle-R17');
  await rule.click();
  await expect(rule).not.toBeChecked();
  await expect(page.getByTestId('result-status')).toContainText('Updating');
  await expect.poll(() => page.evaluate(() => typeof (window as any).releaseStudy)).toBe('function');
  await page.evaluate(() => { (window as any).holdStudy = false; (window as any).releaseStudy(); });
  await settled(page);
  await expect(rule).not.toBeChecked();
});

test('scheme card restores hidden massing', async ({ page }) => {
  await open(page);
  const checkbox = page.getByRole('checkbox', { name: 'Scheme', exact: true });
  await checkbox.uncheck();
  await expect(page.getByTestId('scheme-map-label')).toHaveCount(0);
  const a = page.getByTestId('design-tab-A');
  await expect(a).toHaveText('Show scheme A on the map');
  await a.click();
  await expect(checkbox).toBeChecked();
  await expect(page.getByTestId('scheme-map-label')).toContainText('Scheme A');
});

test('selected conditional scheme announces that it does not fit', async ({ page }) => {
  await open(page);
  await page.getByTestId('design-tab-B').click();
  await expect(page.getByTestId('result-status')).toContainText(/Scheme B.*does not fit/i);
});

test('sun time displays the accepted value and has room for AM/PM', async ({ page }) => {
  await open(page);
  await page.getByTestId('sun-toggle').click();
  const time = page.getByTestId('sun-time');
  await time.fill('17:00');
  await expect(time).toHaveValue('17:00');
  await time.fill('19:00');
  await expect(time).toHaveValue('18:30');
  await time.fill('23:00');
  await expect(time).toHaveValue('18:30');
  expect((await time.boundingBox())!.width).toBeGreaterThanOrEqual(120);
});

test('opening the study sheet pauses sun playback', async ({ page }) => {
  await open(page);
  await page.getByTestId('sun-toggle').click();
  const time = page.getByTestId('sun-time');
  await time.fill('09:00');
  await page.getByTestId('sun-play').click();
  await expect(page.getByTestId('sun-play')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('share-study').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByTestId('sun-play')).toHaveAttribute('aria-pressed', 'false');
  const paused = await time.inputValue();
  await page.waitForTimeout(500);
  await expect(time).toHaveValue(paused);
});

test('reopen this plot closes the study sheet', async ({ page }) => {
  await open(page);
  const before = await plotHash(page);
  await page.getByTestId('share-study').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  // The sheet must come to rest: no re-scaling loop.
  const positions = await page.getByTestId('report-link').evaluate(async (el) => {
    await new Promise(r => setTimeout(r, 1500));
    const seen = new Set<string>();
    for (let i = 0; i < 30; i++) { await new Promise(r => requestAnimationFrame(r)); const b = el.getBoundingClientRect(); seen.add(`${b.x},${b.y},${b.width}`); }
    return seen.size;
  });
  expect(positions).toBe(1);
  await page.getByTestId('report-link').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await plotHash(page)).toBe(before);
});

test('width sensitivity can retry a failed calculation', async ({ page }) => {
  await page.addInitScript(() => {
    const Native = window.Worker;
    let failed = false;
    window.Worker = class extends Native {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        if (options?.name !== 'analyses') return;
        const post = this.postMessage.bind(this);
        this.postMessage = ((message: any, transfer: Transferable[] = []) => {
          if (!failed && message.payload.kind === 'sensitivity') {
            failed = true;
            setTimeout(() => this.dispatchEvent(new MessageEvent('message', { data: { id: message.id, ok: false, error: 'test failure', ms: 1 } })), 0);
          } else post(message, transfer);
        }) as Worker['postMessage'];
      }
    };
  });
  await open(page);
  const road = page.getByTestId('road-row').filter({ hasText: 'Plot fronts this road' }).first();
  await road.locator('summary').click();
  await expect(road).toContainText('test failure');
  await road.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(road.getByTestId('width-sens')).toBeVisible();
});

for (const viewport of [{width: 390, height: 844}, {width: 360, height: 740}]) {
  test(`phone ${viewport.width}: compact map and study, reachable tabs and closable sun details`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await open(page);
    const scroll = page.getByTestId('study-scroll');
    const measure = async () => {
      const min = viewport.width === 390 ? 260 : 200;
      await expect.poll(async () => (await canvas(page).boundingBox())!.height).toBeGreaterThanOrEqual(min);
      await expect.poll(async () => (await scroll.boundingBox())!.height).toBeGreaterThanOrEqual(min);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    };
    await measure();
    for (const part of ['rules','volume','schemes','assumptions','site']) {
      const tab = page.getByTestId('part-' + part);
      await tab.click();
      await expect(tab).toHaveAttribute('aria-current', 'true');
      expect((await tab.boundingBox())!.height).toBeGreaterThanOrEqual(40);
      await measure();
    }
    for (const button of await tools(page).getByRole('button').all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(40);
    for (const button of await page.getByTestId('study-summary').getByRole('button').all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(40);
    expect((await tools(page).boundingBox())!.height).toBeLessThanOrEqual(65);
    expect((await page.getByTestId('map-caption').boundingBox())!.height).toBeLessThanOrEqual(65);
    await page.getByTestId('sun-toggle').click();
    await page.getByTestId('sun-details-toggle').click();
    await expect(page.locator('#sun-details')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.getByRole('button', { name: 'Close sun details' }).click();
    await expect(page.locator('#sun-details')).toHaveCount(0);
    await measure();
  });
}
