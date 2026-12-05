# AI-NOTES

A running list of things an AI is likely to get wrong in this domain, and mistakes made during implementation and corrected, with how each was caught. Feeds part 4 of the submission ("what did the AI miss").

## Domain: what an AI would likely get wrong

| # | Likely mistake | Reality | How it was caught |
|---|---|---|---|
| 1 | "Bangkok's new comprehensive plan is in force." | Still a draft on 4 Dec 2026 (posting ended 9 Nov 2026, ~5,000 petitions, expected late 2027). The 2013 plan stays in force under TPA 2019 s.111. | Agent read TPA s.111 and dated news; BMA's GIS still serves the 2013 plan. |
| 2 | Mixing draft and current zone codes. | The draft renumbers: its "ย.10" is orange with FAR 5.5; the current ย.10 is brown with FAR 8. Recent press often quotes draft numbers. | Compared the draft summary table with the 2013 text. |
| 3 | "OSR 4% means 4% of the plot is open." | OSR is open land ÷ **total floor area**: at FAR 8, 4% means **32% of the plot**. | Read the definition in CP56 ข้อ 4 (spot-checked by me in the Thai text). |
| 4 | Counting podium or roof gardens as OSR open space. | OSR open space must be uncovered **land**; at least half of it permeable and planted. | CP56 ข้อ 4 and ข้อ 17 (๒). |
| 5 | "Height ≤ 2 × road width." | Height at **each point** ≤ 2 × horizontal distance to the **far boundary** of the nearest road: a sloped plane. Setting back raises the limit. | MR55 ข้อ 44 text (spot-checked). |
| 6 | "Setbacks are always from the road centreline." | Only for roads < 10 m (and the 3 m rule under 6 m). For 10–20 m roads it is W/10 from the road boundary; above 20 m, 2 m. | MR55 ข้อ 41 / BMA44 ข้อ 50. |
| 7 | High-rise = taller than 23 m, measured to the top. | **≥ 23.00 m**, measured from ground to the **roof-deck floor**. The 2× height plane, by contrast, measures to the highest point. | MR33 ข้อ 1 vs MR55 ข้อ 44. |
| 8 | Applying the 6 m high-rise setback only to the tower floors. | MR33 ข้อ 4: **every part** of a high-rise or extra-large building, above and below ground, 6 m from roads and neighbours. The podium and basement move in too. | MR33 ข้อ 4 text; this is what makes "mid-rise vs tower" the key design fork. |
| 9 | "Open space is 30% of the plot" everywhere. | MR55 ข้อ 33 bases it on the building's largest floor; the Bangkok ordinance and MR 33 use plot area. In Bangkok the stricter plot basis applies. | BMA44 ข้อ 52 (spot-checked) vs MR55 ข้อ 33. |
| 10 | "The Bangkok ordinance replaces MR 55 in Bangkok." | It supplements it (BCA s.10(1)); apply the stricter. Only area ordinances under s.10(2) override. | BMA44's own stated rationale. |
| 11 | FAR depends on road width in the zoning plan. | Not in the 2013 plan. Road width only gates uses (e.g. offices > 10,000 m² operating area in ย.10 need a ≥ 12 m road or a station within 500 m) and drives building-law setbacks and height. | CP56 ข้อ 8–36. |
| 12 | Condos get the transit or public-open-space FAR bonus. | Those (ข้อ 53–54) are for public buildings only; condos can use affordable housing, water retention, energy certification; +20% combined cap. | CP56 ข้อ 50–57 with MR55's definition of อาคารสาธารณะ. |
| 13 | Station distance measured from the station centre. | From the **platform boundary** (CP56 ข้อ 37). | Clause text. |
| 14 | Citing MR 41 for parking ratios; "1 space per unit". | Ratios are MR 7 / BMA44 ข้อ 84; 1 per unit only for units ≥ 60 m²; large buildings also need 1 per 120 m² (the larger governs). | Clause text. |
| 15 | "Waterway setback is 6 m." | 3 m (< 10 m wide), 6 m (≥ 10 m), 12 m (lakes, sea). | MR55 ข้อ 42. |
| 16 | Quoting the condo EIA threshold (80 units / 4,000 m²) as fact. | Not verified: the 2023 ONEP notification is in force but its PDF was unreachable. Shown as an unverified flag only. | The BCA agent admitted it came from memory. |
| 17 | Trusting FAR/OSR fields in the official BMA zoning GIS. | Wrong for พ.3-16, ย.9-4 and ศ.2 (OSR "75" for 7.5). Read the zone code; take numbers from the regulation. | Agent cross-checked every polygon against the regulation text. |
| 18 | "OSM has road widths" or "the gap between buildings ≈ road width." | 0 `width` tags on 1,115 central ways; Soi 23's median building gap is 58.8 m vs a 12 m right-of-way. Use the BMA register `ROAD_WIDTH` (earlier register probe: 76% filled; shipped OSM ways with matched width: 779 of 4,097); not `RC_RWIDTH` (all zeros). | Measured with Overpass and BMA services. |
| 19 | "Overpass is fine for a live app." | 502 "at capacity" on 3 of 4 tries today; policy discourages app use. Prefetch. | Measured. |
| 20 | "Microsoft footprints have heights" / "Google Open Buildings has no Thailand heights." | Microsoft: height −1 everywhere in Bangkok. Google 2.5D does cover Thailand but caps at 100 m and reads towers 20–50% low. | Measured against OSM heights in Asok. |
| 21 | Computing FAR with `@turf/area` or Web Mercator metres. | +0.37% and +6.6% area error in Bangkok; a local ellipsoidal tangent plane is within 1 mm. | Measured against geodesic ground truth. |
| 22 | Per-edge setbacks with Clipper's delta callback, butt-ended strips, or `turf.buffer(-d)`. | Callback is per vertex (skewed); butt strips left a 3 m violation at an acute corner; turf buffer is uniform and collapses. Use mitred per-edge zones subtracted from the plot. | Experiments on an L-shaped and an acute plot. |
| 23 | Using `MapboxOverlay` from `@deck.gl/mapbox` with MapLibre 6. | It reads `map.transform`, removed in MapLibre 6; npm gives no warning. Use `MapLibreOverlay` from `@deck.gl/maplibre`. | Agent read deck.gl source after a bundle test. |
| 24 | Picking "latest" npm versions. | Several latest releases are under two weeks old (maplibre-gl 6.20.0, deck.gl 9.4.2, clipper2-ts 3.0.0, two days old); version sorting picked a 2013 three.js tag and clipper prereleases. | Checked release dates with `npm view`. |

## Process: implementation mistakes and how they were caught

| When (IST) | What happened | How it was caught / fixed |
|---|---|---|
| Fri, before 14:10 | Asked to quote the `start_assignment` warning, I said the tool wasn't available and offered the `get_assignment` text as "the warning". The real tool carried a different, specific warning. | Madhav supplied the tool's text; when the tool loaded I checked its description and the warning matched word for word before starting. |
| Fri 14:10 | Saving the brief "exactly as returned" would have committed the access key, which also appears inside the personal PDF link. | Noticed while writing BRIEF.md; redacted both occurrences, grep-verified, said so. |
| Fri 14:1x (approx.) | First research run lost: four background agents were stopped when the turn ended, before writing files. | Relaunched in the foreground and waited; partial downloads were reused. Lesson: keep long research inside the turn. |
| Fri 14:3x | Agents' own slips (from their notes): wrong Gazette issue number (39 vs 41 ก); assuming a condo ban in ย.10; calling ข้อ 54 a general transit bonus; assuming MR 55 ข้อ 33 uses plot area; quoting the EIA threshold from memory; planning UTM via proj4; the bogus three.js version. | Each was caught by re-reading the clause text or measuring; recorded above. |
| Fri 14:4x | I hadn't checked whether offices are allowed in ย.10 before picking office as the second building type. | Read CP56 ข้อ 17 (๑๐) in Thai: allowed, but > 10,000 m² needs a ≥ 12 m road or a station within 500 m. Added as R8a. |
| Fri 14:4x | While drafting, I wrote a reason for rejecting zone พ.5 ("towers mostly on 30 m+ roads") that no source supported. | Caught on re-read; replaced with a supported reason. |
| Fri 14:4x | Spot-checked the load-bearing clauses myself instead of trusting agent summaries: CP56 ข้อ 4 definitions, ข้อ 17 (๑)(๒) FAR 8 / OSR 4%, MR55 ข้อ 44 (2×), BMA44 ข้อ 52 (30% of plot). All matched. | Grep of the downloaded Thai texts. |
| Fri 15:0x | Background research agents from the planning hour were stopped at the end of a turn and lost their output. | Re-ran them in the foreground; for the build, all four strands ran in the foreground in one turn. |
| Fri 15:0x | The UI agent couldn't load the `design-taste-frontend` skill (blocked by a permission prompt) and applied only `frontend-design`. | Reported by the agent; still open (a polish pass with that skill is pending). |
| Fri 15:0x | The UI agent copied distinctive phrasing from Silicon Bricks' public tool ("comply / to settle") while matching their conventions. | Spotted while reviewing its report; flagged for Madhav in DECISIONS.md. |
| Fri 15:08 | The 3D envelope looked like a spike. My first guess was bad engine geometry. | Dumped the faces: all planar, a correct prism with a sloped roof (31.4 m at the soi rising to 104 m = 2 × (9.5 + 6.2) at the setback line). The spikes were deck.gl PathLayer mitre joints and outlines of the roof triangulation. Fixed in the renderer, confirmed with screenshots from two camera angles. |
| Fri 15:10 | I assumed back-face culling would clean up overlapping translucent faces once faces were oriented. | Wrote a failing test, oriented faces in the engine, enabled culling, and screenshots showed it hid different faces at different bearings. Reverted to no culling; kept the tested orientation. |
| Fri 15:15 | The first perf run timed out. | `vite preview` served at `/` while the HTML pointed at `/bangkok-plot-envelope/` (preview runs the config in serve mode); also an old preview process held the port. Fixed with `isPreview` in the config. |
| Fri 15:17 | The FAR bonus caption (written by the UI agent) said a condo could earn bonus floor area for public open space. | CP56 ข้อ 53–54 bonuses are for public buildings only (RULES R10). Caption corrected. |
| Fri 15:19 | My first README draft said most of the 340 ms envelope latency was panel re-render and layer upload. | Not profiled; reworded as unknown. |
| Fri 15:2x | My first deploy workflow run failed: the timing test passed locally (< 30 ms) but took 45 ms on GitHub's runner. | Read the CI log; made the test take a median of warmed runs with a CI budget. Later the heavier scheme search pushed CI to 114 ms; budget split into a 40 ms local guard and 200 ms on CI, logged as a weakness. |
| Fri 16:0x | The analytics agent reported 8 failing tests; they were the design agent's tests caught mid-change. | Reran the combined suite after both landed: 146/146. Lesson: parallel agents' interim test reports are not evidence. |
| Fri 16:0x | The analytics agent's first limits ranking used the old schemes (baseline 7,161 m²). | Recomputed after integration: R24 costs ~9,960 m² on the example plot, R21 ~530 m². |
| Fri 16:30 | The road-crossing check refused every real city-block plot, because unregistered OSM service lanes cross most blocks. | Break-it pass with whole-block plots; now only registered roads and sois refuse, lanes warn. A check that is "legally strict" can still be wrong about the data. |
| Fri 16:30 | Road width 0 was silently clamped to 2 m (from the first slice), which could detach a plot from its road without telling anyone. | Break-it pass; out-of-range widths are now refused with a reason. |
| Fri 16:30 | Scheme B's variant search kept the first variant that reached the FAR cap even when it failed the 10 × 10 m roof check, so the tower "failed" at 12.5–13.5 m road width but passed at 12 and 14 m. | Found by plotting width sensitivity: a wider road should never make a scheme illegal for no legal reason. Fixed to keep the best variant that passes every check. |
| Fri 16:45 | The UI agent kept Silicon Bricks' distinctive wording in the first slice; I flagged it but did not change it until asked. | Madhav asked for our own identity; replaced everywhere and grep-checked app and README for the borrowed phrases. |

## Round takeover (Fri 4 Dec 18:49 IST)

- The coding agent inherited a report labelled as a one-page study but with a forced appendix (two pages), and its assumptions omitted the site-data items. Reworked the printable layout and shared the assumptions derivation. Updated the browser spec to require exactly one page and all items.
- The coding agent found the hash rounded a 59.999 m² unit to 60 m² and a 0.001% share to zero, changing parking after reload. Added a failing round-trip test first, then removed lossy rounding.
- The coding agent found individually rounded grouped floor areas could differ from the rounded GFA, and the parking assumption still described parking as counted in FAR with R13 switched off. Added tests and corrected both presentation issues.
- The coding agent found seasonal date presets could not select an arbitrary date, and sun-only refreshes rebuilt static massing geometry. Added calendar validation and a tested identity cache; old shadow contexts cannot replace a newer study. Actual browser frame timing and the final printed layout still need supervisor verification; no browser was launched in this sandbox.

## Hardening round (Fri 4 Dec 19:09 IST)

- The coding agent found that startup failure switched the site, analysis and sun workers to main-thread computation, and a silent worker had no deadline. The pre-change channel tests expected that fallback. Replaced them with failing startup/timeout tests first; then removed inline execution, terminated failed workers, and added retry.
- The coding agent found the store still did zone clipping, road/building/water scans, and the assumptions and sun views still scanned neighbouring buildings on the main thread. A source-boundary test failed before the changes; moved context lookup into the workers and added a test for the static-data cache across worker restarts.
- The coding agent found that the zone check accepted a plot with only 80% mapped coverage and an empty overlap list could fall back to its centroid. Added failing engine tests before fixing both while retaining the existing 1% zone tolerance.
- The coding agent found the water check ran after the no-frontage early return: a plot entirely in water could only receive the road error. A failing waterway test reproduced this even with R27 switched off. Moved the water check earlier; fully submerged plots are refused, partial overlap still warns.
- The supervisor's 390 × 844 and desktop review caught the previous sun overlay hiding the map and the projected scheme caption being clipped. The coding agent replaced those with a slim bar, details in the study panel and a wrapping caption; added browser geometry assertions. Browser execution and visual verification remain with the supervisor.
- The coding agent initially wrote a boundary guard that also rejected a harmless type-only import; the full test run exposed that false positive. The guard now excludes type-only imports. A pre-existing shadow timing test also failed once at 16.28 ms versus a 15 ms budget; the unchanged test passed on subsequent full runs.
- The coding agent found that a malformed site-data FeatureCollection containing a null feature threw while assigning feature IDs, bypassing the partial-data warning. Failing loader tests reproduced this and a hanging request; added top-level feature/geometry validation and an abort deadline that retains successful files.

## Laptop performance round (Fri 4 Dec 19:25 IST)

- The coding agent found that the existing engine warm-up did not send site data, leaving the first study to clone about 6.9 MB of nested GeoJSON. Tests for early preparation, transferable buffers and the detached-buffer restart path preceded the change. The coding agent's initial quality sampler required six late frames out of eight, which missed the alternating 33/50 ms cadence of the measured software-GPU run; a failing replay test caught it, and the threshold is now four.
- The coding agent measured the Node transport and render-work proxies, not browser latency or GPU speed. MapLibre already batches context extrusions per tile and culls off-screen tiles; no replacement geometry or changes to calculation accuracy were made. Later live runs measured both GPU profiles; see README Performance for the current measurements.

## Independent correctness review (Fri 4 Dec 19:47 IST)

- After the coding agent's own tests passed, an independent review reproduced eleven correctness bugs against RULES.md: actual-area R24 threshold, actual road-boundary clearance, disconnected sides, unknown road continuity, interior height maxima, duplicated road planes, public/private classification after width edits, impossible tower claims, inconsistent FAR displays, small-building R14 setbacks, and exact threshold precision. The coding agent reproduced all eleven with twelve failing regression tests before changing production code, fixed them and added positive/negative network and whole-building setback checks. The mapped ground-truth cases were re-run; recorded verdicts remain unchanged, but several plane maxima and scheme areas differ. At that review the example read FAR 3.86 / 7.93 with B failing R24. Concurrent full-suite runs intermittently exceeded the unchanged wall-clock latency guards (including the untouched shadow calculation); the suites now run serially to measure engine latency without sibling-suite CPU contention.

## Intermittent rendering performance follow-up (Fri 4 Dec 20:08 IST)

- The coding agent's C3 adaptive sampler treated automatic plot fitting (including tile/shader/layer initialization) as sustained movement, and a queued resize could still run after movement ended. MapLibre's resize implementation also rewrites canvas dimensions on unchanged-size fit calls. Scoped adaptation to eligible navigation and cancelled uncommitted levels; added the sampler rollback regression.
- The coding agent found the huge-plot spec's heartbeat ended before its observer's 300 ms delivery tail, so the reported heartbeat could not rule out a long task late in that tail. This does not establish that the browser misattributed a task or that adaptive resizing caused the supervisor's exact failures. Kept the original assertion and added both-clock and thread-trace diagnostics.
- The coding agent initially used an untyped transfer-byte reduction; TypeScript caught its Transferable accumulator type. Fixed the numeric accumulator, then reran unit tests and build successfully. No browser was launched.

- Fri 4 Dec 20:24 IST: A second independent review after the first round of fixes confirmed all eleven earlier corrections and The Nest’s 93.5 m maximum, then reproduced six further defects; the coding agent reproduced all six (seven failing Vitest cases including both overlaps) before fixing them.

- Fri 4 Dec 20:54 IST: A third independent review confirmed C6 and reproduced seven further defects; the coding agent reproduced all seven with failing tests before correcting the engine, shared links and report, maintained the 1 mm tolerance and prior review invariants, and re-ran the mapped ground-truth cases.
- Fri 4 Dec 21:26 IST: The C7 audit reproduced all six correctness findings in seven failing regression cases before fixes; added a bounded second low-rise search and explicit threshold-road counterfactual, reconciled the numeric-rule/geometry disclosures and source links, reran ground truth (verdicts unchanged) and checked working-tree changes without altering recorded performance artifacts.
- Sat 5 Dec 00:05 IST: Fourth independent review reproduced all six findings in nine failing regression cases before fixes, plus an exact equal-length bent-frontage failure; all 13 fourth-review cases and 426 total tests now pass, example numbers remain unchanged, and the zero/one-option report and share-link browser case is added but blocked from execution by loopback permissions.
- Sat 5 Dec 00:31 IST: Reproduced all nine remaining fourth-review robustness defects before correcting the generated geometry, contiguous frontage, bounded search, report rounding and scheme-specific parking advice; retained the 1 mm checks, added physical-transform properties, verified the example and 40-corner budgets, and recorded remaining search limits and browser-run restriction.

- Sat 5 Dec 01:04 IST: Fifth independent review reproduced all seven findings before fixes; corrected interval endpoints, bent-road governance and physical-road grouping, inclusive access/roof predicates and assumptions, with 448 passing unit tests, unchanged example numbers, both latency budgets met and the updated browser check blocked only by loopback permissions.

- Sat 5 Dec 01:17 IST: Manual frontage is now editable per cleaned side; measured adjacency is required, unsupported selections are refused, and the link and report disclose manual choices.

- Sat 5 Dec 01:38 IST: Sixth review: six failing cases now pass; road identity, shared-cell roof topology and disabled-R23 rejection corrected, compact frontage disclosure added; example unchanged, both latency budgets met, 482 tests and build pass, browser execution blocked by loopback permission.

- Sat 5 Dec 01:55 IST: Seventh review: reproduced both manual frontage bypasses, both eligibility failures and rounded-edit choice loss before fixes; all mapped stretches retained, conflicting choices disclosed with check warnings, untouched sides preserved; 488 tests and build pass, five exact automatic baselines unchanged, report checklist markup verified, browser execution blocked by loopback permission.

- Sat 05 Dec 02:27 IST: Eighth review: seven failing regressions fixed, eight cases pass; automatic baselines identical, 499 tests in 44 files and build pass; near-collinear rounding choice loss documented as a known limit. All 61 browser tests in 9 files passed on this machine at HEAD, 02:27 IST. Earlier startup restrictions in this log were historical.

- Documentation truth pass (5 Dec): recomputed the default example using the actual site-input builder; A 9,547 m² (FAR 3.90, 134 units), C 5,786 m² (FAR 2.36, 75 units), rejected B 19,594 m² (FAR 8.00, 277 units), conditional 10 m B 19,594 m² (278 units). Offline ground truth: 8 passed, 2 optional skipped; latest scheme areas and unsupported manual override documented in the comparison. Live performance JSON at 8db9a59 records long tasks over 50 ms in five of six huge-plot runs (max 74 ms), not a guarantee of no long tasks.

- Sat 05 Dec 03:10 IST: Rule-toggle review: three red-to-green regressions; 4,760 single/pair scenarios across eight plots, explicit disabled-rule disclosure, retained fitting candidates and nominal cap explanation; five exact all-on baselines unchanged, 514 tests and build pass, engine budgets met; browser execution blocked by loopback permission.

- Sat 05 Dec 03:45 IST: Added persistent concept-screening answer and user-respecting plot/volume framing; no engine changes, 522 tests and build pass, initial JS +0.30%, browser spec added for user execution.

- Sat 05 Dec 04:04 IST: Three rule-toggle defects reproduced red-to-green; independent R25 clearance failures, R22 checks and retained-tower width sensitivity fixed; 4,760 single/pair scenarios audited, five all-on hashes unchanged, 526 tests and build pass, engine budgets met.

- Sat 05 Dec 05:00 IST: Tenth review: four findings reproduced before fixes; added bounded smaller-stack/block recovery, checked parking sensitivity, counterfactual frontage label and nominal FAR clarification; 168 plot/type cases plus threshold tests, 543 unit tests and build pass, unchanged condo baseline and engine budgets met; updated browser specs, execution blocked by loopback permission.

- Sat 05 Dec 05:31 IST: Eleventh review: red-to-green width/area and no-fit regressions, universal disclosed 12 m / 300 m² plate screen, deduplicated/pruned recovery; 182-vertex fixture 40 → 0 trims, 12.84 → 2.95 ms median, defaults unchanged, 547 tests and build pass (57.28 s versus 59.35 s baseline).

- Sat 05 Dec 06:23 IST: Twelfth review: four regressions red-to-green, shared per-component and narrow-wing geometry screen with inclusive 2 mm width tolerance, transverse cap cuts, transform properties and recomputed parking; default condo/hotel and office A/B unchanged, office C corrected for narrow legs; 553 tests and build pass, suite 57.20 → 33.37 s.

- Sat 05 Dec 06:54 IST: Archived pre-rule engine comparison reproduced all four screen-introduced defects; restored pre-rule plates and added only the 3 m mean-width whole-floor gate. All 84 rotation/type/shape combinations and needle checks pass; defaults verified, limits disclosed, 560 tests and build pass.

- Sat 05 Dec 07:22 IST: Two successive floor-screening rules passed their own tests and each was found by review to refuse real buildings, so the rule was removed.
