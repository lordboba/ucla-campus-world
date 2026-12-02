// Where a rider steps off the bus — pure (unit tested in tests/busLanding.test.ts).
// The shelter (world/props.ts) stands 1.3–1.9 m behind the stop point, ±2 m wide, with its sign pole at
// local x = +2.4; the bus halts KERB_OFFSET in front of it. The rider steps off beside the shelter on the
// side without the pole, a little away from the kerb, and looks away from the road. When that spot is
// blocked (wall, fence, building, steep step), the next candidate is tried: further along the pavement,
// behind the shelter, then a ring around the stop.

import type { XZ } from '../../../shared/types.ts';

export interface Landing { x: number; z: number; /** avatar yaw (0 = north, + towards west), facing away from the road */ yaw: number; /** false: no free candidate, (x, z) is the stop itself */ free: boolean; }

/** Candidate offsets in the stop frame: [lateral (+ = sign pole side), back (+ = away from the road)]. */
export const LANDING_CANDIDATES: readonly (readonly [number, number])[] = (() => {
  const c: [number, number][] = [[-3, 0.3], [-3, 1.4], [3.4, 0.3], [-4.5, 0.6], [4.5, 0.6], [0, 3.2], [-3, 3.2], [3.4, 3.2], [-6, 0.5], [6, 0.5], [0, 5], [-3, -0.8], [3.4, -0.8]];
  for (const r of [6, 8, 11, 15]) for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2 + Math.PI; // start behind the stop
    const lat = Math.round(Math.sin(a) * r * 10) / 10, back = Math.round(-Math.cos(a) * r * 10) / 10;
    if (back < -1.5) continue; // never on the carriageway side
    c.push([lat, back]);
  }
  return c;
})();

/** Stop frame → world: `toRoad` is the unit vector from the stop towards the road (bus/path.ts BusPath.toRoad). */
export function stopFrameToWorld(stop: XZ, toRoad: XZ, lateral: number, back: number): XZ {
  const [nx, nz] = toRoad;
  // shelter local +x (pole side) in world = (nz, -nx); "back" = -toRoad
  return [stop[0] + nz * lateral - nx * back, stop[1] - nx * lateral - nz * back];
}

/**
 * Camera heading on arrival: along the pavement towards the shelter, turned a little AWAY from the road — W is
 * "forward" along the camera, and forward must not lead into the bus that just pulled in (fun review r1: holding
 * W for a few seconds after arriving walked the rider into the parked shuttle). The boom then reaches about
 * 1.5 m towards the kerb, which stays clear of the bus (its near side is KERB_OFFSET - 1.3 m from the stop line).
 */
export function arrivalCameraYaw(toRoad: XZ): number {
  const [nx, nz] = toRoad;
  const fx = nz - 0.3 * nx, fz = -nx - 0.3 * nz; // shelter-ward along the pavement, turned away from the road
  return Math.atan2(-fx, -fz);
}

/**
 * Facing on arrival: away from the road unless a wall stands within `reach` m in front, then along the pavement
 * (either way), then the first given yaw anyway. `blocked(x, z)`: a solid at that point. Yaw 0 = north (-z), + = west.
 */
export function clearFacing(x: number, z: number, yaws: readonly number[], blocked: (x: number, z: number) => boolean, reach = 3): number {
  for (const yaw of yaws) {
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    let clear = true;
    for (let d = 1; d <= reach; d += 1) if (blocked(x + fx * d, z + fz * d)) { clear = false; break; }
    if (clear) return yaw;
  }
  return yaws[0] ?? 0;
}

/** Yaw that faces away from the road. */
export function awayFromRoadYaw(toRoad: XZ): number { return Math.atan2(toRoad[0], toRoad[1]); }

/**
 * First free candidate. `isFree(x, z)` must say whether a standing player fits there (collider, buildings,
 * water, too steep ...). Falls back to the stop point itself (free: false) — callers then let the collider push out.
 */
export function chooseLanding(stop: XZ, toRoad: XZ, isFree: (x: number, z: number) => boolean): Landing {
  const yaw = awayFromRoadYaw(toRoad);
  for (const [lat, back] of LANDING_CANDIDATES) {
    const [x, z] = stopFrameToWorld(stop, toRoad, lat, back);
    if (isFree(x, z)) return { x, z, yaw, free: true };
  }
  return { x: stop[0], z: stop[1], yaw, free: false };
}

/**
 * Standard free-spot test for a scene: nothing solid within `radius` at ground height (the collider would not
 * move a circle placed there) and the ground does not jump by more than `maxStep` within that radius (no
 * landing on a wall top or the lip of a retaining wall).
 */
export function freeSpotTest(
  collider: { resolveCircle(pos: { x: number; z: number }, r: number, y: number): boolean } | null | undefined,
  groundAt: (x: number, z: number) => number,
  radius = 0.8, maxStep = 0.6,
): (x: number, z: number) => boolean {
  return (x, z) => {
    const y = groundAt(x, z);
    if (!Number.isFinite(y)) return false;
    if (collider) {
      const p = { x, z };
      if (collider.resolveCircle(p, radius, y)) return false;
      // a little higher too: kerbs and low walls the player could not stand in
      if (collider.resolveCircle(p, radius, y + 0.5)) return false;
    }
    for (const [dx, dz] of [[radius, 0], [-radius, 0], [0, radius], [0, -radius]] as const) {
      if (Math.abs(groundAt(x + dx, z + dz) - y) > maxStep) return false;
    }
    return true;
  };
}

/**
 * Players who spawn / arrive at the same point do not stand inside each other: a deterministic spot on a ring of
 * 1.2 - 2 m around `base`, chosen by `key` (the player id, else the name). The ring is walked from the key's own
 * angle until `isFree` accepts a spot; `base` itself when none of the 8 does.
 */
export function scatterSpot(base: XZ, key: string, isFree: (x: number, z: number) => boolean): XZ {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  h >>>= 0;
  const a0 = ((h % 3600) / 3600) * Math.PI * 2, r = 1.2 + (((h >>> 12) % 100) / 100) * 0.8;
  for (let k = 0; k < 8; k++) {
    const a = a0 + (k % 2 ? -1 : 1) * Math.ceil(k / 2) * (Math.PI / 4);
    const x = base[0] + Math.sin(a) * r, z = base[1] + Math.cos(a) * r;
    if (isFree(x, z)) return [x, z];
  }
  return [base[0], base[1]];
}
