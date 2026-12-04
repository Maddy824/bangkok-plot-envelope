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
