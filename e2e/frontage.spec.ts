import { expect, test, type Page } from '@playwright/test';
import { EXAMPLE_PLOT } from '../src/ui/format';
import { plotSides } from '../src/engine/plotSides';
import type { GeoJSONSource } from 'maplibre-gl';

async function settled(page: Page) {
  await page.waitForFunction(() => window.__app.isSettled() && !!window.__app.getResult(), null, { timeout: 40_000 });
}
async function open(page: Page) {
  await page.goto('/');
  await page.waitForFunction(() => !!document.body.dataset.siteData);
  await page.getByTestId('cta-example').click();
  await settled(page);
  const control = page.getByTestId('frontage-control');
  await expect(control).toBeVisible();
  await expect(control).not.toHaveAttribute('open', '');
  await expect(control.getByRole('combobox').first()).toBeHidden();
  await expect(control.locator('summary')).toContainText('Automatic');
  await expect(control.getByTestId('frontage-summary')).toContainText('Soi Phrom Chit');
}
async function expand(page: Page) {
  const control = page.getByTestId('frontage-control');
  if (await control.getAttribute('open') === null) await control.locator('summary').click();
  await expect(control).toHaveAttribute('open', '');
}

test('frontage choices update the map, study, report and shared link; unsafe and empty choices recover', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  await page.waitForFunction(() => document.body.dataset.mapReady === '1', null, { timeout: 60_000 });
  const control = page.getByTestId('frontage-control');
  const summary = control.locator('summary');
  await expect(summary).toContainText(/S\d/);
  const closedHeight = (await control.boundingBox())!.height;
  expect(closedHeight).toBeLessThan(45);
  await expand(page);
  const auto = (await page.evaluate(() => window.__app.getResult()))!;
  const front = auto.edges.find(e=>e.roadId)!;
  const other = auto.edges.find(e=>!e.roadId)!;
  const side = (i:number) => page.getByTestId(`frontage-side-${i}`);
  const select = (i:number) => side(i).getByRole('combobox');
  const mapSides = () => page.evaluate(async () => {
    const source = window.__app.map?.getSource('frontage-sides-src') as GeoJSONSource | undefined;
    const data = await source?.getData();
    return data?.type === 'FeatureCollection' ? data.features.map(f=>f.properties) : [];
  });
  await expect(select(front.index).locator('option[value="auto"]')).toContainText(/Automatic: Soi Phrom Chit/);
  const labelBounds = (await side(front.index).locator('label').boundingBox())!;
  const selectBounds = (await select(front.index).boundingBox())!;
  expect(selectBounds.x).toBeGreaterThan(labelBounds.x + labelBounds.width - 1);
  expect(Math.abs(selectBounds.y + selectBounds.height / 2 - labelBounds.y - labelBounds.height / 2)).toBeLessThan(2);
  expect((await side(front.index).boundingBox())!.height).toBeLessThan(48);
  await expect.poll(mapSides).toContainEqual({hover:false,side:front.index});
  const highlighted = () => page.evaluate(async () => {
    const source = window.__app.map?.getSource('frontage-sides-src') as GeoJSONSource | undefined;
    const data = await source?.getData();
    return data?.type === 'FeatureCollection' ? data.features.find(f=>f.properties?.hover)?.geometry : null;
  });
  const sides = plotSides(EXAMPLE_PLOT);
  await side(other.index).hover();
  await expect.poll(highlighted).toEqual({type:'LineString',coordinates:sides[other.index].line});
  await select(front.index).focus();
  await page.mouse.move(5,5);
  await expect.poll(highlighted).toEqual({type:'LineString',coordinates:sides[front.index].line});
  await summary.click();
  await expect(select(front.index)).toBeHidden();
  await expect.poll(highlighted).toBeFalsy(); // nothing highlighted
  await expand(page);
  await select(front.index).selectOption('road:'+front.roadId);
  await settled(page);
  expect((await page.evaluate(()=>window.__app.getResult()))?.edges[front.index].roadId).toBe(front.roadId);
  await expect(page.getByTestId('issues')).toContainText('Manual frontage assumption');
  await expect(page).toHaveURL(/&f=/);
  await expect(summary).toContainText('1 manual');
  await page.getByTestId('share-study').click();
  await expect(page.getByTestId('report-frontage')).toContainText(`Side ${front.index+1}`);
  await expect(page.getByTestId('report-link')).toHaveAttribute('href',page.url());
  await page.getByRole('button',{name:'Back to the study'}).click();
  const shared = page.url();
  await page.reload();
  await settled(page);
  await expect(control).not.toHaveAttribute('open', '');
  await expect(summary).toContainText('1 manual');
  await expand(page);
  await expect(select(front.index)).toHaveValue('road:'+front.roadId);
  expect(page.url()).toBe(shared);
  await select(other.index).selectOption('road:'+front.roadId);
  await settled(page);
  await expect(page.getByTestId('issues')).toContainText('no measured adjoining public-road stretch');
  expect(await page.evaluate(()=>window.__app.getResult()?.designs)).toEqual([]);
  await page.getByRole('button',{name:'Reset to automatic'}).click();
  await settled(page);
  expect(await page.evaluate(()=>window.__app.getResult())).toEqual(auto);
  await expect(summary).toContainText('Automatic');
  for (const edge of auto.edges) await select(edge.index).selectOption('none');
  await settled(page);
  await expect(page.getByTestId('issues')).toContainText('No plot edge faces a public road');
  await expect.poll(mapSides).not.toContainEqual({hover:false,side:front.index});
  await page.getByRole('button',{name:'Reset to automatic'}).click();
  await settled(page);
  expect(await page.evaluate(()=>window.__app.getResult())).toEqual(auto);
  await page.goto(page.url()+'&f=999:osm-1');
  await page.reload();
  await settled(page);
  await expect(page.getByTestId('issues')).toContainText('frontage choices in this link were not used');
  await expand(page);
  await expect(select(front.index)).toHaveValue('auto');
});

test('390 px: native keyboard selection, reset, and stale sides removed by a plot edit', async ({ page }) => {
  await page.setViewportSize({width:390,height:844});
  await open(page);
  const control = page.getByTestId('frontage-control');
  const summary = control.locator('summary');
  await summary.focus();
  await page.keyboard.press('Enter');
  await expect(control).toHaveAttribute('open', '');
  const first = control.getByRole('combobox').first();
  const label = control.getByTestId('frontage-side-0').locator('label');
  const labelBounds = (await label.boundingBox())!;
  const selectBounds = (await first.boundingBox())!;
  expect(selectBounds.y).toBeGreaterThanOrEqual(labelBounds.y + labelBounds.height - 1);
  await first.focus();
  await expect(first).toHaveValue('auto');
  await page.keyboard.press('n'); // type-ahead: arrow keys only open the list on macOS
  await expect(first).toHaveValue('none');
  await settled(page);
  await expect(summary).toContainText('1 manual');
  expect(await control.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  await page.evaluate(p=>window.__app.setPlot(p), EXAMPLE_PLOT.map(([x,y])=>[x+0.00001,y] as [number,number]));
  await settled(page);
  await expect(summary).toContainText('Automatic');
  await expand(page);
  await expect(first).toHaveValue('auto');
  expect(page.url()).not.toContain('&f=');
});
