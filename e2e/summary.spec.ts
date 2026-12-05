import { expect, test, type Page } from '@playwright/test';
import { MercatorCoordinate } from 'maplibre-gl';
import { EXAMPLE_PLOT, m, m2, n0 } from '../src/ui/format';
import { makeFrame } from '../src/engine/geo';
import type { LngLat } from '../src/engine';

const summary = (page: Page) => page.getByTestId('study-summary');
const rows = (page: Page) => summary(page).locator('[data-testid^="summary-scheme-"]');

async function open(page: Page, hash = '') {
  await page.goto('/' + hash);
  await page.waitForFunction(() => document.body.dataset.siteData === '1' && document.body.dataset.mapReady === '1', null, { timeout: 60_000 });
}
async function settled(page: Page) {
  await page.waitForFunction(() => window.__app.isSettled() && !!window.__app.getResult());
}
const link = (plot: LngLat[]) => '#p=' + plot.map(p => p.join(',')).join(';');

async function matchesResult(page: Page) {
  await settled(page);
  const result = (await page.evaluate(() => window.__app.getResult()))!;
  expect(result.ok).toBe(true);
  await expect(page.getByTestId('summary-cap')).toContainText(m2(result.totals!.gfaCapM2));
  const fits = result.designs.filter(d => d.feasible);
  await expect(rows(page)).toHaveCount(fits.length);
  for (const d of fits) {
    const row = page.getByTestId('summary-scheme-' + d.id);
    await expect(row).toContainText(m2(Math.round(d.gfaM2)));
    await expect(row).toContainText(n0(d.floors.length) + (d.floors.length === 1 ? ' storey' : ' storeys'));
    await expect(row).toContainText(m(d.heights?.topM ?? d.heightM));
    await expect(row).toContainText(d.units ? n0(d.units) : '–');
  }
  return result;
}

// Measure the actual projected plot, not just a zoom level. Also project all
// envelope vertices through the renderer's view-projection matrix (z in metres).
async function framed(page: Page, plot: LngLat[]) {
  const result = (await page.evaluate(() => window.__app.getResult()))!;
  const frame = makeFrame(result.origin);
  // These cases show the low-rise volume; the hidden tower must not dictate the camera.
  const roofPoints = (result.envelopes ? [result.envelopes.lowrise] : []).flatMap(e =>
    e.faces.flatMap(f => f.points.map(([x, y, z]) => {
      const c = MercatorCoordinate.fromLngLat(frame.toLngLat([x, y]));
      return [c.x, c.y, z];
    })));
  await expect.poll(async () => page.evaluate(({ plot, roofPoints }) => {
    const map = window.__app.map!;
    const c = map.getContainer();
    const w = c.clientWidth, h = c.clientHeight;
    const px = plot.map(p => map.project(p));
    const width = Math.max(...px.map(p => p.x)) - Math.min(...px.map(p => p.x));
    const height = Math.max(...px.map(p => p.y)) - Math.min(...px.map(p => p.y));
    const ratio = Math.max(width, height) / Math.min(w, h);
    const camera = map._camera.projectedCamera;
    const mat = camera.modelViewProjectionMatrix;
    const volume = roofPoints.map(([x, y, z]) => {
      x *= camera.worldSize;
      y *= camera.worldSize;
      const d = mat[3]*x + mat[7]*y + mat[11]*z + mat[15];
      return { x: (1 + (mat[0]*x + mat[4]*y + mat[8]*z + mat[12])/d)*w/2,
        y: (1 - (mat[1]*x + mat[5]*y + mat[9]*z + mat[13])/d)*h/2 };
    });
    const top = innerWidth < 900 ? 12 : 75;
    return !map.isMoving() && ratio > 0.45 && ratio < 0.78 &&
      [...px, ...volume].every(p => p.x > 10 && p.x < w-10 && p.y > top && p.y < h-15);
  }, { plot, roofPoints }), { timeout: 20_000 }).toBe(true);
}

test('desktop: answer first, keyboard opens a fitting scheme, live values match rules, cards and report', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page);
  await expect(summary(page)).toHaveCount(0);
  await page.getByTestId('cta-example').click();
  const result = await matchesResult(page);
  await expect(summary(page)).toBeInViewport();
  expect((await summary(page).boundingBox())!.height).toBeLessThanOrEqual(120);
  await expect(summary(page)).toContainText('Concept screening');
  await expect(rows(page)).toHaveCount(2);
  await expect(page.getByTestId('summary-scheme-B')).toHaveCount(0);
  await framed(page, EXAMPLE_PLOT);

  const c = page.getByTestId('summary-scheme-C');
  await c.focus();
  await page.keyboard.press('Enter');
  await expect(c).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('part-schemes')).toHaveAttribute('aria-current', 'true');
  await expect(page.getByTestId('design-tab-C')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('scheme-map-label')).toContainText('Scheme C');
  await expect(page.getByTestId('gfa-total')).toContainText(n0(result.designs.find(d => d.id === 'C')!.gfaM2));
  for (const tab of ['rules', 'volume', 'assumptions', 'site']) {
    await page.getByTestId('part-' + tab).click();
    await expect(summary(page)).toBeInViewport();
  }
  await page.getByTestId('building-type').getByRole('button', { name: 'Hotel' }).click();
  const hotel = await matchesResult(page);
  expect(hotel.designs.filter(d=>d.feasible).map(d=>d.id)).toEqual(['C']);
  await expect(page.getByTestId('summary-scheme-C')).toContainText('64 rooms');
  for (const d of hotel.designs.filter(d => d.feasible)) await expect(page.getByTestId('summary-scheme-' + d.id)).toContainText('rooms');
  await page.getByTestId('rule-toggle-R3').click();
  await page.getByTestId('rule-toggle-R26').click();
  await matchesResult(page);
  await expect(summary(page)).toContainText('not a legal cap');
  const cap = m2((await page.evaluate(() => window.__app.getResult()))!.totals!.gfaCapM2);
  await expect(page.getByTestId('gfa-cap')).toContainText(n0((await page.evaluate(() => window.__app.getResult()))!.totals!.gfaCapM2));
  await expect(summary(page).getByTestId('summary-cap')).toContainText(cap);
  await page.getByTestId('share-study').click();
  const latest = (await page.evaluate(() => window.__app.getResult()))!;
  for (const d of latest.designs.filter(d => d.feasible))
    await expect(page.getByTestId('report-scheme-' + d.id).getByTestId('report-gfa')).toHaveText(n0(Math.round(d.gfaM2)));
});

test('phone: compact persistent answer on shared link, then one, zero and refused plots', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page, link(EXAMPLE_PLOT));
  await matchesResult(page);
  expect((await summary(page).boundingBox())!.height).toBeLessThan(110);
  await framed(page, EXAMPLE_PLOT);
  await page.getByTestId('summary-scheme-C').click();
  await expect(page.getByTestId('part-schemes')).toHaveAttribute('aria-current', 'true');
  await expect(page.getByTestId('design-tab-C')).toHaveAttribute('aria-pressed', 'true');
  await expect(summary(page)).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  const one: LngLat[] = [[100.5706,13.737068],[100.5707844728551,13.737055455845853],[100.57079858798123,13.7372538251448],[100.57061411512613,13.737266369298947]];
  const zero: LngLat[] = [[100.575326,13.727798],[100.575184,13.727864],[100.575013,13.727857],[100.575179,13.727703]];
  await page.goto('/' + link(one));
  await matchesResult(page);
  await expect(summary(page)).toContainText('Only one fits');
  await expect(rows(page)).toHaveCount(1);
  await page.goto('/' + link(zero));
  await matchesResult(page);
  await expect(summary(page)).toContainText('No fitting design');
  await expect(rows(page)).toHaveCount(0);
  const refused = [[100.5706,13.737068],[100.57061,13.737068],[100.57061,13.737078],[100.5706,13.737078]] as LngLat[];
  await page.goto('/' + link(refused));
  await settled(page);
  await expect(summary(page)).toContainText('Study refused');
  await expect(summary(page)).not.toContainText(/\d/);
  await expect(rows(page)).toHaveCount(0);
});

test('coordinates frame the plot; delayed result and overlay resize do not override a moved camera', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    const Native = window.Worker;
    const held: (() => void)[] = [];
    let holding = true;
    Object.assign(window, { releaseStudy: () => { holding = false; held.splice(0).forEach(send => send()); } });
    window.Worker = class extends Native {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        if (options?.name !== 'site') return;
        const post = this.postMessage.bind(this);
        this.postMessage = ((message: any, transfer: Transferable[] = []) => {
          const send = () => post(message, transfer);
          if (holding && message.payload.kind === 'study') held.push(send); else send();
        }) as Worker['postMessage'];
      }
    };
  });
  await open(page);
  await page.getByText('Enter plot coordinates instead').click();
  await page.getByRole('textbox', { name: 'Longitude, latitude or latitude, longitude (one corner per line)' }).fill(EXAMPLE_PLOT.map(p => p.join(', ')).join('\n'));
  await page.getByRole('button', { name: 'Use coordinates' }).click();
  await expect(summary(page)).toContainText('Preparing');
  await expect(page.getByTestId('summary-cap')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => {
    const map = window.__app.map!;
    return Math.abs(map.getPitch() - 55) < 0.01 && Math.abs(map.getCenter().lat - 13.73727) < 0.00015;
  })).toBe(true);
  const pose = await page.evaluate(() => {
    const map = window.__app.map!;
    map.jumpTo({ center: [100.5715, 13.7375], zoom: 17.5, pitch: 25, bearing: 15 });
    return JSON.stringify([map.getCenter(), map.getZoom(), map.getPitch(), map.getBearing()]);
  });
  await page.evaluate(() => (window as any).releaseStudy());
  await matchesResult(page);
  await page.setViewportSize({ width: 390, height: 760 });
  await expect.poll(() => page.evaluate(() => {
    const map = window.__app.map!;
    return JSON.stringify([map.getCenter(), map.getZoom(), map.getPitch(), map.getBearing()]);
  })).toBe(pose);
  await page.waitForTimeout(600);
  expect(await page.evaluate(() => {
    const map = window.__app.map!;
    return JSON.stringify([map.getCenter(), map.getZoom(), map.getPitch(), map.getBearing()]);
  })).toBe(pose);
});

test('a newly drawn outline receives the same readable framing', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page);
  await page.evaluate(() => window.__app.map!.jumpTo({ center: [100.57088, 13.73727], zoom: 18, pitch: 0, bearing: 0 }));
  await page.getByRole('button', { name: 'Draw plot', exact: true }).click();
  const box = (await page.getByTestId('map').boundingBox())!;
  const points = await page.evaluate(plot => plot.map(p => window.__app.map!.project(p)), EXAMPLE_PLOT);
  for (const p of [...points, points[0]]) {
    await page.mouse.click(box.x + p.x, box.y + p.y);
    await page.waitForTimeout(120);
  }
  const result = await matchesResult(page);
  await framed(page, result.plotLocal.map(p => makeFrame(result.origin).toLngLat(p)));
});
