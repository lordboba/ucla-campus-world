// BOELTER HALL 3420 — interior landmark room: a period (1969) computer lab with an originally
// modelled Interface Message Processor cabinet, a teletype on a metal desk, chalkboard, wall
// clock, lab logbook, wall plaque and a collectible-stamp pedestal.
//
// PUBLIC API
//   buildBoelter3420(opts: Boelter3420Options): Boelter3420Room
//   ROOM_3420 (dimensions), IMP_LIGHT_COUNT, impLightLevel(index, time) (pure)
//
// COORDINATES — LOCAL room space, metres, y up: the DOOR centre is the origin on the floor, the
// room extends north (-z): x in [-3, 3], z in [-8, 0], ceiling at y = 3. The door is a 1.0 m gap in
// the south wall (z = 0); `door.facing` is the yaw (three.js rotation.y, 0 = -z) of someone walking
// IN through the door, `spawn` is one metre inside.
//
// INTEGRATION (after the core is finished; nothing here imports the core):
//   1. const room = buildBoelter3420({ quality, plaqueText: fact.text });      // text from facts.json
//   2. In the interior GameScene for Boelter floor 3: scene.add(room.group); place it with
//      room.group.position / rotation.y so that `room.door.pos` sits on the corridor door of 3420.
//      Transform the collider rings / interactable positions with the same matrix
//      (room.group.updateMatrixWorld(); v.applyMatrix4(room.group.matrixWorld)).
//   3. Colliders -> CollisionGrid: for (const c of room.colliders) grid.add(c.ring, undefined, c.bottom, c.top, ref).
//   4. Interactables -> game.interactions.add({ id: 'b3420:' + it.id, kind: 'landmark', x, z, radius: it.radius,
//      prompt: it.prompt, owner: sceneId, data: it }); on the bus 'interact' event switch on it.kind:
//      'plaque' -> show the fact card, 'imp' / 'teletype' -> flavour card, 'stamp' -> award the collectible
//      and call room.setStampCollected(true).
//   5. Per frame: room.update(dt, time) (panel lights, stamp token, clock). scene exit: room.dispose().
//   6. The room brings its own lights by default (opts.lights = false if the interior scene lights itself);
//      `room.ceiling` can be hidden for cut-away / high orbit cameras.
//
// HISTORICAL TEXT: the default plaque wording is BOELTER_3420_FACT.text, copied verbatim from the facts
// pipeline (data/facts/candidates/south-campus-science.json, id "boelter-3420-first-internet-message",
// sourced from the UCLA Newsroom URL in BOELTER_3420_FACT.sourceUrl). It is a CANDIDATE fact (no
// data/facts/verified/ file existed at review time): once facts.json ships, pass its text as `plaqueText`
// (or call setPlaqueText()); pass '' for a title-only plaque. The teletype sheet shows `sheetText`
// (default 'LO', the two letters that same fact says were sent before the crash).
import * as THREE from 'three';
import type { XZ } from '../../../shared/types.ts';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import { GeoBatch, canvasTexture, countStats, disposeTree, hash01, panelLightLevel, rectRing, redrawTexture, wrapText, type ModelStats } from './_rooms_util.ts';

export interface Boelter3420Options {
  quality: QualityPreset;
  /** Sourced plaque wording (facts pipeline). Omitted: BOELTER_3420_FACT.text. Empty string: title only. */
  plaqueText?: string;
  /** Letters on the teletype sheet. Default 'LO'. */
  sheetText?: string;
  /** Add a hemisphere + point lights to the group (default true). */
  lights?: boolean;
}

export type RoomInteractableKind = 'plaque' | 'imp' | 'teletype' | 'stamp';
export interface RoomInteractable { id: string; pos: [number, number, number]; radius: number; prompt: string; kind: RoomInteractableKind; }
export interface RoomCollider { ring: XZ[]; bottom: number; top: number; tag: 'wall' | 'furniture'; }

export interface Boelter3420Room {
  group: THREE.Group;
  colliders: RoomCollider[];
  /** Inner clear volume of the room (local coordinates). */
  bounds: { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number };
  spawn: [number, number, number];
  door: { pos: [number, number, number]; facing: number; width: number; height: number };
  interactables: RoomInteractable[];
  /** Ceiling slab + fixtures (hide for cut-away cameras). */
  ceiling: THREE.Object3D;
  stats: ModelStats;
  setPlaqueText(text: string): void;
  setStampCollected(collected: boolean): void;
  update(dt: number, time: number): void;
  dispose(): void;
}

/** Sourced wording for the plaque (verbatim `text` of the facts-pipeline candidate with this id). */
export const BOELTER_3420_FACT = {
  id: 'boelter-3420-first-internet-message',
  title: 'The Internet\'s first word: "LO"',
  text: 'On the evening of Oct. 29, 1969, Leonard Kleinrock\'s team in room 3420 tried to send "LOGIN" over the Arpanet to Stanford Research Institute. The system crashed, but not before the first two letters, "LO," had been sent.',
  sourceUrl: 'https://newsroom.ucla.edu/stories/ucla-internet-50-celebration',
} as const;

export const ROOM_3420 = { width: 6, depth: 8, height: 3, wall: 0.15, doorWidth: 1.0, doorHeight: 2.1 } as const;
const IMP = { x: -1.35, z: -7.5, w: 0.95, d: 0.7, h: 1.85 } as const;
const LIGHT_ROWS = 4, LIGHT_COLS = 16, STATUS_LIGHTS = 6;
export const IMP_LIGHT_COUNT = LIGHT_ROWS * LIGHT_COLS + STATUS_LIGHTS;
/** Brightness (0.06..1) of IMP panel light `index` at `time` seconds. Pure. */
export function impLightLevel(index: number, time: number): number { return panelLightLevel(index, time); }

const C = {
  tileA: '#b9ab8a', tileB: '#8f9478', wallUpper: '#d9d6bf', veneerA: '#8a5a33', veneerB: '#7b4e2b', veneerC: '#96663b',
  rail: '#5d3a1e', base: '#3a2a1c', ceiling: '#e6e3d6', steel: '#8b9197', steelDark: '#5c6268', panel: '#23262b',
  alu: '#c3c7c9', deskTop: '#6f7d74', desk: '#7d8a80', ttBody: '#b7b3a0', ttCover: '#c8c4b0', key: '#2e3330',
  paper: '#f1ecd9', cable: '#22201e', slate: '#27382f', frame: '#6b4526', bronze: '#7a5a2c', door: '#7a4c27',
  chairVinyl: '#3f6a55', chrome: '#a9adb0', gold: '#ffd100',
};

// atlas regions [x, y, w, h] in a 1024 x 1024 canvas
const ATLAS = 1024;
const R_BOARD: Region = [0, 0, 1024, 456];
const R_PLAQUE: Region = [0, 460, 512, 366];
const R_SHEET: Region = [512, 460, 256, 256];
const R_CLOCK: Region = [768, 460, 256, 256];
const R_DOORNO: Region = [512, 720, 256, 96];
const R_NAME: Region = [0, 830, 512, 48];
const R_BOOK: Region = [0, 882, 400, 142];
type Region = [number, number, number, number];
type Ctx = CanvasRenderingContext2D;

function drawBoard(g: Ctx, [x, y, w, h]: Region): void {
  g.fillStyle = '#243a30'; g.fillRect(x, y, w, h);
  for (let i = 0; i < 70; i++) { // chalk dust smears
    g.fillStyle = `rgba(230,236,225,${0.015 + hash01(i, 5) * 0.03})`;
    g.fillRect(x + hash01(i, 1) * w, y + hash01(i, 2) * h, 60 + hash01(i, 3) * 220, 6 + hash01(i, 4) * 26);
  }
  g.strokeStyle = 'rgba(244,246,236,0.92)'; g.fillStyle = 'rgba(244,246,236,0.92)';
  g.lineWidth = 5; g.lineCap = 'round'; g.lineJoin = 'round';
  const cy = y + h * 0.42, ax = x + w * 0.24, bx = x + w * 0.74;
  const node = (cx: number, label: string): void => {
    g.beginPath(); g.ellipse(cx, cy - 78, 74, 50, 0, 0.1, Math.PI * 2 + 0.25); g.stroke(); // host bubble (hand-drawn overlap)
    g.strokeRect(cx - 40, cy + 16, 80, 56);                                                // its message processor
    g.beginPath(); g.moveTo(cx, cy - 28); g.lineTo(cx, cy + 16); g.stroke();
    g.font = 'bold 44px "Comic Sans MS", "Segoe Print", cursive, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(label, cx, cy - 76);
    g.font = '26px "Comic Sans MS", cursive, sans-serif'; g.fillText('IMP', cx, cy + 45);
  };
  node(ax, 'UCLA'); node(bx, 'SRI');
  g.beginPath(); g.moveTo(ax + 40, cy + 44);
  for (let i = 1; i <= 10; i++) g.lineTo(ax + 40 + ((bx - ax - 80) * i) / 10, cy + 44 + Math.sin(i * 1.7) * 2.5);
  g.stroke();
  g.font = 'bold 52px "Comic Sans MS", "Segoe Print", cursive, sans-serif'; g.textAlign = 'center';
  g.fillText('UCLA — SRI', x + w * 0.5, y + h * 0.82);
  g.lineWidth = 3; g.beginPath(); g.moveTo(x + w * 0.33, y + h * 0.91); g.lineTo(x + w * 0.67, y + h * 0.905); g.stroke();
}

function drawPlaque(g: Ctx, [x, y, w, h]: Region, text: string | undefined): void {
  const grad = g.createLinearGradient(x, y, x + w, y + h);
  grad.addColorStop(0, '#8d6a34'); grad.addColorStop(0.5, '#6f5226'); grad.addColorStop(1, '#84622f');
  g.fillStyle = grad; g.fillRect(x, y, w, h);
  g.strokeStyle = '#d9b673'; g.lineWidth = 5; g.strokeRect(x + 12, y + 12, w - 24, h - 24);
  g.fillStyle = '#f0d9a0'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = 'bold 38px Georgia, "Times New Roman", serif';
  g.fillText('BOELTER HALL 3420', x + w / 2, y + 58);
  g.fillRect(x + w * 0.25, y + 88, w * 0.5, 3);
  if (text && text.trim()) {
    let size = 30;
    let lines: string[] = [];
    for (; size >= 13; size -= 1) {
      g.font = `${size}px Georgia, "Times New Roman", serif`;
      lines = wrapText(g, text.trim(), w - 64);
      if (lines.length * size * 1.25 <= h - 130) break;
    }
    const lh = size * 1.25;
    const y0 = y + 104 + (h - 130 - lines.length * lh) / 2 + lh / 2;
    lines.forEach((ln, i) => g.fillText(ln, x + w / 2, y0 + i * lh));
  } else {
    g.globalAlpha = 0.35;
    for (let i = 0; i < 4; i++) g.fillRect(x + 70, y + 140 + i * 44, w - 140, 2);
    g.globalAlpha = 1;
  }
}

function drawSheet(g: Ctx, [x, y, w, h]: Region, text: string): void {
  g.fillStyle = '#f4efdc'; g.fillRect(x, y, w, h);
  g.fillStyle = 'rgba(120,110,80,0.25)';
  for (let i = 0; i < 9; i++) { g.beginPath(); g.arc(x + 12, y + 16 + i * 28, 4, 0, Math.PI * 2); g.fill(); g.beginPath(); g.arc(x + w - 12, y + 16 + i * 28, 4, 0, Math.PI * 2); g.fill(); }
  g.fillStyle = '#1d1b18'; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  g.font = 'bold 92px "Courier New", Courier, monospace';
  g.fillText(text, x + 44, y + h * 0.62);
  g.fillRect(x + 44 + g.measureText(text).width + 8, y + h * 0.62 - 6, 34, 6); // print head rest mark
}

function drawClock(g: Ctx, [x, y, w, h]: Region): void {
  const cx = x + w / 2, cy = y + h / 2, r = w / 2 - 4;
  g.fillStyle = '#2b2b2b'; g.fillRect(x, y, w, h);
  g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fillStyle = '#f3f0e4'; g.fill();
  g.strokeStyle = '#1c1c1c';
  for (let i = 0; i < 60; i++) {
    const a = (i / 60) * Math.PI * 2, major = i % 5 === 0;
    g.lineWidth = major ? 6 : 2;
    g.beginPath(); g.moveTo(cx + Math.sin(a) * r * (major ? 0.8 : 0.88), cy - Math.cos(a) * r * (major ? 0.8 : 0.88));
    g.lineTo(cx + Math.sin(a) * r * 0.94, cy - Math.cos(a) * r * 0.94); g.stroke();
  }
}

function drawDoorNo(g: Ctx, [x, y, w, h]: Region): void {
  g.fillStyle = '#1f1f1f'; g.fillRect(x, y, w, h);
  g.fillStyle = '#efe9d2'; g.font = 'bold 70px Arial, Helvetica, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('3420', x + w / 2, y + h / 2 + 4);
}

function drawName(g: Ctx, [x, y, w, h]: Region): void {
  g.fillStyle = '#c9cdcf'; g.fillRect(x, y, w, h);
  g.fillStyle = '#1d2024'; g.font = 'bold 27px Arial, Helvetica, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('INTERFACE  MESSAGE  PROCESSOR', x + w / 2, y + h / 2 + 1);
}

function drawBook(g: Ctx, [x, y, w, h]: Region): void {
  g.fillStyle = '#f2ecd6'; g.fillRect(x, y, w, h);
  g.fillStyle = 'rgba(60,50,30,0.35)'; g.fillRect(x + w / 2 - 2, y, 4, h);
  g.strokeStyle = 'rgba(70,90,150,0.35)'; g.lineWidth = 1;
  for (let i = 1; i < 9; i++) { g.beginPath(); g.moveTo(x + 8, y + i * 15); g.lineTo(x + w - 8, y + i * 15); g.stroke(); }
  g.strokeStyle = 'rgba(25,30,60,0.8)'; g.lineWidth = 1.6;
  for (let i = 1; i < 8; i++) { // illegible pen squiggles (no readable text on purpose)
    for (const half of [0, 1]) {
      const x0 = x + 14 + half * (w / 2), len = (w / 2 - 30) * (0.45 + hash01(i, half + 3) * 0.55);
      g.beginPath(); g.moveTo(x0, y + i * 15 - 4);
      for (let s = 4; s < len; s += 4) g.lineTo(x0 + s, y + i * 15 - 4 + Math.sin(s * 1.3 + i) * 2.5 * hash01(s, i));
      g.stroke();
    }
  }
}

/** Textured (atlas) quads with flat-colour fallback when there is no canvas. */
class DecalBatch {
  pos: number[] = []; nor: number[] = []; uv: number[] = []; col: number[] = [];
  private c = new THREE.Color();
  /** Quad centred at `o`, spanned by `right` * w and `up` * h; faces right x up. */
  add(o: number[], right: number[], up: number[], w: number, h: number, region: Region, fallback: string, textured: boolean): void {
    const n = [right[1]! * up[2]! - right[2]! * up[1]!, right[2]! * up[0]! - right[0]! * up[2]!, right[0]! * up[1]! - right[1]! * up[0]!];
    const corner = (sx: number, sy: number): number[] => [0, 1, 2].map((k) => o[k]! + right[k]! * sx * w / 2 + up[k]! * sy * h / 2);
    const [rx, ry, rw, rh] = region;
    const u0 = (rx + 1) / ATLAS, u1 = (rx + rw - 1) / ATLAS, v0 = 1 - (ry + rh - 1) / ATLAS, v1 = 1 - (ry + 1) / ATLAS;
    const verts: [number[], number, number][] = [
      [corner(-1, -1), u0, v0], [corner(1, -1), u1, v0], [corner(1, 1), u1, v1],
      [corner(-1, -1), u0, v0], [corner(1, 1), u1, v1], [corner(-1, 1), u0, v1],
    ];
    this.c.set(textured ? '#ffffff' : fallback);
    for (const [p, u, v] of verts) {
      this.pos.push(p[0]!, p[1]!, p[2]!); this.nor.push(n[0]!, n[1]!, n[2]!); this.uv.push(u, v);
      this.col.push(this.c.r, this.c.g, this.c.b);
    }
  }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    return g;
  }
}

export function buildBoelter3420(opts: Boelter3420Options): Boelter3420Room {
  const q = opts.quality;
  const phone = q === 'phone', desktop = q === 'desktop';
  const { width: W, depth: D, height: H, wall: T, doorWidth: DW, doorHeight: DH } = ROOM_3420;
  const hw = W / 2;
  let plaqueText: string = opts.plaqueText ?? BOELTER_3420_FACT.text;
  const sheetText = String(opts.sheetText ?? 'LO').slice(0, 6);

  const group = new THREE.Group(); group.name = 'boelter-3420';
  const b = new GeoBatch();        // everything opaque + vertex coloured
  const cb = new GeoBatch();       // ceiling (separate so it can be hidden)
  const glow = new GeoBatch();     // unlit emissive bits (fluorescent diffusers)
  const colliders: RoomCollider[] = [];
  const solid = (minX: number, minZ: number, maxX: number, maxZ: number, top: number, tag: RoomCollider['tag'] = 'furniture', bottom = 0): void => {
    colliders.push({ ring: rectRing(minX, minZ, maxX, maxZ), bottom, top, tag });
  };

  // ---------------- floor: linoleum tiles
  const tile = phone ? 0.6 : 0.3;
  const nx = Math.round(W / tile), nz = Math.round(D / tile);
  const tcol = new THREE.Color();
  for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
    const x0 = -hw + i * tile, z0 = -D + j * tile;
    tcol.set((i + j) % 2 === 0 ? C.tileA : C.tileB).multiplyScalar(0.9 + hash01(i, j) * 0.16);
    b.quad([x0, 0, z0], [x0 + tile, 0, z0], [x0 + tile, 0, z0 + tile], [x0, 0, z0 + tile], 0, 1, 0, tcol);
  }

  // ---------------- walls (boxes just outside the clear volume) + colliders
  b.box(-hw - T / 2, H / 2, -D / 2, T, H, D + 2 * T, C.wallUpper);
  b.box(hw + T / 2, H / 2, -D / 2, T, H, D + 2 * T, C.wallUpper);
  b.box(0, H / 2, -D - T / 2, W, H, T, C.wallUpper);
  const sideW = (W - DW) / 2;
  b.box(-hw + sideW / 2, H / 2, T / 2, sideW, H, T, C.wallUpper);
  b.box(hw - sideW / 2, H / 2, T / 2, sideW, H, T, C.wallUpper);
  b.box(0, (H + DH) / 2, T / 2, DW, H - DH, T, C.wallUpper);
  solid(-hw - T, -D - T, -hw, T, H, 'wall');
  solid(hw, -D - T, hw + T, T, H, 'wall');
  solid(-hw, -D - T, hw, -D, H, 'wall');
  solid(-hw, 0, -DW / 2, T, H, 'wall');
  solid(DW / 2, 0, hw, T, H, 'wall');
  solid(-DW / 2, 0, DW / 2, T, H, 'wall', DH);

  // door frame + open leaf folded back against the south wall
  b.box(-DW / 2 - 0.02, DH / 2, T / 2, 0.06, DH, T + 0.04, C.rail);          // jambs stand 1 cm proud of the opening
  b.box(DW / 2 + 0.02, DH / 2, T / 2, 0.06, DH, T + 0.04, C.rail);
  b.box(0, DH + 0.02, T / 2, DW + 0.1, 0.06, T + 0.04, C.rail);
  b.box(-DW / 2 - 0.5, 1.02, -0.06, 0.92, 2.04, 0.045, C.door);
  b.box(-DW / 2 - 0.5, 1.5, -0.085, 0.4, 0.5, 0.01, '#cfd6cf');          // frosted pane
  b.box(-DW / 2 - 0.12, 1.0, -0.1, 0.035, 0.035, 0.07, C.chrome);        // knob

  // wood-veneer wainscot, chair rail, baseboard
  const wain = 1.15, pw = phone ? 1.0 : 0.5;
  const panelRun = (x0: number, z0: number, x1: number, z1: number, seed: number): void => {
    const len = Math.hypot(x1 - x0, z1 - z0);
    const n = Math.max(1, Math.round(len / pw));
    const ux = (x1 - x0) / len, uz = (z1 - z0) / len;
    // inward normal: rotate direction by +90deg in xz so that runs are given clockwise seen from above
    const inx = -uz, inz = ux;
    const rot = Math.atan2(-uz, ux);
    const seg = len / n;
    for (let i = 0; i < n; i++) {
      const cx = x0 + ux * seg * (i + 0.5) + inx * 0.012, cz = z0 + uz * seg * (i + 0.5) + inz * 0.012;
      const h = hash01(i, seed);
      b.box(cx, 0.1 + (wain - 0.1) / 2, cz, seg - 0.012, wain - 0.1, 0.024, h < 0.34 ? C.veneerA : h < 0.67 ? C.veneerB : C.veneerC, rot);
    }
    const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2;
    b.box(mx + inx * 0.02, wain + 0.025, mz + inz * 0.02, len, 0.05, 0.04, C.rail, rot);
    b.box(mx + inx * 0.012, 0.05, mz + inz * 0.012, len, 0.1, 0.03, C.base, rot);
  };
  panelRun(-hw, 0, -hw, -D, 1);            // west wall (heading north)  -> inward +x
  panelRun(-hw, -D, hw, -D, 2);            // north wall (heading east)  -> inward +z
  panelRun(hw, -D, hw, 0, 3);              // east wall (heading south)  -> inward -x
  panelRun(hw, 0, DW / 2 + 0.06, 0, 4);    // south wall right of door   -> inward -z
  panelRun(-DW / 2 - 0.06, 0, -hw, 0, 5);  // south wall left of door

  // ---------------- ceiling + fluorescent fixtures
  cb.box(0, H + 0.05, -D / 2, W + 2 * T, 0.1, D + 2 * T, C.ceiling);
  const fixtures: [number, number][] = [[0, -2.2], [0, -5.6]];
  for (const [fx, fz] of fixtures) {
    cb.box(fx, H - 0.035, fz, 0.42, 0.07, 1.34, '#d8d8d2');
    glow.box(fx, H - 0.078, fz, 0.34, 0.02, 1.26, '#fffbe8');
    if (!phone) for (const k of [-0.42, 0, 0.42]) cb.box(fx, H - 0.085, fz + k, 0.36, 0.012, 0.012, '#bdbdb5');
  }

  // ---------------- Interface Message Processor cabinet (original design)
  const zf = IMP.z + IMP.d / 2;                 // front face
  const ix = IMP.x;
  b.box(ix, 0.05, IMP.z, IMP.w - 0.06, 0.1, IMP.d - 0.06, C.steelDark);            // plinth
  b.box(ix, 0.1 + (IMP.h - 0.1) / 2, IMP.z, IMP.w, IMP.h - 0.1, IMP.d, C.steel);   // carcass
  b.box(ix, IMP.h + 0.012, IMP.z, IMP.w + 0.02, 0.024, IMP.d + 0.02, C.steelDark); // top cap
  for (const sx of [-1, 1]) {                                                      // corner posts
    b.box(ix + sx * (IMP.w / 2 - 0.02), IMP.h / 2 + 0.05, zf + 0.008, 0.04, IMP.h - 0.1, 0.016, C.steelDark);
  }
  // control panel
  b.box(ix, 1.42, zf + 0.008, 0.82, 0.62, 0.016, C.panel);
  b.box(ix, 1.745, zf + 0.012, 0.86, 0.03, 0.024, C.alu);
  b.box(ix, 1.095, zf + 0.012, 0.86, 0.03, 0.024, C.alu);
  const colX = (c: number): number => ix - 0.33 + (0.66 * c) / (LIGHT_COLS - 1);
  const rowY = (r: number): number => 1.655 - r * 0.07;
  for (let r = 0; r < LIGHT_ROWS; r++) b.box(ix, rowY(r) - 0.027, zf + 0.0165, 0.7, 0.005, 0.002, '#7d8389');
  // toggle switches (two rows), alternately up / down
  const swRows = phone ? 1 : 2, swCols = phone ? 8 : LIGHT_COLS;
  for (let r = 0; r < swRows; r++) for (let c = 0; c < swCols; c++) {
    const x = ix - 0.33 + (0.66 * c) / (swCols - 1), y = 1.33 - r * 0.085;
    const up = hash01(c, r + 70) > 0.5;
    b.box(x, y, zf + 0.018, 0.02, 0.02, 0.006, C.alu);
    b.box(x, y + (up ? 0.012 : -0.012), zf + 0.03, 0.009, 0.03, 0.012, '#e8e4d6', 0, up ? -0.5 : 0.5);
  }
  for (let i = 0; i < 4; i++) b.box(ix - 0.33 + i * 0.06, 1.165, zf + 0.022, 0.036, 0.036, 0.014, i === 0 ? '#b3372c' : '#d9d5c6'); // push buttons
  b.addGeometry(new THREE.CylinderGeometry(0.024, 0.024, 0.02, 10), '#1a1a1a',
    new THREE.Matrix4().makeTranslation(ix + 0.27, 1.165, zf + 0.026).multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2)));   // rotary knob
  b.box(ix + 0.27, 1.165, zf + 0.03, 0.008, 0.04, 0.012, C.alu);
  // lower door: vent slats + handle + hinges
  b.box(ix, 0.58, zf + 0.006, 0.84, 0.9, 0.012, '#80868c');
  const slats = phone ? 4 : 9;
  for (let i = 0; i < slats; i++) b.box(ix, 0.24 + i * (0.36 / slats) * 1.0, zf + 0.014, 0.66, 0.014, 0.006, C.steelDark);
  b.box(ix + 0.34, 0.82, zf + 0.03, 0.022, 0.16, 0.03, C.alu);
  for (const hy of [0.25, 0.92]) b.box(ix - 0.41, hy, zf + 0.016, 0.02, 0.08, 0.012, C.steelDark);
  // side louvres
  if (!phone) for (const sx of [-1, 1]) for (let i = 0; i < 6; i++) b.box(ix + sx * (IMP.w / 2 + 0.004), 1.2 + i * 0.07, IMP.z, 0.008, 0.02, IMP.d * 0.6, C.steelDark);
  // lifting eyes on top
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const ex = ix + sx * (IMP.w / 2 - 0.1), ez = IMP.z + sz * (IMP.d / 2 - 0.1);
    b.cyl(ex, IMP.h + 0.035, ez, 0.022, 0.028, 0.03, 8, C.steelDark);
    b.addGeometry(new THREE.TorusGeometry(0.04, 0.011, phone ? 4 : 6, phone ? 8 : 14), C.alu,
      new THREE.Matrix4().makeTranslation(ex, IMP.h + 0.085, ez).multiply(new THREE.Matrix4().makeRotationY(sx * sz * 0.6)));
  }
  solid(ix - IMP.w / 2, IMP.z - IMP.d / 2, ix + IMP.w / 2, zf + 0.03, IMP.h + 0.1);

  // cable bundle: IMP top -> ceiling tray along the north and east walls -> down behind the teletype
  const TT = { x: 2.52, z: -4.5 };
  const cables = phone ? 1 : desktop ? 4 : 3;
  for (let i = 0; i < cables; i++) {
    const o = (i - (cables - 1) / 2) * 0.04;
    const pts = [
      new THREE.Vector3(ix + o, IMP.h, IMP.z - 0.2), new THREE.Vector3(ix + o, 2.35, IMP.z - 0.36),
      new THREE.Vector3(ix + 0.25 + o, 2.72 + o * 0.5, -D + 0.09), new THREE.Vector3(1.4, 2.72 + o * 0.5, -D + 0.09 + Math.abs(o)),
      new THREE.Vector3(hw - 0.12, 2.72 + o * 0.5, -D + 0.14), new THREE.Vector3(hw - 0.09 - Math.abs(o) * 0.5, 2.7 + o * 0.5, -6.4),
      new THREE.Vector3(hw - 0.09, 2.6 + o * 0.5, TT.z - 0.3 + o), new THREE.Vector3(hw - 0.08, 1.5, TT.z - 0.24 + o), new THREE.Vector3(hw - 0.1, 0.86, TT.z - 0.2 + o),
    ];
    const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.25);
    b.addGeometry(new THREE.TubeGeometry(curve, phone ? 22 : 44, 0.017, phone ? 4 : 6, false), i % 2 ? '#2b2826' : C.cable);
  }
  for (const [bx, bz, rot] of [[0.3, -D + 0.09, 0], [1.9, -D + 0.09, 0], [hw - 0.09, -6.6, Math.PI / 2], [hw - 0.09, -5.4, Math.PI / 2]] as const) {
    b.box(bx, 2.72, bz, 0.05, 0.14, 0.12, C.steelDark, rot);                         // cable clamps
  }

  // ---------------- metal desk + teletype (east wall, operator faces east)
  const DESK = { x: 2.58, z: -4.6, lx: 0.78, lz: 1.6, top: 0.74 };
  b.box(DESK.x, DESK.top - 0.02, DESK.z, DESK.lx, 0.04, DESK.lz, C.deskTop);
  b.box(DESK.x, DESK.top - 0.045, DESK.z, DESK.lx - 0.04, 0.012, DESK.lz - 0.04, C.chrome);
  b.box(DESK.x, 0.36, DESK.z - DESK.lz / 2 + 0.22, DESK.lx - 0.06, 0.66, 0.42, C.desk);  // drawer pedestal (north end)
  for (let i = 0; i < 3; i++) {
    b.box(DESK.x - DESK.lx / 2 + 0.028, 0.14 + i * 0.21, DESK.z - DESK.lz / 2 + 0.22, 0.012, 0.19, 0.38, C.deskTop);
    b.box(DESK.x - DESK.lx / 2 + 0.018, 0.14 + i * 0.21, DESK.z - DESK.lz / 2 + 0.22, 0.014, 0.02, 0.12, C.chrome);
  }
  for (const sx of [-1, 1]) b.box(DESK.x + sx * (DESK.lx / 2 - 0.05), 0.35, DESK.z + DESK.lz / 2 - 0.05, 0.04, 0.7, 0.04, C.desk);
  b.box(DESK.x + DESK.lx / 2 - 0.02, 0.4, DESK.z + 0.2, 0.02, 0.5, DESK.lz - 0.5, C.desk);  // modesty panel
  solid(DESK.x - DESK.lx / 2, DESK.z - DESK.lz / 2, hw, DESK.z + DESK.lz / 2, DESK.top + 0.45);

  // teletype, modelled facing +z then turned to face west (-x)
  const tt = new THREE.Matrix4().makeTranslation(TT.x, DESK.top, TT.z).multiply(new THREE.Matrix4().makeRotationY(-Math.PI / 2));
  b.push(tt);
  b.box(0, 0.05, 0, 0.52, 0.1, 0.5, C.ttBody);
  b.box(0, 0.115, 0.165, 0.46, 0.035, 0.2, '#9c9887', 0, 0.24);                     // keyboard deck
  const kRows = phone ? 2 : 4, kCols = phone ? 6 : 10;
  for (let r = 0; r < kRows; r++) for (let c = 0; c < kCols; c++) {
    const kz = 0.235 - r * (0.15 / kRows) * 1.0, kx = -0.19 + (0.38 * c) / (kCols - 1) + (r % 2) * 0.012;
    const ky = 0.142 + (0.165 - kz) * Math.tan(0.24);
    const special = hash01(r, c + 300) > 0.9;
    if (phone) b.box(kx, ky, kz, 0.034, 0.016, 0.03, C.key); else b.cyl(kx, ky, kz, 0.0105, 0.0125, 0.016, 8, special ? '#b3372c' : C.key);
  }
  b.box(0, 0.127, 0.275, 0.2, 0.014, 0.022, C.key, 0, 0.24);                        // space bar
  b.box(0, 0.2, -0.085, 0.52, 0.2, 0.3, C.ttCover);                                 // typing unit cover
  b.box(0, 0.301, -0.05, 0.3, 0.004, 0.07, '#1c1c1c');                              // paper slot
  b.box(0.205, 0.24, 0.07, 0.07, 0.05, 0.012, '#1c1c1c');                           // dial plate
  b.addGeometry(new THREE.CylinderGeometry(0.024, 0.024, 0.3, 10), '#3a3a3a',
    new THREE.Matrix4().makeTranslation(0, 0.305, -0.05).multiply(new THREE.Matrix4().makeRotationZ(Math.PI / 2)));  // platen
  b.addGeometry(new THREE.CylinderGeometry(0.065, 0.065, 0.22, 14), C.paper,
    new THREE.Matrix4().makeTranslation(0, 0.25, -0.31).multiply(new THREE.Matrix4().makeRotationZ(Math.PI / 2)));   // paper roll
  for (const sx of [-1, 1]) b.box(sx * 0.125, 0.2, -0.3, 0.012, 0.16, 0.05, C.steelDark);
  b.box(0, 0.315, -0.2, 0.218, 0.004, 0.2, C.paper, 0, 0.3);                        // paper feeding from the roll
  b.box(-0.315, 0.07, 0.06, 0.1, 0.14, 0.26, '#a5a190');                            // tape punch / reader
  b.box(-0.315, 0.145, 0.1, 0.03, 0.004, 0.2, '#e0c56a');
  b.pop();
  // desk clutter
  b.cyl(DESK.x - 0.12, DESK.top + 0.045, DESK.z + 0.6, 0.038, 0.034, 0.09, 10, '#d9d5c6');
  b.box(DESK.x + 0.08, DESK.top + 0.015, DESK.z + 0.5, 0.24, 0.03, 0.3, C.paper, 0.2);
  b.cyl(DESK.x + 0.22, DESK.top + 0.02, DESK.z - 0.66, 0.07, 0.07, 0.04, 14, '#e0c56a');  // punched-tape reel
  b.cyl(DESK.x + 0.22, DESK.top + 0.042, DESK.z - 0.66, 0.02, 0.02, 0.006, 8, '#3a3a3a');
  // desk telephone (generic period handset, original shape)
  const PH = { x: DESK.x - 0.14, z: DESK.z - 0.52 };
  b.box(PH.x, DESK.top + 0.035, PH.z, 0.2, 0.07, 0.24, '#191919', 0.15);
  b.cyl(PH.x - 0.02, DESK.top + 0.074, PH.z + 0.03, 0.05, 0.05, 0.008, 12, '#d9d5c6');
  b.box(PH.x + 0.01, DESK.top + 0.105, PH.z - 0.06, 0.24, 0.035, 0.045, '#191919', 0.15 + Math.PI / 2);
  for (const s of [-1, 1]) b.box(PH.x + 0.01 + s * 0.1 * Math.sin(0.15 + Math.PI / 2), DESK.top + 0.09, PH.z - 0.06 + s * 0.1 * Math.cos(0.15 + Math.PI / 2), 0.06, 0.05, 0.06, '#191919', 0.15);

  // swivel chair
  const CH = { x: 1.72, z: -4.48 };
  b.cyl(CH.x, 0.03, CH.z, 0.24, 0.26, 0.03, phone ? 6 : 12, C.chrome);
  b.cyl(CH.x, 0.24, CH.z, 0.025, 0.025, 0.4, 6, C.chrome);
  b.box(CH.x, 0.47, CH.z, 0.44, 0.07, 0.44, C.chairVinyl);
  b.box(CH.x - 0.22, 0.68, CH.z, 0.03, 0.42, 0.05, C.chrome);
  b.box(CH.x - 0.23, 0.85, CH.z, 0.06, 0.3, 0.4, C.chairVinyl);
  solid(CH.x - 0.24, CH.z - 0.24, CH.x + 0.24, CH.z + 0.24, 1.0);

  // filing cabinet (east wall, north end) + wastebasket
  b.box(2.72, 0.66, -7.15, 0.5, 1.32, 0.62, '#77806f');
  for (let i = 0; i < 4; i++) {
    b.box(2.466, 0.2 + i * 0.32, -7.15, 0.012, 0.29, 0.56, '#838c7a');
    b.box(2.455, 0.26 + i * 0.32, -7.15, 0.014, 0.022, 0.14, C.chrome);
  }
  solid(2.46, -7.47, hw, -6.83, 1.32);
  b.box(2.72, 1.345, -7.15, 0.3, 0.05, 0.4, '#7d1f2a', 0.1);                           // manuals on the cabinet
  b.box(2.73, 1.39, -7.13, 0.28, 0.04, 0.38, '#2f4f6a', -0.08);
  b.box(2.71, 1.43, -7.16, 0.27, 0.04, 0.36, '#c9b27a', 0.2);
  b.cyl(1.55, 0.16, -7.6, 0.15, 0.12, 0.32, phone ? 6 : 12, '#5c6268', 0, true);

  // ---------------- chalkboard (north wall), clock, plaque, logbook
  const BOARD = { x0: -0.55, x1: 2.25, y0: 0.98, y1: 2.2 };
  const bcx = (BOARD.x0 + BOARD.x1) / 2, bcy = (BOARD.y0 + BOARD.y1) / 2, bw = BOARD.x1 - BOARD.x0, bh = BOARD.y1 - BOARD.y0;
  b.box(bcx, bcy, -D + 0.02, bw + 0.12, bh + 0.12, 0.04, C.frame);
  b.box(bcx, BOARD.y0 - 0.07, -D + 0.07, bw + 0.06, 0.025, 0.1, C.frame);            // chalk tray
  b.box(bcx - 0.5, BOARD.y0 - 0.045, -D + 0.08, 0.14, 0.035, 0.05, '#4a4f55');       // eraser
  b.box(bcx + 0.3, BOARD.y0 - 0.05, -D + 0.08, 0.07, 0.012, 0.012, '#f2f2ea');       // chalk
  // wall clock on the west wall (faces +x; a viewer's right is -z)
  const CLOCK = { z: -6.1, y: 2.38, r: 0.19 };
  b.addGeometry(new THREE.CylinderGeometry(CLOCK.r + 0.02, CLOCK.r + 0.02, 0.05, phone ? 12 : 24), '#2b2b2b',
    new THREE.Matrix4().makeTranslation(-hw + 0.025, CLOCK.y, CLOCK.z).multiply(new THREE.Matrix4().makeRotationZ(Math.PI / 2)));
  // hour + minute hands (static, 10:30)
  const hourA = (10.5 / 12) * Math.PI * 2;
  b.box(-hw + 0.058, CLOCK.y + Math.cos(hourA) * 0.045, CLOCK.z - Math.sin(hourA) * 0.045, 0.004, 0.1, 0.016, '#1c1c1c', 0, -hourA);
  b.box(-hw + 0.06, CLOCK.y - 0.065, CLOCK.z, 0.004, 0.15, 0.011, '#1c1c1c');
  // cork board with pinned sheets above the desk (east wall)
  b.box(hw - 0.015, 1.72, -4.6, 0.03, 0.78, 1.5, C.frame);
  b.box(hw - 0.034, 1.72, -4.6, 0.012, 0.7, 1.42, '#b58d5c');
  const pinCols = ['#f1ecd9', '#e9dfa6', '#f1ecd9', '#cfe0e6', '#f1ecd9', '#f0d2c2'];
  for (let i = 0; i < (phone ? 3 : 6); i++) {
    const pz = -5.18 + i * 0.235, py = 1.62 + hash01(i, 90) * 0.22, ph = 0.2 + hash01(i, 91) * 0.12;
    b.box(hw - 0.043, py, pz, 0.006, ph, 0.17, pinCols[i]!, 0, (hash01(i, 92) - 0.5) * 0.16);
    b.box(hw - 0.05, py + ph / 2 - 0.02, pz, 0.01, 0.014, 0.014, '#b3372c');
  }
  // low line-interface cabinet beside the IMP
  const LU = { x: -2.42, z: -7.62 };
  b.box(LU.x, 0.46, LU.z, 0.62, 0.92, 0.52, C.steel);
  b.box(LU.x, 0.93, LU.z, 0.64, 0.02, 0.54, C.steelDark);
  b.box(LU.x, 0.68, LU.z + 0.264, 0.52, 0.22, 0.01, C.panel);
  b.box(LU.x, 0.52, LU.z + 0.266, 0.56, 0.02, 0.014, C.alu);
  for (let i = 0; i < (phone ? 3 : 6); i++) b.box(LU.x - 0.2 + i * 0.08, 0.7, LU.z + 0.272, 0.03, 0.05, 0.012, i % 3 === 0 ? '#d9d5c6' : '#6d7378');
  for (let i = 0; i < 4; i++) b.box(LU.x, 0.14 + i * 0.07, LU.z + 0.264, 0.44, 0.014, 0.008, C.steelDark);
  solid(LU.x - 0.31, LU.z - 0.26, LU.x + 0.31, LU.z + 0.28, 0.95);
  const PLQ = { z: -1.6, y: 1.62, w: 0.74, h: 0.53 };
  b.box(-hw + 0.012, PLQ.y, PLQ.z, 0.024, PLQ.h + 0.06, PLQ.w + 0.06, '#4b3518');
  const LB = { x: -2.58, z: -3.8 };
  b.box(LB.x, 0.5, LB.z, 0.08, 1.0, 0.08, C.rail);
  b.box(LB.x, 0.02, LB.z, 0.4, 0.04, 0.4, C.rail);
  b.box(LB.x + 0.02, 1.03, LB.z, 0.44, 0.03, 0.56, C.veneerA, 0, 0, -0.38);
  b.box(LB.x + 0.03, 1.06, LB.z, 0.34, 0.03, 0.5, '#2f3c30', 0, 0, -0.38);            // cloth-bound cover
  b.box(LB.x + 0.19, 0.975, LB.z, 0.03, 0.04, 0.56, C.rail, 0, 0, -0.38);             // lip
  solid(LB.x - 0.24, LB.z - 0.3, LB.x + 0.26, LB.z + 0.3, 1.25);

  // ---------------- collectible-stamp pedestal
  const PED = { x: 2.0, z: -1.5, top: 0.92 };
  b.box(PED.x, 0.04, PED.z, 0.5, 0.08, 0.5, C.rail);
  b.box(PED.x, PED.top / 2, PED.z, 0.38, PED.top - 0.08, 0.38, C.veneerC);
  b.box(PED.x, PED.top, PED.z, 0.48, 0.05, 0.48, C.rail);
  b.box(PED.x, PED.top + 0.03, PED.z, 0.3, 0.012, 0.3, '#7d1f2a');                    // felt pad
  solid(PED.x - 0.25, PED.z - 0.25, PED.x + 0.25, PED.z + 0.25, PED.top + 0.5);

  // ---------------- meshes
  const mainMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const main = new THREE.Mesh(b.build(), mainMat); main.name = 'room';
  const ceiling = new THREE.Group(); ceiling.name = 'ceiling';
  ceiling.add(new THREE.Mesh(cb.build(), mainMat));
  const glowMat = new THREE.MeshBasicMaterial({ vertexColors: true });
  ceiling.add(new THREE.Mesh(glow.build(), glowMat));
  group.add(main, ceiling);

  // decals (single atlas texture; flat colours when no canvas is available)
  const drawAtlas = (g: Ctx): void => {
    g.fillStyle = '#000'; g.fillRect(0, 0, ATLAS, ATLAS);
    drawBoard(g, R_BOARD); drawPlaque(g, R_PLAQUE, plaqueText); drawSheet(g, R_SHEET, sheetText);
    drawClock(g, R_CLOCK); drawDoorNo(g, R_DOORNO); drawName(g, R_NAME); drawBook(g, R_BOOK);
  };
  const atlas = canvasTexture(ATLAS, ATLAS, drawAtlas);
  const textured = !!atlas;
  const d = new DecalBatch();
  d.add([bcx, bcy, -D + 0.042], [1, 0, 0], [0, 1, 0], bw, bh, R_BOARD, C.slate, textured);
  d.add([-hw + 0.026, PLQ.y, PLQ.z], [0, 0, -1], [0, 1, 0], PLQ.w, PLQ.h, R_PLAQUE, C.bronze, textured);
  d.add([-hw + 0.052, CLOCK.y, CLOCK.z], [0, 0, -1], [0, 1, 0], CLOCK.r * 2, CLOCK.r * 2, R_CLOCK, '#f3f0e4', textured);
  d.add([ix, 1.79, zf + 0.004], [1, 0, 0], [0, 1, 0], 0.56, 0.05, R_NAME, C.alu, textured);
  d.add([-DW / 2 - 0.5, 1.84, -0.084], [-1, 0, 0], [0, 1, 0], 0.2, 0.075, R_DOORNO, '#1f1f1f', textured);
  // printed sheet rising from the platen, leaning back; faces the operator (west)
  const lean = 0.3;
  d.add([TT.x + 0.05 + Math.sin(lean) * 0.14, DESK.top + 0.305 + Math.cos(lean) * 0.14, TT.z], [0, 0, 1], [Math.sin(lean), Math.cos(lean), 0], 0.22, 0.28, R_SHEET, C.paper, textured);
  // open logbook on the lectern
  const tilt = -0.38;
  const sn = Math.sin(-tilt), cs = Math.cos(-tilt);   // lectern normal = (sn, cs, 0), uphill = (-cs, sn, 0)
  d.add([LB.x + 0.03 + sn * 0.018, 1.06 + cs * 0.018, LB.z], [0, 0, -1], [-cs, sn, 0], 0.46, 0.3, R_BOOK, C.paper, textured);
  const decalMat = new THREE.MeshLambertMaterial({ map: atlas, vertexColors: true, side: THREE.DoubleSide });
  const decals = new THREE.Mesh(d.build(), decalMat); decals.name = 'decals';
  group.add(decals);

  // IMP indicator lights: instanced emissive quads, colours driven by impLightLevel()
  const lightGeo = new THREE.PlaneGeometry(0.02, 0.02);
  const lightMat = new THREE.MeshBasicMaterial({ color: '#ffffff' });
  const lights = new THREE.InstancedMesh(lightGeo, lightMat, IMP_LIGHT_COUNT);
  lights.name = 'imp-lights';
  const baseCol = new Float32Array(IMP_LIGHT_COUNT * 3);
  const m4 = new THREE.Matrix4(), col = new THREE.Color();
  let li = 0;
  for (let r = 0; r < LIGHT_ROWS; r++) for (let c = 0; c < LIGHT_COLS; c++, li++) {
    m4.makeTranslation(colX(c), rowY(r), zf + 0.0175); lights.setMatrixAt(li, m4);
    col.set(r === 0 ? '#ffb347' : r === 3 ? '#ff6a4d' : '#ffc76b');
    baseCol[li * 3] = col.r; baseCol[li * 3 + 1] = col.g; baseCol[li * 3 + 2] = col.b;
  }
  for (let i = 0; i < STATUS_LIGHTS; i++, li++) {
    m4.makeTranslation(ix - 0.06 + i * 0.05, 1.165, zf + 0.0175).multiply(new THREE.Matrix4().makeScale(1.4, 1.4, 1)); lights.setMatrixAt(li, m4);
    col.set(i < 2 ? '#62ff8a' : i < 4 ? '#ffd36b' : '#ff5b4d');
    baseCol[li * 3] = col.r; baseCol[li * 3 + 1] = col.g; baseCol[li * 3 + 2] = col.b;
  }
  lights.instanceMatrix.needsUpdate = true;
  lights.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(IMP_LIGHT_COUNT * 3), 3);
  lights.frustumCulled = false;
  group.add(lights);
  const applyLights = (time: number): void => {
    const arr = lights.instanceColor!.array as Float32Array;
    for (let i = 0; i < IMP_LIGHT_COUNT; i++) {
      const l = impLightLevel(i, time);
      arr[i * 3] = baseCol[i * 3]! * l; arr[i * 3 + 1] = baseCol[i * 3 + 1]! * l; arr[i * 3 + 2] = baseCol[i * 3 + 2]! * l;
    }
    lights.instanceColor!.needsUpdate = true;
  };
  applyLights(0);

  // clock second hand
  const handGeo = new THREE.BoxGeometry(0.003, 0.17, 0.006); handGeo.translate(0, 0.06, 0);
  const handMat = new THREE.MeshBasicMaterial({ color: '#b3372c' });
  const hand = new THREE.Mesh(handGeo, handMat); hand.position.set(-hw + 0.064, CLOCK.y, CLOCK.z); hand.name = 'second-hand';
  group.add(hand);

  // stamp token hovering over the pedestal
  const tokenGeo = new THREE.CylinderGeometry(0.12, 0.12, 0.03, 8); tokenGeo.rotateX(Math.PI / 2);
  const tokenMat = new THREE.MeshLambertMaterial({ color: C.gold, emissive: C.gold, emissiveIntensity: 0.55 });
  const token = new THREE.Mesh(tokenGeo, tokenMat); token.name = 'stamp-token';
  const tokenY = PED.top + 0.3;
  token.position.set(PED.x, tokenY, PED.z);
  group.add(token);

  if (opts.lights !== false) {
    const hemi = new THREE.HemisphereLight('#fff6e6', '#a39683', 1.25);   // light floor bounce keeps the ceiling from going grey
    group.add(hemi);
    const n = phone ? 1 : 2;
    for (let i = 0; i < n; i++) {
      const p = new THREE.PointLight('#fff2d8', 6, 14, 1.4);
      p.position.set(0, H - 1.0, phone ? -D / 2 : fixtures[i]![1]);     // well below the ceiling: no blown-out hot spot above
      group.add(p);
    }
  }

  const interactables: RoomInteractable[] = [
    { id: 'plaque', kind: 'plaque', pos: [-hw + 0.1, PLQ.y, PLQ.z], radius: 1.8, prompt: 'Read the plaque' },
    { id: 'imp', kind: 'imp', pos: [ix, 1.4, zf], radius: 2.0, prompt: 'Inspect the Interface Message Processor' },
    { id: 'teletype', kind: 'teletype', pos: [TT.x, DESK.top + 0.2, TT.z], radius: 2.0, prompt: 'Look at the teletype printout' },
    { id: 'stamp', kind: 'stamp', pos: [PED.x, PED.top + 0.3, PED.z], radius: 1.6, prompt: 'Collect the Boelter 3420 stamp' },
  ];

  let lightTick = -1;
  let disposed = false;
  return {
    group, colliders, interactables, ceiling,
    bounds: { minX: -hw, maxX: hw, minY: 0, maxY: H, minZ: -D, maxZ: 0 },
    spawn: [0, 0, -1],
    door: { pos: [0, 0, 0], facing: 0, width: DW, height: DH },
    stats: countStats(group),
    setPlaqueText(text: string): void {
      plaqueText = String(text ?? '');
      if (atlas && !disposed) redrawTexture(atlas, drawAtlas);
    },
    setStampCollected(collected: boolean): void { token.visible = !collected; },
    update(_dt: number, time: number): void {
      if (!Number.isFinite(time)) time = 0;          // bad clock: hold the t = 0 pose instead of writing NaN
      const tick = Math.floor(time * 20);
      if (tick !== lightTick) { lightTick = tick; applyLights(tick / 20); }
      hand.rotation.x = -(Math.floor(time) % 60) * (Math.PI / 30);
      if (token.visible) {
        token.rotation.y = time * 1.6;
        token.position.y = tokenY + Math.sin(time * 2.1) * 0.035;
      }
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      disposeTree(group);
      group.removeFromParent();
    },
  };
}
