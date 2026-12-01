// Server-authoritative relocation rules. A player's position normally changes at walking / swinging speed
// (validation.ts isTeleport: 60 m/s). Changes of space (zone / interior) used to be exempt from that check, which
// let a client claim any interior for a second and reappear anywhere. Now a move that is larger than the speed limit
// allows is accepted only when it is one of:
//   (a) a BUS ride: boarding ('bus:ride' interior, client/src/bus) within BOARD_M of a real bus stop of the zone the
//       player is in, and stepping off within ARRIVE_M of a real bus stop of the destination zone;
//   (b) a DOOR: leaving a building the player entered at its door (within DOOR_M of one of its mapped entrances, or
//       of its footprint when it has none) at one of that building's entrances. Dorms are buildings. Anything else
//       that ends outdoors — the tunnels (interior 'tunnels': entered and left at access nodes, but walked in
//       between), an off-campus site opened from the directory (Clark Library: the player returns to where they
//       stood), a building reached through the tunnels — must be within reach of the player's last outdoor position
//       at the speed limit for the time that has passed (plus DOOR_M). Entering an interior never needs approval:
//       it gives the player no outdoor position;
//   (c) an explicit TELEPORT (state frame flagged tp: 1 — the map's double-click teleport and the test helpers):
//       accepted anywhere outdoors, at most TELEPORT_BURST per TELEPORT_WINDOW_MS, and recorded
//       (Conn.lastTeleportAt) so that quest / time-trial runs containing one are not leaderboard-eligible.
// Everything else is ignored (the roster keeps the last accepted state; the client keeps reporting). A refused move
// inside one zone becomes acceptable once enough time has passed to have covered it at the speed limit; a refused
// zone change after ZONE_HOP_M at that speed (15 s) — counted as a teleport — so no client is stuck for ever.
// Pure: no I/O, no clock (the hub passes `now`); world data comes in through WorldAnchors (worldAnchors.ts).
import type { ZoneId } from '../../shared/types.ts';
import { LIMITS } from './validation.ts';

export type XZ = readonly [number, number];

/** What the rules need to know about the published world (client/public/world/<zone>.json, tunnels.json). */
export interface WorldAnchors {
  /** Bus stop positions of a zone; null when the zone's data is not available (then stops are not checked). */
  stops(zone: ZoneId): ReadonlyArray<XZ> | null;
  /**
   * A building of the zone by Building.id: its entrance points and footprint bounds; null when unknown.
   * `enterable`: THE ENTERABLE RULE (shared/importance.ts) — false for a building the game offers no door or interior
   * for (an interior entry into it is refused); undefined when the rule's data is not loaded (not checked).
   */
  building(zone: ZoneId, id: string): { entrances: ReadonlyArray<XZ>; bbox: readonly [number, number, number, number]; enterable?: boolean } | null;
}

export const RELOCATION = {
  rideInterior: 'bus:ride',
  /** Boarding: metres from a stop (the client serves a stop while the player is within 95 m of it). */
  boardM: 120,
  /** Stepping off: metres from the destination stop (the landing spot is chosen on free ground next to it). */
  arriveM: 45,
  /** Doors: metres from an entrance point (door frame + stand-off, re-seated markers, wide portals). */
  doorM: 45,
  /** A zone change counts as this many metres for the "enough time has passed" rule (15 s at the speed limit). */
  zoneHopM: 900,
  teleportBurst: 3,
  teleportWindowMs: 10_000,
} as const;

export interface Fix { zone: ZoneId; x: number; z: number; at: number }
export interface SpaceState { zone: ZoneId; interior: string | null; p: readonly [number, number, number] }

/** Per-connection memory of the rules. */
export interface RelocationMemory {
  /** Last accepted OUTDOOR position. */
  fix: Fix | null;
  /** Building the player is in and entered at its own door (leaving at one of its entrances is a door move). */
  doorInterior: string | null;
  /** The accepted 'bus:ride' was boarded at a stop (or paid for as a teleport). */
  boarded: boolean;
}

export type Verdict =
  /** accepted; `teleport`: an explicit / fallback teleport (not eligible for quest credit) */
  | { ok: true; kind: 'enter' | 'enter-door' | 'board' | 'bus' | 'door' | 'reach' | 'teleport'; teleport: boolean }
  | { ok: false; reason: string };

const near = (pts: ReadonlyArray<XZ>, x: number, z: number, r: number): boolean => {
  for (const p of pts) if (Math.hypot(p[0] - x, p[1] - z) <= r) return true;
  return false;
};

/**
 * HOOK for the "important buildings only" door rule (another change set): which buildings can be entered at all.
 * Today every mapped building counts; plug the shared predicate in here (it is asked before a door move is granted,
 * so a building that has no door any more cannot be used to leave through one of its entrances).
 */
export let isEnterableBuilding: (zone: ZoneId, id: string) => boolean = () => true;
export function setEnterableBuildingRule(rule: (zone: ZoneId, id: string) => boolean): void { isEnterableBuilding = rule; }

/** Is (x, z) at a door of building `id`: within `r` of an entrance, or of the footprint bounds when it has none. */
export function atBuilding(world: WorldAnchors, zone: ZoneId, id: string, x: number, z: number, r: number): boolean {
  const b = world.building(zone, id);
  if (!b || !isEnterableBuilding(zone, id)) return false;
  if (b.entrances.length) return near(b.entrances, x, z, r);
  const [x0, x1, z0, z1] = b.bbox;
  return x >= x0 - r && x <= x1 + r && z >= z0 - r && z <= z1 + r;
}

/** Could the player have covered the way from their last outdoor position at the speed limit? */
export function withinReach(fix: Fix | null, zone: ZoneId, x: number, z: number, now: number, allowance = 0): boolean {
  if (!fix) return false;
  const d = fix.zone === zone ? Math.hypot(x - fix.x, z - fix.z) : RELOCATION.zoneHopM;
  return d <= (LIMITS.maxSpeed * Math.max(0, now - fix.at)) / 1000 + LIMITS.speedSlack + (fix.zone === zone ? allowance : 0);
}

/**
 * Judge a change of space prev -> next (zone or interior differs). `teleport()` is asked only when the move is not
 * covered by the bus / door / reach rules and the frame is flagged as an explicit teleport: it consumes one teleport
 * from the player's allowance and says whether there was one. On an accepted verdict the caller applies
 * `applyVerdict` to the memory.
 */
export function judgeSpaceChange(prev: SpaceState, next: SpaceState, mem: RelocationMemory, world: WorldAnchors, now: number, flagged: boolean, teleport: () => boolean): Verdict {
  const RIDE = RELOCATION.rideInterior;
  const tp = (reason: string): Verdict => (flagged && teleport() ? { ok: true, kind: 'teleport', teleport: true } : { ok: false, reason });
  if (next.interior !== null) {
    if (next.interior === RIDE) {
      // (a) boarding: outdoors, at a stop of this zone
      if (prev.interior === null && prev.zone === next.zone) {
        const stops = world.stops(prev.zone);
        if (!stops || near(stops, prev.p[0], prev.p[2], RELOCATION.boardM)) return { ok: true, kind: 'board', teleport: false };
      }
      return tp('boarding away from a bus stop');
    }
    // a building of this zone that is exterior only (the enterable rule) has no interior to be in — not even as a teleport
    if (world.building(next.zone, next.interior)?.enterable === false) return { ok: false, reason: 'not an enterable building' };
    // entering a building / the tunnels / a site: no outdoor position is gained. At its own door (from outdoors,
    // standing at it) the way back out of any of its entrances is a door move; a flagged entry from elsewhere (test
    // helpers) is paid for as a teleport and treated the same
    if (prev.interior === null && prev.zone === next.zone && atBuilding(world, next.zone, next.interior, prev.p[0], prev.p[2], RELOCATION.doorM)) return { ok: true, kind: 'enter-door', teleport: false };
    if (flagged && teleport()) return { ok: true, kind: 'teleport', teleport: true };
    return { ok: true, kind: 'enter', teleport: false };
  }
  const x = next.p[0], z = next.p[2];
  if (prev.interior === RIDE) {
    // (a) stepping off at a stop of the destination zone
    const stops = world.stops(next.zone);
    if (mem.boarded && (!stops || near(stops, x, z, RELOCATION.arriveM))) return { ok: true, kind: 'bus', teleport: false };
  } else if (prev.interior !== null && prev.zone === next.zone) {
    // (b) out of the door of the building that was entered at its door
    if (mem.doorInterior === prev.interior && atBuilding(world, next.zone, prev.interior, x, z, RELOCATION.doorM)) return { ok: true, kind: 'door', teleport: false };
    // tunnels, sites, buildings reached another way: where the player could have got to meanwhile
    if (withinReach(mem.fix, next.zone, x, z, now, RELOCATION.doorM)) return { ok: true, kind: 'reach', teleport: false };
  }
  // (c) explicit teleport, else the slow way out: enough time has passed (a zone change this way is a teleport)
  if (flagged && teleport()) return { ok: true, kind: 'teleport', teleport: true };
  if (withinReach(mem.fix, next.zone, x, z, now)) return { ok: true, kind: 'reach', teleport: mem.fix!.zone !== next.zone || prev.interior === RIDE };
  return { ok: false, reason: prev.interior === RIDE ? 'bus arrival away from a bus stop' : prev.zone !== next.zone ? 'zone change without a bus ride' : 'left an interior away from its entrance' };
}

/** Update the memory for an accepted change of space (call before the outdoor fix is refreshed). */
export function applyVerdict(mem: RelocationMemory, next: SpaceState, v: Extract<Verdict, { ok: true }>): void {
  if (next.interior === null) { mem.doorInterior = null; mem.boarded = false; return; }
  if (next.interior === RELOCATION.rideInterior) { mem.boarded = v.kind === 'board' || v.kind === 'teleport'; mem.doorInterior = null; return; }
  mem.boarded = false;
  mem.doorInterior = v.kind === 'enter-door' || v.kind === 'teleport' ? next.interior : null;
}
