import type { Design, LngLat } from '../engine';
import { ASSUMPTIONS } from '../engine/rules';

const nf0 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const nf2 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const n0 = (v: number) => nf0.format(v);
export const n1 = (v: number) => nf1.format(v);
export const n2 = (v: number) => nf2.format(v);
export const m2 = (v: number) => `${nf0.format(v)} m²`;
export const m = (v: number) => `${nf1.format(v)} m`;

export const CONFIDENCE: Record<'H' | 'M' | 'L', string> = {
  H: 'High confidence: clause read in the source text',
  M: 'Medium confidence: interpretation of the clause',
  L: 'Low confidence: assumption, check with the district office',
};

/** Example plot: an irregular ~2,450 m² lot on the north side of Soi Phrom Chit (Sukhumvit 39 area), zone ย.10-4. */
export const EXAMPLE_PLOT: LngLat[] = [
  [100.5706, 13.737068],
  [100.5711, 13.737034],
  [100.57114, 13.7373],
  [100.57106, 13.73747],
  [100.57072, 13.7375],
  [100.57064, 13.73733],
];

/** The same vertical tolerance as the R17/R18 checklist; do not round a failure into a pass. */
export function planeMarginNote(margin: number | null): string {
  if (margin === null || !Number.isFinite(margin)) return '';
  if (margin < -ASSUMPTIONS.heightPlaneToleranceM) {
    const excess = -margin;
    return excess < 0.05 ? `, ${n2(excess * 1000)} mm over it` : `, ${n1(excess)} m over it`;
  }
  return margin < 0.05 ? ', at the plane' : `, ${n1(margin)} m under it`;
}

/** The presence of an actual R17/R18 scheme check, not just a height value,
 * determines whether the plane was tested. Shared by map, card and report. */
export function heightPlaneCaption(d: Design, style: 'card' | 'report' | 'map' = 'card'): string {
  const check = d.checks.find(c => !c.notChecked && (c.ruleId === 'R17' || c.ruleId === 'R18'));
  if (!check) return 'height plane not checked';
  const note = style === 'map' ? '' : planeMarginNote(d.heights?.heightPlaneMarginM ?? null);
  return style === 'report' ? `tested against the height plane (${check.ruleId})${note}` : `height plane, ${check.ruleId}${note}`;
}
