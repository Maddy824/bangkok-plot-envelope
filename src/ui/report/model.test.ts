import { describe, expect, it } from 'vitest';
import { groupFloors, roundedGroupAreas, checkCounts, printScale } from './model';
import type { Design, Floor } from '../../engine';

const floor = (index: number, use: Floor['use'], areaM2: number): Floor => ({ index, use, areaM2, polygons: [], zBottom: index * 3, zTop: (index + 1) * 3 });

describe('one-page study totals', () => {
  it('groups consecutive floors, not gaps or different uses, and preserves exact GFA', () => {
    const groups = groupFloors([floor(3, 'residential', 99.6), floor(0, 'lobby', 100.6), floor(1, 'parking', 100.6), floor(4, 'residential', 99.6)]);
    expect(groups.map(g => [g.first.index, g.last.index, g.total])).toEqual([[0, 0, 100.6], [1, 1, 100.6], [3, 4, 199.2]]);
    expect(roundedGroupAreas(groups,400.4).reduce((a,b) => a+b, 0)).toBe(Math.round(400.4));
  });
  it('allocates rounding differences so displayed schedule rows sum to the displayed GFA', () => {
    const groups = groupFloors([floor(0, 'lobby', 100.6), floor(1, 'parking', 100.6), floor(2, 'residential', 100.6)]);
    expect(roundedGroupAreas(groups,301.8)).toEqual([101, 101, 100]);
    expect(roundedGroupAreas([],0)).toEqual([]);
  });
  it('counts each check, including repeated rule ids', () => {
    const d = { checks: [{ruleId:'R3', status:'pass'}, {ruleId:'R3',status:'warn'}, {ruleId:'R24',status:'fail'}] } as Design;
    expect(checkCounts(d)).toEqual({pass:1,warn:1,fail:1});
  });
  it('fits content inside printable height with room for rounding', () => {
    expect(printScale(900, 1040)).toBe(1);
    expect(printScale(1400, 1040) * 1400).toBeLessThan(1040);
  });
});
