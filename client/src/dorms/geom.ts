// Pure geometry helpers shared by the generator, validator, collider and mesh builder.

import type { DormDoor, DormFloor, DormFurniture, DormRect, DormRoom, DormRoomKind } from './types.ts';
import { WALL_T } from './types.ts';
import { FURNITURE } from './furnitureKinds.ts';

export const r3 = (v: number): number => Math.round(v * 1000) / 1000;

export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
/** Deterministic integer hash of a few integers (seed mixing). */
export function hashInts(...v: number[]): number {
  let h = 0x9e3779b9;
  for (const x of v) { h ^= x + 0x7f4a7c15 + (h << 6) + (h >>> 2); h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d); h ^= h >>> 12; }
  return h >>> 0;
}
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function rectW(r: DormRect): number { return r.x1 - r.x0; }
export function rectD(r: DormRect): number { return r.z1 - r.z0; }
export function rectsOverlap(a: DormRect, b: DormRect, eps = 1e-4): boolean {
  return a.x0 < b.x1 - eps && b.x0 < a.x1 - eps && a.z0 < b.z1 - eps && b.z0 < a.z1 - eps;
}
export function rectContains(outer: DormRect, inner: DormRect, eps = 1e-4): boolean {
  return inner.x0 >= outer.x0 - eps && inner.x1 <= outer.x1 + eps && inner.z0 >= outer.z0 - eps && inner.z1 <= outer.z1 + eps;
}
export function pointInRect(r: DormRect, x: number, z: number, eps = 0): boolean {
  return x >= r.x0 - eps && x <= r.x1 + eps && z >= r.z0 - eps && z <= r.z1 + eps;
}

/** True when the yaw is an odd number of quarter turns (footprint w/d swap). */
export function quarterTurned(rot: number): boolean { return (Math.round(rot / (Math.PI / 2)) & 1) === 1; }

/** Axis-aligned footprint of a furniture item. */
export function furnitureRect(f: DormFurniture): DormRect {
  const q = quarterTurned(f.rot);
  const hw = (q ? f.d : f.w) / 2, hd = (q ? f.w : f.d) / 2;
  return { x0: f.x - hw, x1: f.x + hw, z0: f.z - hd, z1: f.z + hd };
}
export function furnitureIsSolid(f: DormFurniture): boolean { return FURNITURE[f.kind].solid; }

export type Side = 'N' | 'S' | 'W' | 'E';
export const OPPOSITE: Record<Side, Side> = { N: 'S', S: 'N', W: 'E', E: 'W' };

/** Which wall of `room` the door is on (the door must lie on the room's boundary). */
export function doorSide(room: DormRoom, door: DormDoor): Side {
  const r = room.rect;
  if (door.axis === 'x') return Math.abs(door.z - r.z0) <= Math.abs(door.z - r.z1) ? 'N' : 'S';
  return Math.abs(door.x - r.x0) <= Math.abs(door.x - r.x1) ? 'W' : 'E';
}

/** Point `dist` metres inside `room` from the door centre, and the yaw looking into the room. */
export function doorInside(room: DormRoom, door: DormDoor, dist: number): { x: number; z: number; yaw: number } {
  switch (doorSide(room, door)) {
    case 'N': return { x: door.x, z: door.z + dist, yaw: Math.PI };
    case 'S': return { x: door.x, z: door.z - dist, yaw: 0 };
    case 'W': return { x: door.x + dist, z: door.z, yaw: -Math.PI / 2 };
    default: return { x: door.x - dist, z: door.z, yaw: Math.PI / 2 };
  }
}

/**
 * Clear floor in front of a door on the `room` side (furniture keep-outs): the full opening to a
 * shallow depth plus, for wide cased openings, a 1 m deep walking lane through the middle.
 */
export function doorKeepouts(room: DormRoom, door: DormDoor): DormRect[] {
  const side = doorSide(room, door);
  const mk = (hw: number, depth: number): DormRect => {
    switch (side) {
      case 'N': return { x0: door.x - hw, x1: door.x + hw, z0: door.z, z1: door.z + depth };
      case 'S': return { x0: door.x - hw, x1: door.x + hw, z0: door.z - depth, z1: door.z };
      case 'W': return { x0: door.x, x1: door.x + depth, z0: door.z - hw, z1: door.z + hw };
      default: return { x0: door.x - depth, x1: door.x, z0: door.z - hw, z1: door.z + hw };
    }
  };
  const hw = door.width / 2 + 0.1;
  if (door.kind === 'exit') return [mk(hw, 1.5)];
  if (door.kind === 'open') return [mk(hw, 0.55), mk(Math.min(hw, 0.6), 1.0)];
  return [mk(hw, 1.0)];
}

/** Thin strips along the wall on both sides of every door opening of `room` (wall-mounted decor keeps off them). */
export function doorBands(room: DormRoom, doors: DormDoor[]): DormRect[] {
  const out: DormRect[] = [];
  for (const d of doors) {
    const hw = d.width / 2 + 0.12, depth = 0.4;
    switch (doorSide(room, d)) {
      case 'N': out.push({ x0: d.x - hw, x1: d.x + hw, z0: d.z, z1: d.z + depth }); break;
      case 'S': out.push({ x0: d.x - hw, x1: d.x + hw, z0: d.z - depth, z1: d.z }); break;
      case 'W': out.push({ x0: d.x, x1: d.x + depth, z0: d.z - hw, z1: d.z + hw }); break;
      default: out.push({ x0: d.x - depth, x1: d.x, z0: d.z - hw, z1: d.z + hw });
    }
  }
  return out;
}

// ---------------------------------------------------------------- windows

/** Rooms that get windows on the exterior wall (and, for suites, on the wall facing the open-air walkway). */
export const WINDOW_ROOMS = new Set<DormRoomKind>(['bedroom', 'ra', 'living', 'lounge', 'study', 'dining', 'kitchen', 'laundry', 'stairs']);

export interface WindowSpan {
  /** Direction the wall runs and its fixed coordinate. */
  axis: 'x' | 'z'; c: number;
  /** +1 / −1: direction from the wall into the room. */
  face: 1 | -1;
  a0: number; a1: number;
  /** Sill / head heights. */
  y0: number; y1: number;
  /** The other side of this wall is the open-air walkway (visible from outside). */
  gallery: boolean;
}

/**
 * Windows of a room (pure; shared by the furniture placer — elevated beds never stand in front of one — and the
 * mesh builder). Exterior plate walls get evenly spaced windows; a wall shared with an open-air walkway
 * (suites) gets one window kept clear of the wall's doors.
 */
export function roomWindows(floor: DormFloor, room: DormRoom): WindowSpan[] {
  if (!WINDOW_ROOMS.has(room.kind)) return [];
  const r = room.rect, bb = floor.bbox, e = 1e-3;
  const edges: { axis: 'x' | 'z'; c: number; face: 1 | -1; a: number; b: number; gallery: boolean }[] = [];
  if (Math.abs(r.z0 - bb.z0) < e) edges.push({ axis: 'x', c: r.z0, face: 1, a: r.x0, b: r.x1, gallery: false });
  if (Math.abs(r.z1 - bb.z1) < e) edges.push({ axis: 'x', c: r.z1, face: -1, a: r.x0, b: r.x1, gallery: false });
  // end rooms: windows on the long facade only (one window wall keeps a corner free for a bunk / loft)
  if (!edges.length && Math.abs(r.x0 - bb.x0) < e) edges.push({ axis: 'z', c: r.x0, face: 1, a: r.z0, b: r.z1, gallery: false });
  if (!edges.length && Math.abs(r.x1 - bb.x1) < e) edges.push({ axis: 'z', c: r.x1, face: -1, a: r.z0, b: r.z1, gallery: false });
  if (room.kind === 'living' || room.kind === 'bedroom') {
    for (const g of floor.rooms) {
      if (g.kind !== 'gallery') continue;
      const a = Math.max(r.x0, g.rect.x0), b = Math.min(r.x1, g.rect.x1);
      if (b - a < 1.8) continue;
      if (Math.abs(r.z1 - g.rect.z0) < e) edges.push({ axis: 'x', c: r.z1, face: -1, a, b, gallery: true });
      if (Math.abs(r.z0 - g.rect.z1) < e) edges.push({ axis: 'x', c: r.z0, face: 1, a, b, gallery: true });
    }
  }
  const out: WindowSpan[] = [];
  for (const ed of edges) {
    const len = ed.b - ed.a;
    if (len < 1.8) continue;
    const holes = floor.doors.filter((d) => d.axis === ed.axis && Math.abs((d.axis === 'x' ? d.z : d.x) - ed.c) < e)
      .map((d) => { const t = d.axis === 'x' ? d.x : d.z; return [t - d.width / 2 - 0.2, t + d.width / 2 + 0.2] as const; });
    if (ed.gallery) {
      // one window in the longest stretch of wall between door openings
      const cuts = [[ed.a + 0.25, ed.b - 0.25] as [number, number]];
      let free = cuts;
      for (const [h0, h1] of holes) free = free.flatMap(([p, q]) => (h1 <= p || h0 >= q ? [[p, q] as [number, number]] : [[p, h0] as [number, number], [h1, q] as [number, number]].filter(([u, v]) => v - u > 0.05)));
      const best = free.sort((u, v) => (v[1] - v[0]) - (u[1] - u[0]))[0];
      if (!best || best[1] - best[0] < 1.0) continue;
      const ww = Math.min(1.5, best[1] - best[0] - 0.2), mid = (best[0] + best[1]) / 2;
      out.push({ axis: ed.axis, c: ed.c, face: ed.face, a0: mid - ww / 2, a1: mid + ww / 2, y0: 0.95, y1: 2.15, gallery: true });
      continue;
    }
    const n = Math.max(1, Math.round(len / 4.2));
    // narrow rooms get a narrower window so a bed fits in each corner beside it
    const ww = Math.min(1.7, len / n - 1.0, Math.max(0.9, len - 2.3));
    for (let i = 0; i < n; i++) {
      const mid = ed.a + (len * (i + 0.5)) / n;
      const a0 = mid - ww / 2, a1 = mid + ww / 2;
      if (holes.some(([h0, h1]) => a1 > h0 && a0 < h1)) continue;
      out.push({ axis: ed.axis, c: ed.c, face: ed.face, a0, a1, y0: 0.95, y1: 2.15, gallery: false });
    }
  }
  return out;
}

/** Floor area in front of a window (elevated beds — bunks, lofts — may not stand there). */
export function windowZone(w: WindowSpan, depth = 1.2): DormRect {
  const a0 = w.a0 - 0.05, a1 = w.a1 + 0.05;
  if (w.axis === 'x') return w.face > 0 ? { x0: a0, x1: a1, z0: w.c, z1: w.c + depth } : { x0: a0, x1: a1, z0: w.c - depth, z1: w.c };
  return w.face > 0 ? { x0: w.c, x1: w.c + depth, z0: a0, z1: a1 } : { x0: w.c - depth, x1: w.c, z0: a0, z1: a1 };
}

export function doorsOfRoom(floor: DormFloor, roomId: string): DormDoor[] {
  return floor.doors.filter((d) => d.a === roomId || d.b === roomId);
}

// ---------------------------------------------------------------- walls

export interface WallSeg {
  /** Direction the wall runs. */
  axis: 'x' | 'z';
  /** Fixed coordinate (z for axis 'x', x for axis 'z'). */
  c: number;
  /** Extent along the axis. */
  a: number; b: number;
  /** On the outline of the floor plate. */
  exterior: boolean;
}

function unionIntervals(list: [number, number][]): [number, number][] {
  list.sort((p, q) => p[0] - q[0]);
  const out: [number, number][] = [];
  for (const [a, b] of list) {
    const last = out[out.length - 1];
    if (last && a <= last[1] + 1e-4) { if (b > last[1]) last[1] = b; } else out.push([a, b]);
  }
  return out;
}
function subtractIntervals(list: [number, number][], holes: [number, number][]): [number, number][] {
  let cur = list;
  for (const [ha, hb] of holes) {
    const next: [number, number][] = [];
    for (const [a, b] of cur) {
      if (hb <= a || ha >= b) { next.push([a, b]); continue; }
      if (ha - a > 1e-3) next.push([a, ha]);
      if (b - hb > 1e-3) next.push([hb, b]);
    }
    cur = next;
  }
  return cur;
}

/**
 * Wall centre-lines of a floor: every room edge, merged, minus door openings.
 * `solidExit` keeps the wall closed across 'exit' doors (used for collision: the exit is an interactable).
 */
export function computeWalls(floor: DormFloor, solidExit = false): WallSeg[] {
  const lines = new Map<string, [number, number][]>();
  const push = (axis: 'x' | 'z', c: number, a: number, b: number): void => {
    const k = `${axis}:${r3(c)}`;
    const l = lines.get(k);
    if (l) l.push([a, b]); else lines.set(k, [[a, b]]);
  };
  for (const room of floor.rooms) {
    const r = room.rect;
    push('x', r.z0, r.x0, r.x1); push('x', r.z1, r.x0, r.x1);
    push('z', r.x0, r.z0, r.z1); push('z', r.x1, r.z0, r.z1);
  }
  const holes = new Map<string, [number, number][]>();
  for (const d of floor.doors) {
    if (solidExit && d.kind === 'exit') continue;
    const k = d.axis === 'x' ? `x:${r3(d.z)}` : `z:${r3(d.x)}`;
    const t = d.axis === 'x' ? d.x : d.z;
    const l = holes.get(k);
    const iv: [number, number] = [t - d.width / 2, t + d.width / 2];
    if (l) l.push(iv); else holes.set(k, [iv]);
  }
  const bb = floor.bbox;
  const out: WallSeg[] = [];
  for (const [k, list] of lines) {
    const axis = k[0] as 'x' | 'z';
    const c = Number(k.slice(2));
    const exterior = axis === 'x' ? (Math.abs(c - bb.z0) < 1e-3 || Math.abs(c - bb.z1) < 1e-3) : (Math.abs(c - bb.x0) < 1e-3 || Math.abs(c - bb.x1) < 1e-3);
    for (const [a, b] of subtractIntervals(unionIntervals(list), holes.get(k) ?? [])) out.push({ axis, c, a, b, exterior });
  }
  return out;
}

// ---------------------------------------------------------------- collision boxes

export interface ColliderBox { x0: number; z0: number; x1: number; z1: number; bottom: number; top: number; kind: 'wall' | 'furniture'; }

/** Everything solid on a floor as axis-aligned boxes (walls 0.12 m thick, solid furniture). */
export function floorColliderBoxes(floor: DormFloor, ceiling = 2.7): ColliderBox[] {
  const out: ColliderBox[] = [];
  const t = WALL_T / 2;
  for (const w of computeWalls(floor, true)) {
    if (w.axis === 'x') out.push({ x0: w.a, x1: w.b, z0: w.c - t, z1: w.c + t, bottom: 0, top: ceiling, kind: 'wall' });
    else out.push({ x0: w.c - t, x1: w.c + t, z0: w.a, z1: w.b, bottom: 0, top: ceiling, kind: 'wall' });
  }
  for (const room of floor.rooms) {
    for (const f of room.furniture) {
      if (!furnitureIsSolid(f)) continue;
      const r = furnitureRect(f);
      out.push({ x0: r.x0, x1: r.x1, z0: r.z0, z1: r.z1, bottom: f.y ?? 0, top: (f.y ?? 0) + f.h, kind: 'furniture' });
    }
  }
  return out;
}
