import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { computeSite, BUILDING_TYPES } from './index';
import { deriveSite, roadRows, buildInput } from '../data/derive';
import type { SiteData } from '../data/load';
import { hasUsableMassing } from './designStatus';
import { EXAMPLE_PLOT } from '../ui/format';

const load = (name: string) => JSON.parse(readFileSync(new URL('../../public/data/' + name + '.geojson', import.meta.url), 'utf8'));
const data: SiteData = { roads: load('roads'), zones: load('zones'), stations: load('stations'), waterways: load('waterways'), buildings: null, missing: [] };
const site = deriveSite(EXAMPLE_PLOT, data);

it('real example with default options for all building types', () => {
  const figures = Object.keys(BUILDING_TYPES).map(buildingType => {
  const input = buildInput({ plot: EXAMPLE_PLOT, buildingType, disabledRules: [], farBonusPct: 0, unitMix: null, widthOverrides: {} }, roadRows(site, {}), site)!;
  const result = computeSite(input);
  expect(result.ok).toBe(true);
  return { buildingType, schemes: result.designs.map(d => ({
    id: d.id, feasible: d.feasible, status: !d.feasible ? (hasUsableMassing(d) ? 'Conditional — fails' : 'Does not fit') : d.checks.some(c => c.status === 'warn') ? 'Needs a check' : 'Passes',
    gfaM2: d.gfaM2, far: d.far, storeys: d.floors.length, heightM: d.heightM,
    units: d.units, parkingRequired: d.parkingRequired, parkingProvided: d.parkingProvided,
    openLandM2: d.openLandM2, failedRules: d.checks.filter(c => c.status === 'fail').map(c => c.ruleId),
  })) };
  });
  expect(figures).toMatchInlineSnapshot(`
    [
      {
        "buildingType": "condo",
        "schemes": [
          {
            "failedRules": [],
            "far": 3.8979858155338474,
            "feasible": true,
            "gfaM2": 9546.9514595,
            "heightM": 24,
            "id": "A",
            "openLandM2": 1020.9147856208929,
            "parkingProvided": 89,
            "parkingRequired": 80,
            "status": "Needs a check",
            "storeys": 7,
            "units": 134,
          },
          {
            "failedRules": [
              "R24",
            ],
            "far": 7.999993277005061,
            "feasible": false,
            "gfaM2": 19593.592975000003,
            "heightM": 63,
            "id": "B",
            "openLandM2": 1015.7574926208927,
            "parkingProvided": 183,
            "parkingRequired": 164,
            "status": "Conditional — fails",
            "storeys": 20,
            "units": 277,
          },
          {
            "failedRules": [],
            "far": 2.362336469523672,
            "feasible": true,
            "gfaM2": 5785.837269000001,
            "heightM": 21,
            "id": "C",
            "openLandM2": 1449.5237346208928,
            "parkingProvided": 61,
            "parkingRequired": 49,
            "status": "Needs a check",
            "storeys": 6,
            "units": 75,
          },
        ],
      },
      {
        "buildingType": "office",
        "schemes": [
          {
            "failedRules": [],
            "far": 3.120618344272862,
            "feasible": true,
            "gfaM2": 7643.0221315,
            "heightM": 21.200000000000003,
            "id": "A",
            "openLandM2": 844.6095226208927,
            "parkingProvided": 101,
            "parkingRequired": 74,
            "status": "Needs a check",
            "storeys": 5,
            "units": 0,
          },
          {
            "failedRules": [
              "R24",
              "R8a",
            ],
            "far": 7.999987504306551,
            "feasible": false,
            "gfaM2": 19593.5788365,
            "heightM": 74.99999999999997,
            "id": "B",
            "openLandM2": 1015.7574926208927,
            "parkingProvided": 230,
            "parkingRequired": 208,
            "status": "Conditional — fails",
            "storeys": 20,
            "units": 0,
          },
          {
            "failedRules": [],
            "far": 1.7792833377145842,
            "feasible": true,
            "gfaM2": 4357.822850500001,
            "heightM": 17.400000000000002,
            "id": "C",
            "openLandM2": 1326.0954166208926,
            "parkingProvided": 69,
            "parkingRequired": 37,
            "status": "Needs a check",
            "storeys": 4,
            "units": 0,
          },
        ],
      },
      {
        "buildingType": "hotel",
        "schemes": [
          {
            "failedRules": [
              "R8b",
            ],
            "far": 3.7193210620821118,
            "feasible": false,
            "gfaM2": 9109.3655345,
            "heightM": 22,
            "id": "A",
            "openLandM2": 844.6095226208927,
            "parkingProvided": 101,
            "parkingRequired": 76,
            "status": "Conditional — fails",
            "storeys": 6,
            "units": 129,
          },
          {
            "failedRules": [
              "R24",
              "R8b",
            ],
            "far": 7.999998784719211,
            "feasible": false,
            "gfaM2": 19593.6064645,
            "heightM": 66.20000000000002,
            "id": "B",
            "openLandM2": 1015.7574926208927,
            "parkingProvided": 183,
            "parkingRequired": 164,
            "status": "Conditional — fails",
            "storeys": 20,
            "units": 303,
          },
          {
            "failedRules": [],
            "far": 2.5171843240315974,
            "feasible": true,
            "gfaM2": 6165.090817,
            "heightM": 15.600000000000001,
            "id": "C",
            "openLandM2": 844.6095226208927,
            "parkingProvided": 101,
            "parkingRequired": 52,
            "status": "Needs a check",
            "storeys": 4,
            "units": 64,
          },
        ],
      },
    ]
  `);
});
