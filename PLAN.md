# PLAN

Plan for the General Machines assignment. Clock started Fri 4 Dec 2026 14:10 IST; deadline **Sun 6 Dec 2026 14:10 IST** (08:40 UTC).
Companion files: [RULES.md](RULES.md) (the law, sourced: rule numbers R1–R36 below refer to it), [DECISIONS.md](DECISIONS.md) (calls made, timestamped), [AI-NOTES.md](AI-NOTES.md) (what AI gets wrong here).

## 1. The problem

A developer owns (or is about to buy) a plot in Bangkok. Before spending money on an architect they want a fast, defensible answer to: *how much floor area can I legally build here, how tall, and what could it look like?* Two layers of law set the answer, scattered and in Thai: the **zoning plan** (what uses a zone allows, FAR, open-space ratio) and the **building code** (setbacks from roads and boundaries, a height limit that slopes up from the far side of the road, open space, and a whole extra regime once a building reaches 23 m roof deck or 10,000 m² gross GFA).

**Users.** A developer or land-acquisition analyst deciding whether a plot is worth buying; a broker pitching a plot; an architect doing a first massing study. They need numbers they can trust and a 3D picture they can put in a deck. Every number should say which rule produced it.

**What the tool does.** Draw a plot on the map, confirm the road it faces and its width, pick a building type; the tool lists the rules that apply with numbers and sources, shows the 3D space the building may fill on the real site, and searches for two usable concept designs where possible, each with a pass/warn/fail checklist and a floor-area table that adds up.

**The key domain insight the tool must show.** In ย.10 the zoning FAR is 8, but the building code decides how you get there. A building below 23 m roof deck and 10,000 m² gross GFA keeps 2–3 m boundary setbacks and avoids the high-rise rules, but rarely reaches FAR 8. Crossing either threshold pushes **every part of the building, podium and basement included, 6 m from every boundary**, and needs a ≥ 10 m road. So the real choice on most plots is "mid-rise below 23 m" versus "tower", with a second distinct garden-oriented low-rise if the tower does not fit; the failed tower is a separate conditional study.

## 2. Zone choice: ย.10 (high-density residential, brown)

| Criterion | ย.10 |
|---|---|
| Common for condos | It is the inner-city residential zone next to the CBD and transit: Phrom Phong / Sukhumvit 39–49, Sukhumvit 22–24, Ekkamai, Ari. These are among Bangkok's densest condo markets. |
| Rules clear enough to do properly | Highest residential FAR (8) with OSR 4%, and **no condo size, road-width or station conditions** in the plan (R8). The plan sets no height or setbacks, so every envelope rule comes from building law, which is well defined (R14–R27). Office and hotel uses do have road-width conditions (R8a, R8b), which makes the building-type switch meaningful. |
| Map coverage | **Shipped data covers central Sukhumvit, not every ย.10 polygon in Bangkok.** Official zone polygons from the BMA GIS (2013 plan, CORS-enabled). OSM footprints are good; 1,865 of 20,052 shipped buildings have mapped heights or storey counts. BMA road register gives right-of-way width for 779 of 4,097 shipped OSM ways (19%). |

Alternatives rejected: **พ.5** (FAR 10, Asok/Silom/Chidlom) has no condo conditions either, but it is the main commercial zone (Asok, Silom, Chidlom), with fewer and pricier plots for a residential developer; ย.10 is the zone the plan designates for dense housing. **ย.9** (FAR 7, Thonglor/Ratchada) is equally good; one of its polygons (ย.9-4) has wrong FAR in the GIS, a documented GIS discrepancy.

**Demo site:** Phrom Phong, Sukhumvit 39–49 interior (13.7375, 100.5708), zone ย.10-4, about 650 m inside the zone edge. The tool supports validated plots inside the shipped ย.10 coverage and refuses unsupported plots.

## 3. Requirements checklist

Tags: **must** (brief says so explicitly), **should** (follows directly from the brief or the judging), **could** (adds value if time allows).

### The tool
- [x] **must** Runs in a browser. *"Anything is fair game, as long as the result runs in a browser."*
- [x] **must** Input: plot, zone, road, building type. *"Input: the plot, its location or zone, the road it faces, and a building type (for example, a condo)."*
- [x] **must** Show the rules that apply. *"Output: the rules that apply, such as floor area ratio, open space, setbacks and height."*
- [x] **must** Show the allowed envelope. *"The space the building is allowed to fill."*
- [x] **must** Two or more designs with checklists. *"At least two designs that fit, each with a pass/fail checklist."* (A/B or A/C where possible; bounded search may find only one or none.)
- [x] **must** One Bangkok zone, done properly. *"Scope: one zone in Bangkok, done properly."*
- [x] **must** Arbitrary polygon drawn on a map (simple outline, 100–50,000 m², ≤200 corners). *"Any plot shape: the plot is drawn on a map. Real plots are rarely rectangles."*
- [x] **must** Envelope follows the real outline. *"Accurate: the allowed space follows the plot's real outline, …"*
- [ ] **must** Each rule visibly changes the envelope. *"… each rule visibly changes it, …"* (Partially met: geometry rules change the envelope; numeric/eligibility rules change schemes, not the solid.)
- [x] **must** Floor areas add up. *"… and the floor areas add up."*
- [x] **must** Real 3D context. *"Real site: the plot sits in 3D among the actual buildings and roads around it, not on an empty grid."*
- [x] **must** Live recompute. *"Live: change the plot, the road or the building type, and everything updates at once, with no reload."* (So at least two building types must exist, and the road must be changeable.)
- [ ] **must** Smooth and client-ready. *"Finished: it runs smoothly on a normal laptop, and looks like something you could put in front of a client."* (Implemented responsive UI and performance guards; real normal/low-end laptop performance not independently measured.)
- [x] **must** Survives adversarial use. *"We will try to break it."* (Section 9.)
- [x] **should** Each rule shows its source (document, clause) and confidence. From *"Thinking … how deep your research went"*.
- [x] **should** Per-rule toggles / highlights for modelled rules (geometric faces; numerical changes in schemes). From *"each rule visibly changes it"*.
- [x] **should** Road width shown with its source (BMA register / class default / user) and editable.
- [x] **should** Floor-by-floor area table per design, totals reconciled with FAR, OSR, coverage and parking.
- [x] **should** Clear warnings: plot outside ย.10, empty envelope, rule not evaluable, special-area ordinances not checked (R28), EIA unverified (R33).
- [x] **could** Shareable URL with the plot and settings encoded.
- [x] **could** Export a one-page PDF summary via print for a client deck (not a separate PNG export).
- [x] **could** Thai land units (rai / ngan / square wa) next to m².
- [x] **could** FAR bonus toggles (R10); unit mix; sun/shadow; hotel as a third type (R8b).
- [x] **could** Note how the pending draft plan would change the numbers.

### The submission (brief sections 1, 5, 6)
- [ ] **must** Submit before the deadline via `submit_application`. *"it stops accepting submissions at your deadline."*
- [ ] **must** One public doc with seven parts in order. *"One doc (Google Doc, Notion or similar), with these seven parts in this order. All seven are required."*
- [ ] **must** All links public. *"The doc and every link in it must be viewable by anyone with the link."*
- [ ] **must** Live link and repo public, the same in the doc and in the tool call.
- [ ] **must** One-pager with the four headings, written by Madhav. *"The write-up is yours to write. Your agent can submit it, not author it."*
- [ ] **must** 2–3 raw transcripts starting with this session, plus a note on what the AI missed. *"Two or three raw, unedited transcripts … starting with the one where you connected to our MCP server …"* (Review transcript privacy before making links public.)
- [ ] **must** Setup answers, best project, about you (Madhav writes).
- [x] **should** Keep RULES.md, DECISIONS.md and AI-NOTES.md current; they feed parts 3 and 4.

## 4. Open questions and decisions

Every call is copied into [DECISIONS.md](DECISIONS.md) with its time.

| # | Question | Call |
|---|---|---|
| Q1 | Which plan: the 2013 plan in force, or the draft 4th revision? | 2013 plan (law in force, R1). Mention the draft only as a note. |
| Q2 | Which zone? | ย.10 (section 2). |
| Q3 | Which building types? | Condo, office (R8a, R16, R36) and hotel (R8b, R15a, R35). |
| Q4 | Is "road width" the right-of-way or the carriageway? | Right-of-way (R34). Default from the BMA road register, else a class default; always shown and editable. |
| Q5 | Where does the plot come from? There is no open cadastre. | Draw/edit on the map, enter coordinates or use an example; no cadastre. |
| Q6 | Do condo walls have windows on every side? | Yes by default (conservative: openings setbacks R21). Blank-wall overrides exist in the engine only. |
| Q7 | MR 55 and the Bangkok ordinance differ. Which applies? | Stricter of the two per value; MR 33 on top when triggered (RULES §B). |
| Q8 | Which road governs the height plane when a plot touches several? | MR55 ข้อ 45–46: wider road where their conditions hold, else nearest road, evaluated per point (R18). |
| Q9 | Does parking count in GFA? | Gross GFA includes parking; zoning FAR also counts it by default (conservative R13). Parking is shown as its own line in the floor table. |
| Q10 | Should the designs maximise FAR or be realistic products? | Realistic: one mid-rise below 23 m and one tower, each searching for a high-floor-area concept within its modelled constraints; the tool shows when FAR is not reachable and why. |
| Q11 | Floor heights, slab depth, efficiency? | Assumptions, labelled in the UI: 3.0 m residential floor-to-floor, 4.5 m ground floor, 3.0 m parking floors, bar depth 20–24 m; maximum facade distance 12 m, net/gross 75%, 30 m² gross per parking space incl. aisles. |
| Q12 | FAR bonuses? | Off by default; a combined percentage scenario with eligible clauses listed (R10), capped at +20% combined. |
| Q13 | Special-area ordinances, airport heights, EIA? | Not checked; explicit warnings. EIA is an unverified flag only (R33). |
| Q14 | Plot partly outside ย.10, or spanning two zones? | Refuse another zone share ≥1% or mapped coverage below 99%; multiple ย.10 sub-zones are noted. |
| Q15 | Audience language and units? | English UI with Thai rule names and clause numbers; m² with rai/ngan/wa. |
| Q16 | Waterways (khlongs)? | Apply R27 to mapped uncovered waterways within 30 m of the plot; covered waterways are listed and flagged. |
| Q17 | A plot with no public-road frontage (private soi access)? | Unsupported: the height and frontage rules can't be evaluated; show that. |

## 5. The three riskiest assumptions, and how to test each early

1. **Road width and which plot edges face which road are right.** Almost every envelope number depends on them (R14, R17, R24), and the data is thin: OSM has no widths, the earlier register coverage probe found about 76% of district segments with one value per whole street and at least one suspicious value. *Test by 17:00 today:* prefetch the BMA register for the demo area, check 10 named roads against independent figures (BMA listings and news), measure how often auto-detection picks the right frontage edges on 10 hand-drawn plots, and build the width override and frontage-edge toggle as first-class UI, not an afterthought.
2. **The legal reading is right where the texts leave room**: stricter-of MR55/BMA44; the 6 m rule applying to the whole high-rise building including podium and basements (R23); "nearest road" and the corner rules (R18); parking counted in zoning FAR (R13). *Test in hour 2:* encode each as a named, toggleable assumption with its clause; cross-check two worked examples (a 6 m soi plot and a corner plot on Sukhumvit) against Thai architects' explanatory material on ASA and DPT; list them in the one-pager as open questions.
3. **The 3D stack stays smooth and correct**: deck.gl interleaved in MapLibre 6 with the sloped envelope correctly occluding and occluded by 10–20k extruded buildings, with live edits on a normal laptop. The research agent read the code but did not render it. *Test first, before the engine (15:15–16:45):* a spike rendering the prefetched buildings plus one sloped translucent polygon and one stepped massing; check occlusion, z-fighting and FPS with 4× CPU throttling. Fallback: a three.js custom layer.

## 6. How the allowed space is computed (implemented)

- Validate the simple plot (100–50,000 m², at most 200 vertices), clean short/collinear edges and use an ellipsoidal local tangent plane for engine areas and setbacks. Site lookup uses an approximate equirectangular frame.
- R34a: find measured positive-length adjoining public-road stretches within width/2 + 3 m and 20°; apply per-stretch setbacks. Manual frontage labels cannot remove measured stretches or invent adjacency. Refuse unsupported choices; warn on conflicts and width-dependent frontage.
- Subtract mitred and square-capped forbidden zones with Clipper2, including mapped waterways and (high-rise) public ROW plus the 6 m clearance. Low-rise tiers allow 2/3 m openings setbacks and the small-building road setback where applicable. The whole high-rise / extra-large regime keeps the 6 m boundary clearance. R25 screens width and connectivity, not detailed fire-lane layout.
- R17/R18: partition by governing near-road fields, including non-fronting public roads within the 40 m search radius. Apply wider-road exemptions only where their geometric conditions hold. Clip and lift each cell to the governing plane and regime/display cap. Numeric rule switches do not modify gold geometry.
- FAR-counted area cap = 8 × plot area by default, with a conditional bonus up to 20%; gross GFA always includes parking, with R13 off excluding parking from zoning FAR only. Open land ≥ max(4% of gross GFA, applicable building-law plot share: 30% condo/hotel or 10% office). B also checks gross FAR 10 under R26. R6 assumes open land is plantable.
- Bounded massing search: floor plates clipped to the allowed regions (including parapet in plane test). A tries perimeter/courtyard/bar masks and a small-building variant; B tries podium and tower variants with actual parking demand, roof rescue-square test and R24 frontage/continuity. Daylight-depth assumption: 12 m to a facade; bars 20–24 m deep. Floor usability (minimum width, narrow wings and appendages) is not checked. If B fails, C tries differing garden trims of A and fewer storeys where possible. Keep rejected attempts separate; zero/one fitting option is possible.
- Checks use actual gross GFA, counted FAR, floor plates, open land and modelled unit counts. Each scheme's checklist and whole-m² floor rows reconcile with its headline GFA, including grouped report rows. Parking bay and room layouts, actual planting, fire stairs, special-area ordinances and EIA determination remain out of scope.

See [RULES.md](RULES.md) for implementation qualifications, [README example](README.md#example) for current output and [engine source](src/engine/) for detail.

## 7. Stack

Versions are the latest released at least two weeks before 4 Dec 2026, checked on npm by the research agent.

| Library | Version | Licence | Why |
|---|---|---|---|
| Vite | 8.3.8 | MIT | Fast dev and build; MapLibre 6's worker import verified to build |
| TypeScript | 6.0.3 | Apache-2.0 | Typed geometry; stable tooling line |
| React + react-dom | 19.3.1 | MIT | React panel. Plain `useEffect` around the map, no react-map-gl (v6 compatibility unverified). |
| zustand | 5.1.0 | MIT | One small store: plot, roads, type, toggles; derived results computed asynchronously in workers |
| maplibre-gl | 6.19.0 | BSD-3 | Open-source map; native `fill-extrusion` for 10–20k context buildings; shares its depth buffer with deck |
| @deck.gl/core, /layers, /maplibre | 9.4.1 (pinned identically) | MIT | Sloped and stepped polygons (`SolidPolygonLayer` with `_full3d`), translucency, outlines, picking, interleaved depth. Use `MapLibreOverlay` from `@deck.gl/maplibre`, **not** `MapboxOverlay` (broken on MapLibre 6). Geometry in `METER_OFFSETS` around the plot origin to avoid jitter. |
| terra-draw + MapLibre adapter | 1.40.0 + 1.5.0 | MIT | Polygon drawing, vertex drag, midpoints, snapping, self-intersection check, `change` events for live updates |
| clipper2-ts | 2.0.1 | BSL-1.0 | Robust offsets and booleans for per-edge setbacks; runs in the engine worker |
| earcut | 3.2.4 | ISC | Triangulating lifted roof faces if needed |
| Tailwind | 4.3.5 | MIT | Client-ready controls quickly |
| vitest | 5.1.1 | MIT | Geometry property tests |
| Basemap | OpenFreeMap "liberty" | ODbL data | No key, no stated limits, commercial use allowed; hide its own extrusions near the plot |
| Hosting | GitHub Pages | – | Static; no backend needed. |

Rejected: CesiumJS (1.7 MB gzipped, default terrain/imagery need an account); standalone three.js (would rebuild map tiles, labels and camera); proj4/UTM (less accurate than the local plane at this scale); @turf/buffer (uniform offsets only, collapses on concave plots).

Renderer, report and sun study load on demand. Site data and worker transport are described in [docs/DATA.md](docs/DATA.md).

## 8. Site data (shipped)

Static GeoJSON from [prefetch.mjs](scripts/prefetch.mjs), central Sukhumvit (13.715–13.750 N, 100.550–100.600 E). No OSM/BMA API requests at runtime; OpenFreeMap tiles are external.

| Layer | Count and source |
|---|---|
| Buildings | 20,052 OSM; 300 mapped heights, 1,565 mapped level counts × 3.2 m, 18,187 footprint-size estimates |
| Roads | 4,097 OSM ways, 779 with BMA register width; remaining widths use class defaults |
| Zones | 33 BMA GIS polygons, read zone codes only; legal numbers from rule registry |
| Stations/platforms | 24 OSM mapped points |
| Waterways | 109 OSM features; covered lines flagged; all 74 line widths use defaults |

See [data details](docs/DATA.md), [stats](public/data/stats.json) and [attribution](public/data/ATTRIBUTION.md). No Google or Overture heights/footprints are shipped.

## 9. What a reviewer will try to break, and how it holds

| Attack | How the tool holds |
|---|---|
| Self-intersecting or bow-tie polygon | Map drawing and corner edits reject self-intersections with an inline message; the previous valid study stays on screen for a rejected change. The engine also validates submitted outlines. |
| Very concave plots (L, U, flag lots with a narrow access strip) | Per-edge and per-frontage-stretch mitred forbidden zones subtracted from the plot, not a single buffer; notches and necks handled; multipolygon results supported. Unit property tests check distances to each edge for uniform per-edge setbacks (≥ d_i − 1 mm). |
| Acute spikes and collinear edges with different setbacks | Mitre capped; square-strip safety net. Redundant collinear corners are cleaned; differing measured frontage stretches on the cleaned side retain their own setback distances. |
| Tiny, sliver, or too-narrow plot | Plots under 100 m² are refused with the minimum-area message. For supported-area slivers, an empty envelope names the setbacks that leave nothing to build on; rejected schemes explain why they do not fit. |
| Huge plot (a whole block) | Area capped at 50,000 m² with a message. |
| Plot over a road or canal, outside ย.10, outside the data box | Warnings for overlap with road right-of-way; a public road through the plot is refused; partial uncovered-water overlap warns, ≥99% overlap refuses. Outside mapped ย.10: no result, a clear message and directions to redraw inside the outlined supported area. |
| Plot touching no road, or several | No frontage: study refused with an explanation and next action (Q17). Several: R17/R18 evaluated per point; each road's width editable. |
| Absurd road width (0, 500 m) | Typed entries outside 2–80 m are refused with a message; the last valid width and its source stay in use. A valid edit switches the source to "user"; widths restored from links are clamped. |
| Rapid edits, dragging vertices fast, switching type/road repeatedly | Inputs coalesced on animation frames and computed in a worker; last edit wins, no reloads; stale analysis results are not shown for a changed input. |
| Numbers that don't add up | Single source of truth (section 6); tests assert totals; checklist reads the same numbers as the table. |
| High-rise edge cases: 22.99 m vs 23.00 m roof deck; GFA 9,999 vs 10,000 m² | Thresholds implemented exactly as written (≥ 23.00 m; ≥ 10,000 m²) with unit tests at the boundary. The browser shows the inequalities and the generated schemes' checks; exact roof deck/GFA are not editable inputs. |
| Tiles or data hosts down | Data shipped with the app; failed basemap style falls back to plain ground with a notice. Tile failures leave the shipped layers and study usable. A missing required shipped file blocks calculation with retry; missing optional context is disclosed. |
| WebGL2 missing | MapLibre 6 needs WebGL2: catch the init error and show a clear message. |
| Reload, share, back button | Study inputs in the URL hash; reload and back/forward between shared links restore the study. Edits replace the current history entry rather than creating one per edit. |
| Small laptop screen, trackpad, weak GPU | Browser test at 1280 × 800 with 4× CPU throttle covers the scrollable panel, scheme selection and map zoom; sustained slow map movement reduces rendering detail without changing study results. |
| "Is this law right?" | Rule rows show clause, source link and confidence; assumptions listed with their effect and related rule links. Modelled rules are toggleable; editable inputs have their own controls. |

## 10. Time plan (IST)

Deadline Sun 6 Dec 14:10. Code freeze Sun 10:00.

| When | What | Exit check |
|---|---|---|
| Fri 14:10–15:15 | Research and plan (this) | RULES, PLAN, DECISIONS, AI-NOTES committed |
| Fri 15:15–16:45 | **Spike**: Vite + React + MapLibre + deck; prefetch script (OSM buildings/roads, BMA roads, ย.10 zones); render context + a sloped test polygon; terra-draw | Risk 3 answered (occlusion, FPS throttled); data in repo |
| Fri 16:45–17:15 | Risk 1 test: road widths on 10 named roads; frontage auto-detect on 10 plots | Numbers written into DECISIONS/AI-NOTES |
| Fri 17:15–19:45 | **Envelope engine** in ENU: validation, per-edge setbacks, regimes and tiers, height planes, totals; vitest property tests | Tests green on rectangle, L, U, flag-lot, corner plot |
| Fri 19:45–21:30 | Envelope in 3D; rules panel with sources; per-rule toggles/highlight; road picker and width override; building-type switch; live updates | All live without reload |
| **Fri 21:30–22:00** | **First live deploy** (needs Madhav's go-ahead: public repo + static host) | Public URL loads in a private window |
| Fri 22:00–00:30 | Designs A and B with floor tables and checklists | Two designs pass on the demo plot; totals reconcile |
| Sat 00:30–07:30 | **Sleep** | |
| Sat 07:30–12:30 | Accuracy: multi-road rules (R18), concave and edge cases from section 9, waterways, office type rules, boundary tests at 23 m / 10,000 m² | Break table rows pass |
| Sat 12:30–13:30 | Break | |
| Sat 13:30–18:00 | Client polish: layout, materials, camera presets, legend, summary card, URL state, performance pass | Feels finished on 1280 × 800, throttled |
| Sat 18:00–20:00 | Break-it session: fresh-eyes review agent plus manual attacks; fixes; deploy | No open crash bugs |
| Sat 20:00–22:30 | Could-haves (export, bonuses, Thai units, Design C); deploy | |
| Sat 22:30–Sun 06:30 | **Sleep** | |
| Sun 06:30–10:00 | Final fixes, **freeze 10:00**, final deploy, tag | Live link and repo final |
| Sun 10:00–13:00 | Madhav writes the one-pager, setup answers, about-you; export transcripts (handle the access key); assemble the doc; check every link in a private window | Doc complete |
| Sun 13:00–13:30 | `time_left`, `submit_application`, `check_submission` | Receipt ID saved |
| Sun 13:30–14:10 | Buffer | |
