// Building type picker and what the type changes, read from BUILDING_TYPES: a type added to the registry
// appears here with no UI change.
import { BUILDING_TYPES, RULES, type BuildingTypeDef } from '../../engine/rules';
import { parkingRuleText } from '../../engine/buildingType';
import { useApp } from '../../store';
import { n0 } from '../format';
import { bonusCaption } from './bonus';

const TYPES: Record<string, BuildingTypeDef> = BUILDING_TYPES;
export const typeDef = (id: string): BuildingTypeDef | null => (Object.prototype.hasOwnProperty.call(TYPES, id) ? TYPES[id] : null);

function gateText(def: BuildingTypeDef): string {
  const g = def.zoneUse;
  if (g.measure === 'none') return g.allowedText ?? 'Allowed';
  const what = g.measure === 'units' ? def.unitNoun : 'm² of operating area';
  return `Over ${n0(g.limit ?? 0)} ${what} needs a road of ${g.roadMinM} m or more, or a station within ${g.stationM} m`;
}

export function BuildingTypePicker() {
  const buildingType = useApp((s) => s.buildingType);
  const setBuildingType = useApp((s) => s.setBuildingType);
  const def = typeDef(buildingType);
  const types = Object.values(TYPES);
  return (
    <div>
      <h3 id="type-h" className="mb-2 text-[14px] font-semibold">
        Building type
      </h3>
      <div
        className="seg w-full"
        style={{ display: 'grid', gridTemplateColumns: `repeat(${types.length}, minmax(0, 1fr))` }}
        role="group"
        aria-labelledby="type-h"
        data-testid="building-type"
      >
        {types.map((t) => (
          <button key={t.id} aria-pressed={buildingType === t.id} onClick={() => setBuildingType(t.id)} data-value={t.id} className="!h-auto min-w-0 !px-2 py-1.5 leading-tight">
            <span className="block truncate">{t.label.en}</span>
            <span lang="th" className="block truncate text-[11.5px] font-normal text-[var(--c-muted)]">
              {t.label.th}
            </span>
          </button>
        ))}
      </div>
      {def && <TypeFacts def={def} />}
    </div>
  );
}

function TypeFacts({ def }: { def: BuildingTypeDef }) {
  const gate = gateText(def);
  const os = RULES[def.openSpaceRuleId].params.pct;
  return (
    <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[12.5px] leading-snug" data-testid="type-facts">
      <dt className="text-[var(--c-muted)]">Use in ย.10</dt>
      <dd>
        {gate} <span className="text-[var(--c-muted)]">({def.zoneUse.ruleId})</span>
      </dd>
      <dt className="text-[var(--c-muted)]">Parking</dt>
      <dd>
        {parkingRuleText(def)} <span className="text-[var(--c-muted)]">({def.parking.kind === 'not-researched' ? 'not checked' : def.parking.ruleId})</span>
      </dd>
      <dt className="text-[var(--c-muted)]">Open space</dt>
      <dd>
        At least {os} % of the plot <span className="text-[var(--c-muted)]">({def.openSpaceRuleId})</span>
      </dd>
    </dl>
  );
}

/** The FAR bonus caption: which CP56 clauses this type may use, and which it may not. */
export function BonusCaption() {
  const buildingType = useApp((s) => s.buildingType);
  const def = typeDef(buildingType);
  if (!def) return null;
  const c = bonusCaption(def);
  return (
    <div className="space-y-1 text-[12.5px] leading-relaxed text-[var(--c-muted)]" data-testid="bonus-caption">
      <p>{c.can}</p>
      {c.cannot && <p>{c.cannot}</p>}
    </div>
  );
}
