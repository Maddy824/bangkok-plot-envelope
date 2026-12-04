import type { LngLat } from '../engine';
export function parseCoordinates(text: string): LngLat[] | null {
  const rows = text.trim().split(/\n/).filter(row => row.trim());
  if (rows.length < 3 || rows.length > 200) return null;
  const points: LngLat[] = [];
  for (const row of rows) {
    const parts = row.trim().split(/[,\s]+/);
    if (parts.length !== 2) return null;
    const [x, y] = parts.map(Number);
    if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 180 || Math.abs(y) > 90) return null;
    points.push([x, y]);
  }
  return points;
}
