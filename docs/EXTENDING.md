# Extending the engine

The engine (`src/engine`) is driven by one data file, `src/engine/rules.ts`. Law lives in `RULES` (keyed by the ids in [RULES.md](../RULES.md)), design assumptions in `ASSUMPTIONS`, and everything that differs by building type in `BUILDING_TYPES`. Run `npm test` and `npm run build` after every change.

## Add a rule

1. **RULES.md**: add a row with a new id (`R37`, or a letter suffix for a variant such as `R15a`), the value, the clause, the source id from the Sources table, and a confidence (H / M / L). Quote the Thai text for anything load-bearing; where a number is ambiguous, take the stricter reading and say so.
2. **rules.ts**: add `R37: rule({ id, title, clause, source, confidence, params })`. Legal numeric parameters go in `params`; design assumptions belong in `ASSUMPTIONS` or `MASSING`. `rules.test.ts` fails if the id is missing from RULES.md or the source is unknown.
3. **Apply it** where it bites:
   - a floor-area or open-space limit: `totals.ts` (`computeTotals`);
   - a setback or height limit: `setbacks.ts` / `heightPlane.ts` / `envelope.ts`;
   - a pass/fail check on a scheme: `checksFor` in `designs.ts`. Guard it with `ruleEnabled(opts, 'R37')` so the user can switch it off.
4. **Rule list**: give it a value string in `ruleEvals` (`index.ts`); unlisted rules show an empty value.
5. **What limits this plot**: if switching it off can release floor area, add the id to `candidates` in `limits.ts` and a plain-English name to `PLAIN`.
6. **If it rests on a guess**, add an item in `buildAssumptions` (`assumptions.ts`) with a concrete `ifWrong` for the plot. Keep it to arithmetic on the result; a re-run must reuse cached work and check the resulting candidate before claiming fitting area (see `designBTrial`). The 40 ms local / 200 ms CI perf test in `index.test.ts` guards this.
7. **Tests**: one test per behaviour, with hand-derived numbers (see `index.test.ts`, `buildingTypes.test.ts`).

## Add a building type

Add an entry to `BUILDING_TYPES` in `rules.ts`; no new calculation branch if it reuses existing kinds; update type-specific UI labels if needed:

| Field | What it controls | Existing kinds / values |
|---|---|---|
| `label` | English and Thai name | |
| `zoneUse` | CP56 use gate and its check | `measure`: `'none'` (allowed), `'operatingArea'` (≈ GFA × `netToGross`), `'units'` (units or rooms); `limit`, `roadMinM`, `stationM` from its rule's params |
| `openSpaceRuleId` | building-law open space, % of plot | `R15` 30% residential, `R16` 10%, `R15a` hotel 30% |
| `floorM`, `floorUse` | typical floor-to-floor height; `FloorUse` of those floors (the UI colours `FloorUse`, so a new use needs a UI change) | `'residential'`, `'office'` |
| `netToGross`, `units`, `unitNoun` | how units are counted | `unit-mix` (SiteOptions.unitMix), `fixed-size` (e.g. 32 m² hotel rooms), `none` |
| `parking` | parking formula and rule id | `units-or-area` (R29), `rooms-or-area` (R35), `use-area-or-large` (R36: per m² of the type's own floors, `note` names them), `not-researched` (warning) |
| `farBonusClauses` | CP56 bonus clauses shown as eligible | ข้อ 52 residential use only; 53/54 อาคารสาธารณะ only; 55/56 any building |
| `ruleIds` | other rules that apply only to this type | `R31` minimum unit size, `R33` EIA flag |
| `assumptions` | type-specific items for `SiteResult.assumptions` | |

Then:

1. Add RULES.md rows (and `RULES` entries) for any new rule ids it uses, e.g. its use gate and parking rule.
2. A rule named in any type's `zoneUse`, `openSpaceRuleId`, `parking` or `ruleIds` is shown as applying only to the types that name it (`ruleEvals` in `index.ts`).
3. A genuinely new formula (say, parking per bed for a hospital) is a new *kind*: add it to the union in `rules.ts` and one `case` in `requiredParking` / `parkingText` (`buildingType.ts`), never an `if (type === …)`. The test "no engine source outside rules.ts names a building type id" in `buildingTypes.test.ts` enforces this.
4. **Tests**: copy the hotel block in `buildingTypes.test.ts`: use check pass/fail, parking against a hand-written formula, open space, floor heights, bonus eligibility.
5. **UI** (owned separately): the type picker in `src/ui/assumptions/TypePicker.tsx` and the hash parser in `src/ui/hash.ts` read the type registry; `BuildingType` is a string, and an unknown id comes back as an `unknown-building-type` error.

## Add a zone

The engine accepts ย.10 only; shipped coverage is central Sukhumvit (`zoneIssue` in `index.ts`); the FAR and OSR numbers are `R3` and `R5`.

1. RULES.md: rows for the zone's FAR, OSR and prohibited-use list (CP56 ข้อ 8–33), read from the regulation text, not the GIS attributes (they are wrong for some polygons).
2. rules.ts: make `R3`/`R5` params a per-zone table (e.g. `params: { 'ย.10': 8, 'ย.9': 7 }` in a new `ZONES` record) and pass the zone code into `computeTotals`.
3. Building-type use gates differ by zone (condos above 10,000 m² need a 30 m road in ย.5–ย.7): move `zoneUse` to a per-zone map inside each type entry.
4. index.ts `zoneIssue`: accept the new prefix; keep refusing plots that straddle zones with different rules.
5. Tests: totals for a plot in the new zone and the straddling rule.

## Study outputs

- The assumptions panel and report share `useAssumptions` (engine and site-data items). Add new design assumptions in the engine, or data-only assumptions in `src/ui/assumptions/dataItems.ts`.
- The A4 report groups consecutive floor uses and reconciles whole-m² rounding to the total GFA. Add rules/checks to the engine, not to the PDF markup. The report prints the same sheet as the preview using CSS; long studies are fitted to the printable area.
- The sun controller has a separate latest-wins worker; time updates reuse static map layers, and only the latest pending moment is computed. Date presets and custom dates are Bangkok local time (UTC+7). Neighbours are represented as footprint prisms within 250 m of the plot bounds; this is approximate, especially at low sun angles and for courtyards.
