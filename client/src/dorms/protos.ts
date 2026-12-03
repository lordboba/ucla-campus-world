// Procedural furniture prototypes. Every kind is a handful of boxes authored at its nominal size
// (furnitureKinds.ts), front facing −z, then normalised to a unit box (x,z ∈ [−0.5,0.5], y ∈ [0,1])
// so one InstancedMesh per kind can scale instances to their actual w × h × d.
// All shapes are original, generic dorm furniture.

import * as THREE from 'three';
import type { DormFurnitureKind } from './types.ts';
import { FURNITURE } from './furnitureKinds.ts';
import { Geo } from './geo.ts';

// Room furniture from photos (hall-types.json appearance): honey / oak wood, light laminate desk tops.
const C = {
  wood: 0xc08f55, woodDark: 0x8a5e34, woodLight: 0xd9b27c, white: 0xf2efe8, sheet: 0xe9e6df, steel: 0xaab0b6, dark: 0x2c2f36,
  black: 0x17181c, glass: 0x9fc4d6, green: 0x4f8f4a, greenDark: 0x356b36, pot: 0xa0563a, tile: 0xdfe6ea, cork: 0xb98d5b,
  cardboard: 0xb4915f, bronze: 0x8a6a3a, gold: 0xe2c044, red: 0xc0483e, blue: 0x3f6fae, yellow: 0xe0b23c, tint: 0xffffff,
  porcelain: 0xf5f6f4, mirror: 0xc4d8e2, counter: 0x55585e, cab: 0xe6dfd2, granite: 0x3a3836, laminate: 0xc9c6bf,
  bulb: 0xffe2a0, cream: 0xf3ead6,
};

type B = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, color: number, mask?: number, top?: number) => void;
type Def = (b: B, w: number, d: number, h: number) => void;

function chairAt(b: B, cx: number, cz: number, facing: 1 | -1, seat = C.wood, mask = 0): void {
  // facing −1: the sitter looks toward −z (backrest on +z); classic UCLA honey-oak wooden dorm chair
  const s = 0.21;
  b(cx - s, 0.4, cz - s, cx + s, 0.45, cz + s, C.wood, mask);
  b(cx - s + 0.02, 0.45, cz - s + 0.02, cx + s - 0.02, 0.49, cz + s - 0.02, seat === C.wood ? C.woodLight : seat, mask);
  for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) b(cx + dx * s - (dx > 0 ? 0.045 : 0), 0, cz + dz * s - (dz > 0 ? 0.045 : 0), cx + dx * s + (dx < 0 ? 0.045 : 0), 0.41, cz + dz * s + (dz < 0 ? 0.045 : 0), C.wood);
  const zb = cz - facing * s;
  const z0 = Math.min(zb, zb + facing * 0.045), z1 = Math.max(zb, zb + facing * 0.045);
  // Two wooden back stiles + curved top rail & mid rail (like the real Dykstra oak chair)
  b(cx - s, 0.45, z0, cx - s + 0.045, 0.86, z1, C.wood);
  b(cx + s - 0.045, 0.45, z0, cx + s, 0.86, z1, C.wood);
  b(cx - s + 0.04, 0.72, z0, cx + s - 0.04, 0.85, z1, C.woodLight);
  b(cx - s + 0.04, 0.56, z0, cx + s - 0.04, 0.63, z1, C.wood);
}
function mattress(b: B, x0: number, x1: number, z0: number, z1: number, y: number): void {
  b(x0, y, z0, x1, y + 0.16, z1, C.sheet);
  b(x0 + 0.5, y + 0.16, z0 - 0.005, x1 + 0.005, y + 0.21, z1 + 0.005, C.tint, 1);       // blanket
  b(x0 + 0.06, y + 0.16, z0 + 0.14, x0 + 0.42, y + 0.26, z1 - 0.14, C.white);           // pillow
}
function books(b: B, x0: number, x1: number, y: number, z0: number, z1: number): void {
  const cols = [C.red, C.blue, C.yellow, C.green, C.white, C.dark];
  let x = x0, i = 0;
  while (x + 0.05 < x1) { const w = 0.04 + ((i * 7) % 3) * 0.015, hh = 0.2 + ((i * 5) % 4) * 0.02; b(x, y, z0, x + w, y + hh, z1, cols[i % cols.length]); x += w + 0.004; i++; }
}

const DEFS: Record<DormFurnitureKind, Def> = {
  'bed': (b, w, d) => {
    const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2;
    b(x0, 0, z0, x0 + 0.06, 0.62, z1, C.wood); b(x1 - 0.06, 0, z0, x1, 0.45, z1, C.wood);
    b(x0, 0.22, z0, x1, 0.3, z1, C.wood);
    b(x0 + 0.1, 0.02, z0 + 0.1, x1 - 0.5, 0.2, z1 - 0.1, C.cardboard);                    // under-bed storage
    mattress(b, x0 + 0.06, x1 - 0.06, z0 + 0.03, z1 - 0.03, 0.3);
  },
  'bunk-bed': (b, w, d, h) => {
    // Classic UCLA honey-oak bunk bed: thick corner posts with dark bolts, integrated end-frame ladder rungs,
    // safety rail + hanging fabric bedside caddy pocket
    const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2, p = 0.08;
    for (const [px, pz] of [[x0, z0], [x1 - p, z0], [x0, z1 - p], [x1 - p, z1 - p]]) b(px, 0, pz, px + p, h, pz + p, C.wood);
    for (const y of [0.32, 1.24]) {
      b(x0, y - 0.11, z0, x1, y, z1, C.wood);
      mattress(b, x0 + p, x1 - p, z0 + 0.03, z1 - 0.03, y);
    }
    // Upper safety rail & hanging bedside caddy pocket on front rail
    b(x0, 1.56, z0, x1 - 0.48, 1.66, z0 + 0.04, C.wood);
    b(x0, 1.56, z1 - 0.04, x1, 1.66, z1, C.wood);
    b(x0 + 0.22, 1.38, z0 - 0.05, x0 + 0.62, 1.64, z0, C.cab);
    // Integrated horizontal ladder rungs on both end frames
    for (let ry = 0.34; ry <= 1.62; ry += 0.28) {
      b(x0, ry, z0 + p, x0 + 0.04, ry + 0.05, z1 - p, C.wood);
      b(x1 - 0.04, ry, z0 + p, x1, ry + 0.05, z1 - p, C.wood);
    }
    // Dark recessed bolt heads on front beam
    for (const bx of [x0 + 0.14, x1 - 0.18]) b(bx, 1.15, z0 - 0.008, bx + 0.04, 1.19, z0, C.dark);
  },
  'loft-bed': (b, w, d, h) => {
    // Classic UCLA honey-oak loft bed (Dykstra/Classic/Deluxe): elevated bed frame with integrated ladder rungs,
    // compact twin-door oak wardrobe/closet under one end, and oak desk + drawers + hutch + oak chair under the other!
    const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2, p = 0.08;
    for (const [px, pz] of [[x0, z0], [x1 - p, z0], [x0, z1 - p], [x1 - p, z1 - p]]) b(px, 0, pz, px + p, h, pz + p, C.wood);
    b(x0, 1.38, z0, x1, 1.50, z1, C.wood);
    mattress(b, x0 + p, x1 - p, z0 + 0.03, z1 - 0.03, 1.50);
    // Safety rail + hanging fabric bedside caddy pocket
    b(x0, 1.78, z0, x1 - 0.45, 1.88, z0 + 0.04, C.wood);
    b(x0, 1.78, z1 - 0.04, x1, 1.88, z1, C.wood);
    b(x1 - 0.66, 1.60, z0 - 0.05, x1 - 0.24, 1.86, z0, C.cab);
    // Integrated end-frame ladder rungs on left end
    for (let ry = 0.30; ry <= 1.74; ry += 0.28) b(x0, ry, z0 + p, x0 + 0.04, ry + 0.05, z1 - p, C.wood);
    // Compact under-loft honey-oak wardrobe/closet with twin recessed-handle doors (front-right half under loft)
    const wx0 = x1 - 0.80, wx1 = x1 - p;
    b(wx0, 0, z0 + 0.04, wx1, 1.36, z1 - p, C.wood);
    b(wx0 + 0.02, 0.04, z0 + 0.02, (wx0 + wx1) / 2 - 0.01, 1.33, z0 + 0.04, C.woodLight);
    b((wx0 + wx1) / 2 + 0.01, 0.04, z0 + 0.02, wx1 - 0.02, 1.33, z0 + 0.04, C.woodLight);
    // Recessed dark vertical finger-pull slots on wardrobe doors
    b((wx0 + wx1) / 2 - 0.06, 0.56, z0 + 0.01, (wx0 + wx1) / 2 - 0.03, 0.72, z0 + 0.025, C.woodDark);
    b((wx0 + wx1) / 2 + 0.03, 0.56, z0 + 0.01, (wx0 + wx1) / 2 + 0.06, 0.72, z0 + 0.025, C.woodDark);
    // Under-loft honey-oak desk with drawers, upper hutch shelf, laptop, and matching oak chair (left-back half)
    const dx0 = x0 + p, dx1 = wx0 - 0.03;
    b(dx0, 0.72, z1 - 0.62, dx1, 0.76, z1 - p, C.woodLight);
    b(dx1 - 0.36, 0, z1 - 0.60, dx1, 0.72, z1 - p, C.wood); // right drawer pedestal
    b(dx1 - 0.34, 0.48, z1 - 0.61, dx1 - 0.02, 0.50, z1 - 0.59, C.woodDark);
    b(dx1 - 0.34, 0.24, z1 - 0.61, dx1 - 0.02, 0.26, z1 - 0.59, C.woodDark);
    b(dx0, 0.76, z1 - 0.24, dx1, 1.34, z1 - p, C.wood); // hutch back & shelves
    books(b, dx0 + 0.06, dx0 + 0.52, 0.76, z1 - 0.24, z1 - 0.10);
    b(dx0 + 0.54, 0.76, z1 - 0.44, dx0 + 0.86, 0.78, z1 - 0.22, C.dark);
    b(dx0 + 0.54, 0.78, z1 - 0.22, dx0 + 0.86, 0.99, z1 - 0.20, C.dark, 0, C.dark);
    chairAt(b, dx0 + 0.48, z1 - 0.86, 1, C.wood);
  },
  'desk': (b, w, d) => {
    const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2;
    b(x0, 0.72, z0, x1, 0.76, z1, C.laminate);
    b(x0, 0, z0 + 0.03, x0 + 0.04, 0.72, z1, C.wood); b(x1 - 0.36, 0, z0 + 0.03, x1, 0.72, z1, C.wood);
    b(x1 - 0.34, 0.5, z0 + 0.01, x1 - 0.02, 0.52, z0 + 0.03, C.woodDark); b(x1 - 0.34, 0.26, z0 + 0.01, x1 - 0.02, 0.28, z0 + 0.03, C.woodDark);
    b(x0, 0.76, z1 - 0.2, x1, 0.8, z1, C.wood); b(x0, 0.76, z1 - 0.22, x0 + 0.03, 1.3, z1, C.wood); b(x1 - 0.03, 0.76, z1 - 0.22, x1, 1.3, z1, C.wood);
    b(x0, 1.04, z1 - 0.22, x1, 1.07, z1, C.wood); b(x0, 1.27, z1 - 0.22, x1, 1.3, z1, C.wood); b(x0, 0.76, z1 - 0.02, x1, 1.3, z1, C.woodDark);
    books(b, x0 + 0.06, x0 + 0.6, 1.07, z1 - 0.2, z1 - 0.04);
    books(b, x0 + 0.62, x1 - 0.08, 0.8, z1 - 0.2, z1 - 0.04);
    b(x1 - 0.34, 0.5, z0 + 0.01, x1 - 0.02, 0.52, z0 + 0.03, C.woodDark);
  },
  'chair': (b) => chairAt(b, 0, 0, -1, C.wood),
  'wardrobe': (b, w, d) => {
    const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2;
    b(x0, 0, z0 + 0.02, x1, 1.8, z1, C.wood);
    b(x0 + 0.02, 0.62, z0, -0.005, 1.78, z0 + 0.02, C.woodLight); b(0.005, 0.62, z0, x1 - 0.02, 1.78, z0 + 0.02, C.woodLight);
    // Vertical recessed wood finger-pull slots (matching UCLA dorm closets)
    b(-0.06, 1.06, z0 - 0.01, -0.03, 1.24, z0 + 0.005, C.woodDark); b(0.03, 1.06, z0 - 0.01, 0.06, 1.24, z0 + 0.005, C.woodDark);
    for (const y of [0.06, 0.34]) { b(x0 + 0.02, y, z0, x1 - 0.02, y + 0.25, z0 + 0.02, C.woodLight); b(-0.08, y + 0.11, z0 - 0.01, 0.08, y + 0.14, z0, C.woodDark); }
    b(x0 + 0.08, 1.8, z0 + 0.1, x0 + 0.5, 1.95, z1 - 0.08, C.tint, 1);                    // storage bin on top
    b(x1 - 0.32, 1.8, z0 + 0.12, x1 - 0.06, 1.92, z1 - 0.1, C.cardboard);
  },
  'fridge': (b, w, d) => {
    // Iconic all-black UCLA Store MicroFridge (black mini-fridge + black microwave on top + UCLA Store sticker)
    const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2;
    b(x0, 0, z0 + 0.02, x1, 0.85, z1, C.dark);
    b(x0 + 0.01, 0.02, z0, x1 - 0.01, 0.84, z0 + 0.02, C.black);
    b(x1 - 0.06, 0.5, z0 - 0.015, x1 - 0.04, 0.74, z0, C.steel);
    // Blue & gold UCLA Store sticker on fridge door
    b(-0.09, 0.56, z0 - 0.008, 0.09, 0.67, z0, C.blue);
    b(-0.07, 0.58, z0 - 0.012, 0.07, 0.62, z0 - 0.004, C.gold);
    // Stacked black microwave
    b(x0 + 0.02, 0.85, z0 + 0.04, x1 - 0.02, 1.15, z1 - 0.03, C.black);
    b(x0 + 0.05, 0.89, z0 + 0.025, x1 - 0.16, 1.10, z0 + 0.04, C.dark);
    b(x1 - 0.12, 0.96, z0 + 0.025, x1 - 0.05, 1.04, z0 + 0.04, C.steel);
  },
  'ac-unit': (b, w, d, h) => { b(-w / 2, 0, -d / 2, w / 2, h, d / 2, C.white); b(-w / 2 + 0.04, 0.02, -d / 2 - 0.005, w / 2 - 0.04, 0.08, -d / 2, C.dark); },
  'rug': (b, w, d, h) => { b(-w / 2, 0, -d / 2, w / 2, h * 0.6, d / 2, C.white); b(-w / 2 + 0.12, 0, -d / 2 + 0.12, w / 2 - 0.12, h, d / 2 - 0.12, C.tint, 1); },
  'poster': (b, w, d, h) => {
    b(-w / 2, 0, -d / 2, w / 2, h, d / 2, C.white);
    b(-w / 2 + 0.03, 0.03, -d / 2 - 0.004, w / 2 - 0.03, h - 0.03, -d / 2, C.tint, 1);
    b(-w / 2 + 0.1, h * 0.45, -d / 2 - 0.008, w / 2 - 0.1, h * 0.75, -d / 2 - 0.004, C.white);
    b(-w / 2 + 0.16, h * 0.2, -d / 2 - 0.008, w / 2 - 0.16, h * 0.3, -d / 2 - 0.004, C.dark);
  },
  'bin': (b, w, d, h) => {
    b(-w / 2, 0, -d / 2, -0.01, h, d / 2, C.dark, 0, C.black);                                 // trash
    b(0.01, 0, -d / 2, w / 2, h * 0.92, d / 2, 0x2f6fb3, 0, 0x234f80);                         // recycling
    b(0.1, h * 0.5, -d / 2 - 0.004, w / 2 - 0.08, h * 0.62, -d / 2, C.white);
  },
  'plant': (b) => {
    b(-0.17, 0, -0.17, 0.17, 0.36, 0.17, C.pot); b(-0.03, 0.36, -0.03, 0.03, 0.7, 0.03, C.woodDark);
    b(-0.25, 0.6, -0.25, 0.25, 0.95, 0.25, C.green); b(-0.18, 0.95, -0.2, 0.2, 1.2, 0.16, C.greenDark); b(-0.1, 1.2, -0.1, 0.12, 1.35, 0.1, C.green);
  },
  'bookshelf': (b, w, d, h) => {
    const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2;
    b(x0, 0, z0, x0 + 0.03, h, z1, C.wood); b(x1 - 0.03, 0, z0, x1, h, z1, C.wood); b(x0, 0, z1 - 0.02, x1, h, z1, C.woodDark);
    for (let y = 0.05; y < h; y += 0.43) { b(x0, y - 0.03, z0, x1, y, z1, C.wood); if (y + 0.3 < h) books(b, x0 + 0.05, x1 - 0.1 - (y * 0.3) % 0.3, y, z0 + 0.05, z1 - 0.04); }
    b(x0, h - 0.03, z0, x1, h, z1, C.wood);
  },
  'sofa': (b, w, d) => {
    const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2;
    b(x0, 0.05, z0, x1, 0.3, z1, C.dark); b(x0 + 0.16, 0.3, z0, x1 - 0.16, 0.45, z1 - 0.22, C.tint, 1);
    b(x0, 0.3, z1 - 0.22, x1, 0.82, z1, C.tint, 1); b(x0, 0.3, z0, x0 + 0.16, 0.62, z1 - 0.22, C.tint, 1); b(x1 - 0.16, 0.3, z0, x1, 0.62, z1 - 0.22, C.tint, 1);
    b(x0 + 0.22, 0.45, z1 - 0.38, x0 + 0.6, 0.72, z1 - 0.24, C.yellow); b(-0.01, 0.3, z0 - 0.002, 0.01, 0.45, z1 - 0.22, C.dark);
  },
  'armchair': (b, w, d) => {
    const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2;
    b(x0, 0.05, z0, x1, 0.3, z1, C.dark); b(x0 + 0.14, 0.3, z0, x1 - 0.14, 0.45, z1 - 0.2, C.tint, 1);
    b(x0, 0.3, z1 - 0.2, x1, 0.82, z1, C.tint, 1); b(x0, 0.3, z0, x0 + 0.14, 0.62, z1 - 0.2, C.tint, 1); b(x1 - 0.14, 0.3, z0, x1, 0.62, z1 - 0.2, C.tint, 1);
  },
  'coffee-table': (b, w, d, h) => {
    const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2;
    b(x0, h - 0.05, z0, x1, h, z1, C.woodLight); b(x0 + 0.05, 0.12, z0 + 0.05, x1 - 0.05, 0.15, z1 - 0.05, C.wood);
    for (const [px, pz] of [[x0, z0], [x1 - 0.05, z0], [x0, z1 - 0.05], [x1 - 0.05, z1 - 0.05]]) b(px, 0, pz, px + 0.05, h - 0.05, pz + 0.05, C.woodDark);
    b(x0 + 0.15, h, z0 + 0.1, x0 + 0.42, h + 0.025, z0 + 0.3, C.tint, 1); b(x1 - 0.3, h, z1 - 0.3, x1 - 0.18, h + 0.1, z1 - 0.18, C.white);
  },
  'tv-stand': (b, w, d) => {
    const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2;
    b(x0, 0, z0, x1, 0.5, z1, C.woodDark, 0, C.wood); b(x0 + 0.05, 0.08, z0 - 0.004, -0.02, 0.44, z0, C.wood); b(0.02, 0.08, z0 - 0.004, x1 - 0.05, 0.44, z0, C.wood);
    b(-0.2, 0.5, z1 - 0.2, 0.2, 0.56, z1 - 0.08, C.black); b(x0 + 0.1, 0.56, z1 - 0.16, x1 - 0.1, 1.4, z1 - 0.1, C.black); b(x0 + 0.13, 0.59, z1 - 0.165, x1 - 0.13, 1.37, z1 - 0.16, 0x35557a);
    b(x0 + 0.1, 0.5, z0 + 0.06, x0 + 0.36, 0.56, z0 + 0.26, C.dark);
  },
  'game-table': (b, w, d) => {
    const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2;
    b(x0, 0.72, z0, x1, 0.76, z1, 0x2f6f5a); b(x0, 0.761, -0.01, x1, 0.765, 0.01, C.white); b(-0.015, 0.76, z0 - 0.08, 0.015, 0.93, z1 + 0.0, C.white);
    for (const px of [x0 + 0.3, x1 - 0.36]) { b(px, 0, z0 + 0.15, px + 0.06, 0.72, z0 + 0.21, C.steel); b(px, 0, z1 - 0.21, px + 0.06, 0.72, z1 - 0.15, C.steel); }
    b(x0 + 0.4, 0.765, z0 + 0.3, x0 + 0.56, 0.79, z0 + 0.5, C.red);
  },
  'front-desk': (b, w, d, h) => {
    const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2;
    b(x0, 0, z0, x1, 1.05, z0 + 0.3, C.wood); b(x0, 1.05, z0 - 0.04, x1, h, z0 + 0.36, C.granite);
    b(x0, 0.72, z0 + 0.3, x1, 0.76, z1, C.granite); b(x0, 0, z0 + 0.3, x0 + 0.05, 0.72, z1, C.wood); b(x1 - 0.05, 0, z0 + 0.3, x1, 0.72, z1, C.wood);
    b(x0 + 0.2, 0.2, z0 - 0.012, x1 - 0.2, 0.85, z0, 0x2d68a8); b(x0 + 0.5, 0.45, z0 - 0.02, x1 - 0.5, 0.6, z0 - 0.012, C.gold);
    b(-0.3, 0.76, z1 - 0.3, 0.3, 0.8, z1 - 0.12, C.dark); b(-0.28, 0.8, z0 + 0.42, 0.28, 1.2, z0 + 0.45, C.black);
    b(x1 - 0.7, h, z0 + 0.05, x1 - 0.5, h + 0.16, z0 + 0.2, C.green); b(x0 + 0.3, h, z0 + 0.04, x0 + 0.7, h + 0.03, z0 + 0.3, C.white);
  },
  'mailboxes': (b, w, d, h) => {
    const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2;
    b(x0, 0.3, z0 + 0.01, x1, h, z1, C.steel); b(x0 + 0.05, 0, z0 + 0.05, x1 - 0.05, 0.3, z1, C.dark);
    for (let y = 0.5; y < h - 0.05; y += 0.2) b(x0, y, z0, x1, y + 0.012, z0 + 0.01, C.dark);
    for (let x = x0 + 0.2; x < x1 - 0.05; x += 0.2) b(x, 0.3, z0, x + 0.012, h, z0 + 0.01, C.dark);
  },
  'parcel-shelf': (b, w, d, h) => {
    const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2;
    for (const px of [x0, x1 - 0.04]) { b(px, 0, z0, px + 0.04, h, z0 + 0.04, C.steel); b(px, 0, z1 - 0.04, px + 0.04, h, z1, C.steel); }
    for (const y of [0.15, 0.7, 1.25]) { b(x0, y, z0, x1, y + 0.03, z1, C.steel); b(x0 + 0.1, y + 0.03, z0 + 0.06, x0 + 0.6, y + 0.36, z1 - 0.06, C.cardboard); b(x0 + 0.7, y + 0.03, z0 + 0.1, x1 - 0.2, y + 0.25, z1 - 0.1, y > 1 ? C.white : C.cardboard); }
  },
  'washer': (b, w, d, h) => {
    const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2;
    b(x0 + 0.01, 0, z0 + 0.02, x1 - 0.01, h, z1, C.white); b(x0 + 0.14, 0.22, z0, x1 - 0.14, 0.64, z0 + 0.02, C.dark); b(x0 + 0.2, 0.28, z0 - 0.01, x1 - 0.2, 0.58, z0, C.glass);
    b(x0 + 0.05, 0.76, z0 + 0.005, x1 - 0.05, 0.9, z0 + 0.02, C.steel); b(x0 + 0.1, 0.8, z0, x0 + 0.2, 0.86, z0 + 0.005, 0x4aa3df);
  },
  'dryer': (b, w, d, h) => {
    // stacked front-load washer (bottom, glass door) + dryer (top) tower
    const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2;
    b(x0 + 0.01, 0, z0 + 0.02, x1 - 0.01, h, z1, C.white); b(x0 + 0.01, h / 2 - 0.01, z0 + 0.015, x1 - 0.01, h / 2 + 0.01, z0 + 0.02, C.steel);
    for (const y of [0.18, h / 2 + 0.18]) { b(x0 + 0.14, y, z0, x1 - 0.14, y + 0.44, z0 + 0.02, C.steel); b(x0 + 0.2, y + 0.06, z0 - 0.01, x1 - 0.2, y + 0.38, z0, y < 0.5 ? C.glass : 0x55606b); b(x0 + 0.05, y + 0.52, z0 + 0.005, x1 - 0.05, y + 0.64, z0 + 0.02, 0xdfe3e6); b(x0 + 0.08, y + 0.55, z0, x0 + 0.16, y + 0.6, z0 + 0.005, 0x4aa3df); }
  },
  'folding-table': (b, w, d, h) => {
    const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2;
    b(x0, h - 0.05, z0, x1, h, z1, C.granite); b(x0 + 0.06, 0, z0 + 0.06, x1 - 0.06, h - 0.05, z1 - 0.06, C.woodDark);
    b(x0 + 0.15, h, z0 + 0.12, x0 + 0.7, h + 0.28, z1 - 0.12, C.tint, 1); b(x1 - 0.7, h, z0 + 0.2, x1 - 0.2, h + 0.1, z1 - 0.2, C.white);
  },
  'serving-counter': (b, w, d, h) => {
    const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2;
    b(x0, 0, z0 + 0.25, x1, 0.9, z1, C.steel); b(x0, 0.86, z0, x1, 0.9, z0 + 0.25, C.steel); b(x0, 0.9, z0 + 0.25, x1, 0.92, z1, C.counter);
    const cols = [C.red, C.yellow, C.green, 0xd98a3d, 0xe8dcc0, 0x8a5a3a];
    let i = 0; for (let x = x0 + 0.12; x + 0.4 < x1; x += 0.47) b(x, 0.92, z0 + 0.33, x + 0.4, 0.95, z1 - 0.1, cols[i++ % cols.length]);
    for (const px of [x0 + 0.03, x1 - 0.07]) b(px, 0.92, z0 + 0.3, px + 0.04, h, z0 + 0.34, C.steel);
    b(x0, 1.18, z0 + 0.22, x1, 1.21, z0 + 0.62, C.glass); b(x0, h - 0.04, z0 + 0.28, x1, h, z1 - 0.1, C.steel);
  },
  'salad-bar': (b, w, d, h) => {
    const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2;
    b(x0 + 0.1, 0, z0 + 0.15, x1 - 0.1, 0.86, z1 - 0.15, C.wood); b(x0, 0.86, z0, x1, 0.9, z1, C.counter);
    const cols = [C.green, C.red, C.yellow, 0xe8dcc0, C.greenDark, 0xd98a3d];
    let i = 0; for (let x = x0 + 0.15; x + 0.3 < x1; x += 0.36) { b(x, 0.9, z0 + 0.22, x + 0.3, 0.93, -0.03, cols[i++ % 6]); b(x, 0.9, 0.03, x + 0.3, 0.93, z1 - 0.22, cols[i++ % 6]); }
    for (const px of [x0 + 0.05, x1 - 0.09]) b(px, 0.9, -0.02, px + 0.04, h, 0.02, C.steel);
    b(x0, 1.2, z0 + 0.12, x1, 1.22, z1 - 0.12, C.glass); b(x0, h - 0.04, -0.12, x1, h, 0.12, C.steel);
  },
  'drink-station': (b, w, d, h) => {
    const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2;
    b(x0, 0, z0, x1, 0.9, z1, C.wood, 0, C.counter);
    b(x0 + 0.08, 0.9, z0 + 0.2, x0 + 0.78, h, z1 - 0.05, C.dark); b(x0 + 0.12, 1.3, z0 + 0.19, x0 + 0.74, h - 0.04, z0 + 0.2, C.red);
    for (let x = x0 + 0.16; x < x0 + 0.7; x += 0.14) b(x, 1.08, z0 + 0.17, x + 0.05, 1.2, z0 + 0.2, C.steel);
    b(x1 - 0.6, 0.9, z0 + 0.25, x1 - 0.32, 1.35, z1 - 0.1, C.steel); b(x1 - 0.26, 0.9, z0 + 0.25, x1 - 0.06, 1.12, z1 - 0.2, C.white);
  },
  'tray-return': (b, w, d, h) => {
    const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2;
    b(x0, 0, z0, x1, 0.85, z1, C.steel); b(x0, 0.85, z0, x1, 0.88, z1, C.counter);
    b(x0, 0.88, z1 - 0.12, x1, h, z1, C.steel); b(x0, 0.88, z0 + 0.1, x0 + 0.05, h, z1, C.steel); b(x1 - 0.05, 0.88, z0 + 0.1, x1, h, z1, C.steel); b(x0, h - 0.05, z0 + 0.1, x1, h, z1, C.steel);
    b(x0 + 0.05, 1.18, z0 + 0.12, x1 - 0.05, 1.2, z1 - 0.12, C.steel);
    for (let x = x0 + 0.15; x + 0.45 < x1; x += 0.55) { b(x, 0.88, z0 + 0.15, x + 0.45, 0.91, z1 - 0.2, 0x8a5a3a); b(x + 0.05, 1.2, z0 + 0.18, x + 0.4, 1.23, z1 - 0.2, 0x8a5a3a); b(x + 0.12, 0.91, z0 + 0.3, x + 0.3, 0.98, z0 + 0.48, C.white); }
  },
  'dining-set': (b, w) => {
    const tw = Math.min(1.4, w - 0.5) / 2;
    b(-tw, 0.7, -0.4, tw, 0.75, 0.4, C.woodLight); b(-0.05, 0, -0.05, 0.05, 0.7, 0.05, C.dark); b(-0.35, 0, -0.25, 0.35, 0.04, 0.25, C.dark);
    for (const sx of [-0.36, 0.36]) { chairAt(b, sx, -0.72, 1, C.tint, 1); chairAt(b, sx, 0.72, -1, C.tint, 1); }
    b(-0.5, 0.75, -0.3, -0.12, 0.77, -0.05, 0x8a5a3a); b(-0.4, 0.77, -0.24, -0.22, 0.8, -0.1, C.white); b(0.2, 0.75, 0.08, 0.28, 0.87, 0.16, C.glass); b(-0.04, 0.75, -0.04, 0.04, 0.85, 0.04, C.steel);
  },
  'cashier': (b, w, d, h) => {
    const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2;
    b(x0, 0, z0, x1, 1.0, z1, C.wood, 0, C.counter); b(x0 + 0.1, 1.0, z0 + 0.15, x0 + 0.5, h, z1 - 0.2, C.dark); b(x0 + 0.14, 1.04, z0 + 0.14, x0 + 0.46, h - 0.02, z0 + 0.15, 0x4aa3df);
    b(x1 - 0.4, 1.0, z0 + 0.2, x1 - 0.12, 1.04, z1 - 0.2, C.steel);
  },
  'study-set': (b) => {
    b(-0.9, 0.71, -0.45, 0.9, 0.75, 0.45, C.woodLight); for (const [px, pz] of [[-0.85, -0.4], [0.8, -0.4], [-0.85, 0.35], [0.8, 0.35]]) b(px, 0, pz, px + 0.05, 0.71, pz + 0.05, C.steel);
    for (const sx of [-0.45, 0.45]) { chairAt(b, sx, -0.76, 1, C.tint, 1); chairAt(b, sx, 0.76, -1, C.tint, 1); }
    b(-0.6, 0.75, -0.3, -0.28, 0.765, -0.08, C.steel); b(-0.6, 0.765, -0.08, -0.28, 0.97, -0.065, C.dark);
    b(0.2, 0.75, 0.05, 0.5, 0.78, 0.27, C.white); b(0.25, 0.78, 0.08, 0.5, 0.81, 0.27, C.blue); b(0.62, 0.75, -0.25, 0.7, 0.86, -0.17, C.red);
  },
  'whiteboard': (b, w, d, h) => {
    b(-w / 2, 0, -d / 2, w / 2, h, d / 2, C.steel); b(-w / 2 + 0.04, 0.04, -d / 2 - 0.004, w / 2 - 0.04, h - 0.04, -d / 2, C.white);
    b(-w / 2 + 0.2, h * 0.6, -d / 2 - 0.006, -0.1, h * 0.62, -d / 2 - 0.004, C.blue); b(-w / 2 + 0.2, h * 0.45, -d / 2 - 0.006, 0.3, h * 0.47, -d / 2 - 0.004, C.red); b(-w / 2 + 0.2, h * 0.3, -d / 2 - 0.006, 0, h * 0.32, -d / 2 - 0.004, C.dark);
    b(-0.4, -0.02, -d / 2 - 0.06, 0.4, 0.0, -d / 2, C.steel);
  },
  'toilet-stall': (b, w, d, h) => {
    const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2;
    b(x0, 0.15, z0, x0 + 0.03, h, z1, 0x7d93a6); b(x1 - 0.03, 0.15, z0, x1, h, z1, 0x7d93a6);
    b(x0 + 0.03, 0.15, z0, x0 + 0.2, h, z0 + 0.03, 0x7d93a6); b(x0 + 0.2, 0.2, z0 + 0.0, x1 - 0.03, h - 0.1, z0 + 0.03, 0x93a9bb); b(x1 - 0.14, 1.0, z0 - 0.02, x1 - 0.1, 1.08, z0, C.steel);
    for (const px of [x0, x1 - 0.04]) b(px, 0, z0, px + 0.04, 0.15, z0 + 0.04, C.steel);
    b(-0.19, 0, z1 - 0.62, 0.19, 0.4, z1 - 0.2, C.porcelain); b(-0.21, 0.4, z1 - 0.64, 0.21, 0.43, z1 - 0.2, C.white); b(-0.22, 0.35, z1 - 0.2, 0.22, 0.78, z1 - 0.02, C.porcelain);
  },
  'shower-stall': (b, w, d, h) => {
    const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2;
    b(x0, 0, z0, x1, 0.08, z1, C.tile); b(x0, 0.08, z1 - 0.03, x1, h, z1, C.tile); b(x0, 0.08, z0, x0 + 0.03, h, z1, C.tile); b(x1 - 0.03, 0.08, z0, x1, h, z1, C.tile);
    b(x0, h - 0.04, z0, x1, h, z0 + 0.03, C.steel); b(x0 + 0.03, 0.25, z0, x0 + w * 0.6, h - 0.04, z0 + 0.02, C.tint, 1);                    // curtain
    b(-0.02, 1.2, z1 - 0.06, 0.02, 1.9, z1 - 0.03, C.steel); b(-0.07, 1.86, z1 - 0.2, 0.07, 1.9, z1 - 0.06, C.steel); b(x1 - 0.2, 1.0, z1 - 0.12, x1 - 0.05, 1.03, z1 - 0.03, C.steel);
    b(x1 - 0.18, 1.03, z1 - 0.1, x1 - 0.12, 1.2, z1 - 0.05, C.tint, 1);
  },
  'sink-counter': (b, w, d) => {
    const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2;
    b(x0, 0, z0 + 0.05, x1, 0.82, z1, C.cab); b(x0, 0.82, z0, x1, 0.86, z1, C.white); b(x0 + 0.14, 0.861, z0 + 0.1, x1 - 0.14, 0.865, z1 - 0.16, 0xb9c4cc);
    b(-0.02, 0.86, z1 - 0.14, 0.02, 1.02, z1 - 0.1, C.steel); b(-0.02, 0.99, z1 - 0.26, 0.02, 1.02, z1 - 0.1, C.steel);
    b(x0 + 0.04, 1.12, z1 - 0.025, x1 - 0.04, 1.9, z1, C.steel); b(x0 + 0.07, 1.15, z1 - 0.03, x1 - 0.07, 1.87, z1 - 0.025, C.mirror);
    b(x0 + 0.06, 0.86, z1 - 0.12, x0 + 0.12, 0.98, z1 - 0.06, C.tint, 1);
  },
  'toilet': (b, w, d) => {
    const z1 = d / 2;
    b(-0.19, 0, z1 - 0.62, 0.19, 0.4, z1 - 0.2, C.porcelain); b(-0.21, 0.4, z1 - 0.64, 0.21, 0.43, z1 - 0.2, C.white); b(-w / 2 + 0.03, 0.35, z1 - 0.2, w / 2 - 0.03, 0.8, z1, C.porcelain);
    b(w / 2 - 0.12, 0.72, z1 - 0.22, w / 2 - 0.06, 0.75, z1 - 0.2, C.steel);
  },
  'bench': (b, w, d, h) => { b(-w / 2, h - 0.05, -d / 2, w / 2, h, d / 2, C.woodLight); for (const px of [-w / 2 + 0.1, w / 2 - 0.16]) b(px, 0, -d / 2 + 0.04, px + 0.06, h - 0.05, d / 2 - 0.04, C.steel); },
  'kitchen-counter': (b, w, d) => {
    const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2;
    b(x0, 0.1, z0 + 0.04, x1, 0.88, z1, C.cab); b(x0, 0, z0 + 0.1, x1, 0.1, z1, C.dark); b(x0, 0.88, z0, x1, 0.92, z1, C.counter);
    b(-0.005, 0.12, z0 + 0.035, 0.005, 0.86, z0 + 0.04, C.woodDark); b(-0.1, 0.72, z0 + 0.02, -0.04, 0.74, z0 + 0.04, C.steel); b(0.04, 0.72, z0 + 0.02, 0.1, 0.74, z0 + 0.04, C.steel);
    b(x0, 1.45, z1 - 0.35, x1, 2.15, z1, C.cab); b(-0.005, 1.47, z1 - 0.355, 0.005, 2.13, z1 - 0.35, C.woodDark);
    b(x0, 0.92, z1 - 0.02, x1, 1.45, z1, C.tile);
    b(x0 + 0.15, 0.92, z1 - 0.3, x0 + 0.4, 1.1, z1 - 0.12, C.steel); b(x1 - 0.35, 0.92, z0 + 0.15, x1 - 0.2, 1.16, z0 + 0.3, C.tint, 1); b(x1 - 0.5, 0.92, z1 - 0.3, x1 - 0.42, 1.12, z1 - 0.22, C.woodLight);
  },
  'stove': (b, w, d) => {
    const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2;
    b(x0, 0, z0 + 0.04, x1, 0.9, z1, C.white); b(x0 + 0.05, 0.15, z0 + 0.03, x1 - 0.05, 0.7, z0 + 0.04, C.black); b(x0 + 0.08, 0.72, z0 + 0.01, x1 - 0.08, 0.74, z0 + 0.04, C.steel);
    b(x0, 0.9, z0 + 0.02, x1, 0.92, z1, C.black);
    for (const [bx, bz] of [[-0.18, -0.13], [0.18, -0.13], [-0.18, 0.15], [0.18, 0.15]]) b(bx - 0.09, 0.92, bz - 0.09, bx + 0.09, 0.93, bz + 0.09, 0x4a4d55);
    b(x0, 0.92, z1 - 0.05, x1, 1.08, z1, C.white); b(-0.2, 0.93, -0.25, 0.02, 1.03, -0.03, C.steel); b(0.0, 0.98, -0.16, 0.2, 1.0, -0.12, C.dark);
    b(x0, 1.5, z1 - 0.45, x1, 1.62, z1, C.steel); b(x0, 1.62, z1 - 0.35, x1, 2.15, z1, C.cab); b(x0, 1.08, z1 - 0.02, x1, 1.5, z1, C.tile);
  },
  'kitchen-sink': (b, w, d) => {
    const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2;
    b(x0, 0.1, z0 + 0.04, x1, 0.88, z1, C.cab); b(x0, 0, z0 + 0.1, x1, 0.1, z1, C.dark); b(x0, 0.88, z0, x1, 0.92, z1, C.counter);
    b(x0 + 0.12, 0.921, z0 + 0.1, x1 - 0.12, 0.925, z1 - 0.16, C.steel); b(x0 + 0.16, 0.926, z0 + 0.14, x1 - 0.16, 0.93, z1 - 0.2, 0x7d858d);
    b(-0.02, 0.92, z1 - 0.14, 0.02, 1.2, z1 - 0.1, C.steel); b(-0.02, 1.17, z1 - 0.32, 0.02, 1.2, z1 - 0.1, C.steel);
    b(x0 + 0.04, 0.93, z0 + 0.16, x0 + 0.2, 1.0, z0 + 0.3, C.tint, 1); b(x1 - 0.1, 0.92, z1 - 0.14, x1 - 0.04, 1.08, z1 - 0.08, C.green);
    b(x0, 1.45, z1 - 0.35, x1, 2.15, z1, C.cab); b(-0.005, 1.47, z1 - 0.355, 0.005, 2.13, z1 - 0.35, C.woodDark); b(x0, 0.92, z1 - 0.02, x1, 1.45, z1, C.tile);
  },
  'fridge-tall': (b, w, d, h) => {
    const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2;
    b(x0, 0, z0 + 0.03, x1, h, z1, C.steel); b(x0 + 0.01, 0.03, z0, x1 - 0.01, 0.62, z0 + 0.03, 0xb9bfc5); b(x0 + 0.01, 0.65, z0, x1 - 0.01, h - 0.02, z0 + 0.03, 0xb9bfc5);
    b(x0 + 0.06, 0.3, z0 - 0.03, x0 + 0.09, 0.58, z0, C.dark); b(x0 + 0.06, 0.7, z0 - 0.03, x0 + 0.09, 1.3, z0, C.dark);
    b(x1 - 0.4, 1.2, z0 - 0.004, x1 - 0.2, 1.45, z0, C.tint, 1); b(x1 - 0.3, 0.9, z0 - 0.004, x1 - 0.12, 1.1, z0, C.yellow);
  },
  'dinette': (b) => {
    b(-0.45, 0.7, -0.45, 0.45, 0.75, 0.45, C.woodLight); b(-0.05, 0, -0.05, 0.05, 0.7, 0.05, C.dark); b(-0.28, 0, -0.28, 0.28, 0.04, 0.28, C.dark);
    chairAt(b, 0, -0.52, 1, C.tint, 1); chairAt(b, 0, 0.52, -1, C.tint, 1);
    b(-0.1, 0.75, -0.1, 0.1, 0.8, 0.1, C.white); b(-0.05, 0.8, -0.05, 0.05, 0.9, 0.05, C.green); b(0.2, 0.75, -0.25, 0.3, 0.86, -0.15, C.glass);
  },
  'stair-flight': (b, w, d, h) => {
    const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2, n = 8, land = 0.9;
    const run = (d - land) / n, rise = h / 2 / n;
    for (let i = 0; i < n; i++) b(x0, 0, z0 + i * run, -0.06, (i + 1) * rise, z0 + (i + 1) * run, 0x8d9299, 0, 0xb8bcc2);     // up to the landing
    b(x0, 0, z1 - land, x1, h / 2, z1, 0x8d9299, 0, 0xb8bcc2);
    for (let i = 0; i < n; i++) b(0.06, h / 2 + i * rise - 0.12, z1 - land - (i + 1) * run, x1, h / 2 + (i + 1) * rise, z1 - land - i * run, 0x8d9299, 0, 0xb8bcc2);
    b(-0.06, 0, z0, 0.06, h / 2 + 0.9, z1 - land, 0xe6dfd2);
    b(x0, 0.9, z0, x0 + 0.04, 0.95, z0 + 0.04, C.steel);
    b(0.06, 0, z0 + 0.3, x1, 0.95, z0 + 0.36, C.steel);                                                                   // rail closing the well below the upper flight
  },
  'elevator-door': (b, w, d, h) => {
    const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2;
    b(x0, 0, z0 + 0.1, x1, h, z1, C.steel); b(x0 + 0.25, 0, z0 + 0.05, -0.006, 2.05, z0 + 0.1, 0xc9ced3); b(0.006, 0, z0 + 0.05, x1 - 0.25, 2.05, z0 + 0.1, 0xc9ced3);
    b(x0 + 0.2, 0, z0, x0 + 0.25, 2.1, z0 + 0.1, C.dark); b(x1 - 0.25, 0, z0, x1 - 0.2, 2.1, z0 + 0.1, C.dark); b(x0 + 0.2, 2.05, z0, x1 - 0.2, 2.1, z0 + 0.1, C.dark);
    b(-0.2, 2.12, z0 + 0.08, 0.2, 2.2, z0 + 0.1, C.gold); b(x1 - 0.14, 1.0, z0 + 0.07, x1 - 0.06, 1.25, z0 + 0.1, C.dark); b(x1 - 0.12, 1.14, z0 + 0.06, x1 - 0.08, 1.18, z0 + 0.07, C.gold);
  },
  'shelf': (b, w, d, h) => {
    const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2;
    for (const px of [x0, x1 - 0.04]) { b(px, 0, z0, px + 0.04, h, z0 + 0.04, C.steel); b(px, 0, z1 - 0.04, px + 0.04, h, z1, C.steel); }
    for (const y of [0.12, 0.65, 1.2, 1.72]) { b(x0, y, z0, x1, y + 0.03, z1, C.steel); if (y < 1.7) { b(x0 + 0.08, y + 0.03, z0 + 0.05, x0 + 0.5, y + 0.33, z1 - 0.05, C.cardboard); b(x0 + 0.6, y + 0.03, z0 + 0.08, x1 - 0.1, y + 0.22, z1 - 0.06, y > 1 ? C.blue : C.white); } }
  },
  'boxes': (b, w, d, h) => {
    b(-w / 2, 0, -d / 2, w / 2 - 0.15, 0.4, d / 2, C.cardboard); b(-w / 2 + 0.1, 0.4, -d / 2 + 0.05, w / 2 - 0.3, h, d / 2 - 0.1, 0xc4a070); b(w / 2 - 0.14, 0, -d / 2 + 0.1, w / 2, 0.3, d / 2 - 0.15, C.cardboard);
    b(-w / 2, 0.18, -d / 2 - 0.002, w / 2 - 0.15, 0.22, -d / 2, 0xd8c9a8);
  },
  'plaque': (b, w, d, h) => {
    b(-w / 2, 0, -d / 2, w / 2, h, d / 2, C.bronze); b(-w / 2 + 0.04, 0.04, -d / 2 - 0.004, w / 2 - 0.04, h - 0.04, -d / 2, 0x4a3a22);
    b(-w / 2 + 0.12, h - 0.18, -d / 2 - 0.008, w / 2 - 0.12, h - 0.11, -d / 2 - 0.004, C.gold);
    for (let y = 0.1; y < h - 0.24; y += 0.07) b(-w / 2 + 0.12, y, -d / 2 - 0.008, w / 2 - 0.12 - ((y * 100) % 3) * 0.08, y + 0.025, -d / 2 - 0.004, 0xcdb37a);
  },
  'notice-board': (b, w, d, h) => {
    b(-w / 2, 0, -d / 2, w / 2, h, d / 2, C.woodDark); b(-w / 2 + 0.04, 0.04, -d / 2 - 0.004, w / 2 - 0.04, h - 0.04, -d / 2, C.cork);
    const cols = [C.white, C.yellow, 0x9fd0e8, C.white, 0xf0a6a0, 0xb8e0a8];
    let i = 0; for (let x = -w / 2 + 0.1; x + 0.2 < w / 2; x += 0.3) for (let y = 0.1 + (i % 2) * 0.05; y + 0.28 < h; y += 0.37) b(x, y, -d / 2 - 0.008, x + 0.2 + (i % 3) * 0.02, y + 0.28, -d / 2 - 0.004, cols[i++ % cols.length]);
  },
  'vending': (b, w, d, h) => {
    const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2;
    b(x0, 0, z0 + 0.03, x1, h, z1, C.tint, 1); b(x0 + 0.06, 0.55, z0, x1 - 0.28, h - 0.1, z0 + 0.03, C.black);
    for (let y = 0.7; y < h - 0.2; y += 0.26) { b(x0 + 0.08, y, z0 - 0.004, x1 - 0.3, y + 0.02, z0, C.steel); let i = 0; for (let x = x0 + 0.1; x + 0.08 < x1 - 0.3; x += 0.11) b(x, y + 0.02, z0 - 0.004, x + 0.08, y + 0.18, z0, [C.red, C.yellow, C.green, C.blue, C.white][(i++ + Math.round(y * 10)) % 5]); }
    b(x1 - 0.22, 0.9, z0, x1 - 0.06, 1.3, z0 + 0.03, C.dark); b(x0 + 0.1, 0.15, z0, x1 - 0.3, 0.4, z0 + 0.03, C.dark);
  },
  'dresser': (b, w, d, h) => {
    const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2;
    b(x0, 0.04, z0 + 0.02, x1, h, z1, C.wood, 0, C.woodLight);
    for (let i = 0; i < 3; i++) { const y = 0.08 + i * 0.25; b(x0 + 0.03, y, z0, x1 - 0.03, y + 0.22, z0 + 0.02, C.woodLight); b(-0.08, y + 0.1, z0 - 0.02, 0.08, y + 0.13, z0, C.steel); }
  },
  'vestibule': (b, w, d, h) => {
    // card-access vestibule: glass side screens, header, card reader by the inner opening (the way through stays open)
    const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2, f = 0x3d3a36;
    for (const px of [x0, x1 - 0.05]) { b(px, 0, z0, px + 0.05, h, z0 + 0.05, f); b(px, 0, z1 - 0.05, px + 0.05, h, z1, f); b(px + 0.015, 0.05, z0 + 0.05, px + 0.035, h - 0.08, z1 - 0.05, C.glass); b(px, 0, z0, px + 0.05, 0.08, z1, f); }
    b(x0, h - 0.1, z0, x1, h, z0 + 0.06, f); b(x0, h - 0.1, z1 - 0.06, x1, h, z1, f);
    b(x0 + 0.06, 1.05, z0 - 0.0, x0 + 0.16, 1.25, z0 + 0.03, C.dark); b(x0 + 0.08, 1.15, z0 - 0.004, x0 + 0.14, 1.2, z0, 0x45c06a);
    b(x0 + 0.2, 0.002, z0 + 0.1, x1 - 0.2, 0.012, z1 - 0.1, 0x4a4540);                       // entrance mat
  },
  'banner': (b, w, d, h) => {
    // theme-floor banner: fabric with a coloured band (text from the plate atlas)
    b(-w / 2, 0, -d / 2, w / 2, h, d / 2, C.tint, 1);
    b(-w / 2 - 0.04, h, -d / 2 - 0.02, w / 2 + 0.04, h + 0.03, d / 2, C.woodDark);
    b(-w / 2, 0, -d / 2 - 0.004, w / 2, 0.06, -d / 2, C.cream);
  },
  'sign-board': (b, w, d, h) => { b(-w / 2, 0, -d / 2, w / 2, h, d / 2, 0x1d2f4f); b(-w / 2 + 0.02, 0.02, -d / 2 - 0.003, w / 2 - 0.02, 0.05, -d / 2, C.gold); },
  'thermostat': (b, w, d, h) => { b(-w / 2, 0, -d / 2, w / 2, h, d / 2, C.white); b(-w / 2 + 0.02, h * 0.5, -d / 2 - 0.004, w / 2 - 0.02, h - 0.02, -d / 2, 0x6fb6d9); },
  'laptop': (b, w, d, h) => {
    b(-w / 2, 0, -d / 2, w / 2, 0.018, d / 2, C.steel); b(-w / 2 + 0.02, 0.018, -d / 2 + 0.03, w / 2 - 0.02, 0.02, d / 2 - 0.12, C.dark);
    b(-w / 2, 0.018, d / 2 - 0.015, w / 2, h, d / 2, C.steel, 0); b(-w / 2 + 0.015, 0.03, d / 2 - 0.02, w / 2 - 0.015, h - 0.015, d / 2 - 0.015, C.tint, 1);
  },
  'books': (b, w, d, h) => {
    b(-w / 2, 0, -d / 2, w / 2, 0.035, d / 2, C.red); b(-w / 2 + 0.01, 0.035, -d / 2 + 0.005, w / 2 - 0.02, 0.07, d / 2 - 0.01, C.tint, 1);
    b(-w / 2 + 0.02, 0.07, -d / 2, w / 2 - 0.005, 0.1, d / 2 - 0.02, C.blue); b(-w / 2, 0.1, -d / 2 + 0.01, w / 2 - 0.03, h, d / 2, C.cream);
  },
  'desk-lamp': (b, w, d, h) => {
    b(-w / 2, 0, -d / 2, w / 2, 0.02, d / 2, C.dark); b(-0.012, 0.02, -0.012, 0.012, h - 0.1, 0.012, C.dark);
    b(-w / 2, h - 0.12, -d / 2, w / 2, h, d / 2, C.tint, 1); b(-w / 2 + 0.02, h - 0.125, -d / 2 + 0.02, w / 2 - 0.02, h - 0.12, d / 2 - 0.02, C.bulb);
  },
  'mug': (b, w, d, h) => { b(-w / 2, 0, -d / 2, w / 2, h, d / 2, C.tint, 1, C.woodDark); b(w / 2, h * 0.3, -0.01, w / 2 + 0.02, h * 0.75, 0.01, C.tint, 1); },
  'plant-small': (b, w, d, h) => { b(-w / 2 + 0.03, 0, -d / 2 + 0.03, w / 2 - 0.03, h * 0.4, d / 2 - 0.03, C.tint, 1); b(-w / 2, h * 0.4, -d / 2, w / 2, h * 0.8, d / 2, C.green); b(-w / 4, h * 0.8, -d / 4, w / 4, h, d / 4, C.greenDark); },
  'shoes': (b, w, d, h) => {
    for (const [x, c] of [[-w / 2, C.tint], [0.02, C.dark]] as [number, number][]) {
      b(x, 0, -d / 2, x + 0.1, 0.03, d / 2 - 0.02, C.white); b(x, 0.03, -d / 2 + 0.06, x + 0.1, h, d / 2 - 0.04, c, c === C.tint ? 1 : 0);
      b(x + 0.12, 0, -d / 2 + 0.02, x + 0.22, 0.03, d / 2, C.white); b(x + 0.12, 0.03, -d / 2 + 0.08, x + 0.22, h, d / 2 - 0.02, c, c === C.tint ? 1 : 0);
    }
  },
  'laundry-basket': (b, w, d, h) => {
    const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2;
    b(x0, 0, z0, x1, 0.03, z1, C.tint, 1); b(x0, 0, z0, x0 + 0.02, h, z1, C.tint, 1); b(x1 - 0.02, 0, z0, x1, h, z1, C.tint, 1); b(x0, 0, z0, x1, h, z0 + 0.02, C.tint, 1); b(x0, 0, z1 - 0.02, x1, h, z1, C.tint, 1);
    b(x0 + 0.03, 0.03, z0 + 0.03, x1 - 0.03, h - 0.06, z1 - 0.03, C.white); b(x0 + 0.08, h - 0.08, z0 + 0.06, x1 - 0.12, h + 0.0, z1 - 0.1, C.blue);
  },
  'string-lights': (b, w, d, h) => {
    b(-w / 2, h - 0.012, -d / 2, w / 2, h - 0.004, d / 2, 0x3b3b3b);
    for (let i = 0; i < 12; i++) { const x = -w / 2 + 0.08 + (i * (w - 0.16)) / 11, sag = Math.sin((i / 11) * Math.PI) * 0.06; b(x - 0.018, h - 0.06 - sag, -d / 2, x + 0.018, h - 0.02 - sag, d / 2, i % 3 === 0 ? 0xfff0c0 : C.bulb); }
  },
  'door-deco': (b, w, d, h) => {
    // dry-erase board with doodles + three blank, coloured name-tag shapes above it (never names)
    const bh = h * 0.6;
    b(-w / 2, 0, -d / 2, w / 2, bh, d / 2, C.steel); b(-w / 2 + 0.02, 0.02, -d / 2 - 0.003, w / 2 - 0.02, bh - 0.02, -d / 2, C.white);
    b(-w / 2 + 0.06, bh * 0.62, -d / 2 - 0.006, 0.05, bh * 0.66, -d / 2 - 0.003, C.blue); b(-0.02, bh * 0.35, -d / 2 - 0.006, w / 2 - 0.08, bh * 0.39, -d / 2 - 0.003, C.red);
    b(-w / 2 + 0.1, bh * 0.18, -d / 2 - 0.006, -w / 2 + 0.16, bh * 0.5, -d / 2 - 0.003, C.green);
    b(-w / 2 + 0.04, bh + 0.04, -d / 2, -w / 2 + 0.14, bh + 0.16, d / 2, C.tint, 1);
    b(-0.06, bh + 0.06, -d / 2, 0.06, bh + 0.18, d / 2, C.yellow);
    b(w / 2 - 0.15, bh + 0.03, -d / 2, w / 2 - 0.03, h, d / 2, 0xd17a9b);
  },
  'sconce': (b, w, d, h) => {
    b(-0.04, 0, d / 2 - 0.02, 0.04, h, d / 2, 0xc9b27c);
    b(-w / 2, h * 0.15, -d / 2, w / 2, h * 0.85, d / 2 - 0.02, 0xfff1d0);
  },
};

const cache = new Map<DormFurnitureKind, THREE.BufferGeometry>();

/** Unit-box prototype geometry for a furniture kind (cached; shared by every floor). */
export function furniturePrototype(kind: DormFurnitureKind): THREE.BufferGeometry {
  let g = cache.get(kind);
  if (g) return g;
  const spec = FURNITURE[kind];
  const geo = new Geo();
  const sx = 1 / spec.w, sy = 1 / spec.h, sz = 1 / spec.d;
  DEFS[kind]((x0, y0, z0, x1, y1, z1, color, mask, top) => geo.box(x0, y0, z0, x1, y1, z1, color, mask ?? 0, top), spec.w, spec.d, spec.h);
  for (let i = 0; i < geo.pos.length; i += 3) { geo.pos[i] *= sx; geo.pos[i + 1] *= sy; geo.pos[i + 2] *= sz; }
  g = geo.build();
  cache.set(kind, g);
  return g;
}

/** Free the GPU copies of all prototypes (they are re-uploaded automatically if used again). */
export function disposeFurniturePrototypes(): void {
  for (const g of cache.values()) g.dispose();
  cache.clear();
}

/** Instance tint palette (bedding, upholstery, posters, rugs ...). */
export const TINTS = [0x3f7cac, 0xc8553d, 0x5b8e7d, 0xe0a458, 0x7d5ba6, 0x2f4858, 0xd17a9b, 0x86a873, 0xb8b8d1, 0xf2c14e, 0x4d9de0, 0x9c6644];
