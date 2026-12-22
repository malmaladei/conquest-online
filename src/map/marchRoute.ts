/**
 * Path for marching units from one territory badge to another (land or sea lane).
 */
import { type TerritoryId } from '../data/world';
import type { GeneratedMap, GeneratedTerritory, Point } from './types';

function dirToward(from: Point, to: Point): Point {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const len = Math.hypot(dx, dy) || 1;
  return [dx / len, dy / len];
}

/** Same offsets as renderer.ts — badge anchor for army counter. */
const OFFSHORE_BADGES: Partial<Record<TerritoryId, [number, number]>> = {
  iceland: [27, -58],
  madagascar: [36, 25],
  'great-britain': [-76, 7],
  japan: [44, 0],
  'new-guinea': [73, 20],
  indonesia: [-15, 83],
};

export function territoryBadgePoint(map: GeneratedMap, id: TerritoryId): Point {
  const t = map.territories.find((x) => x.id === id)!;
  const o = OFFSHORE_BADGES[id];
  return o ? [t.anchor[0] + o[0], t.anchor[1] + o[1]] : t.anchor;
}

function territoryCentroid(t: GeneratedTerritory): Point {
  return [(t.bbox.minX + t.bbox.maxX) / 2, (t.bbox.minY + t.bbox.maxY) / 2];
}

/**
 * Open ground inside a territory, toward a neighbour — not on the army counter.
 */
export function territoryFieldPoint(map: GeneratedMap, id: TerritoryId, towardId: TerritoryId): Point {
  const t = map.territories.find((x) => x.id === id)!;
  const badge = territoryBadgePoint(map, id);
  const toward = territoryBadgePoint(map, towardId);
  const centroid = territoryCentroid(t);
  const toEnemy = dirToward(centroid, toward);
  const span = Math.min(t.bbox.maxX - t.bbox.minX, t.bbox.maxY - t.bbox.minY);
  const step = Math.max(18, span * 0.22);
  let x = badge[0] + (centroid[0] - badge[0]) * 0.55 + toEnemy[0] * step;
  let y = badge[1] + (centroid[1] - badge[1]) * 0.55 + toEnemy[1] * step;
  const inset = 10;
  x = Math.max(t.bbox.minX + inset, Math.min(t.bbox.maxX - inset, x));
  y = Math.max(t.bbox.minY + inset, Math.min(t.bbox.maxY - inset, y));
  return [x, y];
}

/** Polyline in map units: field near border → (sea lane if any) → field on defender side. */
export function marchRoute(map: GeneratedMap, from: TerritoryId, to: TerritoryId): Point[] {
  const start = territoryFieldPoint(map, from, to);
  const end = territoryFieldPoint(map, to, from);
  const lane = map.seaLanes.find((l) => (l.a === from && l.b === to) || (l.a === to && l.b === from));
  if (!lane) return [start, end];
  let pts = lane.points.map((p) => [...p] as Point);
  if (lane.a !== from) pts.reverse();
  return [start, ...pts, end];
}

/** Length along a polyline at parameter t ∈ [0, 1]. */
export function pointAlongPolyline(points: Point[], t: number): Point {
  if (points.length === 0) return [0, 0];
  if (points.length === 1) return points[0];
  const segLen: number[] = [];
  let total = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const d = Math.hypot(points[i + 1][0] - points[i][0], points[i + 1][1] - points[i][1]);
    segLen.push(d);
    total += d;
  }
  if (total <= 0) return points[0];
  let dist = t * total;
  for (let i = 0; i < segLen.length; i++) {
    if (dist <= segLen[i]) {
      const f = dist / segLen[i];
      return [
        points[i][0] + (points[i + 1][0] - points[i][0]) * f,
        points[i][1] + (points[i + 1][1] - points[i][1]) * f,
      ];
    }
    dist -= segLen[i];
  }
  return points[points.length - 1];
}
