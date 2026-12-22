/**
 * Shared map surface API — SVG {@link WorldMapView} and {@link WorldMapViewThree}
 * both implement this so the attack flow and HUD stay renderer-agnostic.
 */
import type { TerritoryId } from '../data/world';
import type { DemoState } from '../demo';
import type { DiceOutcome } from '../game/combat';
import type { PanZoom } from './panzoom';
import type { View } from './panzoom';
import type { Point } from './types';
import type { TerritoryState } from './renderer';

export type { TerritoryState };

export interface MapEvents {
  onSelect?: (id: TerritoryId | null) => void;
  onHover?: (id: TerritoryId | null) => void;
  /** Return true to skip default select / deselect on map click. */
  onTerritoryClick?: (id: TerritoryId) => boolean;
  onViewChange?: (view: View) => void;
}

export interface MapView {
  readonly root: HTMLElement;
  readonly hudLayer: HTMLElement;
  readonly panZoom: PanZoom;

  setOwnership(state: Map<TerritoryId, TerritoryState> | null): void;
  select(id: TerritoryId | null, focus?: boolean): void;
  preview(id: TerritoryId | null): void;
  badgeMapPoint(id: TerritoryId): Point;
  contentToScreen(px: number, py: number): { x: number; y: number };
  captureView(): View;
  restoreView(view: View): Promise<void>;
  attackButtonScale(): number;
  focusTerritories(ids: TerritoryId[]): Promise<void>;
  focusBattlePair(from: TerritoryId, to: TerritoryId): Promise<void>;
  battleAnchor(from: TerritoryId, to: TerritoryId): Point;
  syncArmyBadge(id: TerritoryId, armies: number): void;
  clearBattleOverlay(): void;
  concludeBattle(demo: DemoState): void;
  runMarch(
    from: TerritoryId,
    to: TerritoryId,
    commit: number,
    attackerColor: string,
    fromArmies: number,
    defArmies: number,
    defColor: string,
  ): Promise<void>;
  startBattleClash(to: TerritoryId): () => void;
  playBattleCasualties(
    from: TerritoryId,
    to: TerritoryId,
    engaged: number,
    outcome: DiceOutcome,
    opts?: { marchSurvivors?: number; skipDefenderReform?: boolean; defendersLeft?: number },
  ): Promise<void>;
  playConquestSequence(demo: DemoState, from: TerritoryId, to: TerritoryId): Promise<void>;
  runRetreat(from: TerritoryId, to: TerritoryId): Promise<void>;
  setAttackVisuals(
    source: TerritoryId | null,
    targets: Iterable<TerritoryId>,
    activePair?: { from: TerritoryId; to: TerritoryId } | null,
  ): void;
}
