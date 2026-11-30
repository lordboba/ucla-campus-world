// Pure geometry helpers shared by the generator, validator, collider and mesh builder.

import type { DormDoor, DormFloor, DormFurniture, DormRect, DormRoom } from './types.ts';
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
