import { describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { computeSite, type SiteInput, type XY } from '../../engine';
import { makeFrame } from '../../engine/geo';

describe('third review', () => {
  it('7 report does not claim an unchecked height plane was tested', async () => {
    const frame = makeFrame([100.5708, 13.7375]);
    const ll = (points: XY[]) => points.map(p => frame.toLngLat(p));
    const i: SiteInput = {
      plot: ll([[0,0],[30,0],[30,40],[0,40]]),
      roads: [{ id:'south', name:'South', widthM:31, widthSource:'user', centerline:ll([[-200,-15.5],[300,-15.5]]) }],
      zoneCode:'ย.10-4', buildingType:'condo',
      options:{disabledRules:['R17'],farBonusPct:0,blankWallEdges:[],stationDistanceM:null},
    };
    const result = computeSite(i);
    expect(result.designs[1].summary).toContain('height plane not checked');
    const { heightPlaneCaption } = await import('../format');
    expect(heightPlaneCaption(result.designs[1])).toBe('height plane not checked');
    vi.stubGlobal('window', { location: { search: '' } });
    try {
      const { Scheme } = await import('./Report');
      const html = renderToStaticMarkup(createElement(Scheme, { d:result.designs[1], area:result.totals!.plotAreaM2, farCap:result.totals!.farCap, shown:true }));
      expect(html).not.toContain('tested against the height plane');
      expect(html).toContain('height plane not checked');
    } finally { vi.unstubAllGlobals(); }
  });
});
