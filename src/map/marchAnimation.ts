/**
 * Attacking figurines: march to the border in a column, deploy into battle order,
 * and later walk home or into the conquered territory.
 */
import {
  battleFormation,
  clashFrame,
  clashRouteT,
  easeInOut,
  easeOut,
  FRONT_DEPTH,
  lerpPoint,
  polylineLength,
  tween,
} from './battleFormation';
import type { BattleFigure, BattleFx } from './battleFx';
import type { Point } from './types';
import { pointAlongPolyline } from './marchRoute';
import { BATTLE_LINE_FIG_CAP, buildMarchFigureMarkup, type UnitKind } from './units';

const DEPLOY_MS = 620;
const WALK_MS = 1150;
/** Distance between two ranks of the marching column. */
const COLUMN_GAP = 13;

const SCALE: Record<UnitKind, number> = { inf: 2.3, cav: 2.4, can: 2.25 };

interface MarchFig {
  el: SVGGElement;
  kind: UnitKind;
  pos: Point;
  faceLeft: boolean;
}

/** Figure state lives here rather than being parsed back out of the transform attribute. */
const figures = new WeakMap<SVGGElement, MarchFig>();

const figsOf = (layer: SVGGElement): MarchFig[] =>
  [...layer.querySelectorAll<SVGGElement>('.march-fig')].map((el) => figures.get(el)!).filter(Boolean);

function createFig(kind: UnitKind): MarchFig {
  const el = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  el.classList.add('march-fig');
  el.innerHTML = buildMarchFigureMarkup(kind);
  el.querySelector('.unit-fig')!.setAttribute('transform', `scale(${SCALE[kind]}) translate(0,-4.8)`);
  const fig: MarchFig = { el, kind, pos: [0, 0], faceLeft: false };
  figures.set(el, fig);
  return fig;
}

function place(fig: MarchFig, pos: Point, faceLeft: boolean, opacity = 1): void {
  fig.pos = pos;
  fig.faceLeft = faceLeft;
  fig.el.setAttribute('transform', `translate(${pos[0].toFixed(1)},${pos[1].toFixed(1)}) scale(${faceLeft ? -1 : 1},1)`);
  fig.el.setAttribute('opacity', opacity.toFixed(2));
}

function setIdle(figs: MarchFig[], idle: boolean): void {
  for (const f of figs) f.el.querySelector('.unit-fig')?.classList.toggle('idle', idle);
}

/** Figures further south are drawn on top. */
function sortByDepth(layer: SVGGElement, figs: MarchFig[]): void {
  for (const f of [...figs].sort((a, b) => a.pos[1] - b.pos[1])) layer.appendChild(f.el);
}

/** The attackers as seen by the battle effects. */
export function marchFigures(layer: SVGGElement): BattleFigure[] {
  return figsOf(layer).map((f) => ({
    el: f.el,
    motion: f.el.querySelector<SVGGElement>('.unit-motion')!,
    kind: f.kind,
    pos: f.pos,
    scale: SCALE[f.kind],
    faceLeft: f.faceLeft,
  }));
}

/** Close ranks after losses. Survivors keep their figure; only the capped display is topped up. */
export async function reformMarchLine(layer: SVGGElement, route: Point[], engaged: number): Promise<void> {
  const figs = figsOf(layer);
  const want = Math.min(BATTLE_LINE_FIG_CAP, engaged);
  while (figs.length > want) figs.pop()!.el.remove();
  const frame = clashFrame(route);
  while (figs.length < want) {
    const fig = createFig('inf');
    const back = FRONT_DEPTH * 3;
    place(fig, [frame.clash[0] - frame.fwd[0] * back, frame.clash[1] - frame.fwd[1] * back], frame.fwd[0] < 0, 0);
    layer.appendChild(fig.el);
    figs.push(fig);
  }
  if (!figs.length) return;
  const layout = battleFormation(figs.map((f) => f.kind), frame, 'attacker');
  const starts = figs.map((f) => f.pos);
  await tween(380, (u) => {
    figs.forEach((f, i) => place(f, lerpPoint(starts[i], layout.positions[i], easeInOut(u)), layout.faceLeft));
  });
  sortByDepth(layer, figs);
}

export async function runMarchAnimation(
  layer: SVGGElement,
  route: Point[],
  kinds: UnitKind[],
  color: string,
  fx: BattleFx,
  /** Called when the column arrives; the defenders line up while the attackers deploy. */
  onArrive?: () => Promise<void>,
): Promise<void> {
  layer.replaceChildren();
  if (!kinds.length || route.length < 2) return;
  layer.classList.add('march-layer');
  layer.style.color = color;

  // Cavalry leads the column, cannons bring up the rear.
  const figs = kinds.map(createFig);
  for (const f of figs) layer.appendChild(f.el);
  const order: Record<UnitKind, number> = { cav: 0, inf: 1, can: 2 };
  const column = [...figs].sort((a, b) => order[a.kind] - order[b.kind]);

  const frame = clashFrame(route);
  const faceLeft = frame.fwd[0] < 0;
  const length = polylineLength(route);
  const stop = Math.max(0, length * clashRouteT(route) - FRONT_DEPTH - 8);
  const ms = Math.min(1900, 950 + stop * 6);
  let nextDust = 0;

  await tween(ms, (u) => {
    const head = stop * easeInOut(u);
    column.forEach((fig, i) => {
      const d = head - Math.floor(i / 2) * COLUMN_GAP;
      const base = pointAlongPolyline(route, length ? Math.max(0, d) / length : 0);
      const side = i === column.length - 1 && i % 2 === 0 ? 0 : i % 2 ? 6 : -6;
      place(
        fig,
        [base[0] + frame.lat[0] * side, base[1] + frame.lat[1] * side],
        faceLeft,
        Math.max(0, Math.min(1, (d + 6) / 12)),
      );
    });
    if (u * ms > nextDust && u < 0.95) {
      nextDust += 130;
      const fig = column[Math.floor(Math.random() * Math.min(column.length, 8))];
      if (Number(fig.el.getAttribute('opacity')) > 0.5) fx.dust(fig.pos);
    }
  });

  const layout = battleFormation(kinds, frame, 'attacker');
  const starts = figs.map((f) => f.pos);
  const alpha = figs.map((f) => Number(f.el.getAttribute('opacity')));
  await Promise.all([
    onArrive?.(),
    tween(DEPLOY_MS, (u) => {
      const e = easeOut(u);
      figs.forEach((f, i) =>
        place(f, lerpPoint(starts[i], layout.positions[i], e), layout.faceLeft, alpha[i] + (1 - alpha[i]) * Math.min(1, u * 2)),
      );
    }),
  ]);
  sortByDepth(layer, figs);
  setIdle(figs, true);
}

/**
 * Walk along the route from the battle line to one of its ends, easing each figure from
 * where it stands now into its slot of a loose block.
 */
async function walkTo(layer: SVGGElement, route: Point[], endT: 0 | 1, fadeOut: boolean): Promise<void> {
  const figs = figsOf(layer);
  if (!figs.length || route.length < 2) return;
  setIdle(figs, false);
  const frame = clashFrame(route);
  const startT = clashRouteT(route);
  const origin = pointAlongPolyline(route, startT);
  const faceLeft = endT === 1 ? frame.fwd[0] < 0 : frame.fwd[0] > 0;
  const cols = Math.max(1, Math.ceil(Math.sqrt(figs.length * 1.6)));
  const rows = Math.ceil(figs.length / cols);
  const from = figs.map((f): Point => [f.pos[0] - origin[0], f.pos[1] - origin[1]]);
  const to = figs.map((_, i): Point => [((i % cols) - (cols - 1) / 2) * 13, (Math.floor(i / cols) - (rows - 1) / 2) * 11]);

  await tween(WALK_MS, (u) => {
    const e = easeInOut(u);
    const base = pointAlongPolyline(route, startT + (endT - startT) * e);
    const opacity = fadeOut ? 1 - Math.max(0, (u - 0.75) / 0.25) : 1;
    figs.forEach((f, i) => {
      const off = lerpPoint(from[i], to[i], e);
      place(f, [base[0] + off[0], base[1] + off[1]], faceLeft, opacity);
    });
  });
  sortByDepth(layer, figs);
  setIdle(figs, true);
}

/** Survivors walk back home. */
export async function runRetreatAnimation(layer: SVGGElement, route: Point[]): Promise<void> {
  await walkTo(layer, route, 0, true);
  layer.replaceChildren();
  layer.classList.remove('march-layer');
}

/** Winners march from the border into the conquered territory. */
export async function runOccupationMarch(layer: SVGGElement, route: Point[]): Promise<void> {
  await walkTo(layer, route, 1, false);
}

