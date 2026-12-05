import { expect, test, type Page } from '@playwright/test';
import { EXAMPLE_PLOT } from '../src/ui/format';

async function load(page: Page) {
  await page.goto('/');
  await page.waitForFunction(() => !!document.body.dataset.siteData);
}
async function example(page: Page) {
  await page.getByTestId('cta-example').click();
  await page.waitForFunction(() => window.__app.isSettled() && !!window.__app.getResult(), null, { timeout: 40_000 });
}

test('first-time phone: map key, keyboard entry, live results and named statuses', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await load(page);
  await expect(page.getByTestId('welcome')).toContainText('Draw your plot');
  await expect(page.getByTestId('map-caption')).toContainText('Magenta: plot');
  const entry = page.getByText('Enter plot coordinates instead', { exact: true });
  await entry.focus();
  await page.keyboard.press('Enter');
  const coords = page.getByRole('textbox', { name: 'Longitude, latitude or latitude, longitude (one corner per line)' });
  await coords.fill('not coordinates');
  const use = page.getByRole('button', { name: 'Use coordinates' });
  await use.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alert')).toContainText('3–200');
  await coords.fill(EXAMPLE_PLOT.map(p => p.join(', ')).join('\n'));
  await use.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('result-status')).toContainText('Study updated');
  await expect(page.getByTestId('map-caption')).toContainText('Gold: allowed volume');
  const tab = page.getByTestId('part-schemes');
  await tab.focus();
  await page.keyboard.press('Enter');
  await expect(tab).toHaveAttribute('aria-current', 'true');
  await expect(page.getByTestId('check-row').first()).toContainText(/Passes|Needs a check|Fails/);
  const design = page.getByTestId('design-tab-B');
  await design.focus();
  await expect(design).toHaveCSS('outline-style', 'solid');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('result-status')).toContainText('Scheme B');
});

test('without WebGL the map explains why, example still works, and Clear works', async ({ page }) => {
  await page.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function(type: string, ...args: unknown[]) {
      if (type.startsWith('webgl')) return null;
      return (get as Function).call(this, type, ...args);
    } as typeof get;
  });
  await load(page);
  await expect(page.getByRole('alert')).toContainText('WebGL2');
  await expect(page.getByTestId('cta-draw')).toBeDisabled();
  await example(page);
  await expect(page.getByTestId('result-status')).toContainText('Study updated');
  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(page.getByTestId('welcome')).toBeVisible();
});

test('missing required data is explained before drawing and can be retried', async ({ page }) => {
  let missing = true;
  await page.route('**/data/roads.geojson', route => missing ? route.fulfill({ status: 503, body: '' }) : route.continue());
  await load(page);
  await expect(page.getByTestId('data-notice')).toContainText('roads');
  await expect(page.getByTestId('data-notice')).toContainText('cannot run yet');
  await expect(page.getByTestId('cta-example')).toBeDisabled();
  missing = false;
  await page.getByRole('button', { name: 'Retry site data' }).click();
  await expect(page.getByTestId('data-notice')).toHaveCount(0);
  await example(page);
  await expect(page.getByTestId('result-status')).toContainText('Study updated');
});

test('failed calculation worker reports a recoverable problem instead of running inline', async ({ page }) => {
  await page.addInitScript(() => {
    const Native = window.Worker;
    window.Worker = class extends Native {
      constructor(url: string | URL, options?: WorkerOptions) {
        if (options?.name === 'site' && !(window as any).allowSiteWorker) throw new Error('worker unavailable');
        super(url, options);
      }
    };
  });
  await load(page);
  await example(page);
  await expect(page.getByTestId('issues')).toContainText('worker could not start');
  await expect(page.getByTestId('share-study')).toBeDisabled();
  await page.evaluate(() => { (window as any).allowSiteWorker = true; });
  await page.getByRole('button', { name: 'Retry calculation' }).click();
  await expect(page.getByTestId('result-status')).toContainText('Study updated');
});

test('silent worker times out, retains the plot, and can retry', async ({ page }) => {
  await page.addInitScript(() => {
    const Native = window.Worker;
    window.Worker = class extends Native {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        if (options?.name === 'site' && !(window as any).allowSiteWorker) this.postMessage = () => {};
      }
    };
  });
  await load(page);
  await page.getByTestId('cta-example').click();
  await expect(page.getByTestId('result-status')).toContainText('Updating');
  await expect(page.getByTestId('issues')).toContainText('timed out', { timeout: 45_000 });
  await page.evaluate(() => { (window as any).allowSiteWorker = true; });
  await page.getByRole('button', { name: 'Retry calculation' }).click();
  await expect(page.getByTestId('result-status')).toContainText('Study updated');
});

test('mapped water on a known plot is called out with the next action', async ({ page }) => {
  // A controlled data layer lets this test isolate water from the uncertain real OSM outlines.
  await page.route('**/data/waterways.geojson', route => route.fulfill({ json: {
    type: 'FeatureCollection', features: [{ type: 'Feature',
      properties: { id: 'test-pond', name: 'Test pond', kind: 'water', width: 0, wsrc: 'osm' },
      geometry: { type: 'Polygon', coordinates: [[[100.5705, 13.7369], [100.5713, 13.7369], [100.5713, 13.7376], [100.5705, 13.7376], [100.5705, 13.7369]]] }
    }]
  }}));
  await load(page);
  await example(page);
  await expect(page.getByTestId('issues')).toContainText('Test pond');
  await expect(page.getByTestId('issues')).toContainText('Redraw the plot to exclude the water');
  expect(await page.evaluate(() => window.__app.getResult()?.ok)).toBe(false);
});

test('partly outside mapped zoning is refused with a next action', async ({ page }) => {
  await page.route('**/data/zones.geojson', route => route.fulfill({ json: {
    type: 'FeatureCollection', features: [{ type: 'Feature',
      properties: { code: 'ย.10-4', zone: 'ย.10', colour: '#774533' },
      geometry: { type: 'Polygon', coordinates: [[[100.5703,13.7369],[100.5709,13.7369],[100.5709,13.7377],[100.5703,13.7377],[100.5703,13.7369]]] }
    }]
  }}));
  await load(page);
  await example(page);
  await expect(page.getByTestId('issues')).toContainText('partly outside the mapped zones');
  await expect(page.getByTestId('issues')).toContainText('Redraw');
  expect(await page.evaluate(() => window.__app.getResult()?.ok)).toBe(false);
});

test('missing context is disclosed but does not block zoning and road checks', async ({ page }) => {
  await page.route('**/data/buildings.geojson', route => route.fulfill({ status: 503, body: '' }));
  await load(page);
  await expect(page.getByTestId('data-notice')).toContainText('buildings');
  await expect(page.getByTestId('data-notice')).toContainText('incomplete');
  await example(page);
  await expect(page.getByTestId('result-status')).toContainText('Study updated');
});

test('volume warms with the map while share sheet and sun modules remain on demand', async ({ page }) => {
  const requested: string[] = [];
  page.on('request', r => requested.push(new URL(r.url()).pathname));
  const loaded = (file: string) => requested.some(p => p.endsWith(file));
  await load(page);
  await page.waitForFunction(() => document.body.dataset.mapReady === '1');
  await page.waitForFunction(() => performance.getEntriesByName('volume-renderer-ready').length > 0);
  expect(loaded('/ui/layers.ts')).toBe(true);
  expect(await page.evaluate(() => window.__app.getResult())).toBeNull();
  expect(loaded('/ui/report/Report.tsx')).toBe(false);
  expect(loaded('/ui/sun/SunControl.tsx')).toBe(false);
  await example(page);
  await page.waitForFunction(() => Number(document.body.dataset.envelopeVersion ?? 0) > 0);
  expect(loaded('/ui/layers.ts')).toBe(true);
  expect(loaded('/ui/report/Report.tsx')).toBe(false);
  expect(loaded('/ui/sun/SunControl.tsx')).toBe(false);
  await page.getByTestId('sun-toggle').click();
  await expect(page.getByTestId('sun-panel')).toBeVisible();
  expect(loaded('/ui/sun/SunControl.tsx')).toBe(true);
  await page.getByTestId('share-study').click();
  await expect(page.getByTestId('report')).toBeVisible();
  expect(loaded('/ui/report/Report.tsx')).toBe(true);
});
