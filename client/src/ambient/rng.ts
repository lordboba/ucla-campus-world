// Tiny deterministic PRNG helpers (pure). Everything in ambient/ draws from these so a given
// seed always produces the same walk trips, squirrels and flocks.

/** mulberry32 stream. */
export class Rng {
  private s: number;
  constructor(seed: number) { this.s = seed >>> 0; }
  /** Uniform in [0, 1). */
  next(): number {
    this.s = (this.s + 0x6d2b79f5) >>> 0;
    let t = this.s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a: number, b: number): number { return a + (b - a) * this.next(); }
  /** Integer in [0, n). */
  int(n: number): number { return Math.min(n - 1, Math.floor(this.next() * n)); }
}

/** Stateless hash of an integer to [0, 1). */
export function hash01(n: number): number {
  let t = (n + 0x9e3779b9) >>> 0;
  t = Math.imul(t ^ (t >>> 16), 0x85ebca6b);
  t = Math.imul(t ^ (t >>> 13), 0xc2b2ae35);
  return ((t ^ (t >>> 16)) >>> 0) / 4294967296;
}

export function clamp(v: number, a: number, b: number): number { return v < a ? a : v > b ? b : v; }
export function smoothstep(a: number, b: number, v: number): number {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}
/** Shortest signed angle from a to b. */
export function angleDelta(a: number, b: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2; else if (d < -Math.PI) d += Math.PI * 2;
  return d;
}
/** three.js rotation.y for a model facing -z that should face the direction (dx, dz). */
export function yawOf(dx: number, dz: number): number { return Math.atan2(-dx, -dz); }
