import type { Design, SiteResult } from '../engine';

import { hasUsableMassing as selectableConcept } from '../engine/designStatus';
export { selectableConcept };

export function fittingOptionsMessage(designs: Design[]): string {
  const count = designs.filter(d=>d.feasible).length;
  return count === 0 ? 'No fitting design. Nothing usable fits all the modelled checks.'
    : count === 1 ? 'One option with no failed checks'
    : 'Options with no failed checks';
}

export function restoredDesign(designs: Design[], selected: Design['id']): Design['id'] {
  return designs.find(d=>d.id===selected && selectableConcept(d))?.id
    ?? designs.find(d=>d.feasible)?.id
    ?? designs.find(selectableConcept)?.id
    ?? 'A';
}

/** Keep the current-road rejected tower distinct from passing concepts. */
export function towerScenarioTitle(s: SiteResult['towerScenario']): string {
  return s ? `What a ${s.widthM} m road would allow (conditional)` : 'Conditional tower study';
}

export const TOWER_SCENARIO_NOTE = 'The tower card, map and floor schedule below use the current road width and are not legal options. Road width alone does not establish eligibility; frontage, continuity, boundary and all other checks must still be satisfied.';

export function towerScenarioSummary(s: SiteResult['towerScenario']): string {
  if (!s) return 'Edit the road width to test a new design.';
  const failures = s.checks.filter(c=>c.status==='fail').map(c=>c.ruleId);
  const warnings = s.checks.filter(c=>c.status==='warn' && ['R23','R24','R25'].includes(c.ruleId)).map(c=>c.ruleId);
  const fmt = (v:number,d=0)=>v.toLocaleString('en-US',{maximumFractionDigits:d});
  return `Recomputed with ${s.roadName} at ${s.widthM} m ROW (centreline fixed): ${fmt(s.gfaM2)} m² GFA, ${fmt(s.heightM,1)} m top. ${!s.feasible ? `Still does not fit${failures.length ? ' ('+failures.join(', ')+')' : ''}.` : warnings.length ? `No failed modelled checks; road conditions still need verification (${warnings.join(', ')}).` : 'No failed modelled checks; other permit checks remain.'}`;
}
