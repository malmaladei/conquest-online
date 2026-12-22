/**
 * Hand-crafted SVG symbols for the illustrated map (all original artwork).
 * Symbols are drawn around (0, 0) in map units.
 */

export const INK = '#3b2a1a';
/** Outer stop of the sea radial gradient (also used for page letterbox). */
export const SEA = '#b9c3a9';
/** Inner stop of the sea radial gradient. */
export const SEA_LIGHT = '#c6cdb3';

/**
 * Decoration glyphs (trees, mountains, dunes, rocks, waves) live in
 * glyphs.ts and are baked into plain paths; only the fort is a <symbol>.
 */
const SYMBOLS_EXTRA = `
  <!-- Marching miniatures (player colour via currentColor on coat / trim) -->
  <symbol id="unit-infantry" overflow="visible">
    <ellipse cx="0.5" cy="4.2" rx="4.2" ry="1.3" fill="${INK}" fill-opacity=".2"/>
    <path d="M-1.2,3.2 L-1.4,4.8 L1.4,4.8 L1.2,3.2 Z" fill="#5c4028"/>
    <path d="M-1.5,3.2 C-1.6,1.2 -0.2,0.2 0,0.2 C0.2,0.2 1.6,1.2 1.5,3.2 Z" fill="currentColor" fill-opacity=".92"/>
    <circle cx="0" cy="-0.6" r="1.35" fill="#d4b896" stroke="${INK}" stroke-width=".45"/>
    <path d="M1.6,0.8 L3.8,-2.2" stroke="#4a3828" stroke-width=".55" stroke-linecap="round"/>
    <path d="M3.8,-2.2 L3.5,-3.4 L4.2,-2.5 Z" fill="#6a5840"/>
    <path class="unit-leg-l" d="M-0.5,3.2 L-0.9,4.6" stroke="#4a3828" stroke-width=".65" stroke-linecap="round"/>
    <path class="unit-leg-r" d="M0.5,3.2 L0.9,4.6" stroke="#4a3828" stroke-width=".65" stroke-linecap="round"/>
  </symbol>
  <!-- Lancer on a horse in side view, facing right (+x). Hips sit at y≈2.6, hooves at y≈5. -->
  <symbol id="unit-cavalry" overflow="visible">
    <ellipse cx="0.6" cy="5.1" rx="6" ry="1.4" fill="${INK}" fill-opacity=".2"/>
    <!-- Far-side legs (darker, drawn behind the body) -->
    <path class="unit-hoof-f unit-hoof-far" d="M2.9,2.6 L3.2,4.9" stroke="#3e2c1c" stroke-width=".75" stroke-linecap="round"/>
    <path class="unit-hoof-r unit-hoof-far" d="M-2.2,2.6 L-2.5,4.9" stroke="#3e2c1c" stroke-width=".75" stroke-linecap="round"/>
    <!-- Tail -->
    <path d="M-3.4,0.9 C-4.4,1.2 -4.8,2.4 -4.6,3.7 C-4.1,2.8 -3.8,2 -3.2,1.6 Z" fill="#3e2c1c"/>
    <!-- Barrel (horse body) -->
    <path d="M-3.6,1.6 C-3.6,0.4 -2.4,0.1 -0.8,0.3 L1.8,0.3 C3,0.2 3.6,0.9 3.6,1.9 C3.6,2.9 2.8,3.2 1.8,3.1 L-2.4,3.1 C-3.3,3.1 -3.6,2.5 -3.6,1.6 Z" fill="#8a643e" stroke="${INK}" stroke-width=".45"/>
    <!-- Neck and head with muzzle pointing forward-down -->
    <path d="M2.2,0.7 C2.6,-0.6 3.2,-1.8 4,-2.4 C4.6,-2.6 5.6,-1.6 6,-0.9 C6.2,-0.5 5.9,-0.2 5.5,-0.3 L4.4,-0.9 C4,-0.2 3.7,0.6 3.5,1.4 Z" fill="#8a643e" stroke="${INK}" stroke-width=".45" stroke-linejoin="round"/>
    <path d="M4,-2.3 L4,-3.1 L4.5,-2.4 Z" fill="#8a643e" stroke="${INK}" stroke-width=".3"/>
    <!-- Mane -->
    <path d="M3.9,-2.3 C3.2,-1.6 2.7,-0.6 2.3,0.4" fill="none" stroke="#3e2c1c" stroke-width=".55" stroke-linecap="round"/>
    <circle cx="4.9" cy="-1.5" r=".22" fill="${INK}"/>
    <!-- Near-side legs (horse colour, in front of the body) -->
    <path class="unit-hoof-f" d="M2.4,2.6 L2.6,4.9" stroke="#6e4e30" stroke-width=".8" stroke-linecap="round"/>
    <path class="unit-hoof-r" d="M-2.7,2.6 L-3,4.9" stroke="#6e4e30" stroke-width=".8" stroke-linecap="round"/>
    <!-- Saddle cloth in player colour -->
    <path d="M-1.7,0.25 L1,0.25 L0.8,2.2 L-1.5,2.2 Z" fill="currentColor" fill-opacity=".92" stroke="${INK}" stroke-width=".3"/>
    <!-- Lance (behind the rider) with pennant fluttering backwards -->
    <path d="M-0.3,1.2 L2.7,-5.4" stroke="#4a3828" stroke-width=".45" stroke-linecap="round"/>
    <path d="M2.5,-5 L0.9,-4.7 L2.2,-4.3 Z" fill="currentColor"/>
    <!-- Rider: boot, torso, arm, head with cap -->
    <path d="M0,0.4 L0.5,1.7 L0.3,2.5" fill="none" stroke="#3e2c1c" stroke-width=".6" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M-0.9,0.5 C-1.1,-1.2 -0.6,-2.2 0,-2.3 C0.6,-2.2 1,-1.2 0.8,0.5 Z" fill="currentColor" stroke="${INK}" stroke-width=".3"/>
    <path d="M0.3,-1.6 L1.2,-1.5" stroke="#d4b896" stroke-width=".45" stroke-linecap="round"/>
    <circle cx="0" cy="-3.2" r="1" fill="#d4b896" stroke="${INK}" stroke-width=".4"/>
    <path d="M-1,-3.4 C-0.9,-4.4 0.9,-4.4 1,-3.4 Z" fill="#4a3828"/>
  </symbol>
  <!-- Field gun in side view (muzzle right) with a gunner holding a lit linstock. Ground at y≈5. -->
  <symbol id="unit-cannon" overflow="visible">
    <ellipse cx="-0.4" cy="5.1" rx="6.4" ry="1.4" fill="${INK}" fill-opacity=".2"/>
    <!-- Gunner standing behind the trail: legs, coat, arm, head, bicorne -->
    <path d="M-4.9,3.2 L-5.2,4.8 M-4.3,3.2 L-4.1,4.8" stroke="#3e2c1c" stroke-width=".65" stroke-linecap="round"/>
    <path d="M-6.1,3.2 C-6.2,1.2 -4.8,0.2 -4.6,0.2 C-4.4,0.2 -3,1.2 -3.1,3.2 Z" fill="currentColor" stroke="${INK}" stroke-width=".3"/>
    <path d="M-3.8,1.3 L-2.9,1.1" stroke="#d4b896" stroke-width=".45" stroke-linecap="round"/>
    <circle cx="-4.6" cy="-0.6" r="1.25" fill="#d4b896" stroke="${INK}" stroke-width=".4"/>
    <path d="M-6,-1 C-5.5,-2.5 -3.7,-2.5 -3.2,-1 Z" fill="#2e2418"/>
    <!-- Linstock reaching to the touch hole, glowing ember at the tip -->
    <path d="M-3.6,2.2 L-1.9,0.5" stroke="#4a3828" stroke-width=".4" stroke-linecap="round"/>
    <circle class="unit-ember" cx="-1.85" cy="0.4" r=".35" fill="#e8862a"/>
    <!-- Far wheel (behind the gun) -->
    <circle cx="0.9" cy="3.3" r="1.6" fill="none" stroke="#3e2c1c" stroke-width=".5"/>
    <!-- Carriage trail resting on the ground -->
    <path d="M-0.4,2.5 L-3.8,4.6 L-3.6,5 L0.5,3.4 Z" fill="#6a4a2c" stroke="${INK}" stroke-width=".35" stroke-linejoin="round"/>
    <!-- Bronze barrel, slightly elevated, with player-coloured band and muzzle ring -->
    <path d="M-1.5,1.3 L4.4,0.3 L4.6,1.4 L-1.2,2.7 Z" fill="#5a5040" stroke="${INK}" stroke-width=".4" stroke-linejoin="round"/>
    <path d="M-1,1.6 L4.2,0.75" stroke="#9a8f70" stroke-width=".3" stroke-linecap="round"/>
    <path d="M0.8,0.95 L1.3,0.87 L1.5,2.05 L1,2.15 Z" fill="currentColor"/>
    <path d="M4.3,0.15 L4.65,1.55" stroke="${INK}" stroke-width=".55" stroke-linecap="round"/>
    <circle cx="-1.8" cy="2" r=".5" fill="#5a5040" stroke="${INK}" stroke-width=".35"/>
    <!-- Near wheel: rim, spokes, hub -->
    <circle cx="0.2" cy="3.4" r="1.6" fill="none" stroke="#5c4028" stroke-width=".6"/>
    <path d="M0.2,1.8 L0.2,5 M-1.4,3.4 L1.8,3.4 M-0.93,2.27 L1.33,4.53 M-0.93,4.53 L1.33,2.27" stroke="#5c4028" stroke-width=".3"/>
    <circle cx="0.2" cy="3.4" r=".4" fill="${INK}"/>
    <!-- Small stack of cannonballs -->
    <circle cx="3" cy="4.6" r=".45" fill="#2e2a24"/>
    <circle cx="3.9" cy="4.6" r=".45" fill="#2e2a24"/>
    <circle cx="3.45" cy="3.85" r=".45" fill="#2e2a24"/>
    <!-- Muzzle smoke -->
    <circle class="unit-smoke" cx="5.7" cy="0.7" r=".9" fill="#8a9080" fill-opacity=".35"/>
    <circle class="unit-smoke" cx="6.6" cy="0.1" r=".6" fill="#8a9080" fill-opacity=".25"/>
  </symbol>

  <!-- Round stone fort that carries the army badge -->
  <symbol id="fort" overflow="visible">
    <ellipse cx="2" cy="5" rx="17" ry="6" fill="${INK}" fill-opacity=".22"/>
    <circle r="15.5" fill="#bfa47a" stroke="${INK}" stroke-width="1.3"/>
    <circle r="15.5" fill="none" stroke="#8e7350" stroke-width="3.2" stroke-dasharray="3.4 2.7" stroke-opacity=".9"/>
    <circle r="12.4" fill="#d9c49a" stroke="${INK}" stroke-width=".9"/>
    <path d="M-10,6 A12,12 0 0 0 10,6" fill="none" stroke="#9c8058" stroke-width="2" stroke-opacity=".7"/>
  </symbol>
`;

/** Classic 16-point compass rose (original drawing). */
export function compassRose(r: number): string {
  const pts: string[] = [];
  for (let i = 0; i < 16; i++) {
    const a = (i * Math.PI) / 8 - Math.PI / 2;
    const len = i % 4 === 0 ? r : i % 2 === 0 ? r * 0.68 : r * 0.46;
    const w = i % 4 === 0 ? r * 0.12 : r * 0.08;
    const tip = [Math.cos(a) * len, Math.sin(a) * len];
    const l = [Math.cos(a - Math.PI / 2) * w, Math.sin(a - Math.PI / 2) * w];
    const rr = [Math.cos(a + Math.PI / 2) * w, Math.sin(a + Math.PI / 2) * w];
    const f = (p: number[]) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`;
    const dark = i % 4 === 0 ? '#6a2f22' : i % 2 === 0 ? '#3e4f45' : '#7a6447';
    // Each ray is split in a dark and a light half for the engraved look.
    pts.push(
      `<path d="M0,0 L${f(l)} L${f(tip)} Z" fill="#f2e6c8" stroke="${INK}" stroke-width=".8"/>` +
        `<path d="M0,0 L${f(rr)} L${f(tip)} Z" fill="${dark}" stroke="${INK}" stroke-width=".8"/>`,
    );
  }
  // Draw minor rays first so the cardinal rays sit on top.
  const order = [1, 3, 5, 7, 9, 11, 13, 15, 2, 6, 10, 14, 0, 4, 8, 12];
  const ticks = Array.from({ length: 64 }, (_, i) => {
    const a = (i * Math.PI) / 32;
    const r1 = r * 0.84;
    const r2 = i % 4 === 0 ? r * 0.92 : r * 0.88;
    return `M${(Math.cos(a) * r1).toFixed(1)},${(Math.sin(a) * r1).toFixed(1)} L${(Math.cos(a) * r2).toFixed(1)},${(Math.sin(a) * r2).toFixed(1)}`;
  }).join(' ');
  return `
    <circle r="${r * 0.95}" fill="#efe2c0" fill-opacity=".55" stroke="${INK}" stroke-width="1.2"/>
    <circle r="${r * 0.84}" fill="none" stroke="${INK}" stroke-width=".8"/>
    <path d="${ticks}" stroke="${INK}" stroke-width=".8"/>
    <circle r="${r * 0.5}" fill="none" stroke="${INK}" stroke-width=".6" stroke-dasharray="2 2"/>
    ${order.map((i) => pts[i]).join('')}
    <circle r="${r * 0.07}" fill="#c9a24a" stroke="${INK}" stroke-width=".8"/>
    <text y="${-r * 1.06}" text-anchor="middle" class="compass-n" font-size="${r * 0.26}">N</text>
    <path d="M0,${-r * 1.3} l${r * 0.06},${r * 0.1} l${-r * 0.12},0 Z" fill="${INK}"/>`;
}

export function symbolDefs(): string {
  return SYMBOLS_EXTRA;
}
