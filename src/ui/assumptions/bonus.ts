// FAR bonus caption from the registry's farBonusClauses (CP56 ข้อ 50–57, RULES.md R10).
import { BUILDING_TYPES, RULES, type BuildingTypeDef } from '../../engine/rules';

/** What each CP56 bonus clause rewards, and who may use it. A clause missing here is shown by number. */
const CLAUSES: Record<string, { what: string; who?: string }> = {
  '52': { what: 'affordable housing', who: 'residential use only' },
  '53': { what: 'public open space', who: 'public buildings (อาคารสาธารณะ) only' },
  '54': { what: 'park-and-ride parking near a station', who: 'public buildings (อาคารสาธารณะ) only' },
  '55': { what: 'rainwater retention' },
  '56': { what: 'a certified energy-efficient building' },
};

const named = (c: string) => (CLAUSES[c] ? `${CLAUSES[c].what} (ข้อ ${c})` : `ข้อ ${c}`);
const list = (xs: string[], last = 'or') => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} ${last} ${xs[xs.length - 1]}`);

export const typeArticle = (def: BuildingTypeDef) => {
  const n = def.label.en.toLowerCase();
  return `${/^[aeiou]/.test(n) ? 'an' : 'a'} ${n}`;
};

export function bonusCaption(def: BuildingTypeDef): { can: string; cannot: string | null } {
  const mine = def.farBonusClauses;
  const all = [...new Set(Object.values(BUILDING_TYPES as Record<string, BuildingTypeDef>).flatMap((t) => t.farBonusClauses).concat(Object.keys(CLAUSES)))].sort();
  const can = mine.length
    ? `Extra floor area ${typeArticle(def)} can earn for ${list(mine.map(named))}: up to ${RULES.R10.params.capPct} % of the base FAR in total (ข้อ 57).`
    : `No FAR bonus clause is open to ${typeArticle(def)}.`;
  const not = all.filter((c) => !mine.includes(c));
  if (!not.length) return { can, cannot: null };
  // Group the clauses it cannot use by their reason, so each reason is said once.
  const byWho = new Map<string, string[]>();
  for (const c of not) {
    const who = CLAUSES[c]?.who ?? 'not listed for this type';
    byWho.set(who, [...(byWho.get(who) ?? []), c]);
  }
  const parts = [...byWho].map(([who, cs]) => `${list(cs.map(named), 'and')}, ${who}`);
  return { can, cannot: `Not open to ${typeArticle(def)}: ${parts.join('; ')}.` };
}
