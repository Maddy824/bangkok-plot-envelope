// THE single data file for law used by the engine. Every legal number the engine
// uses lives here, keyed by the rule id in RULES.md. Design assumptions (not law)
// live in ASSUMPTIONS below, kept separate on purpose.

export type Confidence = 'H' | 'M' | 'L';

export interface Source {
  id: string;
  title: string;
  url: string | null;
}

export const SOURCES: Record<string, Source> = {
  CP56: {
    id: 'CP56',
    title: 'Bangkok Comprehensive Plan, Ministerial Regulation 2013 (กฎกระทรวงให้ใช้บังคับผังเมืองรวมกรุงเทพมหานคร พ.ศ. 2556)',
    url: 'https://download.asa.or.th/03media/04law/cpa/mr56-bma.pdf',
  },
  TPA62: { id: 'TPA62', title: 'Town Planning Act 2019 (พ.ร.บ.การผังเมือง พ.ศ. 2562)', url: null },
  BCA: {
    id: 'BCA',
    title: 'Building Control Act 1979 (พ.ร.บ.ควบคุมอาคาร พ.ศ. 2522), consolidated',
    url: 'https://download.asa.or.th/03media/04law/cba/cba22-upd60.pdf',
  },
  MR55: {
    id: 'MR55',
    title: 'Ministerial Regulation No. 55 (2000), consolidated with MR 58, 61, 66, 68',
    url: 'https://download.asa.or.th/03media/04law/cba/mr/mr43-55-upd68.pdf',
  },
  MR33: {
    id: 'MR33',
    title: 'Ministerial Regulation No. 33 (1992), high-rise and extra-large buildings, consolidated',
    url: 'https://download.asa.or.th/03media/04law/cba/mr/mr35-33-upd69.pdf',
  },
  MR7: {
    id: 'MR7',
    title: 'Ministerial Regulation No. 7 (1974), parking, consolidated with MR 64',
    url: 'https://download.asa.or.th/03media/04law/cba/mr/mr17-07-upd64.pdf',
  },
  BMA44: {
    id: 'BMA44',
    title: 'Bangkok Building Control Ordinance 2001 (ข้อบัญญัติกรุงเทพมหานคร เรื่อง ควบคุมอาคาร พ.ศ. 2544)',
    url: 'https://download.asa.or.th/03media/04law/cba/bb/bb44-03.pdf',
  },
  ONEP: { id: 'ONEP', title: 'ONEP list of EIA notifications in force', url: 'https://www.onep.go.th/data/announced-eia-ehia.csv' },
};

export interface RuleDef<P extends Record<string, number> = Record<string, number>> {
  id: string;
  title: string;
  clause: string;
  source: keyof typeof SOURCES;
  confidence: Confidence;
  params: P;
}

function rule<P extends Record<string, number>>(r: RuleDef<P>): RuleDef<P> {
  return r;
}

export const RULES = {
  R2: rule({ id: 'R2', title: 'FAR definition (total floor area ÷ land area)', clause: 'CP56 ข้อ 4', source: 'CP56', confidence: 'H', params: {} }),
  R3: rule({ id: 'R3', title: 'Maximum FAR, zone ย.10', clause: 'CP56 ข้อ 17 (๑)', source: 'CP56', confidence: 'H', params: { far: 8 } }),
  R4: rule({ id: 'R4', title: 'OSR = open land ÷ total floor area', clause: 'CP56 ข้อ 4', source: 'CP56', confidence: 'H', params: {} }),
  R5: rule({ id: 'R5', title: 'Minimum OSR, zone ย.10', clause: 'CP56 ข้อ 17 (๒)', source: 'CP56', confidence: 'H', params: { osrPct: 4 } }),
  R6: rule({ id: 'R6', title: 'Permeable planting share of OSR open space', clause: 'CP56 ข้อ 17 (๒)', source: 'CP56', confidence: 'H', params: { plantedPct: 50 } }),
  R8: rule({ id: 'R8', title: 'Condominium allowed in ย.10', clause: 'CP56 ข้อ 17', source: 'CP56', confidence: 'H', params: {} }),
  R8a: rule({
    id: 'R8a',
    title: 'Office in ย.10: > 10,000 m² operating area needs a ≥ 12 m road or a station within 500 m',
    clause: 'CP56 ข้อ 17 (๑๐)',
    source: 'CP56',
    confidence: 'M',
    params: { officeAreaM2: 10000, roadMinM: 12, stationM: 500 },
  }),
  R8b: rule({
    id: 'R8b',
    title: 'Hotel in ย.10: > 80 rooms needs a ≥ 12 m road or a station within 500 m',
    clause: 'CP56 ข้อ 17 (๘)',
    source: 'CP56',
    confidence: 'H',
    params: { rooms: 80, roadMinM: 12, stationM: 500 },
  }),
  R10: rule({ id: 'R10', title: 'FAR bonus (combined cap)', clause: 'CP56 ข้อ 50–57', source: 'CP56', confidence: 'M', params: { capPct: 20 } }),
  R13: rule({ id: 'R13', title: 'Parking floor area counts toward zoning FAR', clause: 'CP56 ข้อ 54 วรรคสอง (inference)', source: 'CP56', confidence: 'M', params: {} }),
  R14: rule({
    id: 'R14',
    title: 'Road setback (building line)',
    clause: 'MR55 ข้อ 41; BMA44 ข้อ 50',
    source: 'MR55',
    confidence: 'H',
    // W < narrowW: narrowFromCentreM from the centreline; narrowW ≤ W ≤ wideW: W × midFraction
    // from the road boundary; W > wideW: wideFromBoundaryM from the road boundary.
    params: { smallW: 6, smallFromCentreM: 3, smallFloors: 2, smallHeightM: 8, narrowW: 10, narrowFromCentreM: 6, wideW: 20, midFraction: 0.1, wideFromBoundaryM: 2, inRoadToleranceM: 0.5 },
  }),
  R15: rule({ id: 'R15', title: 'Open space, residential (% of plot)', clause: 'BMA44 ข้อ 52(1)', source: 'BMA44', confidence: 'H', params: { pct: 30 } }),
  R15a: rule({ id: 'R15a', title: 'Open space, hotel: lived in day and night, so residential (% of plot)', clause: 'BMA44 ข้อ 4(112), 52(1)–(2)', source: 'BMA44', confidence: 'M', params: { pct: 30 } }),
  R16: rule({ id: 'R16', title: 'Open space, non-residential (% of plot)', clause: 'BMA44 ข้อ 52(2)', source: 'BMA44', confidence: 'H', params: { pct: 10 } }),
  R17: rule({ id: 'R17', title: 'Height plane: 2 × distance to far road boundary', clause: 'MR55 ข้อ 44; BMA44 ข้อ 49', source: 'MR55', confidence: 'H', params: { slope: 2 } }),
  R18: rule({ id: 'R18', title: 'Several roads: wider road governs (corner / opposite)', clause: 'MR55 ข้อ 45–46', source: 'MR55', confidence: 'M', params: { maxLengthM: 60, maxApartM: 60, cornerAngleDeg: 45 } }),
  R19: rule({ id: 'R19', title: 'High-rise building: roof deck ≥ 23 m', clause: 'MR33 ข้อ 1', source: 'MR33', confidence: 'H', params: { highRiseM: 23 } }),
  R20: rule({ id: 'R20', title: 'Extra-large building: total floor area ≥ 10,000 m²', clause: 'MR33 ข้อ 1', source: 'MR33', confidence: 'H', params: { extraLargeM2: 10000 } }),
  R21: rule({ id: 'R21', title: 'Boundary distance, walls with openings (low-rise)', clause: 'MR55 ข้อ 50; BMA44 ข้อ 54', source: 'MR55', confidence: 'H', params: { lowM: 9, lowSetback: 2, midSetback: 3, lowFloors: 2 } }),
  R22: rule({ id: 'R22', title: 'Boundary distance, blank walls', clause: 'BMA44 ข้อ 55', source: 'BMA44', confidence: 'H', params: { lowM: 15, lowSetback: 1, highSetback: 2 } }),
  R23: rule({ id: 'R23', title: 'High-rise / extra-large: 6 m from every boundary', clause: 'MR33 ข้อ 4', source: 'MR33', confidence: 'H', params: { setbackM: 6 } }),
  R24: rule({ id: 'R24', title: 'High-rise / extra-large frontage and road width', clause: 'MR33 ข้อ 2', source: 'MR33', confidence: 'H', params: { frontageM: 12, roadMinM: 10, roadMinLargeM: 18, largeGfaM2: 30000 } }),
  R25: rule({ id: 'R25', title: 'Fire lane all round a high-rise / extra-large building', clause: 'MR33 ข้อ 3', source: 'MR33', confidence: 'H', params: { laneM: 6 } }),
  R26: rule({ id: 'R26', title: 'Building-law FAR cap with a high-rise', clause: 'MR33 ข้อ 5', source: 'MR33', confidence: 'H', params: { far: 10 } }),
  R27: rule({ id: 'R27', title: 'Waterway setback', clause: 'MR55 ข้อ 42', source: 'MR55', confidence: 'H', params: { narrowM: 3, wideM: 6, lakeM: 12, wideWaterwayM: 10 } }),
  R28: rule({ id: 'R28', title: 'Special-area ordinances (not checked)', clause: 'BCA ม. 10(2)', source: 'BCA', confidence: 'M', params: {} }),
  R29: rule({ id: 'R29', title: 'Parking for a condominium', clause: 'MR7 ข้อ 2(3), 3(1); BMA44 ข้อ 83–85', source: 'MR7', confidence: 'H', params: { unitMinM2: 60, m2PerSpace: 120, appliesAboveM2: 2000 } }),
  R30: rule({ id: 'R30', title: 'Parking geometry (not checked)', clause: 'BMA44 ข้อ 86–90', source: 'BMA44', confidence: 'H', params: {} }),
  R31: rule({ id: 'R31', title: 'Minimum unit size (mix only)', clause: 'MR55 ข้อ 19–20', source: 'MR55', confidence: 'H', params: { unitMinM2: 20 } }),
  R32: rule({ id: 'R32', title: 'High-rise roof clear area and fire stairs', clause: 'MR33 ข้อ 29, ข้อ 22', source: 'MR33', confidence: 'H', params: { roofSideM: 10 } }),
  R33: rule({ id: 'R33', title: 'EIA for condominiums and hotels (unverified threshold)', clause: 'ONEP notification 2566', source: 'ONEP', confidence: 'L', params: { units: 80, gfaM2: 4000 } }),
  R34: rule({ id: 'R34', title: 'Road width = right-of-way', clause: 'BMA44 ข้อ 4(4)', source: 'BMA44', confidence: 'M', params: { minM: 2, maxM: 80 } }),
  R35: rule({
    id: 'R35',
    title: 'Parking for a hotel',
    clause: 'BMA44 ข้อ 83(2), 84(2), 84(16), 85; MR7 ข้อ 3(1)(ข), (ซ)',
    source: 'BMA44',
    confidence: 'M',
    // ≤ firstRooms rooms: firstSpaces; to midRooms: + 1 per perRoomsLow; above: + 1 per perRoomsHigh.
    // Large building (GFA > largeAboveM2): at least 1 per m2PerSpace of floor area, whichever is more.
    params: { firstRooms: 30, firstSpaces: 10, midRooms: 100, perRoomsLow: 5, perRoomsHigh: 10, m2PerSpace: 120, largeAboveM2: 2000, hallM2PerSpace: 10 },
  }),
  R36: rule({
    id: 'R36',
    title: 'Parking for an office',
    clause: 'BMA44 ข้อ 83(6), 84(6), 84(16), 85; MR7 ข้อ 2(6), 3(1)(ฉ), (ซ)',
    source: 'BMA44',
    confidence: 'M',
    // Office floor area ≥ appliesFromM2: 1 space per m2PerSpace of it, fractions up. Large building (GFA > largeAboveM2):
    // at least 1 per largeM2PerSpace of GFA, whichever is more.
    params: { m2PerSpace: 60, appliesFromM2: 300, largeM2PerSpace: 120, largeAboveM2: 2000 },
  }),
} as const;

export type RuleId = keyof typeof RULES;

/** Design assumptions (PLAN Q11 / DECISIONS). Not law; labelled as assumptions in the UI. */
export const ASSUMPTIONS = {
  residentialFloorM: 3.0,
  groundFloorM: 4.5,
  parkingFloorM: 3.0,
  officeFloorM: 3.8,
  slabDepthM: [18, 22] as const,
  towerDepthM: [20, 24] as const,
  towerMaxLengthM: 60,
  minTowerPlateM2: 300,
  /** Degenerate whole-floor guard, not a room or corridor width requirement. */
  minPlateMeanWidthM: 3,
  netToGross: 0.75,
  avgUnitM2: 35, // superseded by unitMix (kept for reference)
  /** Default residential unit mix (assumption, typical Bangkok mid-market condo). Parking follows it (R29). */
  unitMix: [
    { label: 'studio', sizeM2: 28, sharePct: 30 },
    { label: '1-bed', sizeM2: 35, sharePct: 55 },
    { label: '2-bed', sizeM2: 65, sharePct: 15 },
  ] as const,
  hotelFloorM: 3.2,
  hotelRoomM2: 32, // net per key incl. bathroom
  hotelNetToGross: 0.7, // double-loaded corridors
  parkingM2PerSpace: 30, // gross incl. aisles
  parapetM: 1.5, // parapet / roof structures above the roof deck
  lobbyM2: 150,
  rasterM: 0.5,
  displayCapM: 250,
  maxPodiumFloors: 12,
  // frontage detection
  frontageExtraM: 3,
  frontageAngleDeg: 20,
  /** Warn when a parallel road's centreline is this close to an edge that is not a frontage at its current width. */
  frontageHintM: 15,
  /** R17 uses non-frontage public roads whose centreline is within this distance of the plot (the UI's road search radius). */
  planeRoadMaxM: 40,
  /** Allow 1 mm vertical numerical slack in R17/R18 comparisons, not a legal allowance. */
  heightPlaneToleranceM: 0.001,
  // validation
  minPlotM2: 100,
  maxPlotM2: 50000,
  maxVertices: 200, // a cadastral plot rarely has more than 30; caps the O(n²) validation
  minEdgeM: 0.5,
  minPieceM2: 1,
} as const;

// ---------------------------------------------------------------------------
// Building types. Everything that differs by type lives here; the engine reads it through
// src/engine/buildingType.ts and has no per-type branches. Adding a type = adding an entry
// (plus RULES.md rows for any new rule ids). See docs/EXTENDING.md.

/** CP56 zone-use gate: "> limit of <measure> is prohibited unless road ≥ roadMinM or station ≤ stationM". */
export interface ZoneUseGate {
  ruleId: string; // RULES id; its clause and confidence are shown
  label: string; // check label
  /** 'none' = allowed outright; 'operatingArea' ≈ GFA × netToGross; 'units' = units or rooms counted below. */
  measure: 'none' | 'operatingArea' | 'units';
  limit?: number;
  roadMinM?: number;
  stationM?: number;
  /** For measure 'none': the required text. */
  allowedText?: string;
}

/** How saleable units / keys are counted from the net area of the type's floors. */
export type UnitCounting =
  | { kind: 'unit-mix' } // net area ÷ weighted average of SiteOptions.unitMix (default ASSUMPTIONS.unitMix)
  | { kind: 'fixed-size'; sizeM2: number } // e.g. hotel keys
  | { kind: 'none' };

/** Which parking formula, and its rule id (params in RULES). */
export type ParkingKind =
  | 'units-or-area' // R29: max(units ≥ unitMinM2, ⌈GFA ÷ m2PerSpace⌉) above appliesAboveM2
  | 'rooms-or-area' // R35: banded per-room count, or ⌈GFA ÷ m2PerSpace⌉ for a large building, whichever is more
  | 'use-area-or-large' // R36: ⌈area of the type's floors ÷ m2PerSpace⌉, or ⌈GFA ÷ largeM2PerSpace⌉ for a large building, whichever is more
  | 'not-researched'; // shown as a warning, nothing required

export interface TypeAssumption {
  id: string;
  label: string;
  value: string;
  basis: string;
  ifWrong: string;
  ruleIds: string[];
  severity: 'high' | 'medium' | 'low';
}

export interface BuildingTypeDef {
  id: string;
  label: { en: string; th: string };
  zoneUse: ZoneUseGate;
  /** Building-law open space rule (R15 30% residential / R16 10% / R15a hotel); its params.pct is used. */
  openSpaceRuleId: 'R15' | 'R15a' | 'R16';
  /** Typical floor-to-floor height (m) of the type's floors. */
  floorM: number;
  /** FloorUse of the typical floors (src/engine/types.ts). */
  floorUse: 'residential' | 'office';
  /** Net (saleable / lettable) ÷ gross floor area. */
  netToGross: number;
  units: UnitCounting;
  /** Word for what `units` counts, in checks and assumptions. */
  unitNoun: string;
  /** note: the warning text for 'not-researched'; the floor-area noun for 'use-area-or-large' (e.g. 'office'). */
  parking: { kind: ParkingKind; ruleId: 'R29' | 'R35' | 'R36'; note?: string };
  /** CP56 FAR-bonus clauses this type may use (ข้อ 52 residential use; 53/54 อาคารสาธารณะ only; 55/56 any building). */
  farBonusClauses: string[];
  /** Further rules that apply only to this type (e.g. R31 minimum unit size, R33 EIA flag). */
  ruleIds: string[];
  /** Type-specific assumptions, listed in SiteResult.assumptions. */
  assumptions: TypeAssumption[];
}

export const BUILDING_TYPES = {
  condo: {
    id: 'condo',
    label: { en: 'Condominium', th: 'อาคารชุด' },
    zoneUse: { ruleId: 'R8', label: 'Condominium allowed in ย.10', measure: 'none', allowedText: 'Allowed, no size, road or station condition' },
    openSpaceRuleId: 'R15',
    floorM: ASSUMPTIONS.residentialFloorM,
    floorUse: 'residential',
    netToGross: ASSUMPTIONS.netToGross,
    units: { kind: 'unit-mix' },
    unitNoun: 'units',
    parking: { kind: 'units-or-area', ruleId: 'R29' },
    farBonusClauses: ['52', '55', '56'],
    ruleIds: ['R31', 'R33'],
    assumptions: [],
  },
  office: {
    id: 'office',
    label: { en: 'Office', th: 'อาคารสำนักงาน' },
    zoneUse: { ruleId: 'R8a', label: 'Office use in ย.10', measure: 'operatingArea', limit: RULES.R8a.params.officeAreaM2, roadMinM: RULES.R8a.params.roadMinM, stationM: RULES.R8a.params.stationM },
    openSpaceRuleId: 'R16',
    floorM: ASSUMPTIONS.officeFloorM,
    floorUse: 'office',
    netToGross: ASSUMPTIONS.netToGross,
    units: { kind: 'none' },
    unitNoun: 'units',
    parking: { kind: 'use-area-or-large', ruleId: 'R36', note: 'office' },
    farBonusClauses: ['55', '56'],
    ruleIds: [],
    assumptions: [
      {
        id: 'office-operating-area',
        label: 'Office operating area',
        value: 'Operating area (พื้นที่ประกอบการ) taken as 75% of total floor area',
        basis: 'R8a: CP56 ข้อ 17 (๑๐) does not define how operating area maps to floor area',
        ifWrong: 'If operating area meant the whole floor area, the 10,000 m² limit of R8a would be reached at 10,000 m² of GFA instead of about 13,300 m².',
        ruleIds: ['R8a'],
        severity: 'medium',
      },
      {
        id: 'office-parking-area',
        label: 'Office parking floor area',
        value: `Parking counted on the gross area of the office floors (lobby and parking floors excluded): 1 space per ${RULES.R36.params.m2PerSpace} m²`,
        basis: 'R36: BMA44 ข้อ 84(6) says "พื้นที่อาคาร" (building area); ข้อ 83 measures an office by its rooms, excluding toilets, lifts and vaults. Our reading, between the two',
        ifWrong: `If parking floors counted too, each space (${ASSUMPTIONS.parkingM2PerSpace} m² of parking floor) would itself need half a space: up to about twice the office-area-based spaces and parking floor area, if that formula governs. If toilets, lifts and cores were left out, about 10–20% fewer.`,
        ruleIds: ['R36', 'R13'],
        severity: 'medium',
      },
    ],
  },
  hotel: {
    id: 'hotel',
    label: { en: 'Hotel', th: 'โรงแรม' },
    zoneUse: { ruleId: 'R8b', label: 'Hotel use in ย.10', measure: 'units', limit: RULES.R8b.params.rooms, roadMinM: RULES.R8b.params.roadMinM, stationM: RULES.R8b.params.stationM },
    openSpaceRuleId: 'R15a',
    floorM: ASSUMPTIONS.hotelFloorM,
    floorUse: 'residential', // guest-room floors
    netToGross: ASSUMPTIONS.hotelNetToGross,
    units: { kind: 'fixed-size', sizeM2: ASSUMPTIONS.hotelRoomM2 },
    unitNoun: 'rooms',
    parking: { kind: 'rooms-or-area', ruleId: 'R35' },
    // โรงแรม is listed as อาคารสาธารณะ in MR55 ข้อ 1 and BMA44 ข้อ 4, so CP56 ข้อ 53–54 apply; ข้อ 52 is for residential use.
    farBonusClauses: ['53', '54', '55', '56'],
    ruleIds: ['R33'],
    assumptions: [
      {
        id: 'hotel-rooms',
        label: 'Hotel room count',
        value: `Rooms = ${ASSUMPTIONS.hotelNetToGross * 100}% of guest-floor area ÷ ${ASSUMPTIONS.hotelRoomM2} m² per room`,
        basis: 'Design assumption; the room count drives the R8b 80-room gate and R35 parking',
        ifWrong: `Smaller rooms mean more rooms: the R8b gate (> ${RULES.R8b.params.rooms} rooms needs a ≥ ${RULES.R8b.params.roadMinM} m road or a station ≤ ${RULES.R8b.params.stationM} m) is reached on a smaller building.`,
        ruleIds: ['R8b', 'R35'],
        severity: 'medium',
      },
      {
        id: 'hotel-no-hall',
        label: 'Rooms-only hotel',
        value: 'No meeting hall (ห้องโถง) or shops counted',
        basis: 'Design assumption; BMA44 ข้อ 84(17) and MR7 ข้อ 3(1)(ข) add parking for halls and commercial space',
        ifWrong: `Each ${RULES.R35.params.hallM2PerSpace} m² of meeting hall adds 1 parking space (BMA44 ข้อ 84(17)); a 300 m² ballroom adds 30 spaces, about 900 m² of parking floor that counts in GFA (R13).`,
        ruleIds: ['R35', 'R13'],
        severity: 'medium',
      },
    ],
  },
} satisfies Record<string, BuildingTypeDef>;

export type KnownBuildingType = keyof typeof BUILDING_TYPES;

export function ruleEnabled(opts: { disabledRules: string[] }, id: string): boolean {
  return !opts.disabledRules.includes(id);
}

/** These are tests on a proposed design rather than cuts to the gold solid. */
export const NUMERIC_RULE_LIMITS: Record<string,string> = {
  R2: 'Defines counted floor area per unit of land.',
  R3: 'Caps FAR-counted floor area.',
  R4: 'Defines required open land relative to gross floor area.',
  R5: 'Caps footprint / gross floor area through required open land.',
  R6: 'Requires permeable planting; all open land is assumed plantable.',
  R8: 'Determines permitted building use.',
  R8a: 'Limits eligible office operating area.',
  R8b: 'Limits eligible hotel room count.',
  R10: 'Changes the FAR-counted area allowance.',
  R13: 'Changes the area counted against FAR, not gross GFA.',
  R15: 'Caps coverage through the minimum open land.',
  R15a: 'Caps coverage through the minimum open land.',
  R16: 'Caps coverage through the minimum open land.',
  R20: 'Sets the extra-large threshold; switching it off relaxes the A search, not the legal threshold.',
  R24: 'Determines eligibility for the high-rise / extra-large regime.',
  R25: 'Tests the required fire-lane clearance and access.',
  R26: 'Caps gross floor area, including parking.',
  R29: 'Limits the number of units / floor area through required parking spaces.',
  R31: 'Limits minimum unit size.',
  R32: 'Tests the roof rescue square; stairs are not checked.',
  R35: 'Limits the number of rooms / floor area through required parking spaces.',
  R36: 'Limits office floor area through required parking spaces.',
};
