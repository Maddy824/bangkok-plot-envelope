// Shared contract between the rules engine (src/engine) and the UI (src/ui).
// All engine geometry is in a local metric frame (metres east/north of `origin`),
// heights in metres above ground. The UI renders it with deck.gl METER_OFFSETS
// around `origin`.

export type LngLat = [number, number]; // [lon, lat], WGS84
export type XY = [number, number]; // metres, local east/north
export type XYZ = [number, number, number];
export type Ring = XY[]; // open ring (first vertex not repeated), counter-clockwise for outer rings

/** A key of BUILDING_TYPES in src/engine/rules.ts; computeSite returns an 'unknown-building-type' error otherwise. */
export type BuildingType = string;

export type WidthSource = 'bma' | 'class-default' | 'user';

export interface RoadInput {
  id: string;
  name: string;
  centerline: LngLat[]; // polyline
  widthM: number; // right-of-way (เขตทาง), boundary to boundary
  widthSource: WidthSource;
  osmClass?: string;
  /** Registration comes from the original road attributes, never from a width edit. */
  registered?: boolean;
}

export type RoadNetwork = Record<string, { name: string; widthM: number; neighbours: string[] }>;

export interface SiteOptions {
  /** Rule ids (from src/engine/rules.ts) switched off by the user to see their effect. */
  disabledRules: string[];
  /** FAR bonus in percent of base FAR, 0..20 (CP56 ข้อ 57 cap). */
  farBonusPct: number;
  /** Plot edge indices whose walls are blank (no openings). Default: none. */
  blankWallEdges: number[];
  /** Distance (m) from the plot to the nearest mass-transit platform, if known. */
  stationDistanceM: number | null;
  /** v3: residential unit mix; parking follows it (R29: 1 space per unit >= 60 m2, else 1 per 120 m2 GFA).
   *  Omitted = ASSUMPTIONS default. Shares should sum to 100. */
  unitMix?: UnitMixEntry[];
}

/** v3 */
export interface UnitMixEntry {
  label: string; // e.g. '1-bed'
  sizeM2: number; // net saleable area per unit
  sharePct: number; // share of units, 0..100
}

export interface SiteInput {
  plot: LngLat[]; // open ring as drawn
  roads: RoadInput[]; // candidate roads near the plot
  /** Mapped junction evidence, including connections beyond the local road search radius. */
  roadNetwork?: RoadNetwork;
  /** Optional manual choice: cleaned CCW side index -> measured public road id (or null = user says No road). Mapped limits are retained. */
  frontageOverride?: Record<number, string | null>;
  buildingType: BuildingType;
  zoneCode: string | null; // e.g. 'ย.10-4'; null if outside known zones
  options: SiteOptions;
  /** v2: waterways within ~30 m of the plot (R27). */
  waterways?: WaterwayInput[];
  /** v2: zone polygons the plot overlaps, with area shares; >1 entry means it straddles zones. */
  zoneOverlaps?: ZoneOverlap[];
}

export type Severity = 'error' | 'warning' | 'info';

export interface Issue {
  code: string; // e.g. 'self-intersection', 'outside-zone', 'no-frontage'
  severity: Severity;
  message: string; // client-readable sentence
  edgeIndices?: number[];
}

/** Adjoining length along one cleaned side, measured in metres from its start. */
export interface FrontageSpan {
  roadId: string;
  widthM: number;
  fromM: number;
  toM: number;
  /** Minimum centreline distance on this measured stretch. */
  distanceM?: number;
}

export interface EdgeInfo {
  index: number; // edge i runs from vertex i to vertex i+1
  lengthM: number;
  roadId: string | null; // representative mapped road label, or null for an unfronted side
  /** Distance from this edge to the road centreline (m), if a frontage. */
  centerlineDistM: number | null;
  /** Mapped public-road stretches along this side (R8a/R8b/R24); not the full side. */
  frontageSpans?: FrontageSpan[];
  /** Maximum required distance along this edge per envelope tier (m); local R14 stretches can differ. */
  setbacksM?: { lowrise: number[]; highrise: number[] };
  /** Index of the drawn edge (SiteInput.plot) this cleaned edge starts on. */
  sourceIndex?: number;
}

export interface RuleEval {
  id: string; // matches src/engine/rules.ts and RULES.md (e.g. 'R3')
  title: string;
  value: string; // human-readable value as applied to this plot, e.g. '6.0 m from boundary'
  clause: string; // e.g. 'MR55 ข้อ 44'
  confidence: 'H' | 'M' | 'L';
  enabled: boolean; // false if switched off by the user
  applies: boolean; // false if not relevant here (e.g. waterway rule with no waterway)
}

export interface Face {
  points: XYZ[]; // planar polygon in local metres
  kind: 'roof' | 'slope' | 'wall';
  ruleId: string | null; // rule that creates this face (for highlight), if any
  /** true for the ground (z = 0) faces closing the solid */
  isBase?: boolean;
}

export interface Tier {
  zFrom: number;
  zTo: number; // Infinity allowed only internally; capped for display
  polygons: Ring[][]; // multipolygon: each entry is [outer, ...holes]
}

export interface Envelope {
  regime: 'lowrise' | 'highrise';
  maxHeightM: number; // display cap
  tiers: Tier[]; // footprint allowed by setbacks per height band
  faces: Face[]; // closed solid, exact, for rendering
  volumeM3: number;
  empty: boolean;
  emptyReason: string | null;
  /** v2: the rule that shapes most of this envelope's top or sides. */
  binding?: Binding;
}

export type FloorUse = 'lobby' | 'parking' | 'residential' | 'office' | 'amenity';

export interface Floor {
  index: number; // 0 = ground
  use: FloorUse;
  zBottom: number;
  zTop: number;
  polygons: Ring[][];
  areaM2: number;
}

export type CheckStatus = 'pass' | 'fail' | 'warn';

export interface Check {
  ruleId: string;
  label: string;
  required: string;
  actual: string;
  status: CheckStatus;
  /** A disabled rule is disclosed as a warning, not a performed check. */
  notChecked?: true;
}

export interface Design {
  id: 'A' | 'B' | 'C';
  /** The envelope used to generate these plates, independent of legal classification. */
  envelopeRegime?: 'lowrise' | 'highrise';
  name: string; // e.g. 'Mid-rise below 23 m'
  summary: string; // one sentence on what limits it
  floors: Floor[];
  gfaM2: number; // = sum of floors[].areaM2
  far: number; // FAR-counted floor area / plotAreaM2 (R13)
  farAreaM2: number; // counted area for R3; gfaM2 always includes parking
  footprintM2: number;
  openLandM2: number; // = plotAreaM2 - footprintM2
  heightM: number; // to highest point
  roofDeckM: number; // to roof-deck floor (high-rise test)
  isHighRise: boolean;
  units: number; // units, or rooms for a hotel (BUILDING_TYPES[type].unitNoun)
  /** v3: units per unit-mix entry (or rooms), summing to `units`. */
  unitBreakdown?: { label: string; sizeM2: number; count: number }[];
  parkingRequired: number;
  parkingProvided: number;
  checks: Check[];
  feasible: boolean; // true if no check fails
  /** v2 */
  heights?: HeightReport;
  binding?: Binding; // what stops this design adding floor area
  farShareOfCap?: number; // far / farCap, 0..1
  variant?: string; // which generated variant won, e.g. 'tower 22 m deep, along the soi'
  variantsTried?: number;
}

export interface Totals {
  plotAreaM2: number;
  farBase: number;
  farCap: number; // incl. bonus
  gfaCapM2: number;
  osrPct: number;
  openSpacePctOfPlot: number; // building-law minimum (30 / 10)
  coverageMaxAtCapM2: number; // max footprint if GFA reaches cap
  bindingNote: string; // which rule binds floor area
}

export interface SiteResult {
  ok: boolean; // false if an error-level issue prevents computing
  issues: Issue[];
  origin: LngLat; // local frame origin
  plotLocal: Ring; // plot in local metres, CCW
  edges: EdgeInfo[];
  rules: RuleEval[];
  totals: Totals | null;
  envelopes: { lowrise: Envelope; highrise: Envelope } | null;
  designs: Design[];
  /** v3: every assumption this result depends on, with what changes if it is wrong. */
  assumptions?: AssumptionItem[];
  /** Separate, explicitly hypothetical recomputation at the required road width. */
  towerScenario?: {
    roadId: string;
    roadName: string;
    widthM: number;
    gfaM2: number;
    heightM: number;
    units: number;
    feasible: boolean;
    checks: Check[];
  };
}

/** v3 */
export interface AssumptionItem {
  id: string; // stable, e.g. 'road-width-source'
  label: string; // short name
  value: string; // what we assumed here, for this plot
  basis: string; // why / source (rule id or data source)
  ifWrong: string; // what changes if it is wrong, concretely
  ruleIds: string[]; // rules affected
  severity: 'high' | 'medium' | 'low'; // how much the answer can move
}

// ---------------------------------------------------------------------------
// v2 contract additions (Fri 4 Dec, Part 3). Optional so each strand can land independently.

export type WaterwayKind = 'river' | 'canal' | 'drain' | 'ditch' | 'stream' | 'water';

/** A public waterway near the plot (MR55 ข้อ 42, RULES R27). Either a centreline with a width, or a water-area polygon. */
export interface WaterwayInput {
  id: string;
  name: string;
  kind: WaterwayKind;
  line?: LngLat[]; // centreline (OSM waterway=*)
  polygon?: LngLat[]; // water area outline (OSM natural=water / waterway=riverbank)
  widthM: number; // for lines: assumed full width; for polygons: 0 (use the outline)
  widthSource: 'osm' | 'default';
}

/** Share of the plot area falling in each zone polygon, from the UI's overlay of zones.geojson. */
export interface ZoneOverlap {
  code: string; // e.g. 'ย.10-4'
  sharePct: number; // 0..100
}

/** Which rule limits something, in words a developer reads. */
export interface Binding {
  ruleId: string; // e.g. 'R17', or 'ASSUMPTION' for a design assumption
  label: string; // e.g. 'Height plane from Soi Phrom Chit (2:1)'
  detail: string; // one sentence with the number
}

/** Each height rule measures to a different point; reported separately so labels can't mix them. */
export interface HeightReport {
  roofDeckM: number; // ground to roof-deck floor: tested against the 23.00 m high-rise line (R19)
  topM: number; // ground to the highest point (parapet / roof structures): tested against the height plane (R17)
  highRiseLineM: number; // 23.00
  isHighRise: boolean; // roofDeckM >= highRiseLineM || GFA >= 10,000 m²
  heightPlaneMarginM: number | null; // null when no plane or no plates; otherwise min over plate vertices of (plane height − topM); >= -ASSUMPTIONS.heightPlaneToleranceM passes
}

export interface LimitRow {
  ruleId: string;
  title: string;
  clause: string;
  /** Extra FAR-counted floor area (best design; historical field name) if this one rule were switched off; 0 if it doesn't bind. */
  gfaGainM2: number;
  /** Extra envelope volume (the regime the best design uses) if switched off. */
  volumeGainM3: number;
  note: string;
}

export interface LimitsResult {
  /** FAR-counted area of the baseline best design (historical field name). */
  baselineBestGfaM2: number;
  rows: LimitRow[]; // sorted by gfaGainM2 desc, then volumeGainM3 desc
  computeMs: number;
}

export interface WidthSample {
  widthM: number;
  bestGfaM2: number;
  bestFar: number;
  towerAllowed: boolean; // nonempty high-rise design with no fails and verified road/setback checks
  towerCounterfactual?: boolean; // passes enabled checks, but a road/setback check is switched off
  lowriseGfaM2: number; // design A
  highriseGfaM2: number; // confirmed tower, else fitting high-rise study (or fitting B below threshold)
}

export interface WidthSensitivity {
  roadId: string;
  currentWidthM: number;
  widthSource: WidthSource;
  rangeM: [number, number]; // plausible range for this road (narrow for BMA-register widths)
  samples: WidthSample[];
  /** Thresholds where the answer changes, e.g. { what: 'Tower allowed (R24: road ≥ 10 m)', atWidthM: 10 }. */
  flips: { what: string; atWidthM: number }[];
  computeMs: number;
}

export interface SiteInputV2Extras {
  waterways?: WaterwayInput[];
  zoneOverlaps?: ZoneOverlap[];
}
