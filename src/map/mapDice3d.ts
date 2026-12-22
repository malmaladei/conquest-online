/**
 * CSS 3D dice inside the battle modal.
 *
 * Layout: one column per compared pair (dice are sorted high to low and compared by index),
 * attacker on the top row, defender below, a chevron between them pointing at the loser.
 * Everything a roll writes goes to that roll's own nodes, so a roll that was cleared
 * mid-flight can never touch a newer one.
 */
import './dice.css';
import { dicePairWinners, type DiceOutcome } from '../game/combat';

/**
 * Cube rotation (rotateX, rotateY) that turns the given value towards the camera.
 * Face layout (see dice.css): 1 front, 6 back, 2 right, 5 left, 3 top, 4 bottom,
 * so opposite faces add up to 7.
 */
const VALUE_ROT: Record<number, [number, number]> = {
  1: [0, 0],
  2: [0, -90],
  3: [-90, 0],
  4: [90, 0],
  5: [0, 90],
  6: [0, 180],
};

const DIE = 44;

const PIP = (n: number) => {
  const a = 12;
  const m = DIE / 2;
  const b = DIE - a;
  const p = (cx: number, cy: number, r = 4.1) => `<circle cx="${cx}" cy="${cy}" r="${r}"/>`;
  const layouts: Record<number, string> = {
    1: p(m, m, 5.4),
    2: p(a, a) + p(b, b),
    3: p(a, a) + p(m, m) + p(b, b),
    4: p(a, a) + p(b, a) + p(a, b) + p(b, b),
    5: p(a, a) + p(b, a) + p(m, m) + p(a, b) + p(b, b),
    6: p(a, a - 1) + p(b, a - 1) + p(a, m) + p(b, m) + p(a, b + 1) + p(b, b + 1),
  };
  return layouts[n] ?? p(m, m);
};

function faceSvg(value: number): string {
  return `<svg viewBox="0 0 ${DIE} ${DIE}" xmlns="http://www.w3.org/2000/svg">${PIP(value)}</svg>`;
}

const FACES_HTML = [1, 2, 3, 4, 5, 6]
  .map((v) => `<div class="map-die-core c${v}"></div><div class="map-die-face f${v}">${faceSvg(v)}</div>`)
  .join('');

const CHEVRON_SVG =
  '<svg viewBox="0 0 16 12" xmlns="http://www.w3.org/2000/svg"><path d="M2.5 2.5 8 9.5l5.5-7"/></svg>';

const rand = (min: number, max: number) => min + Math.random() * (max - min);
const pick = <T,>(xs: T[]): T => xs[Math.floor(Math.random() * xs.length)];

function buildDie(finalValue: number, side: 'atk' | 'def', index: number, delayMs: number): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'map-die-wrap';
  wrap.dataset.side = side;
  wrap.dataset.index = String(index);
  wrap.dataset.value = String(finalValue);
  const [rx, ry] = VALUE_ROT[finalValue] ?? [0, 0];
  // Thrown in from the own side of the table: attacker from the left, defender from the right.
  const dir = side === 'atk' ? -1 : 1;
  const s = wrap.style;
  s.gridColumn = String(index + 2);
  s.setProperty('--d', `${delayMs}ms`);
  s.setProperty('--tx', `${Math.round(dir * rand(40, 54))}px`);
  s.setProperty('--ty', `${Math.round(rand(-12, 12))}px`);
  s.setProperty('--end-x', `${rx}deg`);
  s.setProperty('--end-y', `${ry}deg`);
  // Whole extra turns, so the tumble ends exactly on the final pose.
  s.setProperty('--sx', `${pick([-1, 1]) * pick([720, 1080])}deg`);
  s.setProperty('--sy', `${-dir * pick([360, 720])}deg`);
  s.setProperty('--sz', `${Math.round(rand(-200, 200))}deg`);
  wrap.innerHTML = `
    <div class="map-die-toss">
      <div class="map-die-shadow"></div>
      <div class="map-die-scene"><div class="map-die-cube">${FACES_HTML}</div></div>
    </div>`;
  return wrap;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => window.setTimeout(r, Math.max(0, ms)));
}

/** One throw, from release to rest (keep in sync with --die-throw in dice.css). */
const THROW_MS = 1100;
const STAGGER_MS = 70;
/** The defender throws right after the attacker, not after the attacker has settled. */
const DEFENDER_DELAY_MS = 160;
const SETTLE_TO_REVEAL_MS = 220;
const PAIR_STEP_MS = 320;
const REVEAL_TO_CALLBACK_MS = 380;
/** The map plays its clash until the callback; never cut that shorter than this. */
const MIN_BEFORE_CALLBACK_MS = 2100;
/** The result stays visible in the next panel step, so a short beat is enough. */
const HOLD_AFTER_WINNERS_MS = 450;
const FADE_MS = 420;

export class MapDiceOverlay {
  readonly el: HTMLElement;
  /** Bumped by every clear(); lets a pending fadeOut notice that it is stale. */
  private generation = 0;

  constructor(
    parent: HTMLElement,
    private readonly requestLayout: () => void,
  ) {
    this.el = document.createElement('div');
    this.el.className = 'map-dice-overlay';
    this.el.setAttribute('aria-hidden', 'true');
    parent.appendChild(this.el);
  }

  clear(): void {
    this.generation++;
    this.el.replaceChildren();
    this.el.classList.remove('visible', 'fading');
  }

  /**
   * Both sides throw (attacker first, defender a beat later), then each pair is resolved in turn.
   * `onWinnersRevealed` runs once all pairs are marked (apply casualties then).
   */
  async roll(outcome: DiceOutcome, onWinnersRevealed?: () => Promise<void>): Promise<void> {
    this.clear();
    const wins = dicePairWinners(outcome);
    const nAtk = outcome.attackerDice.length;
    const nDef = outcome.defenderDice.length;
    const pairs = Math.min(nAtk, nDef);

    const board = document.createElement('div');
    board.className = 'map-dice-board';
    board.style.setProperty('--cols', String(Math.max(1, nAtk, nDef)));

    const label = (side: 'atk' | 'def', text: string) => {
      const l = document.createElement('div');
      l.className = 'map-dice-label';
      l.dataset.side = side;
      l.textContent = text;
      return l;
    };
    board.append(label('atk', 'Atk'), label('def', 'Def'));

    const atkDice = outcome.attackerDice.map((v, i) => buildDie(v, 'atk', i, i * STAGGER_MS));
    const defDice = outcome.defenderDice.map((v, i) =>
      buildDie(v, 'def', i, DEFENDER_DELAY_MS + i * STAGGER_MS),
    );
    const marks: HTMLElement[] = [];
    for (let i = 0; i < pairs; i++) {
      const m = document.createElement('div');
      m.className = 'map-dice-mark';
      m.dataset.winner = wins.attacker[i] ? 'atk' : 'def';
      m.style.gridColumn = String(i + 2);
      m.innerHTML = CHEVRON_SVG;
      marks.push(m);
    }
    board.append(...atkDice, ...marks, ...defDice);

    this.el.appendChild(board);
    this.el.classList.add('visible');
    this.requestLayout();

    const lastThrowStart = Math.max(
      (nAtk - 1) * STAGGER_MS,
      nDef > 0 ? DEFENDER_DELAY_MS + (nDef - 1) * STAGGER_MS : 0,
    );
    const settledAt = lastThrowStart + THROW_MS;
    const revealSpan = Math.max(0, pairs - 1) * PAIR_STEP_MS;
    const callbackAt = Math.max(
      MIN_BEFORE_CALLBACK_MS,
      settledAt + SETTLE_TO_REVEAL_MS + revealSpan + REVEAL_TO_CALLBACK_MS,
    );
    const firstRevealAt = callbackAt - REVEAL_TO_CALLBACK_MS - revealSpan;

    await sleep(firstRevealAt);
    for (let i = 0; i < pairs; i++) {
      if (i > 0) await sleep(PAIR_STEP_MS);
      atkDice[i].classList.add(wins.attacker[i] ? 'map-die-won' : 'map-die-lost');
      defDice[i].classList.add(wins.defender[i] ? 'map-die-won' : 'map-die-lost');
      marks[i].classList.add('on');
    }
    // Dice without an opponent did not count.
    [...atkDice.slice(pairs), ...defDice.slice(pairs)].forEach((d) => d.classList.add('map-die-idle'));
    await sleep(REVEAL_TO_CALLBACK_MS);

    if (onWinnersRevealed) await onWinnersRevealed();
    if (board.isConnected) this.requestLayout();

    await sleep(HOLD_AFTER_WINNERS_MS);
  }

  fadeOut(): Promise<void> {
    if (!this.el.childElementCount) return Promise.resolve();
    const generation = this.generation;
    this.el.classList.add('fading');
    return new Promise((resolve) => {
      window.setTimeout(() => {
        // A roll or clear in the meantime owns the overlay now.
        if (generation === this.generation) this.clear();
        resolve();
      }, FADE_MS);
    });
  }
}
