/// <reference types="node" />
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { RULES, ASSUMPTIONS, SOURCES, ruleEnabled } from './rules';

const rulesMd = readFileSync(new URL('../../RULES.md', import.meta.url), 'utf8');

describe('rules.ts', () => {
  it('every rule id in rules.ts appears in RULES.md', () => {
    const ids = Object.keys(RULES);
    expect(ids.length).toBeGreaterThan(20);
    for (const id of ids) {
      expect(rulesMd, `rule ${id} missing from RULES.md`).toMatch(new RegExp(`\\|\\s*${id}\\s*\\|`));
    }
  });

  it('every rule cites a source listed in RULES.md with its URL', () => {
    for (const [id, r] of Object.entries(RULES)) {
      expect(r.id).toBe(id);
      const src = SOURCES[r.source];
      expect(src, `${id} source ${r.source}`).toBeDefined();
      expect(rulesMd).toContain(r.source);
      expect(['H', 'M', 'L']).toContain(r.confidence);
      expect(r.clause.length).toBeGreaterThan(3);
    }
  });

  it('carries the key legal numbers', () => {
    expect(RULES.R3.params.far).toBe(8);
    expect(RULES.R5.params.osrPct).toBe(4);
    expect(RULES.R17.params.slope).toBe(2);
    expect(RULES.R19.params.highRiseM).toBe(23);
    expect(RULES.R20.params.extraLargeM2).toBe(10000);
    expect(RULES.R21.params).toMatchObject({ lowM: 9, lowSetback: 2, midSetback: 3 });
    expect(RULES.R23.params.setbackM).toBe(6);
    expect(RULES.R24.params).toMatchObject({ frontageM: 12, roadMinM: 10, roadMinLargeM: 18, largeGfaM2: 30000 });
    expect(RULES.R15.params.pct).toBe(30);
    expect(RULES.R16.params.pct).toBe(10);
    expect(RULES.R26.params.far).toBe(10);
    expect(RULES.R29.params).toMatchObject({ unitMinM2: 60, m2PerSpace: 120 });
    expect(RULES.R8a.params).toMatchObject({ officeAreaM2: 10000, roadMinM: 12, stationM: 500 });
    expect(RULES.R10.params.capPct).toBe(20);
    expect(RULES.R31.params.unitMinM2).toBe(20);
  });

  it('keeps assumptions separate from law', () => {
    expect(ASSUMPTIONS.residentialFloorM).toBe(3.0);
    expect(ASSUMPTIONS.groundFloorM).toBe(4.5);
    expect(ASSUMPTIONS.netToGross).toBe(0.75);
    expect(ASSUMPTIONS.parkingM2PerSpace).toBe(30);
    expect((RULES as Record<string, unknown>).residentialFloorM).toBeUndefined();
  });

  it('ruleEnabled honours disabledRules', () => {
    expect(ruleEnabled({ disabledRules: ['R23'] }, 'R23')).toBe(false);
    expect(ruleEnabled({ disabledRules: ['R23'] }, 'R21')).toBe(true);
  });
});
