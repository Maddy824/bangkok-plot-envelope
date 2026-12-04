import type { BuildingType, LngLat, RoadInput, RoadNetwork, SiteInput, UnitMixEntry } from '../engine';
import { nearCount, type NearCount } from './neighbourStats';
import type { SiteData } from './load';
import {
  buildingsOnPlot,
  findRoads,
  roadNetworkFor,
  findZone,
  nearWaterways,
  nearestStation,
  zoneShares,
  type CandidateRoad,
  type NearWaterways,
  type StationHit,
  type ZoneHit,
  type ZoneShare,
} from './site';

export interface RoadRow extends CandidateRoad {
  widthM: number;
  widthSource: RoadInput['widthSource'];
}

export interface Derived {
  zone: ZoneHit | null;
  /** Share of the plot in each zone polygon, largest first; more than one entry means it straddles zones. */
  zoneShares: ZoneShare[];
  roads: CandidateRoad[];
  roadNetwork?: RoadNetwork;
  station: StationHit | null;
  hiddenBuildings: number[];
  nearCount: NearCount | null;
  water: NearWaterways;
  waterKnown?: boolean;
}

export interface StudyInputs {
  plot: LngLat[] | null;
  buildingType: BuildingType;
  disabledRules: string[];
  farBonusPct: number;
  unitMix: UnitMixEntry[] | null;
  widthOverrides: Record<string, number>;
  frontageOverride?: SiteInput['frontageOverride'];
}

export const EMPTY_SITE: Derived = { zone: null, zoneShares: [], roads: [], station: null, hiddenBuildings: [], nearCount: null, water: { inputs: [], covered: [], listed: [] } };


export function deriveSite(plot: LngLat[] | null, data: SiteData | null): Derived {
  if (!plot || plot.length < 3 || !data) return EMPTY_SITE;
  const shares = zoneShares(plot, data.zones);
  const centroidZone = findZone(plot, data.zones);
  // The zone holding most of the plot names it; the centroid is the fallback if clipping found nothing.
  const zone = shares.length ? { code: shares[0].code, zone: shares[0].zone, colour: shares[0].colour } : centroidZone;
  const roads = findRoads(plot, data.roads);
  return {
    zone,
    zoneShares: shares,
    roads,
    roadNetwork: roadNetworkFor(data.roads, roads),
    station: nearestStation(plot, data.stations),
    hiddenBuildings: buildingsOnPlot(plot, data.buildings),
    nearCount: nearCount(plot, data.buildings),
    water: nearWaterways(plot, data.waterways),
    waterKnown: !!data.waterways,
  };
}

export function roadRows(site: Derived, overrides: Record<string, number>): RoadRow[] {
  return site.roads.map((r) => {
    const o = overrides[r.id];
    return o != null
      ? { ...r, widthM: o, widthSource: 'user' as const }
      : { ...r, widthM: r.width, widthSource: r.wsrc };
  });
}

export function buildInput(s: StudyInputs, rows: RoadRow[], site: Derived): SiteInput | null {
  if (!s.plot || s.plot.length < 3) return null;
  return {
    plot: s.plot,
    ...(s.frontageOverride && Object.keys(s.frontageOverride).length ? { frontageOverride: s.frontageOverride } : {}),
    roads: rows.map((r) => ({
      id: r.id,
      name: r.name_en || r.name,
      centerline: r.centerline,
      widthM: r.widthM,
      widthSource: r.widthSource,
      osmClass: r.cls,
      registered: r.wsrc === 'bma',
    })),
    roadNetwork: site.roadNetwork,
    buildingType: s.buildingType,
    zoneCode: site.zone?.code ?? null,
    options: {
      disabledRules: s.disabledRules,
      farBonusPct: s.farBonusPct,
      blankWallEdges: [],
      stationDistanceM: site.station ? site.station.distM : null,
      ...(s.unitMix ? { unitMix: s.unitMix } : {}),
    },
    waterways: site.waterKnown ? site.water.inputs : undefined,
    zoneOverlaps: site.zoneShares.map((z) => ({ code: z.code, sharePct: z.sharePct })),
  };
}

