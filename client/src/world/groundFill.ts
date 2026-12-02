// Ground that continues under a landmark model instead of the building's flat pad.
// The terrain file sets the ground inside every footprint to the building's base (tools/blender/procgen/terrain.py:
// "terrain never comes up through a floor"). On a slope that pad meets the higher ground outside inside one 3 m
// terrain cell, so a trench (up to 6.5 m deep along Ackerman's east wall) runs beside the wall: a hole to fall into.
// A model whose walls reach down below its lowest neighbour (manifest `groundFill`: Ackerman's run to -9 m) does not
// need the pad. Its polygon, and a band MARGIN wide round it (the cells that mix the pad into the ground outside), are
// refilled at load from the ground beyond the band, ring by ring inward, so the ground meets the walls at the height
// it has around the building. Pure (no three.js): the grid is edited in place before anything is placed on it.
import { LANDMARKS } from './landmarks.ts';

type XZ = [number, number];
/** How far outside the polygon (m) the ground is refilled too: one terrain cell plus the box filter's reach. */
const MARGIN = 2.5;

function inside(x: number, z: number, ring: readonly XZ[]): boolean {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i], [xj, zj] = ring[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
  }
  return c;
}

function distToRing(x: number, z: number, ring: readonly XZ[]): number {
  let d = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, az] = ring[j], [bx, bz] = ring[i], vx = bx - ax, vz = bz - az, L = vx * vx + vz * vz;
    const t = L > 0 ? Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / L)) : 0;
    d = Math.min(d, Math.hypot(x - (ax + t * vx), z - (az + t * vz)));
  }
  return d;
}

/**
 * Refill the grid nodes inside `ring` or within `margin` of it from the nodes around them (mean of the already known
 * 8-neighbours, one ring of nodes per pass, inward): first the band OUTSIDE the ring from the ground beyond it only
 * (what people walk on beside the walls), then the inside from everything (hidden in the model; it only has to meet
 * the band without a step). Returns how many nodes changed.
 */
export function fillGroundUnder(h: Float32Array, g: { x0: number; z0: number; cell: number; nx: number; nz: number }, ring: readonly XZ[], margin = MARGIN): number {
  if (ring.length < 3) return 0;
  const xs = ring.map((p) => p[0]), zs = ring.map((p) => p[1]);
  const i0 = Math.max(0, Math.floor((Math.min(...xs) - margin - g.x0) / g.cell) - 1), i1 = Math.min(g.nx - 1, Math.ceil((Math.max(...xs) + margin - g.x0) / g.cell) + 1);
  const j0 = Math.max(0, Math.floor((Math.min(...zs) - margin - g.z0) / g.cell) - 1), j1 = Math.min(g.nz - 1, Math.ceil((Math.max(...zs) + margin - g.z0) / g.cell) + 1);
  const band = new Set<number>(), core = new Set<number>();
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      const x = g.x0 + i * g.cell, z = g.z0 + j * g.cell, k = j * g.nx + i;
      if (inside(x, z, ring)) core.add(k);
      else if (distToRing(x, z, ring) < margin) band.add(k);
    }
  }
  const changed = band.size + core.size;
  // pass by pass: a node takes the mean of its known 8-neighbours that are not `excluded`
  const peel = (todo: Set<number>, excluded: ReadonlySet<number>): void => {
    while (todo.size) {
      const next: [number, number][] = [];
      for (const k of todo) {
        const i = k % g.nx, j = (k - i) / g.nx;
        let sum = 0, n = 0;
        for (let dj = -1; dj <= 1; dj++) {
          for (let di = -1; di <= 1; di++) {
            const ii = i + di, jj = j + dj, kk = jj * g.nx + ii;
            if ((di || dj) && ii >= 0 && jj >= 0 && ii < g.nx && jj < g.nz && !todo.has(kk) && !excluded.has(kk)) { sum += h[kk]; n++; }
          }
        }
        if (n) next.push([k, sum / n]);
      }
      if (!next.length) break;
      for (const [k, v] of next) { h[k] = v; todo.delete(k); }
    }
  };
  peel(band, core);              // beside the walls: from the ground beyond the band only
  peel(core, new Set());         // under the model: from the band (and anything else)
  return changed;
}

/** Apply every `groundFill` of the zone's landmark manifests to its terrain grid; returns the nodes changed. */
export function fillGroundUnderModels(zone: string, h: Float32Array, g: { x0: number; z0: number; cell: number; nx: number; nz: number }): number {
  let n = 0;
  for (const lm of LANDMARKS) if (lm.zone === zone && lm.groundFill) n += fillGroundUnder(h, g, lm.groundFill);
  return n;
}
