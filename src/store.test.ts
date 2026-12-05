import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useApp } from './store';
import { plotSides } from './engine/plotSides';
import { buildInput, EMPTY_SITE } from './data/derive';
import type { LngLat } from './engine/types';

const plot: LngLat[] = [[100.57,13.73],[100.571,13.73],[100.571,13.731],[100.57,13.731]];
const state = () => useApp.getState();

beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  state().setPlot(plot, { now:true });
  state().resetFrontage();
  useApp.setState({ buildingType: 'condo', disabledRules: [], farBonusPct: 0, unitMix: null });
});
afterEach(() => {
  state().setPlot(null, { now:true });
  vi.unstubAllGlobals();
});

describe('frontage input state', () => {
  it('sets a road, no road, and automatic separately; reset clears every choice', () => {
    const v = state().inputVersion;
    state().setFrontage(0,'osm-1');
    state().setFrontage(1,null);
    expect(state().inputVersion).toBe(v+2);
    expect(state().frontageOverride).toEqual({0:'osm-1',1:null});
    expect(buildInput(state(),[],EMPTY_SITE)?.frontageOverride).toEqual({0:'osm-1',1:null});
    state().setFrontage(0,undefined);
    expect(state().frontageOverride).toEqual({1:null});
    state().resetFrontage();
    expect(buildInput(state(),[],EMPTY_SITE)).not.toHaveProperty('frontageOverride');
  });
  it('keeps only unchanged cleaned sides when a corner moves, and clears on plot removal', () => {
    for (let i=0;i<4;i++) state().setFrontage(i,i===0?null:'osm-'+i);
    state().setPlot([plot[0],[100.572,13.73],plot[2],plot[3]]);
    expect(state().frontageOverride).toEqual({2:'osm-2',3:'osm-3'});
    state().setPlot(null);
    expect(state().frontageOverride).toEqual({});
  });
  it('reindexes unchanged sides after winding and start corner change; ignores nonexistent indices', () => {
    state().setFrontage(0,'osm-1');
    state().setFrontage(99,'osm-2');
    const reversed = [plot[1],plot[0],plot[3],plot[2]];
    state().setPlot(reversed);
    const south = plotSides(reversed).find(s=>s.direction==='S')!;
    expect(state().frontageOverride).toEqual({[south.index]:'osm-1'});
    expect(south.lengthM).toBeGreaterThan(100);
  });
  it('uses cleaned side numbering even with a redundant drawn vertex', () => {
    state().setPlot([plot[0],[100.5705,13.73],plot[1],plot[2],plot[3]]);
    expect(plotSides(state().plot)).toHaveLength(4);
    state().setFrontage(0,null);
    state().setPlot(plot);
    expect(state().frontageOverride).toEqual({0:null});
  });
  it('hydrates choices with the plot and clears hover without scheduling an engine run', () => {
    state().hydrate({plot,frontageOverride:{0:null}});
    const v=state().inputVersion;
    state().setHoverSide([plot[0],plot[1]]);
    expect(state().inputVersion).toBe(v);
    expect(state().frontageOverride).toEqual({0:null});
  });
});

it('clears plot-specific settings but keeps study assumptions until explicitly reset', () => {
  state().setRoadWidth('osm-1', 12);
  state().setFrontage(0, null);
  state().setBuildingType('office');
  state().toggleRule('R13');
  state().setFarBonus(10);
  const unitMix = [{ label: 'studio', sizeM2: 30, sharePct: 100 }];
  state().setUnitMix(unitMix);
  state().setPlot(null);
  expect(state()).toMatchObject({ widthOverrides: {}, frontageOverride: {}, buildingType: 'office', disabledRules: ['R13'], farBonusPct: 10, unitMix });
  expect(state().widthOverrides).toEqual({});
  expect(state().frontageOverride).toEqual({});
  state().setPlot(plot);
  state().setRoadWidth('osm-1', 11);
  state().setFrontage(0, null);
  state().resetSettings();
  expect(state()).toMatchObject({ plot, widthOverrides: { 'osm-1': 11 }, frontageOverride: { 0: null }, buildingType: 'condo', disabledRules: [], farBonusPct: 0, unitMix: null });
});

it('distinguishes plot placements from corner edits and forgets drafts on geometry changes', () => {
  const revision = state().plotPlacement;
  state().setCoordinateDraft('draft');
  state().setFarBonus(5);
  expect(state().coordinateDraft).toBe('draft');
  state().setPlot(plot.map(([x,y]) => [x + .001,y]), { edit: true });
  expect(state().plotPlacement).toBe(revision);
  expect(state().coordinateDraft).toBeNull();
  state().setPlot(plot);
  expect(state().plotPlacement).toBe(revision + 1);
  state().setCoordinateDraft('another draft');
  state().hydrate({ plot: null });
  expect(state().coordinateDraft).toBeNull();
  expect(state().plotPlacement).toBe(revision + 1);
  state().resetSettings();
});

it('does not transfer a choice to a second real side with the same rounded endpoints', () => {
  const tiny: LngLat[] = [plot[0], [100.57000001,13.72999999], [100.57000002,13.73], ...plot.slice(1)];
  state().setPlot(tiny);
  expect(plotSides(tiny)).toHaveLength(6);
  state().setFrontage(0, null);
  state().setPlot([...tiny.slice(0,4), [100.572,13.731], tiny[5]]);
  expect(state().frontageOverride).toEqual({0:null});
});
