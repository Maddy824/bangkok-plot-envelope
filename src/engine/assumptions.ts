// SiteResult.assumptions: every assumption the result depends on, with what changes for THIS plot if it is
// wrong. Cheap: arithmetic on the computed result, plus at most one re-run of design B (R13).
import type { AssumptionItem, Design, Envelope, SiteInput, Totals, UnitMixEntry } from './types';
import { ASSUMPTIONS, RULES, ruleEnabled, type BuildingTypeDef } from './rules';
import { formatRoadWidth, plausibleRange } from './roadWidth';
import { MASSING, PLATE_WIDTH_TOLERANCE_M } from './massing';
import { multiArea } from './clip';
import { hasUsableMassing } from './designStatus';
import { roadSetbackStretches } from './setbacks';
import { averageUnitM2, mixText, requiredParking } from './buildingType';
import type { LocalWaterway } from './waterway';

export interface AssumptionInput {
  input: SiteInput;
  def: BuildingTypeDef;
  A: number;
  totals: Totals;
  edges: { roadId: string | null; widthM: number | null; centerlineDistM: number | null; lengthM: number; frontageSpans?: import('./types').FrontageSpan[] }[];
  designs: Design[];
  lowrise: Envelope;
  nearWater: LocalWaterway[];
  mix: { mix: UnitMixEntry[]; isDefault: boolean };
  /** Re-run design B's winning mask and podium with these extra rules switched off (used once, for R13). */
  rerunB: (disabled: string[]) => Design | null;
}

const fmt = (x: number, d = 0) => x.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
/** Area rounded to 10 m², for "about" figures. */
const about = (x: number) => fmt(Math.round(x / 10) * 10);
const area = (d: Design, use?: string) => d.floors.filter((f) => !use || f.use === use).reduce((s, f) => s + f.areaM2, 0);

export function buildAssumptions(c: AssumptionInput): AssumptionItem[] {
  const out: AssumptionItem[] = [];
  const A = c.designs.find((d) => d.id === 'A');
  const B = c.designs.find((d) => d.id === 'B');
  const on = (id: string) => ruleEnabled(c.input.options, id);
  const r24 = RULES.R24.params;
  const r14 = RULES.R14.params;
  const towerNeed = (c.designs.find(d => d.id === 'B')?.gfaM2 ?? 0) > r24.largeGfaM2 ? r24.roadMinLargeM : r24.roadMinM;

  // --- road widths, one per frontage road
  const front = new Map<string, number>();
  for (const e of c.edges) {
    if (e.frontageSpans?.length) for (const s of e.frontageSpans) front.set(s.roadId,Math.max(front.get(s.roadId)??0,s.toM-s.fromM));
    else if (e.roadId) front.set(e.roadId, Math.max(front.get(e.roadId) ?? 0, e.lengthM));
  }
  const frontageWidth = (id:string) => c.edges.flatMap(e=>e.frontageSpans??[]).find(s=>s.roadId===id)?.widthM ?? c.edges.find(e=>e.roadId===id)?.widthM ?? 0;
  for (const [roadId, frontM] of front) {
    const r = c.input.roads.find((x) => x.id === roadId);
    if (!r) continue;
    const w = frontageWidth(roadId) || r.widthM;
    const [lo, hi] = plausibleRange(w, r.widthSource, r.osmClass);
    const src = r.widthSource === 'bma' ? 'from the BMA road register' : r.widthSource === 'user' ? 'entered by the user' : `a default for an OSM '${r.osmClass ?? 'road'}' road, not measured`;
    const flips: string[] = [];
    let high = false;
    if (on('R24') && frontM >= r24.frontageM) {
      if (w < towerNeed && hi >= towerNeed) { flips.push(`at ${fmt(towerNeed, 1)} m or more this frontage meets the width minimum (R24, MR33 ข้อ 2; adjoining length, continuity and scheme fit still need checking)`); high = true; }
      if (w >= towerNeed && lo < towerNeed) { flips.push(`below ${fmt(towerNeed, 1)} m this frontage falls below the width minimum (R24, MR33 ข้อ 2)`); high = true; }
    }
    if (on('R14')) {
      if ((w < r14.narrowW && hi >= r14.narrowW) || (w >= r14.narrowW && lo < r14.narrowW)) flips.push(`at ${fmt(r14.narrowW, 1)} m the road setback for buildings over 2 storeys or 8 m switches between ${r14.narrowFromCentreM} m from the centreline and W/10 from the road boundary (R14)`);
      if ((w <= r14.wideW && hi > r14.wideW) || (w > r14.wideW && lo <= r14.wideW)) flips.push(`above ${fmt(r14.wideW, 1)} m the road setback for buildings over 2 storeys or 8 m changes to ${r14.wideFromBoundaryM} m (R14)`);
    }
    const plane = on('R17') ? ` With the centreline fixed, each metre of width moves its height plane by about ${RULES.R17.params.slope / 2} m (R17).` : '';
    out.push({
      id: `road-width:${roadId}`,
      label: `Width of ${r.name || roadId}`,
      value: `${r.name || roadId}: ${formatRoadWidth(w)} m right-of-way, ${src}`,
      basis: r.widthSource === 'bma' ? 'R34; BMA road register ROAD_WIDTH matched to the OSM road' : r.widthSource === 'user' ? 'R34; user input' : 'R34; OSM road class default (DATA.md)',
      ifWrong: (flips.length
        ? `Plausible range ${formatRoadWidth(lo)}–${formatRoadWidth(hi)} m: ${flips.join('; ')}.`
        : `No rule threshold lies in the plausible range ${formatRoadWidth(lo)}–${formatRoadWidth(hi)} m, so the same rules apply.`) + plane,
      ruleIds: ['R34', 'R14', 'R17', 'R24'],
      severity: high ? 'high' : flips.length || r.widthSource === 'class-default' ? 'medium' : 'low',
    });
  }

  // --- right-of-way vs carriageway (R34)
  {
    const widths = [...front.keys()].map(frontageWidth);
    const W = Math.max(0, ...widths);
    const Wc = Math.max(0, W - 3);
    const lost = on('R24') && W >= towerNeed && Wc < towerNeed;
    out.push({
      id: 'right-of-way',
      label: 'Road width means right-of-way',
      value: 'Road width = right-of-way (เขตทาง), boundary to boundary incl. footpaths, not the carriageway',
      basis: 'R34: BMA44 ข้อ 4(4) defines เขตทาง; MR33 ข้อ 2 says เขตทาง; MR55 ข้อ 41 says only "ความกว้าง" (M-H)',
      ifWrong: `If width meant the carriageway (say 3 m less for footpaths), the widest frontage road would count as ${formatRoadWidth(Wc)} m instead of ${formatRoadWidth(W)} m: the height plane at the near road edge drops from ${fmt(2 * W, 1)} m to ${fmt(2 * Wc, 1)} m (R17)${lost ? ` and this frontage would fall below the R24 width minimum (needs ${towerNeed} m)` : ''}${W >= r14.narrowW && Wc < r14.narrowW ? `, and the road setback becomes ${r14.narrowFromCentreM} m from the centreline (R14)` : ''}.`,
      ruleIds: ['R34', 'R14', 'R17', 'R24'],
      severity: lost ? 'high' : 'medium',
    });
  }

  // Parking advice describes actual usable concepts, including a separately
  // labelled conditional massing, never the zero-area diagnostic attempt.
  const parkingSchemes = c.designs.filter(hasUsableMassing);
  const schemeLabel = (d: Design) => `scheme ${d.id}${d.feasible ? '' : ' (conditional)'}`;
  const capitalLabel = (d: Design) => schemeLabel(d).replace(/^s/,'S');

  // --- parking counted in GFA (R13)
  if (parkingSchemes.length) {
    let severity: AssumptionItem['severity'] = 'low';
    const impacts = !on('R13') ? [] : parkingSchemes.map(d => {
      const parking = area(d,'parking');
      if (!parking) return `${capitalLabel(d)} has no parking floors, so excluding parking from FAR would not change it.`;
      if (d.binding?.ruleId !== 'R3') return `${capitalLabel(d)} is limited by ${d.binding?.label ?? 'other rules'} (${d.binding?.ruleId ?? '–'}), not by the FAR cap; excluding its ${about(parking)} m² of parking from FAR does not directly relax that limit.`;
      if (d.id !== 'B') return `${capitalLabel(d)} has ${about(parking)} m² of parking included in its FAR allowance; re-run with R13 off to assess any gain.`;
      const b2 = c.rerunB(['R13']);
      if (!b2) return 'No same-mask/podium R13 trial is available for scheme B; re-run with R13 off to assess any gain.';
      if (!b2.feasible) {
        const failures = b2.checks.filter(c=>c.status==='fail').map(c=>c.ruleId);
        const short = Math.max(0,b2.parkingRequired-b2.parkingProvided);
        const best = Math.max(0,...c.designs.filter(x=>x.feasible).map(x=>x.gfaM2));
        return `Excluding parking from FAR (R13) gives a rejected same-mask/podium trial of ${fmt(b2.gfaM2)} m² gross GFA: fails ${failures.join(', ')}${short ? ` (needs ${short} more parking spaces)` : ''}. No additional fitting area established by this trial${best ? `; current best fitting scheme is ${fmt(best)} m²` : ''}. Re-run with R13 off for a full search.`;
      }
      const gain = Math.max(0,area(b2,c.def.floorUse)-area(d,c.def.floorUse));
      const what = c.def.unitNoun === 'rooms' ? 'hotel rooms' : c.def.units.kind === 'none' ? `${c.def.label.en.toLowerCase()} floor area` : 'flats';
      severity = gain > 0.05 * d.gfaM2 ? 'high' : gain > 0 ? 'medium' : 'low';
      return `If parking floor area were excluded from FAR (R13), the checked same-mask/podium trial for scheme B could add about ${about(gain)} m² of ${what} (${fmt(d.gfaM2)} → ${fmt(b2.gfaM2)} m² of total floor area; ${about(parking)} m² of parking)${d.feasible ? '' : '; compared with the rejected current scheme B'}. No failed modelled checks in this trial; re-run with R13 off for a full search.`;
    });
    out.push({
      id: 'parking-in-gfa',
      label: 'Parking counted toward FAR',
      value: `Parking floors ${on('R13') ? 'count in GFA and FAR' : 'are included in GFA but excluded from FAR (R13 off)'}: ${parkingSchemes.map(d=>`${schemeLabel(d)} ${about(area(d,'parking'))} m² of parking floors`).join('; ')}`,
      basis: 'R13: CP56 ข้อ 54 วรรคสอง exempts only extra public parking, implying normal parking counts (M); DECISIONS Q9',
      ifWrong: !on('R13') ? 'R13 is switched off here, so parking floors are already left out of the FAR test; if they count (our conservative reading), the same parking area consumes zoning FAR allowance again. Gross GFA always includes it.' : impacts.join(' '),
      ruleIds: ['R13', 'R3', c.def.parking.ruleId],
      severity: on('R13') ? severity : 'low',
    });

    const parkingM2 = ASSUMPTIONS.parkingM2PerSpace;
    out.push({
      id: 'parking-efficiency',
      label: 'Parking space and lobby allowance',
      value: `${parkingM2} m² gross per parking space including aisles; ${ASSUMPTIONS.lobbyM2} m² reserved for the ground-floor lobby`,
      basis: 'Design assumptions (ASSUMPTIONS.parkingM2PerSpace and lobbyM2); not law',
      ifWrong: `At ${parkingM2 + 5} m² per space, providing the current required spaces would take about ${parkingSchemes.map(d=>`${about(d.parkingRequired * 5)} m² (${d.id})${d.feasible ? '' : ' (conditional)'}`).join(' and ')} more parking floor area, before any change to the unit count. A larger lobby also leaves fewer spaces on the ground floor.`,
      ruleIds: ['R13', c.def.parking.ruleId],
      severity: 'medium',
    });
  }

  // --- unit mix → units → parking (unit-mix types)
  if (c.def.units.kind === 'unit-mix') {
    const avg = averageUnitM2(c.mix.mix);
    const bigShare = c.mix.mix.filter(e=>e.sizeM2>=RULES.R29.params.unitMinM2).reduce((s,e)=>s+e.sharePct,0) / c.mix.mix.reduce((s,e)=>s+e.sharePct,0);
    const bigUnits = (d: Design) => d.unitBreakdown?.filter(e=>e.sizeM2>=RULES.R29.params.unitMinM2).reduce((s,e)=>s+e.count,0) ?? 0;
    let increased = false;
    const impacts = !on('R29') ? ['R29 is switched off; the model requires 0 spaces regardless of mix.'] : parkingSchemes.map(d => {
      const big = bigUnits(d);
      const byArea = Math.ceil(d.gfaM2 / RULES.R29.params.m2PerSpace);
      const all60 = Math.floor(area(d,c.def.floorUse)*c.def.netToGross/RULES.R29.params.unitMinM2);
      const need60 = requiredParking(c.def,{gfaM2:d.gfaM2,units:all60,bigUnits:all60},c.input.options);
      if (need60 > d.parkingRequired) increased = true;
      if (d.gfaM2 <= RULES.R29.params.appliesAboveM2) return `${capitalLabel(d)} is exempt from R29 (≤ 2,000 m² GFA): 0 spaces required regardless of unit mix at this floor area.`;
      return `${capitalLabel(d)} requires ${d.parkingRequired} spaces (⌈GFA ÷ 120⌉ = ${byArea}; ${big} units ≥ 60 m², ${fmt(bigShare*100)}% of the mix). If every unit were 60 m², it would have ${all60} units and need ${need60} spaces (${need60 > d.parkingRequired ? `+${need60-d.parkingRequired}, about ${about((need60-d.parkingRequired)*ASSUMPTIONS.parkingM2PerSpace)} m² more parking counted in GFA` : 'no more than now'}).`;
    });
    out.push({
      id: 'unit-mix',
      label: 'Unit mix',
      value: `${c.mix.isDefault ? 'Default mix (assumption)' : 'Mix as entered'}: ${mixText(c.mix.mix)}; average ${fmt(avg, 1)} m², ${fmt(c.def.netToGross * 100)}% net of gross${parkingSchemes.map(d=>`; ${schemeLabel(d)} ${d.units} units, ${bigUnits(d)} of them ≥ ${RULES.R29.params.unitMinM2} m²`).join('')}`,
      basis: 'Design assumption (ASSUMPTIONS.unitMix); above 2,000 m² GFA R29 needs 1 space per unit ≥ 60 m², or ⌈GFA ÷ 120⌉, whichever is more (MR7 ข้อ 3(1)(ค), (ซ); BMA44 ข้อ 84)',
      ifWrong: impacts.join(' ') || 'No usable scheme fits at the current geometry; parking demand depends on the eventual floor area and unit mix.',
      ruleIds: ['R29', 'R31', 'R13'],
      severity: increased ? 'medium' : 'low',
    });
  }

  // --- floor-to-floor heights (storeys under 23 m)
  if (A) {
    const hr = RULES.R19.params.highRiseM;
    const storeys = (typ: number) => { let n = 0; while (ASSUMPTIONS.groundFloorM + (n + 1) * typ < hr - 1e-9) n++; return n + 1; };
    const typ = c.def.floorM;
    const t2 = Math.round((typ + 0.2) * 10) / 10;
    const n2 = storeys(t2);
    const lostN = Math.max(0, A.floors.length - n2);
    const lostM2 = A.floors.slice(A.floors.length - lostN).reduce((s, f) => s + f.areaM2, 0);
    out.push({
      id: 'floor-heights',
      label: 'Floor-to-floor heights',
      value: `Ground ${fmt(ASSUMPTIONS.groundFloorM, 1)} m, ${c.def.label.en.toLowerCase()} floors ${fmt(typ, 1)} m, parking ${fmt(ASSUMPTIONS.parkingFloorM, 1)} m, parapet ${fmt(ASSUMPTIONS.parapetM, 1)} m; scheme A: ${A.floors.length} storeys, roof deck ${fmt(A.roofDeckM, 1)} m`,
      basis: 'Design assumption (DECISIONS Q11); the 23 m line is measured to the roof deck (R19, MR33 ข้อ 1)',
      ifWrong: lostN > 0
        ? `With ${fmt(t2, 1)} m floors scheme A would fit only ${n2} storeys under the ${hr} m line (R19) and lose its top ${lostN > 1 ? `${lostN} floors` : 'floor'}, about ${about(lostM2)} m².`
        : `With ${fmt(t2, 1)} m floors scheme A would still fit its ${A.floors.length} storeys (${n2} storeys fit under the ${hr} m line, R19); taller floors raise the tower's top against the height plane (R17).`,
      ruleIds: ['R19', 'R17'],
      severity: lostN > 0 ? 'medium' : 'low',
    });
  }

  out.push({
    id: 'usable-plate',
    label: 'Minimum usable floor plate',
    value: `${ASSUMPTIONS.minPlateWidthM} m minimum width (clear diameter in plan, ${PLATE_WIDTH_TOLERANCE_M * 1000} mm geometry tolerance); ${MASSING.minPlateM2} m² minimum gross area per connected part of every floor, including lobby and parking`,
    basis: 'Design assumption; not law. Allows two 5 m room/unit depths and a 2 m corridor, with area for circulation and core. Narrow dead-end wings and undersized detached parts are excluded before counting area, units and parking.',
    ifWrong: 'A narrower single-loaded layout or a smaller core could make some rejected plates viable; detailed room, core and parking layouts are not modelled.',
    ruleIds: ['R14', 'R21', 'R23'],
    severity: 'medium',
  });

  // --- daylight depth of plates
  if (A) {
    const ground = c.lowrise.tiers.length ? multiArea(c.lowrise.tiers[0].polygons) : 0;
    const allowed = Math.min(ground, c.A * (1 - c.totals.openSpacePctOfPlot / 100));
    const short = Math.max(0, allowed - A.footprintM2);
    const limited = A.floors.length > 0 && short > 0.05 * allowed;
    const bRejection = B && !hasUsableMassing(B)
      ? ` Scheme B is a rejected attempt: ${!B.floors.length && B.binding ? B.binding.detail : B.summary}`
      : '';
    const bAdvice = B && hasUsableMassing(B)
      ? `; scheme B's tower plates (${ASSUMPTIONS.towerDepthM.join('–')} m deep) could grow with deeper plates.`
      : `.${bRejection}`;
    out.push({
      id: 'daylight-depth',
      label: 'Daylight depth of plates',
      value: `No point of a ${c.def.unitNoun === 'rooms' ? 'room' : 'flat or office'} more than ${MASSING.maxFacadeDistM} m from a facade (plates up to ${2 * MASSING.maxFacadeDistM} m deep, courtyards ≥ ${MASSING.minCourtM} m)`,
      basis: 'Design assumption (MASSING.maxFacadeDistM); not law',
      ifWrong: limited
        ? `Scheme A's ground plate is ${about(A.footprintM2)} m² of the ${about(allowed)} m² the setbacks and open-space rule allow; deeper plates (e.g. internal-corridor blocks) could use up to about ${about(short)} m² more per floor.${bRejection}`
        : `Not binding for scheme A here: its plate already uses the area the setbacks and open-space rule allow (${about(A.footprintM2)} of ${about(allowed)} m²)${bAdvice}`,
      ruleIds: ['R15', 'R21', 'R23'],
      severity: limited ? 'medium' : 'low',
    });
  }

  // --- walls with openings on every side (Q6)
  {
    const side = c.edges.reduce((sum, e) => {
      const stretches = roadSetbackStretches(e, true);
      return sum + (stretches.length ? stretches.filter(s=>!s.road).reduce((n,s)=>n+s.toM-s.fromM,0) : e.lengthM);
    }, 0);
    const blank = c.input.options.blankWallEdges ?? [];
    const r21 = RULES.R21.params, r22 = RULES.R22.params;
    out.push({
      id: 'walls-with-openings',
      label: 'Walls with windows on every side',
      value: blank.length ? `Blank walls on edge(s) ${blank.map((i) => i + 1).join(', ')}; windows or balconies on the rest` : `Every wall has windows or balconies: ${r21.lowSetback} m (≤ ${r21.lowM} m) / ${r21.midSetback} m (above) from side and rear boundaries`,
      basis: 'DECISIONS Q6 (conservative for condos); R21 MR55 ข้อ 50, BMA44 ข้อ 54; R22 BMA44 ข้อ 55',
      ifWrong: `With blank walls on the side and rear boundaries (${fmt(side, 0)} m long) the low-rise distance drops to ${r22.lowSetback} m up to ${r22.lowM} m and ${r22.highSetback} m above (R22): roughly ${about(side * (r21.midSetback - r22.highSetback))} m² more plate per upper floor of scheme A, less at corners. The high-rise 6 m (R23) does not change.`,
      ruleIds: ['R21', 'R22', 'R23'],
      severity: 'low',
    });
  }

  // --- 2013 plan rather than the 2026 draft
  {
    const draftFar = 6;
    out.push({
      id: 'plan-2013',
      label: '2013 plan, not the 2026 draft',
      value: `2013 Bangkok Comprehensive Plan in force: ย.10, FAR ${RULES.R3.params.far}, OSR ${RULES.R5.params.osrPct}% of total floor area`,
      basis: 'R1: CP56 ข้อ 1; TPA62 ม. 111; the 4th-revision draft finished public posting on 9 Nov 2026 and is not law (DECISIONS Q1)',
      ifWrong: `If the draft took effect, this brown area would likely fall in a draft brown zone ย.11–ย.15 (FAR 6–8, OSR 7–5% of usable rather than total floor area; not checked against the draft map). At FAR ${draftFar} the cap would be ${fmt(draftFar * c.A)} m² instead of ${fmt(RULES.R3.params.far * c.A)} m²; condos over 30,000 m² would be barred in ย.11–ย.13; bonuses could reach +25% instead of +20%. The draft's own "ย.10" is an orange FAR 5.5 zone, so codes cannot be carried over.`,
      ruleIds: ['R1', 'R3', 'R5', 'R10'],
      severity: 'medium',
    });
  }

  // --- EIA (R33)
  if (c.def.ruleIds.includes('R33')) {
    const p = RULES.R33.params;
    const over = c.designs.filter((d) => d.floors.length && (d.units >= p.units || d.gfaM2 >= p.gfaM2));
    out.push({
      id: 'eia',
      label: 'EIA threshold unverified',
      value: `EIA threshold not read (ONEP 2566 notification unreachable); shown as a flag only`,
      basis: 'R33 (L): ONEP list of notifications in force; commonly quoted ≥ 80 units / rooms or ≥ 4,000 m²',
      ifWrong: over.length
        ? `If the commonly quoted threshold (≥ ${p.units} ${c.def.unitNoun} or ≥ ${fmt(p.gfaM2)} m²) is right, ${over.map((d) => `scheme ${d.id} (${d.units} ${c.def.unitNoun}, ${fmt(d.gfaM2)} m²)`).join(' and ')} ${over.length > 1 ? 'need' : 'needs'} an approved EIA before a building permit, which typically adds months.`
        : `All modelled schemes are under the commonly quoted threshold (≥ ${p.units} ${c.def.unitNoun} or ≥ ${fmt(p.gfaM2)} m²); a lower real threshold would add an EIA.`,
      ruleIds: ['R33'],
      severity: over.length ? 'medium' : 'low',
    });
  } else {
    out.push({
      id: 'eia',
      label: 'EIA not assessed',
      value: `EIA is not assessed for a ${c.def.label.en.toLowerCase()}`,
      basis: 'R33 covers condominiums and hotels only; other thresholds not researched',
      ifWrong: 'If this building needs an EIA, a permit waits for its approval, which typically adds months.',
      ruleIds: ['R33'],
      severity: 'low',
    });
  }

  // --- special-area ordinances (R28)
  out.push({
    id: 'special-areas',
    label: 'Special-area ordinances not checked',
    value: 'No area-specific ordinance (BCA ม. 10(2)) applied',
    basis: 'R28: out of scope; ASA index https://asa.or.th/bb-zonings/',
    ifWrong: 'An ordinance for this location (e.g. Rattanakosin and palace-area height limits, use bans along named roads, airport height zones) overrides the heights and uses shown here, possibly ruling out the tower; check the index for this site.',
    ruleIds: ['R28'],
    severity: 'medium',
  });

  // --- waterway widths defaulted (R27)
  const r27 = RULES.R27.params;
  for (const w of c.nearWater) {
    if (w.src.widthSource !== 'default' || w.isLake || !w.src.line) continue;
    const wide = w.widthM >= r27.wideWaterwayM;
    out.push({
      id: `waterway-width:${w.src.id}`,
      label: `Width of ${w.src.name || 'waterway'}`,
      value: `${w.src.name || w.src.id}: assumed ${fmt(w.widthM, 1)} m wide (default; OSM has no width), so ${fmt(w.requiredM)} m setback`,
      basis: 'R27: MR55 ข้อ 42; width default by waterway kind (DATA.md)',
      ifWrong: wide
        ? `If it is narrower than ${r27.wideWaterwayM} m, the setback from it drops from ${r27.wideM} m to ${r27.narrowM} m (R27).`
        : `If it is ${r27.wideWaterwayM} m wide or more, the setback from it doubles from ${r27.narrowM} m to ${r27.wideM} m (R27, MR55 ข้อ 42).`,
      ruleIds: ['R27'],
      severity: 'medium',
    });
  }

  // --- station distance, where the type's zone-use gate depends on it
  const g = c.def.zoneUse;
  if (g.measure !== 'none' && g.stationM !== undefined) {
    const s = c.input.options.stationDistanceM;
    out.push({
      id: 'station-distance',
      label: 'Distance to a station',
      value: s === null ? 'No mass-transit station distance known' : `Nearest mapped station/platform point ${fmt(s)} m from the plot (OSM, straight line)`,
      basis: `${g.ruleId}: CP56 measures 500 m from around the station (ข้อ 37); straight-line distance from OSM is our approximation`,
      ifWrong: `${g.ruleId} allows more than ${fmt(g.limit ?? 0)} ${g.measure === 'units' ? c.def.unitNoun : 'm² of operating area'} only on a road ≥ ${g.roadMinM} m or within ${g.stationM} m of a station; crossing ${g.stationM} m can change eligibility when the road and size alternatives do not qualify.`,
      ruleIds: [g.ruleId],
      severity: s !== null && Math.abs(s - g.stationM) < 100 ? 'high' : 'medium',
    });
  }

  // --- type-specific assumptions from the registry, with this plot's count
  for (const t of c.def.assumptions) {
    const counts = c.def.units.kind !== 'none' && A && B && t.ruleIds.includes(c.def.zoneUse.ruleId) ? `; this plot: scheme A ${A.units} ${c.def.unitNoun}, scheme B ${B.units} ${c.def.unitNoun}` : '';
    out.push({ ...t, ruleIds: [...t.ruleIds], value: t.value + counts });
  }
  return out;
}
