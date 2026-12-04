# Plot envelope study: Bangkok ย.10

**Live tool:** https://maddy824.github.io/bangkok-plot-envelope/  
**Repository:** https://github.com/Maddy824/bangkok-plot-envelope

A browser tool for a developer weighing a plot in Bangkok's high-density residential zone ย.10. Draw any plot outline on the map and the tool shows:

- **the rules that apply**, each with its source clause (FAR, open-space ratio, road setback, boundary setbacks, the 2:1 height plane from the far side of the road, the 23 m high-rise rules, parking);
- **the buildable envelope** in 3D on the real site among the surrounding buildings, for both regimes: *below 23 m* (2–3 m side setbacks) and *high-rise* (6 m from every boundary, podium and basement included);
- **two schemes that fit**, a mid-rise slab below 23 m and a tower on a podium, each with a pass / fail / to-settle checklist and a floor-by-floor table whose total is the built-up area (GFA) used for FAR.

Change the plot, the road width or the building type (condominium or office) and everything recomputes at once, without reloading. Switching a rule off shows how much it costs.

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
| Schemes A and B and their checklists | [src/engine/designs.ts](src/engine/designs.ts) |
| Map, drawing, panels, 3D layers | [src/ui/](src/ui/) (MapLibre GL 6, deck.gl 9 interleaved, terra-draw) |

## Site data and sources

| Data | Source | Licence |
|---|---|---|
| Building footprints and heights (20,052 in central Sukhumvit) | OpenStreetMap; heights from `height`, else storeys × 3.2 m, else estimated from footprint size (shown lighter) | ODbL |
| Roads | OpenStreetMap | ODbL |
| Road right-of-way widths | Bangkok Metropolitan Administration road register (`ROAD_BMA`, field `ROAD_WIDTH`); otherwise a default by road class, always shown and editable | No licence stated; © BMA |
| Zone boundaries (2013 Bangkok Comprehensive Plan) | BMA City Planning and Urban Development Dept GIS | No licence stated; © BMA |
| Basemap | OpenFreeMap (OpenMapTiles schema) | ODbL data |

Legal sources: the Bangkok Comprehensive Plan ministerial regulation of 2013, the Building Control Act 1979 with ministerial regulations 7, 33 and 55, and the Bangkok Building Control Ordinance of 2001. Full citations are in [RULES.md](RULES.md); data details are in [docs/DATA.md](docs/DATA.md) and [public/data/ATTRIBUTION.md](public/data/ATTRIBUTION.md).

This is a concept-stage feasibility tool, not legal advice. Special-area ordinances, airport height limits and the EIA threshold are not checked, and the tool says so.

## Performance

Measured with [scripts/measure-perf.mjs](scripts/measure-perf.mjs) on the production build (`vite preview`). Each run used Chrome 1440×900, a fresh browser context with the HTTP cache disabled (cold cache), and **4× CPU slowdown** via the DevTools protocol. The plot was drawn with real mouse clicks and closed by clicking its first vertex. The orbit was a 180° camera turn over 6 s at 60° pitch. Raw output is in [docs/perf.json](docs/perf.json).

| Run | Time to first map | First envelope after closing the plot | Orbit frame time p95 (mean) |
|---|---|---|---|
| 1 | 1,815 ms | 1,122 ms | 16.7 ms (16.7) |
| 2 | 1,177 ms | 369 ms | 16.8 ms (16.7) |
| 3 | 1,297 ms | 338 ms | 16.7 ms (16.7) |

Caveats:
- The CPU was slowed down, but the GPU was this machine's Apple M4 Max, much stronger than a typical laptop's, so the frame times are optimistic. 16.7 ms is the 60 Hz display cap, i.e. no dropped frames.
- Run 1's slower envelope includes first-time shader compilation.
- The engine itself takes 5–20 ms per recompute unthrottled (shown in the map footer). I haven't yet profiled how the rest of the ~340 ms after closing splits between drawing-tool events, panel re-render and layer upload.
- The JS bundle is 2.4 MB (658 KB gzipped); site data is about 0.8 MB gzipped.
