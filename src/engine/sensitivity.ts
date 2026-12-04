// STUB (v2): how results change across the plausible width range of one road.
import type { SiteInput, WidthSensitivity } from './types';
export function computeWidthSensitivity(input: SiteInput, roadId: string): WidthSensitivity {
  const r = input.roads.find((x) => x.id === roadId);
  return { roadId, currentWidthM: r?.widthM ?? 0, widthSource: r?.widthSource ?? 'class-default', rangeM: [0, 0], samples: [], flips: [], computeMs: 0 };
}
