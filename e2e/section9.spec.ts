import { expect, test, type Page } from '@playwright/test';
import { EXAMPLE_PLOT, n0 } from '../src/ui/format';
import { makeFrame } from '../src/engine/geo';
import { multiArea } from '../src/engine/clip';
import { distToSegment } from '../src/engine/polygon';
import type { LngLat, XY } from '../src/engine/types';
import type { RoadFC } from '../src/data/load';

async function openApp(page: Page, hash = '') {
  await page.goto('/' + hash);
  await page.waitForFunction(() => document.body.dataset.mapReady === '1' && document.body.dataset.siteData === '1', null, { timeout: 60_000 });
}

async function settled(page: Page) {
  await page.waitForFunction(() => window.__app.isSettled() && !!window.__app.getResult(), null, { timeout: 40_000 });
}

async function setPlot(page: Page, plot: LngLat[]) {
  await page.evaluate(p => window.__app.setPlot(p), plot);
  await settled(page);
}

// A controlled neighbourhood isolates geometry from unrelated mapped lanes and water.
// The real data loader, site worker, geometry engine and map renderer still run.
const frame = makeFrame([100.5708, 13.7373]);
const ll = (pts: XY[]) => pts.map(p => frame.toLngLat(p));
const road = (id: string, width: number, pts: XY[]): RoadFC['features'][number] => ({
  type: 'Feature', properties: { id, name: id, cls: 'residential', width, wsrc: 'bma' },
  geometry: { type: 'LineString', coordinates: ll(pts) },
});
const south = road('South', 12, [[-100, -6], [150, -6]]);

async function geometrySite(page: Page, roads = [south]) {
  await page.route('**/data/roads.geojson', r => r.fulfill({ json: { type: 'FeatureCollection', features: roads } }));
  await page.route('**/data/zones.geojson', r => r.fulfill({ json: {
    type: 'FeatureCollection', features: [{
      type: 'Feature', properties: { code: 'ย.10-4', zone: 'ย.10', colour: '#774533' },
      geometry: { type: 'Polygon', coordinates: [ll([[-200,-200],[200,-200],[200,200],[-200,200],[-200,-200]])] },
    }],
  } }));
  await page.route('**/data/waterways.geojson', r => r.fulfill({ json: { type: 'FeatureCollection', features: [] } }));
  await openApp(page);
}

const highCard = (page: Page) => page.locator('#volume').getByRole('button', { name: /^High-rise \/ extra-large (Modelled|After)/ });

// Verify both the actual high-rise footprint and the volume card rendered from it.
async function highEnvelope(page: Page) {
  const result = await page.evaluate(() => window.__app.getResult()!);
  expect(result.ok).toBe(true);
  const env = result.envelopes!.highrise;
  expect(env.empty).toBe(false);
  const base = env.tiers[0].polygons;
  const area = multiArea(base);
  expect(area).toBeGreaterThan(0);
  expect(area).toBeLessThan(result.totals!.plotAreaM2);
  await expect(page.getByTestId('plot-area')).toContainText(n0(result.totals!.plotAreaM2));
  const card = highCard(page);
  await expect(card).toContainText(n0(env.volumeM3) + ' m³');
  await expect(card).toContainText(n0(area) + ' m²');
  await card.click();
  await expect(card).toHaveAttribute('aria-pressed', 'true');
  await page.waitForFunction(() => Number(document.body.dataset.envelopeVersion ?? 0) > 0);
  // The rendered setback lines contain all components, not just the first polygon.
  await expect.poll(() => page.evaluate(() => {
    const map = window.__app.map as unknown as { _controls: { _deck?: { props: { layers: { id: string; props: { data: unknown[] } }[] } } }[] };
    return map._controls.find(c => c._deck)?._deck?.props.layers.find(l => l.id === 'setback-lines')?.props.data.length ?? 0;
  })).toBe(env.tiers.reduce((n, t) => n + t.polygons.reduce((m, p) => m + p.length, 0), 0));
  // With these roads the high-rise minimum is 6 m from every boundary.
  for (const poly of base) for (const ring of poly) for (const p of ring)
    for (let i = 0; i < result.plotLocal.length; i++)
      expect(distToSegment(p, result.plotLocal[i], result.plotLocal[(i + 1) % result.plotLocal.length])).toBeGreaterThanOrEqual(5.999);
  return { result, base };
}

for (const [name, points, components] of [
  ['L', [[0,0],[60,0],[60,20],[22,20],[22,60],[0,60]], 1],
  ['U with a thin connecting bar', [[0,0],[60,0],[60,50],[40,50],[40,9],[20,9],[20,50],[0,50]], 2],
  ['flag with a 4 m access strip', [[0,0],[4,0],[4,30],[30,30],[30,60],[-20,60],[-20,30],[0,30]], 1],
  ['acute spike', [[0,0],[60,0],[60,35],[31,35],[30,85],[29,35],[0,35]], 1],
] as [string, XY[], number][]) {
  test(`${name}: usable envelope is drawn and the displayed footprint respects setbacks`, async ({ page }) => {
    await geometrySite(page);
    await setPlot(page, ll(points));
    const { result, base } = await highEnvelope(page);
    expect(base).toHaveLength(components);
    // The flag's narrow neck and the spike's sharp tip must not survive the inset.
    if (name.startsWith('flag') || name === 'acute spike') {
      const local = makeFrame(result.origin);
      const limit = local.toLocal(frame.toLngLat([0, name.startsWith('flag') ? 30 : 35]))[1];
      for (const p of base.flat(2))
        if (name.startsWith('flag')) expect(p[1]).toBeGreaterThan(limit);
        else expect(p[1]).toBeLessThan(limit);
    }
  });
}

test('collinear frontage stretches keep their different road widths and setbacks', async ({ page }) => {
  await geometrySite(page, [
    road('Southwest', 12, [[-100,-6],[30,-6]]),
    road('Southeast', 8, [[30,-6],[150,-6]]),
  ]);
  await setPlot(page, ll([[0,0],[30,0],[60,0],[60,40],[0,40]]));
  await expect(page.getByTestId('result-status')).toContainText('Study updated');
  const result = await page.evaluate(() => window.__app.getResult()!);
  expect(result.plotLocal).toHaveLength(4); // redundant corner cleaned, both stretches retained
  const spans = result.edges.find(e => (e.frontageSpans?.length ?? 0) > 1)!.frontageSpans!;
  expect(spans.map(s => s.widthM).sort((a,b) => a-b)).toEqual([8,12]);
  await expect(page.getByRole('spinbutton', { name: 'Width of Southwest in metres' })).toHaveValue('12');
  await expect(page.getByRole('spinbutton', { name: 'Width of Southeast in metres' })).toHaveValue('8');
  const low = page.locator('#volume').getByRole('button', { name: /^Low-rise Modelled/ });
  await expect(low).toContainText(n0(result.envelopes!.lowrise.volumeM3) + ' m³');
  const rule = page.locator('#rule-R14');
  await expect(rule).toContainText('12 m road:');
  await expect(rule).toContainText('8 m road:');
  const tier = result.envelopes!.lowrise.tiers.at(-1)!;
  const points = tier.polygons.flat(2).map(p => frame.toLocal(makeFrame(result.origin).toLngLat(p)));
  // R14 leaves a 1.2 m inset on the 12 m road and no inset on the 8 m road.
  const west = Math.min(...points.filter(p => p[0] < 25).map(p => p[1]));
  const east = Math.min(...points.filter(p => p[0] > 35).map(p => p[1]));
  expect(west - east).toBeCloseTo(1.2, 1);
  await expect(low).toContainText(n0(multiArea(tier.polygons)) + ' m²');
});

test('tiny plot is refused; a legal-area sliver has no buildable envelope or scheme', async ({ page }) => {
  await geometrySite(page);
  await setPlot(page, ll([[0,0],[5,0],[5,5],[0,5]]));
  await expect(page.getByTestId('issues')).toContainText('below the 100 m² minimum');
  await expect(page.locator('#schemes')).toContainText('No scheme fits yet');
  await expect(page.getByTestId('share-study')).toBeDisabled();

  await setPlot(page, ll([[0,0],[3,0],[3,60],[0,60]]));
  await expect(page.getByTestId('plot-area')).toContainText('180');
  // The 3 m width cannot accommodate even two 2 m side setbacks.
  await expect(page.locator('#volume').getByRole('button', { name: /^Low-rise After/ })).toContainText('nothing of the plot is left to build on');
  await expect(highCard(page)).toContainText('nothing of the plot is left to build on');
  await expect(page.getByTestId('design-options')).toContainText('No fitting design');
  await expect(page.getByTestId('rejected-concepts')).toContainText('nothing of the plot is left to build on');
  await expect(page.getByTestId('scheme-map-label')).toHaveCount(0);
  await expect(page.getByTestId('floor-table')).toHaveCount(0);
});

test('corner lot: both roads are editable and the R18 check is shown', async ({ page }) => {
  await geometrySite(page, [south, road('West', 10, [[-5,-6],[-5,150]])]);
  await setPlot(page, ll([[0,0],[60,0],[60,60],[0,60]]));
  const southRow = page.getByTestId('road-row').filter({ hasText: 'South' });
  const westRow = page.getByTestId('road-row').filter({ hasText: 'West' });
  for (const row of [southRow, westRow]) await expect(row).toContainText('Plot fronts this road');
  for (const [row, value] of [[southRow, '13'], [westRow, '11']] as const) {
    await row.getByRole('spinbutton').fill(value);
    await row.getByRole('spinbutton').blur();
    await expect(row).toHaveAttribute('data-width-source', 'user');
  }
  await settled(page);
  await expect(page.getByTestId('check-row').filter({ hasText: '(R18)' })).toContainText(/Passes|Needs a check/);
  await expect(page.getByTestId('scheme-map-label')).toContainText('R18');
  await expect(southRow.getByRole('spinbutton')).toHaveValue('13');
  await expect(westRow.getByRole('spinbutton')).toHaveValue('11');
  await expect(page.getByTestId('issues')).toContainText('overlaps the right-of-way');
  // Excessive edits do not quietly replace either valid surveyed width.
  await southRow.getByRole('spinbutton').fill('500');
  await southRow.getByRole('spinbutton').blur();
  await expect(southRow.getByTestId('width-error')).toContainText('between 2 and 80 m');
  await expect(southRow.getByRole('spinbutton')).toHaveValue('13');
  await expect(southRow).toHaveAttribute('data-width-source', 'user');
});

test('external tile/data hosts unavailable: plain ground and a full study from shipped data', async ({ page }) => {
  let blocked = 0;
  await page.route('**/*', route => {
    if (new URL(route.request().url()).hostname === '127.0.0.1') return route.continue();
    blocked++;
    return route.abort('failed');
  });
  await openApp(page);
  expect(blocked).toBeGreaterThan(0);
  await expect(page.getByTestId('basemap-notice')).toContainText('Street map tiles did not load');
  await expect(page.getByTestId('cta-draw')).toBeEnabled();
  await page.getByTestId('cta-example').click();
  await settled(page);
  await expect(page.getByTestId('zone-chip')).toContainText('ย.10-4');
  await expect(page.getByTestId('road-row').first()).toContainText('Soi Phrom Chit');
  await expect(page.getByTestId('gfa-total')).toContainText(/\d.*m²/);
  await expect(page.getByTestId('scheme-map-label')).toContainText('Scheme A');
  await page.waitForFunction(() => Number(document.body.dataset.envelopeVersion ?? 0) > 0);
  expect(await page.evaluate(() => ({
    background: window.__app.map!.getLayer('bg')?.type,
    roads: !!window.__app.map!.getLayer('frontage-roads'),
    context: !!window.__app.map!.getLayer('ctx-buildings'),
  }))).toEqual({ background: 'background', roads: true, context: true });
});

test('shared link reload and same-document back/forward restore the complete study', async ({ page }) => {
  await openApp(page);
  await page.getByTestId('cta-example').click();
  await settled(page);
  const width = page.getByRole('spinbutton', { name: 'Width of Soi Phrom Chit in metres' });
  await width.fill('9.8');
  await width.blur();
  await page.getByTestId('rule-toggle-R13').click();
  await settled(page);
  const shared = page.url();
  const area = await page.getByTestId('plot-area').innerText();
  const total = await page.getByTestId('gfa-total').innerText();
  const restored = async () => {
    await settled(page);
    await expect(page.getByTestId('plot-area')).toHaveText(area);
    await expect(width).toHaveValue('9.8');
    await expect(page.getByTestId('rule-toggle-R13')).not.toBeChecked();
    await expect(page.getByTestId('gfa-total')).toHaveText(total);
  };
  await page.reload();
  await restored();
  // A second shared URL navigates only the hash (no full-page boot).
  const secondPlot = EXAMPLE_PLOT.map(([x,y], i) => [x + (i === 2 ? 0.00005 : 0), y] as LngLat);
  await page.goto('/#p=' + secondPlot.map(p => p.join(',')).join(';') + '&t=office');
  await expect(page.getByTestId('building-type').getByRole('button', { name: 'Office' })).toHaveAttribute('aria-pressed', 'true');
  await settled(page);
  await expect(width).toHaveValue('9.5');
  await expect(page.getByTestId('rule-toggle-R13')).toBeChecked();
  await expect(page.getByTestId('plot-area')).not.toHaveText(area);
  await page.goBack();
  await expect(page).toHaveURL(shared);
  await restored();
  await page.goForward();
  await expect(page.getByTestId('building-type').getByRole('button', { name: 'Office' })).toHaveAttribute('aria-pressed', 'true');
  await settled(page);
  await expect(width).toHaveValue('9.5');
  await expect(page.getByTestId('rule-toggle-R13')).toBeChecked();
  await expect(page.getByTestId('plot-area')).not.toHaveText(area);
});

test('1280 × 800 at 4× CPU throttle: study and map remain usable', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  try {
    await openApp(page);
    await page.getByTestId('cta-example').click();
    await settled(page);
    await expect(page.getByTestId('scheme-map-label')).toContainText('Scheme A');
    await page.getByTestId('part-schemes').click();
    await page.getByTestId('design-tab-C').click();
    await expect(page.getByTestId('scheme-map-label')).toContainText('Scheme C');
    await expect(page.getByTestId('gfa-total')).toBeVisible();
    await page.getByTestId('gfa-total').scrollIntoViewIfNeeded();
    await expect(page.getByTestId('gfa-total')).toBeInViewport();
    const map = page.locator('.maplibregl-canvas');
    const box = (await map.boundingBox())!;
    expect(box.width).toBeGreaterThan(500);
    expect(box.height).toBeGreaterThan(500);
    await page.waitForFunction(() => !window.__app.map!.isMoving());
    const zoom = await page.evaluate(() => window.__app.map!.getZoom());
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, -180);
    await expect.poll(() => page.evaluate(() => window.__app.map!.getZoom())).toBeGreaterThan(zoom);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally {
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    await cdp.detach();
  }
});

test('high-rise thresholds: low-rise checklist and high-rise regime explain the exact limits', async ({ page }) => {
  await openApp(page);
  await page.getByTestId('cta-example').click();
  await settled(page);
  const check = (id: string) => page.getByTestId('check-row').filter({ hasText: '(' + id + ')' });
  await expect(check('R19')).toContainText('< 23.00 m');
  await expect(check('R19')).toHaveAttribute('data-status', 'pass');
  await expect(check('R20')).toContainText('< 10,000 m²');
  await expect(check('R20')).toHaveAttribute('data-status', 'pass');
  await expect(check('R20')).toContainText(await page.getByTestId('gfa-total').innerText());
  await page.getByTestId('design-tab-B').click();
  await expect(check('R19')).toContainText('≥23 m roof deck or ≥10,000 m² gross GFA');
  await expect(check('R19')).toHaveAttribute('data-status', 'pass');
  await expect(page.getByTestId('scheme-map-label')).toContainText('Scheme B');
});

test('rule citations and confidence are visible, and the named assumption changes with its toggle', async ({ page }) => {
  await openApp(page);
  await page.getByTestId('cta-example').click();
  await settled(page);
  const rule = page.locator('#rule-R13');
  await expect(rule).toContainText(/read in the source|our reading of the clause|assumption, confirm with the district/);
  await expect(rule.locator('a').first()).toHaveAttribute('href', /^https:\/\//);
  await expect(rule).toContainText('ข้อ');
  await page.getByTestId('part-assumptions').click();
  const item = page.locator('[data-testid="assumption-item"][data-id="parking-in-gfa"]');
  await expect(item).toContainText('Parking floors count in GFA');
  await item.getByTestId('assumption-rule-link').filter({ hasText: 'R13' }).first().click();
  await page.getByTestId('rule-toggle-R13').click();
  await settled(page);
  await expect(rule).toContainText('switched off');
  await expect(page.getByTestId('scheme-A')).toContainText('parking excluded from FAR');
  await expect(item).toContainText('Parking floors are included in GFA but excluded from FAR');
});

test('an interior lot without frontage cannot produce a volume or design', async ({ page }) => {
  await geometrySite(page);
  await setPlot(page, ll([[0,30],[40,30],[40,60],[0,60]]));
  await expect(page.getByTestId('issues')).toContainText('No plot edge faces a public road');
  await expect(page.getByTestId('issues')).toContainText('Redraw the plot');
  await expect(page.locator('#volume')).toContainText('The volume appears once the problems');
  await expect(page.locator('#schemes')).toContainText('No scheme fits yet');
  await expect(page.getByTestId('share-study')).toBeDisabled();
});

test('dragging a corner across the opposite edge keeps the previous valid study', async ({ page }) => {
  await geometrySite(page);
  const plot = ll([[0,0],[60,0],[60,60],[0,60]]);
  await setPlot(page, plot);
  const area = await page.getByTestId('plot-area').innerText();
  const gfa = await page.getByTestId('gfa-total').innerText();
  await page.evaluate(center => window.__app.map!.jumpTo({ center, zoom: 18, pitch: 0, bearing: 0 }), frame.toLngLat([30,30]));
  await page.getByRole('button', { name: 'Edit corners' }).click();
  const box = (await page.locator('.maplibregl-canvas').boundingBox())!;
  const [from, to] = await page.evaluate(([a,b]) => [window.__app.map!.project(a), window.__app.map!.project(b)], [plot[1], frame.toLngLat([-12,35])]);
  await page.mouse.move(box.x + from.x, box.y + from.y);
  await page.mouse.down();
  // A small move starts the drag while the pointer is still over the corner.
  await page.mouse.move(box.x + from.x + 2, box.y + from.y);
  await page.mouse.move(box.x + to.x, box.y + to.y);
  await page.mouse.move(box.x + to.x + 1, box.y + to.y);
  await page.mouse.up();
  await expect(page.getByTestId('issues')).toContainText('would cross itself');
  await settled(page);
  await expect(page.getByTestId('plot-area')).toHaveText(area);
  await expect(page.getByTestId('gfa-total')).toHaveText(gfa);
  await expect(page.getByTestId('scheme-map-label')).toContainText('Scheme A');
});

test('tile requests fail after the basemap style arrives: shipped layers and study still work', async ({ page }) => {
  let failedTiles = 0;
  await page.route('https://tiles.openfreemap.org/styles/liberty', route => route.fulfill({ json: {
    version: 8,
    sources: { test: { type: 'vector', tiles: ['https://tiles.openfreemap.org/test-tiles/{z}/{x}/{y}.pbf'] } },
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': '#eef1f0' } },
      { id: 'streets', type: 'line', source: 'test', 'source-layer': 'transportation', paint: { 'line-color': '#cccccc' } },
    ],
  } }));
  await page.context().route('https://tiles.openfreemap.org/test-tiles/**', route => {
    failedTiles++;
    return route.abort('failed');
  });
  await openApp(page);
  await expect.poll(() => failedTiles).toBeGreaterThan(0);
  await page.getByTestId('cta-example').click();
  await settled(page);
  await expect(page.getByTestId('result-status')).toContainText('Study updated');
  await expect(page.getByTestId('zone-chip')).toContainText('ย.10-4');
  await expect(page.getByTestId('gfa-total')).toContainText(/\d.*m²/);
  await page.waitForFunction(() => Number(document.body.dataset.envelopeVersion ?? 0) > 0);
  expect(await page.evaluate(() => !!window.__app.map!.getLayer('frontage-roads'))).toBe(true);
});
