import type { LngLat } from '../engine';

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
