// Walk floods over 1 m cells of a rectangle of the live world (pure; no three.js): which cells a player on foot can
// get to, with the game's own rules — the collider at the cell's ground (the player's radius is the caller's
// `blocked`), the climb rule (player/climbRule.ts canClimb, every edge walked in 0.25 m steps like the world
// sweep's flood, scripts/terrain-reach.ts) and walls thinner than a cell (the edge's midpoint). Street level only
// (one walk layer: decks and bridges above are not followed). The flood is a generator that yields every SLICE
// cells, so a feature can spread it over frames; drain() runs one to the end.
// Users: facts/reach.ts (plaques a player cannot walk up to), courtyards/doorAccess.ts (court doors with no way out).
import { canClimb } from '../player/climbRule.ts';

/** The live world as a flood sees it. */
export interface WalkWorld {
  /** Street-level walk surface under (x, z) (ZoneWorld.groundAt with the 'street' probe). */
  ground(x: number, z: number): number;
  /** Is a player standing at (x, z) with feet at y inside a solid? */
  blocked(x: number, z: number, y: number): boolean;
}

/** Cells handled between two yields of WalkGrid.flood(). */
export const SLICE = 48;

export class WalkGrid {
  /** Cell k = j * nx + i has its centre at (x0 + i, z0 + j). */
  readonly size: number;
  private readonly state: Int8Array; // 0 unknown, 1 free, 2 blocked
  private readonly lattice: Float64Array; // street ground on the 0.25 m lattice of the rectangle (NaN: not sampled)
  private readonly lx: number;
  private readonly lz: number;
  private readonly probe = (px: number, pz: number): number => {
    const i = Math.round((px - this.x0) * 4), j = Math.round((pz - this.z0) * 4);
    if (i < 0 || j < 0 || i >= this.lx || j >= this.lz) return this.world.ground(px, pz);
    const k = j * this.lx + i, v = this.lattice[k];
    return v === v ? v : (this.lattice[k] = this.world.ground(px, pz));
  };

  constructor(readonly world: WalkWorld, readonly x0: number, readonly z0: number, readonly nx: number, readonly nz: number) {
    this.size = nx * nz;
    this.state = new Int8Array(this.size);
    this.lx = 4 * (nx - 1) + 1;
    this.lz = 4 * (nz - 1) + 1;
    this.lattice = new Float64Array(this.lx * this.lz).fill(NaN);
  }

  /** A rectangle of cells covering [minX, maxX] x [minZ, maxZ], cell centres on whole metres from (minX, minZ). */
  static around(world: WalkWorld, minX: number, minZ: number, maxX: number, maxZ: number): WalkGrid {
    return new WalkGrid(world, minX, minZ, Math.max(1, Math.ceil(maxX - minX) + 1), Math.max(1, Math.ceil(maxZ - minZ) + 1));
  }

  x(k: number): number { return this.x0 + (k % this.nx); }
  z(k: number): number { return this.z0 + Math.floor(k / this.nx); }
  /** The cell whose centre is nearest (x, z); -1 outside the rectangle. */
  cellAt(x: number, z: number): number {
    const i = Math.round(x - this.x0), j = Math.round(z - this.z0);
    return i < 0 || j < 0 || i >= this.nx || j >= this.nz ? -1 : j * this.nx + i;
  }
  onEdge(k: number): boolean { const i = k % this.nx, j = Math.floor(k / this.nx); return i === 0 || j === 0 || i === this.nx - 1 || j === this.nz - 1; }
  ground(k: number): number { return this.probe(this.x(k), this.z(k)); }

  free(k: number): boolean {
    if (!this.state[k]) this.state[k] = this.world.blocked(this.x(k), this.z(k), this.ground(k)) ? 2 : 1;
    return this.state[k] === 1;
  }

  /** May a player walk from cell a to the neighbouring cell b? */
  walk(a: number, b: number): boolean {
    const ax = this.x(a), az = this.z(a), bx = this.x(b), bz = this.z(b);
    if (this.world.blocked((ax + bx) / 2, (az + bz) / 2, Math.max(this.ground(a), this.ground(b)))) return false; // a wall thinner than a cell
    let px = ax, pz = az;
    for (let s = 1; s <= 4; s++) {
      const qx = ax + ((bx - ax) * s) / 4, qz = az + ((bz - az) * s) / 4;
      if (!canClimb(this.probe, px, pz, qx, qz, this.probe(px, pz))) return false;
      px = qx; pz = qz;
    }
    return true;
  }

  /**
   * Breadth-first from the free `seeds`. `forward`: the player walks from a reached cell on to the next (where can
   * somebody standing there go?); else the other way (from where can somebody walk to a seed?). Ends early at the
   * first reached cell `stop` accepts (`hit` = that cell, else -1). Yields every `slice` cells (seeds and queue
   * alike); a caller on a frame budget that checks the clock between steps passes a small slice.
   */
  *flood(seeds: Iterable<number>, forward: boolean, stop: (k: number) => boolean = () => false, slice = SLICE): Generator<void, { reached: Uint8Array; hit: number }> {
    const reached = new Uint8Array(this.size), queue: number[] = [], nx = this.nx;
    let s = 0;
    for (const k of seeds) {
      if (++s % slice === 0) yield;
      if (k >= 0 && !reached[k] && this.free(k)) { reached[k] = 1; queue.push(k); }
    }
    for (let q = 0; q < queue.length; q++) {
      if (q % slice === slice - 1) yield;
      const k = queue[q];
      if (stop(k)) return { reached, hit: k };
      const i = k % nx;
      for (const n of [i < nx - 1 ? k + 1 : -1, i > 0 ? k - 1 : -1, k + nx < this.size ? k + nx : -1, k - nx]) {
        if (n < 0 || reached[n] || !this.free(n) || !(forward ? this.walk(k, n) : this.walk(n, k))) continue;
        reached[n] = 1;
        queue.push(n);
      }
    }
    return { reached, hit: -1 };
  }
}

/** Runs a generator (a flood, a search built on floods) to its end. */
export function drain<T>(it: Generator<void, T>): T {
  for (;;) { const r = it.next(); if (r.done) return r.value; }
}
