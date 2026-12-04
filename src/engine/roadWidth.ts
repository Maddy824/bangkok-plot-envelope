// Plausible right-of-way range per width source (BMA register / OSM class default / user), used by the
// width sensitivity (sensitivity.ts) and by the road-width assumption (assumptions.ts).
import type { WidthSource } from './types';
import { RULES } from './rules';

const CLASS_RANGE: Record<string, [number, number]> = {
  residential: [4, 16],
  unclassified: [4, 16],
  living_street: [4, 16],
  service: [4, 16],
  tertiary: [8, 20],
  tertiary_link: [8, 20],
  secondary: [12, 30],
  secondary_link: [12, 30],
  primary: [20, 45],
  primary_link: [20, 45],
  trunk: [20, 45],
  trunk_link: [20, 45],
};

export function plausibleRange(widthM: number, source: WidthSource, osmClass: string | undefined): [number, number] {
  if (source === 'class-default') return CLASS_RANGE[osmClass ?? ''] ?? CLASS_RANGE.residential;
  if (source === 'bma') return [Math.max(3, widthM - 2), widthM + 2];
  return [Math.max(RULES.R34.params.minM, widthM * 0.75), Math.min(RULES.R34.params.maxM, widthM * 1.25)];
}


/** At least one decimal for ordinary widths, never round a legal input into a different bracket. */
export const formatRoadWidth = (width: number): string => Number.isInteger(width) ? width.toFixed(1) : String(width);

/** A geometric threshold is approximate to the local frame's millimetre resolution.
 * Keep adding precision if that would round it down to the currently failing width. */
export function formatWidthThreshold(threshold: number, current: number): string {
  for (let digits = 3; digits < 15; digits++) {
    const rounded = Number(threshold.toFixed(digits));
    if (rounded > current) return formatRoadWidth(rounded);
  }
  return formatRoadWidth(threshold);
}
