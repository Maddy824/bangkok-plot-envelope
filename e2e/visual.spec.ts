import { expect, test, type Page } from '@playwright/test';

async function openExample(page: Page, profile: 'fast' | 'software' = 'fast') {
  await page.addInitScript(profile => { window.__detailProfile = profile; }, profile);
  await page.goto('/');
  await page.waitForFunction(() => document.body.dataset.mapReady === '1' && document.body.dataset.siteData === '1');
  await page.getByTestId('cta-example').click();
  await expect(page.getByTestId('result-status')).toContainText('Study updated');
  await page.waitForFunction(() => Number(document.body.dataset.envelopeVersion ?? 0) > 0 && window.__app.isSettled());
  await page.waitForFunction(() => {
    const map = window.__app.map!, state = window as unknown as { __pose?: string; __since?: number };
    const pose = JSON.stringify([map.getCenter(), map.getZoom(), map.getPitch(), map.getBearing()]);
    if (map.isMoving() || pose !== state.__pose) { state.__pose = pose; state.__since = performance.now(); return false; }
    return performance.now() - state.__since! > 700;
  });
}

// Read the actual submitted deck layer set (same overlay inspection as the sun specs).
const layerIds = (page: Page) => page.evaluate(() => {
  const map = window.__app.map as unknown as { _controls: { _deck?: { props: { layers: { id: string }[] } } }[] };
  return map._controls.find(c => c._deck)?._deck?.props.layers.map(l => l.id) ?? [];
});

test('known fast view defaults to detail, keyboard restores plain massing without changing any result', async ({ page }, info) => {
  await openExample(page);
  const toggle = page.getByTestId('detailed-look');
  const before = await page.evaluate(() => window.__app.getResult());
  await expect(toggle).toBeChecked();
  await expect.poll(() => layerIds(page)).toContain('scheme-detail-solids');
  await expect.poll(() => layerIds(page)).toContain('scheme-detail-lines');
  await expect(page.getByTestId('map-illustrative-note')).toContainText('illustrative, not part of the study');
  await page.screenshot({ path: info.outputPath('detail-desktop.png') });

  await toggle.focus();
  await page.keyboard.press('Space');
  await expect(toggle).not.toBeChecked();
  await expect(page.getByTestId('map-illustrative-note')).toContainText('Plain massing');
  await expect.poll(() => layerIds(page)).toContain('massing');
  await expect.poll(() => layerIds(page)).not.toContain('scheme-detail-solids');
  await expect.poll(() => layerIds(page)).not.toContain('scheme-ground');
  expect(await page.evaluate(() => window.__app.getResult())).toEqual(before);
  await page.screenshot({ path: info.outputPath('plain-desktop.png') });

  await page.keyboard.press('Space');
  await expect(toggle).toBeChecked();
  await expect.poll(() => layerIds(page)).toContain('scheme-detail-solids');
  await page.getByTestId('part-schemes').click();
  await page.getByTestId('design-tab-B').click();
  await expect(page.getByTestId('scheme-map-label')).toContainText('Scheme B');
  await expect.poll(() => layerIds(page)).toContain('scheme-detail-solids');
  expect(await page.evaluate(() => window.__app.getResult())).toEqual(before);
  await page.screenshot({ path: info.outputPath('detail-scheme-b.png') });
});

test('phone toggle remains reachable without taking space from map or study', async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openExample(page);
  const toggle = page.getByTestId('detailed-look');
  await toggle.focus(); // native keyboard focus scrolls the tools row into view
  await expect(toggle).toBeInViewport();
  await expect(toggle).toBeChecked();
  for (const checked of [false, true]) {
    await page.keyboard.press('Space');
    await expect(toggle).toBeChecked({ checked });
    await expect.poll(async () => (await page.getByTestId('map').boundingBox())!.height).toBeGreaterThanOrEqual(260);
    await expect.poll(async () => (await page.getByTestId('study-scroll').boundingBox())!.height).toBeGreaterThanOrEqual(260);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect((await page.getByTestId('map-caption').boundingBox())!.height).toBeLessThanOrEqual(45);
  }
  await page.screenshot({ path: info.outputPath('detail-phone.png') });
});

test('sun and report preserve the study figures while showing illustrative detail', async ({ page }, info) => {
  await openExample(page);
  const before = await page.evaluate(() => window.__app.getResult());
  await page.getByTestId('sun-toggle').click();
  await page.getByTestId('sun-date-dec').click();
  await page.getByTestId('sun-time').fill('09:00');
  await page.waitForFunction(() => {
    const sun = (window.__app as unknown as { sun: { getSummary(): { current: boolean; time: string } } }).sun.getSummary();
    return sun.current && sun.time === '09:00';
  });
  await expect.poll(() => layerIds(page)).toContain('shadow-scheme');
  await expect.poll(() => layerIds(page)).toContain('scheme-detail-solids');
  const alignment = await page.evaluate(() => {
    const s = (window.__app as unknown as { sun: { getSummary(): { sun: { azimuthDeg: number; altitudeDeg: number } } } }).sun.getSummary().sun;
    const light = window.__app.map!.getLight();
    return { actual: light.position, expected: [1, s.azimuthDeg, 90-s.altitudeDeg] };
  });
  expect(alignment.actual as number[]).toEqual(alignment.expected.map(x => expect.closeTo(x, 5)));
  await page.screenshot({ path: info.outputPath('detail-sun.png') });
  await page.getByTestId('share-study').click();
  await expect(page.getByTestId('report-illustrative-note')).toContainText('illustrative, not part of the study');
  await expect(page.getByTestId('report-map-3d')).toBeVisible({ timeout: 30_000 });
  expect(await page.evaluate(() => window.__app.getResult())).toEqual(before);
  await page.screenshot({ path: info.outputPath('detail-report.png') });
});

test('adaptive quality drops detail before further navigation, retaining the massing and numbers', async ({ page }) => {
  await openExample(page);
  await expect.poll(() => layerIds(page)).toContain('scheme-detail-solids');
  const before = await page.evaluate(() => window.__app.getResult());
  await page.evaluate(async () => {
    const map = window.__app.map!;
    const slow = () => { const until = performance.now() + 45; while (performance.now() < until) { /* exercise the existing quality detector */ } };
    map.on('render', slow);
    try {
      await new Promise<void>(resolve => {
        map.once('moveend', () => resolve());
        map.easeTo({ bearing: map.getBearing() + 160, duration: 5000, easing: t => t, essential: true });
      });
    } finally { map.off('render', slow); }
  });
  await expect(page.getByTestId('map-quality')).toContainText('Reduced map detail');
  await expect(page.getByTestId('detailed-look')).not.toBeChecked();
  await expect(page.getByTestId('map-illustrative-note')).toContainText('Plain massing');
  await expect.poll(() => layerIds(page)).toContain('massing');
  await expect.poll(() => layerIds(page)).not.toContain('scheme-detail-solids');
  await expect.poll(() => layerIds(page)).not.toContain('scheme-detail-lines');
  expect(await page.evaluate(() => window.__app.getResult())).toEqual(before);
});

test('software profile starts plain and stays plain through the first orbit; manual detail still works', async ({ page }) => {
  await page.addInitScript(() => {
    const mark = performance.mark.bind(performance);
    performance.mark = (name, options) => {
      if (name === 'envelope-rendered-1') {
        const map = window.__app.map as unknown as { _controls: { _deck?: { props: { layers: { id: string }[] } } }[] };
        (window as unknown as { firstEnvelopeLayers: string[] }).firstEnvelopeLayers =
          map._controls.find(c => c._deck)?._deck?.props.layers.map(l => l.id) ?? [];
      }
      return mark(name, options);
    };
  });
  await openExample(page, 'software');
  const toggle = page.getByTestId('detailed-look');
  const note = page.getByTestId('map-illustrative-note');
  await expect(toggle).not.toBeChecked();
  await expect(note).toContainText('Plain massing');
  await expect.poll(() => layerIds(page)).toContain('massing');
  expect((await layerIds(page)).filter(id => id.startsWith('scheme-'))).toEqual([]);
  const first = await page.evaluate(() => (window as unknown as { firstEnvelopeLayers: string[] }).firstEnvelopeLayers);
  expect(first).toContain('massing');
  expect(first.filter(id => id.startsWith('scheme-'))).toEqual([]);
  const during = await page.evaluate(async () => {
    const map = window.__app.map!;
    const seen = new Set<string>();
    const record = () => {
      const controls = (map as unknown as { _controls: { _deck?: { props: { layers: { id: string }[] } } }[] })._controls;
      for (const layer of controls.find(c => c._deck)?._deck?.props.layers ?? []) seen.add(layer.id);
    };
    map.on('render', record);
    await new Promise<void>(resolve => {
      map.once('moveend', () => resolve());
      map.easeTo({ bearing: map.getBearing() + 90, duration: 900, essential: true });
    });
    map.off('render', record);
    return [...seen];
  });
  expect(during).toContain('massing');
  expect(during.filter(id => id.startsWith('scheme-'))).toEqual([]);
  await expect(toggle).not.toBeChecked();
  await toggle.check();
  await expect(toggle).toBeChecked();
  await expect(note).toContainText('illustrative, not part of the study');
  await expect.poll(() => layerIds(page)).toContain('scheme-detail-solids');
});
