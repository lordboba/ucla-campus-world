// Mesh builder for one dorm floor. Draw calls: shell (floors + walls + trim), ceiling, unlit decals (ceiling
// lights, door plates / signs from one canvas atlas, self-lit clutter such as string lights and sconces), window
// panes (own material: dark at night) and furniture — one InstancedMesh per frequent furniture kind
// ('laptop' / 'desktop'), or ONE merged mesh on 'phone'. Lived-in clutter is filtered by preset
// (FurnitureSpec.detail) and always goes into the merged mesh (typed-array bake, no extra draw calls).
// Lighting is mostly baked into vertex colours; a hemisphere light, one directional light and a few warm point
// lights add depth. DormFloorBuild.setDaylight(k) follows the time of day by changing light intensities /
// colours, the window material and three light-zone uniforms (rooms / corridors / open-air walkway) of the shared
// lit material — never the number of lights, so it never recompiles a shader.

import * as THREE from 'three';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import type { DormDoor, DormFurnitureKind, DormLayout, DormRoom, DormRoomKind } from './types.ts';
import { DOOR_H, WALL_T } from './types.ts';
import { computeWalls, doorSide, doorsOfRoom, floorColliderBoxes, hashInts, hashString, roomWindows } from './geom.ts';
import type { ColliderBox, WallSeg } from './geom.ts';
import { FURNITURE } from './furnitureKinds.ts';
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
  /** Follow the time of day: 0 = night (dark windows, dim corridors, warm lamp-lit rooms) .. 1 = day. Cheap. */
  setDaylight(k: number): void;
  dispose(): void;
}

export interface BuildFloorOptions {
  /** Owner key for the interactables (normally the scene id). */
  owner?: string;
}

// ------------------------------------------------------------------ shared materials

let litMat: THREE.MeshLambertMaterial | null = null;
let unlitMat: THREE.MeshBasicMaterial | null = null;

/**
 * Light zones (multipliers on the baked vertex colour), shared by every mesh using the lit material. Non-instanced
 * meshes pick the zone from the vertex colour alpha (0 = room, 0.5 = corridor, 1 = open-air walkway); instanced
 * furniture (alpha = tint mask) always takes the room zone. Changing the values never recompiles the shader.
 */
const ZONE = { room: { value: new THREE.Color(1, 1, 1) }, corr: { value: new THREE.Color(1, 1, 1) }, out: { value: new THREE.Color(1, 1, 1) } };
export const ZONE_ROOM = 0, ZONE_CORRIDOR = 0.5, ZONE_OUTDOOR = 1;

/** Lambert + vertex colours; colour alpha is the instance-tint mask (instanced) or the light zone (static meshes). */
function litMaterial(): THREE.MeshLambertMaterial {
  if (litMat) return litMat;
  const m = new THREE.MeshLambertMaterial({ vertexColors: true });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uZoneRoom = ZONE.room; shader.uniforms.uZoneCorr = ZONE.corr; shader.uniforms.uZoneOut = ZONE.out;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uZoneRoom;\nuniform vec3 uZoneCorr;\nuniform vec3 uZoneOut;')
      .replace('#include <color_vertex>', [
        '#if defined( USE_COLOR_ALPHA )',
        '  vColor = vec4( color.rgb, 1.0 );',
        '  #ifdef USE_INSTANCING_COLOR',
        '    vColor.rgb *= mix( vec3( 1.0 ), instanceColor.rgb, color.a ) * uZoneRoom;',
        '  #else',
        '    vColor.rgb *= color.a < 0.25 ? uZoneRoom : ( color.a < 0.75 ? uZoneCorr : uZoneOut );',
        '  #endif',
        '#else',
        '  #include <color_vertex>',
        '#endif',
      ].join('\n'));
  };
  m.customProgramCacheKey = () => 'dorm-lit-zones';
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

// Appearance from the dossier photos (hall-types.json / reslife.json appearance): grey / beige loop carpet in rooms,
// taupe corridor carpet, cream corridor walls, white room walls with a greige accent panel, wood-veneer doors with
// card locks, cream drapes, tan epoxy laundry floor.
const FLOOR_COL: Record<DormRoomKind, number> = {
  'corridor': 0x8a7c6c, 'gallery': 0xa29d94, 'stairs': 0x8f9499, 'elevator': 0x9a9488, 'lobby': 0xc9b79a, 'mail': 0xb7ad9c, 'lounge': 0x7f7468,
  'laundry': 0xc9b48e, 'dining': 0xd3c2a0, 'kitchen-back': 0xbfc5c8, 'study': 0x7b7f86, 'storage': 0x9c9c98,
  'communal-bath': 0xcfdde2, 'ra': 0x9d968c, 'bedroom': 0x9d968c, 'entry': 0x948d83, 'bath': 0xd5e1e5, 'living': 0x938a7f, 'kitchen': 0xd8d2c4,
};
const ROOM_CARPETS = [0x9d968c, 0x8c8b88, 0xa59a88, 0x7f8184];
const CORRIDOR_CARPETS = [0x8a7c6c, 0x7e7468, 0x857a70, 0x766d64];
const WALL_COL = 0xf4efe6, WALL_TOP = 0x3a3d44, BASE_COL = 0x6b5a48, FRAME_COL = 0x5a4632, CEIL_COL = 0xf4f1ea;
const CORRIDOR_WALL = 0xefe2c4, ACCENT_COL = 0xbcae9a, RAIL_COL = 0x3d3a36;
const DOOR_COLS = [0xa86c3c, 0x9a6238, 0xb07a48];
const CURTAINS = [0xefe4cc, 0xe8dcc4, 0xf3ead6, 0xe2d6bd];
const PLATE_W = 0.52, PLATE_H = 0.13;

/** Atlas label: text plus its colour scheme. */
interface AtlasLabel { text: string; bg: string; fg: string; border: string; }
const PLATE_STYLE = { bg: '#1d2f4f', fg: '#ffffff', border: '#e2c044' };
const LLC_COLS = ['#2f6f8f', '#8f3f5f', '#4f7f3f', '#7f5f2f', '#5f4f8f', '#2f7f6f'];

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

function makeAtlas(labels: AtlasLabel[]): Atlas {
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
  labels.forEach((l, k) => {
    const i = k + 1, x = (i % cols) * cw, y = Math.floor(i / cols) * ch;
    g.fillStyle = l.bg; g.fillRect(x, y, cw, ch);
    g.strokeStyle = l.border; g.lineWidth = 4; g.strokeRect(x + 5, y + 5, cw - 10, ch - 10);
    let px = 40;
    g.font = `700 ${px}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
    while (px > 16 && g.measureText(l.text).width > cw - 28) { px -= 2; g.font = `700 ${px}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`; }
    g.fillStyle = l.fg;
    g.fillText(l.text, x + cw / 2, y + ch / 2 + 2, cw - 24);
  });
  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return { texture, uv: (i) => cell(i + 1), white: mid };
}

// ------------------------------------------------------------------ daylight

const lerp = (a: number, b: number, k: number): number => a + (b - a) * k;
const C_NIGHT_ROOM = new THREE.Color(1.08, 0.9, 0.7), C_NIGHT_CORR = new THREE.Color(0.52, 0.52, 0.58), C_NIGHT_OUT = new THREE.Color(0.3, 0.34, 0.5);
const C_WHITE = new THREE.Color(1, 1, 1);
const C_SKY_NIGHT = new THREE.Color(0xffc58a), C_SKY_DAY = new THREE.Color(0xfff4e2);
const C_GROUND_NIGHT = new THREE.Color(0x4a3e34), C_GROUND_DAY = new THREE.Color(0xcbbda8);
const C_LAMP_NIGHT = new THREE.Color(0xffc887), C_LAMP_DAY = new THREE.Color(0xffd9a6);
const C_WIN_NIGHT = new THREE.Color(0x1c2436), C_WIN_DAY = new THREE.Color(1, 1, 1);

// ------------------------------------------------------------------ builder

const lightCount: Record<QualityPreset, number> = { phone: 0, laptop: 3, desktop: 5 };
const maxDetail: Record<QualityPreset, number> = { phone: 0, laptop: 1, desktop: 2 };
/** Width (m) of the x-bands the merged furniture is split into for frustum culling (0 = one mesh). */
export let MERGE_CHUNK = 14;
/** Test / benchmark hook. */
export function setMergeChunk(m: number): void { MERGE_CHUNK = m; }
/** Furniture kinds with at least this many items on a floor get their own InstancedMesh. */
const INSTANCE_MIN = 24;

type Item = { x: number; y: number; z: number; rot: number; w: number; d: number; h: number; tint: number };

const tintTmp = new THREE.Color();
/**
 * Bake prototype instances into ONE static geometry (preallocated typed arrays: scale (w, h, d), yaw, translate —
 * the same transform as the instanced path's Matrix4.compose). Colour alpha = 0 (room light zone).
 */
function mergeFurniture(groups: { proto: THREE.BufferGeometry; list: Item[] }[]): THREE.BufferGeometry | null {
  let nv = 0, ni = 0;
  for (const g of groups) { nv += g.proto.getAttribute('position').count * g.list.length; ni += g.proto.getIndex()!.count * g.list.length; }
  if (!nv) return null;
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), col = new Float32Array(nv * 4);
  const idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  let v = 0, k = 0;
  for (const { proto, list } of groups) {
    const P = proto.getAttribute('position').array as ArrayLike<number>, N = proto.getAttribute('normal').array as ArrayLike<number>;
    const C = proto.getAttribute('color').array as ArrayLike<number>, I = proto.getIndex()!.array as ArrayLike<number>;
    const n = P.length / 3;
    for (const it of list) {
      const c = Math.cos(it.rot), s = Math.sin(it.rot);
      tintTmp.set(it.tint);
      const tr = tintTmp.r, tg = tintTmp.g, tb = tintTmp.b, base = v;
      for (let i = 0; i < n; i++, v++) {
        const x = P[i * 3] * it.w, y = P[i * 3 + 1] * it.h, z = P[i * 3 + 2] * it.d;
        pos[v * 3] = it.x + x * c + z * s; pos[v * 3 + 1] = it.y + y; pos[v * 3 + 2] = it.z - x * s + z * c;
        const nx = N[i * 3], nz = N[i * 3 + 2];
        nor[v * 3] = nx * c + nz * s; nor[v * 3 + 1] = N[i * 3 + 1]; nor[v * 3 + 2] = -nx * s + nz * c;
        const a = C[i * 4 + 3];
        col[v * 4] = C[i * 4] * (1 - a + a * tr); col[v * 4 + 1] = C[i * 4 + 1] * (1 - a + a * tg); col[v * 4 + 2] = C[i * 4 + 2] * (1 - a + a * tb); col[v * 4 + 3] = 0;
      }
      for (let i = 0; i < I.length; i++) idx[k++] = base + I[i];
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 4));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeBoundingSphere();
  return g;
}

export function buildDormFloor(layout: DormLayout, floorIndex: number, quality: QualityPreset, opts: BuildFloorOptions = {}): DormFloorBuild {
  const floor = layout.floors[floorIndex];
  if (!floor) throw new Error(`buildDormFloor: ${layout.dormId} has no floor ${floorIndex}`);
  const H = layout.ceilingHeight;
  const group = new THREE.Group();
  group.name = `dorm:${layout.dormId}:f${floorIndex}`;
  const lit = litMaterial();
  const shell = new Geo(), ceil = new Geo(), decal = new Geo(true), glass = new Geo();
  const byId = new Map<string, DormRoom>(floor.rooms.map((r) => [r.id, r]));
  const carpet = CORRIDOR_CARPETS[layout.seed % CORRIDOR_CARPETS.length];
  const roomCarpet = ROOM_CARPETS[(layout.seed >>> 3) % ROOM_CARPETS.length];
  const cell = quality === 'phone' ? 4 : 1.6;
  const isHall = (k: DormRoomKind): boolean => k === 'corridor' || k === 'gallery';
  const zoneOf = (k: DormRoomKind): number => (k === 'gallery' ? ZONE_OUTDOOR : k === 'corridor' ? ZONE_CORRIDOR : ZONE_ROOM);
  const halls = floor.rooms.filter((r) => isHall(r.kind));
  const galleries = floor.rooms.filter((r) => r.kind === 'gallery');

  // open-air walkway: ground, a few tree canopies and neighbouring blocks below / beyond the railing (no void)
  const scenery = new Geo();
  if (galleries.length) {
    const gy = -floor.y - 0.05, x0 = -40, x1 = layout.width + 40, z0 = -40, z1 = layout.depth + 40;
    scenery.quad(x0, gy, z1, x1, gy, z1, x1, gy, z0, x0, gy, z0, 0, 1, 0, 0x6f8f4e, 0);
    const rnd = (i: number): number => (hashInts(layout.seed, i, 77) % 1000) / 1000;
    for (let i = 0; i < 14; i++) {
      const out = rnd(i) < 0.5 ? -1 : 1, tx = rnd(i + 20) * layout.width, tz = out < 0 ? -6 - rnd(i + 40) * 16 : layout.depth + 6 + rnd(i + 40) * 16;
      const h = 5 + rnd(i + 60) * 6, r = 1.6 + rnd(i + 80) * 1.6;
      scenery.box(tx - 0.2, gy, tz - 0.2, tx + 0.2, gy + h * 0.6, tz + 0.2, 0x5a4330);
      scenery.box(tx - r, gy + h * 0.5, tz - r, tx + r, gy + h, tz + r, i % 2 ? 0x3f6b3a : 0x4f7d44);
    }
    for (const zz of [-30, layout.depth + 22]) scenery.box(layout.width * 0.1, gy, zz, layout.width * 0.9, gy + 9, zz + 8, 0xcfc3b0);
  }

  // ---- floors + ceilings (AO: vertices on the room outline are darkened); no ceiling over the open-air walkway
  for (const room of floor.rooms) {
    const r = room.rect;
    const col = room.kind === 'corridor' ? carpet : room.kind === 'bedroom' || room.kind === 'ra' ? roomCarpet : FLOOR_COL[room.kind];
    const zone = zoneOf(room.kind);
    const xs = ticks(r.x0, r.x1, 0.45, cell), zs = ticks(r.z0, r.z1, 0.45, cell);
    const sh = (i: number, j: number): number => (i === 0 || i === xs.length - 1 || j === 0 || j === zs.length - 1 ? 0.62 : 1);
    const tiled = room.kind === 'bath' || room.kind === 'communal-bath' || room.kind === 'kitchen' || room.kind === 'kitchen-back' || room.kind === 'gallery';
    for (let i = 0; i < xs.length - 1; i++) for (let j = 0; j < zs.length - 1; j++) {
      const k = tiled && (i + j) % 2 ? 0.93 : 1;
      shell.quad(xs[i], 0, zs[j + 1], xs[i + 1], 0, zs[j + 1], xs[i + 1], 0, zs[j], xs[i], 0, zs[j], 0, 1, 0, col, zone,
        sh(i, j + 1) * k, sh(i + 1, j + 1) * k, sh(i + 1, j) * k, sh(i, j) * k);
    }
    if (room.kind !== 'gallery') ceil.quad(r.x0, H, r.z0, r.x1, H, r.z0, r.x1, H, r.z1, r.x0, H, r.z1, 0, -1, 0, CEIL_COL, zone, 1, 1, 1, 1);
    if (room.kind === 'corridor') {
      // carpet runner stripe
      const horiz = r.x1 - r.x0 > r.z1 - r.z0;
      if (horiz) shell.box(r.x0 + 0.3, 0, (r.z0 + r.z1) / 2 - 0.45, r.x1 - 0.3, 0.012, (r.z0 + r.z1) / 2 + 0.45, 0x6e6356, ZONE_CORRIDOR);
    }
  }

  // ---- walls (corridor-facing faces belong to the corridor light zone and are cream; walkway edges are railings)
  const walls = computeWalls(floor);
  const t = WALL_T / 2;
  const hallSide = (w: WallSeg, a: number, b: number): [number, number] => {
    // zone of the +side / −side face of the wall piece [a, b]
    let plus = ZONE_ROOM, minus = ZONE_ROOM;
    for (const h of halls) {
      const r = h.rect;
      if (w.axis === 'x') {
        if (r.x1 <= a + 1e-3 || r.x0 >= b - 1e-3) continue;
        if (Math.abs(r.z0 - w.c) < 1e-3) plus = zoneOf(h.kind);
        if (Math.abs(r.z1 - w.c) < 1e-3) minus = zoneOf(h.kind);
      } else {
        if (r.z1 <= a + 1e-3 || r.z0 >= b - 1e-3) continue;
        if (Math.abs(r.x0 - w.c) < 1e-3) plus = zoneOf(h.kind);
        if (Math.abs(r.x1 - w.c) < 1e-3) minus = zoneOf(h.kind);
      }
    }
    return [plus, minus];
  };
  const wallBox = (w: WallSeg, a: number, b: number, y0: number, y1: number, col: number, grow = 0, top?: number): void => {
    const [plus, minus] = hallSide(w, a, b);
    if (w.axis === 'x') shell.box(a, y0, w.c - t - grow, b, y1, w.c + t + grow, col, 0, top, [ZONE_ROOM, ZONE_ROOM, plus, minus]);
    else shell.box(w.c - t - grow, y0, a, w.c + t + grow, y1, b, col, 0, top, [plus, minus, ZONE_ROOM, ZONE_ROOM]);
  };
  // corridor walls get a cream finish: a thin skin on the corridor face
  const skin = (w: WallSeg, a: number, b: number): void => {
    const [plus, minus] = hallSide(w, a, b);
    for (const [zone, dir] of [[plus, 1], [minus, -1]] as [number, number][]) {
      if (zone !== ZONE_CORRIDOR) continue;
      const p0 = w.c + dir * t, p1 = w.c + dir * (t + 0.004);
      if (w.axis === 'x') shell.box(a, 0.1, Math.min(p0, p1), b, H, Math.max(p0, p1), CORRIDOR_WALL, ZONE_CORRIDOR);
      else shell.box(Math.min(p0, p1), 0.1, a, Math.max(p0, p1), H, b, CORRIDOR_WALL, ZONE_CORRIDOR);
    }
  };
  // open sides of the walkway (plate edges along a gallery): railing instead of a wall (the collider stays a wall)
  const railSpans = (w: WallSeg): [number, number][] => {
    if (!w.exterior || !galleries.length) return [];
    const out: [number, number][] = [];
    for (const g of galleries) {
      const r = g.rect;
      if (w.axis === 'x' && (Math.abs(r.z1 - w.c) < 1e-3 || Math.abs(r.z0 - w.c) < 1e-3) && Math.abs(w.c - (Math.abs(r.z1 - w.c) < 1e-3 ? floor.bbox.z1 : floor.bbox.z0)) < 1e-3) out.push([Math.max(w.a, r.x0), Math.min(w.b, r.x1)]);
      if (w.axis === 'z' && (Math.abs(r.x0 - w.c) < 1e-3 || Math.abs(r.x1 - w.c) < 1e-3)) out.push([Math.max(w.a, r.z0), Math.min(w.b, r.z1)]);
    }
    return out.filter(([a, b]) => b - a > 1e-3).sort((p, q) => p[0] - q[0]);
  };
  const railing = (w: WallSeg, a: number, b: number): void => {
    const box = (p: number, q: number, y0: number, y1: number, th: number): void => {
      if (w.axis === 'x') shell.box(p, y0, w.c - th, q, y1, w.c + th, RAIL_COL, ZONE_OUTDOOR);
      else shell.box(w.c - th, y0, p, w.c + th, y1, q, RAIL_COL, ZONE_OUTDOOR);
    };
    box(a, b, 0, 0.12, t);                                // curb
    box(a, b, 1.0, 1.07, 0.04);                           // handrail
    box(a, b, 0.5, 0.53, 0.015);                          // mid rail
    const n = Math.max(1, Math.round((b - a) / 1.2));
    for (let i = 0; i <= n; i++) { const x = a + ((b - a) * i) / n; box(Math.max(a, x - 0.03), Math.min(b, x + 0.03), 0.12, 1.0, 0.03); }
  };
  const segLen = quality === 'phone' ? 100 : 2.4;
  for (const w of walls) {
    // extend into corners so perpendicular walls meet without gaps
    const a0 = w.a - t, b0 = w.b + t;
    const rails = railSpans(w);
    const pieces: [number, number][] = [];
    let cur = a0;
    for (const [ra, rb] of rails) { if (ra - cur > 1e-3) pieces.push([cur, ra]); railing(w, ra, rb); cur = rb; }
    if (b0 - cur > 1e-3) pieces.push([cur, b0]);
    for (const [pa, pb] of pieces) {
      const n = Math.max(1, Math.ceil((pb - pa) / segLen));
      for (let i = 0; i < n; i++) wallBox(w, pa + ((pb - pa) * i) / n, pa + ((pb - pa) * (i + 1)) / n, 0, H, WALL_COL, 0, WALL_TOP);
      wallBox(w, Math.max(pa, w.a), Math.min(pb, w.b), 0, 0.1, BASE_COL, 0.012);
      if (!w.exterior) skin(w, Math.max(pa, w.a), Math.min(pb, w.b));
    }
  }

  // ---- greige accent panel on one door-free, window-free wall of every bedroom
  for (const room of floor.rooms) {
    if (room.kind !== 'bedroom' && room.kind !== 'ra') continue;
    const r = room.rect;
    const used = new Set<string>([...doorsOfRoom(floor, room.id).map((d) => doorSide(room, d)), ...roomWindows(floor, room).map((w) => (w.axis === 'x' ? (Math.abs(w.c - r.z0) < 1e-3 ? 'N' : 'S') : (Math.abs(w.c - r.x0) < 1e-3 ? 'W' : 'E')))]);
    const cand = (['W', 'E', 'N', 'S'] as const).filter((sd) => !used.has(sd));
    if (!cand.length) continue;
    const sd = cand.sort((p, q) => ((q === 'N' || q === 'S' ? r.x1 - r.x0 : r.z1 - r.z0) - (p === 'N' || p === 'S' ? r.x1 - r.x0 : r.z1 - r.z0)))[(room.number ?? 0) % Math.min(2, cand.length)];
    const e = t + 0.003, th = 0.004;
    if (sd === 'N') shell.box(r.x0 + t, 0.1, r.z0 + e, r.x1 - t, H - 0.01, r.z0 + e + th, ACCENT_COL);
    else if (sd === 'S') shell.box(r.x0 + t, 0.1, r.z1 - e - th, r.x1 - t, H - 0.01, r.z1 - e, ACCENT_COL);
    else if (sd === 'W') shell.box(r.x0 + e, 0.1, r.z0 + t, r.x0 + e + th, H - 0.01, r.z1 - t, ACCENT_COL);
    else shell.box(r.x1 - e - th, 0.1, r.z0 + t, r.x1 - e, H - 0.01, r.z1 - t, ACCENT_COL);
  }

  // ---- doors: lintel, frame, leaf (wood veneer), card lock, plates
  const labels: AtlasLabel[] = [];
  const addLabel = (text: string, style: Omit<AtlasLabel, 'text'> = PLATE_STYLE): number => labels.push({ text, ...style }) - 1;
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
    const a = d.a === 'outside' ? null : byId.get(d.a);
    if (d.kind === 'door' && b) {
      // leaf standing open at 90° inside room b, hinged on the low-coordinate jamb
      const side = doorSide(b, d);
      const dir = side === 'N' || side === 'W' ? 1 : -1;
      const col = b.kind === 'bath' || b.kind === 'communal-bath' ? 0xd8d0c0 : DOOR_COLS[(layout.seed + (b.number ?? 0)) % DOOR_COLS.length];
      const L = d.width - 0.08, th = 0.045;
      const h0 = along - hw + 0.05;
      const p0 = c + dir * t, p1 = c + dir * (t + L);
      if (d.axis === 'x') shell.box(h0, 0.02, Math.min(p0, p1), h0 + th, DOOR_H - 0.06, Math.max(p0, p1), col);
      else shell.box(Math.min(p0, p1), 0.02, h0, Math.max(p0, p1), DOOR_H - 0.06, h0 + th, col);
      // lever handle
      const hp = c + dir * (t + L - 0.1);
      if (d.axis === 'x') shell.box(h0 + th, 0.98, hp - 0.05, h0 + th + 0.05, 1.03, hp + 0.05, 0xc9ced3);
      else shell.box(hp - 0.05, 0.98, h0 + th, hp + 0.05, 1.03, h0 + th + 0.05, 0xc9ced3);
      // BruinCard reader on the approach side of resident / restroom doors
      if (a && isHall(a.kind) && (b.unitId || b.kind === 'communal-bath')) {
        const out = -dir, q0 = c + out * t, q1 = c + out * (t + 0.03), u = along + hw + 0.1;
        if (wallAt(d.axis, c, u - 0.01, u + 0.08)) {
          if (d.axis === 'x') shell.box(u, 1.05, Math.min(q0, q1), u + 0.07, 1.2, Math.max(q0, q1), 0x2c2f36, zoneOf(a.kind));
          else shell.box(Math.min(q0, q1), 1.05, u, Math.max(q0, q1), 1.2, u + 0.07, 0x2c2f36, zoneOf(a.kind));
        }
      }
    }
    if (d.kind === 'exit' && b) {
      // closed glazed double door + mullions (the pane itself is in the window mesh)
      wallBox(seg, along - 0.03, along + 0.03, 0, top - 0.05, FRAME_COL, -0.02);
      wallBox(seg, along - hw + 0.05, along + hw - 0.05, 0, 0.25, FRAME_COL, -0.03);
      wallBox(seg, along - hw + 0.05, along + hw - 0.05, 0.98, 1.04, 0xc9ced3, -0.02);
    }
    if (b) {
      let label: string | null = null;
      if (d.kind === 'exit') label = 'EXIT';
      else if (a && b.kind !== 'bath' && b.kind !== 'kitchen' && !isHall(b.kind) && a.kind !== 'entry' && !(a.kind === 'kitchen' && b.kind === 'bedroom' && b.label === a.label)) label = b.label;
      else if (a && b.kind === 'bath' && isHall(a.kind)) label = b.label;
      if (label) plates.push({ door: d, label, index: addLabel(label) });
    }
  }

  // restaurant doors of the ground-floor foyer (venues live in client/src/dining)
  const venueDoors = floorIndex === 0 ? venueSpots(layout).map((v) => ({ v, index: addLabel(v.venue.name) })) : [];
  // wall signs with text: "Front desk: …", Living Learning Community banners
  const signs = (floor.signs ?? []).map((sg, i) => ({
    sg, index: addLabel(sg.text, sg.style === 'llc' ? { bg: LLC_COLS[(hashString(sg.text) + i) % LLC_COLS.length], fg: '#fff8e6', border: '#fff8e6' } : PLATE_STYLE),
  }));
  const atlas = makeAtlas(labels);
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
    // sign text on the front of its board (front faces −z rotated by the sign's yaw)
    for (const { sg, index } of signs) {
      const fx = -Math.sin(sg.rot), fz = -Math.cos(sg.rot), rx = Math.cos(sg.rot), rz = -Math.sin(sg.rot);
      const inset = sg.style === 'llc' ? 0.08 : 0.04;
      const hw = sg.w / 2 - inset, y0 = sg.y + (sg.style === 'llc' ? 0.1 : 0.06), y1 = sg.y + sg.h - inset;
      const cx = sg.x + fx * 0.03, cz = sg.z + fz * 0.03;
      const uv = atlas.uv(index);
      // seen from the front, +right is −r (the board's local +x points left for a viewer facing it)
      decal.quad(cx + rx * hw, y0, cz + rz * hw, cx - rx * hw, y0, cz - rz * hw, cx - rx * hw, y1, cz - rz * hw, cx + rx * hw, y1, cz + rz * hw, fx, 0, fz, 0xffffff, 1, 1, 1, 1, 1, uv);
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

  // ---- exit glazing + windows (panes in their own unlit mesh: daylight darkens them at night), frames, drapes
  const pane = (axis: 'x' | 'z', c: number, face: number, a0: number, a1: number, y0: number, y1: number, col: number): void => {
    const off = c + face * (t + 0.006);
    if (axis === 'x') {
      if (face < 0) glass.quad(a1, y0, off, a0, y0, off, a0, y1, off, a1, y1, off, 0, 0, -1, col, 1, 0.82, 0.82, 1, 1);
      else glass.quad(a0, y0, off, a1, y0, off, a1, y1, off, a0, y1, off, 0, 0, 1, col, 1, 0.82, 0.82, 1, 1);
    } else if (face < 0) glass.quad(off, y0, a0, off, y0, a1, off, y1, a1, off, y1, a0, -1, 0, 0, col, 1, 0.82, 0.82, 1, 1);
    else glass.quad(off, y0, a1, off, y0, a0, off, y1, a0, off, y1, a1, 1, 0, 0, col, 1, 0.82, 0.82, 1, 1);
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
    const wins = roomWindows(floor, room);
    if (!wins.length) continue;
    const curtain = CURTAINS[hashInts(layout.seed, room.number ?? 7, floor.index) % CURTAINS.length];
    for (const wv of wins) {
      const { axis, c, face, a0, a1, y0, y1 } = wv, mid = (a0 + a1) / 2;
      pane(axis, c, face, a0, a1, y0, y1, 0xcfeaf7);
      if (wv.gallery) pane(axis, c, -face, a0, a1, y0, y1, 0xb9d3df);         // seen from the walkway
      frame(axis, c, face, a0 - 0.05, a1 + 0.05, y0 - 0.06, y0, 0xe8e4da, 0.09);       // sill
      frame(axis, c, face, a0 - 0.05, a1 + 0.05, y1, y1 + 0.05, 0xe8e4da, 0.04);
      frame(axis, c, face, a0 - 0.05, a0, y0, y1, 0xe8e4da, 0.04);
      frame(axis, c, face, a1, a1 + 0.05, y0, y1, 0xe8e4da, 0.04);
      frame(axis, c, face, mid - 0.02, mid + 0.02, y0, y1, 0xe8e4da, 0.03);
      if (room.kind === 'bedroom' || room.kind === 'ra' || room.kind === 'living') {
        // full-height cream drapes on a ceiling track
        frame(axis, c, face, a0 - 0.14, a0 + 0.22, 0.08, H - 0.12, curtain, 0.07);
        frame(axis, c, face, a1 - 0.22, a1 + 0.14, 0.08, H - 0.12, curtain, 0.07);
        frame(axis, c, face, a0 - 0.18, a1 + 0.18, H - 0.12, H - 0.08, 0xd8d4cc, 0.09);
      }
    }
  }

  // ---- ceiling light panels (unlit, face down); none over the open-air walkway
  const lamp = (x: number, z: number, w: number, d: number): void => {
    const y = H - 0.012;
    decal.quad(x - w / 2, y, z - d / 2, x + w / 2, y, z - d / 2, x + w / 2, y, z + d / 2, x - w / 2, y, z + d / 2, 0, -1, 0, 0xfff3d6, 1, 1, 1, 1, 1, WH);
  };
  for (const room of floor.rooms) {
    if (room.kind === 'gallery') continue;
    const r = room.rect, W = r.x1 - r.x0, D = r.z1 - r.z0;
    const nx = Math.max(1, Math.round(W / 5)), nz = Math.max(1, Math.round(D / 5));
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
      const x = r.x0 + (W * (i + 0.5)) / nx, z = r.z0 + (D * (j + 0.5)) / nz;
      if (W >= D) lamp(x, z, Math.min(1.2, W - 0.6), 0.3); else lamp(x, z, 0.3, Math.min(1.2, D - 0.6));
    }
  }

  // ---- furniture (clutter filtered by preset; self-lit kinds go into the unlit decal mesh)
  const byKind = new Map<DormFurnitureKind, Item[]>();
  const lod = maxDetail[quality];
  for (const room of floor.rooms) for (const f of room.furniture) {
    if ((FURNITURE[f.kind].detail ?? 0) > lod) continue;
    let list = byKind.get(f.kind);
    if (!list) { list = []; byKind.set(f.kind, list); }
    list.push({ x: f.x, y: f.y ?? 0, z: f.z, rot: f.rot, w: f.w, d: f.d, h: f.h, tint: TINTS[(f.variant + hashString(f.kind)) % TINTS.length] });
  }
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), pos = new THREE.Vector3(), scl = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), col = new THREE.Color();
  // Bake one prototype instance into a merged geometry: scale (w, h, d), yaw, translate — plain typed-array math
  // (same transform as Matrix4.compose(position, quaternion(y, rot), scale) in the instanced path).
  const append = (target: Geo, proto: THREE.BufferGeometry, it: Item): void => {
    const P = proto.getAttribute('position').array as ArrayLike<number>, N = proto.getAttribute('normal').array as ArrayLike<number>;
    const Cc = proto.getAttribute('color').array as ArrayLike<number>, I = proto.getIndex()!.array as ArrayLike<number>;
    const c = Math.cos(it.rot), s = Math.sin(it.rot);
    col.set(it.tint);
    const tr = col.r, tg = col.g, tb = col.b, alpha = target.withUv ? 1 : 0;
    const base = target.vertexCount, n = P.length / 3;
    const pos = target.pos, nor = target.nor, cl = target.col;
    for (let i = 0; i < n; i++) {
      const x = P[i * 3] * it.w, y = P[i * 3 + 1] * it.h, z = P[i * 3 + 2] * it.d;
      pos.push(it.x + x * c + z * s, it.y + y, it.z - x * s + z * c);
      const nx = N[i * 3], nz = N[i * 3 + 2];
      nor.push(nx * c + nz * s, N[i * 3 + 1], -nx * s + nz * c);
      const a = Cc[i * 4 + 3];
      cl.push(Cc[i * 4] * (1 - a + a * tr), Cc[i * 4 + 1] * (1 - a + a * tg), Cc[i * 4 + 2] * (1 - a + a * tb), alpha);
      if (target.withUv) target.uv.push(WH[0], WH[1]);
    }
    for (let i = 0; i < I.length; i++) target.idx.push(base + I[i]);
  };
  // Kinds with many instances are instanced; everything else (and, on 'phone', everything) is baked into ONE static
  // mesh so a floor stays at roughly a dozen draw calls. Clutter is always merged (no extra draw calls).
  const instanced: { kind: DormFurnitureKind; list: Item[] }[] = [];
  const toMerge: { proto: THREE.BufferGeometry; list: Item[] }[] = [];
  for (const [kind, list] of byKind) {
    const spec = FURNITURE[kind];
    const proto = furniturePrototype(kind);
    if (spec.glow) { for (const it of list) append(decal, proto, it); continue; }
    const clutter = (spec.detail ?? 0) > 0;
    const min = quality === 'phone' || clutter ? Infinity : INSTANCE_MIN;
    if (list.length >= min) { instanced.push({ kind, list }); continue; }
    toMerge.push({ proto, list });
  }
  const mergedGeos: THREE.BufferGeometry[] = [];
  if (MERGE_CHUNK > 0) {
    const bands = new Map<number, { proto: THREE.BufferGeometry; list: Item[] }[]>();
    for (const g of toMerge) for (const it of g.list) {
      const k = Math.floor(it.x / MERGE_CHUNK);
      let b = bands.get(k); if (!b) bands.set(k, (b = []));
      let e = b.find((x) => x.proto === g.proto); if (!e) b.push((e = { proto: g.proto, list: [] }));
      e.list.push(it);
    }
    for (const k of [...bands.keys()].sort((a, b) => a - b)) { const g = mergeFurniture(bands.get(k)!); if (g) mergedGeos.push(g); }
  } else { const g = mergeFurniture(toMerge); if (g) mergedGeos.push(g); }

  const shellGeo = shell.build(), ceilGeo = ceil.build(), decalGeo = decal.build(), glassGeo = glass.build();
  const shellMesh = new THREE.Mesh(shellGeo, lit);
  const ceiling = new THREE.Mesh(ceilGeo, lit);
  if (!unlitMat) unlitMat = new THREE.MeshBasicMaterial({ vertexColors: true });
  const decalMat = atlas.texture ? new THREE.MeshBasicMaterial({ vertexColors: true, map: atlas.texture }) : unlitMat;
  const decals = new THREE.Mesh(decalGeo, decalMat);
  const windowMat = new THREE.MeshBasicMaterial({ vertexColors: true });
  const windows = new THREE.Mesh(glassGeo, windowMat);
  shellMesh.name = 'shell'; ceiling.name = 'ceiling'; decals.name = 'decals'; windows.name = 'windows';
  shellMesh.matrixAutoUpdate = ceiling.matrixAutoUpdate = decals.matrixAutoUpdate = windows.matrixAutoUpdate = false;
  group.add(shellMesh, ceiling, decals);
  let drawCalls = 3;
  let triangles = (shell.idx.length + ceil.idx.length + decal.idx.length) / 3;
  if (glass.vertexCount) { group.add(windows); drawCalls++; triangles += glass.idx.length / 3; }
  const owned: THREE.BufferGeometry[] = [shellGeo, ceilGeo, decalGeo, glassGeo];
  if (scenery.vertexCount) {
    // outside the floor plate on purpose (suite walkways): its own mesh so the plate geometry stays inside the plate
    const g = scenery.build(); owned.push(g);
    const m = new THREE.Mesh(g, lit); m.name = 'scenery'; m.matrixAutoUpdate = false;
    group.add(m); drawCalls++; triangles += scenery.idx.length / 3;
  }

  for (const { kind, list } of instanced) {
    const proto = furniturePrototype(kind);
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
  }
  // merged furniture in x-bands of MERGE_CHUNK metres: the frustum culls bands that are off screen
  for (const g of mergedGeos) {
    owned.push(g);
    const mesh = new THREE.Mesh(g, lit);
    mesh.name = 'furniture'; mesh.matrixAutoUpdate = false;
    group.add(mesh); drawCalls++; triangles += g.getIndex()!.count / 3;
  }

  // ---- lights: fixed count per preset so switching floors / the time of day never recompiles shaders
  const lights: THREE.Light[] = [];
  const hemiDay = quality === 'phone' ? 2.6 : 2.2;
  const hemi = new THREE.HemisphereLight(0xfff4e2, 0xcbbda8, hemiDay);
  const sun = new THREE.DirectionalLight(0xfff0d8, 0.9);
  sun.position.set(layout.width * 0.3, 10, layout.depth * 2);
  sun.target.position.set(layout.width * 0.5, 0, layout.depth * 0.5);
  group.add(hemi, sun, sun.target); lights.push(hemi, sun);
  const points: THREE.PointLight[] = [];
  const want = lightCount[quality];
  if (want > 0) {
    const prio: DormRoomKind[] = ['lobby', 'dining', 'lounge', 'study', 'communal-bath', 'laundry', 'corridor', 'gallery'];
    const spots: { x: number; z: number }[] = [];
    for (const kind of prio) for (const room of floor.rooms) if (room.kind === kind && spots.length < want) spots.push({ x: (room.rect.x0 + room.rect.x1) / 2, z: (room.rect.z0 + room.rect.z1) / 2 });
    for (let i = 0; spots.length < want; i++) spots.push({ x: (layout.width * (i + 1)) / (want + 1), z: layout.depth / 2 });
    for (const s of spots) {
      const p = new THREE.PointLight(0xffd9a6, 4.5, 14, 1.2);
      p.position.set(s.x, H - 0.9, s.z);
      group.add(p); lights.push(p); points.push(p);
    }
  }

  const setDaylight = (k: number): void => {
    const d = Number.isFinite(k) ? Math.min(1, Math.max(0, k)) : 1;
    hemi.intensity = lerp(hemiDay * 0.55, hemiDay, d);
    hemi.color.lerpColors(C_SKY_NIGHT, C_SKY_DAY, d);
    hemi.groundColor.lerpColors(C_GROUND_NIGHT, C_GROUND_DAY, d);
    sun.intensity = 0.9 * d;
    for (const p of points) { p.intensity = lerp(6.5, 4.5, d); p.color.lerpColors(C_LAMP_NIGHT, C_LAMP_DAY, d); }
    windowMat.color.lerpColors(C_WIN_NIGHT, C_WIN_DAY, d);
    ZONE.room.value.lerpColors(C_NIGHT_ROOM, C_WHITE, d);
    ZONE.corr.value.lerpColors(C_NIGHT_CORR, C_WHITE, d);
    ZONE.out.value.lerpColors(C_NIGHT_OUT, C_WHITE, d);
  };
  setDaylight(1);

  let disposed = false;
  return {
    group, colliders: floorColliderBoxes(floor, H), interactables: floorInteractables(layout, floorIndex, opts.owner ?? `dorm:${layout.dormId}`),
    lights, ceiling, drawCalls, triangles, setDaylight,
    dispose(): void {
      if (disposed) return;
      disposed = true;
      group.removeFromParent();
      for (const g of owned) g.dispose();
      for (const o of group.children) if ((o as THREE.InstancedMesh).isInstancedMesh) (o as THREE.InstancedMesh).dispose();
      for (const l of lights) l.dispose();
      windowMat.dispose();
      if (atlas.texture) { atlas.texture.dispose(); decalMat.dispose(); }
    },
  };
}
