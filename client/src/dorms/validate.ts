// Pure layout checks + room graph. Used by the unit tests, the harness (badge) and available to
// the integrator's automated sweeps. validateLayout() returns human-readable problems (empty = OK).

import type { DormFloor, DormLayout, DormRect, DormRoom } from './types.ts';
import { WALL_T } from './types.ts';
import { desksOf, sleepsOf } from './furnitureKinds.ts';
import { doorInside, doorsOfRoom, furnitureIsSolid, furnitureRect, pointInRect, rectContains, rectsOverlap } from './geom.ts';

/** Node key of a room in the building graph. */
export const roomKey = (floor: number, roomId: string): string => `${floor}:${roomId}`;

/** Adjacency over the whole building: doors within a floor, stairs/elevator between floors. */
export function buildRoomGraph(layout: DormLayout): Map<string, Set<string>> {
  const g = new Map<string, Set<string>>();
  const link = (a: string, b: string): void => {
    if (!g.has(a)) g.set(a, new Set()); if (!g.has(b)) g.set(b, new Set());
    g.get(a)!.add(b); g.get(b)!.add(a);
  };
  const byConnector = new Map<string, string[]>();
  for (const fl of layout.floors) {
    for (const r of fl.rooms) if (!g.has(roomKey(fl.index, r.id))) g.set(roomKey(fl.index, r.id), new Set());
    for (const d of fl.doors) if (d.a !== 'outside') link(roomKey(fl.index, d.a), roomKey(fl.index, d.b));
    for (const c of fl.connectors) {
      const l = byConnector.get(c.id) ?? [];
      l.push(roomKey(fl.index, c.roomId)); byConnector.set(c.id, l);
    }
  }
  for (const nodes of byConnector.values()) for (let i = 1; i < nodes.length; i++) link(nodes[i - 1], nodes[i]);
  return g;
}

/** Keys of every room reachable from the entrance (the room behind the exit door). */
export function reachableRooms(layout: DormLayout): Set<string> {
  const g = buildRoomGraph(layout);
  const exit = layout.floors[0].doors.find((d) => d.id === layout.exitDoorId);
  const seen = new Set<string>();
  if (!exit) return seen;
  const queue = [roomKey(0, exit.b)];
  seen.add(queue[0]);
  while (queue.length) {
    const n = queue.pop()!;
    for (const m of g.get(n) ?? []) if (!seen.has(m)) { seen.add(m); queue.push(m); }
  }
  return seen;
}

/**
 * Can a player (circle of `radius`) walk between all doors of the room without leaving it?
 * Grid flood fill against the walls and solid furniture.
 */
export function roomWalkable(floor: DormFloor, room: DormRoom, radius = 0.4): boolean {
  const doors = doorsOfRoom(floor, room.id);
  if (doors.length < 2) {
    // single door: just require the spawn spot to be free
    return standable(room, room.spawn.x, room.spawn.z, radius);
  }
  const cell = 0.1, r = room.rect;
  const inset = WALL_T / 2 + radius - 0.02;
  const x0 = r.x0 + inset, z0 = r.z0 + inset;
  const nx = Math.max(1, Math.floor((r.x1 - inset - x0) / cell) + 1), nz = Math.max(1, Math.floor((r.z1 - inset - z0) / cell) + 1);
  const blocked = new Uint8Array(nx * nz);
  for (const f of room.furniture) {
    if (!furnitureIsSolid(f)) continue;
    const b = furnitureRect(f);
    const i0 = Math.max(0, Math.ceil((b.x0 - radius - x0) / cell)), i1 = Math.min(nx - 1, Math.floor((b.x1 + radius - x0) / cell));
    const j0 = Math.max(0, Math.ceil((b.z0 - radius - z0) / cell)), j1 = Math.min(nz - 1, Math.floor((b.z1 + radius - z0) / cell));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const px = x0 + i * cell, pz = z0 + j * cell;
      const dx = Math.max(b.x0 - px, 0, px - b.x1), dz = Math.max(b.z0 - pz, 0, pz - b.z1);
      if (dx * dx + dz * dz < radius * radius) blocked[j * nx + i] = 1;
    }
  }
  const cellOf = (x: number, z: number): number => {
    const i = Math.min(nx - 1, Math.max(0, Math.round((x - x0) / cell))), j = Math.min(nz - 1, Math.max(0, Math.round((z - z0) / cell)));
    return j * nx + i;
  };
  const starts = doors.map((d) => { const p = doorInside(room, d, inset + 0.05); return cellOf(p.x, p.z); });
  if (starts.some((s) => blocked[s])) return false;
  const seen = new Uint8Array(nx * nz);
  const stack = [starts[0]];
  seen[starts[0]] = 1;
  while (stack.length) {
    const c = stack.pop()!;
    const i = c % nx, j = (c - i) / nx;
    if (i > 0 && !seen[c - 1] && !blocked[c - 1]) { seen[c - 1] = 1; stack.push(c - 1); }
    if (i < nx - 1 && !seen[c + 1] && !blocked[c + 1]) { seen[c + 1] = 1; stack.push(c + 1); }
    if (j > 0 && !seen[c - nx] && !blocked[c - nx]) { seen[c - nx] = 1; stack.push(c - nx); }
    if (j < nz - 1 && !seen[c + nx] && !blocked[c + nx]) { seen[c + nx] = 1; stack.push(c + nx); }
  }
  return starts.every((s) => seen[s]);
}

function standable(room: DormRoom, x: number, z: number, radius: number): boolean {
  const r = room.rect, m = WALL_T / 2 + radius - 0.02;
  if (x < r.x0 + m || x > r.x1 - m || z < r.z0 + m || z > r.z1 - m) return false;
  for (const f of room.furniture) {
    if (!furnitureIsSolid(f)) continue;
    const b = furnitureRect(f);
    const dx = Math.max(b.x0 - x, 0, x - b.x1), dz = Math.max(b.z0 - z, 0, z - b.z1);
    if (dx * dx + dz * dz < radius * radius) return false;
  }
  return true;
}

function onEdge(r: DormRect, axis: 'x' | 'z', x: number, z: number, half: number): boolean {
  const e = 2e-3;
  if (axis === 'x') return (Math.abs(z - r.z0) < e || Math.abs(z - r.z1) < e) && x - half >= r.x0 - e && x + half <= r.x1 + e;
  return (Math.abs(x - r.x0) < e || Math.abs(x - r.x1) < e) && z - half >= r.z0 - e && z + half <= r.z1 + e;
}

export interface ValidateOptions { /** Skip the (slower) per-room walkability flood fill. */ skipWalkable?: boolean; }

export function validateLayout(layout: DormLayout, opts: ValidateOptions = {}): string[] {
  const issues: string[] = [];
  const bad = (m: string): void => { if (issues.length < 200) issues.push(m); };
  const ids = new Set<string>();
  const numbers = new Set<number>();
  if (!layout.floors.length) bad('no floors');
  for (const fl of layout.floors) {
    const tag = `${layout.dormId} F${fl.level}`;
    const byId = new Map<string, DormRoom>();
    let area = 0;
    for (const room of fl.rooms) {
      if (ids.has(room.id)) bad(`${tag}: duplicate room id ${room.id}`);
      ids.add(room.id); byId.set(room.id, room);
      const r = room.rect;
      if (!(r.x1 - r.x0 > 0.9 && r.z1 - r.z0 > 0.9)) bad(`${tag}: room ${room.id} is degenerate`);
      if (!rectContains(fl.bbox, r, 1e-3)) bad(`${tag}: room ${room.id} outside the floor plate`);
      area += (r.x1 - r.x0) * (r.z1 - r.z0);
      if (room.floor !== fl.index) bad(`${tag}: room ${room.id} has floor ${room.floor}`);
    }
    for (let i = 0; i < fl.rooms.length; i++) for (let j = i + 1; j < fl.rooms.length; j++) {
      if (rectsOverlap(fl.rooms[i].rect, fl.rooms[j].rect, 1e-3)) bad(`${tag}: rooms ${fl.rooms[i].id} and ${fl.rooms[j].id} overlap`);
    }
    const plate = (fl.bbox.x1 - fl.bbox.x0) * (fl.bbox.z1 - fl.bbox.z0);
    if (Math.abs(area - plate) > 0.05) bad(`${tag}: rooms cover ${area.toFixed(2)} of ${plate.toFixed(2)} m²`);
    for (const d of fl.doors) {
      const b = byId.get(d.b);
      if (!b) { bad(`${tag}: door ${d.id} enters unknown room ${d.b}`); continue; }
      if (!onEdge(b.rect, d.axis, d.x, d.z, d.width / 2)) bad(`${tag}: door ${d.id} is not on a wall of ${d.b}`);
      if (d.a === 'outside') {
        if (d.kind !== 'exit') bad(`${tag}: door ${d.id} leads outside but is not an exit`);
        const onPlate = d.axis === 'x' ? (Math.abs(d.z - fl.bbox.z0) < 1e-3 || Math.abs(d.z - fl.bbox.z1) < 1e-3) : (Math.abs(d.x - fl.bbox.x0) < 1e-3 || Math.abs(d.x - fl.bbox.x1) < 1e-3);
        if (!onPlate) bad(`${tag}: exit ${d.id} is not on the exterior wall`);
      } else {
        const a = byId.get(d.a);
        if (!a) bad(`${tag}: door ${d.id} starts in unknown room ${d.a}`);
        else if (!onEdge(a.rect, d.axis, d.x, d.z, d.width / 2)) bad(`${tag}: door ${d.id} is not on a wall of ${d.a}`);
      }
      if (d.width < 0.95) bad(`${tag}: door ${d.id} is only ${d.width} m wide`);
    }
    for (const room of fl.rooms) {
      const solid: DormRect[] = [];
      let sleeps = 0;
      for (const f of room.furniture) {
        const fr = furnitureRect(f);
        if (!rectContains(room.rect, fr, 1e-6)) bad(`${tag}: ${f.kind} sticks out of ${room.id}`);
        if ((f.y ?? 0) + f.h > layout.ceilingHeight + 1e-6) bad(`${tag}: ${f.kind} in ${room.id} pokes through the ceiling`);
        sleeps += sleepsOf(f.kind);
        if (!furnitureIsSolid(f)) continue;
        for (const o of solid) if (rectsOverlap(fr, o, 1e-4)) bad(`${tag}: furniture overlap in ${room.id} (${f.kind})`);
        solid.push(fr);
      }
      if (sleeps !== room.beds) bad(`${tag}: ${room.id} sleeps ${sleeps}, designed for ${room.beds}`);
      if (!pointInRect(room.rect, room.spawn.x, room.spawn.z)) bad(`${tag}: spawn of ${room.id} is outside the room`);
      else if (!standable(room, room.spawn.x, room.spawn.z, 0.4) && room.kind !== 'corridor') bad(`${tag}: spawn of ${room.id} is blocked`);
      if (!opts.skipWalkable && !roomWalkable(fl, room)) bad(`${tag}: ${room.id} (${room.kind}) is not walkable between its doors`);
    }
    for (const u of fl.units) {
      if (numbers.has(u.number)) bad(`${tag}: duplicate room number ${u.number}`);
      numbers.add(u.number);
      if (Math.floor(u.number / 100) !== fl.level) bad(`${tag}: room number ${u.number} does not match the floor`);
      const rooms = u.roomIds.map((id) => byId.get(id)).filter((r): r is DormRoom => !!r);
      if (rooms.length !== u.roomIds.length) bad(`${tag}: unit ${u.id} references missing rooms`);
      const beds = rooms.reduce((s, r) => s + r.beds, 0);
      if (beds !== u.occupancy) bad(`${tag}: unit ${u.number} has ${beds} beds for occupancy ${u.occupancy}`);
    }
    for (const c of fl.connectors) {
      const room = byId.get(c.roomId);
      if (!room) bad(`${tag}: connector ${c.id} has no room`);
      else if (!standable(room, c.x, c.z, 0.4)) bad(`${tag}: connector ${c.id} spot is blocked`);
    }
    if (fl.connectors.length < 3) bad(`${tag}: expected 2 stairs + elevator, found ${fl.connectors.length} connectors`);
  }
  // vertical alignment of stairs / elevator
  const f0 = layout.floors[0];
  if (f0) for (const fl of layout.floors) for (const c of fl.connectors) {
    const c0 = f0.connectors.find((k) => k.id === c.id);
    if (!c0 || Math.abs(c0.x - c.x) > 1e-3 || Math.abs(c0.z - c.z) > 1e-3) bad(`${layout.dormId} F${fl.level}: connector ${c.id} does not line up with the ground floor`);
  }
  const reach = reachableRooms(layout);
  for (const fl of layout.floors) for (const r of fl.rooms) {
    if (!reach.has(roomKey(fl.index, r.id))) bad(`${layout.dormId} F${fl.level}: ${r.id} is unreachable from the entrance`);
  }
  return issues;
}

/** Desk places (desks + loft beds) in a set of rooms. */
export function countDesks(rooms: DormRoom[]): number {
  let n = 0;
  for (const r of rooms) for (const f of r.furniture) n += desksOf(f.kind);
  return n;
}
export function countKind(rooms: DormRoom[], kind: string): number {
  let n = 0;
  for (const r of rooms) for (const f of r.furniture) if (f.kind === kind) n++;
  return n;
}
