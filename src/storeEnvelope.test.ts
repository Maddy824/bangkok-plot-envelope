import { afterEach, expect, it, vi } from 'vitest';
import { useApp } from './store';
import { computeSite, type SiteInput, type XY } from './engine';
import { makeFrame } from './engine/geo';
import { EMPTY_SITE } from './data/derive';
import { encodeHash, restoreHash } from './ui/hash';
import type { SiteData } from './data/load';

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('./worker/client', () => ({ siteChannel: () => ({ request }), warmUp: vi.fn(), Superseded: class extends Error {} }));

afterEach(() => {
  useApp.setState(useApp.getInitialState());
  vi.unstubAllGlobals();
});

it('restoring a retained tower C link preserves a deliberate low-rise comparison', async () => {
  const frame = makeFrame([100.57,13.737]);
  const ll = (points: XY[]) => points.map(frame.toLngLat);
  const input: SiteInput = {
    plot: ll([[0,0],[30,0],[30,120],[0,120]]), roads: [{id:'r',name:'South road',widthM:12,widthSource:'user',centerline:ll([[-100,-6],[200,-6]])}],
    zoneCode:'ย.10-4',buildingType:'condo',options:{disabledRules:['R13'],farBonusPct:0,blankWallEdges:[],stationDistanceM:null},
  };
  const result = computeSite(input,false);
  expect(result.designs.find(d => d.id === 'C')?.envelopeRegime).toBe('highrise');
  request.mockResolvedValue({ value: {input, result, site:EMPTY_SITE,roadRows:[]}, ms:1 });
  let flush!: FrameRequestCallback;
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { flush = cb; return 1; });
  vi.stubGlobal('cancelAnimationFrame', () => {});
  const empty = {type:'FeatureCollection' as const,features:[]};
  const data: SiteData = {roads:empty,zones:empty,buildings:null,stations:null,waterways:null,missing:[]};
  const state = { ...useApp.getInitialState(), plot:input.plot,disabledRules:['R13'],data,result };
  useApp.setState(state);
  useApp.getState().setDesign('C');
  expect(useApp.getState().regime).toBe('highrise');
  useApp.getState().setRegime('lowrise');
  const hash = encodeHash(useApp.getState());
  useApp.setState({...useApp.getInitialState(),data});
  useApp.getState().hydrate(restoreHash(hash).saved);
  flush(0);
  await vi.waitFor(() => expect(useApp.getState().result).toBe(result));
  expect(useApp.getState()).toMatchObject({design:'C',regime:'lowrise'});
});
