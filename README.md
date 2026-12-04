# Plot envelope study: Bangkok ย.10

**Live tool:** https://maddy824.github.io/bangkok-plot-envelope/  
**Repository:** https://github.com/Maddy824/bangkok-plot-envelope

A browser tool for a developer weighing a plot in Bangkok's high-density residential zone ย.10. The shipped site data covers central Sukhumvit only, not every ย.10 polygon across Bangkok. Draw a plot in that mapped area and the tool shows:

- **the rules that apply**, each with its source clause and primary-source link where available (FAR, open-space ratio, road and boundary setbacks, the 2:1 height plane, high-rise / extra-large eligibility, parking). Numeric and eligibility rules constrain the concepts, not the gold geometry;
- **the buildable envelope** in 3D on the real site among the surrounding buildings, for both regimes: *roof deck below 23 m and gross GFA below 10,000 m²* (2–3 m side setbacks), and *high-rise or extra-large at either threshold* (6 m from every boundary, podium and basement included). The displayed top can be a massing cutoff, not a legal height cap;
- **design options**, a mid-rise (A) and a tower on a podium (B) where B fits. Where the tower fails, try a distinct lower, garden-oriented mid-rise (C) with additional open land; show the rejected tower separately with a road-width threshold scenario when applicable. Each has a checklist (Passes / Needs a check / Fails) and reconciled floor rows. Gross GFA always includes parking; switching R13 off excludes parking only from zoning FAR-counted area;
- **Assumptions**, ordered by impact, with the source, the current value and what changes if it is wrong; a live condo unit-mix editor changes unit counts and parking requirements;
- **Sun and shadow**, with a Bangkok-time slider, calendar date and seasonal presets, showing scheme (or envelope) and neighbouring-building shadows; calculations run in a separate worker, with estimated heights and a 250 m neighbour search;
- **Share study**, a printable one-page A4 summary of the map and selected envelope, all shown schemes with grouped floor schedules and checklist, clause-referenced rules and assumptions, plus a live link.

Change the plot, road-facing sides, road width or the building type (condominium, office or hotel) and everything recomputes at once, without reloading. Switching a rule off shows how much it costs. Plot, type, rule switches, road widths, manual frontage choices and unit mix survive reload in the URL hash.

**Road-facing sides:** In Plot and road, use the side selectors to keep automatic detection, choose a nearby public road or mark a side as No road. The numbered sides show their outward direction and length, with teal map markers for road-facing sides and a blue highlight on hover or focus. A specific manual road choice must have a measured adjoining public-road stretch; otherwise the study is refused. No road and a choice of one adjoining road are labels, not a way to remove mapped frontage: every adjoining stretch still limits R14 and R17/R18 (and R23), and R8a/R8b/R24 consider them all. If a choice leaves out any mapped frontage, the selector says “the mapped road still limits this side”, and affected road checks that would pass become Needs a check (genuine failures remain failures; R8a/R8b stay passing if size or station proximity independently qualifies the scheme). Reset to automatic to clear the assumptions. Changed sides lose their choices, while untouched sides normally retain them even when a corner edit rounds coordinates to the drawing precision (7 decimal places; see the known limit below). Width sensitivity tests revert a previously supported choice to automatic only for samples where the selected road no longer adjoins; other choices stay in effect and the actual study still refuses unsupported assignments. The report and shared link retain the assumptions.

**Default example (2,449 m², Soi Phrom Chit 9.5 m ROW):** A 9,547 m² (FAR 3.90, 134 units, 7 storeys); C 5,786 m² (FAR 2.36, 75 units, 6 storeys, about 429 m² more open land). Neither has a failed modelled check. B 19,594 m² (FAR 8.00, 277 units, 20 storeys) fails R24; a direct trial at 10 m yields 19,594 m² but R23/R25 still need boundary verification. The trial is conditional, not a permit finding.

The law and its sources are in [RULES.md](RULES.md). The plan and the calls made are in [PLAN.md](PLAN.md) and [DECISIONS.md](DECISIONS.md), and known AI pitfalls are in [AI-NOTES.md](AI-NOTES.md).

## Run it

```bash
npm install
npm run dev            # http://localhost:5173
npm test               # unit tests: rules, geometry, envelopes, schemes
npm run build          # production build into dist/, base path /bangkok-plot-envelope/ for GitHub Pages
npx vite preview       # serves the build at http://localhost:4173/bangkok-plot-envelope/
E2E_PORT=5190 npm run e2e   # Playwright smoke test in system Chrome; refreshes docs/screens/
npm run prefetch       # re-downloads site data into public/data/ (OSM via Overpass, BMA services)
```

Requires Node 22+ and a browser with WebGL2.

Post-audit verification: 413 unit tests in 42 files and the production build pass; 43 browser tests in 7 spec files, including the updated scheme and report assertions. The local browser run could not start the development server (loopback listen permission denied).

## How it works

| Part | Where |
|---|---|
| Every legal number, with clause, source and confidence (one data file) | [src/engine/rules.ts](src/engine/rules.ts), traced to RULES.md by a test |
| Design assumptions (floor heights, slab depth, efficiency), kept apart from the law | `ASSUMPTIONS` in [src/engine/rules.ts](src/engine/rules.ts) |
| Local metric projection (ellipsoidal tangent plane, ~1 mm at plot scale) | [src/engine/geo.ts](src/engine/geo.ts) |
| Outline validation (self-crossing, self-touching, tiny, huge) | [src/engine/polygon.ts](src/engine/polygon.ts) |
| Which plot edges face which road | [src/engine/frontage.ts](src/engine/frontage.ts) |
| Per-edge setbacks: mitred no-build zones per edge, subtracted from the plot (Clipper2) | [src/engine/setbacks.ts](src/engine/setbacks.ts) |
| Height planes, including which road governs on corner plots | [src/engine/heightPlane.ts](src/engine/heightPlane.ts) |
| Exact envelope solid (tiers, sloped roof, walls) | [src/engine/envelope.ts](src/engine/envelope.ts) |
| Schemes A, B and the fallback C, and their checklists | [src/engine/designs.ts](src/engine/designs.ts) |
| A4 print preview and browser PDF | [src/ui/report/](src/ui/report/) |
| Assumptions and unit mix | [src/ui/assumptions/](src/ui/assumptions/), [src/engine/assumptions.ts](src/engine/assumptions.ts) |
| Sun and shadows | [src/ui/sun/](src/ui/sun/), [src/engine/shadow.ts](src/engine/shadow.ts) |
| Map, drawing, panels, 3D layers | [src/ui/](src/ui/) (MapLibre GL 6, deck.gl 9 interleaved, terra-draw) |

## What we tried to break

A hostile-review pass: each attack run through the real UI (`window.__app.setPlot`, mouse drawing, typing) and directly against `computeSite` / `computeLimits` / `computeWidthSensitivity`. Engine tests are in [src/engine/break.test.ts](src/engine/break.test.ts) and [src/ui/hash.test.ts](src/ui/hash.test.ts); UI tests in [e2e/break.spec.ts](e2e/break.spec.ts).

| Attack | Before | Now | Test that guards it |
|---|---|---|---|
| Plot straddling ย.10 and another zone; straddling two ย.10 sub-zones | Refused with the shares (e.g. "72% in ย.10-9, 27% in ย.9-24"); two ย.10 sub-zones only noted. In this data, zone lines follow roads, so a real straddle also crosses a road. | Unchanged. Weak: a 1% sliver of another zone (map-precision noise) also refuses the plot. | `straddling ย.10 and ย.9 is refused with the shares` |
| Interior lot; flag lot with a 4 m strip | Interior: "no edge faces a public road". Flag lot: computes; the tower fails R24 (frontage < 12 m) | R25 now also needs a check if the high-rise building cannot be reached through the required 6 m lane (e.g. a 16 m frontage head connected to the rear lot by a 4 m neck). Detailed fire access is not designed. | `a road through the middle is refused; an interior lot has no frontage` |
| Road through the middle; plot overlapping the right-of-way | Through: refused. Overlap: computes with a warning, setbacks measured from the road boundary inside the plot. **But any OSM service lane through a block refused the plot**, so no real block near 50,000 m² could be studied | An OSM `service` lane that is not in the BMA register is treated as a private lane: a warning, and it is left out. Registered roads and sois are still refused | `a lane through the plot` (3 tests) |
| Huge plot (> 50,000 m²) and one just under (48,825 m²) | Over: refused. Under: refused by the service-lane problem above | Over: refused. Under: computes in a worker; earlier 0.6–3 s main-thread stalls are absent in the latest recorded live runs (longest task 57 ms real GPU, 51 ms software; see Performance). The browser test guards against any main-thread task over 200 ms | `huge plot just under the cap stays responsive; over the cap is refused` |
| 200 `setPlot` calls in a loop, type, width and rule toggles | No crash; the final result matched the final input. **But the "What limits this plot" ranking for the previous plot was painted for one frame next to the new plot** | Lazy results are tied to the input they were computed for; an old one is never shown | `200 rapid plot edits…`, `lazy analyses never show a result computed for the previous plot` |
| Self-crossing outline by mouse; repeated clicks on one corner; 3-point sliver; waterway; outside the data; outside Bangkok | Crossing click refused with a message; sliver "too small"; outside: "covers ย.10 only". A repeated click on the last corner finishes the outline (terra-draw convention), so the plot can have fewer corners than clicked | Unchanged; a drawing message is now also shown on the first screen | `drawing with the mouse` (2 tests), `a valid plot outside Bangkok…`; waterways: `waterway.test.ts` |
| URL hash: garbage, NaN corner, huge numbers, very long | Garbage ignored silently; **one NaN corner silently dropped, changing the plot**; a 10,000-corner hash froze the page for 3.4 s per engine run; **`off=%25` threw at boot: blank page** | Bad plots are refused whole with a message on the first screen; > 200 corners refused in the link and in the engine (`too-many-vertices`); malformed escapes are tolerated | `hash.test.ts` (16 tests), `URL hash tampering` (6 tests), `very long outline…` |
| Road width 0, negative, 1e9, empty, text | Silently clamped to 2–80 m. A 0 typed by mistake became 2 m, which could cut the plot off from its road ("no frontage") | Out-of-range entries are refused with a reason and the last valid width is kept; empty reverts; letters cannot be typed | `road width input` (5 tests) |
| Width sensitivity non-monotonic (B: 13,999 → 11,863 m² at 10 → 10.5 m) | Earlier fixed on the example plot. **On a guessed-width soi, the tower failed at 12.5–13.5 m but passed at 12 and 14 m**: the variant search stopped at the first variant to reach the FAR cap even if it failed R32 (roof square) | Search stops early only for a passing variant within 0.2% of the cap; it retains usable lower floors when the top roof has no rescue square. The current example at 10 and 10.5 m reaches about 19,594 m² in both cases. R23/R25 still need a check because the ROW overlaps the plot, and setback space can shrink as the ROW grows. The bounded massing search is not a guarantee of global optimality. | `width sensitivity on the example plot`, `scheme B variant search … at 12.5 m` |
| Numbers that don't add up | Floor table total = GFA = headline, checked by `checkDesignInvariants` and the smoke test | The on-screen and report rows use largest-remainder whole-m² rounding against the same authoritative scheme GFA, even when grouped floating-point sums straddle a half-integer. Unit allocation fits actual net area, and parking advice respects each usable scheme’s 2,000 m² exemption. | `index.test.ts`, `smoke.spec.ts` |

Not handled:
- Special-area ordinances (e.g. height controls near palaces, the river, or embassies).
- Airport approach heights (Don Mueang / Suvarnabhumi surfaces).
- The EIA threshold (R33): the notification's threshold was not read from the source, so the commonly quoted "≥ 80 units or ≥ 4,000 m²" is only an unverified flag ("Needs a check"), never pass/fail.
- Covered waterways: listed and flagged, not set back from.
- Detailed fire-lane layout, swept paths and low-rise fire access; R25 now screens high-rise access width through narrow plot necks.
- Parking bay, aisle and driveway geometry (R30), and actual fire stairs / egress layout (R32; the roof rescue square is checked).
- Plots that straddle zones are refused, not split per zone.
- Road widths come from the BMA register or a class default; a wrong register width can't be detected.
- Known frontage editing limit: seven-decimal drawing-coordinate rounding can split a nearly collinear cleaned side when an unrelated corner is edited. Its saved choice can then be lost; check and reselect the frontage after such an edit. Choices are not transferred to newly split sides automatically.

## Site data and sources

| Data | Source | Licence |
|---|---|---|
| Building footprints and heights (20,052 in central Sukhumvit) | OpenStreetMap; heights from `height`, else storeys × 3.2 m, else estimated from footprint size (shown lighter) | ODbL |
| Roads | OpenStreetMap | ODbL |
| Road right-of-way widths | Bangkok Metropolitan Administration road register (`ROAD_BMA`, field `ROAD_WIDTH`); otherwise a default by road class, always shown and editable | No licence stated; © BMA |
| Zone boundaries (2013 Bangkok Comprehensive Plan) | BMA City Planning and Urban Development Dept GIS | No licence stated; © BMA |
| Basemap | OpenFreeMap (OpenMapTiles schema) | ODbL data |

Legal sources: the Bangkok Comprehensive Plan ministerial regulation of 2013, the Building Control Act 1979 with ministerial regulations 7, 33 and 55, and the Bangkok Building Control Ordinance of 2001. Full citations are in [RULES.md](RULES.md); data details are in [docs/DATA.md](docs/DATA.md) and [public/data/ATTRIBUTION.md](public/data/ATTRIBUTION.md).

This is a concept-stage feasibility tool, not legal advice. What it does not check is listed under "Not handled" above.

## Performance

Measured with [scripts/measure-perf.mjs](scripts/measure-perf.mjs). Each run used Chrome 1440×900, a fresh browser context with the HTTP cache disabled (cold cache), and **4× CPU slowdown** via the DevTools protocol. The plot was drawn with real mouse clicks and closed by clicking its first vertex. The orbit was a 180° camera turn over 6 s at 60° pitch. Raw output: [docs/perf.json](docs/perf.json) (local production build via `vite preview`) and [docs/perf-live.json](docs/perf-live.json) (the live GitHub Pages site).

Latest, live site, Fri 4 Dec 21:40 IST (commit 64efeb0). Two GPU modes, because this machine's GPU flatters the frame times: **real** is the Apple M4 Max; **software** is Chrome's SwiftShader renderer (`--gpu swiftshader`), a pessimistic stand-in for a weak laptop GPU. Raw output: [docs/perf-live-real.json](docs/perf-live-real.json), [docs/perf-live-swiftshader.json](docs/perf-live-swiftshader.json).

| Run | GPU | Time to first map | First envelope | Orbit frame time p95 | Huge plot (≈50,000 m²): longest main-thread task, frames in 1.8 s |
|---|---|---|---|---|---|
| 1 | real | 1,853 ms | 474 ms | 16.8 ms (60 fps) | 50 ms, 66 |
| 2 | real | 1,683 ms | 380 ms | 16.7 ms | 50 ms, 66 |
| 3 | real | 1,560 ms | 430 ms | 16.7 ms | 50 ms, 66 |
| 1 | software | 2,777 ms | 658 ms | 33.4 ms (≈34 fps) | none over 50 ms, 57 |
| 2 | software | 3,156 ms | 624 ms | 33.4 ms (≈35 fps) | 50 ms, 59 |
| 3 | software | 2,804 ms | 626 ms | 33.4 ms (≈31 fps) | none over 50 ms, 57 |

What changed since the earlier table: the huge plot used to freeze the page for 0.6–3 s; it now computes in a worker with no main-thread task over about 60 ms. On the software GPU the orbit went from about 24 fps to about 31–35 fps once a canvas resize during automatic plot fitting was removed. The first envelope is about 2× slower than before the worker move (about 190 ms then, 380–470 ms now on the real GPU) because the result now crosses a worker boundary and the worker loads its own copy of the site data; warming the worker at load brought it down from about 400 ms locally to 330 ms, and it is still the slowest step a user feels.

Earlier (Fri 4 Dec afternoon, engine on the main thread, real GPU only):

| Run | Where | Time to first map | First envelope after closing the plot | Orbit frame time p95 (mean) |
|---|---|---|---|---|
| 1 | local build | 1,182 ms | 188 ms | 16.8 ms (16.7) |
| 2 | local build | 1,115 ms | 225 ms | 16.8 ms (16.7) |
| 3 | local build | 1,092 ms | 203 ms | 16.8 ms (16.7) |
| 1 | live site | 1,864 ms | 191 ms | 16.8 ms (16.7) |
| 2 | live site | 1,199 ms | 193 ms | 16.8 ms (16.7) |
| 3 | live site | 2,047 ms | 193 ms | 16.7 ms (16.7) |

First slice (same method, local build): first map 1,177–1,815 ms, first envelope 338–1,122 ms, orbit p95 16.7–16.8 ms.

Caveats:
- The CPU was slowed down, but the GPU was this machine's Apple M4 Max, much stronger than a typical laptop's, so the frame times are optimistic. 16.7 ms is the 60 Hz display cap, i.e. no dropped frames.
- The engine takes about 9–10 ms per recompute on the example plot (including the conditional road trial), and about 36 ms on a wavy 40-vertex two-road test plot, unthrottled. Live editing of complex outlines on a slow laptop is estimated at about 145 ms per update (36 ms × 4), roughly 6–7 updates a second; not measured on a real low-end laptop. The limits ranking (about 50 ms) and width sensitivity (30–80 ms) run after a short pause, not on every edit.
- Near the 50,000 m² limit, a whole-block plot used to stall the main thread for 0.6–3 s; since the worker move it does not (table above, and the browser test that fails on any main-thread task over 200 ms).
- First-load JS is about 430 KB gzipped (was 721 KB); the renderer, the sun study and the share study load on demand. Site data is about 0.85 MB gzipped.
- Not measured on a real low-end laptop or phone; SwiftShader is a stand-in, not proof.
