# Plot envelope study: Bangkok ย.10

**[Open the live tool](https://maddy824.github.io/bangkok-plot-envelope/)** · [Source repository](https://github.com/Maddy824/bangkok-plot-envelope)

A concept-stage feasibility tool for developers evaluating land in Bangkok's high-density residential zone ย.10. The shipped data covers central Sukhumvit, not every ย.10 polygon in Bangkok.

## Start a study

1. Draw or enter a plot, or choose the Soi Phrom Chit example.
2. Check the mapped road widths and frontage; select condominium, office or hotel.
3. Review clause-linked rules, the 3D envelope, design options, floor schedules and checklists (Passes / Needs a check / Fails).
4. Explore assumptions, rule switches, width sensitivity and the Bangkok-time sun/shadow study. Share the current settings by URL or print the A4 study as PDF.

The compact **Concept screening** summary stays above the study tabs: the modelled FAR cap, its basis and the fitting schemes update together. Select a scheme there to open it. New plots are framed with their 3D volumes; the camera yields to manual navigation.

The gold volume models setbacks and height planes in the surrounding mapped buildings. Switch between the **low-rise** regime (roof deck below 23 m and gross GFA below 10,000 m²) and **high-rise / extra-large** regime (6 m from every boundary, including podium and basement). Numeric and eligibility rules constrain concepts, not the gold geometry. The displayed top may be a massing cutoff, not a legal height limit. Selecting a scheme shows the envelope that actually generated its floors, even in a rule-off study. Comparing the other volume temporarily hides the scheme instead of overlaying it on incompatible geometry.

Concept A is a mid-rise; B is a tower on a podium. If B fails, the bounded search tries a garden-oriented C with more open land. If neither fits, it tries shorter stacks and progressively smaller blocks from the generated variants, including below the 10,000 m² extra-large and 2,000 m² large-building parking thresholds. The reduced C states what changed and why; parking, classification and all applicable checks are recalculated. Failed attempts and conditional road-width trials are separate from fitting options. Some plots have fewer than two fitting designs. Gross GFA always includes parking; R13 off excludes parking only from zoning FAR-counted area.

### Example

2,449 m², zone ย.10-4, Soi Phrom Chit (9.5 m registered right-of-way), condo, default unit mix, no bonus or disabled rules:

| Scheme | Gross GFA | FAR | Units | Storeys | Parking provided / required | Open land | Result |
|---|---:|---:|---:|---:|---:|---:|---|
| A · Mid-rise | 9,547 m² | 3.90 | 134 | 7 | 89 / 80 | 1,021 m² | No failed checks |
| C · Garden mid-rise | 5,786 m² | 2.36 | 75 | 6 | 61 / 49 | 1,450 m² | No failed checks |
| B · Tower | 19,594 m² | 8.00 | 277 | 20 | 183 / 164 | 1,016 m² | Fails R24 |

C leaves about 429 m² more open land than A. A direct trial of a 10 m road (centreline fixed) gives B 19,594 m², FAR 8.00, 278 units, 20 storeys, 63 m top; R24 passes but R23/R25 need boundary verification. This is not a permit finding.

On the same example with all rules on:

| Type / scheme | Gross GFA | FAR | Rooms | Storeys | Parking provided / required | Open land | Result |
|---|---:|---:|---:|---:|---:|---:|---|
| Office A | 7,643 m² | 3.12 | — | 5 | 101 / 74 | 845 m² | No failed checks |
| Office C | 4,358 m² | 1.78 | — | 4 | 69 / 37 | 1,326 m² | No failed checks |
| Office B | 19,594 m² | 8.00 | — | 20 | 230 / 208 | 1,016 m² | Fails R24, R8a |
| Hotel A | 9,109 m² | 3.72 | 129 | 6 | 101 / 76 | 845 m² | Fails R8b |
| Hotel C (reduced A) | 6,165 m² | 2.52 | 64 | 4 | 101 / 52 | 845 m² | No failed checks |
| Hotel B | 19,594 m² | 8.00 | 303 | 20 | 183 / 164 | 1,016 m² | Fails R24, R8b |

Hotel C keeps A’s footprint and removes two storeys to stay within the 80-room use-size limit (R8b). The tower attempts remain visible as rejected concepts.

### Road-facing sides

The side selectors support Automatic, a nearby mapped public road, or No road. Specific choices require measured adjoining stretches; unsupported assignments are refused. All measured frontage still governs the geometry and road eligibility, even when a manual label omits it. Conflicting choices disclose that the mapped road still limits the side and affected passing checks become Needs a check (independent size/station eligibility can still pass). Width sensitivity reverts a previously supported choice to automatic only in narrower samples where that stretch disappears. Reset to Automatic to clear the assumptions.

## Run locally

```bash
npm install
npm run dev              # http://localhost:5173
npm test
npm run build           # dist/, GitHub Pages base path
npm run preview         # http://localhost:4173/bangkok-plot-envelope/
E2E_PORT=5190 npm run e2e
```

Node 22+; WebGL2 for the 3D map. The study can still be calculated from coordinates or the example without the map. If the graphics context is lost after loading, the study numbers stay available and the map requires a reload even if the graphics context returns. Browser tests use system Chrome. All 612 unit tests and the production build pass (5 Dec 2026). All 101 browser tests passed on one Mac with system Chrome.

## Sources and implementation

- [Rules and legal sources](RULES.md): 2013 Bangkok Comprehensive Plan, Building Control Act, ministerial regulations 7, 33 and 55, Bangkok ordinance 2001. The [rule registry](src/engine/rules.ts) separates rule parameters from design assumptions.
- [Site data](docs/DATA.md): 20,052 OpenStreetMap building footprints, 4,097 road ways, BMA zoning and registered road widths, OpenFreeMap basemap. Shipped static GeoJSON; no runtime Overpass or BMA lookup. Estimated heights and width sources are disclosed. [Attribution](public/data/ATTRIBUTION.md).
- [Engine](src/engine/): local ellipsoidal metric frame, outline validation, per-stretch Clipper2 setbacks, governing height planes, bounded massing search and checks. [Workers](src/worker/) perform site lookup, calculation and slower analyses off the main thread; a separate worker computes shadows. [UI](src/ui/) uses MapLibre, deck.gl and terra-draw.
- [Ground-truth comparison](docs/ground-truth/GROUND-TRUTH.md), [extension guide](docs/EXTENDING.md), [plan](PLAN.md), [decision log](DECISIONS.md), [review notes](AI-NOTES.md).
- `npm run prefetch` rebuilds site data from external sources; not required to run the study.

## Limits

- Shared links made before 5 Dec: if one saved road-side choice no longer matches a side, all side choices in that link are dropped with a warning. A link that selected a scheme under a different volume may open with that scheme hidden until it is selected again.
- Concept-stage only, not legal advice or a surveyed boundary. No cadastre. Verify the official zone map, widths, public-road status and onward access. Other zones and unmapped plots are unsupported; zone shares of at least 1% in another zone or total mapped coverage below 99% are refused.
- Plot area 100–50,000 m², at most 200 corners; no self-crossings. Public roads through the plot are refused; overlap with mapped uncovered water warns, and ≥99% water overlap refuses the plot. Unregistered OSM service lanes are assumed private. Road right-of-way overlaps are warned about, and covered waterways are flagged, not set back from.
- Open-land planting, floor heights, daylight depth, room/unit mix and parking efficiency are assumptions. Floor usability (minimum width, narrow wings and appendages) is not checked. For example, a 7 × 600 m plot can yield a fitting hotel with floors under 1 m wide. Two screening attempts were dropped because they refused ordinary buildings depending on rotation or a small leftover piece. Detailed layouts may yield less usable area. Underground floors are not designed. Parking follows area/count formulas; actual bays, aisles, driveways, fire stairs and detailed fire-lane layout are not modelled. R25 screens access width including narrow necks.
- Special-area ordinances, airport height surfaces and EIA determination are not checked. The commonly cited EIA threshold is unverified and only a warning. R31 checks the legal unit-size minimum, not bedroom layout. Unit and room counts pool main-use area, but a type larger than the largest connected gross main-use floor plate is excluded without redistributing its share. This is only an area upper bound; it does not prove units fit individually or can be packed into separate floors.
- Massing is a bounded search, not proof of global maximum, exact capacity invariance under physical rotations of a plot or monotonic floor area as road widths change. Only exact duplicate and closing vertices and intermediate points within 1 µm of their neighbours’ segment may be removed; real short edges and chamfers remain. The search uses a canonical start and winding, but zone coverage, map lookups and outline validation use the drawn land. Extra vertices may still change numeric results near clipping, lookup or rule thresholds; nearly collinear rounded outlines may produce different figures. Rule switches and bonuses are scenarios, not exemptions or approvals.
- Seven-decimal drawing-coordinate rounding can split a nearly collinear cleaned side after an unrelated corner edit; its saved manual choice can be lost. Check and reselect the frontage after such an edit. Choices are not transferred onto newly split sides. Older links retain a frontage choice only if its physical segment still exists under conservative cleaning; otherwise the link reports the discarded choices and automatic detection applies.
- Clear removes the plot, custom road widths and manual side choices; other non-default study settings are listed and can be reset. Back/Forward traverse plot placements, removals and building type changes, not individual edits. Shared links restore the selected envelope (including deliberate comparisons), scheme visibility and an open sun study’s date and time, but not the camera or unapplied coordinate drafts. Unusable settings are named with their fallback; an empty or unparseable road-width override retains the mapped width. Draft coordinates survive phone tab changes until the plot changes.
- Sun/shadow is approximate: footprint prisms, estimated neighbour heights and a 250 m neighbour search, not a certified daylight analysis.
- Detailed look starts on with a graphics chip and off with software rendering; it drops to plain massing if frames run late while moving, and stays available by manual choice. It is illustrative only: facade divisions, materials, roof treatment and trees do not enter the study or its shadows; planting is limited to clear mapped open land. Large views simplify to bands, and slow automatic detail falls back to plain massing.

- Rule switches: every disabled rule is labelled **Not checked** in the study and report. Single-rule and paired restriction relaxations retain and recheck a better-fitting option from the stricter search; for larger sets the fallback search is bounded to the baseline and single-rule alternatives. R19/R20 off relax the A search, not the actual high-rise/extra-large classification; remaining R23/R24 and other applicable checks still apply. With R3 and R26 off, nominal base FAR 10 (up to FAR 12 with the enabled 20% bonus) is an explicitly disclosed modelling search/coverage limit, not a legal cap. Width sensitivity labels a tower that clears the enabled road/setback checks with any of those checks off as counterfactual, not confirmed. The parking-exclusion assumption checks the same-mask/podium R13 trial before claiming any fitting gain; a full search may find other alternatives. R10 and R18 grant allowances, so switching them off can tighten the result. R27 off removes the water setback mask; the independent water-overlap diagnostic remains. Treat these studies as counterfactuals, never permitted schemes.

## Performance

Latest live production measurements, 6 Dec 2026, 01:31–01:34 IST, commit ba81a1b, on a Mac that was also running other work. [Measurement script](scripts/measure-perf.mjs); [real GPU data](docs/perf-live-real.json) and [SwiftShader data](docs/perf-live-swiftshader.json). Chrome 1440×900, fresh context, cold HTTP cache, 4× CPU slowdown, actual mouse drawing, 180° orbit over 6 s at 60° pitch.

| Run | GPU | First map (ms) | First envelope (ms) | Orbit p95 (ms) | Huge plot: longest observed long task (ms) | Huge plot frames (~1.8 s) |
|---|---|---:|---:|---:|---:|---:|
| 1 | Apple M4 Max | 1,209 | 427 | 16.8 | 59 | 74 |
| 2 | Apple M4 Max | 1,748 | 439 | 16.7 | 64 | 72 |
| 3 | Apple M4 Max | 1,183 | 443 | 16.8 | 55 | 74 |
| 1 | SwiftShader | 2,982 | 452 | 50 | 58 | 60 |
| 2 | SwiftShader | 2,216 | 469 | 50 | 61 | 58 |
| 3 | SwiftShader | 2,452 | 472 | 33.4 | 60 | 55 |

SwiftShader orbit averaged 28.6, 30.2 and 30.5 fps; real GPU hit the 60 Hz display cap. Software-rendered orbit timing varies between sessions (p95 33–50 ms). The first envelope reads higher than in earlier measurements partly because the machine was busier: with the previous build and this one measured side by side under the same load, this one was about 30 ms slower to the first envelope on the real GPU. The near-50,000 m² plot formerly stalled the main thread for 0.6–3 s; these runs record a longest task of at most 64 ms, all below the browser test's 200 ms guard. Neither CPU throttling nor software rendering proves performance on a real low-end laptop or phone. Older measurement files in docs/ are historical snapshots.
