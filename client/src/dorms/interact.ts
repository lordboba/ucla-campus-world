// Pure: the interactables of one floor (exit, plaque, stairs up/down, elevator) and the
// room list / teleport targets used by automated sweeps.

import type { DormLayout, DormRoomKind } from './types.ts';
import { doorInside } from './geom.ts';
import { venueSpots } from './venues.ts';

/** Structurally compatible with player/interaction.ts `Interactable`. */
export interface DormInteractable {
  id: string;
  kind: 'dorm:exit' | 'dorm:plaque' | 'dorm:stairs' | 'dorm:elevator' | 'dorm:venue';
  x: number; z: number;
  radius: number;
  prompt: string;
  owner: string;
  data: DormInteractData;
}
export type DormInteractData =
  | { type: 'exit'; dormId: string }
  | { type: 'plaque'; dormId: string }
  | { type: 'stairs'; dormId: string; connectorId: string; toFloor: number }
  | { type: 'elevator'; dormId: string; connectorId: string; floors: number }
  | { type: 'venue'; dormId: string; venueId: string; name: string };

export function floorLabel(index: number): string { return index === 0 ? 'ground floor' : `floor ${index + 1}`; }

export function floorInteractables(layout: DormLayout, floorIndex: number, owner: string): DormInteractable[] {
  const fl = layout.floors[floorIndex];
  const out: DormInteractable[] = [];
  if (!fl) return out;
  const base = `${owner}:f${floorIndex}`;
  if (floorIndex === layout.entrance.floor) {
    const exit = fl.doors.find((d) => d.id === layout.exitDoorId);
    const lobby = exit && fl.rooms.find((r) => r.id === exit.b);
    if (exit && lobby) {
      const p = doorInside(lobby, exit, 0.5);
      out.push({ id: `${base}:exit`, kind: 'dorm:exit', x: p.x, z: p.z, radius: 1.6, prompt: `Leave ${layout.plaque.shortName ?? layout.name}`, owner, data: { type: 'exit', dormId: layout.dormId } });
    }
  }
  if (floorIndex === layout.plaque.floor) {
    out.push({ id: `${base}:plaque`, kind: 'dorm:plaque', x: layout.plaque.x, z: layout.plaque.z, radius: 1.1, prompt: `Read the plaque`, owner, data: { type: 'plaque', dormId: layout.dormId } });
  }
  if (floorIndex === 0) {
    for (const v of venueSpots(layout)) out.push({ id: `${base}:venue:${v.venue.id}`, kind: 'dorm:venue', x: v.sx, z: v.sz, radius: 1.4, prompt: `Enter ${v.venue.name}`, owner, data: { type: 'venue', dormId: layout.dormId, venueId: v.venue.id, name: v.venue.name } });
  }
  const n = layout.floors.length;
  for (const c of fl.connectors) {
    if (c.kind === 'stairs') {
      // two spots side by side: left = up, right = down (relative to someone walking in)
      const rx = Math.cos(c.yaw), rz = -Math.sin(c.yaw);
      const fx = -Math.sin(c.yaw), fz = -Math.cos(c.yaw);
      if (floorIndex + 1 < n) out.push({ id: `${base}:${c.id}:up`, kind: 'dorm:stairs', x: c.x - rx * 0.55 + fx * 0.5, z: c.z - rz * 0.55 + fz * 0.5, radius: 0.9, prompt: `Stairs up to ${floorLabel(floorIndex + 1)}`, owner, data: { type: 'stairs', dormId: layout.dormId, connectorId: c.id, toFloor: floorIndex + 1 } });
      if (floorIndex > 0) out.push({ id: `${base}:${c.id}:down`, kind: 'dorm:stairs', x: c.x + rx * 0.55 + fx * 0.5, z: c.z + rz * 0.55 + fz * 0.5, radius: 0.9, prompt: `Stairs down to ${floorLabel(floorIndex - 1)}`, owner, data: { type: 'stairs', dormId: layout.dormId, connectorId: c.id, toFloor: floorIndex - 1 } });
    } else if (n > 1) {
      const fx = -Math.sin(c.yaw), fz = -Math.cos(c.yaw);
      out.push({ id: `${base}:${c.id}`, kind: 'dorm:elevator', x: c.x + fx * 1.0, z: c.z + fz * 1.0, radius: 1.5, prompt: 'Call the elevator', owner, data: { type: 'elevator', dormId: layout.dormId, connectorId: c.id, floors: n } });
    }
  }
  return out;
}

export interface DormRoomTarget {
  roomId: string;
  floor: number;
  kind: DormRoomKind;
  label: string;
  number?: number;
  /** Free standing spot inside the room and the yaw looking into it. */
  x: number; z: number; yaw: number;
}

/** Every room of the building with a safe standing spot (teleport target), in floor order. */
export function listEnterableRooms(layout: DormLayout): DormRoomTarget[] {
  const out: DormRoomTarget[] = [];
  for (const fl of layout.floors) for (const r of fl.rooms) {
    out.push({ roomId: r.id, floor: fl.index, kind: r.kind, label: r.label, number: r.number, x: r.spawn.x, z: r.spawn.z, yaw: r.spawn.yaw });
  }
  return out;
}
