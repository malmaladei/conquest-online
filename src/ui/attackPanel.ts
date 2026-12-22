/**
 * Single battle modal beside the clash: deploy → roll dice → continue or retreat.
 */
import { TERRITORY_BY_ID, type TerritoryId } from '../data/world';
import type { DemoState, Player } from '../demo';

export interface AttackContext {
  from: TerritoryId;
  to: TerritoryId;
  /** Armies marching (source must keep at least 1). */
  commit: number;
}

export type AttackModalStep = 'deploy' | 'roll' | 'decision';

export interface AttackPanelHandlers {
  onCancel: () => void;
  onCommitChange: (commit: number) => void;
  onMarch: () => void;
  onRollDice: () => void;
  onAttackAgain: () => void;
  onRetreat: () => void;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

const STEP_LABELS: Record<AttackModalStep, string> = {
  deploy: 'Units',
  roll: 'Dice',
  decision: 'Next',
};

function stepBarHtml(active: AttackModalStep): string {
  const order: AttackModalStep[] = ['deploy', 'roll', 'decision'];
  return order
    .map((s, i) => {
      const cls = s === active ? 'attack-step is-active' : 'attack-step';
      const sep = i < order.length - 1 ? '<span class="attack-step-sep" aria-hidden="true">›</span>' : '';
      return `<span class="${cls}" data-step="${s}">${STEP_LABELS[s]}</span>${sep}`;
    })
    .join('');
}

export class AttackPanel {
  readonly el: HTMLElement;
  /** Dice animation mounts here (inside the modal). */
  readonly diceMount: HTMLElement;
  private body!: HTMLElement;
  private actions!: HTMLElement;

  constructor(parent: HTMLElement, private handlers: AttackPanelHandlers) {
    this.el = document.createElement('aside');
    this.el.className = 'attack-panel panel attack-modal';
    this.el.setAttribute('aria-live', 'polite');

    const steps = document.createElement('div');
    steps.className = 'attack-steps';

    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'attack-close info-close';
    close.setAttribute('aria-label', 'Close');
    close.textContent = '×';

    this.diceMount = document.createElement('div');
    this.diceMount.className = 'attack-dice-mount';

    this.body = document.createElement('div');
    this.body.className = 'attack-panel-body';

    this.actions = document.createElement('div');
    this.actions.className = 'attack-actions';

    this.el.append(steps, close, this.body, this.actions, this.diceMount);
    parent.appendChild(this.el);

    this.el.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      if (t.closest('.attack-close') || t.closest('[data-action="cancel"]')) this.handlers.onCancel();
      if (t.closest('[data-action="march"]')) this.handlers.onMarch();
      if (t.closest('[data-action="roll"]')) this.handlers.onRollDice();
      if (t.closest('[data-action="attack-again"]')) this.handlers.onAttackAgain();
      if (t.closest('[data-action="retreat"]')) this.handlers.onRetreat();
      if (t.closest('[data-action="dec"]')) this.handlers.onCommitChange(-1);
      if (t.closest('[data-action="inc"]')) this.handlers.onCommitChange(1);
    });
  }

  hide(): void {
    this.el.classList.remove('open');
    this.body.innerHTML = '';
    this.actions.innerHTML = '';
    this.el.querySelector('.attack-steps')!.innerHTML = '';
    delete this.el.dataset.step;
  }

  private openStep(step: AttackModalStep): void {
    this.el.dataset.step = step;
    this.el.querySelector('.attack-steps')!.innerHTML = stepBarHtml(step);
    this.el.classList.add('open');
  }

  renderCommit(demo: DemoState, attacker: Player, ctx: AttackContext): void {
    const from = TERRITORY_BY_ID.get(ctx.from)!;
    const to = TERRITORY_BY_ID.get(ctx.to)!;
    const fromArmies = demo.armies.get(ctx.from)!;
    const toArmies = demo.armies.get(ctx.to)!;
    const defender = demo.players[demo.owner.get(ctx.to)!];
    const maxCommit = fromArmies - 1;

    this.openStep('deploy');
    this.body.innerHTML = `
      <div class="attack-kicker">Send armies to the border</div>
      <div class="attack-route">
        <div class="attack-end">
          <div class="attack-end-head">
            <span class="dot" style="background:${attacker.color}"></span>
            <span class="attack-name">${esc(from.name)}</span>
          </div>
          <span class="info-armies attack-end-armies" style="background:${attacker.color}">${fromArmies}</span>
        </div>
        <span class="attack-arrow" aria-hidden="true">→</span>
        <div class="attack-end">
          <div class="attack-end-head">
            <span class="dot" style="background:${defender.color}"></span>
            <span class="attack-name">${esc(to.name)}</span>
          </div>
          <span class="info-armies attack-end-armies" style="background:${defender.color}">${toArmies}</span>
        </div>
      </div>
      <div class="attack-stepper">
        <div class="attack-stepper-row">
          <span class="attack-stepper-label">Armies to send</span>
          <div class="attack-stepper-controls">
            <button type="button" class="stepper-btn" data-action="dec" aria-label="Fewer armies">−</button>
            <span class="attack-commit">${ctx.commit}</span>
            <button type="button" class="stepper-btn" data-action="inc" aria-label="More armies">+</button>
          </div>
        </div>
        <span class="muted attack-stepper-hint">${fromArmies - ctx.commit} stay home · max ${maxCommit}</span>
      </div>`;

    this.actions.innerHTML = `
      <button type="button" class="btn" data-action="cancel">Cancel</button>
      <button type="button" class="btn btn-primary" data-action="march">March to battle</button>`;
  }

  renderRoll(
    demo: DemoState,
    attacker: Player,
    ctx: AttackContext,
    engaged: number,
    opts: { rolling?: boolean } = {},
  ): void {
    const to = TERRITORY_BY_ID.get(ctx.to)!;
    const toArmies = demo.armies.get(ctx.to)!;
    const defender = demo.players[demo.owner.get(ctx.to)!];
    const rolling = opts.rolling === true;
    this.diceMount.style.setProperty('--atk-color', attacker.color);
    this.diceMount.style.setProperty('--def-color', defender.color);

    this.openStep('roll');
    this.body.innerHTML = `
      <div class="attack-kicker">${rolling ? 'Fighting…' : 'Ready to roll'}</div>
      <div class="attack-battle-stats">
        <div class="attack-stat">
          <span class="attack-stat-label">Your troops</span>
          <span class="info-armies" style="background:${attacker.color}">${engaged}</span>
        </div>
        <div class="attack-stat">
          <span class="attack-stat-label">${esc(to.name)}</span>
          <span class="info-armies" style="background:${defender.color}">${toArmies}</span>
        </div>
      </div>
      <p class="muted attack-roll-hint">${rolling ? 'Dice decide the losses below.' : 'Roll when ready — units clash while dice spin.'}</p>`;

    this.actions.innerHTML = rolling
      ? `<button type="button" class="btn btn-primary" disabled>Rolling…</button>`
      : `<button type="button" class="btn btn-primary" data-action="roll">Roll dice</button>`;
  }

  renderContinue(
    demo: DemoState,
    attacker: Player,
    ctx: AttackContext,
    engaged: number,
  ): void {
    const to = TERRITORY_BY_ID.get(ctx.to)!;
    const toArmies = demo.armies.get(ctx.to)!;
    const garrison = demo.armies.get(ctx.from)!;
    const defender = demo.players[demo.owner.get(ctx.to)!];
    const canAgain = engaged >= 1;

    this.openStep('decision');
    this.body.innerHTML = `
      <div class="attack-kicker">Round result</div>
      <div class="attack-battle-stats">
        <div class="attack-stat">
          <span class="attack-stat-label">On the field</span>
          <span class="info-armies" style="background:${attacker.color}">${engaged}</span>
        </div>
        <div class="attack-stat">
          <span class="attack-stat-label">${esc(to.name)}</span>
          <span class="info-armies" style="background:${defender.color}">${toArmies}</span>
        </div>
      </div>
      <p class="muted attack-stepper-hint">${garrison} still in ${esc(TERRITORY_BY_ID.get(ctx.from)!.name)}</p>`;

    this.actions.innerHTML = `
      <button type="button" class="btn" data-action="retreat">Move back</button>
      <button type="button" class="btn btn-primary" data-action="attack-again"${canAgain ? '' : ' disabled'}>Attack again</button>`;
  }
}
