// Map images for the study sheet, read from the live MapLibre canvas (deck.gl is interleaved into the
// same WebGL context, so the envelope and the scheme are in it). The canvas is created without
// preserveDrawingBuffer, so its pixels are only readable during the frame that drew them: each image
// is copied inside a 'render' handler, right after a triggerRepaint(). The camera is moved to a
// framing of the plot for each view and put back afterwards; the report covers the map meanwhile.
import type { Map as MLMap, PaddingOptions } from 'maplibre-gl';
import type { LngLat } from '../../engine';

export interface MapShot {
  /** Object URL of a PNG. */
  url: string;
  width: number;
  height: number;
}

export interface Captured {
  perspective: MapShot;
  plan: MapShot;
  /** Ground metres across the full width of the plan image (north up), for its scale bar. */
  planMetresAcross: number;
}

const EARTH_CIRCUMFERENCE_M = 40075016.686;

/** Image aspect ratios (width / height); the report's figure slots use the same. */
export const PERSPECTIVE_ASPECT = 4;
export const PLAN_ASPECT = 2.25;

function bounds(plot: LngLat[]): [[number, number], [number, number]] {
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (const [x, y] of plot) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  return [
    [x0, y0],
    [x1, y1],
  ];
}

interface Crop {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The largest centred rectangle of the given aspect inside the map's CSS-pixel box. */
function cropFor(map: MLMap, aspect: number): Crop {
  const c = map.getCanvas();
  const W = c.clientWidth;
  const H = c.clientHeight;
  const w = Math.min(W, H * aspect);
  const h = w / aspect;
  return { x: (W - w) / 2, y: (H - h) / 2, w, h };
}

function wait(map: MLMap, event: 'idle', ms: number, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      window.clearTimeout(t);
      map.off(event, finish);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const t = window.setTimeout(finish, ms);
    map.on(event, finish);
    signal.addEventListener('abort', finish);
    map.triggerRepaint();
  });
}

/** Copy the crop out of the next frame the map draws. */
function grab(map: MLMap, crop: Crop, signal: AbortSignal): Promise<HTMLCanvasElement> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const onRender = () => {
      clearTimeout(t);
      try {
        const src = map.getCanvas();
        const ratio = src.width / Math.max(1, src.clientWidth);
        const out = document.createElement('canvas');
        out.width = Math.round(crop.w * ratio);
        out.height = Math.round(crop.h * ratio);
        const ctx = out.getContext('2d');
        if (!ctx) throw new Error('no 2D canvas');
        ctx.drawImage(src, crop.x * ratio, crop.y * ratio, crop.w * ratio, crop.h * ratio, 0, 0, out.width, out.height);
        resolve(out);
      } catch (e) {
        reject(e);
      }
    };
    const t = window.setTimeout(() => {
      map.off('render', onRender);
      reject(new Error('the map did not draw a frame'));
    }, 5000);
    signal.addEventListener('abort', () => {
      clearTimeout(t);
      map.off('render', onRender);
      reject(new DOMException('aborted', 'AbortError'));
    });
    map.once('render', onRender);
    map.triggerRepaint();
  });
}

function toShot(c: HTMLCanvasElement): Promise<MapShot> {
  return new Promise((resolve, reject) =>
    c.toBlob((b) => (b ? resolve({ url: URL.createObjectURL(b), width: c.width, height: c.height }) : reject(new Error('the image could not be encoded'))), 'image/png'),
  );
}

/** Frame the plot inside `crop`, leaving `room` (fractions of the crop) around it. */
function frame(map: MLMap, plot: LngLat[], crop: Crop, opts: { pitch: number; bearing: number; room: { top: number; bottom: number; side: number } }) {
  const c = map.getCanvas();
  const W = c.clientWidth;
  const H = c.clientHeight;
  const padding: PaddingOptions = {
    top: crop.y + crop.h * opts.room.top,
    bottom: H - crop.y - crop.h + crop.h * opts.room.bottom,
    left: crop.x + crop.w * opts.room.side,
    right: W - crop.x - crop.w + crop.w * opts.room.side,
  };
  map.fitBounds(bounds(plot), { padding, pitch: opts.pitch, bearing: opts.bearing, duration: 0, maxZoom: 19.5 });
}

/**
 * Two views of the plot: a 3D view at the user's bearing (pitched 58°), and a north-up plan.
 * Resolves with object URLs (the caller revokes them). The camera is restored whatever happens.
 */
export async function captureViews(map: MLMap, plot: LngLat[], signal: AbortSignal): Promise<Captured> {
  signal.throwIfAborted();
  let perspective: MapShot | undefined;
  let plan: MapShot | undefined;
  const saved = { center: map.getCenter(), zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing(), padding: map.getPadding() };
  try {
    // 3D: the tower needs headroom above the plot.
    const c3 = cropFor(map, PERSPECTIVE_ASPECT);
    frame(map, plot, c3, { pitch: 58, bearing: saved.bearing, room: { top: 0.36, bottom: 0.08, side: 0.33 } });
    await wait(map, 'idle', 8000, signal);
    perspective = await toShot(await grab(map, c3, signal));
    signal.throwIfAborted();

    // Plan: north up, flat, the setbacks read on the ground.
    const cp = cropFor(map, PLAN_ASPECT);
    frame(map, plot, cp, { pitch: 0, bearing: 0, room: { top: 0.1, bottom: 0.1, side: 0.1 } });
    await wait(map, 'idle', 8000, signal);
    const lat = map.getCenter().lat;
    const metresPerPx = (EARTH_CIRCUMFERENCE_M * Math.cos((lat * Math.PI) / 180)) / (512 * 2 ** map.getZoom());
    plan = await toShot(await grab(map, cp, signal));
    signal.throwIfAborted();
    return { perspective, plan, planMetresAcross: metresPerPx * cp.w };
  } catch (e) {
    if (perspective) URL.revokeObjectURL(perspective.url);
    if (plan) URL.revokeObjectURL(plan.url);
    throw e;
  } finally {
    map.jumpTo(saved);
  }
}
