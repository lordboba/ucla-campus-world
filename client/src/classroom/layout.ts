// Capacity-driven room layouts (pure: no three.js / DOM). A layout is derived
// only from the classroom record (id, capacity, type) or — for the generic
// rooms of buildings without classroom data — from the door key and its kind,
// so every client builds the identical room.
//
// Room-local coordinates (metres):
//   x across the room, 0 = centre line, width W  → x in [-W/2, W/2]
//   z from the front (teaching) wall z = 0 to the back wall z = D; the door is in the back wall
//   y up; tiered halls rise towards the back (see groundAt)

import type { Classroom } from '../../../shared/types.ts';
import type { GenericKind } from '../interior/plan.ts';
import { hash32 } from '../interior/plan.ts';

export type LayoutKind = 'auditorium' | 'desks' | 'seminar' | 'pods' | 'horseshoe' | 'landmark' | GenericKind;
/** Number of finish palettes (floor / accent colours) RoomScene knows; RoomLayout.style indexes them. */
export const ROOM_STYLES = 4;

export interface Seat { x: number; y: number; z: number; /** rotation.y of the chair; 0 = facing the front wall (-z). */ rot: number; }
export interface FurnitureBox { x: number; y: number; z: number; sx: number; sy: number; sz: number; color: string; }
export interface SolidRect { minX: number; maxX: number; minZ: number; maxZ: number; bottom: number; top: number; }

export interface RoomLayout {
  kind: LayoutKind;
  width: number; depth: number; height: number;
  /** Number of seats laid out (= published capacity when known). */
  capacity: number;
  /** False when the registrar / DTS publish no capacity and a plausible one was derived from the id. */
  capacityKnown: boolean;
  seats: Seat[];
  /** Small tables in front of each seat ('desks' layout). */
  desks: Seat[];
  /** Tables, lectern, shelves, sofas ... */
  boxes: FurnitureBox[];
  /** Furniture the player cannot walk through. */
  solids: SolidRect[];
  /** Tiered seating: storey r covers z in [z0 + r*rowDepth, z0 + (r+1)*rowDepth) at height r*rise; behind the last row the landing is at rows*rise. */
  tiers: { z0: number; rowDepth: number; rise: number; rows: number } | null;
  /** Has a lectern + board (teaching rooms). */
  teaching: boolean;
  boardWidth: number;
  /** Where the player appears after coming through the door (faces the front). */
  spawn: { x: number; z: number };
  /** Finish palette index (0 .. ROOM_STYLES-1); 0 = the standard look. Rooms without published data vary it by id. */
  style: number;
}

const r2 = (v: number): number => Math.round(v * 100) / 100;
export const MAX_TIER_RISE = 2.6; // keeps everybody in one "storey" for the 3 m visibility rule

/** Capacity used for the layout: the published one, or 16–48 derived from the id. */
export function effectiveCapacity(c: Pick<Classroom, 'id' | 'capacity'>): { capacity: number; known: boolean } {
  if (c.capacity && c.capacity > 0) return { capacity: Math.min(Math.round(c.capacity), 1200), known: true };
  return { capacity: 16 + (hash32(c.id) % 33), known: false };
}

export function layoutKindFor(capacity: number, type: string | undefined): 'auditorium' | 'desks' | 'seminar' {
  const t = (type ?? '').toLowerCase();
  if (t.includes('auditor') || capacity >= 100) return capacity >= 40 ? 'auditorium' : 'desks';
  if ((t.includes('seminar') && capacity <= 34) || capacity <= 20) return 'seminar';
  return 'desks';
}

/** Floor height at (x, z) for a layout (0 everywhere unless tiered). */
export function layoutGroundAt(l: Pick<RoomLayout, 'tiers'>, _x: number, z: number): number {
  const t = l.tiers;
  if (!t) return 0;
  const r = Math.floor((z - t.z0) / t.rowDepth);
  return (r < 0 ? 0 : r > t.rows ? t.rows : r) * t.rise;
}

/** Split `n` seats of one row into blocks separated by aisles; returns the x of every seat and the row width. */
function rowXs(n: number, pitch: number, aisle: number): { xs: number[]; blocks: [number, number][]; width: number } {
  const sizes = n >= 14 ? [Math.floor(n / 4), n - 2 * Math.floor(n / 4), Math.floor(n / 4)] : n >= 6 ? [Math.ceil(n / 2), Math.floor(n / 2)] : [n];
  const width = n * pitch + (sizes.length - 1) * aisle;
  const xs: number[] = [], blocks: [number, number][] = [];
  let x = -width / 2;
  for (const s of sizes) {
    blocks.push([x, x + s * pitch]);
    for (let i = 0; i < s; i++) xs.push(r2(x + (i + 0.5) * pitch));
    x += s * pitch + aisle;
  }
  return { xs, blocks, width };
}

function empty(kind: LayoutKind, width: number, depth: number, height: number): RoomLayout {
  return {
    kind, width: r2(width), depth: r2(depth), height, capacity: 0, capacityKnown: false, seats: [], desks: [], boxes: [], solids: [],
    tiers: null, teaching: false, boardWidth: 0, spawn: { x: 0, z: r2(depth - 2.0) }, style: 0,
  };
}

function lectern(l: RoomLayout, x: number, z: number): void {
  l.boxes.push({ x, y: 0.55, z, sx: 0.7, sy: 1.1, sz: 0.5, color: '#6b4a2e' }, { x, y: 1.13, z: z + 0.03, sx: 0.8, sy: 0.06, sz: 0.6, color: '#3d2a1a' });
  l.solids.push({ minX: x - 0.4, maxX: x + 0.4, minZ: z - 0.3, maxZ: z + 0.3, bottom: 0, top: 1.2 });
}

function auditorium(cap: number): RoomLayout {
  const perRow = Math.max(8, Math.min(32, Math.round(Math.sqrt(cap * 1.8))));
  const rows = Math.ceil(cap / perRow);
  const pitch = 0.58, aisle = 1.3, rowDepth = 1.0, front = 5.2;
  const { xs, blocks, width } = rowXs(perRow, pitch, aisle);
  const rise = r2(Math.min(0.3, MAX_TIER_RISE / rows));
  const l = empty('auditorium', width + 2 * 1.4, front + rows * rowDepth + 3.0, r2(rows * rise + 4.4));
  l.tiers = { z0: front, rowDepth, rise, rows };
  let left = cap;
  for (let r = 0; r < rows && left > 0; r++) {
    const y = r2(r * rise), z = r2(front + r * rowDepth + 0.55);
    const n = Math.min(perRow, left);
    // a short last row is centred
    const off = Math.floor((perRow - n) / 2);
    for (let i = 0; i < n; i++) l.seats.push({ x: xs[off + i], y, z, rot: 0 });
    left -= n;
    for (const [a, b] of blocks) l.solids.push({ minX: r2(a), maxX: r2(b), minZ: r2(z - 0.3), maxZ: r2(z + 0.3), bottom: y, top: r2(y + 0.95) });
  }
  l.teaching = true; l.boardWidth = r2(Math.min(l.width - 4, 9));
  lectern(l, -Math.min(2.4, l.width / 4), 2.4);
  l.boxes.push({ x: 1.2, y: 0.4, z: 2.5, sx: 2.6, sy: 0.8, sz: 0.8, color: '#4a4f57' }); // demonstration bench
  l.solids.push({ minX: -0.1, maxX: 2.5, minZ: 2.1, maxZ: 2.9, bottom: 0, top: 0.8 });
  return l;
}

function desks(cap: number): RoomLayout {
  const perRow = Math.max(3, Math.min(12, Math.round(Math.sqrt(cap * 1.5))));
  const rows = Math.ceil(cap / perRow);
  const pitch = 0.95, aisle = 1.2, rowDepth = 1.4, front = 3.8;
  const { xs, blocks, width } = rowXs(perRow, pitch, aisle);
  const l = empty('desks', Math.max(6.5, width + 2 * 1.2), front + rows * rowDepth + 2.7, 3.4);
  let left = cap;
  for (let r = 0; r < rows && left > 0; r++) {
    const z = r2(front + r * rowDepth + 0.7);
    const n = Math.min(perRow, left), off = Math.floor((perRow - n) / 2);
    for (let i = 0; i < n; i++) {
      l.seats.push({ x: xs[off + i], y: 0, z, rot: 0 });
      l.desks.push({ x: xs[off + i], y: 0, z: r2(z - 0.55), rot: 0 });
    }
    left -= n;
    for (const [a, b] of blocks) l.solids.push({ minX: r2(a), maxX: r2(b), minZ: r2(z - 0.85), maxZ: r2(z + 0.3), bottom: 0, top: 0.9 });
  }
  l.teaching = true; l.boardWidth = r2(Math.min(l.width - 2.6, 6));
  lectern(l, -Math.min(1.8, l.width / 4), 1.7);
  return l;
}

function seminar(cap: number, teaching = true): RoomLayout {
  const foot = cap >= 8 ? (cap % 2 === 0 ? 2 : 1) : cap % 2;
  const sides = (cap - foot) / 2;
  const pitch = 0.74, tableW = 1.5, front = 2.9;
  const len = Math.max(1.6, sides * pitch);
  const l = empty('seminar', Math.max(6.4, tableW + 2 * 2.3), front + len + 3.5, 3.1);
  for (let i = 0; i < sides; i++) {
    const z = r2(front + (i + 0.5) * (len / Math.max(1, sides)));
    l.seats.push({ x: -(tableW / 2 + 0.38), y: 0, z, rot: -Math.PI / 2 }, { x: tableW / 2 + 0.38, y: 0, z, rot: Math.PI / 2 });
  }
  for (let i = 0; i < foot; i++) l.seats.push({ x: r2((i - (foot - 1) / 2) * 0.72), y: 0, z: r2(front + len + 0.4), rot: 0 });
  l.boxes.push({ x: 0, y: 0.72, z: r2(front + len / 2), sx: tableW, sy: 0.08, sz: len, color: '#8a623c' }, { x: 0, y: 0.34, z: r2(front + len / 2), sx: tableW * 0.5, sy: 0.68, sz: len * 0.8, color: '#5a4028' });
  l.solids.push({ minX: -(tableW / 2 + 0.6), maxX: tableW / 2 + 0.6, minZ: front - 0.05, maxZ: r2(front + len + (foot ? 0.65 : 0.05)), bottom: 0, top: 0.9 });
  l.teaching = teaching; l.boardWidth = teaching ? r2(Math.min(l.width - 2.8, 3.6)) : 0;
  return l;
}

/** Collaborative room: square tables of four ("pods") in a grid; a short last pod is filled front-first. */
function pods(cap: number): RoomLayout {
  const n = Math.ceil(cap / 4);
  const cols = Math.max(2, Math.min(4, Math.round(Math.sqrt(n * 1.3))));
  const rows = Math.ceil(n / cols);
  const pitchX = 3.2, pitchZ = 3.1, front = 3.6, T = 1.1;
  const l = empty('pods', Math.max(7.2, cols * pitchX + 1.6), front + rows * pitchZ + 2.2, 3.3);
  let left = cap;
  for (let i = 0; i < n && left > 0; i++) {
    const c = i % cols, r = Math.floor(i / cols);
    const x = r2((c - (cols - 1) / 2) * pitchX), z = r2(front + r * pitchZ + pitchZ / 2 - 0.4);
    l.boxes.push({ x, y: 0.72, z, sx: T, sy: 0.06, sz: T, color: '#c9b48f' }, { x, y: 0.35, z, sx: 0.12, sy: 0.7, sz: 0.12, color: '#4a4f57' });
    const around: Seat[] = [
      { x, y: 0, z: r2(z + T / 2 + 0.32), rot: 0 }, { x, y: 0, z: r2(z - T / 2 - 0.32), rot: Math.PI },
      { x: r2(x - T / 2 - 0.32), y: 0, z, rot: -Math.PI / 2 }, { x: r2(x + T / 2 + 0.32), y: 0, z, rot: Math.PI / 2 },
    ];
    const k = Math.min(4, left);
    for (let j = 0; j < k; j++) l.seats.push(around[j]);
    left -= k;
    l.solids.push({ minX: r2(x - T / 2 - 0.55), maxX: r2(x + T / 2 + 0.55), minZ: r2(z - T / 2 - 0.55), maxZ: r2(z + T / 2 + 0.55), bottom: 0, top: 0.9 });
  }
  l.teaching = true; l.boardWidth = r2(Math.min(l.width - 2.6, 5));
  lectern(l, -Math.min(2.2, l.width / 4), 1.5);
  return l;
}

/** Discussion room: a U of tables open towards the board, seats on the outside. */
function horseshoe(cap: number): RoomLayout {
  const base = Math.max(3, Math.min(8, Math.round(cap / 4)));     // seats along the closed (back) end
  const side = Math.ceil((cap - base) / 2);                         // seats along each arm
  const pitch = 0.78, tD = 0.6, front = 3.4;
  const armLen = Math.max(1.6, side * pitch), inner = base * pitch; // inner width of the U
  const l = empty('horseshoe', Math.max(6.8, inner + 2 * (tD + 0.9) + 2.2), front + armLen + tD + 3.2, 3.2);
  const ax = inner / 2 + tD / 2, backZ = front + armLen + tD / 2;
  let left = cap;
  for (let i = 0; i < side && left > 0; i++) {
    const z = r2(front + (i + 0.5) * (armLen / side));
    l.seats.push({ x: r2(-ax - tD / 2 - 0.34), y: 0, z, rot: -Math.PI / 2 }); left--;
    if (left > 0) { l.seats.push({ x: r2(ax + tD / 2 + 0.34), y: 0, z, rot: Math.PI / 2 }); left--; }
  }
  for (let i = 0; i < base && left > 0; i++, left--) l.seats.push({ x: r2((i - (base - 1) / 2) * pitch), y: 0, z: r2(backZ + tD / 2 + 0.34), rot: 0 });
  for (const sx of [-ax, ax]) l.boxes.push({ x: r2(sx), y: 0.72, z: r2(front + armLen / 2), sx: tD, sy: 0.07, sz: r2(armLen), color: '#8a623c' }, { x: r2(sx), y: 0.34, z: r2(front + armLen / 2), sx: 0.08, sy: 0.68, sz: r2(armLen * 0.9), color: '#5a4028' });
  l.boxes.push({ x: 0, y: 0.72, z: r2(backZ), sx: r2(inner + 2 * tD), sy: 0.07, sz: tD, color: '#8a623c' }, { x: 0, y: 0.34, z: r2(backZ), sx: r2(inner), sy: 0.68, sz: 0.08, color: '#5a4028' });
  for (const sx of [-ax, ax]) l.solids.push({ minX: r2(sx - tD / 2 - (sx < 0 ? 0.6 : 0.05)), maxX: r2(sx + tD / 2 + (sx > 0 ? 0.6 : 0.05)), minZ: front - 0.05, maxZ: r2(front + armLen), bottom: 0, top: 0.9 });
  l.solids.push({ minX: r2(-ax - tD / 2 - 0.6), maxX: r2(ax + tD / 2 + 0.6), minZ: r2(front + armLen), maxZ: r2(backZ + tD / 2 + 0.6), bottom: 0, top: 0.9 });
  l.teaching = true; l.boardWidth = r2(Math.min(l.width - 2.8, 4.2));
  lectern(l, 0, 1.6);
  return l;
}

/**
 * Variant of a classroom WITHOUT a published capacity (370 rooms): the arrangement and the finish palette are
 * picked from the room id, so neighbouring rooms differ but every client builds the same one. Labs keep rows.
 */
export function unknownRoomVariant(c: Pick<Classroom, 'id' | 'type'>, capacity: number): { kind: 'desks' | 'seminar' | 'pods' | 'horseshoe'; style: number } {
  const h = hash32(`variant|${c.id}`), t = (c.type ?? '').toLowerCase();
  const style = (h >>> 8) % ROOM_STYLES;
  if (t.includes('lab') || t.includes('studio')) return { kind: capacity >= 24 ? 'pods' : 'desks', style };
  if (capacity <= 20) return { kind: h % 2 ? 'seminar' : 'horseshoe', style };
  const pickKind = (['desks', 'pods', 'horseshoe', 'desks', 'pods'] as const)[h % 5];
  return { kind: pickKind === 'horseshoe' && capacity > 30 ? 'desks' : pickKind, style };
}

function finish(l: RoomLayout, known: boolean): RoomLayout {
  l.capacity = l.seats.length; l.capacityKnown = known;
  return l;
}

/** Layout of a real classroom. seats.length === capacity (published, or derived when unknown). */
export function classroomLayout(c: Pick<Classroom, 'id' | 'capacity' | 'type'>): RoomLayout {
  const { capacity, known } = effectiveCapacity(c);
  if (!known) {
    // no published capacity: a deterministic variant instead of one identical stand-in room
    const v = unknownRoomVariant(c, capacity);
    const l = v.kind === 'pods' ? pods(capacity) : v.kind === 'horseshoe' ? horseshoe(capacity) : v.kind === 'seminar' ? seminar(capacity) : desks(capacity);
    l.style = v.style;
    return finish(l, false);
  }
  const kind = layoutKindFor(capacity, c.type);
  return finish(kind === 'auditorium' ? auditorium(capacity) : kind === 'seminar' ? seminar(capacity) : desks(capacity), known);
}

/** Layout of a generic (non-classroom) room; deterministic in its door key. */
export function genericLayout(key: string, kind: GenericKind): RoomLayout {
  const h = hash32(key);
  if (kind === 'meeting') { const l = seminar(6 + (h % 4) * 2, false); l.kind = 'meeting'; return finish(l, false); }
  if (kind === 'study') { const l = desks(8 + (h % 3) * 4); l.kind = 'study'; l.teaching = false; l.boardWidth = 0; l.boxes.length = 0; l.solids = l.solids.filter((s) => s.top < 1); return finish(l, false); }
  const l = empty(kind, 6.4 + (h % 3) * 0.8, 7.6 + ((h >>> 3) % 3) * 0.8, 3);
  const W = l.width, D = l.depth;
  const solid = (b: FurnitureBox): void => { l.boxes.push(b); l.solids.push({ minX: b.x - b.sx / 2, maxX: b.x + b.sx / 2, minZ: b.z - b.sz / 2, maxZ: b.z + b.sz / 2, bottom: 0, top: b.y + b.sy / 2 }); };
  if (kind === 'office') {
    const n = 2 + (h % 2);
    for (let i = 0; i < n; i++) {
      const x = -W / 2 + 1.3 + i * ((W - 2.6) / Math.max(1, n - 1));
      solid({ x: r2(x), y: 0.37, z: 1.3, sx: 1.4, sy: 0.74, sz: 0.7, color: '#8a623c' });
      l.boxes.push({ x: r2(x), y: 0.97, z: 1.15, sx: 0.55, sy: 0.36, sz: 0.05, color: '#1c2430' });
      l.seats.push({ x: r2(x), y: 0, z: 2.1, rot: 0 });
    }
    solid({ x: r2(W / 2 - 0.3), y: 1.0, z: r2(D / 2), sx: 0.4, sy: 2.0, sz: 2.4, color: '#6f5236' });
  } else if (kind === 'lounge' || kind === 'unit') {
    solid({ x: r2(-W / 2 + 0.55), y: 0.4, z: r2(D / 2), sx: 0.9, sy: 0.8, sz: 2.4, color: '#2d5f8a' });
    solid({ x: 0.4, y: 0.22, z: r2(D / 2), sx: 0.8, sy: 0.44, sz: 1.3, color: '#7a5a3a' });
    if (kind === 'unit') {
      solid({ x: r2(W / 2 - 1.0), y: 0.3, z: 1.2, sx: 1.6, sy: 0.6, sz: 2.1, color: '#c9ccd4' });
      l.boxes.push({ x: r2(W / 2 - 1.0), y: 0.68, z: 0.5, sx: 1.4, sy: 0.16, sz: 0.5, color: '#f2f2f2' });
      solid({ x: r2(-W / 2 + 0.8), y: 1.0, z: 0.4, sx: 1.4, sy: 2.0, sz: 0.6, color: '#6f5236' });
    } else {
      solid({ x: r2(W / 2 - 0.55), y: 0.4, z: r2(D / 2), sx: 0.9, sy: 0.8, sz: 2.4, color: '#c69214' });
      solid({ x: 0, y: 0.5, z: 0.4, sx: 2.2, sy: 1.0, sz: 0.5, color: '#4a4f57' });
    }
  } else { // shop / storage: shelf rows (+ a counter for shops)
    const rows = 2 + (h % 2);
    for (let i = 0; i < rows; i++) {
      const x = -W / 2 + 1.2 + i * ((W - 2.4) / Math.max(1, rows - 1));
      solid({ x: r2(x), y: 0.9, z: 3.1, sx: 0.5, sy: 1.8, sz: 3.0, color: kind === 'shop' ? '#d9d2c0' : '#7b8087' });
    }
    if (kind === 'shop') solid({ x: 0, y: 0.5, z: 0.6, sx: 2.4, sy: 1.0, sz: 0.6, color: '#2774ae' });
  }
  return finish(l, false);
}
