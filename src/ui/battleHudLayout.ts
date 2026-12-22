/** Below this width the panel can't sit beside the battle (same breakpoint as style.css). */
const NARROW = 760;
/** Board options sit at the bottom edge on narrow screens. */
const CONTROLS_HEIGHT = 72;

/**
 * Pin the battle modal beside the clash (dice live inside the modal).
 */
export function layoutBattleHud(
  host: HTMLElement,
  anchor: { x: number; y: number },
  panel: HTMLElement,
  /** Pixels to keep free on each side of the clash so the panel doesn't cover the fighting. */
  clearance = 0,
): void {
  const edge = 12;
  if (!panel.classList.contains('open') || panel.childElementCount === 0) return;

  if (host.clientWidth < NARROW) {
    // No room beside the battle: dock to the half of the screen where nothing is happening.
    const low = anchor.y < host.clientHeight / 2;
    const top = low ? host.clientHeight - panel.offsetHeight - CONTROLS_HEIGHT : edge;
    panel.style.left = `${(host.clientWidth - panel.offsetWidth) / 2}px`;
    panel.style.top = `${Math.max(edge, top)}px`;
    panel.style.transform = 'none';
    return;
  }

  const colW = panel.offsetWidth || 280;
  const room = Math.max(anchor.x, host.clientWidth - anchor.x) - colW - edge;
  const sideGap = Math.max(40, Math.min(room, Math.max(132, clearance)));

  const placeRight = anchor.x + sideGap + colW <= host.clientWidth - edge;
  const baseX = placeRight ? anchor.x + sideGap : anchor.x - sideGap;
  const tx = placeRight ? '0' : '-100%';

  const panelH = panel.offsetHeight || 120;
  const y = Math.max(edge, Math.min(host.clientHeight - panelH - edge, anchor.y - panelH / 2));

  panel.style.left = `${baseX}px`;
  panel.style.top = `${y}px`;
  panel.style.transform = `translate(${tx}, 0)`;
}
