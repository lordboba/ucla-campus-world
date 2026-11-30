// Entrance placement helpers (pure). An entrance is a point on (or near) a
// footprint edge; we need the outward wall normal to orient the door marker and
// to place the spot where the player stands to interact.

import type { Building, XZ } from '../../../shared/types.ts';
import { closestTOnSegment, pointInPolygon } from '../core/math.ts';

export interface EntranceFrame {
  /** Point on the wall. */
  x: number; z: number;
  /** Unit normal pointing out of the building (into walkable space). */
  nx: number; nz: number;
}

export function entranceFrame(b: Pick<Building, 'footprint' | 'holes'>, e: XZ): EntranceFrame {
  let best = Infinity, qx = e[0], qz = e[1], ex = 1, ez = 0;
  const rings = b.holes && b.holes.length ? [b.footprint, ...b.holes] : [b.footprint];
  for (const ring of rings) {
    for (let k = 0, n = ring.length, j = n - 1; k < n; j = k++) {
      const ax = ring[j][0], az = ring[j][1], bx = ring[k][0], bz = ring[k][1];
      const t = closestTOnSegment(e[0], e[1], ax, az, bx, bz);
      const x = ax + (bx - ax) * t, z = az + (bz - az) * t;
      const d = (x - e[0]) ** 2 + (z - e[1]) ** 2;
      if (d < best) { best = d; qx = x; qz = z; ex = bx - ax; ez = bz - az; }
    }
  }
  const len = Math.hypot(ex, ez) || 1;
  let nx = ez / len, nz = -ex / len;
  // Flip if that side is inside the solid (independent of ring winding).
  if (pointInPolygon(qx + nx * 0.25, qz + nz * 0.25, b.footprint, b.holes)) { nx = -nx; nz = -nz; }
  return { x: qx, z: qz, nx, nz };
}
