// Rules and geometry engine: computeSite(input) -> SiteResult.
//
// Edge indices: on validation errors (self-intersection etc.) issue edgeIndices and plotLocal refer
// to the drawn ring. Otherwise plotLocal is the cleaned, counter-clockwise ring and every edge index
// (EdgeInfo.index, Issue.edgeIndices, frontageOverride, blankWallEdges) refers to its edges;
// EdgeInfo.sourceIndex maps back to the drawn edge.
import type { Design, Envelope, Issue, LngLat, RoadInput, RuleEval, SiteInput, SiteResult, XY } from './types';
import { ASSUMPTIONS, RULES, SOURCES, ruleEnabled, type BuildingTypeDef } from './rules';
import { buildingTypeOf, ownRuleIds, parkingRuleText, parkingText, resolveUnitMix, typeSpecificRuleIds, unknownTypeIssue, zoneUseGate } from './buildingType';
import { makeFrame } from './geo';
import { normalisePlot } from './normalisePlot';
import { Clipper, JoinType, EndType } from 'clipper2-ts';
import { SCALE, toPath, union, intersect } from './clip';
import { ensureCCW, polylineCrossesInterior, roadOverlapEdges, ringArea, validateRing } from './polygon';
import { detectFrontage, frontageConflict, frontageHints, straightRoadLine, type LocalRoad } from './frontage';
import { buildPlanes, governing, planeRoad } from './heightPlane';
import { buildEnvelope, type EnvContext } from './envelope';
import { computeTotals } from './totals';
import { designA, designB, designC, recoverDesign, designBTrial, designBHint, frontageRuns, retainDesign, discloseDisabledChecks } from './designs';
import { analyseWaterways, waterRuleText, type LocalWaterway } from './waterway';
import { buildAssumptions } from './assumptions';
import { buildRoadNetwork, isPrivateLane } from './roadNetwork';
import { formatRoadWidth, formatWidthThreshold } from './roadWidth';
export { isPrivateLane } from './roadNetwork';

export * from './types';
export { RULES, ASSUMPTIONS, SOURCES, BUILDING_TYPES } from './rules';
export type { BuildingTypeDef, KnownBuildingType } from './rules';
export { computeLimits } from './limits';
export { computeWidthSensitivity } from './sensitivity';

function fail(origin: LngLat, plotLocal: XY[], issues: Issue[]): SiteResult {
  return { ok: false, issues, origin, plotLocal, edges: [], rules: [], totals: null, envelopes: null, designs: [] };
}

const DEFAULT_ORIGIN: LngLat = [100.5708, 13.7375];
const finitePt = (p: unknown): p is LngLat => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]);

function originOf(raw: LngLat[]): LngLat {
  const pts = Array.isArray(raw) ? raw.filter(finitePt) : [];
  return pts.length ? [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length] : DEFAULT_ORIGIN;
}

/** Never throws: unexpected errors inside the engine become an 'internal' error issue. */
export function computeSite(input: SiteInput, includeRoadScenario = true): SiteResult {
  try {
    const result = computeSiteInner(input, includeRoadScenario);
    // Even a refused plot must not silently forget the user's switches.
    if (!result.ok) result.rules = uncheckedRules(input);
    return result;
  } catch (err) {
    let origin = DEFAULT_ORIGIN;
    try {
      origin = originOf(input.plot);
    } catch {
      /* keep default */
    }
    const why = err instanceof Error ? err.message : String(err);
    const result = fail(origin, [], [
      { code: 'internal', severity: 'error', message: `The tool could not compute this plot because of an unexpected problem with its shape or road data (${why}). Try redrawing the plot or checking the road widths.` },
    ]);
    result.rules = uncheckedRules(input);
    return result;
  }
}

function uncheckedRules(input: SiteInput): RuleEval[] {
  const disabled = new Set(Array.isArray(input?.options?.disabledRules) ? input.options.disabledRules : []);
  return Object.values(RULES).filter(r=>disabled.has(r.id)).map(r=>({
    id:r.id,title:r.title,clause:r.clause,confidence:r.confidence,
    enabled:false,applies:false,value:'Not checked (switched off); no valid study',
  }));
}

/** Zone check: zoneOverlaps when given, else zoneCode. Returns an error issue, or info/no issue. */
function zoneIssue(input: SiteInput): Issue | null {
  const ov = (input.zoneOverlaps ?? []).filter((z) => z.sharePct >= 1).sort((a, b) => b.sharePct - a.sharePct);
  const isY10 = (c: string) => c.startsWith('ย.10');
  if (ov.length) {
    const list = ov.map((z) => `${Math.round(z.sharePct)}% in ${z.code}`).join(', ');
    if (ov.some((z) => !isY10(z.code))) {
      if (ov.length === 1) return { code: 'outside-zone', severity: 'error', message: `This tool covers zone ย.10 (high-density residential) only; the plot is in ${ov[0].code}. Draw the plot fully inside a brown ย.10 area.` };
      return { code: 'straddles-zones', severity: 'error', message: `The plot straddles zones: ${list}. This tool covers ย.10 only; redraw the plot inside ย.10.` };
    }
    if (input.zoneOverlaps && input.zoneOverlaps.reduce((sum, z) => sum + z.sharePct, 0) < 99) {
      return { code: 'straddles-zones', severity: 'error', message: `The plot is partly outside the mapped zones (${list}). Redraw it fully inside mapped ย.10.` };
    }
    if (new Set(ov.map((z) => z.code)).size > 1) return { code: 'straddles-zones', severity: 'info', message: `The plot straddles ย.10 sub-zones (${list}); they share the same rules (FAR 8, OSR 4%), so the result is unaffected.` };
    return null;
  }
  if (input.zoneOverlaps || !input.zoneCode || !isY10(input.zoneCode)) {
    return { code: 'outside-zone', severity: 'error', message: `This tool covers zone ย.10 (high-density residential) only; the plot is ${input.zoneOverlaps || !input.zoneCode ? 'outside the known zones' : `in ${input.zoneCode}`}. Draw the plot fully inside a brown ย.10 area.` };
  }
  return null;
}

function computeSiteInner(input: SiteInput, includeRoadScenario: boolean, parents = new Map<string, SiteResult>(), retain = true): SiteResult {
  const originalInput = input;
  const raw = input.plot;
  const rawOrigin = originOf(raw);
  const rawFrame = makeFrame(rawOrigin);
  if (!raw.every(finitePt)) {
    return fail(rawOrigin, [], [{ code: 'bad-coordinates', severity: 'error', message: 'Some plot corners have no valid coordinates. Redraw the plot.' }]);
  }
  const rawLocal = raw.map(rawFrame.toLocal);
  const def = buildingTypeOf(input.buildingType);
  if (!def) return fail(rawOrigin, rawLocal, [unknownTypeIssue(input.buildingType)]);

  const vIssues = validateRing(rawLocal);
  if (vIssues.some(i => i.severity === 'error')) return fail(rawOrigin, rawLocal, vIssues);

  const cleaned = normalisePlot(raw);
  const origin = originOf(cleaned.points);
  const frame = makeFrame(origin);
  const ring = cleaned.points.map(frame.toLocal);
  const n = ring.length;
  const legacyIndex = (i: number) => (i + cleaned.start) % n;
  const canonicalIndex = (i: number) => Number.isInteger(i) && i >= 0 && i < n ? (i - cleaned.start + n) % n : i;
  const restoreOrder = <T>(xs: T[]) => [...xs.slice(n-cleaned.start), ...xs.slice(0,n-cleaned.start)];
  const restoreIssues = (items: Issue[]) => items.map(i => i.edgeIndices ? {...i,edgeIndices:i.edgeIndices.map(legacyIndex)} : i);
  const sourceEdge = cleaned.reversed ? cleaned.sourceVertices.map((_,i) => cleaned.sourceVertices[(i+1)%n]) : cleaned.sourceVertices;
  const opts = { ...input.options, blankWallEdges: input.options.blankWallEdges?.map(canonicalIndex) };
  input = { ...input, options: opts, ...(input.frontageOverride ? {
    frontageOverride: Object.fromEntries(Object.entries(input.frontageOverride).map(([k,v]) =>
      [String(Number(k)) === k ? canonicalIndex(Number(k)) : k, v])),
  } : {}) };
  const issues: Issue[] = [];

  const zi = zoneIssue(input);
  if (zi?.severity === 'error') return fail(origin, restoreOrder(ring), [zi]);
  if (zi) issues.push(zi);

  // Refusal predicates see the unsimplified land, in the study frame.
  const drawnRing = ensureCCW(raw.map(frame.toLocal)).ring;
  const water = analyseWaterways(drawnRing, input.waterways, (p) => frame.toLocal(p), ruleEnabled(opts, 'R27'));
  issues.push(...water.issues);
  if (water.issues.some(i => i.severity === 'error')) return fail(origin, restoreOrder(ring), restoreIssues(issues));

  // roads, width clamped (R34)
  const { minM, maxM } = RULES.R34.params;
  const allRoads: LocalRoad[] = input.roads.map((r) => {
    let w = r.widthM;
    if (!(w >= minM && w <= maxM)) {
      const c = Math.min(maxM, Math.max(minM, isFinite(w) ? w : minM));
      issues.push({ code: 'road-width-clamped', severity: 'warning', message: `Road ${r.name} width ${w} m is outside ${minM}–${maxM} m; using ${c} m.` });
      w = c;
    }
    return { id: r.id, widthM: w, line: straightRoadLine(r.centerline.filter(finitePt).map((p) => frame.toLocal(p))), privateLane: isPrivateLane(r) };
  });
  const through = input.roads.filter((r, k) => allRoads[k].line.length >= 2 && polylineCrossesInterior(allRoads[k].line, drawnRing));
  const lanes = through.filter(isPrivateLane);
  const crossing = through.filter((r) => !isPrivateLane(r));
  const roads = allRoads.filter((_, k) => !lanes.includes(input.roads[k]));
  if (lanes.length) {
    issues.push({
      code: 'crosses-private-lane',
      severity: 'warning',
      message: `${lanes.map((r) => r.name || 'An unnamed lane').join(' and ')} (a service lane mapped in OpenStreetMap, not in the BMA road register) runs through the plot. It is treated as a private lane inside the land and ignored; if it is a public way, the plot cannot be built across it.`,
    });
  }
  if (crossing.length) {
    return fail(origin, restoreOrder(ring), [
      ...restoreIssues(issues),
      { code: 'crosses-road', severity: 'error', message: `${crossing.map((r) => r.name || r.id).join(' and ')} runs through the middle of the plot. A public road cannot be built on; redraw the plot on one side of the road.` },
    ]);
  }
  const width = new Map(roads.map((r) => [r.id, r.widthM]));

  // All construction and checks use automatic measured geometry. A manual
  // choice is a label/assumption, never permission to discard a mapped stretch.
  const edgesRaw = detectFrontage(ring, roads);
  const frontageConflicts: number[] = [];
  // A specific choice is a selection of mapped evidence, not permission to invent frontage.
  // Refuse the study instead of granting a width/access/height exemption from an unsupported side.
  if (input.frontageOverride) {
    for (const [key, id] of Object.entries(input.frontageOverride)) {
      const index = Number(key);
      const edge = edgesRaw[index];
      if (!Number.isInteger(index) || String(index) !== key || !edge || (id !== null && !edge.frontageSpans?.some(s => s.roadId === id))) {
        const name = input.roads.find(r => r.id === id)?.name || 'the selected road';
        issues.push({ code: 'frontage-override-refused', severity: 'error',
          message: edge ? `Side ${legacyIndex(index) + 1}: ${name} has no measured adjoining public-road stretch within the width/2 + 3 m band and 20° tolerance. Choose Automatic or No road, or check the road width and plot boundary.` : 'A manual frontage choice refers to a side that does not exist. Reset the frontage choices.',
          ...(edge ? { edgeIndices: [index] } : {}) });
      } else if (frontageConflict(edge,id)) {
        frontageConflicts.push(index);
        issues.push({ code:'frontage-conflict', severity:'warning', edgeIndices:[index],
          message:`Side ${legacyIndex(index) + 1}: the choice leaves out mapped frontage; the mapped road still limits this side. All adjoining stretches count for setbacks, height and road eligibility. Verify the road boundary and access on site.` });
      }
    }
    if (issues.some(i => i.code === 'frontage-override-refused')) return fail(origin, restoreOrder(ring), restoreIssues(issues));
    if (Object.keys(input.frontageOverride).length) {
      const summary = Object.entries(input.frontageOverride).map(([k,id]) => `Side ${legacyIndex(Number(k))+1}: ${id === null ? 'no road' : input.roads.find(r=>r.id===id)?.name || id}`).join('; ');
      issues.push({ code: 'frontage-manual', severity: 'info', message: `Manual frontage assumption: ${summary}. Other sides are automatic. All mapped adjoining stretches still constrain R14, R17/R18 and R23 and count for road eligibility; confirm the actual road boundaries and access on site.` });
    }
  }
  for (const h of frontageHints(ring, roads, edgesRaw)) {
    const name = input.roads.find((r) => r.id === h.roadId)?.name || h.roadId;
    issues.push({
      code: 'frontage-width-dependent',
      severity: 'warning',
      message: `Edge ${legacyIndex(h.edge) + 1} runs along ${name} (centreline ${formatRoadWidth(Number(h.centerlineDistM.toFixed(3)))} m away) but is not counted as a frontage at its current width of ${formatRoadWidth(h.widthM)} m; at about ${formatWidthThreshold(h.widthNeededM, h.widthM)} m or more it would be. The road setback (R14) and the high-rise frontage rule (R24) depend on this: check the road's width, or redraw the edge along the road.`,
      edgeIndices: [h.edge],
    });
  }
  if (!edgesRaw.some((e) => e.roadId)) {
    return fail(origin, restoreOrder(ring), [
      ...restoreIssues(issues),
      { code: 'no-frontage', severity: 'error', message: 'No plot edge faces a public road, so the road setback, height plane and high-rise frontage rules cannot be applied. Redraw the plot so an edge meets a public road, or check the road width if one is listed.' + (input.frontageOverride && Object.keys(input.frontageOverride).length ? ' Reset frontage choices to return to automatic detection.' : '') },
    ]);
  }
  const edges = edgesRaw.map((e, i) => ({ ...e, sourceIndex: sourceEdge[i], widthM: e.roadId ? width.get(e.roadId)! : null }));
  // A ROW can intersect the plot at a road end or corner without being a frontage.
  // Detect all public-road overlaps, independently of the setback toggle.
  for (const r of roads) {
    if (r.privateLane) continue;
    const overlap = roadOverlapEdges(r.line, ring, r.widthM / 2);
    if (overlap === null) continue;
    issues.push({ code: 'plot-in-road', severity: 'warning', message: `The drawn plot overlaps the right-of-way of road ${input.roads.find(x => x.id === r.id)?.name || r.id}. Check the plot boundary or the road width.`, edgeIndices: overlap });
  }

  const roadForbidden = (ruleEnabled(opts, 'R23') || ruleEnabled(opts, 'R25')) ? intersect(union(roads.filter(r => !r.privateLane && r.line.length >= 2).flatMap(r =>
    Clipper.inflatePaths([toPath(r.line)], (r.widthM / 2 + RULES.R23.params.setbackM) * SCALE, JoinType.Round, EndType.Round))), [toPath(ring)]) : [];
  const A = ringArea(ring);
  const totals = computeTotals(A, def, opts);
  const unitMix = resolveUnitMix(opts.unitMix);
  if (def.units.kind === 'unit-mix') issues.push(...unitMix.issues);
  const roadNetwork = input.roadNetwork ?? buildRoadNetwork(input.roads);
  const planes = ruleEnabled(opts, 'R17') ? buildPlanes(ring, edgesRaw, roads, roadNetwork) : [];
  const gov = governing(ring, planes, opts);
  const sOpts = { disabledRules: opts.disabledRules, blankWallEdges: opts.blankWallEdges ?? [] };
  const ctx: EnvContext = {
    ring,
    edges,
    gov,
    opts: sOpts,
    gfaCap: A * RULES.R3.params.far, // fixed nominal display/massing cutoff, independent of numeric rule toggles
    floorM: def.floorM,
    water: water.forbidden,
    roadForbidden,
    roadNames: Object.fromEntries(input.roads.map((r) => [r.id, r.name || r.id])),
  };
  const low = buildEnvelope(ctx, 'lowrise');
  const high = buildEnvelope(ctx, 'highrise');
  const outEdges = edges.map((e) => {
    // A supported specific choice may change the representative label, not
    // the geometry used by R14/R17/R18/R23, eligibility or massing.
    const chosen = input.frontageOverride?.[e.index];
    const selected = chosen && chosen !== e.roadId ? e.frontageSpans?.filter(s=>s.roadId===chosen) : undefined;
    return {
      index: e.index,
      lengthM: e.lengthM,
      roadId: selected?.length ? selected[0].roadId : e.roadId,
      centerlineDistM: selected?.length ? Math.min(...selected.map(s=>s.distanceM!)) : e.centerlineDistM,
      sourceIndex: e.sourceIndex,
      frontageSpans: e.frontageSpans,
      setbacksM: { lowrise: low.tierDistances.map((d) => d[e.index]), highrise: high.tierDistances.map((d) => d[e.index]) },
    };
  });

  const dctx = { A, ring, edges, totals, def, roads: input.roads, roadNetwork, roadForbidden, roadOverlap: issues.some(i => i.code === 'plot-in-road'), waterKnown: input.waterways !== undefined, water, mix: unitMix.mix, opts: { ...opts, blankWallEdges: sOpts.blankWallEdges }, low, high, gov };
  const a = designA(dctx);
  const designs = [a, designB(dctx, !a.feasible)];
  if (!designs[1].feasible) {
    const alternative = designC(dctx, designs[0]) ?? recoverDesign(dctx, designs);
    if (alternative) designs.push(alternative);
  }
  // Removing a restriction broadens the candidate set, but the bounded
  // mask/podium search is not exhaustive. Include the winning stricter
  // candidates as a fallback and recheck them in the CURRENT context.
  // R10 and R18 are allowances, not restrictions: removing them can tighten
  // the legal envelope. Keep their current setting in every parent search.
  const searchRules = new Set(['R3','R5','R13','R14','R17','R19','R20','R21','R22','R23','R24','R25','R26','R27','R32',
    def.openSpaceRuleId, def.parking.ruleId, def.zoneUse.ruleId, ...def.ruleIds.filter(id=>id==='R31')]);
  if (!opts.blankWallEdges?.length) searchRules.delete('R22');
  if (!water.near.length) searchRules.delete('R27');
  const relaxed = [...new Set(opts.disabledRules.filter(id=>searchRules.has(id)))];
  const best = () => Math.max(0,...designs.filter(d=>d.feasible).map(d=>d.gfaM2));
  const improvesFit = (d: Design) => d.feasible && (d.gfaM2 > best()+1e-6 ||
    // R19 changes the number of floors used to size A's footprint. Keep a
    // fitting A even if an independently fitting tower has more total area.
    (d.id==='A' && !ruleEnabled(opts,'R19') && (!designs[0].feasible || d.gfaM2>designs[0].gfaM2+1e-6)));
  if (retain && relaxed.length) {
    // Single and paired switches include every immediate stricter state.
    // For larger sets, bound work by retaining the baseline and each
    // one-switch state rather than enumerating an exponential power set.
    const fixed = opts.disabledRules.filter(id=>!searchRules.has(id));
    const states = relaxed.length <= 2
      ? relaxed.map(id=>opts.disabledRules.filter(x=>x!==id))
      : [fixed,...relaxed.map(id=>[...fixed,id])];
    for (const disabledRules of states) {
      const key = [...disabledRules].sort().join(',');
      let parent = parents.get(key);
      if (!parent) {
        parent = computeSiteInner({...originalInput,options:{...originalInput.options,disabledRules}},false,parents,relaxed.length<=2);
        parents.set(key,parent);
      }
      for (const candidate of parent.designs.filter(improvesFit)) {
        const checked = retainDesign(candidate,dctx);
        if (!improvesFit(checked)) continue;
        // Preserve B's larger rejected/conditional tower and width preview.
        // A previously fitting B can instead occupy the alternative slot.
        if (checked.id==='B' && !designs[1].feasible) {
          checked.id='C';
          checked.name='Retained tower on podium';
        } else if (checked.id==='A' && ruleEnabled(opts,'R19') && !ruleEnabled(opts,'R20') &&
          designs[0].isHighRise && !designs[0].feasible) {
          // Keep the extra-large A attempt visible with its failed checks,
          // alongside the formerly fitting, smaller search candidate.
          checked.id='C';
          checked.name='Retained mid-rise';
        }
        const index = designs.findIndex(d=>d.id===checked.id);
        if (index<0) designs.push(checked);
        else designs[index]=checked;
      }
    }
    // A recovered low-rise can still seed its own garden alternative.
    if (!designs[1].feasible && !designs.some(d=>d.id==='C')) {
      const alternative = designC(dctx, designs[0]);
      if (alternative) designs.push(alternative);
    }
  }
  // Disagreement with the map calls for verification, even when the computed
  // geometry clears the limits. Never upgrade a genuinely failed check.
  if (frontageConflicts.length) {
    const affected = new Set(['R14','R17','R18','R21','R22','R23','R24','R25','R8a','R8b']);
    const sides = `${frontageConflicts.length === 1 ? 'side' : 'sides'} ${frontageConflicts.map(i=>legacyIndex(i)+1).join(', ')}`;
    for (const d of designs) for (const c of d.checks) {
      if (!affected.has(c.ruleId)) continue;
      if (c.ruleId === def.zoneUse.ruleId && !zoneUseGate(def, d, opts.stationDistanceM).needsRoad) continue;
      if (c.status === 'pass') c.status = 'warn';
      c.actual += `; manual frontage disagrees with the map on ${sides}; all mapped stretches retained`;
    }
  }
  const assumptions = buildAssumptions({
    input: originalInput,
    def,
    A,
    totals,
    edges,
    designs,
    lowrise: low.envelope,
    nearWater: water.near,
    mix: unitMix,
    rerunB: (off) => {
      const hint = designBHint(designs[1]);
      if (!hint) return null;
      const c2 = { ...dctx, opts: { ...dctx.opts, disabledRules: [...dctx.opts.disabledRules, ...off] } };
      return designBTrial(c2, hint);
    },
  });

  // Only the normal study needs a threshold preview. Sensitivity and limits
  // already evaluate their own counterfactuals. Never recurse into previews.
  let towerScenario: SiteResult['towerScenario'];
  if (includeRoadScenario && designs[1].floors.length && designs[1].checks.some(c=>c.ruleId==='R24' && c.status==='fail')) {
    const p = RULES.R24.params;
    const need = designs[1].gfaM2 > p.largeGfaM2 ? p.roadMinLargeM : p.roadMinM;
    // A single width edit affects every stretch of that mapped road, not
    // merely one polyline segment. Include neighbouring same-name stretches
    // already meeting the width minimum, using the same run logic as R24.
    const candidates = edges.flatMap(e => {
      const spans = e.frontageSpans ?? [];
      const narrow = [...new Map(spans.filter(s=>s.widthM<need).map(s=>[s.roadId,s.widthM])).entries()];
      return narrow.flatMap(([id,widthM])=>{
        const promoted = spans.filter(s=>s.roadId===id || s.widthM>=need)
          .map(s=>s.roadId===id ? {...s,widthM:need} : s);
        return frontageRuns(promoted,dctx.roadNetwork)
          .filter(run=>run.roadIds.includes(id) && run.lengthM>=p.frontageM-0.001)
          .map(run=>({id,widthM,lengthM:run.lengthM}));
      });
    }).sort((a,b)=>b.widthM-a.widthM || b.lengthM-a.lengthM || a.id.localeCompare(b.id));
    const road = candidates.length ? input.roads.find(r=>r.id===candidates[0].id) : undefined;
    if (road) {
      const trial = computeSite({...originalInput,roads:input.roads.map(r=>r.id===road.id?{...r,widthM:need}:r)},false);
      const tower = trial.designs.find(d=>d.id==='B');
      if (tower) towerScenario = {roadId:road.id,roadName:road.name||road.id,widthM:need,gfaM2:tower.gfaM2,heightM:tower.heightM,units:tower.units,feasible:tower.feasible,checks:tower.checks};
    }
  }
  for (const d of designs) {
    discloseDisabledChecks(d,opts);
    const sizeNotice = d.checks.find(c => c.ruleId === 'ASSUMPTION' && c.label === 'Unit / room size');
    if (sizeNotice) d.summary += ' ' + sizeNotice.actual;
  }
  return {
    ok: true,
    issues: restoreIssues(issues),
    origin,
    plotLocal: restoreOrder(ring),
    edges: restoreOrder(outEdges).map((e,index) => ({...e,index})),
    rules: ruleEvals(input, def, edges, gov.widerRoadId, new Set(planes.filter(p=>p.frontage).map(planeRoad)).size > 1, gov.pieces.some((p) => p.ruleId === 'R17'), designs[1].gfaM2, low.envelope, high.envelope, water.near),
    totals,
    envelopes: { lowrise: low.envelope, highrise: high.envelope },
    designs,
    assumptions,
    ...(towerScenario ? {towerScenario} : {}),
  };
}

function ruleEvals(
  input: SiteInput,
  def: BuildingTypeDef,
  edges: { roadId: string | null; widthM: number | null; centerlineDistM: number | null; frontageSpans?: import('./types').FrontageSpan[] }[],
  widerRoad: string | null,
  /** the plot fronts two or more roads (MR55 ข้อ 45–46 can apply) */
  multiRoad: boolean,
  /** some points take their own nearest road's plane even though a wider road governs the fronted ones */
  mixed: boolean,
  schemeGfa: number,
  low: Envelope,
  high: Envelope,
  nearWater: LocalWaterway[] = [],
): RuleEval[] {
  const o = input.options;
  const roadEdges = edges.filter((e) => e.roadId);
  const widerName = input.roads.find(r=>r.id===widerRoad)?.name.trim() || widerRoad;
  const v: Record<string, [string, boolean]> = {
    R2: [ruleEnabled(o,'R13') ? 'Gross GFA ÷ plot area' : 'FAR-counted area (excluding parking) ÷ plot area', true],
    R3: [`FAR ${RULES.R3.params.far} : 1`, true],
    R4: ['Open land ÷ total floor area', true],
    R5: [`OSR ≥ ${RULES.R5.params.osrPct}% of GFA`, true],
    R6: [`≥ ${RULES.R6.params.plantedPct}% of OSR open space permeable`, true],
    R8: ['Condominium allowed', true],
    R8a: [`Office > ${RULES.R8a.params.officeAreaM2.toLocaleString('en-US')} m² operating area (assumed 75% of gross GFA) needs road ≥ ${RULES.R8a.params.roadMinM} m or station ≤ ${RULES.R8a.params.stationM} m`, true],
    R8b: [`Hotel > ${RULES.R8b.params.rooms} rooms needs road ≥ ${RULES.R8b.params.roadMinM} m or station ≤ ${RULES.R8b.params.stationM} m`, true],
    R10: [`Bonus ${ruleEnabled(o,'R10') ? Math.max(0, Math.min(o.farBonusPct || 0, RULES.R10.params.capPct)) : 0}% (cap ${RULES.R10.params.capPct}%); a ${def.label.en.toLowerCase()} may use CP56 ข้อ ${def.farBonusClauses.join(', ')}`, (o.farBonusPct || 0) > 0],
    R13: [ruleEnabled(o,'R13') ? 'Parking is included in FAR-counted area; always in gross GFA' : 'Parking excluded from FAR-counted area only; still in gross GFA', true],
    R14: [[...new Set(roadEdges.flatMap(e => (e.frontageSpans?.length ? e.frontageSpans.map(s=>s.widthM) : [e.widthM!]).map(w=>`${w} m road: ${roadSetbackText(w)}`)))].join('; '), roadEdges.length > 0],
    R15: [`Open space ≥ ${RULES.R15.params.pct}% of plot`, true],
    R15a: [`Open space ≥ ${RULES.R15a.params.pct}% of plot`, true],
    R16: [`Open space ≥ ${RULES.R16.params.pct}% of plot`, true],
    R17: [`Height ≤ ${RULES.R17.params.slope} × distance to the far boundary of the nearest public road (frontage or not, centreline within ${ASSUMPTIONS.planeRoadMaxM} m)`, true],
    R18: [widerRoad ? `Wider road (${widerName}) governs ${mixed ? 'next to the roads the plot fronts' : 'everywhere'}` : 'Nearest road governs per point', multiRoad || widerRoad !== null],
    R19: [`High-rise if roof deck ≥ ${RULES.R19.params.highRiseM} m`, true],
    R20: [`Extra-large if GFA ≥ ${RULES.R20.params.extraLargeM2.toLocaleString('en-US')} m²`, true],
    R21: [`${RULES.R21.params.lowSetback} m up to ${RULES.R21.params.lowM} m, ${RULES.R21.params.midSetback} m above (low-rise)`, true],
    R22: [`Blank walls ${RULES.R22.params.lowSetback} m up to ${RULES.R22.params.lowM} m, ${RULES.R22.params.highSetback} m above`, (o.blankWallEdges ?? []).length > 0],
    R23: [`${RULES.R23.params.setbackM} m from public road boundaries and all plot boundaries (high-rise / extra-large)`, true],
    R24: [`One plot side ≥ ${RULES.R24.params.frontageM} m on a public road ≥ ${schemeGfa > RULES.R24.params.largeGfaM2 ? RULES.R24.params.roadMinLargeM : RULES.R24.params.roadMinM} m for scheme B’s total floor area, continuing to another public road of that width`, true],
    R25: [`${RULES.R25.params.laneM} m fire lane all round, with access from the public road`, !high.empty],
    R26: [`Gross GFA ÷ plot area ≤ ${RULES.R26.params.far} for high-rise / extra-large`, true],
    R27: [input.waterways === undefined ? 'Not checked: no waterway data' : waterRuleText(nearWater), input.waterways === undefined || nearWater.length > 0],
    R28: ['Not checked', true],
    R29: [parkingText('units-or-area'), true],
    R30: ['Not checked: bay, aisle, driveway and access-mouth geometry', true],
    R31: [`Units ≥ ${RULES.R31.params.unitMinM2} m²`, true],
    R32: [`Roof ${RULES.R32.params.roofSideM} × ${RULES.R32.params.roofSideM} m clear (roof square ${ruleEnabled(o,'R32') ? 'checked on the high-rise concept' : 'switched off'}); at least 2 fire stairs (not checked)`, true],
    R33: ['Unverified flag only', true],
    R34: ['Right-of-way width', true],
    R35: [parkingText('rooms-or-area'), true],
    R36: [def.parking.ruleId === 'R36' ? parkingRuleText(def) : parkingText('use-area-or-large'), true],
  };
  // a rule owned by some building type applies only to the types that own it
  const typeRules = typeSpecificRuleIds();
  const mine = new Set(ownRuleIds(def));
  return Object.values(RULES).map((r) => {
    const [value, base] = v[r.id] ?? ['', true];
    const applies = base && (!typeRules.has(r.id) || mine.has(r.id));
    const enabled = ruleEnabled(o,r.id);
    const note = r.id==='R10' || r.id==='R18' ? ' Removing this allowance may reduce floor area.' : r.id==='R34' ? ' Road-width data validation remains active.' : '';
    return { id: r.id, title: r.title, value: enabled ? value : `Not checked (switched off): ${value}.${note}`, clause: r.clause, confidence: r.confidence, enabled, applies };
  });
}

function roadSetbackText(W: number): string {
  const p = RULES.R14.params;
  const small = W < p.smallW ? `small buildings: ${p.smallFromCentreM} m from centreline` : 'small buildings: no additional R14 setback beyond road boundary';
  if (W < p.narrowW) return `${small}; >2 floors or >8 m: ${p.narrowFromCentreM} m from the centreline`;
  if (W <= p.wideW) return `${small}; >2 floors or >8 m: ${(W * p.midFraction).toFixed(1)} m from the road boundary`;
  return `${small}; >2 floors or >8 m: ${p.wideFromBoundaryM} m from the road boundary`;
}
