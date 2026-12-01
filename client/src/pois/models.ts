// Original low-poly prop models built from primitives. Origin = ground centre, front faces -z (yaw 0 = north),
// metres. One shared vertex-colour material renders all of them; `glow` marks emissive parts (lamp heads, screens).
import * as THREE from 'three';
import type { PropType } from './classify.ts';
import { GeomBuilder } from './geom.ts';

// Palette (linear-ish hex, flat shaded)
const C = {
  iron: 0x2b2f36, steel: 0x8a9099, steelLight: 0xb9c0c8, concrete: 0xb7b2a7, stone: 0x9c9689, stoneDark: 0x77726a,
  wood: 0x8b5e3c, woodDark: 0x6d4529, bronze: 0x7a5a2e, cream: 0xe9e1cc, white: 0xf2f2ee, black: 0x15171a,
  blue: 0x2d68b2, navy: 0x1d3f73, gold: 0xf0b323, red: 0xb93a2e, hydrant: 0xe2b21c, green: 0x3e7d3a,
  leaf: 0x4f9a43, leafDark: 0x35702f, teal: 0x1f8a8a, orange: 0xd9692a, soil: 0x5a4332, lampGlow: 0xffe2a6,
  screen: 0xbfe6ff, canvas: 0xf3ead2, rubber: 0x1c1c1e, pink: 0xe272a0, violet: 0x8a63c9, yellow: 0xf2d13d,
};

export const LAMP_HEAD_Y = 3.95;
export const MAST_HEAD_Y = 17.2;
export const FLAGPOLE_TOP_Y = 9.0;
export const FLAG_SIZE: readonly [number, number] = [1.9, 1.15];

type Model = (b: GeomBuilder, seg: number) => void;

const hoop = (b: GeomBuilder, x: number, half: number, h: number, t: number): void => {
  b.beam(x, 0, -half, x, h, -half, t, t);
  b.beam(x, 0, half, x, h, half, t, t);
  b.beam(x, h, -half - t / 2, x, h, half + t / 2, t, t);
};

const MODELS: Record<PropType, Model> = {
  lamp(b, seg) {
    const s = seg > 5 ? 6 : 4;       // the most numerous prop: keep it lean
    b.color(C.iron);
    b.cyl(0, 0, 0, 0.16, 0.11, 0.45, s, false);
    b.cyl(0, 0.45, 0, 0.065, 0.05, 3.15, 4, false);
    b.cyl(0, 3.6, 0, 0.05, 0.2, 0.14, s, false);
    b.color(C.lampGlow).setGlow(1);
    b.cyl(0, 3.74, 0, 0.2, 0.26, 0.42, s, false);
    b.setGlow(0).color(C.iron);
    b.cyl(0, 4.16, 0, 0.31, 0.0, 0.24, s);
  },
  bench(b, seg) {
    b.color(C.wood);
    for (let i = 0; i < 3; i++) b.box(0, 0.45, -0.17 + i * 0.16, 1.7, 0.045, 0.13);
    b.box(0, 0.68, 0.3, 1.7, 0.13, 0.04);
    b.box(0, 0.86, 0.33, 1.7, 0.13, 0.04);
    b.color(C.iron);
    for (const x of [-0.72, 0.72]) {
      b.box(x, 0.21, -0.2, 0.06, 0.42, 0.06);
      b.beam(x, 0, 0.24, x, 0.95, 0.36, 0.06, 0.06);
      b.box(x, 0.41, 0.02, 0.06, 0.05, 0.52);
      if (seg > 5) {
        b.box(x, 0.62, -0.02, 0.05, 0.04, 0.5);     // arm rest
        b.box(x, 0.52, -0.25, 0.05, 0.2, 0.05);
      }
    }
  },
  bollard(b, seg) {
    b.color(C.iron);
    b.cyl(0, 0, 0, 0.1, 0.09, 0.8, seg, false);
    b.cyl(0, 0.8, 0, 0.09, 0.03, 0.08, seg);
    b.color(C.gold);
    b.cyl(0, 0.62, 0, 0.097, 0.097, 0.07, seg, false);
  },
  bike_rack(b) {
    b.color(C.steel);
    for (const x of [-0.75, 0, 0.75]) hoop(b, x, 0.36, 0.82, 0.05);
    b.color(C.concrete);
    b.box(0, 0.015, 0, 2.1, 0.03, 0.95, 0, true);
  },
  bike(b, seg) {
    // parked across the rack: length along z. Body is white so InstancedMesh colours tint the frame.
    const wheel = new THREE.Matrix4().makeRotationZ(Math.PI / 2);
    b.color(C.rubber);
    for (const z of [-0.52, 0.52]) {
      b.matrix(new THREE.Matrix4().makeTranslation(0, 0.34, z).multiply(wheel));
      b.cyl(0, -0.02, 0, 0.34, 0.34, 0.04, Math.max(seg, 7));
      b.matrix(new THREE.Matrix4().makeTranslation(0, 0.34, z).multiply(wheel).multiply(new THREE.Matrix4().makeRotationX(Math.PI)));
      b.cyl(0, -0.02, 0, 0.34, 0.34, 0.04, Math.max(seg, 7), true);
    }
    b.matrix(null).color(C.white);
    b.beam(0, 0.34, 0.52, 0, 0.82, 0.2, 0.04, 0.04);     // seat tube
    b.beam(0, 0.34, 0.52, 0, 0.36, 0.02, 0.04, 0.04);    // chain stay
    b.beam(0, 0.36, 0.02, 0, 0.78, 0.2, 0.04, 0.04);
    b.beam(0, 0.78, 0.2, 0, 0.84, -0.38, 0.04, 0.04);    // top tube
    b.beam(0, 0.36, 0.02, 0, 0.84, -0.38, 0.045, 0.045); // down tube
    b.beam(0, 0.34, -0.52, 0, 0.98, -0.36, 0.04, 0.04);  // fork + head
    b.color(C.black);
    b.box(0, 0.99, -0.36, 0.5, 0.03, 0.04);              // handlebar
    b.box(0, 0.87, 0.24, 0.12, 0.05, 0.26);              // saddle
  },
  hydrant(b, seg) {
    b.color(C.hydrant);
    b.cyl(0, 0, 0, 0.17, 0.17, 0.06, seg);
    b.cyl(0, 0.06, 0, 0.115, 0.115, 0.5, seg, false);
    b.cyl(0, 0.56, 0, 0.14, 0.14, 0.05, seg);
    b.cyl(0, 0.61, 0, 0.115, 0.03, 0.13, seg);
    b.box(0, 0.4, 0, 0.42, 0.11, 0.11);
    b.box(0, 0.36, -0.15, 0.13, 0.13, 0.12);
    b.color(C.steel);
    b.box(0, 0.76, 0, 0.05, 0.05, 0.05);
  },
  picnic_table(b) {
    b.color(C.wood);
    b.box(0, 0.75, 0, 1.85, 0.05, 0.78);
    b.box(0, 0.45, -0.72, 1.85, 0.045, 0.27);
    b.box(0, 0.45, 0.72, 1.85, 0.045, 0.27);
    b.color(C.woodDark);
    for (const x of [-0.7, 0.7]) {
      b.beam(x, 0, -0.78, x, 0.74, -0.22, 0.08, 0.05);
      b.beam(x, 0, 0.78, x, 0.74, 0.22, 0.08, 0.05);
      b.box(x, 0.4, 0, 0.07, 0.05, 1.6);
    }
  },
  seating_set(b, seg) {
    const s = Math.max(seg, 8);
    b.color(C.steelLight);
    b.cyl(0, 0.7, 0, 0.5, 0.5, 0.04, s);
    b.cyl(0, 0, 0, 0.22, 0.2, 0.03, s);
    b.color(C.iron);
    b.cyl(0, 0, 0, 0.03, 0.03, 2.25, 5, false);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + 0.5, x = Math.cos(a) * 0.9, z = Math.sin(a) * 0.9, yaw = Math.atan2(x, z);
      b.color(C.steel);
      b.box(x, 0.44, z, 0.4, 0.04, 0.4, yaw);
      b.box(x + Math.sin(yaw) * 0.19, 0.66, z + Math.cos(yaw) * 0.19, 0.4, 0.4, 0.04, yaw);
      b.color(C.iron);
      b.box(x, 0.21, z, 0.3, 0.42, 0.04, yaw);
    }
    // umbrella: alternating panels
    for (let i = 0; i < s; i++) {
      const a0 = (i / s) * Math.PI * 2, a1 = ((i + 1) / s) * Math.PI * 2;
      b.color(i % 2 ? C.canvas : C.navy);
      const p0 = [Math.cos(a0) * 1.3, 2.0, Math.sin(a0) * 1.3], p1 = [Math.cos(a1) * 1.3, 2.0, Math.sin(a1) * 1.3], top = [0, 2.45, 0];
      b.tri(p0[0], p0[1], p0[2], top[0], top[1], top[2], p1[0], p1[1], p1[2]);
      b.tri(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], top[0], top[1] - 0.04, top[2]);   // underside
    }
  },
  vending(b) {
    b.color(C.navy);
    b.box(0, 0.95, 0, 1.0, 1.9, 0.8);
    b.color(C.screen).setGlow(0.55);
    b.box(-0.12, 1.2, -0.405, 0.62, 1.1, 0.02);
    b.setGlow(0).color(C.black);
    b.box(-0.12, 0.35, -0.405, 0.6, 0.2, 0.02);
    b.color(C.steelLight);
    b.box(0.36, 1.25, -0.405, 0.16, 0.4, 0.02);
    b.color(C.gold);
    b.box(0, 1.84, -0.405, 0.96, 0.08, 0.02);
  },
  drinking_fountain(b, seg) {
    b.color(C.concrete);
    b.box(0, 0.42, 0, 0.3, 0.84, 0.3);
    b.color(C.steelLight);
    b.cyl(0, 0.84, -0.06, 0.16, 0.22, 0.09, seg);
    b.color(C.steel);
    b.beam(0.1, 0.93, -0.06, 0.02, 1.02, -0.06, 0.03, 0.03);
    b.box(0, 0.62, -0.16, 0.12, 0.05, 0.03);
  },
  post_box(b) {
    b.color(C.steel);
    for (const x of [-0.2, 0.2]) for (const z of [-0.18, 0.18]) b.box(x, 0.12, z, 0.05, 0.24, 0.05);
    b.color(C.navy);
    b.box(0, 0.72, 0, 0.56, 0.96, 0.5);
    b.box(0, 1.24, 0, 0.56, 0.1, 0.36);
    b.color(C.black);
    b.box(0, 1.02, -0.255, 0.36, 0.05, 0.02);
    b.color(C.white);
    b.box(0, 0.7, -0.255, 0.3, 0.2, 0.02);
  },
  emergency_phone(b) {
    b.color(C.blue);
    b.box(0, 1.3, 0, 0.32, 2.6, 0.32);
    b.color(C.white);
    b.box(0, 2.25, -0.165, 0.24, 0.42, 0.02);
    b.color(C.steelLight);
    b.box(0, 1.3, -0.165, 0.22, 0.34, 0.02);
    b.color(C.red);
    b.box(0, 1.3, -0.18, 0.08, 0.08, 0.02);
    b.rgb(0.45, 0.65, 1).setGlow(1);
    b.box(0, 2.74, 0, 0.2, 0.28, 0.2);
    b.setGlow(0);
  },
  waste_bin(b, seg) {
    b.color(C.leafDark);
    b.cyl(0, 0, 0, 0.26, 0.3, 0.85, seg, false);
    b.color(C.iron);
    b.cyl(0, 0.85, 0, 0.32, 0.2, 0.1, seg);
  },
  recycling_bins(b) {
    const cols = [C.blue, C.green, C.stoneDark];
    for (let i = 0; i < 3; i++) {
      const x = (i - 1) * 0.6;
      b.color(cols[i]);
      b.box(x, 0.47, 0, 0.54, 0.94, 0.56);
      b.color(C.iron);
      b.box(x, 0.98, 0, 0.58, 0.08, 0.6);
      b.color(C.white);
      b.box(x, 0.66, -0.285, 0.26, 0.2, 0.02);
    }
  },
  mast(b, seg) {
    b.color(C.concrete);
    b.cyl(0, 0, 0, 0.5, 0.45, 0.5, seg);
    b.color(C.steel);
    b.cyl(0, 0.5, 0, 0.24, 0.12, 16.3, seg, false);
    b.color(C.iron);
    b.box(0, 16.9, 0, 3.4, 0.12, 0.12);
    b.box(0, 17.6, 0, 3.4, 0.12, 0.12);
    b.box(0, 17.25, 0, 0.14, 0.9, 0.14);
    if (seg <= 5) {                    // phone: one housing + one lit panel per row
      for (let r = 0; r < 2; r++) {
        const y = 16.9 + r * 0.7;
        b.color(C.iron);
        b.box(0, y, -0.2, 3.3, 0.44, 0.3);
        b.color(C.white).setGlow(1);
        b.box(0, y - 0.02, -0.36, 3.2, 0.34, 0.03);
        b.setGlow(0);
      }
    } else for (let r = 0; r < 2; r++) for (let i = 0; i < 4; i++) {
      const x = (i - 1.5) * 0.9, y = 16.9 + r * 0.7;
      b.color(C.iron);
      b.box(x, y, -0.2, 0.62, 0.44, 0.3);
      b.color(C.white).setGlow(1);
      b.box(x, y - 0.02, -0.36, 0.54, 0.36, 0.03);
      b.setGlow(0);
    }
  },
  flagpole(b, seg) {
    b.color(C.concrete);
    b.cyl(0, 0, 0, 0.32, 0.26, 0.3, seg);
    b.color(C.steelLight);
    b.cyl(0, 0.3, 0, 0.07, 0.04, FLAGPOLE_TOP_Y - 0.3, seg, false);
    b.color(C.gold);
    b.cyl(0, FLAGPOLE_TOP_Y, 0, 0.09, 0.09, 0.12, seg);
    b.cyl(0, FLAGPOLE_TOP_Y + 0.12, 0, 0.09, 0, 0.1, seg);
  },
  info_board(b) {
    b.color(C.woodDark);
    for (const x of [-0.68, 0.68]) b.box(x, 1.05, 0, 0.1, 2.1, 0.1);
    b.box(0, 2.18, 0, 1.7, 0.08, 0.36);
    b.color(C.navy);
    b.box(0, 1.35, 0, 1.28, 1.1, 0.07);
    b.color(C.cream);
    b.box(0, 1.27, -0.04, 1.14, 0.8, 0.02);
    b.color(C.gold);
    b.box(0, 1.79, -0.04, 1.14, 0.12, 0.02);
    b.color(C.leaf);
    b.box(-0.25, 1.3, -0.052, 0.4, 0.45, 0.01);
    b.color(C.blue);
    b.box(0.28, 1.2, -0.052, 0.3, 0.25, 0.01);
  },
  guidepost(b, seg) {
    b.color(C.iron);
    b.cyl(0, 0, 0, 0.05, 0.045, 2.6, seg);
    const yaws = [0.3, 2.2, 4.1];
    for (let i = 0; i < 3; i++) {
      const y = 2.42 - i * 0.24, yaw = yaws[i];
      b.color(i === 1 ? C.gold : C.navy);
      b.box(Math.cos(yaw) * 0.42, y, -Math.sin(yaw) * 0.42, 0.78, 0.17, 0.035, yaw);
    }
  },
  bike_dock(b) {
    b.color(C.steel);
    b.box(0, 0.06, 0, 3.3, 0.12, 0.5);
    for (let i = 0; i < 4; i++) {
      const x = -1.25 + i * 0.75;
      b.color(C.teal);
      b.box(x, 0.5, 0.05, 0.16, 0.78, 0.22);
      b.color(C.steelLight);
      b.box(x, 0.86, -0.08, 0.18, 0.1, 0.3);
    }
    b.color(C.teal);
    b.box(1.5, 0.85, 0.05, 0.36, 1.6, 0.3);
    b.color(C.screen).setGlow(0.6);
    b.box(1.5, 1.25, -0.105, 0.26, 0.3, 0.02);
    b.setGlow(0);
  },
  repair_stand(b, seg) {
    b.color(C.orange);
    b.box(0, 0.7, 0, 0.14, 1.4, 0.14);
    b.beam(0, 1.38, 0, 0, 1.45, -0.42, 0.08, 0.08);
    b.beam(-0.15, 1.45, -0.42, 0.15, 1.45, -0.42, 0.05, 0.05);
    b.color(C.steel);
    b.box(0, 0.02, 0, 0.42, 0.04, 0.42);
    b.cyl(0.32, 0, 0.1, 0.05, 0.05, 0.75, seg);
    b.box(0.32, 0.8, 0.1, 0.22, 0.04, 0.04);
    b.color(C.black);
    for (const x of [-0.05, 0.05]) b.box(x, 1.0, -0.08, 0.03, 0.3, 0.02);
  },
  memorial_stone(b) {
    b.color(C.stone);
    b.cyl(0, 0, 0, 0.62, 0.5, 0.55, 6);
    b.color(C.stoneDark);
    b.cyl(0.03, 0.55, 0.02, 0.48, 0.3, 0.5, 5);
    b.color(C.bronze);
    b.beam(0, 0.32, -0.55, 0, 0.72, -0.44, 0.52, 0.03);
  },
  plaque(b) {
    b.color(C.stone);
    b.box(0, 0.2, 0, 0.6, 0.4, 0.5);
    b.color(C.stoneDark);
    b.beam(0, 0.4, -0.25, 0, 0.62, 0.25, 0.6, 0.04);
    b.color(C.bronze);
    b.beam(0, 0.43, -0.2, 0, 0.61, 0.2, 0.46, 0.05);
  },
  gate_posts(b) {
    for (const x of [-2.3, 2.3]) {
      b.color(C.stone);
      b.box(x, 1.2, 0, 0.62, 2.4, 0.62);
      b.color(C.stoneDark);
      b.box(x, 0.12, 0, 0.74, 0.24, 0.74);
      b.box(x, 2.46, 0, 0.78, 0.12, 0.78);
      b.color(C.iron);
      b.box(x, 2.6, 0, 0.2, 0.16, 0.2);
      b.color(C.lampGlow).setGlow(1);
      b.box(x, 2.8, 0, 0.26, 0.26, 0.26);
      b.setGlow(0).color(C.iron);
      b.box(x, 2.96, 0, 0.32, 0.06, 0.32);
      // open iron leaf swung back along the path
      b.beam(x, 0.3, 0.3, x, 0.3, 2.0, 0.04, 0.04);
      b.beam(x, 1.7, 0.3, x, 1.7, 2.0, 0.04, 0.04);
      for (let i = 0; i < 6; i++) b.box(x, 1.0, 0.45 + i * 0.3, 0.03, 1.4, 0.03);
    }
  },
  atm(b) {
    b.color(C.steelLight);
    b.box(0, 1.0, 0, 0.9, 2.0, 0.7);
    b.color(C.teal);
    b.box(0, 1.9, -0.36, 0.9, 0.2, 0.06);
    b.box(0, 2.04, -0.15, 1.0, 0.08, 1.0);
    b.color(C.screen).setGlow(0.7);
    b.box(0, 1.42, -0.355, 0.5, 0.38, 0.02);
    b.setGlow(0).color(C.iron);
    b.beam(0, 1.0, -0.36, 0, 1.12, -0.52, 0.5, 0.04);
    b.color(C.black);
    b.box(0.28, 1.05, -0.355, 0.12, 0.04, 0.02);
  },
  parking_sign(b, seg) {
    b.color(C.steel);
    b.cyl(0, 0, 0, 0.045, 0.045, 2.75, seg);
    b.color(C.blue);
    b.box(0, 2.45, -0.03, 0.78, 0.78, 0.05);
    b.color(C.white);
    b.box(-0.12, 2.45, -0.06, 0.1, 0.52, 0.02);     // "P" from two blocks: stem + bowl
    b.box(0.05, 2.59, -0.06, 0.26, 0.1, 0.02);
    b.box(0.05, 2.39, -0.06, 0.26, 0.1, 0.02);
    b.box(0.14, 2.49, -0.06, 0.1, 0.24, 0.02);
    b.color(C.gold);
    b.beam(-0.3, 1.9, -0.03, 0.3, 1.9, -0.03, 0.03, 0.18);
  },
  fountain(b, seg) {
    const s = Math.max(seg, 8);
    b.color(C.stone);
    b.cyl(0, 0, 0, 1.65, 1.6, 0.5, s, false);
    // rim (flat ring)
    for (let i = 0; i < s; i++) {
      const a0 = (i / s) * Math.PI * 2, a1 = ((i + 1) / s) * Math.PI * 2;
      b.quad([Math.cos(a0) * 1.6, 0.5, Math.sin(a0) * 1.6], [Math.cos(a0) * 1.35, 0.5, Math.sin(a0) * 1.35],
        [Math.cos(a1) * 1.35, 0.5, Math.sin(a1) * 1.35], [Math.cos(a1) * 1.6, 0.5, Math.sin(a1) * 1.6]);
      b.quad([Math.cos(a0) * 1.35, 0.5, Math.sin(a0) * 1.35], [Math.cos(a0) * 1.35, 0.2, Math.sin(a0) * 1.35],
        [Math.cos(a1) * 1.35, 0.2, Math.sin(a1) * 1.35], [Math.cos(a1) * 1.35, 0.5, Math.sin(a1) * 1.35]);
    }
    b.color(C.stoneDark);
    b.cyl(0, 0.2, 0, 0.3, 0.2, 0.9, s, false);
    b.color(C.stone);
    b.cyl(0, 1.1, 0, 0.25, 0.75, 0.2, s);
  },
  kiosk(b) {
    b.color(C.cream);
    b.box(0, 1.25, 0, 3.0, 2.5, 2.4);
    b.color(C.stoneDark);
    b.box(0, 2.58, -0.1, 3.5, 0.16, 3.0);
    b.box(0, 0.1, 0, 3.06, 0.2, 2.46);
    b.color(C.navy);
    b.box(-0.75, 1.05, -1.21, 0.8, 2.0, 0.03);
    b.box(0.75, 1.05, -1.21, 0.8, 2.0, 0.03);
    b.color(C.screen).setGlow(0.4);
    b.box(0, 2.3, -1.21, 1.2, 0.18, 0.03);
    b.setGlow(0);
  },
  clock(b, seg) {
    b.color(C.iron);
    b.cyl(0, 0, 0, 0.2, 0.14, 0.5, seg);
    b.cyl(0, 0.5, 0, 0.07, 0.06, 2.7, seg, false);
    b.box(0, 3.6, 0, 0.86, 0.86, 0.3);
    b.color(C.white).setGlow(0.5);
    b.box(0, 3.6, -0.155, 0.7, 0.7, 0.02);
    b.box(0, 3.6, 0.155, 0.7, 0.7, 0.02);
    b.setGlow(0).color(C.black);
    for (const z of [-0.17, 0.17]) { b.box(0, 3.72, z, 0.04, 0.26, 0.01); b.box(0.1, 3.6, z, 0.2, 0.04, 0.01); }
  },
  sculpture(b) {
    // generic abstract piece on a plinth (fallback when the landmarks module does not take artworks)
    b.color(C.stone);
    b.box(0, 0.35, 0, 1.3, 0.7, 1.3);
    b.color(C.bronze);
    b.beam(-0.3, 0.7, 0.1, 0.25, 2.1, -0.15, 0.3, 0.3);
    b.beam(0.35, 0.7, -0.2, -0.2, 1.7, 0.25, 0.22, 0.22);
    b.box(0.1, 2.25, -0.1, 0.5, 0.5, 0.5, 0.6);
  },
  playset(b) {
    b.color(C.blue);
    for (const x of [-0.7, 0.7]) for (const z of [-0.7, 0.7]) b.box(x, 1.4, z, 0.1, 2.8, 0.1);
    b.color(C.wood);
    b.box(0, 1.25, 0, 1.6, 0.08, 1.6);
    b.color(C.red);
    b.cyl(0, 2.8, 0, 1.25, 0, 0.7, 4);
    b.color(C.yellow);
    b.beam(0, 1.25, -0.8, 0, 0.08, -2.9, 0.6, 0.06);
    b.beam(-0.32, 1.37, -0.8, -0.32, 0.2, -2.9, 0.04, 0.2);
    b.beam(0.32, 1.37, -0.8, 0.32, 0.2, -2.9, 0.04, 0.2);
    b.color(C.steel);
    for (let i = 0; i < 4; i++) b.box(0, 0.25 + i * 0.28, 0.82, 0.6, 0.04, 0.04);
    for (const x of [-0.3, 0.3]) b.beam(x, 0, 0.95, x, 1.25, 0.8, 0.04, 0.04);
  },
  planter(b, seg) {
    b.color(C.concrete);
    b.box(0, 0.22, 0, 2.2, 0.44, 1.3, 0, true);
    b.color(C.soil);
    b.box(0, 0.45, 0, 2.0, 0.02, 1.1, 0, true);
    const spots: [number, number, number][] = [[-0.7, -0.2, 0.34], [-0.2, 0.25, 0.42], [0.35, -0.22, 0.38], [0.78, 0.2, 0.3], [-0.75, 0.32, 0.26]];
    const flowers = [C.pink, C.yellow, C.violet, C.white, C.orange];
    spots.forEach(([x, z, r], i) => {
      b.color(i % 2 ? C.leaf : C.leafDark);
      b.cyl(x, 0.45, z, r, 0.05, 0.45, Math.min(seg, 6));
      b.color(flowers[i]);
      b.box(x + 0.08, 0.86, z - 0.05, 0.12, 0.12, 0.12, 0.6);
      b.box(x - 0.12, 0.74, z + 0.1, 0.1, 0.1, 0.1, 0.2);
    });
  },
  flower_clump(b) {
    b.color(C.leafDark);
    b.cyl(0, 0, 0, 0.55, 0.08, 0.42, 5);
    b.color(C.leaf);
    b.cyl(0.45, 0, 0.3, 0.36, 0.05, 0.3, 4);
    b.cyl(-0.4, 0, -0.25, 0.3, 0.05, 0.34, 4);
    const flowers = [C.pink, C.yellow, C.violet, C.white];
    const at: [number, number, number][] = [[0.1, 0.4, -0.1], [0.5, 0.3, 0.3], [-0.42, 0.33, -0.2], [-0.1, 0.34, 0.3]];
    at.forEach(([x, y, z], i) => { b.color(flowers[i]); b.box(x, y, z, 0.13, 0.13, 0.13, i * 0.7); });
  },
};

/** Build the shared geometry of a prop type. `detail` 0 = phone (fewer cylinder sides), 1 = laptop / desktop. */
export function buildPropGeometry(type: PropType, detail: 0 | 1 = 1): THREE.BufferGeometry {
  const b = new GeomBuilder();
  MODELS[type](b, detail ? 8 : 5);
  const g = b.build();
  g.name = `poi-${type}`;
  return g;
}

/** Water of the generic small fountain (rendered with the water material; `glow` = wave weight). */
export function buildFountainWaterGeometry(detail: 0 | 1 = 1): THREE.BufferGeometry {
  const b = new GeomBuilder();
  const s = detail ? 10 : 6;
  b.rgb(0.25, 0.55, 0.72);
  b.disc(0, 0.4, 0, 1.36, s);
  b.disc(0, 1.27, 0, 0.7, s);
  b.rgb(0.8, 0.92, 1);
  b.cyl(0, 1.27, 0, 0.07, 0.02, 0.75, 5, false, 0, 1);
  // thin sheets falling from the upper bowl
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.4, c = Math.cos(a), sn = Math.sin(a);
    b.setGlow(0.15);
    b.beam(c * 0.72, 1.27, sn * 0.72, c * 0.85, 0.42, sn * 0.85, 0.16, 0.02);
  }
  b.setGlow(0);
  const g = b.build();
  g.name = 'poi-fountain-water';
  return g;
}

/**
 * Flag cloth: a grid in local x (0 = hoist .. FLAG_SIZE[0] = fly) and y (0 .. -FLAG_SIZE[1], hanging below the
 * origin). `glow` holds x / width so the wind shader can pin the hoist. An original design: navy field, gold band.
 */
export function buildFlagGeometry(detail: 0 | 1 = 1): THREE.BufferGeometry {
  const b = new GeomBuilder();
  const nx = detail ? 10 : 5, ny = 4;
  const [w, h] = FLAG_SIZE;
  for (let j = 0; j < ny; j++) {
    b.color(j === 1 || j === 2 ? C.gold : C.navy);
    for (let i = 0; i < nx; i++) {
      const x0 = (i / nx) * w, x1 = ((i + 1) / nx) * w, y0 = -(j / ny) * h, y1 = -((j + 1) / ny) * h;
      const g0 = i / nx, g1 = (i + 1) / nx;
      if ((j === 1 || j === 2) && i < nx * 0.3) b.color(C.navy); else if (j === 1 || j === 2) b.color(C.gold);
      b.triG([x0, y1, 0], [x1, y1, 0], [x1, y0, 0], g0, g1, g1);
      b.triG([x0, y1, 0], [x1, y0, 0], [x0, y0, 0], g0, g1, g0);
    }
  }
  const g = b.build();
  g.name = 'poi-flag';
  return g;
}
