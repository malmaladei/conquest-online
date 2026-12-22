/**
 * Wandering miniature armies with real collision handling.
 *
 * Every unit walks along a slowly drifting heading (no waypoints, so no
 * orbiting) and reacts to what is in front of it:
 *  - territory polygon (land borders AND coastlines): hard wall -> turn around,
 *  - fort / army counter badge: keep-out circle -> veer away,
 *  - territory name label: keep-out rectangle (measured from the real <text>),
 *  - other units of the same territory: sidestep, sometimes wait to let them pass.
 *
 * Positions are the unit's FEET in map coordinates. Sprites are never rotated
 * (feet always point south); they are only mirrored to face the walking direction.
 */

import type { TerritoryId } from '../data/world';
import type { GeneratedTerritory, Point } from './types';
import { battleFormation, easeInOut, FRONT_DEPTH, lerpPoint, tween, type ClashFrame } from './battleFormation';
import type { BattleFigure } from './battleFx';
import { BATTLE_LINE_FIG_CAP, buildMarchFigureMarkup, unitHash, type UnitKind } from './units';

function kindFromEl(el: SVGGElement): UnitKind {
  if (el.classList.contains('unit-cav')) return 'cav';
  if (el.classList.contains('unit-can')) return 'can';
  return 'inf';
}

// ---------------------------------------------------------------------------
// Sprite geometry (symbol-local units, see the <symbol>s in symbols.ts)
// ---------------------------------------------------------------------------

interface KindGeometry {
  /** Point in the symbol that touches the ground (pivot for scale + mirror). */
  footX: number;
  footY: number;
  /** Half width of the solid body, used for walls and spacing. */
  halfW: number;
  /** Height from feet to head, used for spacing between units. */
  height: number;
  /** Full sprite outline incl. musket / lance tip and shadow (badge + label checks). */
  bounds: { x0: number; x1: number; y0: number; y1: number };
  /** Base size multiplier (before the zoom-dependent symbol scale). */
  base: number;
  /** Walking speed in map units per second. */
  speed: number;
  /** Range of seconds spent standing still when a unit takes a break. */
  rest: [number, number];
}

const KIND: Record<UnitKind, KindGeometry> = {
  inf: {
    footX: 0, footY: 4.8, halfW: 2.4, height: 8.2, base: 2.15, speed: 6, rest: [0.8, 2.6],
    bounds: { x0: -3.7, x1: 4.7, y0: -3.4, y1: 5.5 },
  },
  cav: {
    footX: 0.4, footY: 5.0, halfW: 5.0, height: 9.6, base: 2.25, speed: 11, rest: [0.6, 2.0],
    bounds: { x0: -5.4, x1: 6.6, y0: -5.4, y1: 6.5 },
  },
  can: {
    footX: 0.8, footY: 4.6, halfW: 5.0, height: 4.6, base: 2.1, speed: 3.5, rest: [2.0, 5.0],
    bounds: { x0: -5.5, x1: 7.4, y0: 0.4, y1: 5.8 },
  },
};

/** Extra boost on top of the badge symbol scale (the map is usually fit small). */
const UNIT_BOOST = 1.25;
/** Fort stone radius in badge-local units (fort symbol r=15.5 plus its shadow). */
const BADGE_R = 17;
/** Breathing room around the name label (map units, before symbol scale). */
const LABEL_PAD = 2;
/** Grid resolution of the walkable mask (map units per cell). */
const MASK_CELL = 1.5;

// ---------------------------------------------------------------------------
// Walkable mask: territory polygon rasterised once per territory
// ---------------------------------------------------------------------------

interface WalkMask {
  x0: number;
  y0: number;
  w: number;
  h: number;
  data: Uint8Array;
}

/** Territory paths only use absolute M / L / Z (see build-geometry.ts). */
function parseRings(d: string): Point[][] {
  const rings: Point[][] = [];
  for (const part of d.split('M')) {
    if (!part.trim()) continue;
    const ring = part
      .replace(/Z/gi, '')
      .split('L')
      .map((p) => p.split(',').map(Number) as Point)
      .filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
    if (ring.length >= 3) rings.push(ring);
  }
  return rings;
}

/**
 * Scanline fill (even-odd) of one territory into the shared world grid, so
 * islands and every coastline bay are exact. Cells store territory index + 1
 * (0 = sea).
 */
function fillTerritory(grid: WalkMask, t: GeneratedTerritory, value: number): void {
  const { minY, maxY } = t.bbox;
  const { x0, y0, w, h, data } = grid;
  const edges: [number, number, number, number][] = [];
  for (const ring of parseRings(t.path)) {
    for (let i = 0; i < ring.length; i++) {
      const [ax, ay] = ring[i];
      const [bx, by] = ring[(i + 1) % ring.length];
      if (ay !== by) edges.push([ax, ay, bx, by]);
    }
  }
  const xs: number[] = [];
  const r0 = Math.max(0, Math.floor((minY - y0) / MASK_CELL));
  const r1 = Math.min(h - 1, Math.ceil((maxY - y0) / MASK_CELL));
  for (let r = r0; r <= r1; r++) {
    const y = y0 + (r + 0.5) * MASK_CELL;
    xs.length = 0;
    for (const [ax, ay, bx, by] of edges) {
      if (ay <= y !== by <= y) xs.push(ax + ((y - ay) * (bx - ax)) / (by - ay));
    }
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const c0 = Math.max(0, Math.ceil((xs[i] - x0) / MASK_CELL - 0.5));
      const c1 = Math.min(w - 1, Math.floor((xs[i + 1] - x0) / MASK_CELL - 0.5));
      if (c1 >= c0) data.fill(value, r * w + c0, r * w + c1 + 1);
    }
  }
}

/** One grid for the whole world: which territory (if any) owns each cell. */
function buildWorldGrid(territories: readonly GeneratedTerritory[]): WalkMask {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const t of territories) {
    minX = Math.min(minX, t.bbox.minX);
    minY = Math.min(minY, t.bbox.minY);
    maxX = Math.max(maxX, t.bbox.maxX);
    maxY = Math.max(maxY, t.bbox.maxY);
  }
  const w = Math.ceil((maxX - minX) / MASK_CELL) + 1;
  const h = Math.ceil((maxY - minY) / MASK_CELL) + 1;
  const grid: WalkMask = { x0: minX, y0: minY, w, h, data: new Uint8Array(w * h) };
  territories.forEach((t, i) => fillTerritory(grid, t, i + 1));
  return grid;
}

/** Territory index + 1 at a point, 0 for sea / off-map. */
function ownerAt(m: WalkMask, x: number, y: number): number {
  const c = Math.floor((x - m.x0) / MASK_CELL);
  const r = Math.floor((y - m.y0) / MASK_CELL);
  if (c < 0 || r < 0 || c >= m.w || r >= m.h) return 0;
  return m.data[r * m.w + c];
}

// ---------------------------------------------------------------------------
// Agents
// ---------------------------------------------------------------------------

/** Small seeded RNG so every territory behaves differently but reproducibly. */
function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface UnitAgent {
  el: SVGGElement;
  geo: KindGeometry;
  /** Feet position in map units. */
  x: number;
  y: number;
  heading: number;
  /** Current curvature of the walk (rad/s), drifts randomly. */
  turnRate: number;
  /** Seconds left standing still (0 = walking). */
  rest: number;
  /** Seconds until the next possible break. */
  walkFor: number;
  /** Blocks a new avoidance decision right after one (prevents flip-flopping). */
  cooldown: number;
  faceLeft: boolean;
  /** Last known good spot; used to recover if a zoom change leaves a unit stuck. */
  homeX: number;
  homeY: number;
  /** Per-territory size factor (< 1 when the territory is too small for full-size units). */
  fit: number;
}

/** Size steps tried when a territory can't hold all of its units at full size. */
const FIT_STEPS = [1, 0.8, 0.65, 0.5, 0.4];
/** Re-measure labels this often (web fonts can arrive late and widen the text). */
const LABEL_REMEASURE_S = 1.5;

interface TerritoryRun {
  id: TerritoryId;
  /** Badge centre (also the origin of the name label), not necessarily on land. */
  anchor: Point;
  /** Value of this territory in the world grid (index + 1). */
  own: number;
  layer: SVGGElement;
  label: SVGTextElement | null;
  /** Label keep-out rectangle in map units (null until it could be measured). */
  labelBox: { x0: number; x1: number; y0: number; y1: number } | null;
  agents: UnitAgent[];
  rng: () => number;
  /** Seconds until the next paint-order (y) sort. */
  sortIn: number;
}

export class UnitMotionEngine {
  private runs: TerritoryRun[] = [];
  private sym = 1;
  private raf = 0;
  private lastT = 0;
  private running = false;
  /** Battle overlay active — do not restart wandering after a camera suspend. */
  private battleFrozen = false;
  private labelsIn = LABEL_REMEASURE_S;
  private world: WalkMask;
  private ownIndex = new Map<TerritoryId, number>();

  /** Display size of a unit (symbol units -> map units). */
  private scaleOf(a: UnitAgent): number {
    return a.geo.base * this.sym * UNIT_BOOST * a.fit;
  }

  constructor(territories: readonly GeneratedTerritory[]) {
    this.world = buildWorldGrid(territories);
    territories.forEach((t, i) => this.ownIndex.set(t.id, i + 1));
    // Label widths change once the web font has loaded.
    document.fonts?.ready.then(() => this.measureLabels());
  }

  clear(): void {
    this.stop();
    this.runs = [];
  }

  /**
   * Keep figurines where the occupation march left them (unwrap `.march-fig` shells).
   */
  adoptOccupyingArmy(
    territory: GeneratedTerritory,
    layer: SVGGElement,
    label: SVGTextElement | null,
    badgeAt: Point,
  ): void {
    const idx = this.runs.findIndex((r) => r.id === territory.id);
    if (idx >= 0) this.runs.splice(idx, 1);

    const run: TerritoryRun = {
      id: territory.id,
      anchor: badgeAt,
      own: this.ownIndex.get(territory.id)!,
      layer,
      label,
      labelBox: null,
      agents: [],
      rng: mulberry32(Math.floor(unitHash(territory.id, 7) * 2 ** 32)),
      sortIn: 0,
    };
    this.measureLabel(run);

    const parseTranslate = (transform: string | null): Point => {
      if (!transform) return [territory.anchor[0], territory.anchor[1]];
      const m = transform.match(/translate\(\s*([-\d.]+)[,\s]+([-\d.]+)/);
      if (m) return [parseFloat(m[1]), parseFloat(m[2])];
      return [territory.anchor[0], territory.anchor[1]];
    };

    for (const wrap of [...layer.querySelectorAll<SVGGElement>('.march-fig')]) {
      const el = wrap.querySelector<SVGGElement>('.unit-fig');
      if (!el) {
        wrap.remove();
        continue;
      }
      const [x, y] = parseTranslate(wrap.getAttribute('transform'));
      const faceLeft = wrap.getAttribute('transform')?.includes('-1,1') ?? false;
      layer.appendChild(el);
      wrap.remove();
      el.classList.add('idle');
      run.agents.push({
        el,
        geo: KIND[kindFromEl(el)],
        x,
        y,
        heading: 0,
        turnRate: 0,
        rest: 1e9,
        walkFor: 1e9,
        cooldown: 0,
        faceLeft,
        homeX: x,
        homeY: y,
        fit: 1,
      });
    }

    this.runs.push(run);
    for (const a of run.agents) {
      this.setResting(a, true);
      this.applyTransform(a);
    }
    this.sortPaintOrder(run);
  }

  /** Swap figurines on one territory without touching the rest of the board. */
  replaceTerritory(
    territory: GeneratedTerritory,
    layer: SVGGElement,
    armies: number,
    label: SVGTextElement | null,
    badgeAt: Point,
    wanderCenter?: Point,
  ): void {
    const idx = this.runs.findIndex((r) => r.id === territory.id);
    if (idx >= 0) this.runs.splice(idx, 1);
    if (armies > 0) this.addTerritory(territory, layer, armies, label, badgeAt, wanderCenter);
  }

  /** Stop wander simulation while the camera animates (keeps zoom on the compositor). */
  suspend(): void {
    this.stop();
  }

  resume(): void {
    if (!this.battleFrozen) this.start();
  }

  /** Pause wandering (battle phase). */
  freeze(): void {
    this.battleFrozen = true;
    this.stop();
    for (const run of this.runs) {
      for (const a of run.agents) {
        a.rest = 1e9;
        a.walkFor = 1e9;
        this.setResting(a, true);
      }
    }
  }

  /** The figures of a territory as seen by the battle effects. */
  battleFigures(territoryId: TerritoryId): BattleFigure[] {
    const run = this.runs.find((r) => r.id === territoryId);
    if (!run) return [];
    return run.agents.map((a) => ({
      el: a.el,
      motion: a.el.querySelector<SVGGElement>('.unit-motion')!,
      kind: kindFromEl(a.el),
      pos: [a.x, a.y],
      scale: this.scaleOf(a),
      faceLeft: a.faceLeft,
    }));
  }

  /** Forget figures that fell in battle (their elements are removed by the effects). */
  removeFigures(territoryId: TerritoryId, els: ReadonlySet<Element>): void {
    const run = this.runs.find((r) => r.id === territoryId);
    if (run) run.agents = run.agents.filter((a) => !els.has(a.el));
  }

  /** Resume wandering after combat UI finishes. */
  unfreeze(): void {
    this.battleFrozen = false;
    for (const run of this.runs) {
      for (const a of run.agents) {
        a.rest = 0;
        a.walkFor = 2 + run.rng() * 4;
        this.setResting(a, false);
      }
    }
    this.start();
  }

  /**
   * Defenders take up battle order at the border, or close ranks after losses. Large garrisons
   * show a capped number of figures, so `armies` tops the line up again while reserves last.
   */
  async formDefenderLine(territoryId: TerritoryId, frame: ClashFrame, ms: number, armies?: number): Promise<void> {
    const run = this.runs.find((r) => r.id === territoryId);
    if (!run || run.agents.length === 0) return;
    this.stop();

    const want = Math.min(BATTLE_LINE_FIG_CAP, armies ?? 0);
    while (run.agents.length < want) {
      const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      g.innerHTML = buildMarchFigureMarkup('inf');
      const el = g.firstElementChild as SVGGElement;
      run.layer.appendChild(el);
      const back = FRONT_DEPTH * 3;
      const x = frame.clash[0] + frame.fwd[0] * back;
      const y = frame.clash[1] + frame.fwd[1] * back;
      run.agents.push({ ...run.agents[0], el, geo: KIND.inf, x, y, homeX: x, homeY: y });
    }

    for (const a of run.agents) {
      // Spawning may have hidden or shrunk figures in a crowded territory; the battle line has room.
      a.el.style.removeProperty('display');
      a.fit = 1;
      a.rest = 1e9;
      this.setResting(a, ms < 500);
    }
    const layout = battleFormation(run.agents.map((a) => kindFromEl(a.el)), frame, 'defender');
    const starts = run.agents.map((a) => [a.x, a.y] as Point);
    const agents = run.agents;
    await tween(ms, (u) => {
      const e = easeInOut(u);
      agents.forEach((a, i) => {
        [a.x, a.y] = lerpPoint(starts[i], layout.positions[i], e);
        a.faceLeft = layout.faceLeft;
        this.applyTransform(a);
      });
      this.sortPaintOrder(run);
    });
    for (const a of agents) this.setResting(a, true);
  }

  /** Called when the zoom settles: units, badge and labels all scale together. */
  setSymbolScale(s: number): void {
    this.sym = s;
    this.measureLabels();
    for (const run of this.runs) for (const a of run.agents) this.applyTransform(a);
  }

  /** `badgeAt` is where badge + label are drawn (offshore for small islands). */
  addTerritory(
    territory: GeneratedTerritory,
    layer: SVGGElement,
    _armies: number,
    label: SVGTextElement | null,
    badgeAt: Point,
    wanderCenter?: Point,
  ): void {
    const run: TerritoryRun = {
      id: territory.id,
      anchor: badgeAt,
      own: this.ownIndex.get(territory.id)!,
      layer,
      label,
      labelBox: null,
      agents: [],
      rng: mulberry32(Math.floor(unitHash(territory.id, 7) * 2 ** 32)),
      sortIn: 0,
    };
    this.measureLabel(run);
    this.runs.push(run);

    const home = wanderCenter ?? [territory.anchor[0], territory.anchor[1]];
    const all: UnitAgent[] = [];
    layer.querySelectorAll<SVGGElement>('.unit-fig').forEach((el) => {
      const heading = run.rng() * Math.PI * 2;
      all.push({
        el,
        geo: KIND[kindFromEl(el)],
        x: home[0],
        y: home[1],
        heading,
        turnRate: 0,
        rest: 0,
        walkFor: 2 + run.rng() * 6,
        cooldown: 0,
        faceLeft: Math.cos(heading) < 0,
        homeX: home[0],
        homeY: home[1],
        fit: 1,
      });
    });

    // Largest size at which every unit gets its own free spot. Tiny territories
    // (Iceland, Central America…) get smaller figures instead of a pile-up.
    let placed = false;
    for (const fit of FIT_STEPS) {
      run.agents = [];
      placed = true;
      for (const a of all) {
        a.fit = fit;
        if (!this.spawn(run, a, territory.bbox, true)) {
          placed = false;
          break;
        }
        run.agents.push(a);
      }
      if (placed) break;
    }
    if (!placed) {
      // Still too crowded at the smallest size: units may touch (they spread out
      // while walking); whatever can't even avoid the badge/label stays hidden.
      run.agents = [];
      for (const a of all) {
        a.fit = FIT_STEPS[FIT_STEPS.length - 1];
        if (this.spawn(run, a, territory.bbox, false)) run.agents.push(a);
        else a.el.style.display = 'none';
      }
    }
    for (const a of run.agents) this.applyTransform(a);
    this.sortPaintOrder(run);
  }

  start(): void {
    if (this.running || this.runs.length === 0) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    this.running = true;
    this.lastT = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  // -------------------------------------------------------------------------
  // Keep-out zones
  // -------------------------------------------------------------------------

  private measureLabels(): void {
    for (const run of this.runs) this.measureLabel(run);
  }

  /** Label lives in a sym-scale group whose origin is the anchor, so bbox * sym + anchor. */
  private measureLabel(run: TerritoryRun): void {
    if (!run.label) return;
    let bb: DOMRect;
    try {
      bb = run.label.getBBox();
    } catch {
      return;
    }
    if (!bb.width) return;
    const [ax, ay] = run.anchor;
    const s = this.sym;
    run.labelBox = {
      x0: ax + (bb.x - LABEL_PAD) * s,
      x1: ax + (bb.x + bb.width + LABEL_PAD) * s,
      y0: ay + (bb.y - LABEL_PAD) * s,
      y1: ay + (bb.y + bb.height + LABEL_PAD) * s,
    };
  }

  /**
   * Walls for a unit standing at feet (x, y):
   *  - the feet must stand on this territory's own land (coasts + borders stop walking),
   *  - the rest of the sprite may hang out over the SEA (no clipping at a coast),
   *    but never over a neighbouring territory.
   */
  private onTerritory(run: TerritoryRun, a: UnitAgent, x: number, y: number): boolean {
    const m = this.world;
    const own = run.own;
    const hw = a.geo.halfW * this.scaleOf(a);
    if (ownerAt(m, x, y) !== own || ownerAt(m, x - hw, y) !== own || ownerAt(m, x + hw, y) !== own) return false;
    const r = this.spriteRect(a, x, y);
    const xm = (r.x0 + r.x1) / 2;
    const ym = (r.y0 + r.y1) / 2;
    const samples: Point[] = [
      [r.x0, r.y0], [xm, r.y0], [r.x1, r.y0],
      [r.x0, ym], [r.x1, ym],
      [r.x0, r.y1], [xm, r.y1], [r.x1, r.y1],
    ];
    for (const [sx, sy] of samples) {
      const o = ownerAt(m, sx, sy);
      if (o !== 0 && o !== own) return false;
    }
    return true;
  }

  /** Feet on own land (used for recovery and spawn fallbacks). */
  private feetOnOwnLand(run: TerritoryRun, x: number, y: number): boolean {
    return ownerAt(this.world, x, y) === run.own;
  }

  /** Sprite outline in map units at feet (x, y), respecting the current mirror. */
  private spriteRect(a: UnitAgent, x: number, y: number) {
    const s = this.scaleOf(a);
    const { x0, x1, y0, y1 } = a.geo.bounds;
    const fx = a.geo.footX;
    const left = a.faceLeft ? -(x1 - fx) : x0 - fx;
    const right = a.faceLeft ? -(x0 - fx) : x1 - fx;
    return {
      x0: x + left * s,
      x1: x + right * s,
      y0: y + (y0 - a.geo.footY) * s,
      y1: y + (y1 - a.geo.footY) * s,
    };
  }

  /** How far the sprite reaches into the fort / counter badge circle (0 = clear). */
  private badgePen(run: TerritoryRun, a: UnitAgent, x: number, y: number): number {
    const r = this.spriteRect(a, x, y);
    const [cx, cy] = run.anchor;
    const nx = Math.max(r.x0, Math.min(cx, r.x1));
    const ny = Math.max(r.y0, Math.min(cy, r.y1));
    return Math.max(0, BADGE_R * this.sym - Math.hypot(cx - nx, cy - ny));
  }

  /** Overlap of the sprite with the territory name (0 = clear). */
  private labelPen(run: TerritoryRun, a: UnitAgent, x: number, y: number): number {
    const b = run.labelBox;
    if (!b) return 0;
    const r = this.spriteRect(a, x, y);
    const ox = Math.min(r.x1, b.x1) - Math.max(r.x0, b.x0);
    const oy = Math.min(r.y1, b.y1) - Math.max(r.y0, b.y0);
    return ox > 0 && oy > 0 ? Math.min(ox, oy) : 0;
  }

  /**
   * Overlap with other units. Spacing is an ellipse: wide sideways, shallow in
   * depth, so units can stand "behind" each other like on a tabletop.
   */
  private peerPen(run: TerritoryRun, a: UnitAgent, x: number, y: number): number {
    let pen = 0;
    const sa = this.scaleOf(a);
    for (const o of run.agents) {
      if (o === a) continue;
      const so = this.scaleOf(o);
      const rx = a.geo.halfW * sa + o.geo.halfW * so;
      const ry = (a.geo.height * sa + o.geo.height * so) * 0.32;
      const nx = (x - o.x) / rx;
      const ny = (y - o.y) / ry;
      const d = Math.hypot(nx, ny);
      if (d < 1) pen += (1 - d) * rx;
    }
    return pen;
  }

  private obstaclePen(run: TerritoryRun, a: UnitAgent, x: number, y: number): number {
    return this.badgePen(run, a, x, y) + this.labelPen(run, a, x, y);
  }

  // -------------------------------------------------------------------------
  // Spawning
  // -------------------------------------------------------------------------

  /**
   * Random free spot on this territory's land, clear of badge and label.
   * `strict` additionally requires no contact with already placed units.
   */
  private spawn(run: TerritoryRun, a: UnitAgent, bbox: GeneratedTerritory['bbox'], strict: boolean): boolean {
    for (let i = 0; i < 400; i++) {
      const x = bbox.minX + run.rng() * (bbox.maxX - bbox.minX);
      const y = bbox.minY + run.rng() * (bbox.maxY - bbox.minY);
      if (!this.onTerritory(run, a, x, y)) continue;
      if (this.obstaclePen(run, a, x, y) > 0) continue;
      if (strict && this.peerPen(run, a, x, y) > 0) continue;
      a.x = a.homeX = x;
      a.y = a.homeY = y;
      return true;
    }
    return false;
  }

  // -------------------------------------------------------------------------
  // Simulation
  // -------------------------------------------------------------------------

  private frame = (t: number): void => {
    if (!this.running) return;
    const dt = Math.min(0.05, (t - this.lastT) / 1000);
    this.lastT = t;
    this.labelsIn -= dt;
    if (this.labelsIn <= 0) {
      this.labelsIn = LABEL_REMEASURE_S;
      this.measureLabels();
    }
    for (const run of this.runs) {
      for (const a of run.agents) this.stepAgent(run, a, dt);
      run.sortIn -= dt;
      if (run.sortIn <= 0) {
        run.sortIn = 0.25;
        this.sortPaintOrder(run);
      }
    }
    this.raf = requestAnimationFrame(this.frame);
  };

  private stepAgent(run: TerritoryRun, a: UnitAgent, dt: number): void {
    const rng = run.rng;
    a.cooldown = Math.max(0, a.cooldown - dt);

    // Overlapping something (spawn in a crowd, or zoom made everything bigger)?
    // Escape first: pick the direction that reduces overlap the most.
    const penNow = this.obstaclePen(run, a, a.x, a.y) + this.peerPen(run, a, a.x, a.y);
    const legal = this.onTerritory(run, a, a.x, a.y);
    if (!legal) {
      this.recover(run, a, dt);
      return;
    }
    if (penNow > 0.01) {
      if (this.escape(run, a, dt, penNow)) {
        this.setResting(a, false);
        this.applyTransform(a);
        return;
      }
    }

    // Taking a break.
    if (a.rest > 0) {
      a.rest -= dt;
      this.setResting(a, a.rest > 0);
      return;
    }
    a.walkFor -= dt;
    if (a.walkFor <= 0) {
      const [lo, hi] = a.geo.rest;
      a.rest = lo + rng() * (hi - lo);
      a.walkFor = 3 + rng() * 8;
      this.setResting(a, true);
      return;
    }

    // Meandering: curvature drifts slowly, so paths are long gentle curves.
    a.turnRate += (rng() - 0.5) * 2.2 * dt;
    a.turnRate *= Math.pow(0.6, dt);
    a.turnRate = Math.max(-0.7, Math.min(0.7, a.turnRate));
    a.heading += a.turnRate * dt;

    const s = this.scaleOf(a);
    const look = a.geo.halfW * s * 1.6 + a.geo.speed * 0.5;

    // Look ahead and react before bumping into anything.
    if (a.cooldown <= 0) {
      const px = a.x + Math.cos(a.heading) * look;
      const py = a.y + Math.sin(a.heading) * look;
      if (!this.onTerritory(run, a, px, py)) {
        // Border or coast ahead: turn around.
        this.turnAround(a, rng);
      } else if (this.obstaclePen(run, a, px, py) > 0) {
        // Badge / label ahead: veer off to the side that points away from it.
        this.veerAway(run, a, px, py);
      } else {
        const other = this.peerAhead(run, a, look);
        if (other) {
          // Sidestep away from the other unit; sometimes stop and let it pass.
          const cross = Math.cos(a.heading) * (other.y - a.y) - Math.sin(a.heading) * (other.x - a.x);
          a.heading -= Math.sign(cross || 1) * (0.8 + rng() * 0.6);
          a.turnRate = 0;
          a.cooldown = 0.35;
          if (rng() < 0.25) a.rest = 0.4 + rng() * 0.8;
        }
      }
    }

    // Move, but never into a wall and never deeper into any overlap.
    const step = a.geo.speed * dt;
    const nx = a.x + Math.cos(a.heading) * step;
    const ny = a.y + Math.sin(a.heading) * step;
    if (
      this.onTerritory(run, a, nx, ny) &&
      this.obstaclePen(run, a, nx, ny) <= this.obstaclePen(run, a, a.x, a.y) + 0.001 &&
      this.peerPen(run, a, nx, ny) <= this.peerPen(run, a, a.x, a.y) + 0.001
    ) {
      a.x = nx;
      a.y = ny;
      a.homeX = nx;
      a.homeY = ny;
    } else {
      // Blocked anyway (e.g. turned into a corner): pick a new random direction.
      a.heading += (rng() < 0.5 ? -1 : 1) * (Math.PI * 0.5 + rng() * Math.PI * 0.5);
      a.turnRate = 0;
      a.cooldown = 0.2;
    }

    this.updateFacing(run, a);
    this.setResting(a, false);
    this.applyTransform(a);
  }

  /**
   * Mirror toward the walking direction, unless the flipped sprite would poke into
   * badge / label or over a neighbouring territory.
   */
  private updateFacing(run: TerritoryRun, a: UnitAgent): void {
    const c = Math.cos(a.heading);
    const want = c < -0.2 ? true : c > 0.2 ? false : a.faceLeft;
    if (want === a.faceLeft) return;
    const before = this.obstaclePen(run, a, a.x, a.y);
    a.faceLeft = want;
    if (this.obstaclePen(run, a, a.x, a.y) > before + 0.001 || !this.onTerritory(run, a, a.x, a.y)) {
      a.faceLeft = !want;
    }
  }

  private turnAround(a: UnitAgent, rng: () => number): void {
    a.heading += Math.PI + (rng() - 0.5) * 1.1;
    a.turnRate = 0;
    a.cooldown = 0.6;
  }

  /** Reflect the heading off the obstacle: new direction = away from its centre, slightly sideways. */
  private veerAway(run: TerritoryRun, a: UnitAgent, px: number, py: number): void {
    let cx = run.anchor[0];
    let cy = run.anchor[1];
    if (this.labelPen(run, a, px, py) > 0 && run.labelBox) {
      cx = (run.labelBox.x0 + run.labelBox.x1) / 2;
      cy = (run.labelBox.y0 + run.labelBox.y1) / 2;
    }
    const away = Math.atan2(a.y - cy, a.x - cx);
    // Keep the sideways component of the old heading, so units walk around it.
    const side = Math.sin(a.heading - away) >= 0 ? 1 : -1;
    a.heading = away + side * (0.5 + run.rng() * 0.5);
    a.turnRate = 0;
    a.cooldown = 0.5;
  }

  /** Nearest unit inside a narrow cone in front of `a`. */
  private peerAhead(run: TerritoryRun, a: UnitAgent, look: number): UnitAgent | null {
    const fx = Math.cos(a.heading);
    const fy = Math.sin(a.heading);
    const sa = this.scaleOf(a);
    let best: UnitAgent | null = null;
    let bestD = Infinity;
    for (const o of run.agents) {
      if (o === a) continue;
      const dx = o.x - a.x;
      const dy = o.y - a.y;
      const along = dx * fx + dy * fy;
      if (along <= 0) continue;
      const so = this.scaleOf(o);
      const reach = look + o.geo.halfW * so;
      if (along > reach) continue;
      const lateral = Math.abs(dx * fy - dy * fx);
      if (lateral > a.geo.halfW * sa + o.geo.halfW * so) continue;
      if (along < bestD) {
        bestD = along;
        best = o;
      }
    }
    return best;
  }

  /** Try 12 directions and take the one that reduces overlap most. */
  private escape(run: TerritoryRun, a: UnitAgent, dt: number, penNow: number): boolean {
    const step = Math.max(a.geo.speed, 6) * dt;
    let bestPen = penNow;
    let bx = 0;
    let by = 0;
    let bh = a.heading;
    for (let i = 0; i < 12; i++) {
      const h = a.heading + (i * Math.PI) / 6;
      const x = a.x + Math.cos(h) * step;
      const y = a.y + Math.sin(h) * step;
      if (!this.onTerritory(run, a, x, y)) continue;
      const pen = this.obstaclePen(run, a, x, y) + this.peerPen(run, a, x, y);
      if (pen < bestPen - 0.001) {
        bestPen = pen;
        bx = x;
        by = y;
        bh = h;
      }
    }
    if (bestPen >= penNow) return false;
    a.x = bx;
    a.y = by;
    a.heading = bh;
    this.updateFacing(run, a);
    return true;
  }

  /** Off-territory after a zoom change: walk back to the last good spot. */
  private recover(run: TerritoryRun, a: UnitAgent, dt: number): void {
    const dx = a.homeX - a.x;
    const dy = a.homeY - a.y;
    const d = Math.hypot(dx, dy);
    if (d > 0.5) {
      const step = Math.min(d, Math.max(a.geo.speed, 6) * dt);
      a.x += (dx / d) * step;
      a.y += (dy / d) * step;
    } else {
      // Home itself is too tight at this zoom: nudge toward the territory interior.
      const h = run.rng() * Math.PI * 2;
      const x = a.x + Math.cos(h) * 3;
      const y = a.y + Math.sin(h) * 3;
      if (this.feetOnOwnLand(run, x, y)) {
        a.x = a.homeX = x;
        a.y = a.homeY = y;
      }
    }
    this.applyTransform(a);
  }

  // -------------------------------------------------------------------------
  // DOM
  // -------------------------------------------------------------------------

  private setResting(a: UnitAgent, resting: boolean): void {
    if (a.el.classList.contains('idle') !== resting) a.el.classList.toggle('idle', resting);
  }

  /** Units further south are drawn on top (tabletop depth). */
  private sortPaintOrder(run: TerritoryRun): void {
    const sorted = [...run.agents].sort((p, q) => p.y - q.y);
    const current = run.layer.children;
    let same = current.length === sorted.length;
    for (let i = 0; same && i < sorted.length; i++) same = current[i] === sorted[i].el;
    if (same) return;
    for (const a of sorted) run.layer.appendChild(a.el);
  }

  /** Feet at (x, y); mirror around the feet so a turn doesn't make the unit jump. */
  private applyTransform(a: UnitAgent): void {
    const s = this.scaleOf(a);
    const sx = a.faceLeft ? -s : s;
    a.el.setAttribute(
      'transform',
      `translate(${a.x.toFixed(2)},${a.y.toFixed(2)}) scale(${sx.toFixed(3)},${s.toFixed(3)}) translate(${-a.geo.footX},${-a.geo.footY})`,
    );
  }
}
