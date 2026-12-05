// Camera-only geometry, in Mercator world units. The engine's metre geometry is unchanged.
import { MercatorCoordinate } from 'maplibre-gl';
import { schemeEnvelope } from '../engine/designStatus';
import type { LngLat, SiteResult } from '../engine';
import { selectableConcept } from './schemeOptions';

/** Fit the displayed solid (not its nominal cutoff), including any visible exempt roof. */
export function envelopeHeight(result: SiteResult | null, regime: 'lowrise' | 'highrise', designId?: string): number {
  if (!result?.ok || !result.envelopes) return 0;
  let height = 0;
  for (const face of result.envelopes[regime].faces)
    for (const p of face.points) height = Math.max(height, p[2]);
  const design = result.designs.find(d => d.id === designId);
  if (design && selectableConcept(design) && schemeEnvelope(design) === regime) height = Math.max(height, design.heightM);
  return height;
}

type Size = { width: number; height: number };
/** CSS pixel room for the toolbar bands, hint, attribution and navigation. */
export function framingInsets({ width, height }: Size, mobile: boolean, rightReserve = 0) {
  const side = Math.min(56, width * (mobile ? .19 : .12));
  return mobile
    ? { side, right: side, top: 16, bottom: 40 }
    : { side, right: Math.max(side, Math.min(rightReserve, width - side - 64)),
        top: Math.min(width < 715 ? 184 : 122, height * .28), bottom: Math.min(174, height * .31) };
}

export function plotCamera(plot: LngLat[], heightM: number, size: Size,
  bearing: number, fov: number, mobile: boolean, maxZoom: number, pitchOverride?: number, rightReserve = 0) {
  const { width, height } = size;
  if (width < 1 || height < 1 || plot.length < 3 || !Number.isFinite(heightM)) return;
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
  const z = Math.max(0, heightM) * origin.meterInMercatorCoordinateUnits();
  // A shallower view keeps an unusually tall envelope and its plot together.
  const pitch = pitchOverride ?? Math.min(55, Math.max(28, Math.atan2(1.4 * span, z) * 180 / Math.PI));
  const sp = Math.sin(pitch * Math.PI / 180), cp = Math.cos(pitch * Math.PI / 180);
  const midX = (left + right) / 2, midY = (back + front) / 2;
  const { side, right: rightInset, top, bottom } = framingInsets(size, mobile, rightReserve);
  const distance = height / (2 * Math.tan(fov * Math.PI / 360));
  const targetX = (side - rightInset) / 2;
  const targetY = (bottom - top) / 2; // positive is upward on screen
  const maxPlotSpan = Math.min(width, height) * .76;

  // Test the convex prism of the actual plot vertices, with perspective. Align its
  // midpoint to the centre of the unobstructed area, not to the bottom of the map.
  const centre = (scale: number) => {
    const y = midY - (targetY / scale - z/2 * (sp + targetY/distance * cp)) / (cp - targetY/distance * sp);
    const depth = distance + scale * ((midY-y)*sp-z/2*cp);
    return { x: midX - targetX*depth/(scale*distance), y };
  };
  const fits = (scale: number) => {
    const { x, y } = centre(scale);
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const [u, v] of points) for (const h of [0, z]) {
      const depth = distance + scale * ((v-y) * sp - h * cp);
      if (depth <= 0) return false;
      const px = scale * (u-x) * distance / depth;
      const py = scale * ((v-y) * cp + h * sp) * distance / depth;
      if (px < side-width/2 || px > width/2-rightInset || py > height/2 - top || py < bottom - height/2) return false;
      if (h === 0) {
        minX = Math.min(minX, px); maxX = Math.max(maxX, px);
        minY = Math.min(minY, py); maxY = Math.max(maxY, py);
      }
    }
    // Leave enough surrounding context to read the plot's road relationship.
    return Math.max(maxX-minX, maxY-minY) <= maxPlotSpan;
  };
  let lo = 0, hi = Math.min(512 * 2 ** maxZoom, 2 * Math.max(width, height) / span);
  if (fits(hi)) lo = hi;
  else for (let i = 0; i < 32; i++) {
    const mid = (lo + hi) / 2;
    if (fits(mid)) lo = mid; else hi = mid;
  }
  if (lo <= 0) return;
  const { x, y } = centre(lo);
  const center = new MercatorCoordinate(origin.x + x*c + y*s, origin.y + x*s - y*c).toLngLat();
  return { center, zoom: Math.log2(lo / 512), bearing, pitch, roll: 0 };
}
