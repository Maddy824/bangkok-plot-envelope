# Site data

Static GeoJSON shipped with the app in `public/data/`, built by `scripts/prefetch.mjs`.
Nothing is fetched from OSM or BMA at runtime.

- **Area:** S 13.715, W 100.550, N 13.750, E 100.600, about 5.4 × 3.9 km of central Sukhumvit
  (Asok, Phrom Phong, Thong Lo, Ekkamai, Sukhumvit 22–24, Khlong Toei, Rama IV). Features crossing the
  edge are kept whole, so geometry extends a little past the box.
- **Retrieved:** 2026-12-04. OSM came from Overpass (whole box in one query; waterways in a second
  query with the same endpoints, retries and fallbacks).
- **Coordinates:** WGS84 lon/lat, rounded to 6 decimals (about 0.1 m). Polygon outer rings are
  counter-clockwise and holes clockwise (RFC 7946).
- **Metric work:** prefetch and site lookup use a local equirectangular approximation (site lookup centred on the plot); the engine uses an ellipsoidal tangent-plane frame for authoritative plot/plate areas and setbacks.

## Rebuild

```sh
PREFETCH_CACHE=/some/dir/outside/the/repo node scripts/prefetch.mjs
```

Node 22 or newer. It has no dependencies.

**Caching.** Raw responses are cached gzipped in `PREFETCH_CACHE`. The default is
`<os tmpdir>/bangkok-plot-envelope-prefetch`, and the script refuses a path inside the repo. Delete the cache
to refetch.

**Overpass access** (`overpass-api.de`, then `overpass.kumi.systems`, then `overpass.private.coffee`):
- Each endpoint gets `OVERPASS_TRIES` tries (default 5), with exponential backoff from 10 s to 60 s.
- If the whole-box query fails everywhere, the box is split into 4 tiles.
- If that also fails, the script falls back to the OSM editing API `/api/0.6/map` in 4 × 4 tiles.
  Each tile is split again if it exceeds the 50,000-node limit.
- `OVERPASS_TRIES=0` skips Overpass.

**Status today:** every Overpass instance returned 502 or a database error on the first probes, then
a later attempt succeeded.

**Other options:**
- `SHED_MIN_M2=15` drops non-part buildings under 15 m². It is not used, because the size is fine.
- `PREFETCH_DEBUG=1` writes `debug-roads.json` with every road's match candidates into the cache.

The script also writes `public/data/stats.json`, which holds all counts and match statistics quoted below.

## Sizes

| File | Features | Raw | Gzipped |
|---|---:|---:|---:|
| `buildings.geojson` | 20,052 | 4.96 MB | 593 KB |
| `roads.geojson` | 4,097 | 1.22 MB | 172 KB |
| `zones.geojson` | 33 | 126 KB | 30 KB |
| `stations.geojson` | 24 | 3 KB | 0.5 KB |
| `waterways.geojson` | 109 | 178 KB | 37 KB |
| **Total** | | **6.49 MB** | **833 KB** |

The total is well under the 4 MB gzipped budget, so no buildings were dropped for size.

---

## `buildings.geojson`

FeatureCollection of `Polygon` features. Holes are kept.

```ts
{ h: number      // top of the building above ground, m (1 decimal)
  min_h: number  // bottom of the volume above ground, m (0 unless OSM says otherwise)
  src: 'osm-height' | 'osm-levels' | 'estimate' }
```

**Source:** OSM ways and `type=multipolygon` relations tagged `building=*` (except `no`) or
`building:part=*`.

**Multipolygons:** each outer ring of a relation becomes its own Polygon, with the inner rings that
fall inside it. Outer ways of a building relation are not emitted twice.

**Height (`h`):**
1. OSM `height`. It accepts "45", "45 m" and "45m", with a comma read as the decimal point. Values in
   feet are ignored.
2. Otherwise `building:levels × 3.2 m`, plus 1 m when levels ≥ 20.
3. Otherwise an estimate from the footprint area in m² (net of holes): under 100 → 6.5 m,
   100–500 → 13 m, over 500 → 26 m.

**Base (`min_h`):** OSM `min_height`, else `building:min_level × 3.2`, else 0. If `h ≤ min_h`, `h` is
set to `min_h + 3.2` (0 cases).

**Simple 3D Buildings:** a building outline that contains the centroid of any `building:part` is
dropped, so its parts are not hidden inside one block (61 outlines dropped). Rings with fewer than 4
coordinates are skipped (0 cases).

**Licence:** ODbL 1.0, © OpenStreetMap contributors.

**Coverage:**

| `src` | Buildings | Share by count | Share by footprint area |
|---|---:|---:|---:|
| `estimate` | 18,187 | 90.7% | 79.3% |
| `osm-levels` | 1,565 | 7.8% | 15.5% |
| `osm-height` | 300 | 1.5% | 5.2% |

Tallest values: 222 m, then several at 192–199 m. 17 features have `min_h > 0`.

**Known weaknesses:**
- **Heights are mostly guessed.** 91% of buildings (79% of area) are estimates. The estimate caps at
  26 m, so an untagged tower shows as 26 m. Render `estimate` in a lighter shade and never use it for a
  legal check.
- **3.2 m per level is an assumption.** Office towers run about 4 m per floor, so their levels-based
  heights read low.
- **Footprints are as mapped in OSM.** Some buildings are missing, some are old, and roofs and canopies
  appear as separate parts.
- **No Google Open Buildings 2.5D heights** (PLAN §8 step 3) are included yet.

---

## `roads.geojson`

FeatureCollection of `LineString` features, one per OSM way, unsplit.

```ts
{ id: string        // 'osm-<wayid>'
  name: string      // OSM name (usually Thai), else name:th, else name:en, else ''
  name_en?: string  // OSM name:en when present and different from name
  cls: string       // OSM highway tag, e.g. 'primary', 'residential', 'primary_link'
  width: number     // right-of-way (เขตทาง) width in m, see RULES.md R34
  wsrc: 'bma' | 'class-default' }
```

**Source (geometry, class and name):** OSM `highway` = motorway, trunk, primary, secondary, tertiary,
unclassified, residential, living_street and service, plus their `_link` variants. Excluded:
`service=parking_aisle|driveway` and `area=yes`.

**Source (width):** the BMA road register, `ROAD/ROAD_BMA` layers 0 (main roads, Public Works Dept) and
1 (district roads and sois). The field is `ROAD_WIDTH` = ความกว้างเขตถนน, the right-of-way.

The register is queried by bbox with `outSR=4326` and paged by 1000. It returned 53 + 264 = 317
segments, 276 of them with `ROAD_WIDTH > 0`. The basemap field `RC_RWIDTH` is all zeros and is
deliberately not used.

**Matching** of each OSM way to a BMA segment:
1. Sample the way every 10 m, in the middle of each segment piece.
2. A sample "hits" a BMA segment when it is within 12 m and the directions differ by 25° or less
   (undirected).
3. A BMA segment is a candidate if at least 60% of the samples hit it.
4. If the two names agree, a looser test is enough: at least 30% of the samples within 25 m. This
   covers BMA lines drawn a little off the OSM line.

**Comparing names:**
- Thai digits are converted to Arabic, and the prefixes ถนน, ซอย, ถ., ซ. and ตรอก are removed.
- Each parenthesised alias counts as a separate name. "สุขุมวิท 23 (ซอยประสานมิตร)" matches both
  "สุขุมวิท23" and "ประสานมิตร".
- Two names agree when they are equal, or one is a prefix of the other (at least 3 characters), or
  their character-bigram Dice similarity is at least 0.75. This tolerates Thai spelling variants such
  as พิชัยรณรงค์สงคราม and พิชัยณรงค์สงคราม.
- In all three cases the numbers must be identical, so Soi 21 never matches Soi 23 and สุขุมวิท never
  matches สุขุมวิท 23.

**Choosing the match:**
- Candidates whose names agree win. A match on the OSM main name ranks above a match on
  `alt_name` or `old_name`.
- Otherwise an unnamed candidate on either side can win.
- When both sides are named and the names disagree, the candidate is rejected. This happened for 104
  ways; e.g. Ratchadaphisek running into the Rama III segment is not given Rama III's width.
- Ties go to the higher hit share, with a small bonus for having a width.

**Width:**
- If the match has `ROAD_WIDTH > 0`, the width is that value and `wsrc` is `'bma'`.
- Otherwise the class default applies and `wsrc` is `'class-default'`. A link road uses its parent
  class's default.

| Class | Default width |
|---|---:|
| motorway, trunk | 40 m |
| primary | 30 m |
| secondary | 20 m |
| tertiary | 12 m |
| unclassified, residential | 8 m |
| living_street, service | 4 m |

These defaults are assumptions, not measurements.

**Licence:** geometry, class and name are ODbL 1.0, © OpenStreetMap contributors. Widths are BMA data
with no licence stated, © สำนักผังเมือง กรุงเทพมหานคร, cited.

**Coverage and match statistics:**
- **Matches:** 840 of 4,097 ways matched a BMA segment. 51 of those were accepted only by the looser,
  name-confirmed test. 61 matched segments have no width.
- **By count:** `wsrc` is `'bma'` on 779 ways (19%) and `'class-default'` on 3,318 (81%).
- **By length:** 32% of all road length has a BMA width, and 43% excluding `service`.
- **Named ways:** 633 of 1,120 named ways (57%) got a BMA width.
- **Named sois:** 247 of 612 ways whose name contains ซอย (40%) got a BMA width.

BMA width by class (ways):

| Class | Ways | BMA width | Share |
|---|---:|---:|---:|
| primary | 329 | 316 | 96% |
| secondary | 44 | 36 | 82% |
| tertiary | 103 | 75 | 73% |
| residential | 1,597 | 258 | 16% |
| service | 1,792 | 47 | 3% |
| motorway / motorway_link | 93 | 1 | ~0% |
| links (primary, secondary, tertiary) | 130 | 39 | 30% |

The motorways are expressways run by EXAT, which are not in the BMA register.

**Sanity checks** (value assigned, number of OSM ways):

| Road | Assigned | Expected (research) |
|---|---|---|
| ถนนสุขุมวิท (Sukhumvit Rd) | 31 m BMA on 51 of 53 ways | 31 m ✔ |
| ซอยสุขุมวิท 23 (Prasanmit) | 12 m BMA | 12 m ✔ |
| ถนนรัชดาภิเษก (Ratchadaphisek) | 40 m BMA on 26 of 34 ways; 8 ways default 30 m | 40 m ✔ |
| ถนนอโศกมนตรี (Asok Montri) | 13.5 m BMA on 20 ways; 20.5 m ("ถนนอโศก") on 6 | 13.5 m in the register, but that equals the carriageway, so it is suspect |
| ถนนพระรามที่ 4 (Rama IV) | 30 m on 50 ways, 40.6 m on 16 (two BMA segments) | plausible |
| ทองหล่อ (Soi 55 / Thong Lo) | 24 m on 16 ways, 22.5 m on 3; side sois 4.5–14.5 m | plausible |
| เอกมัย (Soi 63 / Ekkamai) | 19.5 m on 7 ways; 17 ways at class default | partial |
| ซอยสุขุมวิท 11 | 11 m on the southern way; the northern way is class default 8 m | the BMA segment stops at 13.745 N |

On Sukhumvit, the two odd ways are:
- a slip road whose OSM `alt_name` is Soi 3, which got Soi 3's 11 m;
- one way left at the 30 m default.

**Known weaknesses:**
- **One width per BMA segment.** A segment is a whole street, so variation along a soi is lost.
- **Coverage gaps.** Where the register is missing or ends, the class default applies, and 8 m for an
  unnamed residential soi may be wrong in either direction. The UI must show the source and allow an
  override.
- **Register values can be wrong.** Asok Montri's 13.5 m equals its surface width. Two segments of
  Rama IV disagree (30 m vs 40.6 m).
- **Parallel service roads.** An unnamed service way within 12 m of a soi and parallel to it inherits
  the soi's width. 47 service ways got a BMA width; spot checks show they lie on the soi's own
  alignment.
- **Different names for the same road.** OSM and BMA sometimes name the same soi differently, e.g.
  "ซอยพร้อมศรี 1" vs "สุขุมวิท 49/11". The name-conflict rule then rejects a correct match. This is a
  conservative failure: the way falls back to the class default.
- **Unsplit ways.** OSM ways are not split at junctions, so a way can carry one width across a change
  in the register.

---

## `zones.geojson`

FeatureCollection of `Polygon` features. A source MultiPolygon is split into one Polygon per part,
each with the same properties.

```ts
{ code: string    // sub-zone, e.g. 'ย.10-4' (from LUP_SUBZON, else LUP_ZONE)
  zone: string    // zone, e.g. 'ย.10' (LUP_ZONE)
  colour: string } // hex fill colour
```

**Source:** Bangkok Comprehensive Plan B.E. 2556 (2013) land-use map, BMA GIS
`GI_Platform/BMAGI_Planing/MapServer/1`, queried by bbox (intersects) with `outSR=4326`.

**Digits:** the source writes codes in Thai digits ("ย.๑๐-๔"). They are converted to Arabic digits
("ย.10-4") so they match RULES.md.

**FAR and OSR:** `LUP_FAR` and `LUP_OSR` are **not** copied, because they are wrong for some polygons
(RULES.md). Take the numbers from RULES.md by `zone`. Polygons are not clipped to the box.

**Colours:** `LUP_COLOUR` holds Thai names (เขตสีน้ำตาล …), so the hex values are assigned by zone.

| Zone | Colour |
|---|---|
| ย.1–4 (yellow) | `#ffff00` |
| ย.5–7 (orange) | `#ff9830` |
| ย.8–10 (brown) | `#b05800` |
| พ. (red) | `#ff2121` |
| ศ. (light brown) | `#c8a070` |
| ส. (blue) | `#3b6fd4` |
| อ. | `#9b4fc0` |
| อก. | `#c99be0` |
| ก.1–3 | `#d8efd0` |
| ก.4–5 | `#5cb85c` |
| ขาว, ทหาร and anything else | `#c8c8c8` |

**Licence:** no licence stated, © สำนักผังเมือง กรุงเทพมหานคร, cited.

**Contents:** 33 polygons with 33 sub-zone codes.

| Zone | Sub-zones |
|---|---|
| ย.10 | 10-4, 10-5, 10-6, 10-7, 10-8, 10-9, 10-10 |
| ย.9 | 9-18, 9-19, 9-23, 9-24, 9-26 |
| ย.8 | 8-20 |
| ย.7 | 7-13, 7-15, 7-16, 7-17 |
| ย.6 | 6-24 |
| พ.3 | 3-23, 3-26, 3-27, 3-28, 3-31 |
| พ.4 | 4-2, 4-3 |
| พ.5 | 5-2, 5-3, 5-4 |
| ส. | ส.-48, ส.-50, ส.-54, ส.-58, ส.-62 |

The source writes the ส. codes as "ส.-NN", and they are kept as they are.

**Known weaknesses:**
- **This is the 2013 plan in force.** A draft revision exists and is not used.
- **It is GIS, not the legal map.** Boundaries are approximate along roads and canals.
- **Roads are not zones.** Road reserves are inside or between polygons, not separate zones.

---

## `stations.geojson`

FeatureCollection of `Point` features.

```ts
{ name: string           // OSM name:en, else name, else '' (platforms are usually unnamed)
  kind: 'station' | 'platform' }
```

**Source:** OSM nodes, ways and relations. Ways and relations are reduced to their vertex centroid.

**Stations** match any of:
- `railway=station` with `station=subway|light_rail|monorail`;
- `public_transport=station` with any of `train`, `subway`, `light_rail` or `monorail` set to `yes`;
- `railway=station` with one of those tags.

**Platforms** match:
- `railway=platform`;
- `public_transport=platform` with one of those rail tags.

Only points inside the box are kept.

**Licence:** ODbL 1.0, © OpenStreetMap contributors.

**Contents:** 11 stations and 13 platforms.
- **BTS:** Nana, Asok, Phrom Phong, Thong Lo, Ekkamai, Phra Khanong.
- **MRT:** Sukhumvit, Queen Sirikit National Convention Centre, Khlong Toei, Phetchaburi.
- **SRT:** Khlong Tan (heavy rail; included because it is tagged `train=yes`).

**Known weaknesses:**
- **Names are English where OSM has `name:en`.** This is unlike `roads.name`, which is Thai.
- **Platforms carry no name and no line.**
- **Not all platforms are in OSM.** Elevated BTS platforms are mapped as areas or lines only in
  places.

---

## `waterways.geojson`

For the waterway setback of MR55 ข้อ 42 (3 m from a public waterway under 10 m wide, 6 m from one
10 m or wider, 12 m from a lake or the sea, measured from the waterway boundary). FeatureCollection of
`LineString` (centrelines) and `Polygon` (water areas) features.

```ts
{ id: string      // 'osm-<wayid>', or 'osm-r<relid>' for a multipolygon relation
                  // ('osm-r<relid>-<i>' if it has several outer rings)
  name: string    // OSM name, else name:th, else name:en, else ''
  kind: 'river' | 'canal' | 'stream' | 'drain' | 'ditch'   // LineString: OSM waterway tag
      | 'water'                                           // Polygon: water area
  width: number   // m. LineString: OSM width or the default below. Polygon: 0 (the area is the boundary)
  wsrc: 'osm' | 'default'   // Polygons are always 'osm'
  covered: boolean }        // LineString: culverted / covered / underground. Polygon: false
```

**Lines:** OSM ways with `waterway` = river, canal, stream, drain or ditch, kept whole (not clipped).
- **Width:** OSM `width` ("12", "12 m", "12,5"); feet, ranges and junk fall back to the default.
- **`covered`** is true when `tunnel=culvert`, `tunnel=yes`, `covered=yes` or `layer < 0`. Covered
  ways are kept so the UI can show them; covered waterways are listed/flagged and excluded from setback calculation; applicability needs verification.

Default widths when OSM has no `width` (**assumptions, not measurements**):

| kind | Default | ข้อ 42 setback that follows |
|---|---:|---:|
| river | 50 m | 6 m |
| canal | 10 m | 6 m |
| stream | 5 m | 3 m |
| drain | 3 m | 3 m |
| ditch | 2 m | 3 m |

**Polygons:** closed ways and `type=multipolygon` relations with `natural=water`,
`waterway=riverbank`, or `water` = river, canal, pond, lake or reservoir. Outer ways of a relation are
not emitted twice. Skipped: polygons under 50 m² (net of holes; 2 dropped), swimming pools
(`leisure=swimming_pool`, `water=swimming_pool|pool`; 0 found) and fountains / reflecting pools (0 found).

**Licence:** ODbL 1.0, © OpenStreetMap contributors.

**Contents** (109 features, from `stats.json` → `waterways`):

| kind | Features |
|---|---:|
| canal | 39 |
| ditch | 21 |
| drain | 13 |
| river | 1 |
| stream | 0 |
| water (polygons) | 35 |

- **Width source:** 0 of 74 lines have an OSM `width`; all 74 use the default.
- **Covered:** 20 of 74 lines (8 canal, 10 ditch, 1 drain, 1 river).
- **Named lines:** 32 of 74. Khlongs found: คลองแสนแสบ (Khlong Saen Saep, 6 ways along the north
  edge, plus a 57,000 m² water polygon for its channel), คลองไผ่สิงโต (Khlong Phai Singto, 6 ways, 3
  covered), คลองตัน (Khlong Tan), คลองบางกะปิ (Khlong Bang Kapi), คลองสามเสน (Khlong Sam Sen), คลองหัวลำโพง
  (Khlong Hua Lamphong), คลองบางมะเขือ, คลองคู่ข้างโรงพยาบาลรถไฟมักกะสัน, ลำรางเลียบทางรถไฟสายช่องนนทรี and
  คูน้ำซอยสวัสดี (Soi Sawatdi ditch, 10 ways). **No way named คลองเตย (Khlong Toei)** is in the box; the
  canal of that name runs south of 13.715 N.
- **Named water areas:** บึงยาสูบ (Benjakitti park lake, ~125,000 m²), บึงรับน้ำหลัก and บึงรับน้ำที่ 2
  (retention ponds), and two small treatment ponds.

**Known weaknesses:**
- **Widths are all assumed.** No line in the box has an OSM `width`, so every centreline width is the
  kind default. The 10 m canal default sits exactly on the ข้อ 42 threshold, so it always gives the
  stricter 6 m. Where a water polygon exists (Saen Saep, Benjakitti) its edge is the better boundary.
- **Mis-tagged kinds.** คลองบางมะเขือ has one way tagged `waterway=river`, so it gets the 50 m river
  default (and it is covered). Khlongs tagged `ditch` or `drain` get 2–3 m.
- **The boundary is approximate.** For lines, the boundary is centreline ± width/2, which depends on the
  assumed width. OSM centrelines can be a few metres off.
- **"Public" is not in OSM.** Private drains and estate ponds are included; the user must confirm that a
  waterway is public before the setback applies.
- **Lake vs. pond is lost.** All polygons are `kind: 'water'`; the engine treats polygons over 10,000 m² as lakes, including large canal polygons; smaller ones use an approximate width (2 × area / perimeter). Verify actual type and boundary.
- **Covered khlongs are mapped unevenly.** Some culverts are tagged, others are simply missing.

---

## `ATTRIBUTION.md` and `stats.json`

`ATTRIBUTION.md` lists the sources, the licences (ODbL for the OSM-derived files; BMA cited, no
licence stated) and the retrieval date. Keep it next to the data and show the short form in the map
footer.

`stats.json` holds the machine-readable counts behind this page.
