/**
 * Miniature army figures drawn on each owned territory (infantry, cavalry, cannon).
 * Count and mix are derived from the army total; motion is handled in unitMotion.ts.
 */

import type { TerritoryId } from '../data/world';
import type { GeneratedTerritory } from './types';

export type UnitKind = 'inf' | 'cav' | 'can';

/** Deterministic 0..1 from territory id + index (stable across reshuffles). */
export function unitHash(id: TerritoryId, i: number): number {
  let h = 2166136261;
  const s = `${id}:${i}`;
  for (let j = 0; j < s.length; j++) {
    h ^= s.charCodeAt(j);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967296;
}

/** Army points each figure is worth (classic board-game denominations). */
export const UNIT_VALUE: Record<UnitKind, number> = { can: 10, cav: 5, inf: 1 };

/**
 * Fewest figures that add up exactly to the army count.
 * Greedy is optimal for the 10 / 5 / 1 denominations, e.g. 16 = cannon + cavalry + infantry.
 */
export function unitKindsForArmy(armies: number, _id?: TerritoryId): UnitKind[] {
  const kinds: UnitKind[] = [];
  let rest = Math.max(0, Math.floor(armies));
  for (const kind of ['can', 'cav', 'inf'] as const) {
    const n = Math.floor(rest / UNIT_VALUE[kind]);
    for (let i = 0; i < n; i++) kinds.push(kind);
    rest -= n * UNIT_VALUE[kind];
  }
  return kinds;
}

/** Cap for battle-line figurines (performance + readable spread). */
export const BATTLE_LINE_FIG_CAP = 18;

/**
 * One figurine per army on the battle line (plus cannon/cavalry from denominations),
 * so remaining strength is obvious from the map.
 */
export function battleLineKinds(armies: number, id?: TerritoryId): UnitKind[] {
  const n = Math.min(BATTLE_LINE_FIG_CAP, Math.max(1, Math.floor(armies)));
  const denom = unitKindsForArmy(armies, id);
  const kinds: UnitKind[] = denom.filter((k) => k !== 'inf');
  while (kinds.length < n) kinds.push('inf');
  return kinds;
}

export const UNIT_HREF: Record<UnitKind, string> = {
  inf: '#unit-infantry',
  cav: '#unit-cavalry',
  can: '#unit-cannon',
};

export const UNIT_CLASS: Record<UnitKind, string> = {
  inf: 'unit-inf',
  cav: 'unit-cav',
  can: 'unit-can',
};

/**
 * Which figurines stay home vs march when `commit` armies leave `totalArmies`.
 * Greedy from the cheapest figurines first so large pieces stay garrisoned.
 */
export function splitUnitsForMarch(
  totalArmies: number,
  commit: number,
  id?: TerritoryId,
): { marching: UnitKind[]; staying: UnitKind[] } {
  const all = unitKindsForArmy(totalArmies, id);
  const marching: UnitKind[] = [];
  const staying = [...all];
  let need = commit;
  for (let i = staying.length - 1; i >= 0 && need > 0; i--) {
    const kind = staying[i];
    const v = UNIT_VALUE[kind];
    if (v <= need) {
      marching.unshift(kind);
      staying.splice(i, 1);
      need -= v;
    }
  }
  // Denominations 1/5/10 always divide commit when commit ≤ total; fallback for safety.
  if (need > 0) {
    return {
      marching: unitKindsForArmy(commit, id),
      staying: unitKindsForArmy(Math.max(0, totalArmies - commit), id),
    };
  }
  return { marching, staying };
}

/** One marching figurine (same classes as territory units for walk animations). */
export function buildMarchFigureMarkup(kind: UnitKind): string {
  return `<g class="unit-fig ${UNIT_CLASS[kind]}">
    <g class="unit-motion"><use href="${UNIT_HREF[kind]}"/></g>
  </g>`;
}

/** SVG markup for figurines (position filled by UnitMotionEngine). */
export function buildUnitMarkup(territory: GeneratedTerritory, armies: number, battleLine = false): string {
  const kinds = battleLine ? battleLineKinds(armies, territory.id) : unitKindsForArmy(armies, territory.id);
  if (!kinds.length) return '';
  return kinds
    .map((kind, i) => {
      const h = unitHash(territory.id, i + 31);
      const delay = (h * 0.85).toFixed(3);
      return `<g class="unit-fig ${UNIT_CLASS[kind]}" data-i="${i}">
        <g class="unit-motion" style="animation-delay:${delay}s"><use href="${UNIT_HREF[kind]}"/></g>
      </g>`;
    })
    .join('');
}
