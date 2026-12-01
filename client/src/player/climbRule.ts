// The on-foot climb rule (pure, unit tested; shared by the built-in walker in controller.ts and the traversal
// simulation, so indoors-style walking and the outdoor simulation refuse exactly the same slopes).
//
// Terrain following: a move is refused when the ground rises by more than MAX_CLIMB over the last CLIMB_RUN
// metres of it (steeper than ~61 degrees: retaining walls, cut banks, the face of a stand; two 0.43 m stair
// risers are still fine, so a stair flight can be joined from its side near the bottom). Anything gentler is
// simply followed and going DOWN is always allowed.
export const MAX_CLIMB = 0.9;
export const CLIMB_RUN = 0.5;

/** Walkable height under (x, z) for somebody whose feet are at fromY. */
export type GroundProbe = (x: number, z: number, fromY?: number) => number;

/** May somebody at feet height `y` move from (ax, az) to (bx, bz)? */
export function canClimb(probe: GroundProbe, ax: number, az: number, bx: number, bz: number, y: number): boolean {
  const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz);
  if (len < 1e-6) return true;
  const gb = probe(bx, bz, y);
  if (gb <= y) return true;                              // level or downhill from where the feet are (also: airborne above it)
  // airborne (jumping) and nearly clearing the edge: let the jump finish on top
  if (y - probe(ax, az, y) > 0.25 && gb - y <= 0.3) return true;
  // slope over a fixed run behind the target point, so the rule does not depend on speed or frame rate
  const k = CLIMB_RUN / len;
  return gb - probe(bx - dx * k, bz - dz * k, y) <= MAX_CLIMB;
}
