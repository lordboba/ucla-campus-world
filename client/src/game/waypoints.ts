// Waypoint construction and the pure part of the guidance logic (unit tested in
// tests/gameplay.test.ts). A Waypoint (core/events.ts) always stores exterior
// coordinates: for a building or a classroom that is the entrance to use.

import type { Building, BusStop, Classroom, XZ, ZoneId } from '../../../shared/types.ts';
import type { Guide, Waypoint } from '../core/events.ts';

/** Radius (m) within which a free map waypoint counts as reached. */
export const ARRIVE_RADIUS = 5;
/** Within this distance of a building waypoint's door the guide says "press E". */
export const DOOR_RADIUS = 6;

export const ZONE_LABEL: Record<ZoneId, string> = { ucla: 'UCLA', rosebowl: 'the Rose Bowl', jrs: 'Jackie Robinson Stadium' };

/** Entrance of `b` nearest to (x, z); falls back to the centroid for buildings without entrances. */
export function nearestEntrance(b: Pick<Building, 'entrances' | 'centroid'>, x: number, z: number): XZ {
  let best: XZ = b.centroid, bestD = Infinity;
  for (const e of b.entrances) {
    const d = Math.hypot(e[0] - x, e[1] - z);
    if (d < bestD) { bestD = d; best = e; }
  }
  return best;
}

export function buildingWaypoint(b: Building, label: string, from: { x: number; z: number }, zone: ZoneId = 'ucla'): Waypoint {
  const e = nearestEntrance(b, from.x, from.z);
  return { x: e[0], z: e[1], label, zone, buildingId: b.id };
}

export function classroomWaypoint(c: Classroom, host: Building, from: { x: number; z: number }, floor: number = c.floor): Waypoint {
  const e = nearestEntrance(host, from.x, from.z);
  return { x: e[0], z: e[1], label: `${c.buildingName} ${c.room}`, zone: 'ucla', buildingId: host.id, classroomId: c.id, floor, room: c.room };
}

export function nearestBusStop(stops: readonly BusStop[], x: number, z: number): BusStop | null {
  let best: BusStop | null = null, bestD = Infinity;
  for (const s of stops) {
    const d = Math.hypot(s.pos[0] - x, s.pos[1] - z);
    if (d < bestD) { bestD = d; best = s; }
  }
  return best;
}

/**
 * Guidance step while the player is outdoors in zone `zone` at (x, z).
 * Another zone → the nearest bus stop; same zone → the waypoint itself (a door for buildings/rooms).
 */
export function outdoorGuide(w: Waypoint, x: number, z: number, zone: ZoneId, busStops: readonly BusStop[]): Guide {
  if (w.zone !== zone) {
    const stop = nearestBusStop(busStops, x, z);
    if (!stop) return { text: `${w.label} is at ${ZONE_LABEL[w.zone]} — take a bus`, x, y: 0, z, arrived: false };
    const d = Math.hypot(stop.pos[0] - x, stop.pos[1] - z);
    const at = d < DOOR_RADIUS;
    return {
      text: at ? `Ride the bus to ${ZONE_LABEL[w.zone]} (E at the stop) for ${w.label}` : `Bus to ${ZONE_LABEL[w.zone]} — nearest stop: ${stop.name}`,
      x: stop.pos[0], y: 0, z: stop.pos[1], arrived: false,
    };
  }
  const d = Math.hypot(w.x - x, w.z - z);
  if (w.buildingId) {
    const inside = w.classroomId ? `, then ${w.floor !== undefined ? `floor ${w.floor}, ` : ''}room ${w.room ?? ''}`.trimEnd() : '';
    return { text: d < DOOR_RADIUS ? `Enter here (E)${inside} — ${w.label}` : w.label, x: w.x, y: 0, z: w.z, arrived: false };
  }
  return { text: w.label, x: w.x, y: 0, z: w.z, arrived: d < ARRIVE_RADIUS };
}

/** Has the player reached the waypoint's final target? */
export function waypointReached(w: Waypoint, s: { zone: ZoneId; interior: string | null; room: string | null; x: number; z: number }): boolean {
  if (w.classroomId) return s.room === w.classroomId;
  if (w.buildingId) return s.interior === w.buildingId;
  return s.zone === w.zone && !s.interior && Math.hypot(w.x - s.x, w.z - s.z) < ARRIVE_RADIUS;
}

export function formatDistance(m: number): string {
  if (!Number.isFinite(m)) return '';
  return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.max(0, Math.round(m))} m`;
}
