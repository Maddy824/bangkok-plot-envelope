# Data attribution

Retrieved 2026-12-04 by `scripts/prefetch.mjs` for the bounding box
S 13.715, W 100.55, N 13.75, E 100.6 (central Sukhumvit, Bangkok).
Details, schema and known weaknesses: `docs/DATA.md`.

## OpenStreetMap: buildings.geojson, roads.geojson (geometry, class, name), stations.geojson, waterways.geojson

© OpenStreetMap contributors. https://www.openstreetmap.org/copyright

These files are derived from OpenStreetMap and are made available under the
**Open Database License (ODbL) 1.0**: https://opendatacommons.org/licenses/odbl/1-0/
Any rights in individual contents of the database are licensed under the Database Contents License.
If you publicly use an adapted version of these files, you must also offer it under the ODbL.

OSM data was fetched via the Overpass API.
Building heights marked `src: "estimate"` are assumptions (by footprint area), not OSM data.
Waterway widths marked `wsrc: "default"` in waterways.geojson are assumptions by waterway kind, not OSM data.

## Bangkok Metropolitan Administration (BMA): road widths in roads.geojson (`wsrc: "bma"`), zones.geojson

© สำนักผังเมือง กรุงเทพมหานคร (City Planning and Urban Development Department, Bangkok Metropolitan Administration).

- Road right-of-way widths: BMA road register, ArcGIS service `ROAD/ROAD_BMA` layers 0 and 1, field `ROAD_WIDTH`
  (ความกว้างเขตถนน), https://cpudgiapp.bangkok.go.th/arcgis/rest/services/ROAD/ROAD_BMA/MapServer
- Land-use zones: Bangkok Comprehensive Plan B.E. 2556 (2013) land-use map, ArcGIS service
  `GI_Platform/BMAGI_Planing` layer 1 (แผนผังข้อกำหนดการใช้ประโยชน์ที่ดิน), https://cpudgiapp.bangkok.go.th/arcgis/rest/services/GI_Platform/BMAGI_Planing/MapServer/1

No licence or terms of use are stated on these services. They are cited here as publicly accessible
government data, all rights reserved by the BMA; only the minimum fields needed (zone code, road width)
are kept. They are not legal documents: check the official plan and the district office before relying on them.
