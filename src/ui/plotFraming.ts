// Camera-only geometry, in Mercator world units. The engine's metre geometry is unchanged.
import { MercatorCoordinate } from 'maplibre-gl';
import type { LngLat, SiteResult } from '../engine';

/** Use the actual solid, not its nominal display cutoff. Both regimes must remain readable. */
export function envelopeHeight(result: SiteResult | null): number {
  let height = 0;
  if (result?.ok && result.envelopes) {
    for (const envelope of Object.values(result.envelopes))
      for (const face of envelope.faces)
        for (const p of face.points) height = Math.max(height, p[2]);
  }
  return height;
}

export function plotCamera(plot: LngLat[], heightM: number, size: { width: number; height: number },
  bearing: number, fov: number, mobile: boolean, maxZoom: number, pitchOverride?: number) {
  const { width, height } = size;
  if (width < 1 || height < 1 || plot.length < 3) return;
  const origin = MercatorCoordinate.fromLngLat(plot[0]);
  const a = bearing * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  // Right and forward axes at the chosen bearing.
  const points = plot.map(p => {
    const m = MercatorCoordinate.fromLngLat(p);
    const east = m.x - origin.x, north = origin.y - m.y;
    return [east * c - north * s, east * s + north * c];
  });
  const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
  const left = Math.min(...xs), right = Math.max(...xs), back = Math.min(...ys), front = Math.max(...ys);
  const span = Math.max(right - left, front - back);
  if (!Number.isFinite(span) || span <= 0) return;
  const z = heightM * origin.meterInMercatorCoordinateUnits();
  // A slightly shallower view keeps an unusually tall envelope and its plot together.
  const pitch = pitchOverride ?? Math.min(55, Math.max(28, Math.atan2(1.4 * span, z) * 180 / Math.PI));
  const sp = Math.sin(pitch * Math.PI / 180), cp = Math.cos(pitch * Math.PI / 180);
  const x = (left + right) / 2, y = (back + front) / 2 + z * sp / (2 * cp);
  const center = new MercatorCoordinate(origin.x + x * c + y * s, origin.y + x * s - y * c).toLngLat();
  // Aim for a plot about one third of the shorter side; don't cap it at neighbourhood zoom.
  const target = Math.min(width, height) / 3;
  const desired = Math.min(512 * 2 ** maxZoom, target / Math.max(right - left, (front - back) * cp));
  // Reserve the wrapped drawing/volume tools, hint, navigation controls and attribution.
  const safeX = width / 2 - Math.min(mobile ? 44 : 40, width * 0.18);
  const safeY = height / 2 - Math.min(mobile ? 28 : 112, height * 0.25);
  const distance = height / (2 * Math.tan(fov * Math.PI / 360));
  // Test a conservative bounding prism with perspective, not just the ground rectangle.
  const fits = (scale: number) => {
    for (const u of [left - x, right - x]) for (const v of [back - y, front - y]) for (const h of [0, z]) {
      const depth = distance + scale * (v * sp - h * cp);
      if (depth <= 0) return false;
      const px = scale * u * distance / depth;
      const py = scale * (v * cp + h * sp) * distance / depth;
      if (Math.abs(px) > safeX || Math.abs(py) > safeY) return false;
    }
    return true;
  };
  let scale = desired;
  if (!fits(desired)) {
    let lo = 0, hi = desired;
    for (let i = 0; i < 20; i++) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) lo = mid; else hi = mid;
    }
    scale = lo;
  }
  if (scale <= 0) return;
  return { center, zoom: Math.log2(scale / 512), bearing, pitch, roll: 0 };
}
