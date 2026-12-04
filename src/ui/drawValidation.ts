import { ValidateNotSelfIntersecting, type GeoJSONStoreFeatures } from 'terra-draw';
import { roundPlotCoordinate } from '../engine/geo';
import type { LngLat } from '../engine/types';

export function drawValidation(report: (message: string) => void) {
  return (feature: GeoJSONStoreFeatures) => {
    const verdict = ValidateNotSelfIntersecting(feature);
    if (!verdict.valid) report(
      verdict.reason && /intersect/i.test(verdict.reason)
        ? 'That shape would cross itself, so the change was not applied. Choose a corner that does not cross another edge.'
        : `That change was not applied${verdict.reason ? ` (${verdict.reason})` : ''}. Try another corner.`,
    );
    return verdict;
  };
}

export function plotEditFlags(validation: ReturnType<typeof drawValidation>) {
  return {
    polygon: {
      feature: {
        // Route crossing candidates through our rejecting validator instead of the
        // silent drag guard. The candidate is never committed when validation fails.
        selfIntersectable: true,
        validation,
        draggable: false,
        coordinates: { draggable: true, midpoints: true, deletable: true },
      },
    },
  };
}

/** A rejected/no-op drag still emits a finish event. Do not erase its message
 * or recompute the previous plot just because the adapter rounds coordinates. */
export function sameDrawnPlot(previous: LngLat[] | null, next: LngLat[]): boolean {
  return previous !== null && JSON.stringify(previous.map(roundPlotCoordinate)) === JSON.stringify(next.map(roundPlotCoordinate));
}
