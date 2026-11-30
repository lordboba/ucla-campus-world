// Squirrels: a pure little state machine per animal (no three.js). Each one lives around a home
// tree: forages on the ground, scurries between spots, freezes when the player comes close, then
// darts to the trunk, climbs out of reach and comes back down once the coast is clear.

import type { XZ } from '../../../shared/types.ts';
import { angleDelta, Rng, yawOf } from './rng.ts';

export type SquirrelState = 'forage' | 'scurry' | 'alert' | 'flee' | 'climb' | 'perch' | 'descend';
export const SQUIRREL_STATES: readonly SquirrelState[] = ['forage', 'scurry', 'alert', 'flee', 'climb', 'perch', 'descend'];

export const SQ = {
  alertDist: 8, alertFastDist: 13, fastSpeed: 6, safeDist: 15, alertTime: 0.35,
  scurrySpeed: 3.2, fleeSpeed: 6.5, climbSpeed: 3.2, perchHeight: 3.6, roam: 7, trunk: 0.45,
} as const;

/** One squirrel. All fields are plain numbers so the pool can be a fixed array of these. */
export interface Squirrel {
  state: SquirrelState;
  x: number; z: number;
  /** Height above the ground (on the trunk while climbing). */
  h: number;
  yaw: number;
  /** Seconds left in timed states (forage pause, alert freeze, perch calm-down). */
  timer: number;
  tx: number; tz: number;       // scurry target
  homeX: number; homeZ: number; // home tree
  /** Hop phase for the renderer. */
  hop: number;
  seed: number;
}

export function makeSquirrel(homeX: number, homeZ: number, seed: number): Squirrel {
  const r = new Rng(seed), a = r.next() * Math.PI * 2, d = r.range(1.5, SQ.roam);
  return {
    state: 'forage', x: homeX + Math.cos(a) * d, z: homeZ + Math.sin(a) * d, h: 0, yaw: r.next() * 6.28, timer: r.range(0.5, 3),
    tx: homeX, tz: homeZ, homeX, homeZ, hop: 0, seed,
  };
}

/**
 * Advance one squirrel. `blocked(x, z)` keeps scurry targets out of buildings; `rand()` in [0,1).
 * Pure: the same inputs give the same result; no allocations.
 */
export function stepSquirrel(q: Squirrel, dt: number, px: number, pz: number, playerSpeed: number,
  rand: () => number, blocked?: (x: number, z: number) => boolean): void {
  const dp = Math.hypot(q.x - px, q.z - pz);
  const scared = dp < SQ.alertDist || (playerSpeed > SQ.fastSpeed && dp < SQ.alertFastDist);
  switch (q.state) {
    case 'forage':
      if (scared) { q.state = 'alert'; q.timer = SQ.alertTime; q.yaw = yawOf(px - q.x, pz - q.z); break; }
      q.timer -= dt;
      if (q.timer <= 0) {
        // pick a new spot near the home tree
        for (let a = 0; a < 4; a++) {
          const ang = rand() * Math.PI * 2, d = 1.2 + rand() * (SQ.roam - 1.2);
          const tx = q.homeX + Math.cos(ang) * d, tz = q.homeZ + Math.sin(ang) * d;
          if (blocked && blocked(tx, tz)) continue;
          q.tx = tx; q.tz = tz; q.state = 'scurry'; break;
        }
        if (q.state === 'forage') q.timer = 1;
      }
      break;
    case 'scurry':
      if (scared) { q.state = 'alert'; q.timer = SQ.alertTime; q.yaw = yawOf(px - q.x, pz - q.z); break; }
      if (moveTo(q, q.tx, q.tz, SQ.scurrySpeed, dt, 0.15)) { q.state = 'forage'; q.timer = 0.8 + rand() * 3.5; }
      break;
    case 'alert':
      q.timer -= dt;
      if (q.timer <= 0) q.state = scared ? 'flee' : 'forage';
      if (q.state === 'forage') q.timer = 0.6 + rand();
      break;
    case 'flee':
      if (moveTo(q, q.homeX, q.homeZ, SQ.fleeSpeed, dt, SQ.trunk)) { q.state = 'climb'; q.yaw = yawOf(q.homeX - q.x, q.homeZ - q.z); }
      break;
    case 'climb':
      q.h += SQ.climbSpeed * dt; q.hop += dt * 14;
      if (q.h >= SQ.perchHeight) { q.h = SQ.perchHeight; q.state = 'perch'; q.timer = 2.5 + rand() * 2; }
      break;
    case 'perch':
      // the calm-down clock only runs while the player keeps away
      if (dp < SQ.safeDist) q.timer = Math.max(q.timer, 2.5); else q.timer -= dt;
      if (q.timer <= 0) q.state = 'descend';
      break;
    case 'descend':
      if (scared) { q.state = 'climb'; break; }
      q.h -= SQ.climbSpeed * 0.7 * dt; q.hop += dt * 10;
      if (q.h <= 0) { q.h = 0; q.state = 'forage'; q.timer = 0.5 + rand() * 1.5; }
      break;
  }
}

function moveTo(q: Squirrel, tx: number, tz: number, speed: number, dt: number, stop: number): boolean {
  const dx = tx - q.x, dz = tz - q.z, d = Math.hypot(dx, dz);
  if (d <= stop) return true;
  const step = Math.min(d - stop, speed * dt);
  q.x += (dx / d) * step; q.z += (dz / d) * step;
  q.yaw += angleDelta(q.yaw, yawOf(dx, dz)) * Math.min(1, dt * 14);
  q.hop += step * 5.5;
  return d - step <= stop + 1e-4;
}

/** Fixed pool of squirrels that re-homes animals to trees near the player (out of sight: > 60 m away). */
export class SquirrelSim {
  readonly pool: Squirrel[] = [];
  /** Number of pool entries that currently have a home tree near the player. */
  active = 0;
  private readonly trees: readonly XZ[];
  private readonly rng: Rng;
  private readonly rand = (): number => this.rng.next();
  private readonly blocked?: (x: number, z: number) => boolean;
  private readonly on: Uint8Array;
  private readonly treeOf: Int32Array;
  private clock = 0;

  constructor(trees: readonly XZ[], count: number, seed = 7, blocked?: (x: number, z: number) => boolean) {
    this.trees = trees; this.rng = new Rng(seed); this.blocked = blocked;
    for (let i = 0; i < count; i++) this.pool.push(makeSquirrel(0, 0, seed + i * 31));
    this.on = new Uint8Array(count); this.treeOf = new Int32Array(count).fill(-1);
  }

  isActive(i: number): boolean { return this.on[i] === 1; }

  update(dtRaw: number, px: number, pz: number, playerSpeed: number): void {
    if (!Number.isFinite(px) || !Number.isFinite(pz)) return;
    const dt = dtRaw > 0 ? Math.min(dtRaw, 1) : 0;
    // re-home at most one squirrel per 0.5 s
    this.clock -= dt;
    if (this.clock <= 0) { this.clock = 0.5; this.rehome(px, pz); }
    for (let i = 0; i < this.pool.length; i++) if (this.on[i]) stepSquirrel(this.pool[i], dt, px, pz, playerSpeed, this.rand, this.blocked);
  }

  private rehome(px: number, pz: number): void {
    let slot = -1;
    for (let i = 0; i < this.pool.length; i++) {
      const q = this.pool[i];
      if (this.on[i] && Math.hypot(q.homeX - px, q.homeZ - pz) > 140) { this.on[i] = 0; this.treeOf[i] = -1; this.active--; }
      if (!this.on[i] && slot < 0) slot = i;
    }
    if (slot < 0 || !this.trees.length) return;
    // nearest free tree in the 25..110 m ring (linear scan: this runs twice a second for one animal)
    let best = -1, bd = Infinity;
    for (let t = 0; t < this.trees.length; t++) {
      const d = Math.hypot(this.trees[t][0] - px, this.trees[t][1] - pz);
      if (d < 25 || d > 110 || d >= bd) continue;
      let taken = false;
      for (let i = 0; i < this.pool.length; i++) if (this.treeOf[i] === t) { taken = true; break; }
      if (!taken && !(this.blocked && this.blocked(this.trees[t][0], this.trees[t][1]))) { bd = d; best = t; }
    }
    if (best < 0) return;
    const q = this.pool[slot], tr = this.trees[best], a = this.rng.next() * 6.283, d = 1.5 + this.rng.next() * 4;
    q.homeX = tr[0]; q.homeZ = tr[1]; q.x = tr[0] + Math.cos(a) * d; q.z = tr[1] + Math.sin(a) * d;
    if (this.blocked && this.blocked(q.x, q.z)) { q.x = tr[0] + 0.5; q.z = tr[1]; }
    q.h = 0; q.state = 'forage'; q.timer = this.rng.next() * 2; q.hop = 0;
    this.on[slot] = 1; this.treeOf[slot] = best; this.active++;
  }
}
