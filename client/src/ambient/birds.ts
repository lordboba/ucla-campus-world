// Birds: small flocks that perch, lift off to circle and scatter when the player swings past.
// Pure: a flock is a handful of numbers; every bird's position is an analytic function of the
// flock state + its index, so there is no per-bird simulation and nothing is allocated per frame.

import type { XZ } from '../../../shared/types.ts';
import { hash01, Rng, smoothstep } from './rng.ts';

export type FlockState = 'perched' | 'circling' | 'scatter';

export interface Flock {
  state: FlockState;
  /** Anchor: the perch (tree top / lawn) the flock belongs to. */
  ax: number; ay: number; az: number;
  /** 0 on the perch .. 1 fully airborne (eased by update). */
  air: number;
  /** 0..1 burst that decays after a scare. */
  burst: number;
  timer: number;
  /** Orbit angle (radians) and radius/height of the circling pattern. */
  angle: number; radius: number; lift: number;
  seed: number;
  on: boolean;
}

export const BIRD = { scareDist: 16, scareSpeed: 7, nearDist: 5, orbitSpeed: 0.55 } as const;

export function makeFlock(seed: number): Flock {
  return { state: 'perched', ax: 0, ay: 0, az: 0, air: 0, burst: 0, timer: 5, angle: 0, radius: 12, lift: 9, seed, on: false };
}

/** Advance one flock. (px, py, pz) is the player (py matters: a swing passes high). */
export function stepFlock(f: Flock, dt: number, px: number, py: number, pz: number, playerSpeed: number, rand: () => number): void {
  const d = Math.hypot(f.ax - px, f.ay - py, f.az - pz);
  const scare = (d < BIRD.scareDist && playerSpeed > BIRD.scareSpeed) || d < BIRD.nearDist;
  f.timer -= dt;
  if (scare && f.state !== 'scatter') { f.state = 'scatter'; f.burst = 1; f.timer = 3.5 + rand() * 2; }
  else if (f.timer <= 0) {
    if (f.state === 'perched') { f.state = 'circling'; f.timer = 14 + rand() * 16; }
    else if (f.state === 'scatter') { f.state = 'circling'; f.timer = 8 + rand() * 10; }
    else { f.state = 'perched'; f.timer = 10 + rand() * 20; }
  }
  const want = f.state === 'perched' ? 0 : 1;
  f.air += (want - f.air) * Math.min(1, dt * (f.state === 'scatter' ? 3 : 0.7));
  f.burst = Math.max(0, f.burst - dt * 0.35);
  f.angle += dt * BIRD.orbitSpeed * (1 + f.burst * 1.5);
}

const TMP = { x: 0, y: 0, z: 0, yaw: 0, flap: 0 };
/** Position/heading of bird `i` of the flock (written into the shared `out`; flap 0 gliding/perched .. 1 hard flapping). */
export function birdAt(f: Flock, i: number, out: { x: number; y: number; z: number; yaw: number; flap: number } = TMP): typeof TMP {
  const h1 = hash01(f.seed * 131 + i * 7), h2 = hash01(f.seed * 17 + i * 29 + 5), h3 = hash01(f.seed + i * 53 + 11);
  // perch: a tight cluster on the anchor
  const pa = h1 * Math.PI * 2, pr = 0.4 + h2 * 1.8;
  const sx = f.ax + Math.cos(pa) * pr, sz = f.az + Math.sin(pa) * pr, sy = f.ay + h3 * 0.5;
  // orbit: staggered around a slightly wobbling ring, bursting outwards after a scare
  const a = f.angle + h1 * 1.6 - 0.8 + i * 0.35, r = f.radius * (0.7 + 0.5 * h2) * (1 + f.burst * 1.2);
  const ox = f.ax + Math.cos(a) * r, oz = f.az + Math.sin(a) * r;
  const oy = f.ay + f.lift * (0.7 + 0.5 * h3) + Math.sin(a * 2 + h1 * 6) * 1.5 + f.burst * 6;
  const t = smoothstep(0, 1, f.air);
  out.x = sx + (ox - sx) * t; out.y = sy + (oy - sy) * t; out.z = sz + (oz - sz) * t;
  // heading: tangent of the orbit (counter-clockwise in x/z)
  out.yaw = Math.atan2(Math.sin(a), -Math.cos(a));
  out.flap = Math.min(1, t * 0.6 + f.burst);
  return out as typeof TMP;
}

/** Fixed pool of flocks anchored to trees near the player. */
export class BirdSim {
  readonly flocks: Flock[] = [];
  readonly perFlock: number;
  /** Scatter events so far (harness counter / tests). */
  scatters = 0;
  private readonly trees: readonly XZ[];
  private readonly rng: Rng;
  private readonly rand = (): number => this.rng.next();
  private readonly groundAt: (x: number, z: number) => number;
  private clock = 0;

  constructor(trees: readonly XZ[], flocks: number, perFlock: number, groundAt: (x: number, z: number) => number, seed = 11) {
    this.trees = trees; this.perFlock = perFlock; this.groundAt = groundAt; this.rng = new Rng(seed);
    for (let i = 0; i < flocks; i++) this.flocks.push(makeFlock(seed + i * 97));
  }

  update(dtRaw: number, px: number, py: number, pz: number, playerSpeed: number): void {
    if (!Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(pz)) return;
    const dt = dtRaw > 0 ? Math.min(dtRaw, 1) : 0;
    this.clock -= dt;
    if (this.clock <= 0) { this.clock = 1; this.rehome(px, pz); }
    for (let i = 0; i < this.flocks.length; i++) {
      const f = this.flocks[i];
      if (!f.on) continue;
      const was = f.state;
      stepFlock(f, dt, px, py, pz, playerSpeed, this.rand);
      if (f.state === 'scatter' && was !== 'scatter') this.scatters++;
    }
  }

  private rehome(px: number, pz: number): void {
    for (let i = 0; i < this.flocks.length; i++) {
      const f = this.flocks[i];
      if (f.on && Math.hypot(f.ax - px, f.az - pz) > 170) f.on = false;
      if (f.on || !this.trees.length) continue;
      // a random tree 20..100 m away that no other flock uses (a few tries per second is plenty)
      for (let a = 0; a < 8; a++) {
        const t = this.trees[this.rng.int(this.trees.length)], d = Math.hypot(t[0] - px, t[1] - pz);
        if (d < 20 || d > 100) continue;
        let taken = false;
        for (let k = 0; k < this.flocks.length; k++) if (k !== i && this.flocks[k].on && Math.hypot(this.flocks[k].ax - t[0], this.flocks[k].az - t[1]) < 25) taken = true;
        if (taken) continue;
        f.ax = t[0]; f.az = t[1]; f.ay = this.groundAt(t[0], t[1]) + 7.5;
        f.state = this.rng.next() < 0.5 ? 'perched' : 'circling'; f.air = f.state === 'perched' ? 0 : 1; f.burst = 0;
        f.timer = 4 + this.rng.next() * 12; f.radius = 9 + this.rng.next() * 8; f.lift = 6 + this.rng.next() * 8; f.angle = this.rng.next() * 6.283;
        f.on = true;
        break;
      }
    }
  }
}
