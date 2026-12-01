// Procedural dining-room prototypes: every item kind is a handful of boxes authored at its nominal size
// (layout.ts DINING_ITEMS), front facing −z, normalised to a unit box (x,z ∈ [−0.5,0.5], y ∈ [0,1]) so one
// geometry serves every instance (merged or instanced). All shapes are original and generic.
// Vertex colour alpha = tint mask: 1 = multiplied by the instance tint (upholstery, umbrellas, food colours).

import * as THREE from 'three';
import { Geo } from '../dorms/geo.ts';
import type { DiningItemKind } from './types.ts';
import { DINING_ITEMS } from './layout.ts';

const C = {
  steel: 0xb9bfc4, steelDark: 0x7d858c, black: 0x1b1c20, dark: 0x34373d, glass: 0xbfdcea, wood: 0xa8774c, woodDark: 0x6b4a30,
  woodLight: 0xd3b183, white: 0xf3f1ea, tile: 0xd9d4c8, green: 0x5d9a4a, greenDark: 0x3b6e35, red: 0xc4453b, tomato: 0xd9553a,
  yellow: 0xe8c04a, orange: 0xe58a35, brown: 0x8a5a33, cream: 0xf0e2c0, brick: 0x9c4b34, pink: 0xe7a1b0, blue: 0x3d6fae,
  tint: 0xffffff, concrete: 0xb8b3aa, soil: 0x5a4330, belt: 0x2a2b2f, led: 0x6fe08a,
};

type B = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, color: number, mask?: number, top?: number) => void;
type Def = (b: B, w: number, d: number, h: number) => void;

/** A sneeze guard: two posts and a slanted-looking glass shelf over a counter top at height y. */
function sneezeGuard(b: B, w: number, zFront: number, zBack: number, y: number, top: number): void {
  const x0 = -w / 2 + 0.05, x1 = w / 2 - 0.05;
  for (const x of [x0, x1 - 0.03]) b(x, y, zFront + 0.06, x + 0.03, top, zFront + 0.09, C.steel);
  b(x0, top - 0.03, zFront, x1, top, zBack, C.glass);                     // glass roof
  b(x0, y + 0.28, zFront, x1, top - 0.03, zFront + 0.02, C.glass);        // front pane
}
/** A row of food pans (coloured tops) between x0..x1 at height y. */
function pans(b: B, x0: number, x1: number, z0: number, z1: number, y: number, cols: number[]): void {
  const n = Math.max(1, Math.floor((x1 - x0) / 0.36));
  const pw = (x1 - x0) / n;
  for (let i = 0; i < n; i++) {
    b(x0 + i * pw + 0.02, y - 0.02, z0, x0 + (i + 1) * pw - 0.02, y, z1, C.steelDark);
    b(x0 + i * pw + 0.04, y, z0 + 0.03, x0 + (i + 1) * pw - 0.04, y + 0.03, z1 - 0.03, cols[i % cols.length], 1);
  }
}
const FOOD = [C.tomato, C.yellow, C.green, C.brown, C.cream, C.orange, C.red, C.greenDark];
function counterBase(b: B, w: number, z0: number, z1: number, h: number, front = C.steel): void {
  b(-w / 2, 0, z0, w / 2, 0.1, z1, C.black);
  b(-w / 2, 0.1, z0, w / 2, h, z1, front);
}
function legs4(b: B, w: number, d: number, h: number, inset: number, col: number, t = 0.05): void {
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const x = sx * (w / 2 - inset), z = sz * (d / 2 - inset);
    b(x - t / 2, 0, z - t / 2, x + t / 2, h, z + t / 2, col);
  }
}

const DEFS: Partial<Record<DiningItemKind, Def>> = {
  'station-counter': (b, w, d, h) => {
    const z0 = -d / 2, z1 = d / 2;
    counterBase(b, w, z0 + 0.25, z1, 0.86, C.steel);
    b(-w / 2, 0.86, z0 + 0.25, w / 2, 0.92, z1, C.steelDark);                  // top
    b(-w / 2, 0.8, z0, w / 2, 0.84, z0 + 0.25, C.steel);                     // tray slide
    for (const x of [-w / 2 + 0.15, w / 2 - 0.15]) b(x - 0.02, 0, z0 + 0.05, x + 0.02, 0.8, z0 + 0.09, C.steel);
    b(-w / 2 + 0.05, 0.12, z0 + 0.24, w / 2 - 0.05, 0.7, z0 + 0.26, C.tint, 1);  // accent front panel
    pans(b, -w / 2 + 0.1, w / 2 - 0.1, z0 + 0.32, z1 - 0.1, 0.92, FOOD);
    sneezeGuard(b, w, z0 + 0.22, z1 - 0.25, 0.92, h);
  },
  'cook-line': (b, w, d, h) => {
    counterBase(b, w, -d / 2, d / 2, 0.88);
    b(-w / 2, 0.88, -d / 2, w / 2, 0.92, d / 2, C.dark);
    b(-w / 2, 0.92, d / 2 - 0.06, w / 2, h + 0.5, d / 2, C.steel);            // backsplash
    for (let x = -w / 2 + 0.3; x < w / 2 - 0.2; x += 0.6) b(x, 0.92, -0.15, x + 0.36, 0.97, 0.15, C.black);
  },
  'grill-hood': (b, w, d, h) => {
    counterBase(b, w, -d / 2, d / 2, 0.88);
    b(-w / 2, 0.88, -d / 2, w / 2, 0.93, d / 2, C.black);                     // flat top
    b(-w / 2, 0.93, d / 2 - 0.06, w / 2, 2.0, d / 2, C.steel);
    b(-w / 2 - 0.05, 2.0, -d / 2 - 0.1, w / 2 + 0.05, h, d / 2, C.steel);     // hood
    b(-w / 2, 1.98, -d / 2 - 0.1, w / 2, 2.0, d / 2 - 0.1, 0xfff2c8);           // hood lights
    for (let x = -w / 2 + 0.25; x < w / 2 - 0.3; x += 0.45) b(x, 0.93, -0.25, x + 0.22, 0.96, -0.05, C.brown, 1);
  },
  'wok-range': (b, w, d, h) => {
    counterBase(b, w, -d / 2, d / 2, 0.85, C.steelDark);
    b(-w / 2, 0.85, -d / 2, w / 2, 0.9, d / 2, C.dark);
    for (let x = -w / 2 + 0.45; x < w / 2 - 0.3; x += 0.8) { b(x - 0.22, 0.9, -0.22, x + 0.22, 0.98, 0.22, C.black); b(x - 0.16, 0.98, -0.16, x + 0.16, 1.02, 0.16, C.orange, 1); }
    b(-w / 2, 0.9, d / 2 - 0.06, w / 2, 2.0, d / 2, C.tile);
    b(-w / 2 - 0.05, 2.0, -d / 2 - 0.1, w / 2 + 0.05, h, d / 2, C.steel);
  },
  'pizza-oven': (b, w, d, h) => {
    b(-w / 2, 0, -d / 2, w / 2, 0.8, d / 2, C.steelDark);                     // stand
    b(-w / 2, 0.8, -d / 2, w / 2, 1.5, d / 2, C.tint, 1);                     // tiled body (tinted)
    b(-w / 2 + 0.15, 1.5, -d / 2 + 0.1, w / 2 - 0.15, 1.75, d / 2 - 0.05, C.tint, 1);
    b(-w / 2 + 0.35, 1.75, -d / 2 + 0.25, w / 2 - 0.35, 1.9, d / 2 - 0.2, C.tint, 1);
    b(-0.3, 0.95, -d / 2 - 0.01, 0.3, 1.3, -d / 2 + 0.05, C.black);           // mouth
    b(-0.22, 0.97, -d / 2 - 0.012, 0.22, 1.05, -d / 2 + 0.04, C.orange);       // embers
    b(-0.12, 1.9, -0.12, 0.12, h, 0.12, C.steelDark);                          // flue
  },
  'salad-island': (b, w, d, h) => {
    counterBase(b, w, -d / 2 + 0.15, d / 2 - 0.15, 0.82, C.woodDark);
    b(-w / 2, 0.82, -d / 2 + 0.15, w / 2, 0.86, d / 2 - 0.15, C.white);
    for (const s of [-1, 1]) b(-w / 2, 0.78, s > 0 ? d / 2 - 0.15 : -d / 2, w / 2, 0.81, s > 0 ? d / 2 : -d / 2 + 0.15, C.steel);
    pans(b, -w / 2 + 0.1, w / 2 - 0.1, -d / 2 + 0.25, -0.02, 0.86, [C.green, C.greenDark, C.tomato, C.yellow, C.cream, C.orange]);
    pans(b, -w / 2 + 0.1, w / 2 - 0.1, 0.02, d / 2 - 0.25, 0.86, [C.greenDark, C.red, C.green, C.white, C.brown, C.green]);
    for (const x of [-w / 2 + 0.06, w / 2 - 0.09, -0.015]) b(x, 0.86, -0.02, x + 0.03, h, 0.02, C.steel);
    b(-w / 2 + 0.05, h - 0.03, -d / 2 + 0.12, w / 2 - 0.05, h, d / 2 - 0.12, C.glass);
  },
  'dessert-case': (b, w, d, h) => {
    counterBase(b, w, -d / 2, d / 2, 0.8, C.woodDark);
    b(-w / 2, 0.8, -d / 2, w / 2, 0.84, d / 2, C.white);
    b(-w / 2 + 0.03, 0.84, -d / 2 + 0.02, w / 2 - 0.03, h, -d / 2 + 0.05, C.glass);
    b(-w / 2 + 0.03, h - 0.03, -d / 2 + 0.02, w / 2 - 0.03, h, d / 2 - 0.02, C.glass);
    let i = 0;
    for (const y of [0.86, 1.1]) for (let x = -w / 2 + 0.12; x < w / 2 - 0.2; x += 0.26) b(x, y, -0.15, x + 0.18, y + 0.08, 0.15, [C.pink, C.brown, C.cream, C.yellow, C.red][i++ % 5]);
  },
  'soft-serve': (b, w, d, h) => {
    counterBase(b, w, -d / 2, d / 2, 0.86, C.white);
    b(-w / 2, 0.86, -d / 2, w / 2, 0.9, d / 2, C.steelDark);
    b(-0.35, 0.9, -0.2, 0.35, h - 0.05, 0.3, C.steel);                          // machine
    for (const x of [-0.18, 0.18]) { b(x - 0.04, 1.15, -0.26, x + 0.04, 1.3, -0.2, C.black); b(x - 0.02, 1.3, -0.25, x + 0.02, 1.42, -0.22, C.red); }
    b(w / 2 - 0.3, 0.9, -0.1, w / 2 - 0.15, 1.25, 0.05, C.cream);              // cone sleeve
    b(-0.33, h - 0.05, -0.18, 0.33, h, 0.28, C.tint, 1);
  },
  'beverage-wall': (b, w, d, h) => {
    counterBase(b, w, -d / 2, d / 2, 0.86, C.woodDark);
    b(-w / 2, 0.86, -d / 2, w / 2, 0.9, d / 2, C.dark);
    b(-w / 2, 0.9, d / 2 - 0.08, w / 2, h + 0.3, d / 2, C.tint, 1);            // back panel (accent)
    for (let x = -w / 2 + 0.25, i = 0; x < w / 2 - 0.3; x += 0.62, i++) {
      b(x, 0.9, -0.05, x + 0.48, 1.75, 0.3, i % 3 === 2 ? C.white : C.steel);
      b(x + 0.04, 1.35, -0.06, x + 0.44, 1.68, -0.05, [C.orange, C.blue, C.red, C.green, C.yellow][i % 5]);
      for (let k = 0; k < 3; k++) b(x + 0.07 + k * 0.14, 1.05, -0.09, x + 0.11 + k * 0.14, 1.13, -0.05, C.black);
    }
    b(-w / 2 + 0.1, 0.9, -d / 2 + 0.05, -w / 2 + 0.55, 1.05, -d / 2 + 0.35, C.glass);   // glasses rack
  },
  'cereal-bar': (b, w, d, h) => {
    counterBase(b, w, -d / 2, d / 2, 0.86, C.wood);
    b(-w / 2, 0.86, -d / 2, w / 2, 0.9, d / 2, C.white);
    b(-w / 2, 0.9, 0.05, w / 2, h, d / 2, C.woodDark);
    for (let x = -w / 2 + 0.12, i = 0; x < w / 2 - 0.15; x += 0.3, i++) { b(x, 1.0, -0.1, x + 0.22, h - 0.08, 0.05, C.glass); b(x + 0.02, 1.02, -0.11, x + 0.2, 1.0 + (h - 1.1) * (0.4 + (i % 3) * 0.2), -0.1, [C.yellow, C.brown, C.orange, C.cream][i % 4]); }
  },
  'coffee-bar': (b, w, d, h) => {
    counterBase(b, w, -d / 2, d / 2, 0.88, C.woodDark);
    b(-w / 2, 0.88, -d / 2, w / 2, 0.92, d / 2, C.dark);
    b(-0.5, 0.92, -0.15, 0.2, 1.38, 0.3, C.steel); b(-0.42, 1.12, -0.17, 0.12, 1.2, -0.15, C.black);     // espresso
    for (const x of [0.35, 0.6]) b(x, 0.92, -0.1, x + 0.2, 1.4, 0.15, C.black);                         // urns
    b(-w / 2 + 0.1, 0.92, -0.2, -0.6, 1.1, 0.0, C.white);                                               // cups
  },
  'grab-cooler': (b, w, d, h) => {
    b(-w / 2, 0, -d / 2 + 0.1, w / 2, h, d / 2, C.dark);
    b(-w / 2 + 0.05, 0.25, -d / 2 + 0.1, w / 2 - 0.05, h - 0.25, -d / 2 + 0.15, C.black);
    for (let y = 0.35; y < h - 0.35; y += 0.34) {
      b(-w / 2 + 0.06, y, -d / 2 + 0.08, w / 2 - 0.06, y + 0.02, d / 2 - 0.1, C.steel);
      for (let x = -w / 2 + 0.1, i = 0; x < w / 2 - 0.16; x += 0.17, i++) b(x, y + 0.02, -d / 2 + 0.12, x + 0.13, y + 0.2, -d / 2 + 0.3, [C.green, C.white, C.orange, C.red, C.yellow, C.blue][(i + Math.round(y * 10)) % 6], 1);
    }
    b(-w / 2, h - 0.2, -d / 2, w / 2, h, d / 2, C.tint, 1);
    b(-w / 2 + 0.05, h - 0.24, -d / 2 + 0.02, w / 2 - 0.05, h - 0.2, -d / 2 + 0.2, 0xfff6dc);
  },
  'bakery-case': (b, w, d, h) => {
    counterBase(b, w, -d / 2, d / 2, 0.8, C.wood);
    b(-w / 2 + 0.03, 0.8, -d / 2 + 0.02, w / 2 - 0.03, h, -d / 2 + 0.05, C.glass);
    b(-w / 2 + 0.03, h - 0.03, -d / 2, w / 2 - 0.03, h, d / 2, C.glass);
    for (let x = -w / 2 + 0.12, i = 0; x < w / 2 - 0.2; x += 0.24, i++) b(x, 0.82, -0.2, x + 0.18, 0.92, 0.1, [C.cream, C.brown, C.yellow][i % 3], 1);
  },
  'tray-stack': (b, w, d, h) => {
    b(-w / 2, 0, -d / 2, w / 2, 0.12, d / 2, C.steelDark);
    for (const x of [-w / 2, w / 2 - 0.04]) b(x, 0.12, -d / 2, x + 0.04, h, d / 2, C.steel);
    for (let y = 0.15, i = 0; y < 0.85; y += 0.045, i++) b(-w / 2 + 0.06, y, -d / 2 + 0.04, w / 2 - 0.06, y + 0.02, d / 2 - 0.04, C.tint, 1);
    b(-0.15, 0.88, -0.15, 0.15, h, 0.15, C.white);                              // plate stack
  },
  'dish-return': (b, w, d, h) => {
    b(-w / 2, 0, -d / 2 + 0.1, w / 2, 0.85, d / 2, C.steel);
    b(-w / 2 - 0.1, 0.85, -d / 2, w / 2 + 0.1, 0.9, d / 2, C.steelDark);
    b(-w / 2, 0.9, -d / 2 + 0.05, w / 2, 0.93, d / 2, C.belt);
    for (let x = -w / 2 + 0.25; x < w / 2 - 0.3; x += 0.55) b(x, 0.93, -0.18, x + 0.4, 0.96, 0.12, C.tint, 1);       // trays on the belt
    b(-w / 2 - 0.15, 0.9, d / 2 - 0.05, -w / 2, h + 0.9, d / 2, C.steel); b(w / 2, 0.9, d / 2 - 0.05, w / 2 + 0.15, h + 0.9, d / 2, C.steel);
    b(-w / 2, 0.93, d / 2 - 0.03, w / 2, h + 0.9, d / 2, C.black);              // opening into the dish room
    b(-w / 2 - 0.15, h + 0.9, d / 2 - 0.05, w / 2 + 0.15, h + 1.0, d / 2, C.steel);
  },
  'pos-counter': (b, w, d, h) => {
    b(-w / 2, 0, -d / 2, w / 2, 0.1, d / 2, C.black);
    b(-w / 2, 0.1, -d / 2, w / 2, h - 0.05, d / 2, C.tint, 1);
    b(-w / 2 - 0.03, h - 0.05, -d / 2 - 0.05, w / 2 + 0.03, h, d / 2, C.woodLight);
    for (const x of [-w / 4, w / 4]) { b(x - 0.15, h, -0.05, x + 0.15, h + 0.04, 0.2, C.black); b(x - 0.14, h + 0.04, 0.12, x + 0.14, h + 0.3, 0.16, C.dark); b(x - 0.04, h, -0.25, x + 0.04, h + 0.12, -0.17, C.dark); }
  },
  'pickup-shelf': (b, w, d, h) => {
    for (const x of [-w / 2, w / 2 - 0.04]) b(x, 0, -d / 2, x + 0.04, h, d / 2, C.steel);
    for (const y of [0.9, 1.25]) { b(-w / 2, y, -d / 2, w / 2, y + 0.03, d / 2, C.steel); for (let x = -w / 2 + 0.12; x < w / 2 - 0.25; x += 0.35) b(x, y + 0.03, -0.12, x + 0.22, y + 0.25, 0.1, C.cream); }
  },
  'host-podium': (b, w, d, h) => {
    b(-w / 2, 0, -d / 2, w / 2, 0.08, d / 2, C.black);
    b(-w / 2 + 0.03, 0.08, -d / 2 + 0.05, w / 2 - 0.03, h - 0.05, d / 2, C.tint, 1);
    b(-w / 2, h - 0.05, -d / 2, w / 2, h, d / 2, C.woodLight);
    b(-0.12, h, -0.15, 0.12, h + 0.05, 0.05, C.black);                           // card reader
    b(-0.06, h + 0.05, -0.12, 0.06, h + 0.06, -0.02, C.led);
    b(0.1, h, 0.0, 0.38, h + 0.22, 0.04, C.dark);                                // screen
  },
  'stanchion': (b, w, d, h) => {
    const n = Math.max(2, Math.round(w / 1.0) + 1);
    for (let i = 0; i < n; i++) { const x = -w / 2 + (w * i) / (n - 1); b(x - 0.03, 0, -0.03, x + 0.03, h, 0.03, C.steel); b(x - 0.12, 0, -0.12, x + 0.12, 0.03, 0.12, C.steelDark); }
    b(-w / 2, h - 0.12, -0.015, w / 2, h - 0.06, 0.015, C.tint, 1);
  },
  'condiments': (b, w, d, h) => {
    counterBase(b, w, -d / 2, d / 2, 0.86, C.woodDark);
    b(-w / 2, 0.86, -d / 2, w / 2, 0.9, d / 2, C.white);
    for (let x = -w / 2 + 0.12, i = 0; x < w / 2 - 0.12; x += 0.22, i++) b(x, 0.9, -0.1, x + 0.1, 1.05 + (i % 2) * 0.05, 0.05, [C.red, C.yellow, C.white, C.dark][i % 4]);
  },
  'booth': (b, w, d) => {
    // w along the wall, d out from the wall (+z = wall side). Benches at both ends, table between.
    const bz0 = -d / 2, bz1 = d / 2;
    for (const s of [-1, 1]) {
      const x0 = s < 0 ? -w / 2 : w / 2 - 0.55, x1 = s < 0 ? -w / 2 + 0.55 : w / 2;
      b(x0, 0, bz0, x1, 0.45, bz1, C.tint, 1);
      const bx0 = s < 0 ? -w / 2 : w / 2 - 0.12, bx1 = s < 0 ? -w / 2 + 0.12 : w / 2;
      b(bx0, 0.45, bz0, bx1, 1.15, bz1, C.tint, 1);
      b(bx0, 1.1, bz0, bx1, 1.15, bz1, C.woodDark);
    }
    b(-0.45, 0.72, bz0 + 0.05, 0.45, 0.76, bz1 - 0.02, C.woodLight);
    b(-0.05, 0, -0.05, 0.05, 0.72, 0.05, C.dark);
    b(-0.2, 0, -0.2, 0.2, 0.03, 0.2, C.dark);
  },
  'table-long': (b, w, d, h) => { b(-w / 2, h - 0.04, -d / 2, w / 2, h, d / 2, C.woodLight); legs4(b, w, d, h - 0.04, 0.2, C.dark, 0.06); },
  'table-4': (b, w, d, h) => { b(-w / 2, h - 0.04, -d / 2, w / 2, h, d / 2, C.tint, 1); b(-0.04, 0, -0.04, 0.04, h - 0.04, 0.04, C.dark); b(-0.25, 0, -0.25, 0.25, 0.03, 0.25, C.dark); },
  'table-round': (b, w, d, h) => {
    const r = w / 2, k = r * 0.41;
    b(-r, h - 0.04, -k, r, h, k, C.woodLight); b(-k, h - 0.04, -r, k, h, r, C.woodLight); b(-r * 0.71, h - 0.04, -r * 0.71, r * 0.71, h, r * 0.71, C.woodLight);
    b(-0.04, 0, -0.04, 0.04, h - 0.04, 0.04, C.dark); b(-0.28, 0, -0.28, 0.28, 0.03, 0.28, C.dark);
  },
  'patio-table': (b, w, d, h) => { b(-w / 2, h - 0.03, -d / 2, w / 2, h, d / 2, C.steelDark); legs4(b, w, d, h - 0.03, 0.08, C.dark, 0.04); },
  'high-top': (b, w, d, h) => { b(-w / 2, h - 0.04, -d / 2, w / 2, h, d / 2, C.woodLight); for (const x of [-w / 2 + 0.2, 0, w / 2 - 0.2]) b(x - 0.03, 0, -0.03, x + 0.03, h - 0.04, 0.03, C.dark); },
  'chair': (b) => {
    const s = 0.21;
    b(-s, 0.42, -s, s, 0.46, s, C.tint, 1);
    legs4(b, 0.44, 0.44, 0.42, 0.02, C.dark, 0.035);
    b(-s, 0.46, s - 0.04, s, 0.85, s, C.tint, 1);
  },
  'stool': (b) => { b(-0.18, 0.72, -0.18, 0.18, 0.78, 0.18, C.tint, 1); b(-0.03, 0, -0.03, 0.03, 0.72, 0.03, C.steel); b(-0.17, 0.3, -0.17, 0.17, 0.32, 0.17, C.steel); b(-0.18, 0, -0.18, 0.18, 0.02, 0.18, C.steelDark); },
  'bench-seat': (b, w, d, h) => { b(-w / 2, h - 0.05, -d / 2, w / 2, h, d / 2, C.wood); legs4(b, w, d, h - 0.05, 0.08, C.dark); },
  'lounge-sofa': (b, w, d, h) => { b(-w / 2, 0, -d / 2, w / 2, 0.42, d / 2, C.tint, 1); b(-w / 2, 0.42, d / 2 - 0.22, w / 2, h, d / 2, C.tint, 1); for (const x of [-w / 2, w / 2 - 0.18]) b(x, 0.42, -d / 2, x + 0.18, 0.62, d / 2, C.tint, 1); },
  'armchair': (b, w, d, h) => { b(-w / 2, 0, -d / 2, w / 2, 0.42, d / 2, C.tint, 1); b(-w / 2, 0.42, d / 2 - 0.2, w / 2, h, d / 2, C.tint, 1); for (const x of [-w / 2, w / 2 - 0.15]) b(x, 0.42, -d / 2, x + 0.15, 0.6, d / 2, C.tint, 1); },
  'coffee-table': (b, w, d, h) => { b(-w / 2, h - 0.05, -d / 2, w / 2, h, d / 2, C.woodDark); legs4(b, w, d, h - 0.05, 0.06, C.woodDark); },
  'umbrella': (b, w, d, h) => {
    b(-0.025, 0.74, -0.025, 0.025, h, 0.025, C.steel);
    b(-w / 2, h - 0.22, -d / 2, w / 2, h - 0.17, d / 2, C.tint, 1);
    b(-w / 3, h - 0.17, -d / 3, w / 3, h - 0.08, d / 3, C.tint, 1);
    b(-w / 6, h - 0.08, -d / 6, w / 6, h, d / 6, C.tint, 1);
  },
  'planter': (b, w, d, h) => { b(-w / 2, 0, -d / 2, w / 2, h - 0.1, d / 2, C.concrete); b(-w / 2 + 0.05, h - 0.12, -d / 2 + 0.05, w / 2 - 0.05, h - 0.08, d / 2 - 0.05, C.soil); for (let x = -w / 2 + 0.2; x < w / 2 - 0.1; x += 0.35) b(x - 0.15, h - 0.08, -0.17, x + 0.15, h + 0.3, 0.17, C.greenDark); },
  'partition': (b, w, d, h) => { b(-w / 2, 0, -d / 2, w / 2, h, d / 2, C.woodDark); b(-w / 2, h - 0.05, -d / 2 - 0.02, w / 2, h, d / 2 + 0.02, C.woodLight); },
  'fireplace': (b, w, d, h) => {
    b(-w / 2, 0, -d / 2 + 0.1, w / 2, h, d / 2, C.tint, 1);                         // wood-tile surround (tinted)
    b(-0.55, 0.25, -d / 2 + 0.08, 0.55, 0.95, -d / 2 + 0.12, C.black);              // firebox
    for (let x = -0.4; x < 0.45; x += 0.2) b(x, 0.27, -d / 2 + 0.06, x + 0.12, 0.42, -d / 2 + 0.1, C.orange);
    b(-w / 2 - 0.05, 1.15, -d / 2, w / 2 + 0.05, 1.22, d / 2, C.woodDark);           // mantel
  },
  'column': (b, w, d, h) => { b(-w / 2, 0, -d / 2, w / 2, h, d / 2, C.tint, 1); b(-w / 2 - 0.02, 0, -d / 2 - 0.02, w / 2 + 0.02, 0.12, d / 2 + 0.02, C.dark); },
  'railing': (b, w, d, h) => {
    const n = Math.max(2, Math.round(w / 1.5) + 1);
    for (let i = 0; i < n; i++) { const x = -w / 2 + 0.03 + ((w - 0.06) * i) / (n - 1); b(x - 0.03, 0, -0.03, x + 0.03, h, 0.03, C.dark); }
    b(-w / 2, h - 0.05, -0.04, w / 2, h, 0.04, C.dark);
    b(-w / 2, 0.1, -0.01, w / 2, h - 0.08, 0.01, C.glass);
  },
  'trash-station': (b, w, d, h) => {
    b(-w / 2, 0, -d / 2, w / 2, h, d / 2, C.woodDark);
    const cols = [C.blue, C.green, C.black];
    for (let i = 0; i < 3; i++) { const x = -w / 2 + 0.06 + i * (w - 0.12) / 3; b(x + 0.03, 0.55, -d / 2 - 0.01, x + (w - 0.12) / 3 - 0.03, 0.85, -d / 2, cols[i]); b(x + 0.08, 0.9, -d / 2 - 0.01, x + (w - 0.12) / 3 - 0.08, 0.97, -d / 2, C.white); }
    b(-w / 2, h - 0.04, -d / 2, w / 2, h, d / 2, C.steel);
  },
  'hand-sink': (b, w, d, h) => { b(-w / 2, 0.75, -d / 2, w / 2, 0.9, d / 2, C.steel); b(-0.03, 0.9, d / 2 - 0.1, 0.03, h, d / 2 - 0.05, C.steel); b(-w / 2 + 0.05, 0.9, d / 2 - 0.04, w / 2 - 0.05, h + 0.4, d / 2, C.white); },
  'plant': (b, w, d, h) => { b(-0.18, 0, -0.18, 0.18, 0.4, 0.18, C.dark); b(-0.24, 0.4, -0.24, 0.24, 0.95, 0.24, C.greenDark); b(-0.18, 0.95, -0.18, 0.18, h, 0.18, C.green); },
  'pendant': (b, w, d, h) => { b(-0.01, h - 0.02, -0.01, 0.01, h + 0.8, 0.01, C.black); b(-w / 2, 0, -d / 2, w / 2, h - 0.02, d / 2, C.tint, 1); },
};

const cache = new Map<DiningItemKind, THREE.BufferGeometry>();

/** Unit-box prototype of an item kind (null for kinds drawn as decals: menu boards, signs, art). */
export function diningPrototype(kind: DiningItemKind): THREE.BufferGeometry | null {
  const def = DEFS[kind];
  if (!def) return null;
  let g = cache.get(kind);
  if (g) return g;
  const spec = DINING_ITEMS[kind];
  const geo = new Geo();
  def((x0, y0, z0, x1, y1, z1, color, mask, top) => geo.box(x0, y0, z0, x1, y1, z1, color, mask ?? 0, top), spec.w, spec.d, spec.h);
  // normalise to the unit box: x,z ∈ [−0.5, 0.5] at nominal size, y by nominal height (things above h are kept proportionally)
  const sx = 1 / spec.w, sy = 1 / spec.h, sz = 1 / spec.d;
  for (let i = 0; i < geo.pos.length; i += 3) { geo.pos[i] *= sx; geo.pos[i + 1] *= sy; geo.pos[i + 2] *= sz; }
  g = geo.build();
  cache.set(kind, g);
  return g;
}

export function disposeDiningPrototypes(): void { for (const g of cache.values()) g.dispose(); cache.clear(); }
