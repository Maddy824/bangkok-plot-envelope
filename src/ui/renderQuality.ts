// A short window of actual moving-map frames, not idle time or one-off stalls.
// Only step down after repeated late frames; retain the chosen level until reload
// to avoid resizing the shared WebGL canvas back and forth during interaction.
export type Quality = 0 | 1 | 2;

export class RenderQuality {
  private level: Quality = 0;
  private last: number | undefined;
  private frames = 0;
  private late = 0;

  reset(level: Quality = this.level) {
    this.level = level;
    this.last = undefined;
    this.frames = 0;
    this.late = 0;
  }

  frame(now: number): Quality {
    if (this.level === 2) return this.level;
    if (this.last !== undefined) {
      this.frames++;
      if (now - this.last > 34) this.late++;
      if (this.frames === 8) {
        if (this.late >= 4) {
          this.level = this.level === 0 ? 1 : 2;
          this.reset();
          return this.level;
        } else {
          this.frames = this.late = 0;
        }
      }
    }
    this.last = now;
    return this.level;
  }
}

export function pixelRatioFor(native: number, level: Quality): number {
  return level === 0 ? native : level === 1 ? Math.min(native * .75, 1) : Math.min(native * .6, .75);
}

export function contextOpacity(level: Quality): number {
  // MapLibre uses one rather than two extrusion passes for opaque, unpatterned buildings.
  return level === 0 ? .92 : 1;
}

// Software renderers must not pay for automatic decorative geometry, even on
// a fast CPU. Unknown renderers use the same conservative frame probe as GPUs.
export type DetailProfile = 'software' | 'auto' | 'fast';

export function rendererProfile(renderer: string): DetailProfile {
  return /swiftshader|llvmpipe|softpipe|lavapipe|software|basic render driver|gdi generic|\bwarp\b/i.test(renderer) ? 'software' : 'auto';
}

declare global {
  interface Window {
    __detailProfile?: DetailProfile; // deterministic browser-test override, set before startup
  }
}

export function detailProfile(canvas: HTMLCanvasElement): DetailProfile {
  if (window.__detailProfile) return window.__detailProfile;
  const gl = canvas.getContext('webgl2');
  const info = gl?.getExtension('WEBGL_debug_renderer_info');
  return rendererProfile(gl?.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? '');
}

// Hardware starts detailed so a first visitor sees it; software starts plain.
// Repeated late frames while moving drop detail, which then stays off until
// reload (or explicit user opt-in).
export class DetailQuality {
  enabled: boolean;
  private rejected = false;
  private last: number | undefined;
  private fast = 0;
  private frames = 0;
  private late = 0;

  constructor(private profile: DetailProfile) {
    this.enabled = profile !== 'software';
  }

  effective(choice: boolean | null, quality: Quality): boolean {
    return choice ?? (this.enabled && quality === 0);
  }

  reset() {
    this.last = undefined;
    this.fast = this.frames = this.late = 0;
  }

  frame(now: number) {
    if (this.profile !== 'auto' || this.rejected) return;
    if (this.last !== undefined) {
      const dt = now - this.last;
      this.fast = dt <= 20 ? this.fast + 1 : 0;
      if (this.enabled) {
        // Include mixed 16/33 ms cadences, but ignore isolated late frames.
        if (dt > 25 && ++this.late >= 3) {
          this.enabled = false;
          this.rejected = true;
        }
        if (++this.frames === 8) this.frames = this.late = 0;
      }
    }
    this.last = now;
  }

  finish() {
    if (this.profile === 'auto' && !this.rejected && this.fast >= 8) this.enabled = true;
    this.reset();
  }
}
