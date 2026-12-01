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

/**
 * A building waypoint follows the walker round the building: when another entrance is at least `margin` metres
 * nearer than the one the waypoint stands on, that one is returned (else null). The margin keeps the target from
 * flipping back and forth half-way between two doors. (Fun review r1: the guide led to the door that was nearest
 * when the waypoint was made — or the building's first one — which is often the far side by the time one arrives.)
 */
export function nearerDoor(b: Pick<Building, 'entrances' | 'centroid'>, w: { x: number; z: number }, x: number, z: number, margin = 12): XZ | null {
  if (b.entrances.length < 2) return null;
  const e = nearestEntrance(b, x, z);
  if (e[0] === w.x && e[1] === w.z) return null;
  return Math.hypot(e[0] - x, e[1] - z) + margin <= Math.hypot(w.x - x, w.z - z) ? e : null;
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

// ---------------------------------------------------------------- stadium bowls: in and out through a tunnel (pure)
/** A gate tunnel of a stadium bowl: `a` = the inner end (at the field / cross-aisle), `b` = the mouth on the outside. */
export interface BowlTunnel { a: XZ; b: XZ; open?: boolean }

/** Is (x, z) inside the bowl? Judged against the tunnel whose direction from the centre (the origin) is closest. */
export function insideBowl(tunnels: readonly BowlTunnel[], x: number, z: number): boolean {
  const r = Math.hypot(x, z);
  if (r < 1e-6) return true;
  let best = -Infinity, rim = Infinity;
  for (const t of tunnels) {
    const rb = Math.hypot(t.b[0], t.b[1]);
    const dot = (t.b[0] * x + t.b[1] * z) / (rb * r);
    if (dot > best) { best = dot; rim = rb; }
  }
  return r < rim - 1;
}

/**
 * Walking between the outside of a bowl and its inside is only possible through a gate tunnel, so a straight line
 * to the target ends at a blank wall (fun review r1: the Rose Bowl quests). When the walker and the target are on
 * different sides, this returns the tunnel end to walk to first (the open tunnel with the shortest way round);
 * null when both are on the same side or there is no open tunnel.
 */
export function bowlVia(tunnels: readonly BowlTunnel[], target: { x: number; z: number }, x: number, z: number): { x: number; z: number; entering: boolean } | null {
  if (tunnels.length === 0) return null;
  const tin = insideBowl(tunnels, target.x, target.z), pin = insideBowl(tunnels, x, z);
  if (tin === pin) return null;
  let best: BowlTunnel | null = null, bd = Infinity;
  for (const t of tunnels) {
    if (t.open === false) continue;
    const near = pin ? t.a : t.b, far = pin ? t.b : t.a;
    const d = Math.hypot(near[0] - x, near[1] - z) + Math.hypot(far[0] - near[0], far[1] - near[1]) + Math.hypot(target.x - far[0], target.z - far[1]);
    if (d < bd) { bd = d; best = t; }
  }
  if (!best) return null;
  let p = pin ? best.a : best.b;
  if (pin) {
    // at the inner end or already in the tunnel: the next step is the mouth (the far end), not the spot one stands on
    const ex = best.b[0] - best.a[0], ez = best.b[1] - best.a[1], l2 = ex * ex + ez * ez || 1;
    const t = Math.max(0, Math.min(1, ((x - best.a[0]) * ex + (z - best.a[1]) * ez) / l2));
    if (Math.hypot(best.a[0] + ex * t - x, best.a[1] + ez * t - z) < 4) p = best.b;
  }
  return { x: p[0], z: p[1], entering: !pin };
}
