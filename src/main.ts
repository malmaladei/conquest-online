/**
 * App entry: mounts the map, HUD controls, legend and the info card.
 * Fonts come from the Google Fonts CDN (see index.html).
 */
import './style.css';

import { IS_FIREFOX } from './map/browser';
import { SEA, SEA_LIGHT } from './map/symbols';
import { CONTINENTS, TERRITORIES, type TerritoryId } from './data/world';

if (IS_FIREFOX) document.documentElement.classList.add('is-firefox');
const root = document.documentElement;
root.style.setProperty('--sea', SEA);
root.style.setProperty('--sea-light', SEA_LIGHT);
import { generateDemo, type DemoState } from './demo';
import mapData from './map/generated/map.json';
import type { MapView } from './map/mapView';
import { CONTINENT_COLORS, WorldMapView, type TerritoryState } from './map/renderer';
import type { GeneratedMap } from './map/types';
import { AttackController, type AttackPhase } from './ui/attackController';
import { AttackPanel } from './ui/attackPanel';
import { InfoCard } from './ui/infoCard';

/** Demo UI treats player 0 as the human attacker. */
const HUMAN_PLAYER = 0;

const app = document.querySelector<HTMLDivElement>('#app')!;
app.innerHTML = `
  <div class="stage"></div>
  <section class="controls panel" aria-label="Board options">
    <label class="switch">
      <input type="checkbox" id="demo-toggle" checked />
      <span class="switch-track"><span class="switch-thumb"></span></span>
      <span>Demo game</span>
    </label>
    <div class="segmented" role="radiogroup" aria-label="Players">
      ${[2, 3, 4].map((n) => `<button data-players="${n}" role="radio" aria-checked="${n === 3}" class="${n === 3 ? 'active' : ''}">${n}P</button>`).join('')}
    </div>
    <button class="btn" id="reshuffle" title="Deal a new random game">Reshuffle</button>
  </section>

  <section class="legend panel" aria-label="Legend"></section>

  <p class="hint" id="hint">Tap a territory · pinch or scroll to zoom</p>
`;

const stage = app.querySelector<HTMLDivElement>('.stage')!;
const legend = app.querySelector<HTMLElement>('.legend')!;
const hint = app.querySelector<HTMLParagraphElement>('#hint')!;
const demoToggle = app.querySelector<HTMLInputElement>('#demo-toggle')!;
const segmented = app.querySelector<HTMLElement>('.segmented')!;
const reshuffle = app.querySelector<HTMLButtonElement>('#reshuffle')!;

let demo: DemoState | null = null;
let playerCount = 3;
let selected: TerritoryId | null = null;

function syncHint(phase: AttackPhase): void {
  if (!hint) return;
  const lines: Record<AttackPhase, string> = {
    idle: matchMedia('(hover: none)').matches
      ? 'Tap your territory · ⚔ Attack when shown'
      : 'Hover your territory · ⚔ Attack when shown',
    pickTarget: 'Click an enemy neighbour to attack',
    chooseCommit: 'Step 1 — choose armies · March',
    marching: 'Armies marching…',
    readyToRoll: 'Step 2 — roll dice',
    rolling: 'Dice rolling · units fighting',
    fighting: 'Applying losses…',
    decision: 'Step 3 — attack again or retreat',
  };
  hint.textContent = demo ? lines[phase] : 'Tap a territory · pinch or scroll to zoom';
}

let attack: AttackController;

const useThreeRenderer = new URLSearchParams(location.search).get('renderer') === 'three';
if (useThreeRenderer) {
  document.documentElement.classList.add('renderer-three');
  hint.textContent = 'Three.js map · pinch or scroll to zoom';
}

const mapEvents = {
  onSelect: (id: TerritoryId | null) => {
    selected = id;
    if (attack.phase === 'idle') card.show(id, demo);
    attack.onSelect(id);
  },
  onHover: (id: TerritoryId | null) => attack.onHover(id),
  onViewChange: () => attack.onViewChange(),
  onTerritoryClick: (id: TerritoryId) => attack.handleTerritoryClick(id),
};

// Three.js is large, so it is only fetched for the experimental 3D map.
const map: MapView = useThreeRenderer
  ? new (await import('./map/rendererThree')).WorldMapViewThree(stage, mapData as GeneratedMap, mapEvents)
  : new WorldMapView(stage, mapData as GeneratedMap, mapEvents);

const card = new InfoCard(app, {
  onClose: () => {
    if (attack.phase !== 'idle') attack.cancel();
    else map.select(null);
  },
  onNeighbourHover: (id) => {
    if (attack.phase !== 'idle') return;
    map.preview(id);
  },
  onNeighbourClick: (id) => map.select(id, true),
});

const attackPanel = new AttackPanel(map.hudLayer, {
  onCancel: () => attack.cancel(),
  onCommitChange: (d) => attack.changeCommit(d),
  onMarch: () => void attack.marchAndFight(),
  onRollDice: () => attack.rollDice(),
  onAttackAgain: () => attack.attackAgain(),
  onRetreat: () => void attack.retreat(),
});

attack = new AttackController({
  map,
  getDemo: () => demo,
  humanPlayer: HUMAN_PLAYER,
  panel: attackPanel,
  onStateChange: () => {
    if (attack.phase !== 'idle') card.el.classList.remove('open');
  },
  applyDemo: () => applyDemo(),
  refreshLegend: () => {
    if (demo) renderLegend();
  },
  syncHint,
});

function applyDemo(): void {
  if (demo) {
    const state = new Map<TerritoryId, TerritoryState>();
    for (const t of TERRITORIES) {
      state.set(t.id, { color: demo.players[demo.owner.get(t.id)!].color, armies: demo.armies.get(t.id)! });
    }
    map.setOwnership(state);
  } else {
    map.setOwnership(null);
    attack.reset();
  }
  app.classList.toggle('is-demo', !!demo);
  segmented.querySelectorAll('button').forEach((b) => (b.disabled = !demo));
  reshuffle.disabled = !demo;
  renderLegend();
  if (attack.phase === 'idle') card.show(selected, demo);
}

function renderLegend(): void {
  if (demo) {
    const d = demo;
    const rows = d.players
      .map((p) => {
        const owned = TERRITORIES.filter((t) => d.owner.get(t.id) === p.id);
        const armies = owned.reduce((s, t) => s + d.armies.get(t.id)!, p.id === HUMAN_PLAYER ? attack.engagedArmies : 0);
        const you = p.id === HUMAN_PLAYER ? ' · you' : '';
        return `<li><span class="dot" style="background:${p.color}"></span><b>${p.name}</b>${you}
          <span class="muted">${owned.length} terr. · ${armies} armies</span></li>`;
      })
      .join('');
    legend.innerHTML = `<h3>Players</h3><ul>${rows}</ul>`;
  } else {
    const rows = CONTINENTS.map(
      (c) => `<li><span class="dot" style="background:${CONTINENT_COLORS[c.id]}"></span>${c.name}
        <span class="muted">+${c.bonus}</span></li>`,
    ).join('');
    legend.innerHTML = `<h3>Continents</h3><ul>${rows}</ul>`;
  }
}

demoToggle.addEventListener('change', () => {
  demo = demoToggle.checked ? generateDemo(playerCount) : null;
  attack.reset();
  applyDemo();
});
segmented.addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-players]');
  if (!btn || !demo) return;
  playerCount = Number(btn.dataset.players);
  segmented.querySelectorAll('button').forEach((b) => {
    b.classList.toggle('active', b === btn);
    b.setAttribute('aria-checked', String(b === btn));
  });
  demo = generateDemo(playerCount);
  attack.reset();
  applyDemo();
});
reshuffle.addEventListener('click', () => {
  demo = generateDemo(playerCount);
  attack.reset();
  applyDemo();
});
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (attack.phase !== 'idle') attack.cancel();
    else map.select(null);
  }
});

const params = new URLSearchParams(location.search);
const demoParam = params.get('demo');
if (demoParam === '0' || demoParam === 'off') {
  demoToggle.checked = false;
  demo = null;
} else {
  if (demoParam != null && demoParam !== '') {
    playerCount = Math.min(4, Math.max(2, Number(demoParam) || 3));
  }
  demoToggle.checked = true;
  segmented.querySelectorAll('button').forEach((b) => {
    b.classList.toggle('active', b.dataset.players === String(playerCount));
    b.setAttribute('aria-checked', String(b.dataset.players === String(playerCount)));
  });
  demo = generateDemo(playerCount);
}
applyDemo();
syncHint('idle');
const focus = params.get('focus') as TerritoryId | null;
if (focus && TERRITORIES.some((t) => t.id === focus)) {
  const t = (mapData as GeneratedMap).territories.find((x) => x.id === focus)!;
  map.panZoom.focusOn(t.anchor[0], t.anchor[1], Number(params.get('zoom')) || 2.4, false);
  if (params.has('select')) map.select(focus);
}
