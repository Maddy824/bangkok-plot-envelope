import { expect, test, type Page } from '@playwright/test';
import { MercatorCoordinate } from 'maplibre-gl';
import { makeFrame } from '../src/engine/geo';
import type { LngLat, XY } from '../src/engine';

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
    expect((await page.getByTestId('map-caption').boundingBox())!.height).toBeLessThanOrEqual(65);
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
  await expectHero(page,'lowrise',.35);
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

// Project the actual displayed volume, not the invisible alternate regime.
async function expectHero(page: Page, regime: 'lowrise' | 'highrise', minRatio = .45, top = false) {
  const result = (await page.evaluate(() => window.__app.getResult()))!;
  const frame = makeFrame(result.origin);
  const plot = result.plotLocal.map(frame.toLngLat);
  const roof = result.envelopes![regime].faces.flatMap(f => f.points.map(([x,y,z]) => {
    const m = MercatorCoordinate.fromLngLat(frame.toLngLat([x,y]));
    return [m.x,m.y,z];
  }));
  await expect.poll(() => page.evaluate(({ plot, roof, minRatio, top }) => {
    const map = window.__app.map!;
    const box = map.getContainer().getBoundingClientRect();
    const { width: w, height: h } = box;
    const matrix = map._camera.projectedCamera.modelViewProjectionMatrix;
    const scale = map._camera.projectedCamera.worldSize;
    const ground = plot.map(p => map.project(p));
    const volume = roof.map(([mx,my,z]) => {
      const x = mx*scale, y = my*scale;
      const d = matrix[3]*x+matrix[7]*y+matrix[11]*z+matrix[15];
      return { x: (1+(matrix[0]*x+matrix[4]*y+matrix[8]*z+matrix[12])/d)*w/2,
        y: (1-(matrix[1]*x+matrix[5]*y+matrix[9]*z+matrix[13])/d)*h/2, d };
    });
    const bounds = (points: {x:number;y:number}[]) => ({
      l: Math.min(...points.map(p=>p.x)), r: Math.max(...points.map(p=>p.x)),
      t: Math.min(...points.map(p=>p.y)), b: Math.max(...points.map(p=>p.y)),
    });
    const b = bounds([...ground, ...volume]);
    const ratio = Math.max(b.r-b.l,b.b-b.t)/Math.min(w,h);
    // These are the actual visible tool groups/hint, not the full transparent overlay.
    const blockers = [...document.querySelectorAll(
      '[data-testid="map-tools"] > div, [data-testid="map-tools"] + p, .map-sun-placement, .maplibregl-ctrl-group, .maplibregl-ctrl-attrib'
    )].map(el => el.getBoundingClientRect()).filter(r => r.width > 0 && r.height > 0);
    const covered = blockers.some(r => b.l+box.left < r.right && b.r+box.left > r.left &&
      b.t+box.top < r.bottom && b.b+box.top > r.top);
    return {
      settled: !map.isMoving() && (top ? map.getPitch() === 0 : map.getPitch() > 0),
      contained: volume.every(p=>p.d>0) && b.l>=8 && b.r<=w-8 && b.t>=8 && b.b<=h-8,
      uncovered: !covered,
      hero: ratio >= minRatio,
    };
  }, { plot, roof, minRatio, top })).toEqual({ settled: true, contained: true, uncovered: true, hero: true });
}

for (const viewport of [{width:1440,height:900},{width:390,height:844}]) {
  test(`framing makes the visible study the hero at ${viewport.width}px, including the tall comparison`, async ({page}, info) => {
    await page.setViewportSize(viewport);
    await page.emulateMedia({reducedMotion:'reduce'});
    await openExample(page);
    const before = await page.evaluate(() => window.__app.getResult());
    await expectHero(page,'lowrise',.5);
    await page.screenshot({path:info.outputPath('framed-lowrise.png')});

    const tools = page.getByTestId('map-tools');
    await page.evaluate(() => window.__app.map!.jumpTo({center:[100.58,13.74],zoom:15,bearing:20,pitch:35}));
    await tools.getByRole('button',{name:'Frame plot'}).click();
    await expectHero(page,'lowrise',.5);
    await tools.getByRole('group',{name:'Volume shown',exact:true}).getByRole('button',{name:'High-rise / XL'}).click();
    await expectHero(page,'highrise',.4);
    await page.screenshot({path:info.outputPath('framed-highrise.png')});
    await tools.getByRole('button',{name:'Top view'}).click();
    await expectHero(page,'highrise',.25,true);
    await tools.getByRole('button',{name:'3D view'}).click();
    await expectHero(page,'highrise',.4);
    expect(await page.evaluate(() => window.__app.getResult())).toEqual(before);
  });
}

test('laptop screening schemes are full-width single-line rows', async ({page}) => {
  await page.setViewportSize({width:1440,height:900});
  await openExample(page);
  const rows = page.getByTestId('study-summary').locator('.summary-scheme');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('Scheme A');
  await expect(rows.nth(1)).toContainText('Scheme C');
  expect(await rows.evaluateAll(elements => elements.every((el, i) => {
    const row = el.getBoundingClientRect(), parent = el.parentElement!.getBoundingClientRect();
    const text = document.createRange();
    text.selectNodeContents(el.children[1]);
    const lines = Array.from(text.getClientRects());
    text.selectNodeContents(el.children[0]);
    const label = text.getBoundingClientRect();
    return Math.abs(row.width - parent.width) <= 1 &&
      (i === 0 || row.top >= elements[i-1].getBoundingClientRect().bottom - 1) &&
      lines.length > 0 && lines.every(line => Math.abs(line.top - label.top) <= 2 &&
        line.right <= row.right);
  }))).toBe(true);
});

test.describe('phone attribution', () => {
  test.use({hasTouch:true});
  test('compact info control is a single native circle that opens and closes on tap', async ({page}) => {
    await page.setViewportSize({width:390,height:844});
    await openExample(page);
    const control = page.locator('.maplibregl-ctrl-attrib.maplibregl-compact');
    const button = control.locator('.maplibregl-ctrl-attrib-button');
    const inner = control.locator('.maplibregl-ctrl-attrib-inner');
    await expect(inner).toBeHidden();
    const box = (await button.boundingBox())!;
    const outer = (await control.boundingBox())!;
    expect(box.width).toBe(24);
    expect(box.height).toBe(24);
    expect(outer).toEqual(box);
    await button.tap();
    await expect(inner).toBeVisible();
    await expect(inner).toContainText('OpenStreetMap');
    const openedButton = (await button.boundingBox())!;
    const openedText = (await inner.boundingBox())!;
    expect(openedButton.width).toBe(24);
    expect(openedButton.height).toBe(24);
    expect(openedText.x + openedText.width).toBeLessThanOrEqual(openedButton.x);
    await button.tap();
    await expect(inner).toBeHidden();
    expect(await control.boundingBox()).toEqual(await button.boundingBox());
  });
});

test('phone captions stay fully readable while only the legend scrolls', async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  await page.emulateMedia({reducedMotion:'reduce'});
  await openExample(page);
  const label = page.getByTestId('detailed-look').locator('..');
  await expect(label).toBeInViewport();
  expect((await label.boundingBox())!.height).toBeGreaterThanOrEqual(40);
  const legend = page.getByRole('region',{name:'Map legend, scroll horizontally'});
  const scheme = page.getByTestId('scheme-map-label');
  const note = page.getByTestId('map-illustrative-note');
  await expect(scheme).toContainText(/Scheme A.*7 storeys.*Roof deck.*R19.*Top.*R17/);
  await expect(note).toHaveText('Facade, trees and materials are illustrative, not part of the study.');
  const checkCaptions = async () => {
    const legendBox = (await legend.boundingBox())!;
    for (const line of [scheme, note]) {
      expect(await line.evaluate(el => {
        const caption = el.closest('.map-caption')!.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(el);
        return Array.from(range.getClientRects()).every(r =>
          r.left >= caption.left && r.right <= caption.right &&
          r.top >= caption.top && r.bottom <= caption.bottom &&
          el.contains(document.elementFromPoint((r.left+r.right)/2, (r.top+r.bottom)/2)));
      })).toBe(true);
      const box = (await line.boundingBox())!;
      expect(box.y + box.height).toBeLessThanOrEqual(legendBox.y + 1);
    }
    expect((await page.getByTestId('map').boundingBox())!.height).toBeGreaterThanOrEqual(260);
    expect((await page.getByTestId('study-scroll').boundingBox())!.height).toBeGreaterThanOrEqual(260);
  };
  await checkCaptions();
  expect(await legend.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
  await legend.focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => legend.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
  await legend.evaluate(el => el.scrollLeft = el.scrollWidth);
  expect(await legend.evaluate(el => {
    const key = [...el.querySelectorAll('#map-legend span')].find(s=>s.textContent === 'Use colours: scheme')!;
    const outer = el.getBoundingClientRect(), inner = key.getBoundingClientRect();
    return inner.left >= outer.left-1 && inner.right <= outer.right+1;
  })).toBe(true);
  await checkCaptions();
  await page.getByTestId('part-schemes').click();
  await page.getByTestId('design-tab-B').click();
  await expect(scheme).toContainText('conditional, does not fit');
  await expect(note).toContainText('illustrative, not part of the study');
  await expect.poll(() => legend.evaluate(el => el.scrollLeft)).toBe(0);
  await legend.evaluate(el => el.scrollLeft = el.scrollWidth);
  await page.getByTestId('map-tools').getByRole('button',{name:'Low-rise',exact:true}).click();
  await expect(page.getByTestId('scheme-envelope-notice')).toBeInViewport();
  await expect(note).toBeInViewport();
  await expect.poll(() => legend.evaluate(el => el.scrollLeft)).toBe(0);
  await expect(page.getByTestId('detailed-look')).toBeChecked();
  await label.click();
  await expect(page.getByTestId('detailed-look')).not.toBeChecked();
});

test('a manual camera remains saved across the desktop/phone remount and framing resumes on demand', async ({page}) => {
  await page.setViewportSize({width:1440,height:900});
  await page.emulateMedia({reducedMotion:'reduce'});
  await openExample(page);
  const pose = await page.evaluate(() => {
    const map = window.__app.map!;
    map.jumpTo({center:[100.5715,13.7376],zoom:18,pitch:24,bearing:35});
    return [map.getCenter().lng,map.getCenter().lat,map.getZoom(),map.getPitch(),map.getBearing()];
  });
  await page.setViewportSize({width:390,height:844});
  await page.waitForFunction(() => document.body.dataset.mapReady === '1' && !!window.__app.map && window.__app.map.loaded());
  await expect.poll(() => page.evaluate(() => {
    const map = window.__app.map!;
    return [map.getCenter().lng,map.getCenter().lat,map.getZoom(),map.getPitch(),map.getBearing()];
  })).toEqual(pose.map(v=>expect.closeTo(v,5)));
  await page.getByTestId('map-tools').getByRole('button',{name:'Frame plot'}).click();
  await expectHero(page,'lowrise',.45);
});

test('small and very large plotted ground are framed independently of a fixed neighbourhood zoom', async ({page}) => {
  await page.setViewportSize({width:1440,height:900});
  await page.emulateMedia({reducedMotion:'reduce'});
  const frame = makeFrame([100.5708,13.7373]);
  const ll = (p: XY[]) => p.map(frame.toLngLat);
  const collection = (features: unknown[]) => ({type:'FeatureCollection',features});
  await page.route('**/data/zones.geojson', route => route.fulfill({json:collection([{
    type:'Feature',properties:{code:'ย.10-4',zone:'ย.10',colour:'#774533'},
    geometry:{type:'Polygon',coordinates:[ll([[-300,-300],[350,-300],[350,350],[-300,350],[-300,-300]])]},
  }])}));
  await page.route('**/data/roads.geojson', route => route.fulfill({json:collection([{
    type:'Feature',properties:{id:'r',name:'South road',width:12,wsrc:'bma',cls:'primary'},
    geometry:{type:'LineString',coordinates:ll([[-300,-6],[350,-6]])},
  }])}));
  for (const name of ['stations','waterways','buildings'])
    await page.route('**/data/'+name+'.geojson', route=>route.fulfill({json:collection([])}));
  await page.addInitScript(() => { window.__detailProfile = 'fast'; });
  await page.goto('/');
  await page.waitForFunction(() => document.body.dataset.mapReady === '1' && document.body.dataset.siteData === '1');
  let smallZoom = 0;
  for (const [w,h] of [[20,25],[180,200]]) {
    const plot: LngLat[] = ll([[0,0],[w,0],[w,h],[0,h]]);
    await page.evaluate(p => window.__app.setPlot(p), plot);
    await page.waitForFunction(() => window.__app.isSettled() && window.__app.getResult()?.ok);
    const volume = page.getByTestId('map-tools').getByRole('group',{name:'Volume shown',exact:true});
    await volume.getByRole('button',{name:'Low-rise',exact:true}).click();
    await page.getByTestId('map-tools').getByRole('button',{name:'Frame plot'}).click();
    await expectHero(page,'lowrise',.45);
    const zoom = await page.evaluate(() => window.__app.map!.getZoom());
    if (w===20) smallZoom=zoom;
    else expect(smallZoom-zoom).toBeGreaterThan(2);
  }
});

test('detailed gold is quiet until a rule is pointed at; the scheme remains intact', async ({page}) => {
  await page.setViewportSize({width:1440,height:900});
  await page.emulateMedia({reducedMotion:'reduce'});
  await openExample(page);
  const result = (await page.evaluate(() => window.__app.getResult()))!;
  const rule = result.envelopes!.lowrise.faces.find(f=>f.ruleId === 'R17')?.ruleId;
  expect(rule).toBe('R17');
  const tint = () => page.evaluate(rule => {
    type F = {ruleId:string};
    const controls = (window.__app.map as unknown as {_controls: {_deck?: {props: {layers: {id:string;props:{data:F[];getFillColor:(f:F)=>number[];getColor:(f:F)=>number[]}}[]}}}[]})._controls;
    const layers = controls.find(c=>c._deck)!._deck!.props.layers;
    const faces = layers.find(l=>l.id==='envelope-faces')!.props;
    return faces.getFillColor(faces.data.find(f=>f.ruleId===rule)!);
  },rule);
  const quiet = await tint();
  expect(quiet[3]).toBeLessThan(40);
  await page.getByTestId('part-rules').click();
  await page.getByTestId('rule-toggle-R17').focus();
  await expect.poll(tint).toEqual([208,21,107,110]);
  await page.getByTestId('part-rules').focus();
  await expect.poll(tint).toEqual(quiet);
  expect(await page.evaluate(() => window.__app.getResult())).toEqual(result);
});

test('explicit envelope and view selections stay put through subsequent rule edits', async ({page}) => {
  await page.emulateMedia({reducedMotion:'reduce'});
  await openExample(page);
  const tools = page.getByTestId('map-tools');
  const pose = () => page.evaluate(() => {
    const map = window.__app.map!;
    return [map.getCenter().lng, map.getCenter().lat, map.getZoom(), map.getPitch(), map.getBearing()];
  });
  await tools.getByRole('button',{name:'High-rise / XL', exact:true}).click();
  await expectHero(page,'highrise',.4);
  const highrise = await pose();
  await page.getByTestId('rule-toggle-R17').click();
  await page.waitForFunction(() => window.__app.isSettled());
  await page.waitForTimeout(500);
  expect(await pose()).toEqual(highrise);
  await tools.getByRole('button',{name:'Top view'}).click();
  await expect.poll(async () => (await pose())[3]).toBe(0);
  const top = await pose();
  await page.getByTestId('rule-toggle-R17').click();
  await page.waitForFunction(() => window.__app.isSettled());
  await page.waitForTimeout(500);
  expect(await pose()).toEqual(top);
});

test('sun panel fits between the toolbar and map controls at 1024 × 600', async ({page}) => {
  await page.setViewportSize({width:1024,height:600});
  await openExample(page);
  await page.getByTestId('sun-toggle').click();
  const panel = page.getByTestId('sun-panel');
  await expect(panel).toBeVisible();
  const map = (await page.getByTestId('map').boundingBox())!;
  const box = (await panel.boundingBox())!;
  const controls = (await page.locator('.maplibregl-ctrl-bottom-right').boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(map.y + map.height - 12);
  expect(box.y + box.height).toBeLessThanOrEqual(controls.y + 1);
});
