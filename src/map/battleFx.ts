/**
 * Battle choreography and effects: charge and melee, cavalry sweeps, cannon fire, casualties,
 * conquest. Short-lived SVG elements animated with the Web Animations API; every one removes
 * itself, and `clear()` drops whatever is still running.
 */
import type { ClashFrame } from './battleFormation';
import { FRONT_DEPTH, tween } from './battleFormation';
import type { Point } from './types';
import type { UnitKind } from './units';

/** One figurine on the battle line. Its resting place is `pos`; only `motion` is animated. */
export interface BattleFigure {
  el: SVGGElement;
  motion: SVGGElement;
  kind: UnitKind;
  /** Feet position in map units. */
  pos: Point;
  /** Map units per symbol unit. */
  scale: number;
  faceLeft: boolean;
}

const NS = 'http://www.w3.org/2000/svg';
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T>(list: T[]): T => list[Math.floor(Math.random() * list.length)];
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const SMOKE = ['#e9e0c8', '#d3c8ad', '#b9ad94'];

export class BattleFx {
  private running = new Set<Animation>();
  private timers = new Set<number>();
  /** Figures currently away from their place in the line, with their offset in symbol units. */
  private engaged = new Map<BattleFigure, Point>();
  private fighting = false;
  private shaking = false;

  /**
   * @param air    layer above the figures (smoke, sparks, projectiles)
   * @param ground layer below the figures (trampled earth, scorch marks)
   * @param shaker element that shakes on a cannon impact
   */
  constructor(
    private air: SVGGElement,
    private ground: SVGGElement,
    private shaker: HTMLElement,
  ) {}

  // ---------------------------------------------------------------- phases

  /** Trampled earth where the lines are about to meet. */
  prepareGround(frame: ClashFrame): void {
    const angle = (Math.atan2(frame.lat[1], frame.lat[0]) * 180) / Math.PI;
    const g = this.add(this.ground, 'g', { transform: `translate(${frame.clash[0]},${frame.clash[1]}) rotate(${angle.toFixed(1)})` });
    const marks = Array.from({ length: 16 }, () => {
      const x = rand(-40, 40);
      const y = rand(-11, 11);
      return `M${x.toFixed(1)},${y.toFixed(1)} l${rand(3, 7).toFixed(1)},${rand(-1.5, 1.5).toFixed(1)}`;
    }).join(' ');
    g.innerHTML = `<ellipse rx="52" ry="17" fill="#6b4a2a" fill-opacity=".1"/>
      <ellipse rx="38" ry="11" fill="#6b4a2a" fill-opacity=".12"/>
      <path d="${marks}" stroke="#4a321c" stroke-opacity=".4" stroke-width="1" stroke-linecap="round" fill="none"/>`;
    this.run(g, [{ opacity: 0 }, { opacity: 1 }], { duration: 400 });
  }

  /** Both lines charge and fight until `holdMelee()`; figures stay engaged until `release()`. */
  startMelee(attackers: BattleFigure[], defenders: BattleFigure[], frame: ClashFrame): void {
    if (reducedMotion()) return;
    this.fighting = true;
    const sides = [
      { figs: attackers, foes: defenders, dir: frame.fwd },
      { figs: defenders, foes: attackers, dir: [-frame.fwd[0], -frame.fwd[1]] as Point },
    ];
    for (const { figs, foes, dir } of sides) {
      for (const f of figs) {
        if (f.kind === 'can') this.bombard(f, foes, dir, rand(120, 500));
        else this.charge(f, dir, f.kind === 'cav' ? FRONT_DEPTH + 4 : FRONT_DEPTH - 5);
      }
    }
    const spark = () => {
      if (!this.fighting) return;
      const along = rand(-26, 26);
      const across = rand(-5, 5);
      const at: Point = [
        frame.clash[0] + frame.lat[0] * along + frame.fwd[0] * across,
        frame.clash[1] + frame.lat[1] * along + frame.fwd[1] * across - 9,
      ];
      this.spark(at);
      if (Math.random() < 0.55) this.dust([at[0], at[1] + 9]);
      this.after(rand(70, 150), spark);
    };
    this.after(360, spark);
  }

  /** Stop swinging, but stay locked together while the losses are shown. */
  holdMelee(): void {
    this.fighting = false;
  }

  /** Survivors step back into the line. */
  release(): void {
    this.fighting = false;
    for (const [f, off] of this.engaged) {
      this.stopMotion(f);
      if (!f.motion.isConnected) continue;
      this.run(f.motion, [{ transform: move(off) }, { transform: move([0, 0]) }], { duration: 380, easing: 'ease-in-out' }, false);
    }
    this.engaged.clear();
  }

  /** Knock a figure over, away from the enemy, and remove it. */
  async fall(f: BattleFigure, awayFrom: Point, delay: number, color: string): Promise<void> {
    await this.wait(delay);
    const start = this.engaged.get(f) ?? [0, 0];
    this.stopMotion(f);
    this.engaged.delete(f);
    if (!f.el.isConnected) return;
    const at = this.worldOffset(f, start);
    this.impact([at[0], at[1] - 9]);
    this.floatText([at[0], at[1] - 24], '−1', color);
    if (reducedMotion()) {
      f.el.remove();
      return;
    }
    const back = this.local(f, [awayFrom[0] * 13, awayFrom[1] * 13]);
    // Away from the enemy is always behind the figure, so it always tips over backwards.
    await this.run(
      f.motion,
      [
        { transform: `${move(start)} rotate(0deg)`, opacity: 1, easing: 'ease-out' },
        { transform: `${move([start[0] + back[0] * 0.6, start[1] + back[1] * 0.6 - 2.6])} rotate(-48deg)`, opacity: 1, offset: 0.3, easing: 'ease-in' },
        { transform: `${move([start[0] + back[0], start[1] + back[1]])} rotate(-92deg)`, opacity: 1, offset: 0.55 },
        { transform: `${move([start[0] + back[0], start[1] + back[1]])} rotate(-90deg)`, opacity: 1, offset: 0.75 },
        { transform: `${move([start[0] + back[0], start[1] + back[1] + 0.6])} rotate(-90deg)`, opacity: 0 },
      ],
      { duration: 900 },
      false,
    );
    f.el.remove();
  }

  /** Flag, shockwave and confetti in the new owner's colour. */
  conquest(at: Point, color: string): void {
    for (const [delay, r] of [[0, 62], [140, 42]]) {
      const ring = this.add(this.ground, 'circle', { cx: at[0], cy: at[1], r, fill: 'none', stroke: color, 'stroke-width': 4 });
      ring.style.transformOrigin = `${at[0]}px ${at[1]}px`;
      this.run(ring, [{ transform: 'scale(.1)', opacity: 0.95 }, { transform: 'scale(1)', opacity: 0 }], {
        duration: 900, delay, easing: 'cubic-bezier(.15,.7,.3,1)', fill: 'backwards',
      });
    }
    const pole = this.add(this.air, 'g', { transform: `translate(${at[0]},${at[1]})` });
    const flag = this.add(pole, 'g', {});
    flag.innerHTML = `<ellipse rx="7" ry="2" fill="#3b2a1a" fill-opacity=".3"/>
      <path d="M0,0 V-40" stroke="#3b2a1a" stroke-width="2.2" stroke-linecap="round"/>
      <path d="M1,-39 C9,-43 15,-34 25,-38 L21,-31 L25,-24 C15,-20 9,-29 1,-25 Z" fill="${color}" stroke="#3b2a1a" stroke-width="1.2" stroke-linejoin="round"/>
      <circle cy="-41" r="2" fill="#e0b64a" stroke="#3b2a1a" stroke-width=".8"/>`;
    this.run(flag, [
      { transform: 'translateY(-46px) rotate(-6deg)', opacity: 0, easing: 'cubic-bezier(.5,0,.9,.5)' },
      { transform: 'translateY(0) rotate(0deg)', opacity: 1, offset: 0.15, easing: 'ease-out' },
      { transform: 'translateY(0) rotate(7deg)', opacity: 1, offset: 0.2 },
      { transform: 'translateY(0) rotate(-4deg)', opacity: 1, offset: 0.27 },
      { transform: 'translateY(0) rotate(0deg)', opacity: 1, offset: 0.34 },
      { transform: 'translateY(0) rotate(0deg)', opacity: 1, offset: 0.85 },
      { transform: 'translateY(0) rotate(0deg)', opacity: 0 },
    ], { duration: 1700 }).then(() => pole.remove());
    if (reducedMotion()) return;
    const colors = [color, '#e0b64a', '#fff3cf'];
    for (let i = 0; i < 22; i++) {
      const a = rand(-Math.PI, 0);
      const v = rand(22, 62);
      const bit = this.add(this.air, 'g', { transform: `translate(${at[0]},${at[1] - 20})` });
      const inner = this.add(bit, 'rect', { x: -1.6, y: -1, width: 3.2, height: 2, fill: pick(colors) });
      const spin = rand(-720, 720);
      const x = Math.cos(a) * v;
      const y = Math.sin(a) * v * 0.8;
      this.run(inner, [
        { transform: 'translate(0,0) rotate(0deg)', opacity: 1, easing: 'cubic-bezier(.1,.7,.4,1)' },
        { transform: `translate(${x}px,${y}px) rotate(${spin * 0.5}deg)`, opacity: 1, offset: 0.4, easing: 'ease-in' },
        { transform: `translate(${x * 1.25}px,${y + 46}px) rotate(${spin}deg)`, opacity: 0 },
      ], { duration: rand(1100, 1700), delay: 270, fill: 'backwards' }).then(() => bit.remove());
    }
  }

  clear(): void {
    this.fighting = false;
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    this.cancel([...this.running]);
    this.engaged.clear();
    this.air.replaceChildren();
    this.ground.replaceChildren();
  }

  // --------------------------------------------------------------- effects

  dust(at: Point): void {
    this.puff(at, rand(2.5, 4.5), [rand(-4, 4), rand(-6, -2)], '#cdb88c', 620, 0.5);
  }

  private spark(at: Point): void {
    const g = this.add(this.air, 'g', { transform: `translate(${at[0].toFixed(1)},${at[1].toFixed(1)}) rotate(${rand(0, 90).toFixed(0)})` });
    const star = this.add(g, 'path', {
      d: 'M0,-7 L1.2,-1.2 L7,0 L1.2,1.2 L0,7 L-1.2,1.2 L-7,0 L-1.2,-1.2 Z', fill: '#fff6c9', stroke: '#e8962a', 'stroke-width': 0.7,
    });
    const s = rand(0.5, 1);
    this.run(star, [{ transform: 'scale(.2)', opacity: 1 }, { transform: `scale(${s})`, opacity: 1, offset: 0.4 }, { transform: `scale(${s * 0.5})`, opacity: 0 }], {
      duration: 190,
    }).then(() => g.remove());
  }

  private impact(at: Point): void {
    this.spark(at);
    for (let i = 0; i < 3; i++) this.puff(at, rand(3, 5), [rand(-9, 9), rand(-9, 2)], pick(SMOKE), 600, 0.7);
  }

  private puff(at: Point, r: number, drift: Point, fill: string, duration: number, opacity: number): void {
    if (reducedMotion()) return;
    const g = this.add(this.air, 'g', { transform: `translate(${at[0].toFixed(1)},${at[1].toFixed(1)})` });
    const c = this.add(g, 'circle', { r: r.toFixed(1), fill });
    this.run(c, [
      { transform: 'translate(0,0) scale(.4)', opacity },
      { transform: `translate(${drift[0].toFixed(1)}px,${drift[1].toFixed(1)}px) scale(1.9)`, opacity: 0 },
    ], { duration, easing: 'cubic-bezier(.2,.7,.4,1)' }).then(() => g.remove());
  }

  private floatText(at: Point, text: string, color: string): void {
    const g = this.add(this.air, 'g', { transform: `translate(${at[0].toFixed(1)},${at[1].toFixed(1)})` });
    const t = this.add(g, 'text', { class: 'battle-loss', fill: color });
    t.textContent = text;
    this.run(t, [
      { transform: 'translateY(6px) scale(.6)', opacity: 0 },
      { transform: 'translateY(0) scale(1.15)', opacity: 1, offset: 0.2 },
      { transform: 'translateY(-4px) scale(1)', opacity: 1, offset: 0.7 },
      { transform: 'translateY(-12px) scale(1)', opacity: 0 },
    ], { duration: 1200, easing: 'ease-out' }).then(() => g.remove());
  }

  /** Cannon keeps firing at random enemies while the melee lasts. */
  private bombard(f: BattleFigure, foes: BattleFigure[], dir: Point, delay: number): void {
    this.after(delay, () => {
      if (!this.fighting || !foes.length) return;
      const target = pick(foes);
      const side = f.faceLeft ? -1 : 1;
      const muzzle: Point = [f.pos[0] + side * 4.6 * f.scale, f.pos[1] - 4 * f.scale];
      const recoil = this.local(f, [-dir[0] * 5, -dir[1] * 5]);
      this.run(f.motion, [{ transform: move([0, 0]) }, { transform: move(recoil), offset: 0.15 }, { transform: move([0, 0]) }], {
        duration: 420, easing: 'ease-out',
      }, false);
      this.spark(muzzle);
      for (let i = 0; i < 4; i++) {
        this.puff(muzzle, rand(3, 5.5), [side * rand(4, 16), rand(-9, 1)], pick(SMOKE), rand(700, 1100), 0.85);
      }
      this.shell(muzzle, [target.pos[0] + rand(-8, 8), target.pos[1] + rand(-5, 5)]);
      this.bombard(f, foes, dir, rand(800, 1300));
    });
  }

  private shell(from: Point, to: Point): void {
    const dist = Math.hypot(to[0] - from[0], to[1] - from[1]);
    const height = 14 + dist * 0.22;
    const g = this.add(this.air, 'g', { transform: `translate(${from[0].toFixed(1)},${from[1].toFixed(1)})` });
    const ball = this.add(g, 'circle', { r: 2.2, fill: '#2a231c', stroke: '#6b5a44', 'stroke-width': 0.6 });
    const frames = Array.from({ length: 9 }, (_, i) => {
      const u = i / 8;
      const x = (to[0] - from[0]) * u;
      const y = (to[1] - from[1]) * u - 4 * height * u * (1 - u);
      return { transform: `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)` };
    });
    this.run(ball, frames, { duration: 300 + dist * 2.2 }).then((finished) => {
      g.remove();
      if (finished) this.explosion(to);
    });
  }

  private explosion(at: Point): void {
    const scorch = this.add(this.ground, 'ellipse', { cx: at[0], cy: at[1], rx: 10, ry: 4.5, fill: '#2a1c10' });
    this.run(scorch, [{ opacity: 0.45 }, { opacity: 0.35, offset: 0.6 }, { opacity: 0 }], { duration: 2600 });
    const g = this.add(this.air, 'g', { transform: `translate(${at[0].toFixed(1)},${at[1].toFixed(1)})` });
    const flash = this.add(g, 'circle', { r: 11, fill: '#ffd873', stroke: '#e8752a', 'stroke-width': 2.5 });
    this.run(flash, [{ transform: 'scale(.2)', opacity: 1 }, { transform: 'scale(1.1)', opacity: 0 }], { duration: 260, easing: 'ease-out' });
    for (let i = 0; i < 6; i++) {
      const a = rand(-Math.PI, 0);
      const v = rand(9, 22);
      const clod = this.add(g, 'circle', { r: rand(0.9, 1.9).toFixed(1), fill: '#5a3d22' });
      this.run(clod, [
        { transform: 'translate(0,0)', opacity: 1, easing: 'ease-out' },
        { transform: `translate(${Math.cos(a) * v}px,${Math.sin(a) * v}px)`, opacity: 1, offset: 0.45, easing: 'ease-in' },
        { transform: `translate(${Math.cos(a) * v * 1.5}px,${rand(1, 5)}px)`, opacity: 0.2 },
      ], { duration: rand(420, 640) });
    }
    for (let i = 0; i < 4; i++) this.puff(at, rand(4, 7), [rand(-8, 8), rand(-18, -5)], pick(SMOKE), rand(800, 1200), 0.75);
    this.after(1300, () => g.remove());
    this.shake();
  }

  /**
   * `translate` is independent of the camera's `transform`, so the two never fight. Written per
   * frame on purpose: a declarative animation here makes Chrome re-rasterise the map blurry.
   */
  private shake(): void {
    if (this.shaking || reducedMotion()) return;
    this.shaking = true;
    void tween(240, (u) => {
      const a = 3.2 * (1 - u);
      this.shaker.style.translate = u < 1 ? `${(Math.sin(u * 22) * a).toFixed(1)}px ${(Math.cos(u * 17) * a * 0.7).toFixed(1)}px` : '';
    }).then(() => (this.shaking = false));
  }

  // --------------------------------------------------------------- figures

  private charge(f: BattleFigure, dir: Point, distance: number): void {
    const jitter = rand(-3, 3);
    const off = this.local(f, [dir[0] * distance - dir[1] * jitter, dir[1] * distance + dir[0] * jitter]);
    this.engaged.set(f, off);
    const hop: Point = [off[0] * 0.5, off[1] * 0.5 - 1.6];
    this.run(f.motion, [{ transform: move([0, 0]) }, { transform: move(hop) }, { transform: move(off) }], {
      duration: f.kind === 'cav' ? 300 : rand(330, 430), easing: 'ease-in', fill: 'forwards',
    }, false).then((finished) => {
      if (finished && this.engaged.has(f)) this.swing(f, dir, off);
    });
  }

  private swing(f: BattleFigure, dir: Point, off: Point): void {
    if (!this.fighting || !f.motion.isConnected) return;
    const previous = this.animationsOf(f);
    const reach = this.local(f, [dir[0] * 6, dir[1] * 6]);
    const back = this.local(f, [-dir[0] * 3, -dir[1] * 3]);
    this.run(f.motion, [
      { transform: `${move(off)} rotate(0deg)` },
      { transform: `${move([off[0] + back[0], off[1] + back[1]])} rotate(-9deg)`, offset: 0.4, easing: 'ease-in' },
      { transform: `${move([off[0] + reach[0], off[1] + reach[1]])} rotate(14deg)`, offset: 0.62, easing: 'ease-out' },
      { transform: `${move(off)} rotate(0deg)` },
    ], { duration: rand(300, 520), fill: 'forwards' }, false).then((finished) => {
      if (finished && this.engaged.has(f)) this.swing(f, dir, off);
    });
    this.cancel(previous);
  }

  /** Map-unit vector → the figure's own (scaled, possibly mirrored) coordinates. */
  private local(f: BattleFigure, v: Point): Point {
    return [(v[0] / f.scale) * (f.faceLeft ? -1 : 1), v[1] / f.scale];
  }

  private worldOffset(f: BattleFigure, off: Point): Point {
    return [f.pos[0] + off[0] * f.scale * (f.faceLeft ? -1 : 1), f.pos[1] + off[1] * f.scale];
  }

  private stopMotion(f: BattleFigure): void {
    this.cancel(this.animationsOf(f));
  }

  private animationsOf(f: BattleFigure): Animation[] {
    return [...this.running].filter((a) => (a.effect as KeyframeEffect).target === f.motion);
  }

  private cancel(animations: Animation[]): void {
    for (const a of animations) {
      this.running.delete(a);
      a.cancel();
    }
  }

  // --------------------------------------------------------------- helpers

  private add<K extends keyof SVGElementTagNameMap>(
    parent: SVGElement, tag: K, attrs: Record<string, string | number>,
  ): SVGElementTagNameMap[K] {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    parent.appendChild(el);
    return el;
  }

  /** Play an animation; resolves true when it finished, false when it was cancelled. */
  private run(el: Element, frames: Keyframe[], opts: KeyframeAnimationOptions, removeAfter = this.isEffect(el)): Promise<boolean> {
    const anim = el.animate(frames, opts);
    this.running.add(anim);
    return anim.finished.then(
      () => {
        // A forwards fill keeps the pose, so it has to stay cancellable.
        if (opts.fill !== 'forwards') this.running.delete(anim);
        if (removeAfter) el.remove();
        return true;
      },
      () => {
        this.running.delete(anim);
        return false;
      },
    );
  }

  /** The trampled earth stays until `clear()`; all other effects end with their animation. */
  private isEffect(el: Element): boolean {
    return el.tagName !== 'g';
  }

  private after(ms: number, fn: () => void): void {
    const id = window.setTimeout(() => {
      this.timers.delete(id);
      fn();
    }, ms);
    this.timers.add(id);
  }

  private wait(ms: number): Promise<void> {
    return new Promise((r) => window.setTimeout(r, ms));
  }
}

const move = (p: Point) => `translate(${p[0].toFixed(2)}px,${p[1].toFixed(2)}px)`;
