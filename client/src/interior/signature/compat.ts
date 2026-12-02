// Adapter: a compiled signature layout as an interior/plan.ts InteriorPlan, so the
// InteriorSystem API (locate, floor picker, findDoor, guidance, describe) keeps
// working unchanged for signature buildings.

import type { Building } from '../../../../shared/types.ts';
import { floorLabel, type DoorSlot, type ExitDoor, type FloorPlan, type InteriorPlan } from '../plan.ts';
import { classroomSubtitle } from './author.ts';
import { yawOf, type Vec2 } from './geom.ts';
import type { SignatureWorld } from './nav.ts';
import type { EntranceRec, SignatureLayout } from './types.ts';

export interface FloorAnchor { floor: number; x: number; y: number; z: number; yaw: number }

const short = (f: number): string => (f >= 1 ? String(f) : String.fromCharCode(65 - f));

/** Where the elevator panel puts the player on each storey: the lift spot, else the end of a stair arriving there, else a space centre. */
export function floorAnchors(L: SignatureLayout): FloorAnchor[] {
  const floors = [...new Set(L.spaces.map((s) => s.floor))].sort((a, b) => a - b);
  const byId = new Map(L.spaces.map((s) => [s.id, s]));
  return floors.map((floor) => {
    const lift = L.lifts.find((l) => byId.get(l.space)?.floor === floor);
    if (lift) return { floor, x: lift.at[0], y: lift.y, z: lift.at[1], yaw: lift.yaw };
    const entr = L.entrances.find((e) => byId.get(e.space)?.floor === floor);
    if (entr) return { floor, x: entr.at[0] + entr.inward[0] * 1.6, y: entr.y, z: entr.at[1] + entr.inward[1] * 1.6, yaw: yawOf(entr.inward as Vec2) };
    for (const st of L.stairs) {
      if (byId.get(st.to)?.floor === floor) {
        const d = st.length + 1.0;
        return { floor, x: st.start[0] + st.dir[0] * d, y: st.topY, z: st.start[1] + st.dir[1] * d, yaw: yawOf(st.dir) };
      }
      if (byId.get(st.from)?.floor === floor) {
        return { floor, x: st.start[0] - st.dir[0] * 1.0, y: st.baseY, z: st.start[1] - st.dir[1] * 1.0, yaw: yawOf([-st.dir[0], -st.dir[1]]) };
      }
    }
    const s = L.spaces.find((x) => x.floor === floor && x.hud) ?? L.spaces.find((x) => x.floor === floor)!;
    let cx = 0, cz = 0;
    for (const p of s.pts) { cx += p[0]; cz += p[1]; }
    return { floor, x: cx / s.pts.length, y: s.y, z: cz / s.pts.length, yaw: 0 };
  });
}

/** Where somebody who came in by an entrance stands at least / at most (m inside the door, along its inward normal). */
export const ENTRY_NEAR = 1.6, ENTRY_FAR = 3.4;
/**
 * Where a player who came in by entrance `e` stands: inside the door, facing INTO the building along the door's
 * inward normal. The orbit camera sits behind the avatar, i.e. between it and the door, and is squeezed in by the
 * closed door (nav.ts buildCollider) — so the player stands as far in as the level floor straight ahead of the door
 * is free (up to ENTRY_FAR), which leaves the camera room inside with the avatar in view. Without a world: ENTRY_NEAR.
 */
export function entrySpawn(e: EntranceRec, world?: Pick<SignatureWorld, 'surfaces' | 'collider'>): { x: number; y: number; z: number; yaw: number } {
  let d = ENTRY_NEAR;
  if (world) {
    const p = { x: 0, z: 0 };
    for (let k = ENTRY_NEAR + 0.2; k <= ENTRY_FAR + 1e-6; k += 0.2) {
      // room for the avatar and half a metre more in front of it, on the door's own floor (no step, no other space's level)
      const free = [k, k + 0.5].every((f) => {
        p.x = e.at[0] + e.inward[0] * f; p.z = e.at[1] + e.inward[1] * f;
        const g = world.surfaces.ground(p.x, p.z, e.y + 0.05);
        return !!g && Math.abs(g.h - e.y) < 0.03 && !world.collider.resolveCircle(p, 0.45, e.y + 0.02);
      });
      if (!free) break;
      d = k;
    }
  }
  return { x: e.at[0] + e.inward[0] * d, y: e.y, z: e.at[1] + e.inward[1] * d, yaw: yawOf(e.inward as Vec2) };
}

/** `world`: the compiled collision / floors (nav.ts buildWorld) — entry points then use the free room inside each door (entrySpawn). */
export function toInteriorPlan(L: SignatureLayout, building?: Pick<Building, 'entrances'>, world?: Pick<SignatureWorld, 'surfaces' | 'collider'>): InteriorPlan {
  const byId = new Map(L.spaces.map((s) => [s.id, s]));
  const anchors = floorAnchors(L);
  const lo = anchors[0]?.floor ?? 1, hi = anchors[anchors.length - 1]?.floor ?? 1;
  const entry = byId.get(L.entrances[0]?.space ?? '')?.floor ?? lo;
  const floors: FloorPlan[] = [];
  for (let f = lo; f <= hi; f++) {
    const a = anchors.find((x) => x.floor === f) ?? anchors.find((x) => x.floor === entry) ?? anchors[0];
    const doors: DoorSlot[] = L.doors.filter((d) => d.floor === f).map((d, index) => {
      const s = byId.get(d.space)!, k = s.wallT + 0.85;
      return {
        key: d.classroom.id, kind: 'classroom', classroomId: d.classroom.id, label: d.classroom.room, sub: classroomSubtitle(d.classroom), floor: f, side: 1, index,
        x: d.at[0], z: d.at[1], out: { x: d.at[0] + d.normal[0] * k, y: d.y, z: d.at[1] + d.normal[1] * k, yaw: yawOf(d.normal) },
      };
    });
    floors.push({
      floor: f, label: L.floorLabels[f] ?? floorLabel(f), short: short(f), y: a.y, x0: 0, x1: 0, doors, classroomCount: doors.length,
      stairs: { x: a.x, z: a.z }, elevator: { x: a.x, z: a.z }, hasLobby: f === entry,
    });
  }
  const exits: ExitDoor[] = L.entrances.map((e, index) => ({
    index, entranceIndex: e.entrances[0] ?? index, x: e.at[0], z: e.at[1],
    spawn: entrySpawn(e, world),
  }));
  const nEnt = Math.max(building?.entrances.length ?? 0, ...L.entrances.flatMap((e) => e.entrances.map((i) => i + 1)), 1);
  const entranceMap: number[] = [];
  for (let i = 0; i < nEnt; i++) {
    const explicit = L.entrances.findIndex((e) => e.entrances.includes(i));
    entranceMap.push(explicit >= 0 ? explicit : exits.length ? i % exits.length : 0);
  }
  return {
    buildingId: L.buildingId, title: L.title, seed: 0, entryFloor: entry, floors, lobby: { depth: 0, width: 0 }, exits, corridorWidth: 0,
    classroomCount: L.doors.length, procedural: false, signature: L.key, entranceMap,
  };
}
