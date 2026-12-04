import type { Design } from './types';

/** Non-fitting massing may be used for conditional comparisons only if it
 * contains the requested use. A lobby/parking-only attempt is diagnostic. */
export const hasUsableMassing = (d: Design): boolean =>
  d.floors.length > 0 && !d.checks.some(c => c.ruleId === 'ASSUMPTION' && c.status === 'fail');
