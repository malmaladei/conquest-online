/**
 * Helpers for the demo attack picker (who may attack whom).
 */
import { NEIGHBOURS, type TerritoryId } from '../data/world';
import type { DemoState } from '../demo';

export function canAttackFrom(demo: DemoState, territory: TerritoryId, playerId: number): boolean {
  return demo.owner.get(territory) === playerId && demo.armies.get(territory)! >= 2;
}

/** Neighbouring territories owned by another player. */
export function enemyNeighbours(demo: DemoState, from: TerritoryId, playerId: number): TerritoryId[] {
  return [...NEIGHBOURS.get(from)!].filter((id) => demo.owner.get(id) !== playerId);
}

/** Default number of armies committed to one dice round. */
export function defaultCommit(fromArmies: number): number {
  return Math.min(3, Math.max(1, fromArmies - 1));
}
