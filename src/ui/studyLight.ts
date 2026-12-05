// Deck common space is east/north/up. MapLibre light angles use clockwise compass bearings.
import type { XYZ } from '../engine';
export interface StudyLight { azimuthDeg: number; altitudeDeg: number }
export const STUDIO_LIGHT: StudyLight = { azimuthDeg: 225, altitudeDeg: 48 };
export function lightDirection(sun: StudyLight | null): XYZ | null {
  if (!sun || sun.altitudeDeg <= 0) return null;
  const a = sun.azimuthDeg * Math.PI / 180, h = sun.altitudeDeg * Math.PI / 180;
  // Direction of incoming rays (opposite the vector toward the sun).
  return [-Math.sin(a) * Math.cos(h), -Math.cos(a) * Math.cos(h), -Math.sin(h)];
}
export function contextLight(sun: StudyLight | null) {
  return {
    anchor: 'map' as const,
    color: '#ffffff',
    intensity: sun && sun.altitudeDeg > 0 ? .29 : 0,
    position: [1, sun?.azimuthDeg ?? 0, 90 - Math.max(0, sun?.altitudeDeg ?? 0)] as XYZ,
    'position-transition': { duration: 0, delay: 0 },
    'intensity-transition': { duration: 0, delay: 0 },
  };
}
