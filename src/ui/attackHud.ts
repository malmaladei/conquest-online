/**
 * Floating "Attack" control beside the army badge on hover (screen space).
 */
import type { TerritoryId } from '../data/world';

export interface AttackHudHandlers {
  onAttack: (from: TerritoryId) => void;
}

/** Offset from badge anchor in screen pixels (to the right of the counter). */
const BTN_OFFSET = { x: 22, y: -14 };

export class AttackHud {
  readonly el: HTMLButtonElement;
  private visibleFor: TerritoryId | null = null;
  /** True while the pointer is over the button (map hover would otherwise hide it). */
  pinned = false;

  constructor(parent: HTMLElement, private handlers: AttackHudHandlers) {
    this.el = document.createElement('button');
    this.el.type = 'button';
    this.el.className = 'territory-attack-btn';
    this.el.textContent = '⚔ Attack';
    this.el.hidden = true;
    parent.appendChild(this.el);
    // Fire on click (not pointerdown): hiding the button mid-press would retarget the click to the map.
    this.el.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const from = this.visibleFor;
      if (from) this.handlers.onAttack(from);
    });
    this.el.addEventListener('pointerenter', () => {
      this.pinned = true;
    });
    this.el.addEventListener('pointerleave', () => {
      this.pinned = false;
    });
  }

  hide(): void {
    this.visibleFor = null;
    this.el.hidden = true;
  }

  showFor(id: TerritoryId, screenX: number, screenY: number, scale = 1): void {
    this.visibleFor = id;
    this.el.hidden = false;
    const s = Math.max(1, Math.min(2.35, scale));
    this.el.style.transform = `scale(${s})`;
    this.el.style.transformOrigin = '0 50%';
    const ox = BTN_OFFSET.x * s;
    const oy = BTN_OFFSET.y * s;
    this.el.style.left = `${screenX + ox}px`;
    this.el.style.top = `${screenY + oy}px`;
  }
}
