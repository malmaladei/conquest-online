/**
 * Battle line geometry (map units): where the two sides meet and how their figures line up.
 */
import { pointAlongPolyline } from './marchRoute';
import type { UnitKind } from './units';
import type { Point } from './types';

/** Midpoint between approach fields — battle at the shared border. */
export const CLASH_ROUTE_T = 0.5;

/** Distance from the clash point to each side's front rank. */
export const FRONT_DEPTH = 25;
const ROW_DEPTH = 13;
const MAX_PER_ROW = 7;

export type BattleSide = 'attacker' | 'defender';

export interface ClashFrame {
  clash: Point;
  /** Toward the defender end of the route. */
  fwd: Point;
  lat: Point;
}

export function polylineLength(points: Point[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
  }
  return total;
}

/** Where on the route the lines meet: the shared border, or the defender's shore for a sea lane. */
export function clashRouteT(route: Point[]): number {
  if (route.length <= 2) return CLASH_ROUTE_T;
  const total = polylineLength(route);
  return total ? polylineLength(route.slice(0, -1)) / total : CLASH_ROUTE_T;
}

export function clashFrame(route: Point[]): ClashFrame {
  const t = clashRouteT(route);
  const a = pointAlongPolyline(route, Math.max(0, t - 0.05));
  const b = pointAlongPolyline(route, Math.min(1, t + 0.05));
  const fwd = dirToward(a, b);
  return { clash: pointAlongPolyline(route, t), fwd, lat: perp(fwd) };
}

export interface LineLayout {
  /** Unit feet positions, same order as the kinds passed in. */
  positions: Point[];
  /** Face left when drawn (SVG mirror). */
  faceLeft: boolean;
}

/** Direction from `from` toward `to` (normalized). */
export function dirToward(from: Point, to: Point): Point {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const len = Math.hypot(dx, dy) || 1;
  return [dx / len, dy / len];
}

/** Perpendicular to a direction (left-hand normal). */
export function perp(dir: Point): Point {
  return [-dir[1], dir[0]];
}

/**
 * Battle order for one side: infantry in closed, staggered ranks facing the enemy,
 * cavalry on both wings, cannons behind the ranks.
 */
export function battleFormation(kinds: UnitKind[], frame: ClashFrame, side: BattleSide): LineLayout {
  const sign = side === 'attacker' ? 1 : -1;
  const dir: Point = [frame.fwd[0] * sign, frame.fwd[1] * sign];
  const at = (depth: number, lateral: number): Point => [
    frame.clash[0] - dir[0] * depth + frame.lat[0] * lateral,
    frame.clash[1] - dir[1] * depth + frame.lat[1] * lateral,
  ];
  // Figures are taller than wide, so a line running up the screen can close up more.
  const gap = 10.5 + 3.5 * Math.abs(frame.lat[0]);

  const inf = kinds.filter((k) => k === 'inf').length;
  const perRow = inf <= 5 ? Math.max(1, inf) : Math.min(MAX_PER_ROW, Math.ceil(Math.sqrt(inf * 2.4)));
  const rows = Math.ceil(inf / perRow);
  const halfWidth = inf ? ((perRow - 1) / 2) * gap : 0;
  const cannons = kinds.filter((k) => k === 'can').length;

  let nInf = 0;
  let nCav = 0;
  let nCan = 0;
  const positions = kinds.map((kind): Point => {
    if (kind === 'can') {
      const lateral = (nCan++ - (cannons - 1) / 2) * 27;
      return at(FRONT_DEPTH + rows * ROW_DEPTH + 7, lateral);
    }
    if (kind === 'cav') {
      const wing = nCav % 2 ? -1 : 1;
      const lateral = wing * (halfWidth + 20 + Math.floor(nCav / 2) * 19);
      nCav++;
      return at(FRONT_DEPTH + 5, lateral);
    }
    const row = Math.floor(nInf / perRow);
    const inRow = Math.min(perRow, inf - row * perRow);
    const col = nInf % perRow;
    nInf++;
    const stagger = row % 2 && inRow === perRow ? gap / 2 : 0;
    return at(FRONT_DEPTH + row * ROW_DEPTH, (col - (inRow - 1) / 2) * gap + stagger);
  });
  return { positions, faceLeft: dir[0] < 0 };
}

/** Lerp between two points. */
export function lerpPoint(a: Point, b: Point, t: number): Point {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

export const easeInOut = (u: number) => (u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2);
export const easeOut = (u: number) => 1 - Math.pow(1 - u, 3);

/** Promise-based rAF tween (0..1). */
export function tween(ms: number, onFrame: (u: number) => void): Promise<void> {
  const start = performance.now();
  return new Promise((resolve) => {
    const frame = (now: number) => {
      const u = Math.max(0, Math.min(1, (now - start) / ms));
      onFrame(u);
      if (u < 1) requestAnimationFrame(frame);
      else resolve();
    };
    requestAnimationFrame(frame);
  });
}
