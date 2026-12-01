// Pure placement helpers: sprinkler heads on lawns, descriptors for game-day stands.

import type { Area, XZ } from '../../../shared/types.ts';

/** One arc of seating: an elliptical ring section rising away from the pitch. Angles in radians (0 = +x east, PI/2 = +z south). */
export interface StandSection {
  cx: number; cz: number;
  /** Inner radii (front row) along x and z. */
  rx: number; rz: number;
  /** Horizontal depth of the stand and height gained from the front row to the back row. */
  depth: number; rise: number;
  /** Height of the front row (world y). */
  y0: number;
  a0: number; a1: number;
  /** Rotation of the ellipse about its centre (radians; its local +x axis points along (cos yaw, sin yaw) in x/z). Default 0. */
  yaw?: number;
}
export interface GameDay {
  stands: StandSection[];
  /** Two crowd / pennant colours (hex). Default UCLA blue and gold. */
  colors?: [number, number];
  /** 0..1 how full the stands are (default 0.8). */
  fill?: number;
  /** Metres between pennant poles along the rim (default 9). */
  pennantSpacing?: number;
  /** Real standing height at (x, z), when the stadium is a model with its own rows; overrides y0 + rise * t for the crowd. */
  heightAt?: (x: number, z: number) => number | undefined;
}

function inRing(x: number, z: number, ring: readonly XZ[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], zi = ring[i][1], xj = ring[j][0], zj = ring[j][1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * Sprinkler head positions: points on a `spacing` lattice that fall inside grass areas (at most
 * `perArea` each), not inside a building. Deterministic.
 */
export function sprinklerSpots(areas: readonly Area[], blocked?: (x: number, z: number) => boolean, spacing = 22, perArea = 4): XZ[] {
  const out: XZ[] = [];
  for (const a of areas) {
    if (a.kind !== 'grass' || a.ring.length < 3) continue;
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    for (const p of a.ring) { if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0]; if (p[1] < minZ) minZ = p[1]; if (p[1] > maxZ) maxZ = p[1]; }
    let n = 0;
    const tryAt = (x: number, z: number): void => {
      if (n >= perArea || !inRing(x, z, a.ring) || (blocked && blocked(x, z))) return;
      // keep the head a few metres inside the lawn so the jet mostly lands on grass
      for (const [dx, dz] of [[4, 0], [-4, 0], [0, 4], [0, -4]]) if (!inRing(x + dx, z + dz, a.ring)) return;
      out.push([Math.round(x * 10) / 10, Math.round(z * 10) / 10]); n++;
    };
    for (let z = Math.ceil(minZ / spacing) * spacing; z <= maxZ && n < perArea; z += spacing)
      for (let x = Math.ceil(minX / spacing) * spacing; x <= maxX && n < perArea; x += spacing) tryAt(x, z);
    if (n === 0) tryAt((minX + maxX) / 2, (minZ + maxZ) / 2);
  }
  return out;
}
