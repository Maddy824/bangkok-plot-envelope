# Reference notes: brief PDF and Silicon Bricks site

Collected 4 Dec 2026 with Playwright (system Chrome, 1440×900). Historical research reference, not a description or screenshot of the shipped app; see "Do not copy" at the end.

## 1. Brief PDF vs BRIEF.md

The personal PDF (4 pages) has the same text as BRIEF.md, section for section. Differences:

- **Images:** one only, the General Machines logo (dark green mark + "General Machines" wordmark) at the top of page 1. No mock-ups, example screens, scoring rubric or sample output.
- **Formatting:** serif headings, sans body, green row labels in the constraint and judging tables, numbered section markers. Nothing to match.
- **Wording additions:**
  - The MCP server is named: `siliconbricks.co/hiring/mcp`.
  - Section 5 says the server "opens the links **signed out** and rejects any that need a sign-in". Test every link in a private window before submitting.
  - The how-to-submit details (section 6 in BRIEF.md) are folded into section 5. No new rules.
- The PDF does not contain the access key or personal details in its text.

## 2. What Silicon Bricks makes

"The AI team for your building project." AI agents do the slow work and engineers check every result. Services run across a building's life: **Concept study** (plot → permitted size → 2–3 options with a first cost), **Regulation check** on drawing sets, BIM and cost, build sequence, launch film, 3D walkthroughs, leasing in 3D, FloorSense (CCTV counts), wayfinding. Regions: India, Thailand, UAE, APAC/EMEA.

**Their concept study is the product the brief describes.** `/lifecycle/concept` shows the real tool on "a hotel over retail on Ratchadamri Road, Bangkok" (zone พ.5, 6,400 m² plot). See `sb-tool-permitted.png`, `sb-tool-options.png` and `sb-concept-realtool.png`. The brief concerns a similar workflow.

## 3. Their vocabulary (exact words)

| Concept | Their words |
|---|---|
| The tool | "Concept study"; modes "1 Study" / "2 Drawing check" |
| Workflow steps | **1 Land · 2 Permitted · 3 Brief · 4 Options · 5 Scheme** |
| Plot | "plot", "your land", "plot boundary"; header "Ratchadamri Road · 6,400 m²" |
| Rules | "bye-laws" (marketing), "Regulation", "Permitted on this plot", "What the law permits before any design", "Key parameters / All 23" |
| Rule table columns | **PARAMETER · PERMITTED · CLAUSE** |
| Rule names | "Land use zone", "FAR (floor area ratio)", "Built-up area (GFA)", "OSR (open space ratio)", "FAR bonus", "Road width, frontage", "Building height", "Setback" |
| Values | "≤ 10 : 1", "≤ 64,000 m²", "≥ 3 % of GFA", "≥ 6 m, all boundaries", "≤ 2 × distance to far side of road: 72–208 m" |
| Sources | "Bangkok plan 2556, cl.22 para. 3 (1)", "Regulation 33 cl.4", "Bangkok ordinance 2544 cl.49 para. 1" (linked, underlined) |
| Envelope | **"The buildable envelope: setbacks at the ground, the height limit above."** Map labels "72 m at the street", "208 m at the back". Also "permitted size", "permitted built-up area". |
| Designs | "options" (A, B, C), "design concepts", "massing options" (blog), "scheme" (the chosen one). Option names are plain shapes: "A · Full-width slab", "B · Slim tower, pool deck", "C · Stepped terraces", each with a one-line description. |
| Metrics | "Built-up area", "**FAR used** 8.43 of 10", "Storeys", "Height", "Rooms", "Parking 497 of 470 required", "Open space 36 % of plot", "Construction cost", "Residual". Blog: "area statement", "unit yield". |
| Checklist status | "**18 comply · 4 to settle · 7 on drawings**" (header chip and Scheme page). Not "pass/fail". |
| Use switch | "BY USE: Hotel · Residential · Office · Retail · Mixed" |
| Buttons | "Next: your brief", "Continue with option A", "Selected" / "Select", "Back", "Download the register (.xlsx)", "Share" |
| Scheme tabs | Regulation · Scenarios · Shadow · Skyline · Site · Cost |
| Honesty notes | "1,983 of the 8,789 buildings here carry a height or a storey count from the map; the rest are our estimates, so the hours are a sketch." and "How this is worked out" disclosure. |

Tone: plain, short sentences, no jargon without a "?" explainer. Thai zone codes are kept ("zone พ.5"). Thai years are used in clause names (2556, 2544).

## 4. Screen layout of their tool (1400×875 screenshots)

- **Top bar** (~50 px, white): home icon + "CONCEPT STUDY", mode pills, plot name + area, then **numbered step pills** in the centre (active = black filled, done = green number), and a right-hand **Regulation status chip** (green dot + counts).
- **Map left, panel right.** 3D map ≈ 41% width (573/1400 px), panel ≈ 59%. One vertical divider, no floating cards over the map except a **Day / Dusk** toggle (top right of map) and a one-line **caption bar** under the map ("The buildable envelope: …", "Drag to turn, scroll to zoom.").
- **Panel structure:** small caps eyebrow "STEP 2 · PERMITTED" → large heading → one grey sentence → **row of 4 stat cards** (label, big number, small grey sub-line: "FAR 10 × 6,400 m² plot") → segmented filter ("Key parameters | All 23") → table with thin row rules → sticky footer with "Back" (text) left and a black primary button right.
- **Options view:** comparison table, one column per option, each topped by a small isometric thumbnail, name, description and Select button. The selected column has a pale blue fill (≈ #eff3ff) and a dark outline; a green tag "highest residual" marks the best one. Rows: Built-up area, FAR used, Storeys, Height, Rooms, Parking, Open space, Construction cost, Residual.
- **Numbers:** big bold value with unit ("64,000 m²", "10 : 1", "72–208 m"), grey qualifier after it in smaller type ("of 470 required", "of plot"). Ranges use an en dash. Thousands separators. Thin space before % ("36 %").
- **Rule status:** a small coloured dot at the row end (green = comply, amber/ochre = conditional or to settle). Each rule name has a circled "?" tooltip.

## 5. 3D presentation

- **Camera:** high oblique aerial (about 45–55° down), looking along the main road, plot in the lower-middle. Neighbourhood context dense around it.
- **Context buildings:** untextured warm-grey/off-white extruded blocks (≈ #d9d6ce) with soft shadows, light ground, green parks (≈ #cddebd), roads in light grey with **street names drawn on the ground** in spaced caps ("RATCHADAMRI ROAD", "SOI PHETCHABURI 30").
- **Plot:** thin red outline on the ground.
- **Envelope:** translucent pale blue volume (fill ≈ #dce8e8) with blue edges (≈ #7e90b8) and vertical guide lines; it steps up from street to back (the height-from-road-width slope).
- **Designs:** the chosen massing is the only textured/coloured object: warm tan facade bands (≈ #c6b69c) for hotel floors, white podium. A faint wireframe of the envelope stays around it.
- **Labels:** white rounded pills with a coloured dot and dark text, with leader lines: "86 m · 23 storeys", "Hotel · 19 floors", "Car park · 2 floors", "Retail · 2 floors", "208 m at the back".
- **Shadow study:** neighbours that lose sun are coloured orange (≈ #eda346) and yellow (≈ #e9ca71) by severity; date pills (21 June / 21 March / 21 December) and a time slider.
- Day / Dusk lighting toggle.

## 6. Visual tokens (computed styles from siliconbricks.co)

- **Fonts:** headings and body `"Switzer Digits", Switzer, Inter, system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif`; nav `Switzer, system-ui, sans-serif`. The tool screenshots use a similar neutral grotesk (Inter-like). Weights 400 and 500 on the site; bold (600–700) for numbers in the tool.
- **Sizes:** h1 84 px (`clamp(2.6rem, 5.5vw, 4.8rem)`), h2 56 px, h3 21–34 px (`--h3: 1.375rem`), lead 20 px, body 16 px, nav 15 px. Tight negative letter-spacing on big headings.
- **Colours (site):** ink `#1b1916` (rgb 27,25,22), body `#1f1d1a`, muted text `#6b645a`, secondary `#4a453e`, hairline `#d9d3c8`, page bg warm off-white `#faf8f4`, sand panel `#f1ede5` / `#ebe7df`, white cards `#ffffff`, dark section `#1b1916`, deep green `#17221d`, **accent red-orange `#d8452b`** (primary CTA, numbered eyebrows "01").
- **Colours (tool, sampled from raster, approximate):** panel bg `#fcfaf6`, top bar `#ffffff`, card border `#e0deda`, active pill `#141915`, comply green dot `#1b6f49`, conditional dot ochre, selected column `#eff3ff`.
- **Radii:** pills/buttons `999px`; cards `18px`; small cards and option buttons `12px`; inputs `10px`; tool stat cards ≈ 8 px; step pills fully rounded.
- **Shadows:** mostly none. Raised card: `0 0 0 1px rgba(40,30,20,.08), 0 14px 34px rgba(40,30,20,.16)`. Media: `0 20px 40px -20px rgba(0,0,0,.3)`. Hairline top rule: `0 -1px 0 rgba(31,29,26,.14)`.
- **Buttons:** primary filled (black in the tool, `#d8452b` on the site), secondary = transparent with 1 px inset ring in ink; padding `0 24px`, pill shaped.
- **Spacing:** page content width 1160 px (140 px side margins at 1440), section spacing `clamp(96px, 12vw, 176px)`, 8 px pill gaps, generous whitespace.

## Initial design research observations (not current implementation requirements)

1. **Map left (~40%), panel right (~60%)**, one divider, no floating cards over the 3D except a small lighting toggle and a one-line caption under the map.
2. **Numbered step pills in the top bar** (Plot · Rules · Envelope/Brief · Options · Scheme style), plus a persistent **compliance status chip** on the right ("n comply · n to check").
3. **Rule table with PARAMETER · PERMITTED · CLAUSE columns**, clause as an underlined link with the Thai year ("Bangkok plan 2556, cl.…", "Ministerial Regulation 55 cl.…"), a status dot at row end, and a "?" tooltip on each rule name.
4. **Four stat cards above each table** (label, big bold number + unit, grey derivation line like "FAR 8 × 2,400 m² plot").
5. **Options as a side-by-side comparison table** with plain-shape names ("A · Mid-rise slab", "B · Tower on podium"), a one-line description, isometric thumbnail, "Select/Selected", and rows Built-up area, **FAR used x of 8**, Storeys, Height, Units, Parking "n of m required", Open space "% of plot".
6. **Vocabulary:** "plot", "permitted", "buildable envelope", "options", "scheme", "built-up area (GFA)", "FAR used", "comply / to settle", "storeys". Keep Thai zone codes ("zone ย.10").
7. **3D style:** untextured warm-grey context blocks, street names on the ground, thin red plot outline, translucent pale-blue envelope with blue edges, the chosen massing in warm tan with floor bands; white pill labels with leader lines ("72 m at the street", "Condo · 21 floors").
8. **High oblique camera** along the fronting road; Day/Dusk toggle; caption "Drag to turn, scroll to zoom."
9. **Tokens:** warm off-white bg (`#faf8f4`/`#fcfaf6`), ink `#1b1916`, muted `#6b645a`, hairlines `#d9d3c8`/`#e0deda`, green `#1b6f49` for comply, ochre for conditional, one accent; Inter/Switzer-like grotesk; pill buttons, 8–12 px cards, almost no shadows.
10. **Number formatting:** thousands separators, en-dash ranges, unit after value, grey qualifier in smaller type ("of 470 required").
11. **Honesty lines** in small grey text where data is estimated ("x of y buildings have a known height; the rest are estimates"), with a "How this is worked out" disclosure.
12. **Footer actions:** text "Back" left, black primary "Next: …" / "Continue with option A" right; "Share" and an export ("Download the register") on the final step.

## Do not copy

Their name, logo (the red/black cube mark), wordmark, images, videos, screenshots, marketing text and code. The screenshots in this folder are for internal reference only; keep them out of the shipped app, and consider removing them (or keeping the repo's `docs/reference/` out of the public repo) before submission. Match the conventions and vocabulary, not the assets. The shipped tool uses its own option names, palette and copy.
