// Small planar geometry helpers for the prefetch script.
// All metric work uses a local equirectangular projection around the study
// area's centre; at 13.7 N over a few km the error is well under 0.1%.

const M_PER_DEG_LAT = 110574;
const M_PER_DEG_LON_EQ = 111320;

export function makeProjector(lon0, lat0) {
  const kx = M_PER_DEG_LON_EQ * Math.cos((lat0 * Math.PI) / 180);
  const ky = M_PER_DEG_LAT;
  return {
    fwd: ([lon, lat]) => [(lon - lon0) * kx, (lat - lat0) * ky],
  };
}

export const round6 = (v) => Math.round(v * 1e6) / 1e6;
export const roundCoord = ([x, y]) => [round6(x), round6(y)];

/** Signed area (shoelace) of a ring given in projected metres. Positive = CCW. */
export function signedArea(ring) {
  let a = 0;
  for (let i = 0, n = ring.length; i < n - 1; i++) {
    a += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
  }
  return a / 2;
}

/** Signed area of a lon/lat ring in square metres. */
export function ringAreaM2(ring, proj) {
  return signedArea(ring.map(proj.fwd));
}

export function pointInRing([x, y], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function bboxOf(coords) {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const [x, y] of coords) {
    if (x < w) w = x;
    if (x > e) e = x;
    if (y < s) s = y;
    if (y > n) n = y;
  }
  return [w, s, e, n];
}

export const bboxIntersects = (a, b) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];

/** Remove consecutive duplicate points. */
export function dedupe(coords) {
  const out = [];
  for (const c of coords) {
    const p = out[out.length - 1];
    if (!p || p[0] !== c[0] || p[1] !== c[1]) out.push(c);
  }
  return out;
}

/** Closed ring, rounded, consecutive duplicates removed, given orientation (ccw = true for outer). */
export function normaliseRing(ring, ccw) {
  let r = dedupe(ring.map(roundCoord));
  if (r.length && (r[0][0] !== r[r.length - 1][0] || r[0][1] !== r[r.length - 1][1])) r.push(r[0]);
  if (r.length < 4) return null;
  const a = signedArea(r); // lon/lat sign matches metric sign
  if (a === 0) return null;
  if (a > 0 !== ccw) r = r.reverse();
  return r;
}

/** Distance from point p to segment ab (all projected metres). */
export function distToSegment(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  let t = len2 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  const qx = a[0] + t * dx - p[0], qy = a[1] + t * dy - p[1];
  return Math.sqrt(qx * qx + qy * qy);
}

/** Undirected angle difference between two bearings (radians) in degrees, 0..90. */
export function axisAngleDiffDeg(a, b) {
  let d = Math.abs(a - b) % Math.PI;
  if (d > Math.PI / 2) d = Math.PI - d;
  return (d * 180) / Math.PI;
}

/** Sample a projected polyline every `step` metres; returns [{p, ang}] with local segment direction. */
export function samplePolyline(pts, step) {
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    if (len === 0) continue;
    const ang = Math.atan2(dy, dx);
    const n = Math.max(1, Math.ceil(len / step));
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n; // segment-interior samples avoid junction ambiguity
      out.push({ p: [a[0] + t * dx, a[1] + t * dy], ang });
    }
  }
  return out;
}

/** Uniform grid index for segments in projected metres. */
export class SegmentGrid {
  constructor(cell = 50) {
    this.cell = cell;
    this.map = new Map();
  }
  key(ix, iy) {
    return ix * 100003 + iy;
  }
  insert(a, b, ref) {
    const c = this.cell;
    const x0 = Math.floor(Math.min(a[0], b[0]) / c), x1 = Math.floor(Math.max(a[0], b[0]) / c);
    const y0 = Math.floor(Math.min(a[1], b[1]) / c), y1 = Math.floor(Math.max(a[1], b[1]) / c);
    const seg = { a, b, ang: Math.atan2(b[1] - a[1], b[0] - a[0]), ref };
    for (let ix = x0; ix <= x1; ix++)
      for (let iy = y0; iy <= y1; iy++) {
        const k = this.key(ix, iy);
        let arr = this.map.get(k);
        if (!arr) this.map.set(k, (arr = []));
        arr.push(seg);
      }
  }
  /** Segments whose cells are within `r` metres of p (may include duplicates). */
  near(p, r) {
    const c = this.cell;
    const out = [];
    for (let ix = Math.floor((p[0] - r) / c); ix <= Math.floor((p[0] + r) / c); ix++)
      for (let iy = Math.floor((p[1] - r) / c); iy <= Math.floor((p[1] + r) / c); iy++) {
        const arr = this.map.get(this.key(ix, iy));
        if (arr) out.push(...arr);
      }
    return out;
  }
}

/** Join way node-id lists into closed rings (for multipolygon relations). Returns arrays of node ids. */
export function joinRings(ways) {
  const pool = ways.filter((w) => w && w.length >= 2).map((w) => w.slice());
  const rings = [];
  while (pool.length) {
    let cur = pool.shift();
    let guard = 0;
    while (cur[0] !== cur[cur.length - 1] && guard++ < 10000) {
      const end = cur[cur.length - 1];
      const i = pool.findIndex((w) => w[0] === end || w[w.length - 1] === end);
      if (i < 0) break;
      const w = pool.splice(i, 1)[0];
      cur = cur.concat((w[0] === end ? w : w.slice().reverse()).slice(1));
    }
    if (cur.length >= 4 && cur[0] === cur[cur.length - 1]) rings.push(cur);
  }
  return rings;
}
