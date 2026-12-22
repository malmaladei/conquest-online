/**
 * SVG renderer for the world map.
 *
 * The static artwork (sea, coasts, decorations, labels) is assembled once as
 * an SVG string. Interactive state (hover, selection, player colours on badges/units,
 * army counts) is applied by toggling classes / attributes on cached elements,
 * so updates are cheap and easy to drive from future game state.
 */

import {
  CONTINENTS,
  NEIGHBOURS,
  TERRITORIES,
  type ContinentId,
  type TerritoryId,
} from '../data/world';
import type { LonLat } from './geo/coastlines';
import { PanZoom } from './panzoom';
import { bakeGlyph, bakeMerged } from './glyphs';
import { paperTexture } from './paper';
import { INK, SEA, SEA_LIGHT, compassRose, symbolDefs } from './symbols';
import type { DemoState } from '../demo';
import type { DiceOutcome } from '../game/combat';
import type { GeneratedMap, Point } from './types';
import { clashFrame, clashRouteT, type ClashFrame } from './battleFormation';
import { BattleFx, type BattleFigure } from './battleFx';
import {
  marchFigures,
  reformMarchLine,
  runMarchAnimation,
  runOccupationMarch,
  runRetreatAnimation,
} from './marchAnimation';
import { marchRoute, pointAlongPolyline, territoryBadgePoint, territoryFieldPoint } from './marchRoute';
import { UnitMotionEngine } from './unitMotion';
import { battleLineKinds, buildUnitMarkup } from './units';
import type { View } from './panzoom';

/** Base hue per continent; territories derive distinct shades via {@link territoryTintColor}. */
export const CONTINENT_COLORS: Record<ContinentId, string> = {
  'north-america': '#d19a36',
  'south-america': '#c0603a',
  'europe': '#4f78a6',
  'africa': '#9a6a3a',
  'asia': '#5f8a45',
  'australia': '#8a5f9e',
};

/** Classic board style: each territory gets a stable shade of its continent hue (not player colour). */
function hexToHsl(hex: string): [h: number, s: number, l: number] {
  const h = hex.replace('#', '');
  let r = parseInt(h.slice(0, 2), 16) / 255;
  let g = parseInt(h.slice(2, 4), 16) / 255;
  let b = parseInt(h.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let hue = 0;
  let sat = 0;
  const lum = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    sat = lum > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) hue = ((g - b) / d + (g < b ? 6 : 0)) / 6;
    else if (max === g) hue = ((b - r) / d + 2) / 6;
    else hue = ((r - g) / d + 4) / 6;
  }
  return [hue * 360, sat, lum];
}

function hslToHex(h: number, s: number, l: number): string {
  const hue = ((h % 360) + 360) % 360 / 360;
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const ch = (t: number) => {
    let x = t;
    if (x < 0) x += 1;
    if (x > 1) x -= 1;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  const byte = (n: number) => Math.round(n * 255).toString(16).padStart(2, '0');
  return `#${byte(ch(hue + 1 / 3))}${byte(ch(hue))}${byte(ch(hue - 1 / 3))}`;
}

function clamp01(n: number): number {
  return Math.min(1, Math.max(0, n));
}

/** Stable -1…1 jitter from territory id (not list order — avoids e.g. all of Siberia dark, India light). */
function territoryIdSpread(id: TerritoryId): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return ((Math.abs(h) % 1000) / 1000) * 2 - 1;
}

/** Slight shade variation within a continent so borders stay readable; same hue family throughout. */
export function territoryTintColor(continent: ContinentId, id: TerritoryId): string {
  const base = CONTINENT_COLORS[continent];
  const spread = territoryIdSpread(id);
  const [h, s, l] = hexToHsl(base);
  const L = clamp01(l + spread * 0.06);
  const S = clamp01(s + spread * 0.035);
  return hslToHex(h, S, L);
}

export const TERRITORY_TINTS: Readonly<Record<TerritoryId, string>> = Object.fromEntries(
  TERRITORIES.map((t) => [t.id, territoryTintColor(t.continent, t.id)]),
) as Record<TerritoryId, string>;

/** Ownership info per territory, as a future game state would provide it. */
export interface TerritoryState {
  color: string;
  armies: number;
}

export interface MapEvents {
  onSelect?: (id: TerritoryId | null) => void;
  onHover?: (id: TerritoryId | null) => void;
  /** Return true to skip default select / deselect on map click. */
  onTerritoryClick?: (id: TerritoryId) => boolean;
  onViewChange?: (view: View) => void;
}

// Projection must match src/map/geometry.ts (kept local so the browser bundle
// doesn't pull in the clipping libraries).
const project = ([lon, lat]: LonLat): Point => [(lon + 172) * 6.5, (84 - lat) * 6.5 * 1.2];

/** Frame band width around the map (map units). */
const FRAME = 16;
/** Pan/zoom padding around the map (0 = edge-to-edge in cover fit). */
const MARGIN = 0;
/** Map units visible across the screen when the camera has moved in on a battle. */
const BATTLE_VIEW_WIDTH = 430;
/** Extra sea (map units) above/below the board for vertical letterbox bands. */
const SEA_BLEED = 1800;

const CONTINENT_LABELS: { id: ContinentId; at: LonLat; rotate: number }[] = [
  { id: 'north-america', at: [-149, 45], rotate: -6 },
  { id: 'south-america', at: [-104, -24], rotate: 0 },
  { id: 'europe', at: [-28, 47.5], rotate: -4 },
  { id: 'africa', at: [-29, 4], rotate: 0 },
  { id: 'asia', at: [166, 40], rotate: 0 },
  { id: 'australia', at: [174, -12], rotate: 0 },
];

const OCEAN_LABELS: { text: string; at: LonLat; size: number; rotate?: number }[] = [
  { text: 'Pacific Ocean', at: [-135, 14], size: 30 },
  { text: 'Pacific Ocean', at: [172, 14], size: 24 },
  { text: 'Atlantic Ocean', at: [-42, 27], size: 28, rotate: -10 },
  { text: 'Atlantic Ocean', at: [-18, -22], size: 22, rotate: 10 },
  { text: 'Indian Ocean', at: [76, -16], size: 28 },
  { text: 'Arctic Ocean', at: [4, 79.5], size: 20 },
  { text: 'Southern Ocean', at: [40, -49], size: 22 },
  { text: 'Gulf of Mexico', at: [-90, 25.3], size: 9 },
  { text: 'Mediterranean Sea', at: [19.5, 34.6], size: 8, rotate: -3 },
  { text: 'Hudson Bay', at: [-86.5, 60], size: 9 },
  { text: 'Arabian Sea', at: [63, 15], size: 11 },
  { text: 'Bay of Bengal', at: [89, 15], size: 10 },
  { text: 'South China Sea', at: [114, 14], size: 10 },
  { text: 'Caribbean Sea', at: [-75, 15], size: 10 },
  { text: 'Tasman Sea', at: [160, -38], size: 11 },
  { text: 'Sea of Okhotsk', at: [149, 54.5], size: 9 },
];

/**
 * Small islands lose most of their walkable land to the badge + name, so those
 * sit out at sea instead (offset from the anchor in map units). Spots were
 * picked so badge and label are fully over water at the most zoomed-out scale.
 */
const OFFSHORE_BADGES: Partial<Record<TerritoryId, Point>> = {
  // North, so it doesn't collide with Great Britain's badge to the south-east.
  'iceland': [27, -58],
  'madagascar': [36, 25],
  'great-britain': [-76, 7],
  'japan': [44, 0],
  'new-guinea': [73, 20],
  'indonesia': [-15, 83],
};

/** Where the badge and the name label of a territory are drawn. */
function badgePoint(t: { id: TerritoryId; anchor: Point }): Point {
  const o = OFFSHORE_BADGES[t.id];
  return o ? [t.anchor[0] + o[0], t.anchor[1] + o[1]] : t.anchor;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

/** Break long names onto two lines at the space nearest the middle. */
function splitName(name: string): string[] {
  if (name.length <= 12 || !name.includes(' ')) return [name];
  const mid = name.length / 2;
  let best = -1;
  for (let i = 0; i < name.length; i++) {
    if (name[i] === ' ' && (best < 0 || Math.abs(i - mid) < Math.abs(best - mid))) best = i;
  }
  return [name.slice(0, best), name.slice(best + 1)];
}

/** Smooth polyline -> cubic Bézier path (Catmull-Rom). Two points become a gentle arc. */
function lanePath(points: Point[]): string {
  if (points.length === 2) {
    const [[x1, y1], [x2, y2]] = points;
    const len = Math.hypot(x2 - x1, y2 - y1);
    const bend = Math.min(40, len * 0.18);
    const nx = -(y2 - y1) / len;
    const ny = (x2 - x1) / len;
    // Always bulge "upwards" on screen for a consistent look.
    const s = ny > 0 ? -1 : 1;
    const cx = (x1 + x2) / 2 + nx * bend * s;
    const cy = (y1 + y2) / 2 + ny * bend * s;
    return `M${x1},${y1} Q${cx.toFixed(1)},${cy.toFixed(1)} ${x2},${y2}`;
  }
  let d = `M${points[0][0]},${points[0][1]}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C${c1[0].toFixed(1)},${c1[1].toFixed(1)} ${c2[0].toFixed(1)},${c2[1].toFixed(1)} ${p2[0]},${p2[1]}`;
  }
  return d;
}

export class WorldMapView {
  /** Input surface (the stage element); also carries global state classes. */
  readonly root: HTMLElement;
  /** Static artwork layer: only repaints on demo toggle / zoom settle. */
  readonly base: SVGSVGElement;
  /** Interaction layer: sea lanes + hit areas + hover/selection highlight. */
  readonly overlay: SVGSVGElement;
  /** Army badges + territory labels (counter-scaled with zoom). */
  readonly symbols: SVGSVGElement;
  readonly panZoom: PanZoom;
  /** Screen-space HUD (attack button, etc.) — not scaled with the map. */
  readonly hudLayer: HTMLElement;
  private world: HTMLElement;
  private marchLayer!: SVGGElement;
  private fx: BattleFx;
  private hits = new Map<TerritoryId, SVGPathElement>();
  /** Highlight fill + border, painted in the base layer below the decorations. */
  private outlines = new Map<TerritoryId, SVGPathElement>();
  private tints = new Map<TerritoryId, SVGGElement>();
  private badges = new Map<TerritoryId, SVGGElement>();
  /** Clipped figurine groups (filled when demo ownership is active). */
  private unitLayers = new Map<TerritoryId, SVGGElement>();
  private lanes: { a: TerritoryId; b: TerritoryId; from: TerritoryId; el: SVGGElement }[] = [];
  private symbolScale = 0;
  private hovered: TerritoryId | null = null;
  private selected: TerritoryId | null = null;
  /** Attack-mode overlays (source picked, valid enemy neighbours). */
  private attackSource: TerritoryId | null = null;
  private attackTargets = new Set<TerritoryId>();
  private attackFocusPair: { from: TerritoryId; to: TerritoryId } | null = null;
  /** Just taken in the running battle: shown as the attacker's until the attack flow ends. */
  private conquered: TerritoryId | null = null;
  /** Whether the last highlight pass dimmed the uninvolved territories. */
  private dimmed = false;
  /** Ids currently carrying highlight classes (so refresh only touches those). */
  private lit = new Set<TerritoryId>();
  private rasterScale = 0;
  /** Zoom settle deferred while {@link focusTerritories} holds `.camera-moving`. */
  private pendingSettleK: number | null = null;
  private cameraMove = 0;
  private battleCtx: {
    from: TerritoryId;
    to: TerritoryId;
    route: Point[];
    frame: ClashFrame;
    /** Figures currently fighting (set while the dice roll). */
    attackers: BattleFigure[];
    defenders: BattleFigure[];
    attackerColor: string;
    defenderColor: string;
  } | null = null;
  private data: GeneratedMap;
  private events: MapEvents;
  private unitMotion: UnitMotionEngine;

  constructor(container: HTMLElement, data: GeneratedMap, events: MapEvents = {}) {
    this.data = data;
    this.events = events;
    this.unitMotion = new UnitMotionEngine(data.territories);
    this.root = container;
    container.classList.add('map-stage');
    container.style.setProperty('--sea-bleed', `${SEA_BLEED}px`);
    this.hudLayer = document.createElement('div');
    this.hudLayer.className = 'map-hud-layer';
    container.insertAdjacentHTML('beforeend', this.buildLayers());
    container.appendChild(this.hudLayer);
    this.world = container.querySelector<HTMLElement>('.world')!;
    this.base = container.querySelector('svg.layer-base')!;
    this.overlay = container.querySelector('svg.layer-overlay')!;
    this.symbols = container.querySelector('svg.layer-symbols')!;

    for (const el of this.overlay.querySelectorAll<SVGPathElement>('.hit')) this.hits.set(el.dataset.id as TerritoryId, el);
    for (const el of this.base.querySelectorAll<SVGPathElement>('.outline')) this.outlines.set(el.dataset.id as TerritoryId, el);
    for (const el of this.base.querySelectorAll<SVGGElement>('g.tint')) this.tints.set(el.dataset.id as TerritoryId, el);
    for (const el of this.symbols.querySelectorAll<SVGGElement>('.badge-count'))
      this.badges.set(el.dataset.id as TerritoryId, el);
    for (const el of this.symbols.querySelectorAll<SVGGElement>('.unit-layer'))
      this.unitLayers.set(el.dataset.id as TerritoryId, el);
    this.marchLayer = this.symbols.querySelector('g.march-overlay')!;
    this.fx = new BattleFx(
      this.symbols.querySelector('g.battle-fx')!,
      this.symbols.querySelector('g.battle-ground')!,
      this.world,
    );
    for (const el of this.overlay.querySelectorAll<SVGGElement>('.lane'))
      this.lanes.push({
        a: el.dataset.a as TerritoryId,
        b: el.dataset.b as TerritoryId,
        from: el.dataset.from as TerritoryId,
        el,
      });

    // Paper texture is generated after first paint so the map shows up instantly.
    requestAnimationFrame(() => {
      const F = FRAME;
      const paperW = Math.round(data.width + F * 2);
      const paperH = Math.round(data.height + F * 2 + SEA_BLEED * 2);
      this.base.querySelector('#paper')!.setAttribute('href', paperTexture(paperW, paperH));
    });

    this.panZoom = new PanZoom({
      surface: container,
      target: this.world,
      contentWidth: data.width,
      contentHeight: data.height,
      margin: MARGIN,
      // East/west flush; extra sea only top/bottom (letterbox).
      fitMode: 'width',
      enableWheel: false,
      enablePan: false,
      maxZoom: 7,
      onSettle: (v) => this.onSettle(v.k),
      onChange: (v) => this.events.onViewChange?.(v),
    });
    this.panZoom.fit(false);
    this.onSettle(this.panZoom.current.k);
    this.bindEvents();
    this.setOwnership(null);
  }

  // ---------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------

  /** Apply ownership colours + army counts, or `null` for the neutral board. */
  setOwnership(state: Map<TerritoryId, TerritoryState> | null): void {
    this.unitMotion.clear();
    this.root.classList.toggle('demo', !!state);
    for (const t of TERRITORIES) {
      const badge = this.badges.get(t.id)!;
      const s = state?.get(t.id);
      badge.style.color = s ? s.color : '';
      badge.classList.toggle('owned', !!s);
      badge.querySelector('text')!.textContent = s ? String(s.armies) : '–';
      const tint = this.tints.get(t.id)!;
      tint.style.color = s ? s.color : TERRITORY_TINTS[t.id];
      this.paintUnits(t.id, s?.armies ?? null, s?.color ?? '');
      if (s && s.armies > 0) {
        const territory = this.data.territories.find((x) => x.id === t.id)!;
        const label = this.symbols.querySelector<SVGTextElement>(`.t-label[data-id="${t.id}"]`);
        this.unitMotion.addTerritory(territory, this.unitLayers.get(t.id)!, s.armies, label, badgePoint(territory));
      }
    }
    if (state) this.unitMotion.start();
  }

  /** Mount SVG figurines into the territory clip group (DOMParser keeps SVG namespace). */
  private paintUnits(id: TerritoryId, armies: number | null, color: string, battleLine = false): void {
    const layer = this.unitLayers.get(id)!;
    layer.replaceChildren();
    const show = !!(armies && armies > 0);
    layer.classList.toggle('has-units', show);
    if (!show) {
      layer.style.removeProperty('color');
      return;
    }
    layer.style.color = color;
    const territory = this.data.territories.find((t) => t.id === id)!;
    const markup = buildUnitMarkup(territory, armies!, battleLine);
    const doc = new DOMParser().parseFromString(
      `<svg xmlns="http://www.w3.org/2000/svg">${markup}</svg>`,
      'image/svg+xml',
    );
    if (doc.querySelector('parsererror')) return;
    const parsed = doc.documentElement;
    while (parsed.firstChild) layer.appendChild(parsed.firstChild);
  }

  select(id: TerritoryId | null, focus = false): void {
    this.selected = id;
    if (id && focus) {
      const t = this.data.territories.find((x) => x.id === id)!;
      const k = Math.max(this.panZoom.current.k, 1.6);
      this.panZoom.focusOn(t.anchor[0], t.anchor[1], k);
    }
    this.refreshHighlight();
    this.events.onSelect?.(id);
  }

  /** Externally driven hover (e.g. hovering a neighbour chip in the info card). */
  preview(id: TerritoryId | null): void {
    this.hovered = id;
    this.refreshHighlight();
  }

  /** Highlight attack source + clickable enemy neighbours (demo attack flow). */
  /** Army counter position in map units (for HUD placement). */
  badgeMapPoint(id: TerritoryId): Point {
    return territoryBadgePoint(this.data, id);
  }

  contentToScreen(px: number, py: number): { x: number; y: number } {
    return this.panZoom.contentToScreen(px, py);
  }

  captureView(): View {
    return this.panZoom.current;
  }

  /**
   * Run a camera move with everything else on the map held still. Highlight changes made just
   * before are painted first, so the move itself is pure compositor work (no SVG repaints).
   */
  private async moveCamera(move: () => Promise<void>): Promise<void> {
    const id = ++this.cameraMove;
    this.root.classList.add('camera-moving');
    this.unitMotion.suspend();
    await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
    // A newer move took over while this one was waiting or running.
    if (id !== this.cameraMove) return;
    await move();
    if (id !== this.cameraMove) return;
    this.root.classList.remove('camera-moving');
    this.flushPendingSettle();
    this.unitMotion.resume();
  }

  async restoreView(view: View): Promise<void> {
    await this.moveCamera(() => this.panZoom.restoreView(view));
  }

  /** Screen-space scale for hover attack control (base size at fit zoom; grows when zoomed in). */
  attackButtonScale(): number {
    const k = this.panZoom.current.k;
    const fit = this.panZoom.fittedZoom;
    if (k <= fit * 1.01) return 1;
    const ratio = k / fit;
    return Math.min(2.35, 1 + (ratio - 1) * 0.72);
  }

  /** Zoom so a territory and its neighbours all fit on screen. */
  async focusTerritories(ids: TerritoryId[]): Promise<void> {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const id of ids) {
      const t = this.data.territories.find((x) => x.id === id)!;
      const [bx, by] = territoryBadgePoint(this.data, id);
      minX = Math.min(minX, t.bbox.minX, bx);
      minY = Math.min(minY, t.bbox.minY, by);
      maxX = Math.max(maxX, t.bbox.maxX, bx);
      maxY = Math.max(maxY, t.bbox.maxY, by);
    }
    await this.moveCamera(() => {
      this.panZoom.focusBounds(minX, minY, maxX, maxY, 72);
      return this.panZoom.waitForSettle();
    });
  }

  /** Tighter zoom on the two territories at war. */
  async focusBattlePair(from: TerritoryId, to: TerritoryId): Promise<void> {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const id of [from, to]) {
      const t = this.data.territories.find((x) => x.id === id)!;
      const [bx, by] = territoryBadgePoint(this.data, id);
      minX = Math.min(minX, t.bbox.minX, bx);
      minY = Math.min(minY, t.bbox.minY, by);
      maxX = Math.max(maxX, t.bbox.maxX, bx);
      maxY = Math.max(maxY, t.bbox.maxY, by);
    }
    await this.moveCamera(() => {
      this.panZoom.focusBounds(minX, minY, maxX, maxY, 36);
      return this.panZoom.waitForSettle();
    });
  }

  /** On the march route where the clash line is (not badge midpoints in open sea). */
  battleAnchor(from: TerritoryId, to: TerritoryId): Point {
    const route = marchRoute(this.data, from, to);
    if (route.length < 2) {
      const a = territoryBadgePoint(this.data, from);
      const b = territoryBadgePoint(this.data, to);
      return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    }
    return pointAlongPolyline(route, clashRouteT(route));
  }

  /** Update army counter on one territory without repainting figurines (mid-battle). */
  syncArmyBadge(id: TerritoryId, armies: number): void {
    const badge = this.badges.get(id);
    if (badge) badge.querySelector('text')!.textContent = String(armies);
  }

  /** Clear march overlay + unfreeze units (after combat or cancel). */
  clearBattleOverlay(): void {
    this.battleCtx = null;
    this.fx.clear();
    this.marchLayer.replaceChildren();
    this.marchLayer.classList.remove('march-layer');
    this.marchLayer.style.removeProperty('color');
    this.unitMotion.unfreeze();
  }

  /**
   * End battle: drop march overlay, repaints only the two fighting territories
   * (avoids a full-map unit flicker from {@link setOwnership}).
   */
  concludeBattle(demo: DemoState): void {
    const ctx = this.battleCtx;
    this.battleCtx = null;
    this.fx.clear();
    this.marchLayer.replaceChildren();
    this.marchLayer.classList.remove('march-layer');
    this.marchLayer.style.removeProperty('color');
    this.unitMotion.unfreeze();

    for (const t of TERRITORIES) {
      const p = demo.players[demo.owner.get(t.id)!];
      const armies = demo.armies.get(t.id)!;
      const badge = this.badges.get(t.id)!;
      badge.style.color = p.color;
      badge.classList.toggle('owned', true);
      badge.querySelector('text')!.textContent = String(armies);
      this.tints.get(t.id)!.style.color = p.color;
    }

    if (ctx) {
      for (const id of [ctx.from, ctx.to] as const) {
        const p = demo.players[demo.owner.get(id)!];
        const armies = demo.armies.get(id)!;
        const territory = this.data.territories.find((x) => x.id === id)!;
        const label = this.symbols.querySelector<SVGTextElement>(`.t-label[data-id="${id}"]`);
        this.paintUnits(id, armies, p.color);
        this.unitMotion.replaceTerritory(
          territory,
          this.unitLayers.get(id)!,
          armies,
          label,
          badgePoint(territory),
        );
      }
    }
    this.unitMotion.start();
  }

  /**
   * Split source figurines, march the committed ones, then attackers + defenders
   * hold battle lines before dice roll.
   */
  async runMarch(
    from: TerritoryId,
    to: TerritoryId,
    commit: number,
    attackerColor: string,
    fromArmies: number,
    defArmies: number,
    defColor: string,
  ): Promise<void> {
    const route = marchRoute(this.data, from, to);
    const stayArmies = fromArmies - commit;
    const marchVisual = battleLineKinds(commit, from);

    const fromTerritory = this.data.territories.find((t) => t.id === from)!;
    const toTerritory = this.data.territories.find((t) => t.id === to)!;
    const fromLabel = this.symbols.querySelector<SVGTextElement>(`.t-label[data-id="${from}"]`);
    const toLabel = this.symbols.querySelector<SVGTextElement>(`.t-label[data-id="${to}"]`);
    const homeField = territoryFieldPoint(this.data, from, to);
    const defField = territoryFieldPoint(this.data, to, from);
    this.paintUnits(from, stayArmies, attackerColor);
    this.unitMotion.replaceTerritory(
      fromTerritory,
      this.unitLayers.get(from)!,
      stayArmies,
      fromLabel,
      badgePoint(fromTerritory),
      homeField,
    );

    this.paintUnits(to, defArmies, defColor, true);
    this.unitMotion.replaceTerritory(
      toTerritory,
      this.unitLayers.get(to)!,
      defArmies,
      toLabel,
      badgePoint(toTerritory),
      defField,
    );

    const frame = clashFrame(route);
    this.battleCtx = { from, to, route, frame, attackers: [], defenders: [], attackerColor, defenderColor: defColor };
    this.fx.prepareGround(frame);

    await runMarchAnimation(this.marchLayer, route, marchVisual, attackerColor, this.fx, () =>
      this.unitMotion.formDefenderLine(to, frame, 620, defArmies),
    );
    await this.pushInOnBattle(frame.clash);

    this.unitMotion.freeze();
  }

  /** On big territories the battle would be tiny, so move in once both lines stand. */
  private async pushInOnBattle(at: Point): Promise<void> {
    const { clientWidth } = this.root;
    // On narrow screens the battle panel covers the lower half, so the fight goes above it.
    const narrow = clientWidth < 760;
    const current = this.panZoom.current.k;
    const k = narrow ? Math.max(current, clientWidth / 250) : Math.min(3.6, clientWidth / BATTLE_VIEW_WIDTH);
    if (!narrow && k < current * 1.12) return;
    await this.moveCamera(() => {
      this.panZoom.focusAt(at[0], at[1], k, narrow ? 0.27 : 0.5);
      return this.panZoom.waitForSettle();
    });
  }

  /** Melee while the dice roll; the returned stop leaves both sides locked together until the losses. */
  startBattleClash(to: TerritoryId): () => void {
    const ctx = this.battleCtx;
    if (!ctx) return () => {};
    ctx.attackers = marchFigures(this.marchLayer);
    ctx.defenders = this.unitMotion.battleFigures(to);
    this.fx.startMelee(ctx.attackers, ctx.defenders, ctx.frame);
    return () => this.fx.holdMelee();
  }

  /** Losses of both sides fall at once, then the survivors close ranks. */
  async playBattleCasualties(
    _from: TerritoryId,
    to: TerritoryId,
    engaged: number,
    outcome: DiceOutcome,
    opts?: { marchSurvivors?: number; skipDefenderReform?: boolean; defendersLeft?: number },
  ): Promise<void> {
    const ctx = this.battleCtx;
    if (!ctx) return;
    const { fwd } = ctx.frame;
    // The front rank takes the losses; cavalry and cannons go last.
    const order = { inf: 0, cav: 1, can: 2 };
    const victims = (figs: BattleFigure[], n: number) => [...figs].sort((a, b) => order[a.kind] - order[b.kind]).slice(0, n);
    const atk = victims(ctx.attackers, outcome.attackerLosses);
    const def = victims(ctx.defenders, outcome.defenderLosses);
    this.unitMotion.removeFigures(to, new Set(def.map((f) => f.el)));
    await Promise.all([
      ...atk.map((f, i) => this.fx.fall(f, [-fwd[0], -fwd[1]], i * 160, ctx.attackerColor)),
      ...def.map((f, i) => this.fx.fall(f, fwd, 80 + i * 160, ctx.defenderColor)),
    ]);
    if (this.battleCtx !== ctx) return;
    this.fx.release();
    await Promise.all([
      reformMarchLine(this.marchLayer, ctx.route, opts?.marchSurvivors ?? engaged),
      opts?.skipDefenderReform ? null : this.unitMotion.formDefenderLine(to, ctx.frame, 380, opts?.defendersLeft),
    ]);
  }

  /**
   * After conquest: tint swoosh, survivors march in, garrison lands without a full repaint flash.
   */
  async playConquestSequence(demo: DemoState, from: TerritoryId, to: TerritoryId): Promise<void> {
    const ctx = this.battleCtx;
    if (!ctx) {
      this.concludeBattle(demo);
      return;
    }

    const armies = demo.armies.get(to)!;
    const attacker = demo.players[demo.owner.get(to)!];
    const route = ctx.route;
    const toTerritory = this.data.territories.find((t) => t.id === to)!;
    const fromTerritory = this.data.territories.find((t) => t.id === from)!;
    const toLabel = this.symbols.querySelector<SVGTextElement>(`.t-label[data-id="${to}"]`);
    const fromLabel = this.symbols.querySelector<SVGTextElement>(`.t-label[data-id="${from}"]`);
    this.paintUnits(to, null, '');
    this.unitMotion.replaceTerritory(
      toTerritory,
      this.unitLayers.get(to)!,
      0,
      toLabel,
      badgePoint(toTerritory),
    );

    const tint = this.tints.get(to)!;
    tint.classList.add('tint-conquest-swoosh');
    tint.style.color = ctx.defenderColor;
    void tint.getBoundingClientRect();
    tint.style.color = attacker.color;

    const badge = this.badges.get(to)!;
    badge.style.color = attacker.color;
    badge.querySelector('text')!.textContent = String(armies);

    // The territory changes sides right away, not only when the attack flow ends.
    this.conquered = to;
    this.refreshHighlight();

    const swooshMs = 1750;
    const goal = route[route.length - 1];
    // Zoomed in on a small screen, the troops would march out of view: go with them.
    if (this.root.clientWidth < 760) {
      // Not through moveCamera(), which would hold the colour change and the march.
      this.panZoom.focusAt(goal[0], goal[1], this.panZoom.current.k, 0.42);
    }
    window.setTimeout(() => {
      if (this.battleCtx === ctx) this.fx.conquest(goal, attacker.color);
    }, 520);
    await Promise.all([
      runOccupationMarch(this.marchLayer, route),
      new Promise((r) => window.setTimeout(r, swooshMs)),
    ]);
    // The player started a new game while the flag was going up.
    if (this.battleCtx !== ctx) {
      tint.classList.remove('tint-conquest-swoosh');
      return;
    }

    const unitLayer = this.unitLayers.get(to)!;
    for (const fig of [...this.marchLayer.querySelectorAll<SVGGElement>('.march-fig')]) {
      unitLayer.appendChild(fig);
    }
    this.marchLayer.replaceChildren();
    this.marchLayer.classList.remove('march-layer');
    this.marchLayer.style.removeProperty('color');
    unitLayer.classList.add('has-units');
    unitLayer.style.color = attacker.color;

    this.unitMotion.adoptOccupyingArmy(toTerritory, unitLayer, toLabel, badgePoint(toTerritory));

    tint.classList.remove('tint-conquest-swoosh');

    const fromArmies = demo.armies.get(from)!;
    const fromPlayer = demo.players[demo.owner.get(from)!];
    const fromHome = territoryFieldPoint(this.data, from, to);
    this.paintUnits(from, fromArmies, fromPlayer.color);
    this.unitMotion.replaceTerritory(
      fromTerritory,
      this.unitLayers.get(from)!,
      fromArmies,
      fromLabel,
      badgePoint(fromTerritory),
      fromHome,
    );

    for (const t of TERRITORIES) {
      const p = demo.players[demo.owner.get(t.id)!];
      const a = demo.armies.get(t.id)!;
      const b = this.badges.get(t.id)!;
      b.style.color = p.color;
      b.querySelector('text')!.textContent = String(a);
      this.tints.get(t.id)!.style.color = p.color;
    }

    this.battleCtx = null;
    this.unitMotion.unfreeze();
    this.unitMotion.start();
  }

  /** Survivors walk back to the attacker's territory. */
  async runRetreat(from: TerritoryId, to: TerritoryId): Promise<void> {
    const route = marchRoute(this.data, from, to);
    await runRetreatAnimation(this.marchLayer, route);
  }

  setAttackVisuals(
    source: TerritoryId | null,
    targets: Iterable<TerritoryId>,
    activePair: { from: TerritoryId; to: TerritoryId } | null = null,
  ): void {
    this.attackSource = source;
    this.attackTargets = new Set(targets);
    this.attackFocusPair = activePair;
    this.conquered = null;
    this.root.classList.toggle('attack-mode', !!source || !!activePair);
    this.refreshHighlight();
  }

  /**
   * Expensive, zoom-dependent work, done once the view has come to rest:
   *  - level-of-detail classes,
   *  - counter-scaling badges/labels so they stay legible when zoomed out,
   *  - re-rasterising the composited layers at the new zoom so they're crisp.
   * During a gesture the layers are only scaled by the GPU compositor.
   */
  private onSettle(k: number): void {
    if (this.root.classList.contains('camera-moving')) {
      this.pendingSettleK = k;
      return;
    }
    this.applySettleWork(k);
  }

  private flushPendingSettle(): void {
    if (this.pendingSettleK === null) return;
    const k = this.pendingSettleK;
    this.pendingSettleK = null;
    this.applySettleWork(k);
  }

  private applySettleWork(k: number): void {
    this.base.classList.toggle('zoomed-out', k < 0.75);
    this.symbols.classList.toggle('zoomed-out', k < 0.5);

    const s = Math.min(1.45, Math.max(0.85, Math.pow(k, -0.6)));
    if (Math.abs(s - this.symbolScale) >= 0.01) {
      this.symbolScale = s;
      this.symbols.style.setProperty('--sym-scale', s.toFixed(3));
      this.unitMotion.setSymbolScale(s);
    }

    // Composited layers keep the raster resolution they were created with.
    // Re-promote them when the zoom changed enough to look soft (or wasteful).
    const ratio = this.rasterScale ? k / this.rasterScale : Infinity;
    if (ratio > 1.15 || ratio < 0.6) {
      this.rasterScale = k;
      this.world.classList.add('reraster');
      requestAnimationFrame(() => requestAnimationFrame(() => this.world.classList.remove('reraster')));
    }
  }

  // ---------------------------------------------------------------------
  // Interaction
  // ---------------------------------------------------------------------

  private bindEvents(): void {
    // Offshore badges are outside the territory's hit area, so they are clickable themselves.
    const idOf = (e: Event) =>
      (e.target as Element).closest<SVGElement>('.hit, .badge-count.offshore')?.dataset.id as TerritoryId | undefined;

    this.root.addEventListener('pointerover', (e) => {
      if (this.panZoom.isGesturing || (e as PointerEvent).pointerType === 'touch') return;
      // Screen-space HUD (attack button) sits above the map: keep the territory hovered underneath.
      if ((e.target as Element).closest('.map-hud-layer')) return;
      const id = idOf(e) ?? null;
      if (!this.attackFlowHoverAllowed(id)) {
        if (this.hovered !== null) {
          this.hovered = null;
          this.refreshHighlight();
          this.events.onHover?.(null);
        }
        return;
      }
      if (id !== this.hovered) {
        this.hovered = id;
        this.refreshHighlight();
        this.events.onHover?.(id);
      }
    });
    this.root.addEventListener('pointerleave', () => {
      this.hovered = null;
      this.refreshHighlight();
      this.events.onHover?.(null);
    });
    this.root.addEventListener('click', (e) => {
      if ((e.target as Element).closest('.map-hud-layer')) return;
      const id = idOf(e);
      if (id && this.events.onTerritoryClick?.(id)) return;
      this.select(id != null && id === this.selected ? null : (id ?? null));
    });
  }

  /** Territories that stay lit and hoverable for the current attack step. */
  private attackBrightTerritories(): Set<TerritoryId> | null {
    if (!this.root.classList.contains('attack-flow')) return null;
    if (this.attackFocusPair) {
      return new Set([this.attackFocusPair.from, this.attackFocusPair.to]);
    }
    if (this.attackSource) {
      return new Set<TerritoryId>([this.attackSource, ...this.attackTargets]);
    }
    return new Set();
  }

  private attackFlowHoverAllowed(id: TerritoryId | null): boolean {
    if (!id) return true;
    const bright = this.attackBrightTerritories();
    if (!bright) return true;
    return bright.has(id);
  }

  private refreshHighlight(): void {
    // Hover wins over selection for the transient highlight, selection stays outlined.
    const focus = this.hovered ?? this.selected;
    const inAttackFlow = this.root.classList.contains('attack-flow');
    const pickingTarget = !!this.attackSource && !this.attackFocusPair;

    const neighbours = inAttackFlow
      ? new Set<TerritoryId>()
      : new Set(focus ? NEIGHBOURS.get(focus)! : []);

    const attackLit = new Set<TerritoryId>([...this.attackTargets]);
    if (this.attackSource) attackLit.add(this.attackSource);
    if (this.attackFocusPair) {
      attackLit.add(this.attackFocusPair.from);
      attackLit.add(this.attackFocusPair.to);
    }

    const keepBright = this.attackBrightTerritories();
    if (keepBright) {
      for (const t of TERRITORIES) {
        const dim = !keepBright.has(t.id);
        this.tints.get(t.id)?.classList.toggle('attack-dim', dim);
        this.hits.get(t.id)?.classList.toggle('attack-dim', dim);
        this.badges.get(t.id)?.classList.toggle('attack-dim', dim);
        this.unitLayers.get(t.id)?.classList.toggle('attack-dim', dim);
        this.symbols.querySelector(`.t-label[data-id="${t.id}"]`)?.classList.toggle('attack-dim', dim);
        for (const b of this.symbols.querySelectorAll<SVGGElement>(`.badge[data-id="${t.id}"]`)) {
          b.classList.toggle('attack-dim', dim);
        }
      }
    } else if (this.dimmed) {
      for (const t of TERRITORIES) {
        this.tints.get(t.id)?.classList.remove('attack-dim');
        this.hits.get(t.id)?.classList.remove('attack-dim');
        this.badges.get(t.id)?.classList.remove('attack-dim');
        this.unitLayers.get(t.id)?.classList.remove('attack-dim');
        this.symbols.querySelector(`.t-label[data-id="${t.id}"]`)?.classList.remove('attack-dim');
        for (const b of this.symbols.querySelectorAll<SVGGElement>(`.badge[data-id="${t.id}"]`)) {
          b.classList.remove('attack-dim');
        }
      }
    }

    this.dimmed = !!keepBright;

    this.base.classList.toggle('has-focus', !!focus || attackLit.size > 0);

    // Only touch elements whose state can change: previously lit + newly lit.
    const next = new Set<TerritoryId>([...neighbours, ...attackLit]);
    if (focus) next.add(focus);
    if (this.selected) next.add(this.selected);
    for (const id of new Set([...this.lit, ...next])) {
      const outline = this.outlines.get(id)!;
      const units = this.unitLayers.get(id)!;
      const isAttackFrom = id === this.attackSource || id === this.attackFocusPair?.from || id === this.conquered;
      const isAttackTarget = (this.attackTargets.has(id) || id === this.attackFocusPair?.to) && id !== this.conquered;
      outline.classList.toggle('focus', id === focus);
      outline.classList.toggle('neighbour', neighbours.has(id) && !isAttackTarget);
      outline.classList.toggle('selected', id === this.selected);
      outline.classList.toggle('attack-from', isAttackFrom);
      outline.classList.toggle('attack-target', isAttackTarget);
      const tint = this.tints.get(id)!;
      tint.classList.toggle('attack-from', isAttackFrom);
      tint.classList.toggle('attack-target', isAttackTarget);
      for (const b of this.symbols.querySelectorAll<SVGGElement>(`.badge[data-id="${id}"]`)) {
        b.classList.toggle('focus', id === focus);
        b.classList.toggle('neighbour', !inAttackFlow && neighbours.has(id));
        b.classList.toggle('attack-from', isAttackFrom);
        b.classList.toggle('attack-target', isAttackTarget);
      }
      units.classList.toggle('focus', id === focus);
      units.classList.toggle('attack-from', isAttackFrom);
      units.classList.toggle('attack-target', isAttackTarget);
      const label = this.symbols.querySelector<SVGTextElement>(`.t-label[data-id="${id}"]`);
      label?.classList.toggle('attack-from', isAttackFrom);
      label?.classList.toggle('attack-target', isAttackTarget);
    }
    this.lit = next;
    // Shared borders are drawn twice: the focused territory has to win over its neighbours' dashes.
    for (const id of [this.attackSource, this.attackFocusPair?.from, this.selected, focus]) {
      const outline = id && this.outlines.get(id);
      if (outline && outline.nextSibling) outline.parentNode!.appendChild(outline);
    }
    for (const l of this.lanes) {
      const pair = this.attackFocusPair;
      const onAttackLane =
        !!pair &&
        ((l.a === pair.from && l.b === pair.to) || (l.a === pair.to && l.b === pair.from));
      const onPickLane =
        pickingTarget &&
        !!this.attackSource &&
        ((l.a === this.attackSource && this.attackTargets.has(l.b)) ||
          (l.b === this.attackSource && this.attackTargets.has(l.a)));
      const onLane =
        onAttackLane || onPickLane || (!pickingTarget && !!focus && (l.a === focus || l.b === focus));
      l.el.classList.toggle('active', onLane);
      l.el.classList.toggle('from-focus', !pickingTarget && onLane && focus === l.from);
      l.el.classList.toggle('to-focus', !pickingTarget && onLane && focus !== l.from);
    }
  }

  // ---------------------------------------------------------------------
  // Static artwork
  // ---------------------------------------------------------------------

  private buildLayers(): string {
    const { width: W, height: H, territories, decor } = this.data;

    const clipPaths = territories.map((t) => `<clipPath id="clip-${t.id}"><path d="${t.path}"/></clipPath>`).join('');
    const continentClips = this.data.continents
      .map((c) => `<clipPath id="cclip-${c.id}"><path d="${c.path}"/></clipPath>`)
      .join('');

    // Painterly tint: translucent wash + soft darker rim inside the border.
    const tints = territories
      .map(
        (t) => `<g class="tint" data-id="${t.id}" style="color:${TERRITORY_TINTS[t.id]}" clip-path="url(#clip-${t.id})">
          <path d="${t.path}" class="tint-fill"/>
          <path d="${t.path}" class="tint-rim r1"/><path d="${t.path}" class="tint-rim r2"/><path d="${t.path}" class="tint-rim r3"/>
        </g>`,
      )
      .join('');

    const continentRims = this.data.continents
      .map(
        (c) => `<g clip-path="url(#cclip-${c.id})" style="color:${CONTINENT_COLORS[c.id]}">
          <path d="${c.path}" class="continent-rim"/>
        </g>`,
      )
      .join('');

    // Decorations sorted by y so lower glyphs overlap higher ones naturally.
    // Baked into plain paths (no per-instance transform/opacity), see glyphs.ts.
    const glyphs: [number, string][] = [];
    const stamp = (list: [number, number, number, number][], kind: string) => {
      for (const [x, y, s, v] of list) glyphs.push([y, bakeGlyph(kind, v, x, y, s)]);
    };
    stamp(decor.dunes, 'dune');
    stamp(decor.rocks, 'rock');
    stamp(decor.trees, 'tree');
    stamp(decor.conifers, 'conifer');
    stamp(decor.mountains, 'mountain');
    glyphs.sort((a, b) => a[0] - b[0]);
    // Waves never overlap meaningfully, so all of them merge into two paths.
    const waves = bakeMerged('wave', decor.waves);

    const borders = territories.map((t) => `<path d="${t.path}"/>`).join('');
    const hits = territories
      .map((t) => `<path class="hit" data-id="${t.id}" d="${t.path}"><title>${esc(TERRITORIES.find((x) => x.id === t.id)!.name)}</title></path>`)
      .join('');

    const outlines = territories.map((t) => `<path class="outline" data-id="${t.id}" d="${t.path}"/>`).join('');

    const lanes = this.data.seaLanes
      .map((l) => {
        const d = lanePath(l.points);
        const [ex, ey] = l.points[l.points.length - 1];
        const [sx, sy] = l.points[0];
        let extra = '';
        if (l.wraps) {
          // Arrow + caption at the map edge for the wrap-around connection.
          const dir = l.wraps === 'west' ? -1 : 1;
          const label = l.wraps === 'west' ? 'to Kamchatka' : 'to Alaska';
          extra = `<path d="M${ex},${ey} l${-dir * 7},-4 l0,8 Z" class="lane-arrow"/>
            <text x="${ex - dir * 10}" y="${ey + 16}" text-anchor="${dir < 0 ? 'start' : 'end'}" class="lane-caption">${label}</text>`;
        } else {
          extra = `<circle cx="${ex}" cy="${ey}" r="2.4" class="lane-dot"/>`;
        }
        return `<g class="lane" data-a="${l.a}" data-b="${l.b}" data-from="${l.from}">
          <path d="${d}" class="lane-under"/><path d="${d}" class="lane-line"/>
          <circle cx="${sx}" cy="${sy}" r="2.4" class="lane-dot"/>${extra}
        </g>`;
      })
      .join('');

    // Dashed leader from an offshore badge back to its island.
    const leaders = territories
      .filter((t) => OFFSHORE_BADGES[t.id])
      .map((t) => {
        const [ax, ay] = t.anchor;
        const [bx, by] = badgePoint(t);
        return `<g class="badge-leader"><path d="M${bx},${by} L${ax},${ay}"/><circle cx="${ax}" cy="${ay}" r="2"/></g>`;
      })
      .join('');

    // Fort stone, then units, then count disc — paint order so miniatures aren't buried.
    const badgeForts = territories
      .map((t) => {
        const [x, y] = badgePoint(t);
        return `<g class="badge badge-fort" data-id="${t.id}" transform="translate(${x},${y})">
          <g class="sym-scale"><g class="badge-inner"><use href="#fort"/></g></g>
        </g>`;
      })
      .join('');
    const badgeCounts = territories
      .map((t) => {
        const [x, y] = badgePoint(t);
        const offshore = OFFSHORE_BADGES[t.id] ? ' offshore' : '';
        return `<g class="badge badge-count${offshore}" data-id="${t.id}" transform="translate(${x},${y})">
          <g class="sym-scale"><g class="badge-inner">
            <circle r="10.2" class="badge-disc"/>
            <circle r="10.2" class="badge-shine"/>
            <text class="badge-num" y="4.6">–</text>
          </g></g>
        </g>`;
      })
      .join('');

    const labels = territories
      .map((t) => {
        const [x, y] = badgePoint(t);
        const lines = splitName(TERRITORIES.find((tt) => tt.id === t.id)!.name);
        const tspans = lines.map((l, i) => `<tspan x="0" dy="${i === 0 ? 0 : 11}">${esc(l)}</tspan>`).join('');
        return `<g transform="translate(${x},${y})"><g class="sym-scale"><text class="t-label" data-id="${t.id}" y="27">${tspans}</text></g></g>`;
      })
      .join('');

    const continentLabels = CONTINENT_LABELS.map(({ id, at, rotate }) => {
      const [x, y] = project(at);
      const c = CONTINENTS.find((cc) => cc.id === id)!;
      return `<g transform="translate(${x},${y}) rotate(${rotate})" style="color:${CONTINENT_COLORS[id]}">
        ${c.name
          .toUpperCase()
          .split(' ')
          .map((w, i, all) => `<text class="c-label" text-anchor="middle" y="${(i - (all.length - 1)) * 28}">${esc(w)}</text>`)
          .join('')}
        <text class="c-bonus" text-anchor="middle" y="17">✦ bonus +${c.bonus} ✦</text>
      </g>`;
    }).join('');

    const oceanLabels = OCEAN_LABELS.map(({ text, at, size, rotate = 0 }) => {
      const [x, y] = project(at);
      return `<text class="o-label ${size < 14 ? 'minor' : ''}" font-size="${size}" text-anchor="middle" transform="translate(${x},${y}) rotate(${rotate})">${esc(text)}</text>`;
    }).join('');

    // Portolan-style rhumb lines radiating from the compass roses.
    const rhumbs = (c: Point, n: number, len: number) =>
      Array.from({ length: n }, (_, i) => {
        const a = (i * 2 * Math.PI) / n;
        return `M${c[0]},${c[1]} L${(c[0] + Math.cos(a) * len).toFixed(0)},${(c[1] + Math.sin(a) * len).toFixed(0)}`;
      }).join(' ');
    const compassA = project([-128, -36]);
    const cartouche = project([-30, -44]);

    const F = FRAME;
    const bleed = SEA_BLEED;
    const boardW = W + F * 2;
    const boardH = H + F * 2;
    const svgH = boardH + bleed * 2;
    // Gradient locked to the playfield so extended sea stays the same colour (no seam).
    const seaCx = -F + boardW * 0.5;
    const seaCy = -F + boardH * 0.45;
    const seaR = (0.7 * Math.hypot(boardW, boardH)) / Math.SQRT2;
    const svgAttrs = (cls: string) =>
      `class="layer ${cls}" xmlns="http://www.w3.org/2000/svg" width="${boardW}" height="${svgH}" viewBox="${-F} ${-F - bleed} ${boardW} ${svgH}"`;

    const base = `<svg ${svgAttrs('layer-base')} aria-hidden="true">
      <defs>
        ${symbolDefs()}
        <radialGradient id="sea-grad" gradientUnits="userSpaceOnUse" cx="${seaCx}" cy="${seaCy}" r="${seaR}">
          <stop offset="0%" stop-color="${SEA_LIGHT}"/>
          <stop offset="100%" stop-color="${SEA}"/>
        </radialGradient>
        ${clipPaths}${continentClips}
        <filter id="glow" x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="3" result="b"/>
          <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
        </filter>
      </defs>
      <rect x="${-F}" y="${-F - bleed}" width="${boardW}" height="${svgH}" fill="url(#sea-grad)"/>
      <path class="rhumbs" d="${rhumbs(compassA, 32, 2600)}"/>
      <g class="waves">${waves}</g>
      <g class="coast">
        <path d="${this.data.ripplePath}" class="ripple w4"/>
        <path d="${this.data.ripplePath}" class="ripple-gap w4g"/>
        <path d="${this.data.ripplePath}" class="ripple w3"/>
        <path d="${this.data.ripplePath}" class="ripple-gap w3g"/>
        <path d="${this.data.ripplePath}" class="ripple w2"/>
        <path d="${this.data.ripplePath}" class="ripple-gap w2g"/>
        <path d="${this.data.ripplePath}" class="ripple w1"/>
      </g>
      <path d="${this.data.landPath}" class="land"/>
      <g class="continent-rims">${continentRims}</g>
      <g class="borders">${borders}</g>
      <g class="tints">${tints}</g>
      <path d="${this.data.landPath}" class="coastline"/>
      <g class="outlines">${outlines}</g>
      <g class="decor">${glyphs.map((g) => g[1]).join('')}</g>
      <g class="sea-labels">${oceanLabels}</g>
      <g class="continent-labels">${continentLabels}</g>
      <g transform="translate(${compassA[0]},${compassA[1]})" class="compass">${compassRose(62)}</g>
      ${this.cartouche(cartouche)}
      <image id="paper" x="${-F}" y="${-F - bleed}" width="${boardW}" height="${svgH}" preserveAspectRatio="none"/>
    </svg>`;

    const overlay = `<svg ${svgAttrs('layer-overlay')} role="img" aria-label="World map with 42 territories">
      <g class="lanes">${lanes}</g>
      <g class="hits">${hits}</g>
    </svg>`;

    // No clip: units may overhang the sea at a coast; unitMotion keeps them off neighbouring land.
    const unitLayers = territories.map((t) => `<g class="unit-layer" data-id="${t.id}"></g>`).join('');

    const symbols = `<svg ${svgAttrs('layer-symbols')} aria-hidden="true">
      <defs>${symbolDefs()}</defs>
      <g class="badge-leaders">${leaders}</g>
      <g class="badge-forts">${badgeForts}</g>
      <g class="battle-ground"></g>
      <g class="armies">${unitLayers}</g>
      <g class="march-overlay"></g>
      <g class="badge-counts">${badgeCounts}</g>
      <g class="labels">${labels}</g>
      <g class="battle-fx"></g>
    </svg>`;

    return `<div class="world">${base}${overlay}${symbols}</div>`;
  }

  private cartouche([x, y]: Point): string {
    // Unrolled scroll banner with the working title.
    return `<g class="cartouche" transform="translate(${x},${y})">
      <path d="M-120,-30 C-60,-38 60,-38 120,-30 L120,22 C60,14 -60,14 -120,22 Z" fill="#efe0bb" stroke="${INK}" stroke-width="1.4"/>
      <path d="M-120,-30 C-134,-30 -138,-14 -128,-8 C-122,-4 -116,-10 -120,-16" fill="#d9c597" stroke="${INK}" stroke-width="1.2"/>
      <path d="M120,22 C134,22 138,6 128,0 C122,-4 116,2 120,8" fill="#d9c597" stroke="${INK}" stroke-width="1.2"/>
      <path d="M-108,-22 C-55,-29 55,-29 108,-22 M-108,14 C-55,7 55,7 108,14" fill="none" stroke="${INK}" stroke-width=".6" stroke-opacity=".6"/>
      <text class="cartouche-title" text-anchor="middle" y="-2">Conquest</text>
      <text class="cartouche-sub" text-anchor="middle" y="11">A Chart of the Known World</text>
    </g>`;
  }
}
