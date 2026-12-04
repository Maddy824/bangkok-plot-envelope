import { expect, test } from '@playwright/test';

test('site bytes are transferred ahead of the first plot and not resent on calculation', async ({ page }) => {
  await page.addInitScript(() => {
    const Native = window.Worker;
    const posted: { kind: string; hasData: boolean; transferredBytes: number }[] = [];
    (window as any).siteMessages = posted;
    window.Worker = class extends Native {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        if (options?.name !== 'site') return;
        const post = this.postMessage.bind(this);
        this.postMessage = ((message: any, transfer: Transferable[] = []) => {
          posted.push({
            kind: message.payload.kind,
            hasData: !!message.payload.data,
            transferredBytes: transfer.reduce((n, b) => n + (b instanceof ArrayBuffer ? b.byteLength : 0), 0),
          });
          post(message, transfer);
        }) as Worker['postMessage'];
      }
    };
  });
  await page.goto('/');
  await page.waitForFunction(() => document.body.dataset.siteData === '1');
  const before = await page.evaluate(() => (window as any).siteMessages);
  expect(before).toEqual([{ kind: 'prepare', hasData: true, transferredBytes: expect.any(Number) }]);
  expect(before[0].transferredBytes).toBeGreaterThan(5_000_000);
  await page.getByTestId('cta-example').click();
  await expect(page.getByTestId('result-status')).toContainText('Study updated');
  const after = await page.evaluate(() => (window as any).siteMessages);
  expect(after.at(-1)).toEqual({ kind: 'study', hasData: false, transferredBytes: 0 });
});

test('sustained slow map movement reduces drawing work without changing study results', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => document.body.dataset.mapReady === '1' && document.body.dataset.siteData === '1');
  await page.getByTestId('cta-example').click();
  await expect(page.getByTestId('result-status')).toContainText('Study updated');
  await page.waitForFunction(() => Number(document.body.dataset.envelopeVersion ?? 0) > 0);
  // Let the automatic plot framing finish before touching or reading the camera.
  await page.waitForFunction(() => {
    const m = window.__app.map!, w = window as unknown as { __pose?: string; __since?: number };
    const pose = JSON.stringify([m.getCenter(), m.getZoom(), m.getPitch(), m.getBearing()]);
    if (m.isMoving() || pose !== w.__pose) { w.__pose = pose; w.__since = performance.now(); return false; }
    return performance.now() - w.__since! > 700;
  });
  const before = await page.evaluate(() => window.__app.getResult());
  // Inject a known minimum per-render cost independent of the host GPU.
  await page.evaluate(async () => {
    const map = window.__app.map!;
    const slow = () => {
      const end = performance.now() + 45;
      while (performance.now() < end) { /* deliberately simulate a slow frame */ }
    };
    map.on('render', slow);
    try {
      await new Promise<void>(resolve => {
        map.once('moveend', () => resolve());
        map.easeTo({ bearing: map.getBearing() + 180, duration: 5000, easing: t => t, essential: true });
      });
    } finally {
      map.off('render', slow);
    }
  });
  await expect(page.getByTestId('map-quality')).toContainText('Reduced map detail');
  const state = await page.evaluate(() => ({
    ratio: window.__app.map!.getPixelRatio(),
    native: devicePixelRatio,
    opacity: window.__app.map!.getPaintProperty('ctx-buildings', 'fill-extrusion-opacity'),
    result: window.__app.getResult(),
  }));
  expect(state.ratio).toBeLessThan(state.native);
  expect(state.opacity).toBe(1);
  expect(state.result).toEqual(before);
  await page.getByTestId('design-tab-B').click();
  await expect(page.getByTestId('scheme-map-label')).toContainText('Scheme B');
});
