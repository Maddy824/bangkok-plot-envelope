import type { Design } from './types';

/** Non-fitting massing may be used for conditional comparisons only if it
 * contains the requested use. A lobby/parking-only attempt is diagnostic. */
export const hasUsableMassing = (d: Design): boolean =>
  d.floors.length > 0 && !d.checks.some(c => c.ruleId === 'ASSUMPTION' && c.status === 'fail');

/** Compare against the geometry actually used, not the legal height class. */
export const schemeEnvelope = (d: Design): 'lowrise' | 'highrise' =>
  d.envelopeRegime ?? (d.id === 'B' || d.isHighRise ? 'highrise' : 'lowrise');
