/**
 * Attack flow: HUD attack → pick target → one battle modal (deploy → roll → decision).
 */
import type { TerritoryId } from '../data/world';
import type { DemoState } from '../demo';
import { canAttackFrom, defaultCommit, enemyNeighbours } from '../game/attack';
import { resolveCombatRound } from '../game/combat';
import { MapDiceOverlay } from '../map/mapDice3d';
import type { View } from '../map/panzoom';
import type { MapView } from '../map/mapView';
import { AttackHud } from './attackHud';
import { AttackPanel, type AttackContext } from './attackPanel';
import { layoutBattleHud } from './battleHudLayout';

export type AttackPhase =
  | 'idle'
  | 'pickTarget'
  | 'chooseCommit'
  | 'marching'
  | 'readyToRoll'
  | 'rolling'
  | 'fighting'
  | 'decision';

export interface AttackControllerDeps {
  map: MapView;
  getDemo: () => DemoState | null;
  humanPlayer: number;
  panel: AttackPanel;
  onStateChange: () => void;
  applyDemo: () => void;
  refreshLegend: () => void;
  syncHint: (phase: AttackPhase) => void;
}

export class AttackController {
  phase: AttackPhase = 'idle';
  source: TerritoryId | null = null;
  ctx: AttackContext | null = null;
  /** Armies on the border (not counted in home territory). */
  private engaged = 0;
  /** Bumped on every reset, so a battle that was still animating knows it is over. */
  private battleId = 0;
  private hovered: TerritoryId | null = null;
  private selected: TerritoryId | null = null;
  private readonly hud: AttackHud;
  private readonly dice: MapDiceOverlay;
  private pendingRoll: (() => void) | null = null;
  private pendingDecision: ((choice: 'again' | 'back') => void) | null = null;
  /** Map view before attack zoom — restored when the player cancels. */
  private savedView: View | null = null;

  /** Armies in the field: owned by the attacker, but in no territory. */
  get engagedArmies(): number {
    return this.engaged;
  }

  constructor(private deps: AttackControllerDeps) {
    this.hud = new AttackHud(deps.map.hudLayer, {
      onAttack: (from) => void this.beginFrom(from),
    });
    this.dice = new MapDiceOverlay(deps.panel.diceMount, () => this.layoutBattleHud());
  }

  reset(opts: { restoreCamera?: boolean } = {}): void {
    const restore = opts.restoreCamera === true ? this.savedView : null;
    this.savedView = null;
    this.battleId++;
    this.phase = 'idle';
    this.source = null;
    this.ctx = null;
    this.engaged = 0;
    this.pendingRoll = null;
    this.pendingDecision = null;
    this.hud.hide();
    this.dice.clear();
    this.deps.panel.hide();
    document.documentElement.classList.remove('attack-panel-open');
    this.deps.map.setAttackVisuals(null, [], null);
    this.deps.map.clearBattleOverlay();
    this.deps.map.root.classList.remove('attack-flow');
    this.deps.syncHint('idle');
    this.deps.onStateChange();
    if (restore) void this.deps.map.restoreView(restore);
  }

  onViewChange(): void {
    this.layoutBattleHudIfNeeded();
    this.syncHudPosition();
  }

  onHover(id: TerritoryId | null): void {
    this.hovered = id;
    this.syncHudPosition();
  }

  onSelect(id: TerritoryId | null): void {
    this.selected = id;
    this.syncHudPosition();
  }

  private syncHudPosition(): void {
    const demo = this.deps.getDemo();
    // Touch has no hover, so a tapped (selected) territory offers the attack as well.
    const id = this.hovered ?? this.selected;
    if (!demo || this.phase !== 'idle' || !id) {
      if (!this.hud.pinned) this.hud.hide();
      return;
    }
    if (!canAttackFrom(demo, id, this.deps.humanPlayer) || enemyNeighbours(demo, id, this.deps.humanPlayer).length === 0) {
      this.hud.hide();
      return;
    }
    const [bx, by] = this.deps.map.badgeMapPoint(id);
    const s = this.deps.map.contentToScreen(bx, by);
    this.hud.showFor(id, s.x, s.y, this.deps.map.attackButtonScale());
  }

  private layoutBattleHud(): void {
    if (!this.ctx) return;
    const [ax, ay] = this.deps.map.battleAnchor(this.ctx.from, this.ctx.to);
    const anchor = this.deps.map.contentToScreen(ax, ay);
    requestAnimationFrame(() => {
      layoutBattleHud(this.deps.map.hudLayer, anchor, this.deps.panel.el, 68 * this.deps.map.panZoom.current.k);
    });
  }

  private layoutBattleHudIfNeeded(): void {
    if (!this.ctx) return;
    if (this.deps.panel.el.classList.contains('open')) this.layoutBattleHud();
  }

  async beginFrom(from: TerritoryId): Promise<void> {
    const demo = this.deps.getDemo();
    if (!demo || !canAttackFrom(demo, from, this.deps.humanPlayer)) return;
    this.hud.hide();
    this.savedView = this.deps.map.captureView();
    this.source = from;
    this.phase = 'pickTarget';
    this.deps.map.root.classList.add('attack-flow');
    const targets = enemyNeighbours(demo, from, this.deps.humanPlayer);
    this.deps.map.setAttackVisuals(from, targets, null);
    this.deps.syncHint('pickTarget');
    this.deps.onStateChange();
    this.deps.map.select(from, false);
    await this.deps.map.focusTerritories([from, ...targets]);
  }

  handleTerritoryClick(id: TerritoryId): boolean {
    const demo = this.deps.getDemo();
    if (
      !demo ||
      this.phase === 'idle' ||
      this.phase === 'marching' ||
      this.phase === 'readyToRoll' ||
      this.phase === 'rolling' ||
      this.phase === 'fighting' ||
      this.phase === 'decision'
    )
      return false;

    if (this.phase === 'pickTarget' && this.source) {
      const targets = enemyNeighbours(demo, this.source, this.deps.humanPlayer);
      if (targets.includes(id)) {
        void this.pickTarget(id);
        return true;
      }
      return true;
    }

    if (this.phase === 'chooseCommit') return true;
    return false;
  }

  private async pickTarget(to: TerritoryId): Promise<void> {
    const demo = this.deps.getDemo();
    if (!demo || !this.source) return;
    const fromArmies = demo.armies.get(this.source)!;
    this.ctx = { from: this.source, to, commit: defaultCommit(fromArmies) };
    this.deps.map.setAttackVisuals(null, [], { from: this.source, to });
    await this.deps.map.focusBattlePair(this.source, to);
    this.phase = 'chooseCommit';
    this.renderCommitPanel();
    this.layoutBattleHud();
    document.documentElement.classList.add('attack-panel-open');
    this.deps.syncHint('chooseCommit');
    this.deps.onStateChange();
  }

  cancel(): void {
    if (this.phase === 'idle') return;
    if (this.phase === 'decision') {
      this.resolveDecision('back');
      return;
    }
    if (this.phase === 'readyToRoll') {
      this.pendingRoll = null;
      const demo = this.deps.getDemo();
      if (demo && this.ctx && this.engaged > 0) {
        demo.armies.set(this.ctx.from, demo.armies.get(this.ctx.from)! + this.engaged);
        this.engaged = 0;
        this.deps.applyDemo();
      }
    }
    this.reset({ restoreCamera: true });
  }

  changeCommit(delta: number): void {
    const demo = this.deps.getDemo();
    if (!demo || !this.ctx || this.phase !== 'chooseCommit') return;
    const max = demo.armies.get(this.ctx.from)! - 1;
    this.ctx = { ...this.ctx, commit: Math.min(max, Math.max(1, this.ctx.commit + delta)) };
    this.renderCommitPanel();
    this.layoutBattleHud();
  }

  rollDice(): void {
    if (this.phase !== 'readyToRoll') return;
    const demo = this.deps.getDemo();
    if (demo && this.ctx) {
      this.deps.panel.renderRoll(demo, demo.players[this.deps.humanPlayer], this.ctx, this.engaged, {
        rolling: true,
      });
      this.layoutBattleHud();
    }
    const go = this.pendingRoll;
    this.pendingRoll = null;
    go?.();
  }

  attackAgain(): void {
    if (this.phase !== 'decision' || this.engaged < 1) return;
    this.resolveDecision('again');
  }

  retreat(): void {
    if (this.phase !== 'decision') return;
    this.resolveDecision('back');
  }

  private resolveDecision(choice: 'again' | 'back'): void {
    const resolve = this.pendingDecision;
    this.pendingDecision = null;
    resolve?.(choice);
  }

  private renderCommitPanel(): void {
    const demo = this.deps.getDemo();
    if (!demo || !this.ctx) return;
    this.deps.panel.renderCommit(demo, demo.players[this.deps.humanPlayer], this.ctx);
  }

  async marchAndFight(): Promise<void> {
    const demo = this.deps.getDemo();
    if (!demo || !this.ctx || this.phase !== 'chooseCommit') return;
    const { from, to, commit } = this.ctx;
    const battle = this.battleId;
    const over = () => this.battleId !== battle;
    const attacker = demo.players[this.deps.humanPlayer];
    this.phase = 'marching';
    document.documentElement.classList.remove('attack-panel-open');
    this.deps.panel.hide();
    this.deps.syncHint('marching');

    const armiesAtStart = demo.armies.get(from)!;
    const defArmies = demo.armies.get(to)!;
    const defColor = demo.players[demo.owner.get(to)!].color;
    await this.deps.map.runMarch(from, to, commit, attacker.color, armiesAtStart, defArmies, defColor);
    if (over()) return;

    demo.armies.set(from, armiesAtStart - commit);
    this.engaged = commit;
    this.syncBattleBadges(from, to);

    document.documentElement.classList.add('attack-panel-open');

    let choice: 'again' | 'back' = 'again';
    let lastRound: 'conquered' | 'continue' | 'wiped' = 'continue';
    while (choice === 'again') {
      await this.waitForRoll();
      lastRound = await this.executeCombatRound(from, to);
      if (over()) return;
      if (lastRound === 'conquered' || lastRound === 'wiped') break;
      choice = await this.waitForDecision();
      if (choice === 'back') {
        await this.retreatAndFinish();
        return;
      }
      this.dice.clear();
    }

    await this.dice.fadeOut();
    if (over()) return;
    this.deps.panel.hide();
    if (demo) {
      if (lastRound === 'conquered') await this.deps.map.playConquestSequence(demo, from, to);
      else this.deps.map.concludeBattle(demo);
      if (over()) return;
      this.deps.refreshLegend();
    }
    this.deps.map.select(null);
    this.reset({ restoreCamera: true });
  }

  private async waitForRoll(): Promise<void> {
    const demo = this.deps.getDemo();
    if (!demo || !this.ctx) return;
    this.phase = 'readyToRoll';
    this.deps.syncHint('readyToRoll');
    this.deps.panel.renderRoll(demo, demo.players[this.deps.humanPlayer], this.ctx, this.engaged);
    this.layoutBattleHud();
    this.deps.onStateChange();
    await new Promise<void>((resolve) => {
      this.pendingRoll = resolve;
    });
  }

  private async waitForDecision(): Promise<'again' | 'back'> {
    const demo = this.deps.getDemo();
    if (!demo || !this.ctx) return 'back';
    this.phase = 'decision';
    this.deps.syncHint('decision');
    this.deps.panel.renderContinue(demo, demo.players[this.deps.humanPlayer], this.ctx, this.engaged);
    this.layoutBattleHud();
    this.deps.onStateChange();
    return new Promise((resolve) => {
      this.pendingDecision = resolve;
    });
  }

  private async executeCombatRound(
    from: TerritoryId,
    to: TerritoryId,
  ): Promise<'conquered' | 'continue' | 'wiped'> {
    const demo = this.deps.getDemo();
    if (!demo || !this.ctx) return 'wiped';

    this.phase = 'rolling';
    this.deps.syncHint('rolling');

    const defArmiesStart = demo.armies.get(to)!;
    const outcome = resolveCombatRound(this.engaged, defArmiesStart);
    const nextEngaged = this.engaged - outcome.attackerLosses;
    const defAfter = defArmiesStart - outcome.defenderLosses;
    const conquered = defAfter <= 0;
    const wiped = !conquered && nextEngaged <= 0;

    const stopClash = this.deps.map.startBattleClash(to);
    const battle = this.battleId;

    try {
      await this.dice.roll(outcome, async () => {
        stopClash();
        if (this.battleId !== battle) return;
        this.phase = 'fighting';
        this.deps.syncHint('fighting');

        if (conquered) {
          demo.owner.set(to, this.deps.humanPlayer);
          demo.armies.set(to, Math.max(1, nextEngaged));
          this.engaged = 0;
        } else {
          demo.armies.set(to, Math.max(1, defAfter));
          this.engaged = nextEngaged;
        }

        await this.deps.map.playBattleCasualties(from, to, conquered ? 0 : nextEngaged, outcome, {
          marchSurvivors: conquered ? nextEngaged : undefined,
          skipDefenderReform: conquered,
          defendersLeft: defAfter,
        });
        if (this.battleId !== battle) return;
        this.syncBattleBadges(from, to);
        this.deps.refreshLegend();
      });
    } finally {
      stopClash();
    }

    if (conquered) return 'conquered';
    if (wiped) return 'wiped';
    return 'continue';
  }

  private async retreatAndFinish(): Promise<void> {
    const demo = this.deps.getDemo();
    if (!demo || !this.ctx || this.engaged <= 0) {
      await this.finishAfterBattle();
      return;
    }
    const { from, to } = this.ctx;
    const battle = this.battleId;
    this.phase = 'marching';
    this.deps.syncHint('marching');
    document.documentElement.classList.remove('attack-panel-open');
    this.deps.panel.hide();
    demo.armies.set(from, demo.armies.get(from)! + this.engaged);
    this.engaged = 0;
    this.dice.clear();
    this.syncBattleBadges(from, to);
    await this.deps.map.runRetreat(from, to);
    if (this.battleId !== battle) return;
    await this.finishAfterBattle();
  }

  private async finishAfterBattle(): Promise<void> {
    const demo = this.deps.getDemo();
    await this.dice.fadeOut();
    if (demo) {
      this.deps.map.concludeBattle(demo);
      this.deps.refreshLegend();
    }
    this.deps.map.select(null);
    this.reset({ restoreCamera: true });
  }

  private syncBattleBadges(from: TerritoryId, to: TerritoryId): void {
    const demo = this.deps.getDemo();
    if (!demo) return;
    this.deps.map.syncArmyBadge(from, demo.armies.get(from)!);
    this.deps.map.syncArmyBadge(to, demo.armies.get(to)!);
  }
}
