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
    title: 'Office in ย.10: > 10,000 m² needs a ≥ 12 m road or a station within 500 m',
    clause: 'CP56 ข้อ 17 (๑๐)',
    source: 'CP56',
    confidence: 'M',
    params: { officeAreaM2: 10000, roadMinM: 12, stationM: 500 },
  }),
  R10: rule({ id: 'R10', title: 'FAR bonus (combined cap)', clause: 'CP56 ข้อ 50–57', source: 'CP56', confidence: 'M', params: { capPct: 20 } }),
  R13: rule({ id: 'R13', title: 'Parking floor area counts in GFA', clause: 'CP56 ข้อ 54 วรรคสอง (inference)', source: 'CP56', confidence: 'M', params: {} }),
  R14: rule({
    id: 'R14',
    title: 'Road setback (building line)',
    clause: 'MR55 ข้อ 41; BMA44 ข้อ 50',
    source: 'MR55',
    confidence: 'H',
    // W < narrowW: narrowFromCentreM from the centreline; narrowW ≤ W ≤ wideW: W × midFraction
    // from the road boundary; W > wideW: wideFromBoundaryM from the road boundary.
    params: { narrowW: 10, narrowFromCentreM: 6, wideW: 20, midFraction: 0.1, wideFromBoundaryM: 2, inRoadToleranceM: 0.5 },
  }),
  R15: rule({ id: 'R15', title: 'Open space, residential (% of plot)', clause: 'BMA44 ข้อ 52(1)', source: 'BMA44', confidence: 'H', params: { pct: 30 } }),
  R16: rule({ id: 'R16', title: 'Open space, non-residential (% of plot)', clause: 'BMA44 ข้อ 52(2)', source: 'BMA44', confidence: 'H', params: { pct: 10 } }),
  R17: rule({ id: 'R17', title: 'Height plane: 2 × distance to far road boundary', clause: 'MR55 ข้อ 44; BMA44 ข้อ 49', source: 'MR55', confidence: 'H', params: { slope: 2 } }),
  R18: rule({ id: 'R18', title: 'Several roads: wider road governs (corner / opposite)', clause: 'MR55 ข้อ 45–46', source: 'MR55', confidence: 'M', params: { maxLengthM: 60, maxApartM: 60, cornerAngleDeg: 45 } }),
  R19: rule({ id: 'R19', title: 'High-rise building: roof deck ≥ 23 m', clause: 'MR33 ข้อ 1', source: 'MR33', confidence: 'H', params: { highRiseM: 23 } }),
  R20: rule({ id: 'R20', title: 'Extra-large building: total floor area ≥ 10,000 m²', clause: 'MR33 ข้อ 1', source: 'MR33', confidence: 'H', params: { extraLargeM2: 10000 } }),
  R21: rule({ id: 'R21', title: 'Boundary distance, walls with openings (low-rise)', clause: 'MR55 ข้อ 50; BMA44 ข้อ 54', source: 'MR55', confidence: 'H', params: { lowM: 9, lowSetback: 2, midSetback: 3, lowFloors: 2 } }),
  R22: rule({ id: 'R22', title: 'Boundary distance, blank walls', clause: 'BMA44 ข้อ 55', source: 'BMA44', confidence: 'H', params: { lowM: 15, lowSetback: 1, highSetback: 2 } }),
  R23: rule({ id: 'R23', title: 'High-rise / extra-large: 6 m from every boundary', clause: 'MR33 ข้อ 4', source: 'MR33', confidence: 'H', params: { setbackM: 6 } }),
  R24: rule({ id: 'R24', title: 'High-rise frontage and road width', clause: 'MR33 ข้อ 2', source: 'MR33', confidence: 'H', params: { frontageM: 12, roadMinM: 10, roadMinLargeM: 18, largeGfaM2: 30000 } }),
  R25: rule({ id: 'R25', title: 'Fire lane all round a high-rise', clause: 'MR33 ข้อ 3', source: 'MR33', confidence: 'H', params: { laneM: 6 } }),
  R26: rule({ id: 'R26', title: 'Building-law FAR cap with a high-rise', clause: 'MR33 ข้อ 5', source: 'MR33', confidence: 'H', params: { far: 10 } }),
  R27: rule({ id: 'R27', title: 'Waterway setback', clause: 'MR55 ข้อ 42', source: 'MR55', confidence: 'H', params: { narrowM: 3, wideM: 6, lakeM: 12, wideWaterwayM: 10 } }),
  R28: rule({ id: 'R28', title: 'Special-area ordinances (not checked)', clause: 'BCA ม. 10(2)', source: 'BCA', confidence: 'M', params: {} }),
  R29: rule({ id: 'R29', title: 'Parking for a condominium', clause: 'MR7 ข้อ 2(3), 3(1); BMA44 ข้อ 83–85', source: 'MR7', confidence: 'H', params: { unitMinM2: 60, m2PerSpace: 120, appliesAboveM2: 2000 } }),
  R31: rule({ id: 'R31', title: 'Minimum unit size', clause: 'MR55 ข้อ 19–20', source: 'MR55', confidence: 'H', params: { unitMinM2: 20 } }),
  R32: rule({ id: 'R32', title: 'High-rise roof clear area for air rescue', clause: 'MR33 ข้อ 29', source: 'MR33', confidence: 'H', params: { roofSideM: 10 } }),
  R33: rule({ id: 'R33', title: 'EIA for condominiums (unverified threshold)', clause: 'ONEP notification 2566', source: 'ONEP', confidence: 'L', params: { units: 80, gfaM2: 4000 } }),
  R34: rule({ id: 'R34', title: 'Road width = right-of-way', clause: 'BMA44 ข้อ 4(4)', source: 'BMA44', confidence: 'M', params: { minM: 2, maxM: 80 } }),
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
  netToGross: 0.75,
  avgUnitM2: 35, // all units < 60 m², so R29's per-unit count is 0
  parkingM2PerSpace: 30, // gross incl. aisles
  parapetM: 1.5, // parapet / roof structures above the roof deck
  lobbyM2: 150,
  rasterM: 0.5,
  displayCapM: 250,
  maxPodiumFloors: 12,
  // frontage detection
  frontageExtraM: 3,
  frontageAngleDeg: 20,
  // validation
  minPlotM2: 100,
  maxPlotM2: 50000,
  maxVertices: 200, // a cadastral plot rarely has more than 30; caps the O(n²) validation
  minEdgeM: 0.5,
  minPieceM2: 1,
} as const;

export function ruleEnabled(opts: { disabledRules: string[] }, id: string): boolean {
  return !opts.disabledRules.includes(id);
}
