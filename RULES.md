# RULES

The rules the tool applies for a **condominium in zone ย.10 (high-density residential, brown), Bangkok**, as at 4 Dec 2026, plus the rows for the other building types in the registry (`BUILDING_TYPES` in `src/engine/rules.ts`): **office** (R8a, R16, R36) and **hotel** (R8b, R15a, R35). How to add a type, rule or zone: [docs/EXTENDING.md](docs/EXTENDING.md).

How this was researched: AI research agents read the Thai legal texts on 4 Dec 2026, and I spot-checked the load-bearing clauses myself in the downloaded Thai text (marked ✔ below). Nothing here has been reviewed by a Thai lawyer or architect. Translations are ours.

**Confidence:** H = read in the legal text and consistent across sources; M = read, but interpretation or applicability is ours; L = not confirmed, placeholder only.

## Sources

| ID | Document | Where we read it | Language |
|---|---|---|---|
| **CP56** | กฎกระทรวงให้ใช้บังคับผังเมืองรวมกรุงเทพมหานคร พ.ศ. 2556 (Bangkok Comprehensive Plan, Ministerial Regulation 2013). Royal Gazette vol. 130, part 41 ก, 16 May 2013; errata vol. 130, part 91 ก, 9 Oct 2013 | BMA-compiled PDF reproducing the Gazette pages: https://download.asa.or.th/03media/04law/cpa/mr56-bma.pdf (Gazette site returned 403) | Thai |
| **TPA62** | พ.ร.บ.การผังเมือง พ.ศ. 2562 (Town Planning Act 2019), Royal Gazette vol. 136, part 71 ก, 29 May 2019 | Downloaded Thai text, ss. 2, 109–111 | Thai |
| **GIS** | BMA official zoning map service, layer 1 "แผนผังข้อกำหนดการใช้ประโยชน์ที่ดิน" (2013 plan) | https://cpudgiapp.bangkok.go.th/arcgis/rest/services/GI_Platform/BMAGI_Planing/MapServer/1 | Thai attributes |
| **DRAFT** | Draft 4th revision of the Bangkok plan, 90-day posting edition (Jul 2026) | Links on https://plan4bangkok.com/process/ | Thai |
| **BCA** | พ.ร.บ.ควบคุมอาคาร พ.ศ. 2522 (Building Control Act), consolidated to amendment 5 (2015) | https://download.asa.or.th/03media/04law/cba/cba22-upd60.pdf | Thai |
| **MR55** | กฎกระทรวง ฉบับที่ 55 (พ.ศ. 2543), consolidated with MR 58, 61, 66, 68 | https://download.asa.or.th/03media/04law/cba/mr/mr43-55-upd68.pdf | Thai |
| **MR33** | กฎกระทรวง ฉบับที่ 33 (พ.ศ. 2535) (high-rise and extra-large buildings), consolidated with MR 42, 50, 69 | https://download.asa.or.th/03media/04law/cba/mr/mr35-33-upd69.pdf | Thai |
| **MR7** | กฎกระทรวง ฉบับที่ 7 (พ.ศ. 2517) (parking), consolidated with MR 64 | https://download.asa.or.th/03media/04law/cba/mr/mr17-07-upd64.pdf | Thai |
| **BMA44** | ข้อบัญญัติกรุงเทพมหานคร เรื่อง ควบคุมอาคาร พ.ศ. 2544 (Bangkok Building Control Ordinance), Gazette vol. 118, special part 75 ง, 3 Aug 2001 | https://download.asa.or.th/03media/04law/cba/bb/bb44-03.pdf (BMA's own copy returned 403) | Thai |
| **ONEP** | ONEP list of EIA notifications in force | https://www.onep.go.th/data/announced-eia-ehia.csv | Thai |
| N1 | Thansettakij, 10 Nov 2026, on the draft plan's status (secondary) | https://www.thansettakij.com/real-estate/673416 | Thai |

The ASA (Association of Siamese Architects) PDFs are unofficial consolidations of the Gazette text with amendment footnotes. We treat them as near-primary; none was compared byte for byte with the Gazette, because the Gazette site blocked our client.

## The rules

### A. Zoning: Bangkok Comprehensive Plan (CP56)

| # | Rule | Value used by the tool | Source | Conf. |
|---|---|---|---|---|
| R1 | Which plan is in force | The **2013 plan**. It had a 5-year term (CP56 ข้อ 1), but TPA62 มาตรา 111 keeps old plans in force until a replacement takes effect. The 4th revision is still a draft: public posting ran 10 Aug–9 Nov 2026, with about 5,000 petitions; expected late 2027 (N1, secondary). No Gazette publication found. | CP56 ข้อ 1; TPA62 ม. 111; N1 | H (in force) / M (draft timeline) |
| R2 | FAR = total floor area of all storeys of all buildings ÷ land area | Definition used for FAR; when R13 is off, zoning FAR uses only the FAR-counted area while total GFA remains gross | CP56 ข้อ 4 ✔ | H |
| R3 | **ย.10 maximum FAR** | **8 : 1** | CP56 ข้อ 17 (๑) ✔ "ไม่เกิน ๘ : ๑" | H |
| R4 | OSR = uncovered open space **of the land** ÷ **total floor area** (not ÷ plot area) | Required open land = 0.04 × GFA; at FAR 8 that is **32% of the plot** | CP56 ข้อ 4 ✔ | H |
| R5 | **ย.10 minimum OSR** | **4%** of total floor area, and never below the building-law open space (R15) | CP56 ข้อ 17 (๒) ✔ "ไม่น้อยกว่าร้อยละสี่ แต่…ต้องไม่ต่ำกว่าเกณฑ์ขั้นต่ำ…ตามกฎหมายว่าด้วยการควบคุมอาคาร" | H |
| R6 | Permeable planting | **≥ 50%** of the OSR open space must be permeable ground for planting | CP56 ข้อ 17 (๒) | H |
| R7 | What counts as OSR open space | Uncovered **land** only; podium roofs and roof gardens do **not** count | CP56 ข้อ 4 wording ("ที่ว่าง…ของพื้นที่ดิน") | M (our reading) |
| R8 | Condos in ย.10 | **Allowed with no size, road-width or station condition** (the prohibited-use list ข้อ 17 (1)–(29) has none for อาคารอยู่อาศัยรวม). Contrast ย.5–ย.7, where condos above 10,000 m² need a 30 m road or a station within 500 m. | CP56 ข้อ 17; ข้อ 12–14 | H |
| R8a | Offices in ย.10 (second building type) | Office with operating area (พื้นที่ประกอบการ) **> 10,000 m² prohibited**, unless on a public road with right-of-way **≥ 12 m** or within **500 m** of a mass-transit station (measured from the platform boundary, ข้อ 37). The tool approximates operating area as net floor area (assumption). | CP56 ข้อ 17 (๑๐) ✔ | H (text) / M (area approximation) |
| R8b | Hotels in ย.10 (third building type) | Hotel with **> 80 rooms prohibited** unless on a public road with right-of-way **≥ 12 m** or within **500 m** of a mass-transit station. Text: "โรงแรมตามกฎหมายว่าด้วยโรงแรมที่มีจำนวนห้องพักเกิน ๘๐ ห้อง เว้นแต่ที่ตั้งอยู่ริมถนนสาธารณะที่มีขนาดเขตทางไม่น้อยกว่า ๑๒ เมตร หรือตั้งอยู่ภายในระยะ ๕๐๐ เมตรจากบริเวณโดยรอบสถานีรถไฟฟ้าขนส่งมวลชน". The tool counts rooms as 70% of guest-floor area ÷ 32 m² (assumption). | CP56 ข้อ 17 (๘) ✔ (Thai) | H (text) / M (room count) |
| R8c | Commercial in ย.10 (e.g. retail podium) | Operating area > 5,000 m² prohibited except 5,000–10,000 m² on a road ≥ 12 m or near a station, and > 10,000 m² on a road ≥ 16 m or near a station | CP56 ข้อ 17 (๙) ✔ | H |
| R9 | Height and setbacks in the plan | **None** for ย.10; they come from building law (section B) | CP56 ข้อ 17 | H |
| R10 | FAR bonuses (off by default; toggle) | Up to **+20% combined** (ข้อ 57). Condo-eligible: affordable housing ข้อ 52 (≤4× the area provided), rainwater retention ข้อ 55 (+5% per 1 m³ / 50 m² of land), certified energy-efficient building ข้อ 56 (+5/10/15/20%). Public open space ข้อ 53 and park-and-ride ข้อ 54 are for อาคารสาธารณะ (public buildings) only, so not for a pure condo. **Per type** (registry `farBonusClauses`): condo ข้อ 52, 55, 56; office ข้อ 55, 56 (ข้อ 52 is "การใช้ประโยชน์ที่ดินเพื่อการอยู่อาศัย"; an office is not listed as อาคารสาธารณะ); **hotel ข้อ 53, 54, 55, 56** (MR55 ข้อ 1 and BMA44 ข้อ 4 list โรงแรม as อาคารสาธารณะ ✔; ข้อ 54 also needs a station within 500 m). | CP56 ข้อ 50–57 ✔; MR55 ข้อ 1 definition of อาคารสาธารณะ ✔ | H (amounts) / M (eligibility) |
| R11 | Subdivision | If a used plot is subdivided, FAR and OSR are tested over all resulting plots together | CP56 ข้อ 17 (๑) ✔ | H |
| R12 | Does FAR depend on road width? | **No**, not in the 2013 plan. Road width only gates uses in some zones (ข้อ 36), and building-law setbacks and height (section B). | CP56 ข้อ 8–33, 36 | H |
| R13 | Parking floor area counts in GFA | **Yes, counted** (conservative). CP56 exempts only the *extra* public parking of ข้อ 54, which implies normal parking counts. Switching R13 off leaves parking floors out of the zoning FAR test (they still count for R24 total floor area, R26 building-law FAR and the 1-per-120 m² parking rule); the card, report, cap share and R3 checklist all use the same FAR-counted area and label exclusions. The assumptions list reports conditional massing potential if parking were excluded. | CP56 ข้อ 54 วรรคสอง (inference) | M |

### B. Building law: BCA, MR 55, MR 33, MR 7, Bangkok ordinance 2544

How they combine: BMA44 was made under BCA ม. 9 and ม. 10(1), i.e. it adds detail to the ministerial regulations and may not conflict with them. **The tool applies the stricter of MR 55 and BMA44 for each value, plus MR 33 when it is triggered.** Area-specific ordinances made under ม. 10(2) do override; they are out of scope (R28). This is our legal reading (M).

| # | Rule | Value used by the tool | Source | Conf. |
|---|---|---|---|---|
| R14 | **Road setback** (building line) | Road width W < 6 m: 3 m from the road **centreline** (all buildings). For buildings > 2 floors or > 8 m (applied to **every floor** of that scheme): W < 10 m: **6 m from centreline**; 10 ≤ W ≤ 20 m: **W/10 from the road boundary**; W > 20 m: **2 m from the road boundary**. | MR55 ข้อ 41; BMA44 ข้อ 50 | H |
| R15 | **Open space (ที่ว่าง) for residential buildings, incl. condos** | **≥ 30% of plot area** (so coverage ≤ 70%). The zoning OSR (R4–R5) usually binds first at high FAR. Open space may include pools, outdoor parking and structures ≤ 1.20 m high with nothing over them. | BMA44 ข้อ 52(1) ✔ "ไม่น้อยกว่า 30 ใน 100 ส่วนของพื้นที่ที่ดิน"; MR33 ข้อ 6; definition BMA44 ข้อ 4(36) | H |
| R15a | Open space, **hotel** | **≥ 30% of plot area** (as residential). BMA44 ข้อ 4(112) defines อาคารอยู่อาศัย as a building "ซึ่งโดยปกติบุคคลใช้อยู่อาศัยได้ทั้งกลางวันและกลางคืน ไม่ว่าจะเป็นการอยู่อาศัยอย่างถาวรหรือชั่วคราว" (lived in day and night, permanently **or temporarily**), and ข้อ 52(2) puts อาคารสาธารณะ at 10% "แต่ถ้าอาคารนั้นใช้เป็นที่อยู่อาศัยด้วยต้องมีที่ว่างตาม (1)". A hotel is both; **ambiguous, we take the conservative 30%**. The 10% reading would allow a larger footprint. | BMA44 ข้อ 4(112), 52(1)–(2) ✔ (Thai) | M |
| R16 | Open space, non-residential (office building type) | ≥ 10% of plot area (30% if any residential use) | BMA44 ข้อ 52(2) ✔ | H |
| R17 | **Height plane** | Height at **any point** ≤ **2 × the horizontal distance** from that point, perpendicular to the **far boundary of the nearest public road**: "ไม่เกินสองเท่าของระยะราบ วัดจากจุดนั้นไปตั้งฉากกับแนวเขตด้านตรงข้ามของถนนสาธารณะที่อยู่ใกล้อาคารนั้นที่สุด". A sloped plane, not a flat cap: H = 2 × (W + s) at a facade set back s from the near road boundary. Height is measured from road or ground level to the highest point (for pitched roofs, to the top of the top-floor wall). **Which road:** the text says the public road nearest the building, **frontage or not**. The tool takes, **per point**, the road whose near boundary is nearest (our reading: a building near two roads gets each one's plane on its own side), among the plot's frontage roads and every other public road whose centreline is within **40 m** of the plot (the UI's road search radius; a road farther off gives at least 2 × 40 m at the boundary). Not used: OSM `service` lanes with no BMA register width (likely private, as for the road-crossing check), and a road whose nearest stretch points at the plot (its straight-line extension would cut through it; e.g. a dead end). Each road is a straight line through its stretch nearest the plot or frontage. Identical collinear planes are merged before R18; tied near-boundary fields take the lower plane, never add volumes. Envelope extrema are taken at vertices of each clipped governing cell, including interior plane junctions. | MR55 ข้อ 44 ✔ (Thai); BMA44 ข้อ 49 | H (text) / M (per-point reading, road choice) |
| R18 | Several roads | Roads on opposite sides ≤ 60 m apart and building width along the wider road ≤ 60 m: use the **wider** road (ข้อ 45). Corner of two roads: use the **wider** road if the building's length along the narrower road ≤ 60 m (ข้อ 46). Otherwise the nearest road. Applied **only between roads the plot fronts** (ข้อ 45–46 speak of a building between or at the corner of roads): the wider fronted road's plane replaces the narrower fronted roads' wherever those are nearest; a public road the plot does not front keeps its own plane where it is nearest (R17). The plot's extent stands in for the building's length. | MR55 ข้อ 45–46 | H (text) / M (our implementation) |
| R19 | **High-rise building** (อาคารสูง) | Height **≥ 23.00 m** measured from ground to the **roof-deck floor** (parapets and lift overruns excluded). | MR33 ข้อ 1 | H |
| R20 | Extra-large building (อาคารขนาดใหญ่พิเศษ) | Total floor area **≥ 10,000 m²**, or any single floor ≥ 10,000 m² | MR33 ข้อ 1 | H |
| R21 | Boundary distance, low-rise, walls with openings or balconies | Height ≤ 9 m (and ≤ 2 floors in Bangkok): **2 m**; > 9 m and < 23 m (or floor 3 and above in Bangkok): **3 m** | MR55 ข้อ 50; BMA44 ข้อ 54 | H |
| R22 | Boundary distance, blank walls | MR55: ≥ 0.5 m (on the boundary only if ≤ 15 m and with the neighbour's written consent). BMA44: **≥ 1 m all round (≤ 15 m tall), ≥ 2 m all round (> 15 m)**. Tool default assumes condo walls have openings on every side, so R21 governs; blank walls are an option. | MR55 ข้อ 50; BMA44 ข้อ 55 | H |
| R23 | **High-rise or extra-large: 6 m all round** | **Every part** of the building, above **and below** ground (foundations excluded), ≥ **6 m** from public roads and other owners' land. This applies to the whole building, podium and basements included, not only the floors above 23 m. The engine offsets the actual near road boundary (centreline ± half right-of-way) and other plot boundaries, also removing buffered public road centrelines from the footprint. If the drawn plot overlaps the mapped right-of-way, R23 and R25 remain **Needs a check**, even after modelling clearance. | MR33 ข้อ 4 | H |
| R24 | High-rise frontage | One plot side **≥ 12 m** on a public road with right-of-way **≥ 10 m** (≥ **18 m** if total floor area > 30,000 m²), continuing to another public road of that width. Use the **actual scheme GFA including parking**, not the theoretical FAR cap; only a single contiguous plot side qualifies, not summed disjoint lengths. Continuity uses the mapped road network; absent qualifying evidence, the check is **Needs a check**, not Passes. | MR33 ข้อ 2 | H |
| R25 | Fire lane | Carriageway **≥ 6.00 m**, open to the sky, **all round** a high-rise building. Pass only when R23 clearance is confirmed by the model; otherwise Needs a check. | MR33 ข้อ 3 | H |
| R26 | Building-law FAR cap when high-rise present | **≤ 10 : 1** (not binding in ย.10, where zoning gives 8) | MR33 ข้อ 5 | H |
| R27 | Waterway setback | From the waterway boundary: **3 m** (< 10 m wide), **6 m** (≥ 10 m), **12 m** (lakes, sea) | MR55 ข้อ 42 | H |
| R28 | Special-area ordinances (Rattanakosin heights, palace surroundings, road-frontage use bans on e.g. Ratchadaphisek, Rama 9; Suvarnabhumi area) | **Out of scope**; tool warns that it does not check them. None of the ย.10 demo sites in Sukhumvit is in the Rattanakosin areas. | BCA ม. 10(2); ASA index https://asa.or.th/bb-zonings/ | M |
| R29 | **Parking** for a condo > 2,000 m² | Spaces = **max(number of units ≥ 60 m², ⌈GFA ÷ 120⌉)**, fractions round up. Units < 60 m² carry no per-unit requirement. Units come from the **unit mix** (assumption, default studio 28 m² 30% / 1-bed 35 m² 55% / 2-bed 65 m² 15%): units = 75% of residential floor area ÷ weighted average size, split by share; BMA44 ข้อ 83(3), 84(3) give 1 space per unit for units ≥ 60 m². Parking floors count in GFA (R13), so the requirement is iterated to a fixed point. | MR7 ข้อ 2(3), 3(1)(ค), 3(1)(ซ); BMA44 ข้อ 83–85 | H |
| R30 | Parking geometry | Bay 2.40 × 5.00 m at 90°; aisle 6.00 m (> 60°); two-way driveway ≥ 6 m; driveway mouth ≥ 20 m from a junction | BMA44 ข้อ 86–90 | H |
| R31 | Minimum unit size | **20 m²**; bedroom ≥ 8 m², narrowest side ≥ 2.50 m | MR55 ข้อ 19–20 | H |
| R32 | High-rise roof and stairs | Clear roof area ≥ 10 × 10 m for air rescue; ≥ 2 fire stairs | MR33 ข้อ 29, ข้อ 22 | H |
| R33 | EIA for condos (and hotels) | Notification in force: ONEP 2566 (effective 6 Jan 2024). **Threshold not read** (PDF unreachable). The commonly quoted "≥ 80 units or ≥ 4,000 m²" is shown only as an **unverified flag**, never as a pass/fail. | ONEP CSV | **L** |

| R36 | **Parking for an office** | Offices with ≥ **300 m²** of working rooms need parking (BMA44 ข้อ 83(6): "สำนักงานที่มีพื้นที่ห้องทำงานรวมตั้งแต่ 300 ตารางเมตรขึ้นไป"; MR7 ข้อ 2(6) the same with "พื้นที่"). **1 space per 60 m²** (BMA44 ข้อ 84(6): "สำนักงาน ให้มีที่จอดรถ 1 คันต่อพื้นที่อาคาร 60 ตารางเมตร"; MR7 ข้อ 3(1)(ฉ): "ไม่น้อยกว่า 1 คันต่อพื้นที่ 60 ตารางเมตร เศษของ 60 ตารางเมตร ให้คิดเป็น 60 ตารางเมตร"). Large building (> 2,000 m², ข้อ 84(16)): **at least ⌈GFA ÷ 120⌉**, whichever is more; fractions round up (ข้อ 85). **Area base (our reading, assumption listed):** the gross area of the office floors, without the lobby and parking floors. ข้อ 84(6) says "พื้นที่อาคาร"; ข้อ 83 measures an office by its rooms, leaving out toilets, lifts, vaults and unused archives, so a net area could be argued (about 10–20% fewer spaces); counting parking floors too would need about 1.5 times the spaces. | BMA44 ข้อ 83(6), 84(6), 84(16), 85 ✔; MR7 ข้อ 2(6), 3(1)(ฉ), (ซ) ✔ (Thai) | H (ratio) / M (area base) |
| R35 | **Parking for a hotel** | BMA44 ข้อ 84(2): ≤ 100 rooms: **10 spaces for the first 30 rooms, + 1 per 5 rooms** above 30; > 100 rooms: that rate for the first 100 (24 spaces) **+ 1 per 10 rooms** above. Large building (> 2,000 m², BMA44 ข้อ 84(16); MR7 ข้อ 3(1)(ซ)): **at least ⌈GFA ÷ 120⌉**, whichever is more (ข้อ 85; fractions round up). Halls add 1 per 10 m² (ข้อ 84(17); MR7 ข้อ 3(1)(ข) as amended by MR64: 1 per 10 m² hall + 1 per 20 m² commercial); the tool assumes a rooms-only hotel with no hall or shops (assumption, listed). MR64 removed MR7's per-room hotel ratio, so the BMA44 per-room count is the stricter one in Bangkok (Q7). Also not applied: the alternative large-building trigger (≥ 15 m tall and > 1,000 m², MR7 ข้อ 1(12)), which matters only for 1,000–2,000 m² hotels. | BMA44 ข้อ 83(2), 84(2), 84(16)–(17), 85 ✔; MR7 ข้อ 1(12), 2(2), 3(1)(ข), (ซ) ✔ (Thai) | M |

### C. Road width (the input most rules depend on)

| # | Point | Call | Source | Conf. |
|---|---|---|---|---|
| R34 | "Road width" means the **right-of-way (เขตทาง)**, boundary to boundary including footpaths, not the carriageway | Use right-of-way; preserve exact input width in calculations, sensitivity samples and threshold labels. | BMA44 ข้อ 4(4) defines เขตทาง; MR33 uses เขตทาง explicitly; MR55 ข้อ 41 says only "ความกว้าง" | M-H |
| R34a | Which plot edges front a road (tool heuristic, not law) | An edge is a frontage if its midpoint is within **W/2 + 3 m** of the centreline and it runs within **20°** of it; the user can mark edges by hand. Because this depends on the width, an edge that runs along a road whose centreline is within **15 m** but is not a frontage at the current width gets a **warning naming the width at which it would count** (2 × (distance − 3 m)), since R14 and R24 change with it. | Tool assumption (`ASSUMPTIONS.frontageExtraM`, `frontageHintM`) | – |

### Implementation notes after the independent review (4 Dec 2026)

- **R14:** The low-rise envelope shows the union of small-building and taller-building possibilities (the road-setback tier changes at 8 m); a scheme over 2 storeys or 8 m must use the stricter road setback at its ground plate as well as every upper plate. Scheme A also tries a small-building variant where the relaxed setback can matter. The scheme height includes the modelled parapet.
- **R17/R18:** Geometry is integrated once per governing cell; the display cap still includes the existing slim-tower/FAR and 250 m display limits. The height-plane maximum is evaluated over clipped cell vertices, not just original footprint corners.
- **R23/R25:** The road boundary is approximated by the mapped centreline and its right-of-way width; the high-rise setback is never less than 6 m from the drawn plot edge, and increases where the road encroaches. Other nearby mapped public roads also remove space. A plotted overlap is not a surveyed boundary, so its clearance/fire-lane checks cannot be marked as passes.
- **R24:** Cleaned collinear plot edges form one side; separated sides do not add together. The road network uses shared mapped vertices as junction evidence, follows consecutive same-name segments at or above the required width and looks for a distinct named qualifying public road. Different IDs alone do not prove different roads; geometric crossings without a shared vertex are not assumed to be junctions. The graph includes mapped roads beyond the immediate geometry search radius. Missing or ambiguous continuity yields a warning, not a legal finding. A scheme may have no failures yet still need this verification.
- **R34 / public status:** The original BMA registration and OSM class determine the private-service-lane heuristic. A width edit does not change those attributes. Width sensitivity only announces a possible tower when the generated B has positive GFA, is high-rise/extra-large, has no failed checks, and its enabled R23/R24 checks pass. Threshold figures retain the exact typed width; a width below 10 m is not evaluated or labelled as 10 m.

## Where sources disagree, and which we follow

| Topic | Source A | Source B | We follow |
|---|---|---|---|
| Base of the 30% open space | MR55 ข้อ 33: the largest floor of the building | BMA44 ข้อ 52 and MR33 ข้อ 6: plot area | **Plot area** (stricter; applies in Bangkok) |
| Blank-wall distance | MR55 ข้อ 50: 0.5 m, or on the boundary with consent | BMA44 ข้อ 55: 1 m (≤ 15 m) / 2 m (> 15 m) all round | **BMA44** (stricter) |
| Leniencies in BMA44 | BMA44 ข้อ 50 exempts small residential buildings from the road setback; ข้อ 49 lets buildings near an 80 m road use the widest road | MR55 has no such exemptions | **MR55** (a ม. 10(1) ordinance cannot relax an MR). Neither matters for a ย.10 condo. |
| FAR/OSR in the BMA zoning GIS | GIS fields: พ.3-16 FAR 8 / OSR 4; ย.9-4 FAR 6 / OSR 5; ศ.2 OSR 75 | CP56 text: 7 / 4.5; 7 / 4.5; 7.5 | **CP56 text**. The tool reads only the zone code from GIS and takes numbers from this table. ย.10 polygons showed no anomaly. |
| Which plan | DRAFT 4th revision: renumbered zones (draft "ย.10" is orange with FAR 5.5), 30,000 m² condo caps, OSR over *usable* floor area, +25% bonus cap | CP56 (2013) | **CP56**, the law in force. The draft is mentioned only as a note. |
| Road width data | BMA road register `ROAD_WIDTH` (right-of-way) | Asok Montri's `ROAD_WIDTH` 13.5 m equals its carriageway width, which looks wrong | BMA value as default, always shown with its source and **editable**. |
| Building-to-building gap as a width proxy | Soi 23 median gap 58.8 m | BMA right-of-way 12 m | Never use the gap as width; sanity check only. |

## Not confirmed

- Byte-level match of the ASA/BMA copies with the Royal Gazette (blocked by the Gazette site).
- The legal chain keeping the 2013 plan alive between May 2018 and Nov 2019 (current basis TPA62 ม. 111 is confirmed).
- Any amendment to the 2013 Bangkok plan that would explain the GIS anomalies; any amendment to BMA44 since 2001 (ASA lists none; one website claims a 2026 update, unverified).
- That MR55 ข้อ 41 "width" means right-of-way: no official ruling found (R34).
- Whether parking floor area counts in GFA for the zoning FAR (R13) and in the 1-per-120 m² parking rule (R29).
- Whether basements under open space or pools count as OSR open space.
- Whether a condo with a public-use podium can use bonuses ข้อ 53–54.
- The EIA threshold (R33).
- Height limits in the Chao Phraya banks, Inner/Outer Rattanakosin and airport ordinances (R28).
- Office parking (R36): which floor area "พื้นที่อาคาร" in BMA44 ข้อ 84(6) means. We use the gross office floors, without parking floors (M).
- R17 per point vs one road for the whole building: ข้อ 44 says "the public road nearest the building"; we give each point its nearest road (M).
- Whether a hotel counts as residential (30%) or public (10%) for open space (R15a): we take 30%.
- Hotel room size and the absence of meeting halls (R8b, R35) are design assumptions.
- How "operating area" (พื้นที่ประกอบการ) maps to floor area for offices (R8a).
