/**
 * Experimental WebGL map: extruded territories, same pan/zoom + game API as the SVG board.
 * Enable with `?renderer=three` on the dev URL.
 */
import * as THREE from 'three';
import { NEIGHBOURS, TERRITORIES, type TerritoryId } from '../data/world';
import type { DemoState } from '../demo';
import type { DiceOutcome } from '../game/combat';
import { CLASH_ROUTE_T } from './battleFormation';
import { SEA, SEA_LIGHT } from './symbols';
import { PanZoom, type View } from './panzoom';
import { TERRITORY_TINTS } from './renderer';
import type { MapEvents, MapView, TerritoryState } from './mapView';
import { extrudeTerritoryMesh } from './three/svgShapes';
import type { GeneratedMap, GeneratedTerritory, Point } from './types';
import { marchRoute, pointAlongPolyline, territoryBadgePoint } from './marchRoute';

const MARGIN = 0;
const MARCH_MS = 1400;
const STANCE_MS = 750;

function hexToThree(color: string): THREE.Color {
  return new THREE.Color(color);
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => window.setTimeout(r, ms));
}

function tween(ms: number, fn: (u: number) => void): Promise<void> {
  return new Promise((resolve) => {
    const t0 = performance.now();
    const tick = (now: number) => {
      const u = Math.min(1, (now - t0) / ms);
      fn(u);
      if (u < 1) requestAnimationFrame(tick);
      else resolve();
    };
    requestAnimationFrame(tick);
  });
}

let hitCtx: CanvasRenderingContext2D | null = null;

/** Hit-test helper: map uses SVG paths in the same coordinate system as pan/zoom content. */
function territoryAtPoint(territories: GeneratedTerritory[], x: number, y: number): TerritoryId | null {
  if (!hitCtx) {
    const canvas = document.createElement('canvas');
    hitCtx = canvas.getContext('2d');
  }
  if (!hitCtx) return null;
  for (let i = territories.length - 1; i >= 0; i--) {
    const t = territories[i];
    const { minX, minY, maxX, maxY } = t.bbox;
    if (x < minX || x > maxX || y < minY || y > maxY) continue;
    const path = new Path2D(t.path);
    if (hitCtx.isPointInPath(path, x, y)) return t.id;
  }
  return null;
}

interface TerritoryVisual {
  mesh: THREE.Mesh;
  material: THREE.MeshStandardMaterial;
  label: HTMLElement;
  baseColor: THREE.Color;
}

export class WorldMapViewThree implements MapView {
  readonly root: HTMLElement;
  readonly hudLayer: HTMLElement;
  readonly panZoom: PanZoom;

  private readonly data: GeneratedMap;
  private readonly events: MapEvents;
  private readonly world: HTMLElement;
  private readonly labelsLayer: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.OrthographicCamera;
  /** SVG map plane: y-down paths converted to Three.js space. */
  private readonly board: THREE.Group;
  private readonly marchGroup: THREE.Group;
  private readonly visuals = new Map<TerritoryId, TerritoryVisual>();
  private readonly hitPaths: GeneratedTerritory[];

  private hovered: TerritoryId | null = null;
  private selected: TerritoryId | null = null;
  private attackSource: TerritoryId | null = null;
  private attackTargets = new Set<TerritoryId>();
  private attackFocusPair: { from: TerritoryId; to: TerritoryId } | null = null;
  private battleCtx: {
    from: TerritoryId;
    to: TerritoryId;
    route: Point[];
    attackerColor: string;
    defenderColor: string;
  } | null = null;

  private clashPulse: number | null = null;

  constructor(container: HTMLElement, data: GeneratedMap, events: MapEvents = {}) {
    this.data = data;
    this.events = events;
    this.hitPaths = data.territories;

    container.classList.add('map-stage', 'map-three');
    this.root = container;

    this.world = document.createElement('div');
    this.world.className = 'world map-three-world';
    this.world.style.width = `${data.width}px`;
    this.world.style.height = `${data.height}px`;
    container.appendChild(this.world);

    this.labelsLayer = document.createElement('div');
    this.labelsLayer.className = 'map-three-labels sym-scale';
    this.labelsLayer.setAttribute('aria-hidden', 'true');
    this.labelsLayer.style.width = `${data.width}px`;
    this.labelsLayer.style.height = `${data.height}px`;

    this.hudLayer = document.createElement('div');
    this.hudLayer.className = 'map-hud-layer';
    container.appendChild(this.hudLayer);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(SEA);

    // One transform for all map art: SVG uses y-down, same as HTML badge top/left.
    this.board = new THREE.Group();
    this.board.scale.set(1, -1, 1);
    this.board.position.set(0, data.height, 0);
    this.scene.add(this.board);

    this.marchGroup = new THREE.Group();
    this.board.add(this.marchGroup);

    const seaGeo = new THREE.PlaneGeometry(data.width + 80, data.height + 80);
    const seaMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(SEA_LIGHT), roughness: 1 });
    const sea = new THREE.Mesh(seaGeo, seaMat);
    sea.position.set(data.width / 2, data.height / 2, -2);
    sea.receiveShadow = true;
    this.board.add(sea);

    const light = new THREE.DirectionalLight(0xfff4e0, 1.05);
    light.position.set(data.width * 0.4, data.height * 0.25, 600);
    this.scene.add(light);
    this.scene.add(new THREE.AmbientLight(0xc8b898, 0.62));

    for (const t of data.territories) {
      const base = hexToThree(TERRITORY_TINTS[t.id]);
      const mesh = extrudeTerritoryMesh(t.path, base);
      const material = mesh.material as THREE.MeshStandardMaterial;
      this.board.add(mesh);

      const label = document.createElement('div');
      label.className = 'map-three-badge badge-count';
      label.dataset.id = t.id;
      label.innerHTML = `<span class="badge-inner"><span class="armies">–</span></span>`;
      const [bx, by] = territoryBadgePoint(data, t.id);
      label.style.left = `${bx}px`;
      label.style.top = `${by}px`;
      this.labelsLayer.appendChild(label);

      this.visuals.set(t.id, { mesh, material, label, baseColor: base.clone() });
    }

    // 1 map unit = 1 canvas pixel — must match pan/zoom + HTML labels.
    this.camera = new THREE.OrthographicCamera(0, data.width, data.height, 0, 0.1, 4000);
    this.camera.position.set(data.width / 2, data.height / 2, 800);
    this.camera.lookAt(data.width / 2, data.height / 2, 0);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(data.width, data.height, false);
    this.renderer.shadowMap.enabled = true;
    this.renderer.domElement.className = 'map-three-canvas';
    this.world.appendChild(this.renderer.domElement);
    this.world.appendChild(this.labelsLayer);

    this.panZoom = new PanZoom({
      surface: container,
      target: this.world,
      contentWidth: data.width,
      contentHeight: data.height,
      margin: MARGIN,
      fitMode: 'width',
      enableWheel: true,
      enablePan: true,
      maxZoom: 7,
      onChange: (v) => {
        this.events.onViewChange?.(v);
        this.syncLabelScale(v.k);
      },
    });
    this.panZoom.fit(false);
    this.syncLabelScale(this.panZoom.current.k);

    this.bindEvents();
    this.setOwnership(null);
    this.startRenderLoop();
  }

  private startRenderLoop(): void {
    const render = () => {
      requestAnimationFrame(render);
      if (this.clashPulse !== null) {
        const pulse = 0.5 + 0.5 * Math.sin(performance.now() * 0.012);
        for (const child of this.marchGroup.children) {
          if (child instanceof THREE.Mesh) {
            child.position.z = 18 + pulse * 6;
          }
        }
      }
      this.renderer.render(this.scene, this.camera);
    };
    render();
  }

  private syncLabelScale(k: number): void {
    const s = Math.min(1.45, Math.max(0.85, Math.pow(k, -0.6)));
    this.labelsLayer.style.setProperty('--sym-scale', s.toFixed(3));
  }

  private bindEvents(): void {
    const pick = (e: PointerEvent): TerritoryId | null => {
      const rect = this.root.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const [mx, my] = this.panZoom.screenToContent(sx, sy);
      return territoryAtPoint(this.hitPaths, mx, my);
    };

    this.root.addEventListener('pointerover', (e) => {
      if (this.panZoom.isGesturing || (e as PointerEvent).pointerType === 'touch') return;
      if ((e.target as Element).closest('.map-hud-layer')) return;
      const id = pick(e as PointerEvent);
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
      const id = pick(e as PointerEvent);
      if (id && this.events.onTerritoryClick?.(id)) return;
      this.select(id != null && id === this.selected ? null : (id ?? null));
    });
  }

  setOwnership(state: Map<TerritoryId, TerritoryState> | null): void {
    this.root.classList.toggle('demo', !!state);
    for (const t of TERRITORIES) {
      const v = this.visuals.get(t.id)!;
      const s = state?.get(t.id);
      const color = s ? s.color : TERRITORY_TINTS[t.id];
      v.baseColor = hexToThree(color);
      v.material.color.copy(v.baseColor);
      v.material.emissive.setHex(0x000000);
      v.label.style.color = s ? s.color : '';
      v.label.classList.toggle('owned', !!s);
      v.label.querySelector('.armies')!.textContent = s ? String(s.armies) : '–';
    }
    this.refreshHighlight();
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

  preview(id: TerritoryId | null): void {
    this.hovered = id;
    this.refreshHighlight();
  }

  badgeMapPoint(id: TerritoryId): Point {
    return territoryBadgePoint(this.data, id);
  }

  contentToScreen(px: number, py: number): { x: number; y: number } {
    return this.panZoom.contentToScreen(px, py);
  }

  captureView(): View {
    return this.panZoom.current;
  }

  async restoreView(view: View): Promise<void> {
    this.root.classList.add('camera-moving');
    await this.panZoom.restoreView(view, true, 440);
    this.root.classList.remove('camera-moving');
  }

  attackButtonScale(): number {
    const k = this.panZoom.current.k;
    const fit = this.panZoom.fittedZoom;
    if (k <= fit * 1.01) return 1;
    const ratio = k / fit;
    return Math.min(2.35, 1 + (ratio - 1) * 0.72);
  }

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
    this.root.classList.add('camera-moving');
    this.panZoom.focusBounds(minX, minY, maxX, maxY, 72, true, 440);
    await this.panZoom.waitForSettle();
    this.root.classList.remove('camera-moving');
  }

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
    this.root.classList.add('camera-moving');
    this.panZoom.focusBounds(minX, minY, maxX, maxY, 36, true, 440);
    await this.panZoom.waitForSettle();
    this.root.classList.remove('camera-moving');
  }

  battleAnchor(from: TerritoryId, to: TerritoryId): Point {
    const route = marchRoute(this.data, from, to);
    if (route.length < 2) {
      const a = territoryBadgePoint(this.data, from);
      const b = territoryBadgePoint(this.data, to);
      return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    }
    return pointAlongPolyline(route, CLASH_ROUTE_T);
  }

  syncArmyBadge(id: TerritoryId, armies: number): void {
    const label = this.visuals.get(id)?.label.querySelector('.armies');
    if (label) label.textContent = String(armies);
  }

  clearBattleOverlay(): void {
    this.battleCtx = null;
    this.clashPulse = null;
    this.marchGroup.clear();
  }

  concludeBattle(demo: DemoState): void {
    const ctx = this.battleCtx;
    this.clearBattleOverlay();
    for (const t of TERRITORIES) {
      const p = demo.players[demo.owner.get(t.id)!];
      const armies = demo.armies.get(t.id)!;
      const v = this.visuals.get(t.id)!;
      v.baseColor = hexToThree(p.color);
      v.material.color.copy(v.baseColor);
      v.label.style.color = p.color;
      v.label.classList.add('owned');
      v.label.querySelector('.armies')!.textContent = String(armies);
    }
    if (ctx) {
      for (const id of [ctx.from, ctx.to] as const) {
        const p = demo.players[demo.owner.get(id)!];
        const armies = demo.armies.get(id)!;
        const v = this.visuals.get(id)!;
        v.baseColor = hexToThree(p.color);
        v.material.color.copy(v.baseColor);
        v.label.querySelector('.armies')!.textContent = String(armies);
      }
    }
  }

  /** Map content coords (y-down) → board local space. */
  private mapPointToLocal(p: Point): THREE.Vector3 {
    return new THREE.Vector3(p[0], p[1], 16);
  }

  private spawnMarchMarker(color: string): THREE.Mesh {
    const geo = new THREE.ConeGeometry(5, 14, 6);
    const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.5 });
    const m = new THREE.Mesh(geo, mat);
    m.rotation.x = Math.PI / 2;
    return m;
  }

  async runMarch(
    from: TerritoryId,
    to: TerritoryId,
    commit: number,
    attackerColor: string,
    fromArmies: number,
    _defArmies: number,
    _defColor: string,
  ): Promise<void> {
    const route = marchRoute(this.data, from, to);
    this.battleCtx = { from, to, route, attackerColor, defenderColor: _defColor };
    this.marchGroup.clear();

    const stay = fromArmies - commit;
    this.syncArmyBadge(from, stay);

    const count = Math.min(8, Math.max(2, Math.ceil(commit / 2)));
    const markers: THREE.Mesh[] = [];
    for (let i = 0; i < count; i++) {
      const m = this.spawnMarchMarker(attackerColor);
      this.marchGroup.add(m);
      markers.push(m);
    }

    const place = (t: number) => {
      const p = pointAlongPolyline(route, t);
      const v = this.mapPointToLocal(p);
      markers.forEach((m, i) => {
        const jitter = (i - (count - 1) / 2) * 4;
        m.position.set(v.x + jitter, v.y, v.z);
      });
    };

    place(0);
    await tween(MARCH_MS, (u) => place(u * 0.92));
    await tween(STANCE_MS, (u) => {
      const wobble = Math.sin(u * Math.PI * 4) * 2;
      markers.forEach((m, i) => {
        m.position.z = 16 + wobble + (i % 2) * 2;
      });
    });
  }

  startBattleClash(_to: TerritoryId): () => void {
    this.clashPulse = performance.now();
    return () => {
      this.clashPulse = null;
    };
  }

  async playBattleCasualties(
    _from: TerritoryId,
    _to: TerritoryId,
    engaged: number,
    _outcome: DiceOutcome,
    opts?: { marchSurvivors?: number; skipDefenderReform?: boolean },
  ): Promise<void> {
    const survivors = opts?.marchSurvivors ?? engaged;
    const ctx = this.battleCtx;
    if (ctx && survivors > 0) {
      const route = ctx.route;
      const p = pointAlongPolyline(route, 0.88);
      const v = this.mapPointToLocal(p);
      this.marchGroup.clear();
      const m = this.spawnMarchMarker(ctx.attackerColor);
      m.position.copy(v);
      this.marchGroup.add(m);
    } else if (!opts?.marchSurvivors) {
      this.marchGroup.clear();
    }
    if (!opts?.skipDefenderReform) await sleep(280);
    await sleep(280);
  }

  async playConquestSequence(demo: DemoState, from: TerritoryId, to: TerritoryId): Promise<void> {
    const ctx = this.battleCtx;
    if (!ctx) {
      this.concludeBattle(demo);
      return;
    }
    const attacker = demo.players[demo.owner.get(to)!];
    const vTo = this.visuals.get(to)!;
    vTo.material.emissive.setHex(0x442200);
    await Promise.all([
      tween(MARCH_MS, (u) => {
        const p = pointAlongPolyline(ctx.route, 0.88 + u * 0.1);
        const pos = this.mapPointToLocal(p);
        this.marchGroup.children.forEach((c) => c.position.copy(pos));
      }),
      sleep(1200),
    ]);
    vTo.material.emissive.setHex(0x000000);
    vTo.baseColor = hexToThree(attacker.color);
    vTo.material.color.copy(vTo.baseColor);
    this.syncArmyBadge(to, demo.armies.get(to)!);
    this.syncArmyBadge(from, demo.armies.get(from)!);
    this.clearBattleOverlay();
    this.setOwnership(
      new Map(
        TERRITORIES.map((t) => [
          t.id,
          {
            color: demo.players[demo.owner.get(t.id)!].color,
            armies: demo.armies.get(t.id)!,
          },
        ]),
      ),
    );
  }

  async runRetreat(from: TerritoryId, to: TerritoryId): Promise<void> {
    const route = [...marchRoute(this.data, from, to)].reverse();
    const color = this.battleCtx?.attackerColor ?? '#888';
    this.marchGroup.clear();
    const m = this.spawnMarchMarker(color);
    this.marchGroup.add(m);
    await tween(MARCH_MS, (u) => {
      const p = pointAlongPolyline(route, u);
      m.position.copy(this.mapPointToLocal(p));
    });
    this.marchGroup.clear();
  }

  setAttackVisuals(
    source: TerritoryId | null,
    targets: Iterable<TerritoryId>,
    activePair: { from: TerritoryId; to: TerritoryId } | null = null,
  ): void {
    this.attackSource = source;
    this.attackTargets = new Set(targets);
    this.attackFocusPair = activePair;
    this.root.classList.toggle('attack-mode', !!source || !!activePair);
    this.refreshHighlight();
  }

  private attackBrightTerritories(): Set<TerritoryId> | null {
    if (!this.root.classList.contains('attack-flow')) return null;
    if (this.attackFocusPair) return new Set([this.attackFocusPair.from, this.attackFocusPair.to]);
    if (this.attackSource) return new Set<TerritoryId>([this.attackSource, ...this.attackTargets]);
    return new Set();
  }

  private attackFlowHoverAllowed(id: TerritoryId | null): boolean {
    if (!id) return true;
    const bright = this.attackBrightTerritories();
    if (!bright) return true;
    return bright.has(id);
  }

  private refreshHighlight(): void {
    const focus = this.hovered ?? this.selected;
    const inAttackFlow = this.root.classList.contains('attack-flow');
    const neighbours = inAttackFlow
      ? new Set<TerritoryId>()
      : new Set(focus ? NEIGHBOURS.get(focus)! : []);

    const attackLit = new Set<TerritoryId>([...this.attackTargets]);
    if (this.attackSource) attackLit.add(this.attackSource);
    if (this.attackFocusPair) {
      attackLit.add(this.attackFocusPair.from);
      attackLit.add(this.attackFocusPair.to);
    }

    for (const t of TERRITORIES) {
      const v = this.visuals.get(t.id)!;
      const isFocus = t.id === focus;
      const isNeighbour = neighbours.has(t.id);
      const attackDim = inAttackFlow && attackLit.size > 0 && !attackLit.has(t.id);
      const isAttackFrom = t.id === this.attackSource;
      const isAttackTarget = this.attackTargets.has(t.id);

      v.label.classList.toggle('focus', isFocus);
      v.label.classList.toggle('neighbour', isNeighbour && !isFocus);
      v.label.classList.toggle('attack-dim', attackDim);
      v.label.classList.toggle('attack-from', isAttackFrom);
      v.label.classList.toggle('attack-target', isAttackTarget);

      let emissive = 0x000000;
      let intensity = 0;
      if (isFocus) {
        emissive = 0x554422;
        intensity = 0.35;
      } else if (isNeighbour) {
        emissive = 0x332211;
        intensity = 0.18;
      }
      if (isAttackFrom) {
        emissive = 0x113366;
        intensity = 0.45;
      }
      if (isAttackTarget) {
        emissive = 0x661111;
        intensity = 0.4;
      }
      if (attackDim) intensity *= 0.15;

      v.material.emissive.setHex(emissive);
      v.material.emissiveIntensity = intensity;
      v.material.color.copy(v.baseColor);
      if (attackDim) v.material.color.multiplyScalar(0.55);
    }

    this.root.classList.toggle('has-focus', !!focus || inAttackFlow);
  }
}
