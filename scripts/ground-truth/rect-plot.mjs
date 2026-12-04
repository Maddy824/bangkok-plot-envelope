// Approximate a plot outline when no OSM site boundary exists: a rectangle aligned with the frontage
// road, starting at the road's right-of-way boundary, enclosing the building footprint, with equal
// side and rear margins solved so the area equals the published plot area (or fixed margins).
// Usage: node scripts/ground-truth/rect-plot.mjs '<case-spec json>'
//   spec = { footprint: [[lng,lat],...], road: [[lng,lat],...], roadWidthM, plotM2 } |
//          { ..., marginsM: { left, right, rear } }   (left/right looking from the road)
// Prints the outline (lng/lat, counter-clockwise) and its area.
const A = 6378137, F = 1 / 298.257223563, E2 = F * (2 - F), D2R = Math.PI / 180;
function frame(o) {
  const s = Math.sin(o[1] * D2R), w = 1 - E2 * s * s, N = A / Math.sqrt(w), M = (A * (1 - E2)) / (w * Math.sqrt(w));
  const kx = N * Math.cos(o[1] * D2R) * D2R, ky = M * D2R;
  return { L: (p) => [(p[0] - o[0]) * kx, (p[1] - o[1]) * ky], G: (p) => [+(o[0] + p[0] / kx).toFixed(7), +(o[1] + p[1] / ky).toFixed(7)] };
}
const spec = JSON.parse(process.argv[2]);
const fp0 = spec.footprint;
const o = [fp0.reduce((s, p) => s + p[0], 0) / fp0.length, fp0.reduce((s, p) => s + p[1], 0) / fp0.length];
const f = frame(o);
const fp = fp0.map(f.L);
const road = spec.road.map(f.L);
// nearest road segment to the footprint centroid
let best = null;
for (let i = 0; i + 1 < road.length; i++) {
  const a = road[i], b = road[i + 1], dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy;
  const t = Math.max(0, Math.min(1, -(a[0] * dx + a[1] * dy) / L2));
  const d = Math.hypot(a[0] + t * dx, a[1] + t * dy);
  if (!best || d < best.d) best = { d, a, u: [dx / Math.sqrt(L2), dy / Math.sqrt(L2)] };
}
const u = best.u;
let n = [-u[1], u[0]];
if (n[0] * -best.a[0] + n[1] * -best.a[1] < 0) n = [-n[0], -n[1]]; // normal pointing from road to building
const s0 = -(n[0] * best.a[0] + n[1] * best.a[1]); // signed distance of origin from centreline
const along = fp.map((p) => p[0] * u[0] + p[1] * u[1]);
const across = fp.map((p) => p[0] * n[0] + p[1] * n[1] + s0); // distance from centreline
const front = spec.roadWidthM / 2;
const t0 = Math.min(...along), t1 = Math.max(...along), dMax = Math.max(...across);
const width = t1 - t0, depth = dMax - front;
let m;
if (spec.marginsM) m = spec.marginsM;
else {
  // (width + 2x)(depth + x) = plotM2  ->  2x^2 + (2 depth + width) x + width*depth - plotM2 = 0
  const a = 2, b = 2 * depth + width, c = width * depth - spec.plotM2;
  const x = (-b + Math.sqrt(b * b - 4 * a * c)) / (2 * a);
  m = { left: x, right: x, rear: x };
}
// left/right as seen from the road looking at the building: along -u is "left" if n x u > 0
const P = (t, d) => [u[0] * t + n[0] * (d - s0), u[1] * t + n[1] * (d - s0)];
const ring = [P(t0 - m.left, front), P(t1 + m.right, front), P(t1 + m.right, dMax + m.rear), P(t0 - m.left, dMax + m.rear)];
let area = 0;
for (let i = 0; i < 4; i++) area += (ring[i][0] * ring[(i + 1) % 4][1] - ring[(i + 1) % 4][0] * ring[i][1]) / 2;
const out = area < 0 ? ring.reverse() : ring;
console.log(JSON.stringify({
  outline: out.map(f.G),
  areaM2: Math.round(Math.abs(area)),
  marginsM: Object.fromEntries(Object.entries(m).map(([k, v]) => [k, +v.toFixed(2)])),
  footprintFromRoadBoundaryM: +(Math.min(...across) - front).toFixed(2),
  footprintAlongM: +width.toFixed(1),
  footprintDepthFromBoundaryM: +depth.toFixed(1),
}));
