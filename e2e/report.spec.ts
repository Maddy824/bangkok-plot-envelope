import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

// The in-app example plot (EXAMPLE_PLOT in src/ui/format.ts): ~2,450 m² on Soi Phrom Chit, zone ย.10-4.
const PLOT: [number, number][] = [
  [100.5706, 13.737068],
  [100.5711, 13.737034],
  [100.57114, 13.7373],
  [100.57106, 13.73747],
  [100.57072, 13.7375],
  [100.57064, 13.73733],
];

const n0 = (v: number) => Math.round(v).toLocaleString('en-US');

async function openWithPlot(page: Page) {
  await page.goto('/');
  await page.waitForFunction(() => document.body.dataset.mapReady === '1', null, { timeout: 60_000 });
  await page.waitForFunction(() => !!document.body.dataset.siteData, null, { timeout: 30_000 });
  const v = Number(await page.evaluate(() => document.body.dataset.envelopeVersion ?? 0));
  await page.evaluate((p) => window.__app.setPlot(p), PLOT);
  await page.waitForFunction((n) => Number(document.body.dataset.envelopeVersion ?? 0) > n && window.__app.isSettled(), v, { timeout: 30_000 });
}

test('share study: one A4 study sheet, numbers match the result', async ({ page }) => {
  const problems: string[] = [];
  page.on('console', (m) => {
    const t = m.text();
    if ((m.type() === 'error' && !/Failed to load resource/.test(t)) || (m.type() === 'warning' && /React|Warning: /.test(t))) problems.push(t);
  });
  page.on('pageerror', (e) => problems.push(String(e)));
  await page.setViewportSize({ width: 1440, height: 900 });
  await openWithPlot(page);
  const result = (await page.evaluate(() => window.__app.getResult()))!;
  expect(result.ok).toBe(true);
  // Let the automatic plot framing finish before touching or reading the camera.
  await page.waitForFunction(() => {
    const m = window.__app.map!, w = window as unknown as { __pose?: string; __since?: number };
    const pose = JSON.stringify([m.getCenter(), m.getZoom(), m.getPitch(), m.getBearing()]);
    if (m.isMoving() || pose !== w.__pose) { w.__pose = pose; w.__since = performance.now(); return false; }
    return performance.now() - w.__since! > 700;
  });
  const camera = await page.evaluate(() => {
    const m = window.__app.map!;
    return { zoom: m.getZoom(), pitch: m.getPitch(), bearing: m.getBearing() };
  });

  await page.getByTestId('share-study').click();
  const sheet = page.getByTestId('report-sheet');
  await expect(sheet).toBeVisible();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect.poll(() => page.locator('#root').evaluate(el => (el as HTMLElement).inert)).toBe(true);
  await page.keyboard.press('Shift+Tab');
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('.rp-root'))).toBe(true);


  // The map image arrives without blocking: a spinner first, then a real picture (not a blank canvas).
  const img = page.getByTestId('report-map-3d');
  await expect(img).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('report-map-plan')).toBeVisible();
  const colours = await img.evaluate(async (el: HTMLImageElement) => {
    await el.decode();
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 32;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(el, 0, 0, 64, 32);
    const d = ctx.getImageData(0, 0, 64, 32).data;
    const set = new Set<number>();
    for (let i = 0; i < d.length; i += 4) set.add((d[i] >> 3) * 1024 + (d[i + 1] >> 3) * 32 + (d[i + 2] >> 3));
    return set.size;
  });
  expect(colours).toBeGreaterThan(40);
  // The camera is put back after the capture.
  const after = await page.evaluate(() => {
    const m = window.__app.map!;
    return { zoom: m.getZoom(), pitch: m.getPitch(), bearing: m.getBearing() };
  });
  expect(after.zoom).toBeCloseTo(camera.zoom, 3);
  expect(after.pitch).toBeCloseTo(camera.pitch, 3);

  // Header: zone, plot area, live link with the hash state.
  const header = page.getByTestId('report-header');
  await expect(header).toContainText('ย.10');
  await expect(page.getByTestId('report-area')).toContainText(`${n0(result.totals!.plotAreaM2)} m²`);
  await expect(header).toContainText('Condominium');
  const href = await page.getByTestId('report-link').getAttribute('href');
  expect(href).toBe(page.url());
  expect(href).toContain('#p=');

  // Rules that apply: one row each.
  const applying = result.rules.filter((r) => r.applies || !r.enabled);
  await expect(page.getByTestId('report-rule')).toHaveCount(applying.length);

  // Volume: both regimes.
  const vol = page.getByTestId('report-volume');
  await expect(vol).toContainText(`${n0(result.envelopes!.lowrise.volumeM3)} m³`);
  await expect(vol).toContainText(`${n0(result.envelopes!.highrise.volumeM3)} m³`);
  await expect(vol).toContainText(n0(result.totals!.gfaCapM2));

  // Passing alternatives are side by side, failed tower is in a separate counterfactual section.
  await expect(page.getByTestId('report-conditional-tower')).toContainText('What a 10 m road would allow');
  await expect(page.getByTestId('report-conditional-tower')).toContainText('Recomputed with Soi Phrom Chit at 10 m ROW');
  await expect(page.getByTestId('report-scheme-C')).toBeVisible();
  await expect(page.getByTestId('report-rules')).toContainText('Gold volume unchanged');
  await expect(page.getByTestId('report-rules')).toContainText('Parking geometry (not checked)');
  await expect(page.getByTestId('report-rules')).toContainText('fire stairs (not checked)');
  await expect(page.getByTestId('report-rules').locator('a[href="https://download.asa.or.th/03media/04law/cpa/mr56-bma.pdf"]').first()).toBeVisible();
  // Numbers from the result; floor schedules add up to the GFA.
  for (const d of result.designs) {
    const s = page.getByTestId(`report-scheme-${d.id}`);
    await expect(s.getByTestId('report-gfa')).toHaveText(n0(Math.round(d.gfaM2)));
    await expect(s).toContainText('all floor area counted in FAR');
    await expect(s).toContainText('FAR ' + d.far.toFixed(2));
    // The printed height caption follows the same millimetre comparison as the checklist.
    const margin = d.heights!.heightPlaneMarginM;
    if (Number.isFinite(margin)) {
      const note = margin < -0.001 ? 'over it' : margin < 0.05 ? 'at the plane' : 'under it';
      await expect(s).toContainText(note);
    }
    await expect(page.getByTestId(`report-floors-total-${d.id}`)).toHaveText(n0(Math.round(d.gfaM2)));
    await expect(s.getByTestId('report-units')).toContainText(n0(d.units));
    await expect(s.getByTestId('report-parking')).toContainText(`${n0(d.parkingProvided)} spaces`);
    const pass = d.checks.filter((c) => c.status === 'pass').length;
    const warn = d.checks.filter((c) => c.status === 'warn').length;
    const fail = d.checks.filter((c) => c.status === 'fail').length;
    const checks = page.getByTestId(`report-checks-${d.id}`);
    await expect(checks).toContainText(`${pass} Passes`);
    await expect(checks).toContainText(`${warn} Needs a check`);
    await expect(checks).toContainText(`${fail} Fails`);
    for (const c of d.checks.filter((x) => x.status === 'fail')) await expect(checks).toContainText(c.label);
  }

  // Every assumption is listed.
  await expect(page.getByTestId('report-assumption')).toHaveCount((result.assumptions?.length ?? 0) + 3);
  await expect(sheet.getByTestId('report-assumption').filter({ hasText: 'Neighbour building heights' })).toBeVisible();
  await expect(sheet).toContainText('Concept-stage feasibility, not legal advice');

  // Grouped schedules include every floor; displayed area rows sum to the rounded GFA.
  for (const d of result.designs) {
    const rows = page.getByTestId(`report-floors-${d.id}`).locator('tbody tr');
    const areas = await rows.locator('td:last-child').allTextContents();
    const headline = await page.getByTestId(`report-scheme-${d.id}`).getByTestId('report-gfa').textContent();
    expect(areas.reduce((sum, v) => sum + Number(v.replace(/,/g, '')), 0)).toBe(Number(headline!.replace(/,/g, '')));
  }
  await expect(page.getByTestId('report-status')).toHaveText('A4, 1 page');

  // Preview screenshot: a viewport tall enough to show the sheet whole.
  await page.evaluate(() => document.fonts.ready);
  const h = await sheet.evaluate((el) => el.scrollHeight);
  await page.setViewportSize({ width: 1000, height: h + 140 });
  await page.waitForTimeout(300);
  await sheet.screenshot({ path: 'docs/screens/report-preview.png' });
  await page.setViewportSize({ width: 1440, height: 900 });

  // Print: exactly one A4 page, not the surrounding application.
  await page.pdf({ path: 'docs/screens/report-a4.pdf', format: 'A4', printBackground: true, preferCSSPageSize: true });
  const pdf = readFileSync('docs/screens/report-a4.pdf').toString('latin1');
  const pages = (pdf.match(/\/Type\s*\/Page(?![a-zA-Z])/g) ?? []).length;
  expect(pages).toBe(1);

  // Escape returns to the study.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('report')).toHaveCount(0);
  await expect(page.getByTestId('share-study')).toBeFocused();
  await expect.poll(() => page.locator('#root').evaluate(el => (el as HTMLElement).inert)).toBe(false);

  expect(problems, problems.join('\n')).toEqual([]);
});

test('third review: R17 off is shown as not checked on the scheme and report', async ({ page }) => {
  await openWithPlot(page);
  await page.getByTestId('rule-toggle-R17').click();
  await page.waitForFunction(() => window.__app.isSettled() && window.__app.getResult()?.rules.find(r => r.id === 'R17')?.enabled === false);
  await page.getByTestId('design-tab-B').click();
  await expect(page.getByTestId('scheme-B')).toContainText('height plane not checked');
  await page.getByTestId('share-study').click();
  for (const id of ['A', 'B']) {
    const scheme = page.getByTestId('report-scheme-' + id);
    await expect(scheme).toContainText('height plane not checked');
    await expect(scheme).not.toContainText('tested against the height plane');
  }
});

test('fourth review: zero or one fitting option stays clear in the study, report and shared link', async ({ page }) => {
  const cases: { plot: [number,number][]; count: number }[] = [
    {plot:[[100.575326,13.727798],[100.575184,13.727864],[100.575013,13.727857],[100.575179,13.727703]],count:0},
    {plot:[[100.5706,13.737068],[100.5707844728551,13.737055455845853],[100.57079858798123,13.7372538251448],[100.57061411512613,13.737266369298947]],count:1},
  ];
  await openWithPlot(page);
  for (const {plot,count} of cases) {
    // Restore a formerly selected C from a link, even when C no longer fits.
    await page.goto('/?review='+count+'#p='+plot.map(p=>p.join(',')).join(';')+'&t=condo&d=C');
    await page.waitForFunction(() => window.__app?.isSettled() && window.__app.getResult()?.ok);
    const expected = count ? 'One option with no failed checks' : 'Nothing usable fits';
    await expect(page.getByTestId('design-options')).toContainText(expected);
    await expect(page.getByTestId('design-options').locator('[data-testid^="scheme-"]')).toHaveCount(count);
    await expect(page.getByTestId('design-tab-C')).toHaveCount(0);
    if (!count) {
      await expect(page.getByTestId('rejected-concepts')).toContainText('no residential floor fits');
      await expect(page.getByTestId('scheme-map-label')).toHaveCount(0);
    } else {
      await expect(page.getByTestId('design-tab-A')).toHaveAttribute('aria-pressed','true');
    }
    // The Assumptions panel must describe B's failed podium fit, not suggest
    // enlarging tower plates that were never generated.
    await page.getByTestId('part-assumptions').click();
    const daylight = page.locator('[data-testid="assumption-item"][data-id="daylight-depth"]').getByTestId('assumption-if-wrong');
    await expect(daylight).toContainText(/Scheme B.*no podium fits under R23/i);
    await expect(daylight).not.toContainText('tower plates');
    await page.getByTestId('share-study').click();
    await expect(page.getByTestId('report-fitting-options')).toContainText(expected);
    await expect(page.getByTestId('report-scheme-A')).toHaveCount(count);
    await expect(page.getByTestId('report-rejected-concepts')).toBeVisible();
    const href = await page.getByTestId('report-link').getAttribute('href');
    expect(href).toBeTruthy();
    await page.goto(href!);
    await page.reload();
    await page.waitForFunction(() => window.__app?.isSettled() && window.__app.getResult()?.ok);
    expect(await page.evaluate(()=>window.__app.getResult()!.designs.filter(d=>d.feasible).length)).toBe(count);
    await expect(page.getByTestId('design-options')).toContainText(expected);
  }
});

test('rule toggles: both FAR caps off disclose the remaining modelling limit', async ({ page }) => {
  await openWithPlot(page);
  for (const id of ['R3','R26']) {
    await page.getByTestId('rule-toggle-'+id).click();
    await page.waitForFunction(id => window.__app.isSettled() && window.__app.getResult()?.rules.find(r=>r.id===id)?.enabled===false,id);
    await expect(page.locator('#rule-'+id)).toContainText(/not checked/i);
  }
  await expect(page.locator('#rules')).toContainText(/R3 and R26 are off.*modelling search limit, not a legal cap/i);
  await page.getByTestId('share-study').click();
  await expect(page.getByTestId('report-volume')).toContainText(/R3 and R26 are off.*modelling search limit, not a legal cap/i);
  for (const id of ['R3','R26']) {
    await expect(page.getByTestId('report-rule').filter({hasText:new RegExp('^'+id+' ·')})).toContainText(/not checked/i);
  }
});
