# DECISIONS

General Machines answers no questions, so each open point is a call, logged here with its time (IST). Rule numbers refer to [RULES.md](RULES.md); question numbers to [PLAN.md](PLAN.md) section 4.

| Time (IST) | # | Decision | Why |
|---|---|---|---|
| Fri 4 Dec 14:43 | Q1 | Use the **2013 Bangkok Comprehensive Plan**, not the draft 4th revision. | It is the law in force (TPA 2019 s.111); the draft finished public posting on 9 Nov 2026 with ~5,000 petitions and is expected late 2027. The draft renumbers zones, so mixing them would be wrong. |
| Fri 4 Dec 14:43 | Q2 | Zone **ย.10** (high-density residential, brown; FAR 8, OSR 4%). Demo site Phrom Phong, Sukhumvit 39–49 (ย.10-4). | Common condo zone; no condo size/road/station conditions; building-law rules decide the shape; official polygons and good OSM coverage. |
| Fri 4 Dec 14:43 | Q3 | Building types: **condo** (full) and **office**; hotel only if time allows. | The brief requires a live building-type change. Office differs meaningfully in ย.10: > 10,000 m² needs a ≥ 12 m road or a station within 500 m (R8a), and open space is 10% not 30% (R16). |
| Fri 4 Dec 14:43 | Q4 | Road width = **right-of-way**. Default from the BMA road register, else a class default; always shown with its source and editable. | Bangkok ordinance defines เขตทาง as boundary to boundary; MR 33 uses it explicitly. OSM has no widths. |
| Fri 4 Dec 14:43 | Q5 | The user **draws the plot** on the map. | No open cadastre for Bangkok. |
| Fri 4 Dec 14:43 | Q6 | Assume condo walls have **openings on every side** (2 m / 3 m setbacks); blank walls optional. | Conservative and realistic for condos. |
| Fri 4 Dec 14:43 | Q7 | Apply the **stricter of MR 55 and the Bangkok ordinance 2544** per value; MR 33 on top when triggered. | The ordinance was made under BCA s.10(1), so it supplements and cannot relax the MR. |
| Fri 4 Dec 14:43 | Q8 | Height plane governed per point by the **nearest road**, or the **wider road** where MR55 ข้อ 45/46 conditions hold. | Text of ข้อ 44–46. |
| Fri 4 Dec 14:43 | Q9 | **Parking counts in GFA.** | CP56 exempts only extra public parking (ข้อ 54), implying normal parking counts. Conservative. |
| Fri 4 Dec 14:43 | Q10 | Two designs: **A mid-rise below 23 m**, **B tower on podium**; each maximises floor area within its own legal regime. | The 23 m high-rise threshold is the real fork in Bangkok condo feasibility: above it the whole building, podium and basements included, must be 6 m from all boundaries and needs a ≥ 10 m road. |
| Fri 4 Dec 14:43 | Q11 | Design assumptions (labelled in the UI): 3.0 m residential floors, 4.5 m ground floor, 3.0 m parking floors, 18–22 m slab depth, 75% net/gross, 30 m² per parking space incl. aisles. | Not law; typical values, to be refined. |
| Fri 4 Dec 14:43 | Q12 | FAR bonuses **off by default**; three condo-eligible toggles, capped +20% combined. | CP56 ข้อ 52, 55–57; ข้อ 53–54 are for public buildings. |
| Fri 4 Dec 14:43 | Q13 | Special-area ordinances, airport heights and EIA are **not checked**; shown as warnings. EIA threshold is an unverified flag, never pass/fail. | Not confirmed from primary text today. |
| Fri 4 Dec 14:43 | Q14 | Plots must be **fully inside a ย.10 polygon**; otherwise warn and show no result. | Scope is one zone, done properly. |
| Fri 4 Dec 14:43 | Q15 | English UI with Thai rule names and clause numbers. | Client audience plus traceability. |
| Fri 4 Dec 14:43 | Q16 | Waterway setbacks only when an OSM waterway is within 15 m of the plot. | MR55 ข้อ 42; khlongs are common in Bangkok. |
| Fri 4 Dec 14:43 | Q17 | Plots with **no public-road frontage are unsupported**; the tool says why. | No rule found for private-soi-only plots. |
| Fri 4 Dec 14:43 | – | Read zone **codes** from the BMA GIS but take FAR/OSR **numbers from the regulation text**. | The GIS has wrong FAR/OSR in at least three polygons (พ.3-16, ย.9-4, ศ.2). |
| Fri 4 Dec 14:43 | – | Compute all areas in a **local ellipsoidal tangent plane**, never turf area or Web Mercator metres. | Measured: 1 mm vs 0.37% (turf) and 6.6% (Mercator) area error. |
| Fri 4 Dec 14:43 | – | Stack: Vite 8.3.8, React 19.3.1, MapLibre 6.19.0, deck.gl 9.4.1 via `@deck.gl/maplibre`, terra-draw 1.40.0, clipper2-ts 2.0.1, Tailwind/shadcn, vitest. OpenFreeMap basemap. | See PLAN section 7. |
| Fri 4 Dec 14:43 | – | **Prefetch** OSM and BMA data at build time; no Overpass at runtime. | Overpass returned 502 on 3 of 4 tries today; its policy discourages app use. |
| Fri 4 Dec 14:43 | – | Hosting: Cloudflare Pages (alt. GitHub Pages). **No deploy or public repo until Madhav says go.** | Standing instruction for this session. |
