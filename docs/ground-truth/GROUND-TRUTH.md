# Ground truth: real ย.10 condominiums through the tool

Five real condominiums in zone ย.10 of the 2013 Bangkok plan, central Sukhumvit, run through the engine. Four have
geometry (plot outline, footprint, road), and one has published figures only. Initial comparison 4 Dec 2026; latest rerun 5 Dec. Reproduce with
`npx vitest run --config scripts/ground-truth/vitest.config.ts`, which prints the table rows, writes
[results.json](results.json) and runs the bug reproductions. The inputs are in [cases.json](cases.json).

**Bottom line (5 Dec 2026, HEAD 3469487).** None of the four mapped buildings fits the model exactly as built;
FYNN's published figures pass the limited numerical checks. The offline re-run passed 8 tests (2 optional
exploration tests skipped). All four as-built verdicts and expected fields are unchanged; generated scheme areas,
two plane minima and one manual-frontage variant changed. The unsupported Soi 36 override is now refused.
These comparisons are a limited screening exercise, not proof of legal compliance or error in a rule.
Unresolved mismatches include reconstructed plot boundaries, register/default road widths, public/private road
classification, single-height OSM footprints, a possible FAR bonus and interpretation of the height plane.
Three mapped sites lack published GFA. See the latest re-run below; older re-run sections preserve historical results.

## Method

1. **Pick buildings.** Each building is checked to be in a ย.10 polygon of `public/data/zones.geojson`, by
   point-in-polygon (`node scripts/ground-truth/zone-of.mjs <lat> <lng>`) and by the engine's own zone-share check on the outline.
2. **Published figures.** Each figure has a URL, the language it was read in and a confidence. **H**: primary source
   (developer, architect, ONEP EIA document) stating it plainly. **M**: secondary source (aggregator or property
   portal), or a figure derived from one. **L**: an estimate or assumption.
3. **Plot outline.** No open cadastre exists, so each outline is the best evidence available, in this order:
   - an OSM site boundary around the footprint (The ESSE);
   - a polygon drawn between mapped features: soi right-of-way, service lanes, neighbours (The Nest 22);
   - a rectangle aligned with the soi from its right-of-way boundary, enclosing the footprint, with equal side and
     rear margins solved to the published area ([rect-plot.mjs](../../scripts/ground-truth/rect-plot.mjs); BE33,
     Diplomat 39). This rectangle matches the area by construction, not the shape, so its setback test is weak.

   OSM extracts are in [osm/](osm/), fetched with [fetch-osm.mjs](../../scripts/ground-truth/fetch-osm.mjs) from the
   OSM API, because Overpass returned 502/504 all day.
4. **Building.** The footprint comes from `public/data/buildings.geojson` (OSM). Height is published if found, else
   OSM levels × 3.2 m + 1 m. The roof deck is estimated from storeys when not published.
5. **Road.** The frontage road(s) the engine detects in `public/data/roads.geojson`, with width and source (BMA
   register or class default). A variant re-runs with the published or a critical width.
6. **Engine run.** `SiteInput` is built as the app builds it (zone shares, candidate roads and mapped road junctions, waterways, station), as
   a condo with no rules off and no bonus. Recorded:
   - FAR cap and GFA cap;
   - the exact height-plane extrema over the footprint intersected with each governing cell (including interior ridges),
     from the same planes and private-lane classification as `computeSite`, plus the share of the footprint where the plane allows the
     building's full height;
   - R24 for the real building: actual published GFA if known, otherwise the provisional 10 m minimum; a single side
     ≥ 12 m and mapped continuity to a distinct public road of the required width (unknown continuity is a warning);
   - the tool's schemes and the best one.
7. **Does the real building fit?** The regime comes from the real building: high-rise if roof deck ≥ 23 m (R19) or
   GFA ≥ 10,000 m² (R20), else low-rise. Tests:
   - footprint inside that regime's setback region (low-rise above 9 m: the 3 m tier);
   - top ≤ plane throughout the footprint;
   - published GFA ≤ cap;
   - open land (plot − footprint) ≥ max(4% GFA, 30% plot);
   - R24 for a high-rise.
8. **Mismatch causes** are classified as: our rule reading; data; older rules (permit before 16 May 2013); FAR bonus;
   variance; or a tool bug.

## Results

| Building | Zone | Soi and width (source) | Plot m²: published / outline | Published GFA (FAR), storeys, height | Tool: FAR cap; plane at footprint; high-rise legal (R24); schemes | Real building fits? | Verdict |
|---|---|---|---|---|---|---|---|
| **The ESSE Sukhumvit 36** (Singha Estate, done 2020) | ย.10-7 | Soi 36: no published width; tool 12 m class default, not a frontage (now **warned**: would be at 19.6 m), but **used for the height plane** (nearest public road). Sukhumvit Rd 31 m (BMA), 35 m frontage at the plot's tip | 4,000 / 4,118 (+2.9%), OSM site boundary | **38,352 (9.59)**, 43 st, 177 m | FAR 8 → 32,942 m². Plane **53.9–129.0 m** (was 101.6–260 from Sukhumvit only). R24 yes. A ok 9,999; B conditional (R23/R25) 32,942 | Footprint inside modelled setbacks; R23/R25 need a boundary check; open space ✔ R24 ✔ · **GFA ✘** (ok with +20% bonus: cap 39,530) · **plane ✘**: full 177 m allowed on 0% of the footprint (was 53%) | FAR: bonus likely. Plane: massing (SOM: stacked masses) or rule reading, unresolved. Exposed bugs 1–2 |
| **Noble BE33** (Noble, launched Jun 2015, done 2019) | ย.10-4 | Soi 33: "2 lanes, fairly narrow" (no figure); tool **9.5 m BMA**. Behind the plot: way 868601722, `residential` 8 m in the app's data but a **private driveway** in OSM | 3,223.6 / 3,223, fitted rectangle | not found; 31 st + 5 basements; ~100 m (OSM est.) | FAR 8 → 25,787. Plane **56.0–96.1 m** from the rear driveway (92.8–132.3 m without it). **R24 no (9.5 < 10 m)**; at 10 m yes. A ok 9,968; C ok 5,999; **B fails R24** 25,787 | Modelled setbacks ✔; R23/R25 need boundary verification; open space ✔ · **R24 ✘** · plane ✘: 0% ok with the driveway; without it ✘ by 7 m at one corner (84% ok; height is an estimate) | Data (road width; driveway class), most likely |
| **The Diplomat 39** (Raimon Land, done 2019) | ย.10-4 | Soi 39: no published width; tool 12 m class default. Behind the plot: an unnamed OSM `residential` way, public status unknown | 2,948 / 2,948, fitted rectangle | not found; 31 st; ~100 m (OSM est.) | FAR 8 → 23,582. Plane **53.6–116.2 m** (53.6–165 without the rear way). R24 yes. A ok 9,998; B conditional (R23/R25) 23,582 | Modelled setbacks ✔; R23/R25 need boundary verification; open space ✔ R24 ✔ · **plane ✘**: full height on 10% of the footprint (58% without the rear way); the soi-side end is allowed 53.6 m | Data (single-height footprint, rear way) or rule reading, unresolved |
| **The Nest Sukhumvit 22** (EIA approved 27 Mar 2015) | ย.10-7 | Soi Sukhumvit 16: no published width; tool 8 m class default; plus an OSM lane counted as a road | 4,236 / 4,462 (+5.3%), drawn from OSM features | not found; 2 buildings × 8 st, 316 units | FAR 8 → 35,697. Plane 13.8–93.5 m (was 14.0–90.2; a BMA-registered 8 m road at the rear now counts). **R24 no (8 m road)**. A ok 9,553; C ok 5,895; B fails R24 (30,822, FAR 6.91; R23/R25 need a check) | As low-rise: **footprint ✘** (10 m², 3 m into the setback) and **plane ✘** at one corner (98% ok). If GFA ≥ 10,000 (likely): extra-large, so **6 m ✘ and R24 ✘** | Data (OSM footprint inside the soi right-of-way; GFA missing). R20/R24 question open |
| **FYNN Sukhumvit 31** (EIA approved 6 Dec 2016) | ย.10-4 likely (location not found) | Soi 31: no published width; BMA 12.5 m on part of the soi | 1,284 (0-3-21) / not run | **8,242.82 (6.42)**, 8 st + 2 basements, 63 units | Figures only: FAR 6.42 ≤ 8 ✔; GFA < 10,000 so not extra-large by area ✔ (roof deck not verified) | No geometry check | Consistent as far as checked |

Variants run (all in `results.json`):
- ESSE `soi36-frontage`: Soi 36 manual assertion: now refused (no measured adjoining stretch at the input width).
- ESSE `bonus-20`: FAR bonus 20%.
- BE33 `soi33-10m`: Soi 33 at 10 m.
- BE33 `rear-driveway-private` (new): the rear way 868601722 left out (OSM: `service=driveway`, `access=private`).
- Diplomat `rear-lane-not-public` (new): the unnamed rear `residential` way left out.
- Nest `lane-private`: the dead-end OSM lane left out.
- Nest `xl-if-gfa-13500`: estimated GFA.

## Mismatches, per building

### The ESSE Sukhumvit 36

- **GFA over the FAR cap: 38,352 m² vs 32,000 m² at FAR 8 on the published 4,000 m².** The ratio is 9.588.
  FAR 8 with the 20% bonus cap of CP56 ข้อ 57 gives 9.6 (38,400 m²). That is consistent with a possible bonus:
  ข้อ 55 rainwater retention and/or ข้อ 56 energy-efficient building. With `farBonusPct: 20` the cap is 39,530 m²
  and the GFA passes. **Cause: FAR bonus (likely; no certification or bonus claim found in the sources).**
  - Alternative: SOM's "gross building area" counts differently from the plan's floor area. If the automated-parking
    podium were excluded, the FAR question would move to R13, which RULES.md already marks M.
- **Soi 36 is not a frontage in the tool.** The OSM site boundary lies 13 m from the Soi 36 centreline. The frontage
  test needs W/2 + 3 = 9 m with the 12 m class default. So only Sukhumvit Road counts as a frontage: the tool applies
  no Soi 36 road setback (R14). It now **warns** that the edge would count at a width of 19.6 m.
  - The published site description places it on Soi 36 (developer: "on Sukhumvit Soi 36"). The gap is a footpath, a strip or a wider
    right-of-way.
  - Before the fix, the tool also built no Soi 36 height plane and reported the tower scheme (B) as legal at FAR 8.
    Since the fix, the plane uses Soi 36 as the nearest public road near that corner (53.9 m). The current B reshapes to avoid
    R17 failures, but needs R23/R25 verification. The former manual override is now refused.
  - **Cause: data (class-default width, OSM boundary); the engine gaps (bugs 1–2) are fixed.**
- **Height plane.** Sukhumvit Road alone (35 m from the centreline at the tower's north-east corner, 31 m right-of-way)
  would allow 101.6 m at that corner, and 177 m on the southern 53% of the footprint. With Soi 36, which the tool now
  uses, it allows 53.9–129.0 m across the footprint (maximum at an interior plane junction) and 177 m nowhere on the footprint.
  - MR55 ข้อ 44 as read in the ASA copy today: "ความสูงของอาคารไม่ว่าจากจุดหนึ่งจุดใด ต้องไม่เกินสองเท่าของระยะราบ
    วัดจากจุดนั้นไปตั้งฉากกับแนวเขตด้านตรงข้ามของถนนสาธารณะที่อยู่ใกล้อาคารนั้นที่สุด". The building's height at any
    point must not exceed twice the horizontal distance from that point to the far boundary of the nearest public road.
    The tool implements this as written.
  - MR55 ข้อ 46 (corner of two unequal roads) reads as "measure from the wider road, **and** the building's length
    along the narrower road must not exceed 60 m". The tool instead treats ≤ 60 m as the condition for using the
    wider road, falling back to the nearest road per point, and tests the plot's extent, not the building's. Here the
    building is about 74 m along Soi 36, so neither reading saves it.
  - **Is the tower set back with a lower podium in front?** Partly supported, but not where. OSM has one footprint
    with one height (43 levels) and no `building:part` (checked in the 4 Dec 2026 extract). The architect's text (S2)
    says "the tower is conceived as three slender masses that stack against one another" with an "ascending geometry",
    and "the podium is lifted from the ground plane" and holds automated parking. So the building is not one 177 m
    prism. That text does not say which masses are lower, or how far the tower stands back from Soi 36 or Sukhumvit.
  - **Cause: unresolved.** Either the real masses step down toward Soi 36 more than the single OSM footprint shows,
    or the 2:1 rule is applied differently in permits than in the text: e.g. one road for the whole building rather
    than per point, or measured from the soi's real (wider) right-of-way. The text reading is ours (R17/R18). This
    needs the section drawings in the EIA report (chapter 2). Not a tool bug as far as can be shown.

### Noble BE33

- **R24 fails: Soi 33 is 9.5 m in the BMA register, and a high-rise needs ≥ 10 m.** The real 31-storey tower was
  built (sales from Jun 2015, construction from 2016, so the 2013 plan and today's MR33 both apply). The source
  calls the soi "2 lanes, fairly narrow", with no figure.
  - **Cause: data (road width), most likely.** The register value sits 0.5 m under the line. Either the right-of-way
    at the plot is ≥ 10 m (e.g. after a land dedication), or the register is out of date.
  - The tool shows the width as "BMA register" and editable, and the `soi33-10m` variant flips R24 and scheme B has no failing checks at FAR 7.95 (25,624 m²), with a mapped connection to Sukhumvit Road; R23/R25 need boundary verification. Correct tool behaviour, but the register can't be trusted to ±0.5 m (RULES.md already
    says so).
- **Plane, rear (new since the fix): 56 m at the rear corners, from a private driveway.** The tool now takes the plane
  of public roads the plot does not front. About 13 m behind the plot it finds way 868601722, which the app's
  `roads.geojson` has as `highway=residential` (8 m class default). In the 4 Dec 2026 OSM extract the same way is
  `highway=service`, `service=driveway`, `access=private`. The Checkraka review (S5) names a ~2-storey house on the west
  side and no road. So it is most likely not a public road, and the 56 m is a **data error** (road class in the app's
  road data; the engine excludes only `service` lanes). Without it (`rear-driveway-private`) the result is as before.
- **Plane, soi side:** 92.9 m at the soi-side corner vs ~100 m. The height is an OSM estimate (31 × 3.2 + 1), and 84% of
  the footprint is fine. **Cause: data (height unknown, fitted plot).** Inconclusive.
  - **No podium in front:** the review (S5) describes one I-shaped 31-storey tower with parking in **5 basements**. So
    a lower parking podium on the soi side does not explain this; a stepped top might, but no source says so (OSM has no
    `building:part`).
- **Plot:** fitted rectangle with 7.26 m margins. The south margin overlaps the OSM outline of Beverly 33, the
  8-storey south neighbour, which touches the tower in OSM, so one of the two OSM outlines is likely shifted. The
  setback pass (6 m) is weak evidence.

### The Diplomat 39

- **Plane:** the tower runs perpendicular to Soi 39, from 14.8 m to 70 m behind the right-of-way. At its soi-side
  end the plane allows 53.6 m (2 × (14.8 + 12)); a uniform 31 storeys (~100 m) fits only on the rear 58%.
  - **Cause: data, most likely.** OSM has one footprint with one height and no `building:part`. A tower set that close
    to a 12 m soi would normally step down toward it. The developer's and aggregator pages found (S7, S8; a search for a
    podium or setback description found nothing) do not say whether it does; that needs a section or photos.
- **Plane, rear (new since the fix):** the tool now also takes the plane of an unnamed way about 15 m behind the plot
  (OSM ways 340474222 + 975270186, `highway=residential`, no name, access tag or register width). That cuts the share
  of the footprint allowed the full ~100 m from 58% to 10% (rear corners 58.6 m). Whether it is a public road
  (ถนนสาธารณะ) cannot be told from OSM. Without it (`rear-lane-not-public`), the result is as before. **Cause: data
  (public status of the rear way) or the building steps down at both ends; unresolved.**
  - If Soi 39's real right-of-way were wider than the 12 m class default, the plane rises by 2 m per extra metre.
    Soi 39 has no BMA width in the data.
- **FAR:** GFA not found, so not tested. Units: 156 (developer); aggregators give 158 / 227 / 459.
- **Plot area:** 2,948 m² (aggregator). A 2015 listing's 0-3-30 rai (1,320 m²) was rejected: it cannot hold the
  1,304 m² mapped footprint.

### The Nest Sukhumvit 22

- **Footprint 3 m into the low-rise setback, and plane 13.8 m at one corner.** The mapped south corner of building A
  is about 3 m from the Soi 16 centreline, which puts it **inside** the assumed 8 m right-of-way. Either the soi is
  narrower than the 8 m class default, or the OSM building or soi geometry is offset. **Cause: data.**
- **A BMA-registered road behind the plot (new since the fix).** Way 25026380 (8 m in the BMA register) now gives a
  plane at the rear, which lowers the plane's maximum at the footprint corners to 74.4 m in the first re-run. Including the interior plane junction now gives a
  maximum over the footprint of 93.5 m. The tool's current B massing is 30,822 m²; R24 fails, R17 passes and R23/R25 need verification.
- **An OSM lane counted as a public road.** Way 880002258 is tagged `highway=residential` and dead-ends at the
  building. The engine makes it a frontage with an 8 m default; only `service` lanes are treated as private.
  **Cause: data / heuristic**; the `lane-private` variant removes it.
- **Open question: R20/R24.** The tool's low-rise scheme stays under 10,000 m² (9,553) to avoid the extra-large regime.
  The real project has 316 units in two 8-storey blocks, which suggests ≥ 10,000 m² (estimate ~13,500 m², L). If so,
  the real building is extra-large:
  - it needs 6 m all round (the mapped footprint is up to 7 m inside that line);
  - it needs R24: one ≥ 12 m side on a ≥ 10 m public road continuing to another qualifying public road, and Soi 16 is an 8 m class default.

  Either the GFA is under 10,000 m², or the soi is ≥ 10 m. The full EIA report (1,164 scanned pages) has the GFA in
  chapter 2; not read.

### FYNN Sukhumvit 31 (figures only)

- GFA 8,242.82 m² on 1,284 m², so FAR 6.42 ≤ 8. Under 10,000 m², so not extra-large; roof deck height is not verified. That
  is the same strategy as the tool's scheme A.
- Not placed on the map: no OSM or Nominatim hit, and the map sites refused automated requests. No envelope test.

### Older rules

No case turned out to predate 16 May 2013. The pre-2013 candidates (39 by Sansiri, done 2010; Via 49 and Via 31, EIA
approved 2011) had only conflicting aggregator figures, so they were not run. Maestro 39 (EIA letter of 11 Dec 2013,
read: 1-0-04 rai, 8 storeys + 2 basements, 132 units) has no mapped footprint ([osm/maestro39.geojson](osm/maestro39.geojson)), so it was not run.

## Tool bugs found, and fixed (4 Dec 2026)

Minimal reproductions in [bugs.gt.ts](../../scripts/ground-truth/bugs.gt.ts), now regression checks. Engine tests:
`heightPlane.test.ts` "R17 nearest public road, frontage or not" and `index.test.ts` "R17 from a public soi the plot
does not front", "corner plot with a lane behind it", "frontage that depends on the road width".

1. **R17 ignored a public road the plot does not touch.** Fixed.
   - Was: `buildPlanes` skipped any road without a frontage edge. MR55 ข้อ 44 takes the plane of the public road
     nearest the building, frontage or not.
   - Now: every public road whose centreline is within 40 m of the plot (the UI's road search radius) gives a plane,
     and each point takes the road whose near boundary is nearest. Not used: OSM `service` lanes without a register
     width (as for the road-crossing check), and a road whose straight-line extension would cut through the plot.
     MR55 ข้อ 45–46 (wider road) apply only between roads the plot fronts. Envelope faces carry R17 or R18 per piece.
   - Input: a 40 × 70 m plot, its north edge on a 30 m road, and an 8 m public soi whose right-of-way is 6 m beyond the
     south edge. At (20, 1) m: **30 m** (2 × 15 m to the soi's far boundary). Was **198 m**.
2. **Frontage silently depended on the guessed width.** Fixed with a warning.
   - Input: a plot edge 10 m from a soi centreline. Width 12 m: not a frontage; 14 m: a frontage.
   - Now: an edge running along a road (within 20°) whose centreline is within 15 m, but which is not a frontage at
     the current width, gets a `frontage-width-dependent` warning naming the width at which it would be
     (2 × (distance − 3 m)): "check the width or mark the edge". R17 no longer needs frontage (fix 1); R14 and R24 use measured frontage. Manual assignments cannot invent missing adjacency.

Worth knowing (not bugs):
- R18's reading of ข้อ 46 (the 60 m as a condition, and the plot extent rather than the building length): M, in RULES.md.
- R17 per point (each point takes its nearest road) is our reading of "the road nearest the building": M, in RULES.md.
- Since fix 1, the plane depends on whether a road near the plot is public. OSM often does not say. The app's road
  data has at least one private driveway as `residential` (BE33, way 868601722). Unnamed `residential` ways with
  class-default widths are the weak spot: they now act as public roads for R17 even when the plot does not front them.
- `residential`-class OSM lanes ending inside a site are treated as public roads (Nest).
- The BMA register width (Soi 33, 9.5 m) decides R24 within 0.5 m.

## Historical re-runs

The following dated results are snapshots of earlier code, not current scheme values.

### Re-run after the engine fixes (4 Dec 2026)

Historical first re-run (before the independent review): same inputs, same verdicts on every documented check (`expected` in cases.json), with these number changes:

| Building (run) | Plane at footprint corners | Full height allowed on | Tool's schemes | Why |
|---|---|---|---|---|
| ESSE (data, bonus-20) | 101.6–260.2 → **53.9–101.6 m** | 53% → **0%** | B ok 32,942 → **B fails R17** (bonus-20: B fails R17/R32); best scheme now A | Soi 36 is used for R17 without being a frontage; new width warning (19.6 m) |
| ESSE (soi36-frontage) | 53.9–101.6 m, unchanged | 0% | unchanged | the automatic result now equals the hand-marked one |
| BE33 (data, soi33-10m) | 92.9–132.3 → **56.0–96.0 m** | 84% → **0%** | unchanged (B fails R24; at 10 m B ok 25,674) | a private driveway behind the plot, `residential` in the app's road data |
| BE33 (rear-driveway-private, new) | 92.9–132.3 m | 84% | as before | driveway left out |
| Diplomat (data) | 53.6–164.7 → **53.6–106.2 m** | 58% → **10%** | unchanged | unnamed `residential` way behind the plot, public status unknown |
| Diplomat (rear-lane-not-public, new) | 53.6–164.7 m | 58% | as before | rear way left out |
| Nest (data) | 14.0–90.2 → 14.0–74.4 m | 98%, unchanged | B 32,812 failing R24/R17 → 31,316 failing R24 | BMA-registered 8 m road at the rear |

### Re-run after the independent review (4 Dec 2026)

Re-ran the same 11 mapped variants with the corrected engine and updated harness. The harness now checks actual
published GFA against R24, tests the single-side requirement and mapped continuity through the same check as the
engine, records each scheme's R23/R24/R25 status, and computes extrema over the entire footprint. The previous
maximum sampled only footprint corners, which missed interior road-plane intersections. All changes from the
previous saved results are below (areas in m², height maxima in m; A and the real-building failure verdicts are unchanged).

| Run | Footprint plane maximum (old → new) | Scheme B GFA (old → new) | Reason |
|---|---:|---:|---|
| ESSE data / soi36-frontage | 101.6 → **129.0** | 32,942 → 32,942 | Interior plane junction; R23/R25 now need a check because the drawn plot overlaps the mapped ROW |
| ESSE bonus-20 | 101.6 → **129.0** | 36,788 → **36,341** | Exact plane cap and actual road-boundary setback change the massing; B still fails R17/R32 |
| BE33 data | 96.0 → **96.1** | 25,606 → **25,599** | Interior cell extrema and actual road-boundary clearance; B still fails R24 |
| BE33 soi33-10m | 96.5 → **96.8** | 25,674 → **25,624** (FAR 7.96 → 7.95) | Actual road-boundary clearance as the width increases; mapped continuity to Sukhumvit Road passes R24 |
| BE33 rear-driveway-private | 132.3 → 132.3 | 25,607 → **25,601** | Actual road-boundary clearance; B still fails R24 |
| Diplomat data | 106.2 → **116.2** | 23,582 → 23,582 | Interior maximum; R24 passes with mapped connection to Soi Phrom Si 1 |
| Diplomat rear-lane-not-public | 164.7 → 164.7 | 23,582 → 23,582 | No numeric change |
| Nest data | 74.4 → **93.5** | 31,316 → **32,266** (FAR 7.02 → 7.23) | Interior maximum and revised clearance; B fails R24/R17 (plane margin −1.45 mm vs 1 mm tolerance), R23/R25 need a boundary check |
| Nest lane-private / xl-if-gfa-13500 | 134.2 → 134.2 | 35,697 → 35,697 | No numeric change |

Mapped R24 connections use distinct named roads sharing junction vertices, not just proximity or another feature
ID. ESSE's 31 m frontage has a mapped qualifying connection to Soi Sukhumvit 22; BE33 at 10 m connects to
Sukhumvit Road; Diplomat connects to Soi Phrom Si 1. These are passes **under the mapped widths and classification**,
not survey evidence or legal approvals. Where GFA is unknown, R24 for the real building uses the provisional 10 m
minimum; the generated B is checked against its actual total GFA (including parking). The four buildings' footprint
intrusion figures, plane minima, percentage of footprint meeting full height, FAR caps, open-space verdicts
and real-building fit verdicts did not change. FYNN's figures-only check is unchanged.

The shipped example is unchanged at its headline precision: **A FAR 3.86 (9,464 m²); B FAR 7.93 (19,427 m²),
fails R24 at 9.5 m**. At a typed 10 m Phrom Chit the map establishes a qualifying connection to Soi Sukhumvit 39; the second review’s full-ROW test also detects an overlap already at 10 m, so B needs R23/R25 verification (not a confirmed tower). At 12 m B reaches FAR 7.94 and those checks remain conditional.

### Re-run after the second independent review (4 Dec 2026)

All 11 mapped variants and the FYNN figures-only case were re-run, with no changes to scheme GFA/FAR, footprint
plane extrema, footprint intrusion, published-building verdicts or R24 verdicts. The 93.5 m Nest maximum is unchanged;
its B remains a 69.0 m top with a 1.45 mm R17 shortfall against the documented 1 mm numerical tolerance. The summary now says it exceeds the plane.

The new all-public-road overlap test changes road-check **statuses, not geometry**:

| Run | Change in R23/R25 for scheme B |
|---|---|
| ESSE (all 3 variants) | Already Needs a check; one additional overlapping road is flagged in each |
| BE33 (all 3 variants) | Passes → Needs a check; `soi33-10m` still passes R24, but B is conditional |
| Diplomat (both variants) | Passes → Needs a check; B is conditional in both |
| Nest data | Already Needs a check; two additional overlapping roads flagged |
| Nest lane-private / xl-if-gfa-13500 | Passes → Needs a check |

The R24 diagnostic for Nest data now shows 91.5 m on an 8 m road rather than the midpoint-tagged 94.3 m side.
The frontage column above is the general (R34a) edge assignment; R24 uses the contiguous width-qualified adjoining
lengths. The 9.5 m example remains A FAR 3.86 (9,464 m²), B FAR 7.93 (19,427 m²), B fails R24.
At 10 m the example's R24 passes, but its R23/R25 change to Needs a check, so width sensitivity no longer
claims a confirmed tower at that threshold.

### Re-run after the third independent review (4 Dec 2026)

Re-ran all 11 mapped variants and FYNN's figures-only check. All real-building verdicts and the expected
fields in cases.json remain unchanged. Footprint plane extrema, intrusion, GFA caps, and real-building
R24 verdicts are unchanged; the Nest maximum remains 93.5 m. Changes from the second-review saved results:

| Run | Change |
|---|---|
| BE33 data / soi33-10m | One additional width-dependent frontage warning each: the projected road stretch is near an end of the side, outside the current offset band. No geometry or check-status change. |
| Nest data | B gross GFA 32,266 → **29,008 m²** (FAR 7.23 → **6.50**). The podium search retains a passing physical massing instead of the prior R17 failure; R24 still fails and R23/R25 still need boundary verification. |
| Other eight mapped variants | No recorded changes. |

The 9.5 m example remains **A 9,464 m² (FAR 3.86), B 19,427 m² (FAR 7.93), B fails R24**.
At 12 m, B remains 19,447 m² (FAR 7.94), conditional on the mapped ROW overlap. The lossless-link
regression includes the 9.87 m perturbed example and 24 seeded random outlines; every restored result is
identical to its original calculation.

### Re-run after the C7 audit (4 Dec 2026)

All 11 mapped variants and FYNN’s figures-only case were re-run. The full ground-truth command passes
(8 tests; 2 optional exploration tests skipped). All real-building verdicts, tested expected fields,
footprint plane extrema and R24 outcomes are unchanged. All B areas and road-check statuses are unchanged.
The changes to the recorded concepts are:

| Run | Changes from C7 |
|---|---|
| ESSE data / soi36-frontage / bonus-20 | New passing garden low-rise C: 5,999 m² (FAR 1.46). |
| BE33 data / rear-driveway-private | A 9,875 → 9,874 m² (stretch-specific R14); new C 5,998 m² (FAR 1.86). |
| Nest data | New C 5,983 m² (FAR 1.34). |
| Nest lane-private / xl-if-gfa-13500 | New C 5,922 m² (FAR 1.33). |
| BE33 soi33-10m / both Diplomat variants | No changes; A and B remain the two concepts. |

On the default 9.5 m Phrom Chit example, A 9,464 m² (FAR 3.86) and rejected B 19,427 m²
(FAR 7.93) retain their headline GFA; the second concept C is 5,783 m² (FAR 2.36).
The separate 10 m trial gives a 19,504 m², 54 m top tower with R24 passing and R23/R25
requiring boundary verification; the displayed current-road tower is not a legal option.
The published-building mismatches remain unresolved by these implementation changes.

## Latest offline re-run (5 Dec 2026)

At HEAD 3469487, `npx vitest run --config scripts/ground-truth/vitest.config.ts` produced
8 passing tests and 2 skipped optional exploration tests. The result writer ran. Changes relative
to the previous checked-in JSON (all floor areas in m²):

| Run | A (old → new) | B (old → new) | C (old → new) | Other changes |
|---|---:|---:|---:|---|
| ESSE data | 9,999 unchanged | 32,942 unchanged | 5,999 → not needed | B no failed checks; R23/R25 conditional |
| ESSE soi36-frontage | — | — | — | Study refused: unsupported frontage |
| ESSE bonus-20 | 9,999 unchanged | 36,341 → 33,651 | 5,999 → not needed | B no failed checks; R23/R25 conditional |
| BE33 data | 9,874 → 9,968 | 25,599 → 25,787 | 5,998 → 5,999 | B still fails R24 |
| BE33 soi33-10m | 9,878 → 9,973 | 25,624 → 25,787 | — | B remains conditional |
| BE33 rear-driveway-private | 9,874 → 9,968 | 25,601 → 25,658 | 5,998 → 5,999 | Plane minimum 92.9 → 92.8 m; B fails R24 |
| Diplomat both runs | 9,898 → 9,998 | 23,582 unchanged | — | B remains conditional |
| Nest data | 9,728 → 9,553 | 29,008 → 30,822 | 5,983 → 5,895 | Plane minimum 14.0 → 13.8 m; B fails R24 |
| Nest lane-private / xl-if-gfa-13500 | 9,728 → 9,543 | 35,697 unchanged | 5,922 → 5,855 | Plane minimum 14.0 → 13.8 m; B fails R24 |

The primary as-built verdicts, expected fields, plane maxima, FAR caps, percentage of footprint allowing full height,
footprint intrusion and R24 outcomes did not change. The refused override has no geometry result.
FYNN's figures-only result is unchanged. See [results.json](results.json) for exact output.

The shipped default example, independently recomputed using the application's site-input builder, is
A 9,547 m² (FAR 3.90, 134 units), C 5,786 m² (FAR 2.36, 75 units), and rejected B 19,594 m²
(FAR 8.00, 277 units, R24 fails). At 10 m B is 19,594 m², 278 units and 63 m top,
with R24 passing but R23/R25 needing verification.

## Process notes

- The low-rise research pass used the ONEP EIA site's search box (a POST form that sends only a project name) to
  find EIA record ids. That went against the read-only/no-forms brief; nothing was created or submitted. The
  downloaded EIA PDFs (4.6 GB) were deleted from the scratch folder afterwards. The approval-letter and detail URLs
  cited here are plain GET links.
- Overpass was at capacity (502/504), so OSM extracts came from the OSM editing API's read-only `map` call, in small
  boxes.
- ThinkOfLiving, Livinginsider, Hipflat and DDproperty refused automated requests. Their figures appear only where a
  search snippet or another page confirmed them.

## Sources

| Id | Source | Language | Kind | Used for |
|---|---|---|---|---|
| S1 | Singha Estate news release, 25 May 2020, https://www.singhaestate.co.th/news-room/the-esse-sukhumvit-36 | EN | primary (H) | ESSE plot 2-2-0 rai, 43 floors, 338 units |
| S2 | SOM project page, https://www.som.com/projects/sukhumvit-36-luxury-condominium/ | EN | primary, architect (M for GFA definition) | ESSE GBA 38,352 m², 177 m, 2020; massing text (three stacked masses, lifted podium with automated parking), re-read 4 Dec 2026 |
| S3 | Propholic, https://propholic.com/en/?p=80949 | EN | secondary (M) | ESSE 2-2-0 rai |
| S4 | FazWaz, ESSE: https://www.fazwaz.com/projects/thailand/bangkok/khlong-toei/phra-khanong/the-esse-sukhumvit-36 | EN | secondary (M) | 43 floors, 338 units |
| S5 | Checkraka review (26 May 2015), https://www.checkraka.com/condo/article/112301 | TH | secondary (M) | BE33 2-0-5.9 rai, 31 st, 5 basements, 277 units, rectangular plot, neighbours, dates, narrow soi; I-shaped single tower, parking in 5 basements, ~2-storey house to the west (re-read 4 Dec 2026) |
| S6 | PropertyScout, https://propertyscout.co.th/en/bangkok/condo/noble-be-33/ | EN | secondary (M) | BE33 3,223.2 m², 2019 |
| S7 | Raimon Land, https://www.raimonland.com/project/the-diplomat-39 | EN | primary (H) | Diplomat 31 floors, 156 units |
| S8 | FazWaz, Diplomat 39: https://www.fazwaz.com/projects/thailand/bangkok/watthana/khlong-tan-nuea/the-diplomat-39 | EN | secondary (M) | 2,948 m², June 2019 |
| S9 | ONEP EIA record 8557 (The Nest Sukhumvit 22): https://eia.onep.go.th/eia/detail?id=8557, letter https://eia.onep.go.th/services/web//doc/download-eia-approval?id=8557, full report page 1/168 of the measures summary | TH | primary (H) | 2-2-59 rai, 2 × 8 storeys, 316 units, approved 27 Mar 2015 |
| S10 | ONEP EIA record 7239 (FYNN Sukhumvit 31): https://eia.onep.go.th/eia/detail?id=7239, letter https://eia.onep.go.th/services/web//doc/download-eia-approval?id=7239 | TH | primary (H) | GFA 8,242.82 m², 0-3-21.0 rai, 8 st + 2 basements, 63 units, approved 6 Dec 2016 |
| S11 | FazWaz, FYNN 31: https://www.fazwaz.com/projects/thailand/bangkok/watthana/khlong-toei-nuea/fynn-sukhumvit-31 | EN | secondary (M) | completion |
| S12 | ONEP EIA record 5219 (Maestro 39 Residences), letter ทส 1009.5/14805 of 11 Dec 2013: https://eia.onep.go.th/eia/detail?id=5219 | TH | primary (H) | 1-0-04 rai, 8 st + 2 basements, 132 units (not run) |
| S13 | MR55 consolidated (ASA), ข้อ 44–46: https://download.asa.or.th/03media/04law/cba/mr/mr43-55-upd68.pdf | TH | near-primary | height plane, corner rule |
| S14 | BMA road register widths via `public/data/roads.geojson` (see docs/DATA.md) | TH | primary data (M) | Soi 33 9.5 m, Sukhumvit Rd 31 m |
| S15 | OpenStreetMap (ODbL), extracts in [osm/](osm/), retrieved 4 Dec 2026 | – | data | outlines, footprints, levels; road tags (way 868601722 private driveway); no `building:part` on any of the four sites |
