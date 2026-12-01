// Mesh builder for one dorm floor. Draw calls: shell (floors + walls + trim), ceiling, unlit decals
// (window panes, ceiling lights, door plates from one canvas atlas) and furniture — one InstancedMesh
// per furniture kind present ('laptop' / 'desktop'), or ONE merged mesh on 'phone'.
// Everything shares two materials. Lighting is mostly baked into vertex colours; a hemisphere light,
// one directional light and a few warm point lights add depth.

import * as THREE from 'three';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import type { DormDoor, DormFurnitureKind, DormLayout, DormRoom, DormRoomKind } from './types.ts';
import { DOOR_H, WALL_T } from './types.ts';
import { computeWalls, doorSide, floorColliderBoxes, hashInts, hashString } from './geom.ts';
import type { ColliderBox, WallSeg } from './geom.ts';
import { Geo } from './geo.ts';
import { TINTS, disposeFurniturePrototypes, furniturePrototype } from './protos.ts';
import { floorInteractables } from './interact.ts';
import { venueSpots } from './venues.ts';
import type { DormInteractable } from './interact.ts';

export interface DormFloorBuild {
  group: THREE.Group;
  /** Solid boxes (walls + furniture) in floor-local metres; feed to buildFloorCollider(). */
  colliders: ColliderBox[];
  interactables: DormInteractable[];
  lights: THREE.Light[];
  /** The ceiling mesh (hide it for top-down views). */
  ceiling: THREE.Mesh;
  /** Number of meshes drawn for this floor. */
  drawCalls: number;
  triangles: number;
  dispose(): void;
}

export interface BuildFloorOptions {
  /** Owner key for the interactables (normally the scene id). */
  owner?: string;
}

// ------------------------------------------------------------------ shared materials

let litMat: THREE.MeshLambertMaterial | null = null;
let unlitMat: THREE.MeshBasicMaterial | null = null;

/** Lambert + vertex colours; colour alpha is a mask selecting which vertices take the instance tint. */
function litMaterial(): THREE.MeshLambertMaterial {
  if (litMat) return litMat;
  const m = new THREE.MeshLambertMaterial({ vertexColors: true });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <color_vertex>', [
      '#if defined( USE_COLOR_ALPHA )',
      '  vColor = vec4( color.rgb, 1.0 );',
      '  #ifdef USE_INSTANCING_COLOR',
      '    vColor.rgb *= mix( vec3( 1.0 ), instanceColor.rgb, color.a );',
      '  #endif',
      '#else',
      '  #include <color_vertex>',
      '#endif',
    ].join('\n'));
  };
  m.customProgramCacheKey = () => 'dorm-lit-tintmask';
  litMat = m;
  return m;
}

/** Free shared GPU resources of the dorm module (materials, prototypes). Safe to call any time. */
export function disposeDormAssets(): void {
  litMat?.dispose(); litMat = null;
  unlitMat?.dispose(); unlitMat = null;
  disposeFurniturePrototypes();
}

// ------------------------------------------------------------------ palette

const FLOOR_COL: Record<DormRoomKind, number> = {
  'corridor': 0x6f7f96, 'stairs': 0x8f9499, 'elevator': 0x9a9488, 'lobby': 0xc9b79a, 'mail': 0xb7ad9c, 'lounge': 0x8a6f58,
  'laundry': 0xcfd6d8, 'dining': 0xd3c2a0, 'kitchen-back': 0xbfc5c8, 'study': 0x7f8f7a, 'storage': 0x9c9c98,
  'communal-bath': 0xcfdde2, 'ra': 0xb89c78, 'bedroom': 0xb89c78, 'entry': 0xa88f70, 'bath': 0xd5e1e5, 'living': 0xb08d68, 'kitchen': 0xd8d2c4,
};
const CORRIDOR_CARPETS = [0x5f7190, 0x7a5f66, 0x5d7b6f, 0x77705a, 0x6a6488];
const WALL_COL = 0xf1e9da, WALL_TOP = 0x3a3d44, BASE_COL = 0x6b5a48, FRAME_COL = 0x5a4632, CEIL_COL = 0xf4f1ea;
const DOOR_COLS = [0x8a5a3c, 0x3f5f7a, 0x6d7f4f, 0x7a4a4a];
const WINDOW_ROOMS = new Set<DormRoomKind>(['bedroom', 'ra', 'living', 'lounge', 'study', 'dining', 'kitchen', 'laundry', 'stairs']);
const PLATE_W = 0.52, PLATE_H = 0.13;

function ticks(a: number, b: number, edge: number, cell: number): number[] {
  const len = b - a;
  if (len <= edge * 2 + 0.2) return [a, b];
  const out = [a, a + edge];
  const n = Math.max(1, Math.ceil((len - edge * 2) / cell));
  for (let i = 1; i <= n; i++) out.push(a + edge + ((len - edge * 2) * i) / n);
  out.push(b);
  return out;
}

// ------------------------------------------------------------------ plate atlas

interface Atlas { texture: THREE.Texture | null; uv(index: number): [number, number, number, number]; white: [number, number, number, number]; }

function makeAtlas(labels: string[]): Atlas {
  const cols = 4, cw = 256, ch = 64;
  const rows = Math.max(1, Math.ceil((labels.length + 1) / cols));
  const cell = (i: number): [number, number, number, number] => {
    const cx = i % cols, cy = Math.floor(i / cols);
    const px = 1.5 / (cols * cw), py = 1.5 / (rows * ch);
    return [cx / cols + px, 1 - (cy + 1) / rows + py, (cx + 1) / cols - px, 1 - cy / rows - py];
  };
  const whiteCell = cell(0);
  const mid: [number, number, number, number] = [(whiteCell[0] + whiteCell[2]) / 2, (whiteCell[1] + whiteCell[3]) / 2, (whiteCell[0] + whiteCell[2]) / 2, (whiteCell[1] + whiteCell[3]) / 2];
  if (typeof document === 'undefined') return { texture: null, uv: (i) => cell(i + 1), white: mid };
  const c = document.createElement('canvas');
  c.width = cols * cw; c.height = rows * ch;
  const g = c.getContext('2d')!;
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, cw, ch);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  labels.forEach((text, k) => {
    const i = k + 1, x = (i % cols) * cw, y = Math.floor(i / cols) * ch;
    g.fillStyle = '#1d2f4f'; g.fillRect(x, y, cw, ch);
    g.strokeStyle = '#e2c044'; g.lineWidth = 4; g.strokeRect(x + 5, y + 5, cw - 10, ch - 10);
    let px = 40;
    g.font = `700 ${px}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
    while (px > 16 && g.measureText(text).width > cw - 28) { px -= 2; g.font = `700 ${px}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`; }
    g.fillStyle = '#ffffff';
    g.fillText(text, x + cw / 2, y + ch / 2 + 2, cw - 24);
  });
  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return { texture, uv: (i) => cell(i + 1), white: mid };
}

// ------------------------------------------------------------------ builder

const lightCount: Record<QualityPreset, number> = { phone: 0, laptop: 3, desktop: 5 };
/** Furniture kinds with at least this many items on a floor get their own InstancedMesh. */
const INSTANCE_MIN = 24;

export function buildDormFloor(layout: DormLayout, floorIndex: number, quality: QualityPreset, opts: BuildFloorOptions = {}): DormFloorBuild {
  const floor = layout.floors[floorIndex];
  if (!floor) throw new Error(`buildDormFloor: ${layout.dormId} has no floor ${floorIndex}`);
  const H = layout.ceilingHeight;
  const group = new THREE.Group();
  group.name = `dorm:${layout.dormId}:f${floorIndex}`;
  const lit = litMaterial();
  const shell = new Geo(), ceil = new Geo(), decal = new Geo(true);
  const byId = new Map<string, DormRoom>(floor.rooms.map((r) => [r.id, r]));
  const carpet = CORRIDOR_CARPETS[layout.seed % CORRIDOR_CARPETS.length];
  const cell = quality === 'phone' ? 4 : 1.6;

  // ---- floors + ceilings (AO: vertices on the room outline are darkened)
  for (const room of floor.rooms) {
    const r = room.rect;
    const col = room.kind === 'corridor' ? carpet : FLOOR_COL[room.kind];
    const xs = ticks(r.x0, r.x1, 0.45, cell), zs = ticks(r.z0, r.z1, 0.45, cell);
    const sh = (i: number, j: number): number => (i === 0 || i === xs.length - 1 || j === 0 || j === zs.length - 1 ? 0.62 : 1);
    const tiled = room.kind === 'bath' || room.kind === 'communal-bath' || room.kind === 'laundry' || room.kind === 'kitchen' || room.kind === 'kitchen-back';
    for (let i = 0; i < xs.length - 1; i++) for (let j = 0; j < zs.length - 1; j++) {
      const k = tiled && (i + j) % 2 ? 0.93 : 1;
      shell.quad(xs[i], 0, zs[j + 1], xs[i + 1], 0, zs[j + 1], xs[i + 1], 0, zs[j], xs[i], 0, zs[j], 0, 1, 0, col, 0,
        sh(i, j + 1) * k, sh(i + 1, j + 1) * k, sh(i + 1, j) * k, sh(i, j) * k);
    }
    ceil.quad(r.x0, H, r.z0, r.x1, H, r.z0, r.x1, H, r.z1, r.x0, H, r.z1, 0, -1, 0, CEIL_COL, 0, 1, 1, 1, 1);
    if (room.kind === 'corridor') {
      // carpet runner stripe
      const horiz = r.x1 - r.x0 > r.z1 - r.z0;
      if (horiz) shell.box(r.x0 + 0.3, 0, (r.z0 + r.z1) / 2 - 0.45, r.x1 - 0.3, 0.012, (r.z0 + r.z1) / 2 + 0.45, 0xc9b27c);
    }
  }

  // ---- walls
  const walls = computeWalls(floor);
  const t = WALL_T / 2;
  const wallBox = (w: WallSeg, a: number, b: number, y0: number, y1: number, col: number, grow = 0, top?: number): void => {
    if (w.axis === 'x') shell.box(a, y0, w.c - t - grow, b, y1, w.c + t + grow, col, 0, top);
    else shell.box(w.c - t - grow, y0, a, w.c + t + grow, y1, b, col, 0, top);
  };
  const segLen = quality === 'phone' ? 100 : 2.4;
  for (const w of walls) {
    const n = Math.max(1, Math.ceil((w.b - w.a) / segLen));
    // extend into corners so perpendicular walls meet without gaps
    const a0 = w.a - t, b0 = w.b + t;
    for (let i = 0; i < n; i++) wallBox(w, a0 + ((b0 - a0) * i) / n, a0 + ((b0 - a0) * (i + 1)) / n, 0, H, WALL_COL, 0, WALL_TOP);
    wallBox(w, w.a, w.b, 0, 0.1, BASE_COL, 0.012);
  }

  // ---- doors: lintel, frame, leaf, plates
  const plateLabels: string[] = [];
  const plates: { door: DormDoor; label: string; index: number }[] = [];
  const wallAt = (axis: 'x' | 'z', c: number, a: number, b: number): boolean =>
    walls.some((w) => w.axis === axis && Math.abs(w.c - c) < 1e-3 && w.a <= a + 1e-3 && w.b >= b - 1e-3);
  for (const d of floor.doors) {
    const hw = d.width / 2;
    const along = d.axis === 'x' ? d.x : d.z, c = d.axis === 'x' ? d.z : d.x;
    const seg: WallSeg = { axis: d.axis, c, a: along - hw, b: along + hw, exterior: d.kind === 'exit' };
    const top = d.kind === 'open' ? Math.min(H - 0.25, 2.3) : DOOR_H;
    wallBox(seg, along - hw, along + hw, top, H, WALL_COL);
    // frame
    wallBox(seg, along - hw, along - hw + 0.05, 0, top, FRAME_COL, 0.02);
    wallBox(seg, along + hw - 0.05, along + hw, 0, top, FRAME_COL, 0.02);
    wallBox(seg, along - hw, along + hw, top - 0.05, top, FRAME_COL, 0.02);
    const b = byId.get(d.b);
    if (d.kind === 'door' && b) {
      // leaf standing open at 90° inside room b, hinged on the low-coordinate jamb
      const side = doorSide(b, d);
      const dir = side === 'N' || side === 'W' ? 1 : -1;
      const col = DOOR_COLS[(layout.seed + (b.kind === 'bath' ? 1 : 0)) % DOOR_COLS.length];
      const L = d.width - 0.08, th = 0.045;
      const h0 = along - hw + 0.05;
      const p0 = c + dir * t, p1 = c + dir * (t + L);
      if (d.axis === 'x') shell.box(h0, 0.02, Math.min(p0, p1), h0 + th, DOOR_H - 0.06, Math.max(p0, p1), col);
      else shell.box(Math.min(p0, p1), 0.02, h0, Math.max(p0, p1), DOOR_H - 0.06, h0 + th, col);
      // handle
      const hp = c + dir * (t + L - 0.1);
      if (d.axis === 'x') shell.box(h0 + th, 0.98, hp - 0.05, h0 + th + 0.05, 1.03, hp + 0.05, 0xc9ced3);
      else shell.box(hp - 0.05, 0.98, h0 + th, hp + 0.05, 1.03, h0 + th + 0.05, 0xc9ced3);
    }
    if (d.kind === 'exit' && b) {
      // closed glazed double door + mullions (the pane itself is an unlit decal)
      wallBox(seg, along - 0.03, along + 0.03, 0, top - 0.05, FRAME_COL, -0.02);
      wallBox(seg, along - hw + 0.05, along + hw - 0.05, 0, 0.25, FRAME_COL, -0.03);
      wallBox(seg, along - hw + 0.05, along + hw - 0.05, 0.98, 1.04, 0xc9ced3, -0.02);
    }
    const a = d.a === 'outside' ? null : byId.get(d.a);
    if (b) {
      let label: string | null = null;
      if (d.kind === 'exit') label = 'EXIT';
      else if (a && b.kind !== 'bath' && b.kind !== 'kitchen' && b.kind !== 'corridor' && a.kind !== 'entry' && !(a.kind === 'kitchen' && b.kind === 'bedroom' && b.label === a.label)) label = b.label;
      else if (a && b.kind === 'bath' && a.kind === 'corridor') label = b.label;
      if (label) { plates.push({ door: d, label, index: plateLabels.length }); plateLabels.push(label); }
    }
  }

  // restaurant doors of the ground-floor foyer (venues live in client/src/dining)
  const venueDoors = floorIndex === 0 ? venueSpots(layout).map((v) => ({ v, index: plateLabels.push(v.venue.name) - 1 })) : [];
  const atlas = makeAtlas(plateLabels);
  const WH = atlas.white;

  // plates (only when a canvas is available)
  if (atlas.texture) {
    for (const p of plates) {
      const d = p.door, hw = d.width / 2;
      const along = d.axis === 'x' ? d.x : d.z, c = d.axis === 'x' ? d.z : d.x;
      const b = byId.get(d.b)!;
      // plate faces away from room b (toward the approach side); the exit sign faces inside
      const sideB = doorSide(b, d);
      let face = sideB === 'N' || sideB === 'W' ? -1 : 1;
      if (d.kind === 'exit') face = -face;
      const pw = p.label.length > 5 ? PLATE_W * 1.7 : PLATE_W, ph = p.label.length > 5 ? PLATE_H * 1.7 : PLATE_H;
      let centre = along, y0 = 2.22;
      if (d.kind === 'door' || (d.kind === 'open' && p.label.length <= 5)) {
        for (const off of [hw + 0.12 + pw / 2, -(hw + 0.12 + pw / 2)]) {
          if (wallAt(d.axis, c, along + off - pw / 2, along + off + pw / 2)) { centre = along + off; y0 = 1.5; break; }
        }
      }
      if (y0 > 2 && y0 + ph > H - 0.02) y0 = H - 0.03 - ph;
      const off = c + face * (t + 0.014);
      const uv = atlas.uv(p.index);
      const a0 = centre - pw / 2, a1 = centre + pw / 2;
      if (d.axis === 'x') {
        if (face < 0) decal.quad(a1, y0, off, a0, y0, off, a0, y0 + ph, off, a1, y0 + ph, off, 0, 0, -1, 0xffffff, 1, 1, 1, 1, 1, uv);
        else decal.quad(a0, y0, off, a1, y0, off, a1, y0 + ph, off, a0, y0 + ph, off, 0, 0, 1, 0xffffff, 1, 1, 1, 1, 1, uv);
      } else if (face < 0) decal.quad(off, y0, a0, off, y0, a1, off, y0 + ph, a1, off, y0 + ph, a0, -1, 0, 0, 0xffffff, 1, 1, 1, 1, 1, uv);
      else decal.quad(off, y0, a1, off, y0, a0, off, y0 + ph, a0, off, y0 + ph, a1, 1, 0, 0, 0xffffff, 1, 1, 1, 1, 1, uv);
    }
  }

  for (const { v, index } of venueDoors) {
    // glazed double door set into the foyer wall, a header sign with the venue name
    const face = v.wall === 'N' ? 1 : -1, c = v.z, hw = 1.25, top = 2.4;
    const z0 = c + face * t, z1 = c + face * (t + 0.06);
    shell.box(v.x - hw - 0.08, 0, Math.min(z0, z1), v.x - hw, top, Math.max(z0, z1), FRAME_COL);
    shell.box(v.x + hw, 0, Math.min(z0, z1), v.x + hw + 0.08, top, Math.max(z0, z1), FRAME_COL);
    shell.box(v.x - hw - 0.08, top, Math.min(z0, z1), v.x + hw + 0.08, top + 0.08, Math.max(z0, z1), FRAME_COL);
    shell.box(v.x - hw, 0.02, Math.min(z0, z1) + 0.01, v.x + hw, top, Math.max(z0, z1) - 0.01, 0x7f9fb3);   // glass leaves
    shell.box(v.x - 0.03, 0, Math.min(z0, z1), v.x + 0.03, top, Math.max(z0, z1), FRAME_COL);
    for (const sx of [-1, 1]) shell.box(v.x + sx * 0.25 - 0.02, 0.95, Math.min(z1, z1 + face * 0.05), v.x + sx * 0.25 + 0.02, 1.25, Math.max(z1, z1 + face * 0.05), 0xc9ced3);
    if (atlas.texture) {
      const off = c + face * (t + 0.075), pw = 2.2, ph = 0.42, y0 = top + 0.14;
      const uv = atlas.uv(index);
      if (face < 0) decal.quad(v.x + pw / 2, y0, off, v.x - pw / 2, y0, off, v.x - pw / 2, y0 + ph, off, v.x + pw / 2, y0 + ph, off, 0, 0, -1, 0xffffff, 1, 1, 1, 1, 1, uv);
      else decal.quad(v.x - pw / 2, y0, off, v.x + pw / 2, y0, off, v.x + pw / 2, y0 + ph, off, v.x - pw / 2, y0 + ph, off, 0, 0, 1, 0xffffff, 1, 1, 1, 1, 1, uv);
    }
  }

  // ---- exit glazing + windows (unlit panes) with frames and curtains
  const bb = floor.bbox;
  const pane = (axis: 'x' | 'z', c: number, face: number, a0: number, a1: number, y0: number, y1: number, col: number): void => {
    const off = c + face * (t + 0.006);
    if (axis === 'x') {
      if (face < 0) decal.quad(a1, y0, off, a0, y0, off, a0, y1, off, a1, y1, off, 0, 0, -1, col, 1, 0.82, 0.82, 1, 1, WH);
      else decal.quad(a0, y0, off, a1, y0, off, a1, y1, off, a0, y1, off, 0, 0, 1, col, 1, 0.82, 0.82, 1, 1, WH);
    } else if (face < 0) decal.quad(off, y0, a0, off, y0, a1, off, y1, a1, off, y1, a0, -1, 0, 0, col, 1, 0.82, 0.82, 1, 1, WH);
    else decal.quad(off, y0, a1, off, y0, a0, off, y1, a0, off, y1, a1, 1, 0, 0, col, 1, 0.82, 0.82, 1, 1, WH);
  };
  const frame = (axis: 'x' | 'z', c: number, face: number, a0: number, a1: number, y0: number, y1: number, col: number, depth: number): void => {
    const p0 = c + face * t, p1 = c + face * (t + depth);
    if (axis === 'x') shell.box(a0, y0, Math.min(p0, p1), a1, y1, Math.max(p0, p1), col);
    else shell.box(Math.min(p0, p1), y0, a0, Math.max(p0, p1), y1, a1, col);
  };
  for (const d of floor.doors) {
    if (d.kind !== 'exit') continue;
    const b = byId.get(d.b); if (!b) continue;
    const sideB = doorSide(b, d);
    const face = sideB === 'N' || sideB === 'W' ? 1 : -1;
    const along = d.axis === 'x' ? d.x : d.z, c = d.axis === 'x' ? d.z : d.x;
    pane(d.axis, c - face * (t + 0.03), face, along - d.width / 2 + 0.05, along + d.width / 2 - 0.05, 0.25, DOOR_H - 0.05, 0xbfe3f2);
  }
  for (const room of floor.rooms) {
    if (!WINDOW_ROOMS.has(room.kind)) continue;
    const r = room.rect;
    const edges: { axis: 'x' | 'z'; c: number; face: number; a: number; b: number }[] = [];
    if (Math.abs(r.z0 - bb.z0) < 1e-3) edges.push({ axis: 'x', c: r.z0, face: 1, a: r.x0, b: r.x1 });
    if (Math.abs(r.z1 - bb.z1) < 1e-3) edges.push({ axis: 'x', c: r.z1, face: -1, a: r.x0, b: r.x1 });
    if (Math.abs(r.x0 - bb.x0) < 1e-3) edges.push({ axis: 'z', c: r.x0, face: 1, a: r.z0, b: r.z1 });
    if (Math.abs(r.x1 - bb.x1) < 1e-3) edges.push({ axis: 'z', c: r.x1, face: -1, a: r.z0, b: r.z1 });
    const curtain = TINTS[hashInts(layout.seed, room.number ?? 7, floor.index) % TINTS.length];
    for (const e of edges) {
      const len = e.b - e.a;
      if (len < 1.8) continue;
      const n = Math.max(1, Math.round(len / 4.2));
      const ww = Math.min(1.7, len / n - 1.0);
      for (let i = 0; i < n; i++) {
        const mid = e.a + (len * (i + 0.5)) / n;
        const a0 = mid - ww / 2, a1 = mid + ww / 2, y0 = 0.95, y1 = 2.15;
        pane(e.axis, e.c, e.face, a0, a1, y0, y1, 0xcfeaf7);
        frame(e.axis, e.c, e.face, a0 - 0.05, a1 + 0.05, y0 - 0.06, y0, 0xe8e4da, 0.09);       // sill
        frame(e.axis, e.c, e.face, a0 - 0.05, a1 + 0.05, y1, y1 + 0.05, 0xe8e4da, 0.04);
        frame(e.axis, e.c, e.face, a0 - 0.05, a0, y0, y1, 0xe8e4da, 0.04);
        frame(e.axis, e.c, e.face, a1, a1 + 0.05, y0, y1, 0xe8e4da, 0.04);
        frame(e.axis, e.c, e.face, mid - 0.02, mid + 0.02, y0, y1, 0xe8e4da, 0.03);
        if (room.kind === 'bedroom' || room.kind === 'ra' || room.kind === 'living') {
          frame(e.axis, e.c, e.face, a0 - 0.12, a0 + 0.2, y0 - 0.25, y1 + 0.1, curtain, 0.06);
          frame(e.axis, e.c, e.face, a1 - 0.2, a1 + 0.12, y0 - 0.25, y1 + 0.1, curtain, 0.06);
          frame(e.axis, e.c, e.face, a0 - 0.15, a1 + 0.15, y1 + 0.1, y1 + 0.13, 0x4a4036, 0.08);
        }
      }
    }
  }

  // ---- ceiling light panels (unlit, face down)
  const lamp = (x: number, z: number, w: number, d: number): void => {
    const y = H - 0.012;
    decal.quad(x - w / 2, y, z - d / 2, x + w / 2, y, z - d / 2, x + w / 2, y, z + d / 2, x - w / 2, y, z + d / 2, 0, -1, 0, 0xfff3d6, 1, 1, 1, 1, 1, WH);
  };
  for (const room of floor.rooms) {
    const r = room.rect, W = r.x1 - r.x0, D = r.z1 - r.z0;
    const nx = Math.max(1, Math.round(W / 5)), nz = Math.max(1, Math.round(D / 5));
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
      const x = r.x0 + (W * (i + 0.5)) / nx, z = r.z0 + (D * (j + 0.5)) / nz;
      if (W >= D) lamp(x, z, Math.min(1.2, W - 0.6), 0.3); else lamp(x, z, 0.3, Math.min(1.2, D - 0.6));
    }
  }

  const shellGeo = shell.build(), ceilGeo = ceil.build(), decalGeo = decal.build();
  const shellMesh = new THREE.Mesh(shellGeo, lit);
  const ceiling = new THREE.Mesh(ceilGeo, lit);
  if (!unlitMat) unlitMat = new THREE.MeshBasicMaterial({ vertexColors: true });
  const decalMat = atlas.texture ? new THREE.MeshBasicMaterial({ vertexColors: true, map: atlas.texture }) : unlitMat;
  const decals = new THREE.Mesh(decalGeo, decalMat);
  shellMesh.name = 'shell'; ceiling.name = 'ceiling'; decals.name = 'decals';
  shellMesh.matrixAutoUpdate = ceiling.matrixAutoUpdate = decals.matrixAutoUpdate = false;
  group.add(shellMesh, ceiling, decals);
  let drawCalls = 3;
  let triangles = (shell.idx.length + ceil.idx.length + decal.idx.length) / 3;

  // ---- furniture
  const byKind = new Map<DormFurnitureKind, { x: number; y: number; z: number; rot: number; w: number; d: number; h: number; tint: number }[]>();
  for (const room of floor.rooms) for (const f of room.furniture) {
    let list = byKind.get(f.kind);
    if (!list) { list = []; byKind.set(f.kind, list); }
    list.push({ x: f.x, y: f.y ?? 0, z: f.z, rot: f.rot, w: f.w, d: f.d, h: f.h, tint: TINTS[(f.variant + hashString(f.kind)) % TINTS.length] });
  }
  const owned: THREE.BufferGeometry[] = [shellGeo, ceilGeo, decalGeo];
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), pos = new THREE.Vector3(), scl = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), col = new THREE.Color();
  // Kinds with many instances are instanced; everything else (and, on 'phone', everything) is baked
  // into ONE static mesh so a floor stays at roughly a dozen draw calls.
  const minInstances = quality === 'phone' ? Infinity : INSTANCE_MIN;
  const merged = new Geo();
  const v = new THREE.Vector3(), nrm = new THREE.Vector3();
  for (const [kind, list] of byKind) {
    const proto = furniturePrototype(kind);
    if (list.length >= minInstances) {
      const mesh = new THREE.InstancedMesh(proto, lit, list.length);
      mesh.name = `furniture:${kind}`;
      list.forEach((it, i) => {
        q.setFromAxisAngle(up, it.rot); m4.compose(pos.set(it.x, it.y, it.z), q, scl.set(it.w, it.h, it.d));
        mesh.setMatrixAt(i, m4); mesh.setColorAt(i, col.set(it.tint));
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
      mesh.matrixAutoUpdate = false;
      group.add(mesh); drawCalls++; triangles += (proto.getIndex()!.count / 3) * list.length;
      continue;
    }
    const P = proto.getAttribute('position'), N = proto.getAttribute('normal'), Cc = proto.getAttribute('color'), I = proto.getIndex()!;
    for (const it of list) {
      q.setFromAxisAngle(up, it.rot); m4.compose(pos.set(it.x, it.y, it.z), q, scl.set(it.w, it.h, it.d));
      col.set(it.tint);
      const base = merged.vertexCount;
      for (let i = 0; i < P.count; i++) {
        v.fromBufferAttribute(P, i).applyMatrix4(m4);
        nrm.fromBufferAttribute(N, i).applyQuaternion(q);
        const a = Cc.getW(i);
        merged.pos.push(v.x, v.y, v.z); merged.nor.push(nrm.x, nrm.y, nrm.z);
        merged.col.push(Cc.getX(i) * (1 - a + a * col.r), Cc.getY(i) * (1 - a + a * col.g), Cc.getZ(i) * (1 - a + a * col.b), 0);
      }
      for (let i = 0; i < I.count; i++) merged.idx.push(base + I.getX(i));
    }
  }
  if (merged.vertexCount) {
    const g = merged.build();
    owned.push(g);
    const mesh = new THREE.Mesh(g, lit);
    mesh.name = 'furniture'; mesh.matrixAutoUpdate = false;
    group.add(mesh); drawCalls++; triangles += merged.idx.length / 3;
  }

  // ---- lights: fixed count per preset so switching floors never recompiles shaders
  const lights: THREE.Light[] = [];
  const hemi = new THREE.HemisphereLight(0xfff4e2, 0xcbbda8, quality === 'phone' ? 2.6 : 2.2);
  const sun = new THREE.DirectionalLight(0xfff0d8, 0.9);
  sun.position.set(layout.width * 0.3, 10, layout.depth * 2);
  sun.target.position.set(layout.width * 0.5, 0, layout.depth * 0.5);
  group.add(hemi, sun, sun.target); lights.push(hemi, sun);
  const want = lightCount[quality];
  if (want > 0) {
    const prio: DormRoomKind[] = ['lobby', 'dining', 'lounge', 'study', 'communal-bath', 'laundry', 'corridor'];
    const spots: { x: number; z: number }[] = [];
    for (const kind of prio) for (const room of floor.rooms) if (room.kind === kind && spots.length < want) spots.push({ x: (room.rect.x0 + room.rect.x1) / 2, z: (room.rect.z0 + room.rect.z1) / 2 });
    for (let i = 0; spots.length < want; i++) spots.push({ x: (layout.width * (i + 1)) / (want + 1), z: layout.depth / 2 });
    for (const s of spots) {
      const p = new THREE.PointLight(0xffd9a6, 4.5, 14, 1.2);
      p.position.set(s.x, H - 0.9, s.z);
      group.add(p); lights.push(p);
    }
  }

  let disposed = false;
  return {
    group, colliders: floorColliderBoxes(floor, H), interactables: floorInteractables(layout, floorIndex, opts.owner ?? `dorm:${layout.dormId}`),
    lights, ceiling, drawCalls, triangles,
    dispose(): void {
      if (disposed) return;
      disposed = true;
      group.removeFromParent();
      for (const g of owned) g.dispose();
      for (const o of group.children) if ((o as THREE.InstancedMesh).isInstancedMesh) (o as THREE.InstancedMesh).dispose();
      for (const l of lights) l.dispose();
      if (atlas.texture) { atlas.texture.dispose(); decalMat.dispose(); }
    },
  };
}
